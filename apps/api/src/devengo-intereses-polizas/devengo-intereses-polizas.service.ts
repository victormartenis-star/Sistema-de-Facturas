import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  creditInterestAccrualLines,
  creditInterestAccruals,
  creditLineMovements,
  creditLines,
  fiscalPeriods,
  type CreditInterestAccrual,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_DEVENGO_INTERESES,
  ErrorCierreMensual,
  ErrorDevengoIntereses,
  asientoDevengoIntereses,
  calcularDevengoIntereses,
  controlDevengoInteresesCierre,
  cuadreAsiento,
  devengoInteresesDtoSchema,
  exigirDevengoInteresesContabilizable,
  fechasCierreMes,
  firmaDevengoIntereses,
  lineaDevengoInteresesTexto,
  periodicidadIntereses,
  previsionInteresesDtoSchema,
  previsionInteresesPolizas,
  propuestaDevengoInteresesDtoSchema,
  toCents,
  validarAprobacionDevengoIntereses,
  type BaseDevengoIntereses,
  type CalculoDevengoIntereses,
  type ControlPrevio,
  type DevengoInteresesDto,
  type EstadoDevengoIntereses,
  type PolizaAlCorte,
  type PrevisionInteresesDto,
  type PrevisionInteresesQuery,
  type PropuestaDevengoInteresesDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';

const CONFLICTOS = new Set<string>([
  ...CODIGOS_CONFLICTO_DEVENGO_INTERESES,
  'CLOSE_PERIOD_CLOSED',
]);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

function errorDevengo(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code === 'SOD_CONFLICT') return new ForbiddenException(cuerpo);
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorDevengoIntereses || e instanceof ErrorCierreMensual)
      throw errorDevengo(
        e.code,
        e.message,
        (e as { detalle?: Record<string, unknown> }).detalle,
      );
    throw e;
  }
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const VIVOS = ['borrador', 'aprobado'];
const BASE_POR_DEFECTO: BaseDevengoIntereses = 360;

/**
 * Opción 3 · Fase 38.1 — Devengo a fin de mes de los intereses de pólizas de
 * crédito aún no liquidados por el banco, y previsión de intereses futuros.
 * El devengo se prepara en borrador y lo aprueba otra persona (SoD): asiento
 * 6623 a 5270 a fin de mes y contra-asiento el día 1 del mes siguiente, en la
 * misma transacción, de modo que la liquidación real (6623 a 5720) no
 * duplica gasto. Las pólizas no tienen obra: el perímetro es la empresa (el
 * rol `obra` no accede).
 */
@Injectable()
export class DevengoInteresesPolizasService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  private fechas(ejercicio: number, mes: number) {
    return regla(() => fechasCierreMes(ejercicio, mes));
  }

  /** Serializa borradores y aprobación del mismo mes y empresa. */
  private async bloquearMes(tx: Tx, ejercicio: number, mes: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`devengo-intereses:${this.dbs.getCompanyId()}:${ejercicio}:${mes}`}))`,
    );
  }

  private async exigirMesAbierto(tx: Tx, ejercicio: number, mes: number) {
    const [p] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, this.dbs.getCompanyId()),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    if (p?.status === 'cerrado')
      throw errorDevengo(
        'CLOSE_PERIOD_CLOSED',
        `El periodo ${mes}/${ejercicio} está cerrado`,
      );
  }

  /* ───────────────────────────── cálculo ───────────────────────────── */

  /**
   * Pólizas de la empresa con su dispuesto actual, los movimientos vigentes
   * que lo mueven y el fin del último periodo de intereses liquidado.
   */
  async polizasAlCorte(ex: DbOrTx, corte: string): Promise<PolizaAlCorte[]> {
    const companyId = this.dbs.getCompanyId();
    const lineas = await ex
      .select()
      .from(creditLines)
      .where(
        and(
          eq(creditLines.companyId, companyId),
          lte(creditLines.startDate, corte),
        ),
      );
    if (lineas.length === 0) return [];
    const movs = await ex
      .select({
        creditLineId: creditLineMovements.creditLineId,
        kind: creditLineMovements.kind,
        fecha: creditLineMovements.movementDate,
        importe: creditLineMovements.amount,
        periodTo: creditLineMovements.periodTo,
      })
      .from(creditLineMovements)
      .where(
        and(
          eq(creditLineMovements.companyId, companyId),
          inArray(
            creditLineMovements.creditLineId,
            lineas.map((l) => l.id),
          ),
          eq(creditLineMovements.status, 'vigente'),
        ),
      );
    return lineas.map((l) => {
      const propios = movs.filter((m) => m.creditLineId === l.id);
      const liquidados = propios
        .filter((m) => m.kind === 'intereses' && m.periodTo)
        .map((m) => m.periodTo!)
        .sort();
      return {
        creditLineId: l.id,
        referencia: l.reference,
        entidad: l.entity,
        tipoInteres: l.interestRatePct,
        inicio: l.startDate,
        vencimiento: l.maturityDate,
        dispuestoActual: toCents(l.drawnAmount),
        movimientos: propios
          .filter((m) => m.kind === 'disposicion' || m.kind === 'amortizacion')
          .map((m) => ({
            fecha: m.fecha,
            efecto:
              m.kind === 'disposicion'
                ? toCents(m.importe)
                : -toCents(m.importe),
          })),
        liquidadoHasta: liquidados.at(-1) ?? null,
        periodicidad: periodicidadIntereses(l.interestSettlementFrequency),
      };
    });
  }

  private async calcular(
    ex: DbOrTx,
    corte: string,
    base: BaseDevengoIntereses,
  ): Promise<CalculoDevengoIntereses> {
    const polizas = await this.polizasAlCorte(ex, corte);
    return regla(() => calcularDevengoIntereses({ polizas, corte, base }));
  }

  async propuesta(
    ejercicio: number,
    mes: number,
    base: BaseDevengoIntereses = BASE_POR_DEFECTO,
  ): Promise<PropuestaDevengoInteresesDto> {
    const f = this.fechas(ejercicio, mes);
    const c = await this.calcular(this.dbs.db, f.hasta, base);
    return propuestaDevengoInteresesDtoSchema.parse({
      ejercicio,
      mes,
      fechaCorte: f.hasta,
      fechaReversion: f.reversion,
      base,
      lineas: c.lineas.map(lineaDevengoInteresesTexto),
      totalCentimos: c.total.toString(),
      polizasSinTipo: c.polizasSinTipo,
      polizasSinIntereses: c.polizasSinIntereses,
      avisos: c.avisos,
    });
  }

  /**
   * Fase 38.2 — control `devengo_intereses_polizas` del checklist de cierre
   * (con `ex` se recalcula dentro de la transacción del cierre).
   */
  async controlCierre(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
  ): Promise<ControlPrevio> {
    const f = this.fechas(ejercicio, mes);
    const [aprobado] = await ex
      .select({ total: creditInterestAccruals.totalCents })
      .from(creditInterestAccruals)
      .where(
        and(
          eq(creditInterestAccruals.companyId, this.dbs.getCompanyId()),
          eq(creditInterestAccruals.year, ejercicio),
          eq(creditInterestAccruals.month, mes),
          eq(creditInterestAccruals.status, 'aprobado'),
        ),
      );
    const calculo = aprobado
      ? { lineas: [], total: 0n, polizasSinTipo: [] }
      : await this.calcular(ex, f.hasta, BASE_POR_DEFECTO);
    return controlDevengoInteresesCierre({
      calculo,
      aprobado: aprobado ?? null,
    });
  }

  /** Intereses futuros por póliza activa y mes con el dispuesto actual. */
  async prevision(q: PrevisionInteresesQuery): Promise<PrevisionInteresesDto> {
    const desde = q.desde ?? new Date().toISOString().slice(0, 10);
    const base = (q.base ?? BASE_POR_DEFECTO) as BaseDevengoIntereses;
    const activas = await this.dbs.db
      .select()
      .from(creditLines)
      .where(
        and(
          eq(creditLines.companyId, this.dbs.getCompanyId()),
          eq(creditLines.isActive, true),
        ),
      );
    const r = regla(() =>
      previsionInteresesPolizas({
        polizas: activas.map((l) => ({
          creditLineId: l.id,
          referencia: l.reference,
          tipoInteres: l.interestRatePct,
          vencimiento: l.maturityDate,
          dispuestoActual: toCents(l.drawnAmount),
        })),
        desde,
        hasta: q.hasta,
        base,
      }),
    );
    return previsionInteresesDtoSchema.parse({
      desde,
      hasta: q.hasta,
      base,
      tramos: r.tramos.map((t) => ({
        creditLineId: t.creditLineId,
        referencia: t.referencia,
        mes: t.mes,
        desde: t.desde,
        hasta: t.hasta,
        dias: t.dias,
        importeCentimos: t.importe.toString(),
      })),
      totalCentimos: r.total.toString(),
    });
  }

  /* ───────────────────────────── lectura ───────────────────────────── */

  private async leer(ex: DbOrTx, id: string): Promise<CreditInterestAccrual> {
    const [r] = await ex
      .select()
      .from(creditInterestAccruals)
      .where(
        and(
          eq(creditInterestAccruals.companyId, this.dbs.getCompanyId()),
          eq(creditInterestAccruals.id, id),
        ),
      );
    if (!r)
      throw errorDevengo(
        'CREDIT_ACCRUAL_NOT_FOUND',
        'Devengo de intereses no encontrado',
      );
    return r;
  }

  private async lineasDe(ex: DbOrTx, id: string) {
    return ex
      .select({
        position: creditInterestAccrualLines.position,
        creditLineId: creditInterestAccrualLines.creditLineId,
        referencia: creditLines.reference,
        entidad: creditLines.entity,
        periodFrom: creditInterestAccrualLines.periodFrom,
        periodTo: creditInterestAccrualLines.periodTo,
        days: creditInterestAccrualLines.days,
        numbers: creditInterestAccrualLines.numbersCentsDays,
        ratePct: creditInterestAccrualLines.ratePct,
        amountCents: creditInterestAccrualLines.amountCents,
      })
      .from(creditInterestAccrualLines)
      .innerJoin(
        creditLines,
        eq(creditLines.id, creditInterestAccrualLines.creditLineId),
      )
      .where(
        and(
          eq(creditInterestAccrualLines.companyId, this.dbs.getCompanyId()),
          eq(creditInterestAccrualLines.accrualId, id),
        ),
      )
      .orderBy(asc(creditInterestAccrualLines.position));
  }

  private async dto(
    ex: DbOrTx,
    r: CreditInterestAccrual,
  ): Promise<DevengoInteresesDto> {
    const lineas = await this.lineasDe(ex, r.id);
    return devengoInteresesDtoSchema.parse({
      id: r.id,
      ejercicio: r.year,
      mes: r.month,
      estado: r.status,
      fechaCorte: r.cutOffDate,
      fechaReversion: r.reversalDate,
      base: r.dayBasis,
      totalCentimos: r.totalCents.toString(),
      lineas: lineas.map((l) => ({
        posicion: l.position,
        creditLineId: l.creditLineId,
        referencia: l.referencia,
        entidad: l.entidad,
        desde: l.periodFrom,
        hasta: l.periodTo,
        dias: l.days,
        numeros: l.numbers.toString(),
        tipo: l.ratePct,
        importeCentimos: l.amountCents.toString(),
        cuenta: '6623',
        contrapartida: '5270',
      })),
      preparadoPor: r.preparedBy,
      aprobadoPor: r.approvedBy,
      aprobadoEn: iso(r.approvedAt),
      asientoId: r.journalEntryId,
      asientoReversionId: r.reversalEntryId,
      motivoAnulacion: r.cancelReason,
      version: r.version,
    });
  }

  async listar(ejercicio: number, mes: number): Promise<DevengoInteresesDto[]> {
    this.fechas(ejercicio, mes);
    const filas = await this.dbs.db
      .select()
      .from(creditInterestAccruals)
      .where(
        and(
          eq(creditInterestAccruals.companyId, this.dbs.getCompanyId()),
          eq(creditInterestAccruals.year, ejercicio),
          eq(creditInterestAccruals.month, mes),
        ),
      )
      .orderBy(desc(creditInterestAccruals.createdAt));
    const out: DevengoInteresesDto[] = [];
    for (const r of filas) out.push(await this.dto(this.dbs.db, r));
    return out;
  }

  async obtener(id: string): Promise<DevengoInteresesDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  /* ───────────────────────────── mutaciones ───────────────────────────── */

  private async insertarLineas(
    tx: Tx,
    accrualId: string,
    c: CalculoDevengoIntereses,
  ) {
    await tx.insert(creditInterestAccrualLines).values(
      c.lineas.map((l) => ({
        companyId: this.dbs.getCompanyId(),
        accrualId,
        position: l.posicion,
        creditLineId: l.creditLineId,
        periodFrom: l.desde,
        periodTo: l.hasta,
        days: l.dias,
        numbersCentsDays: l.numeros,
        ratePct: l.tipo,
        amountCents: l.importe,
      })),
    );
  }

  async crear(
    ejercicio: number,
    mes: number,
    base: BaseDevengoIntereses | undefined,
    clave?: string,
  ): Promise<DevengoInteresesDto> {
    const f = this.fechas(ejercicio, mes);
    const companyId = this.dbs.getCompanyId();
    const dias = base ?? BASE_POR_DEFECTO;
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/devengos`,
        metodo: 'POST',
        cuerpo: base === undefined ? {} : { base },
        contexto: { ejercicio, mes },
      });
      if (idem.repetida) return devengoInteresesDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, ejercicio, mes);
      await this.exigirMesAbierto(tx, ejercicio, mes);
      const [vivo] = await tx
        .select({ id: creditInterestAccruals.id })
        .from(creditInterestAccruals)
        .where(
          and(
            eq(creditInterestAccruals.companyId, companyId),
            eq(creditInterestAccruals.year, ejercicio),
            eq(creditInterestAccruals.month, mes),
            inArray(creditInterestAccruals.status, VIVOS),
          ),
        );
      if (vivo)
        throw errorDevengo(
          'CREDIT_ACCRUAL_EXISTS',
          `Ya hay un devengo de intereses vivo de ${mes}/${ejercicio}`,
          { devengoId: vivo.id },
        );
      const c = await this.calcular(tx, f.hasta, dias);
      regla(() => exigirDevengoInteresesContabilizable(c));
      const [r] = await tx
        .insert(creditInterestAccruals)
        .values({
          companyId,
          year: ejercicio,
          month: mes,
          cutOffDate: f.hasta,
          reversalDate: f.reversion,
          dayBasis: dias,
          totalCents: c.total,
          linesCount: c.lineas.length,
          preparedBy: this.usuario(),
        })
        .returning();
      await this.insertarLineas(tx, r.id, c);
      const dto = await this.dto(tx, r);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'credit_interest_accrual',
        entityId: r.id,
        action: 'create',
        newData: {
          estado: dto.estado,
          base: dto.base,
          totalCentimos: dto.totalCentimos,
          lineas: dto.lineas.length,
        },
        meta: { opcion: 3, fase: '38.1', ejercicio, mes },
      });
      return dto;
    });
  }

  private accion(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
    nombre: 'aprobar' | 'anular' | 'recalcular',
    cuerpo: object,
    hacer: (tx: Tx, r: CreditInterestAccrual) => Promise<CreditInterestAccrual>,
  ): Promise<DevengoInteresesDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el devengo de intereses');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const previa = await this.leer(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/devengo-intereses-polizas/devengos/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return devengoInteresesDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, previa.year, previa.month);
      const r = await this.leer(tx, id);
      if (r.version !== version) throw precondicionFallida(r.version);
      const act = await hacer(tx, r);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'credit_interest_accrual',
        entityId: r.id,
        action: 'update',
        oldData: {
          estado: r.status,
          totalCentimos: r.totalCents.toString(),
          version: r.version,
        },
        newData: {
          estado: dto.estado,
          totalCentimos: dto.totalCentimos,
          asientoId: dto.asientoId,
          asientoReversionId: dto.asientoReversionId,
          version: dto.version,
          ...cuerpo,
        },
        meta: {
          opcion: 3,
          fase: '38.1',
          accion: nombre,
          ejercicio: r.year,
          mes: r.month,
        },
      });
      return dto;
    });
  }

  private async guardar(
    tx: Tx,
    r: CreditInterestAccrual,
    cambios: Partial<typeof creditInterestAccruals.$inferInsert>,
  ): Promise<CreditInterestAccrual> {
    const [act] = await tx
      .update(creditInterestAccruals)
      .set({
        ...cambios,
        version: sql`${creditInterestAccruals.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(creditInterestAccruals.id, r.id),
          eq(creditInterestAccruals.version, r.version),
        ),
      )
      .returning();
    if (!act) throw precondicionFallida(r.version);
    return act;
  }

  private noBorrador(accion: string) {
    return errorDevengo(
      'CREDIT_ACCRUAL_NOT_DRAFT',
      `Solo se ${accion} un devengo de intereses en borrador`,
    );
  }

  /**
   * Aprueba (otra persona) y contabiliza a fin de mes con reversión el día 1.
   * Si cambiaron movimientos, liquidaciones o tipos desde el borrador: 409
   * CREDIT_ACCRUAL_STALE (recalcular o anular).
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aprobar', {}, async (tx, r) => {
      const guardadas = await this.lineasDe(tx, r.id);
      const concepto = `Devengo de intereses de pólizas ${r.month}/${r.year}`;
      const asiento = asientoDevengoIntereses(
        guardadas.map((l) => ({
          referencia: l.referencia,
          entidad: l.entidad,
          importe: l.amountCents,
        })),
        concepto,
      );
      const c = cuadreAsiento(asiento);
      regla(() =>
        validarAprobacionDevengoIntereses({
          estado: r.status as EstadoDevengoIntereses,
          preparadoPor: r.preparedBy,
          usuario: this.usuario(),
          cuadra: c.cuadra && c.debe === r.totalCents,
        }),
      );
      await this.exigirMesAbierto(tx, r.year, r.month);
      const vigente = await this.calcular(
        tx,
        r.cutOffDate,
        r.dayBasis as BaseDevengoIntereses,
      );
      const guardada = firmaDevengoIntereses(
        guardadas.map((l) => ({
          creditLineId: l.creditLineId,
          desde: l.periodFrom,
          hasta: l.periodTo,
          numeros: l.numbers,
          tipo: l.ratePct,
          importe: l.amountCents,
        })),
      );
      if (firmaDevengoIntereses(vigente.lineas) !== guardada)
        throw errorDevengo(
          'CREDIT_ACCRUAL_STALE',
          'Movimientos, liquidaciones o tipos de las pólizas cambiaron desde el borrador: recalcúlalo o anúlalo',
        );
      const original = await this.contabilidad.contabilizarEnTx(tx, {
        companyId: r.companyId,
        fecha: r.cutOffDate,
        concepto,
        origen: 'devengo_intereses_poliza',
        origenId: r.id,
        lineas: asiento,
      });
      const reversion = await this.contabilidad.anularEnTx(
        tx,
        r.companyId,
        original.id,
        `Reversión automática del devengo de intereses de pólizas ${r.month}/${r.year}`,
        r.reversalDate,
      );
      return this.guardar(tx, r, {
        status: 'aprobado',
        approvedBy: this.usuario(),
        approvedAt: new Date(),
        journalEntryId: original.id,
        reversalEntryId: reversion.id,
      });
    });
  }

  /**
   * Recalcula un borrador con movimientos y liquidaciones vigentes. Quien
   * recalcula pasa a ser el preparador (SoD al aprobar).
   */
  recalcular(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'recalcular', {}, async (tx, r) => {
      if (r.status !== 'borrador') throw this.noBorrador('recalcula');
      await this.exigirMesAbierto(tx, r.year, r.month);
      const c = await this.calcular(
        tx,
        r.cutOffDate,
        r.dayBasis as BaseDevengoIntereses,
      );
      regla(() => exigirDevengoInteresesContabilizable(c));
      await tx
        .delete(creditInterestAccrualLines)
        .where(
          and(
            eq(creditInterestAccrualLines.companyId, r.companyId),
            eq(creditInterestAccrualLines.accrualId, r.id),
          ),
        );
      await this.insertarLineas(tx, r.id, c);
      return this.guardar(tx, r, {
        totalCents: c.total,
        linesCount: c.lineas.length,
        preparedBy: this.usuario(),
      });
    });
  }

  /** Anula un borrador con motivo (uno aprobado ya se revierte el día 1). */
  anular(id: string, motivo: string, ifMatch?: string, clave?: string) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'anular',
      { motivo },
      async (tx, r) => {
        if (r.status !== 'borrador') throw this.noBorrador('anula');
        return this.guardar(tx, r, {
          status: 'anulado',
          cancelledBy: this.usuario(),
          cancelledAt: new Date(),
          cancelReason: motivo,
        });
      },
    );
  }
}
