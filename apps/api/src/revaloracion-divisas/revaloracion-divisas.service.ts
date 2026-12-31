import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  bankAccounts,
  bankTransactions,
  fiscalPeriods,
  fxClosingRates,
  fxRevaluationLines,
  fxRevaluations,
  type DbOrTx,
  type FxClosingRate,
  type FxRevaluation,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_REVALORACION,
  ErrorCierreMensual,
  ErrorRevaloracion,
  MONEDA_FUNCIONAL_REVALORACION,
  asientoRevaloracion,
  calcularRevaloracion,
  controlRevaloracionCierre,
  cuadreAsiento,
  exigirRevaloracionContabilizable,
  fechasCierreMes,
  firmaRevaloracion,
  lineaRevaloracionTexto,
  propuestaRevaloracionDtoSchema,
  revaloracionDtoSchema,
  tipoCierreDtoSchema,
  tipoCierreEscalado,
  tipoCierreTexto,
  toCents,
  validarAprobacionRevaloracion,
  type CalculoRevaloracion,
  type ControlPrevio,
  type EstadoRevaloracion,
  type PropuestaRevaloracionDto,
  type RevaloracionDto,
  type TipoCierreDto,
  type TipoCierreUpsertInput,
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
  ...CODIGOS_CONFLICTO_REVALORACION,
  'CLOSE_PERIOD_CLOSED',
]);

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

function errorRevaloracion(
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
    if (e instanceof ErrorRevaloracion || e instanceof ErrorCierreMensual)
      throw errorRevaloracion(
        e.code,
        e.message,
        (e as { detalle?: Record<string, unknown> }).detalle,
      );
    throw e;
  }
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const VIVAS = ['borrador', 'aprobada'];

/**
 * Opción 3 · Tramo 1 (Fase 38) — Revaloración de saldos bancarios en divisa
 * al cierre de mes. Tipos de cierre por moneda y mes; la revaloración se
 * prepara en borrador y la aprueba otra persona (SoD): asiento a fin de mes
 * (+ 5720 a 7680; − 6680 a 5720) y contra-asiento el día 1 del mes
 * siguiente, en la misma transacción. Las cuentas bancarias no tienen obra:
 * el perímetro es la empresa (el rol `obra` no accede).
 */
@Injectable()
export class RevaloracionDivisasService {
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

  /** Serializa tipos, borradores y aprobación del mismo mes y empresa. */
  private async bloquearMes(tx: Tx, ejercicio: number, mes: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`revaloracion:${this.dbs.getCompanyId()}:${ejercicio}:${mes}`}))`,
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
      throw errorRevaloracion(
        'CLOSE_PERIOD_CLOSED',
        `El periodo ${mes}/${ejercicio} está cerrado`,
      );
  }

  /* ───────────────────────────── tipos de cierre ───────────────────────────── */

  private tipoDto(t: FxClosingRate): TipoCierreDto {
    return tipoCierreDtoSchema.parse({
      id: t.id,
      ejercicio: t.year,
      mes: t.month,
      moneda: t.currency,
      tipo: tipoCierreTexto(tipoCierreEscalado(t.rate)),
      fuente: t.source,
      fijadoPor: t.setBy,
      actualizadoEn: t.updatedAt.toISOString(),
      version: t.version,
    });
  }

  private async filasTipos(ex: DbOrTx, ejercicio: number, mes: number) {
    return ex
      .select()
      .from(fxClosingRates)
      .where(
        and(
          eq(fxClosingRates.companyId, this.dbs.getCompanyId()),
          eq(fxClosingRates.year, ejercicio),
          eq(fxClosingRates.month, mes),
        ),
      )
      .orderBy(asc(fxClosingRates.currency));
  }

  async tipos(ejercicio: number, mes: number): Promise<TipoCierreDto[]> {
    this.fechas(ejercicio, mes);
    return (await this.filasTipos(this.dbs.db, ejercicio, mes)).map((t) =>
      this.tipoDto(t),
    );
  }

  /**
   * Alta (sin `If-Match`) o corrección (`If-Match` de su versión) del tipo de
   * cierre de una moneda. Con una revaloración aprobada en el mes: 409
   * FX_RATE_LOCKED (se corrige anulando con asientos, no cambiando el tipo).
   */
  async fijarTipo(
    ejercicio: number,
    mes: number,
    moneda: string,
    input: TipoCierreUpsertInput,
    ifMatch?: string,
    clave?: string,
  ): Promise<TipoCierreDto> {
    this.fechas(ejercicio, mes);
    const tipo = regla(() => tipoCierreTexto(tipoCierreEscalado(input.tipo)));
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/revaloracion-divisas/periodos/${ejercicio}/${mes}/tipos/${moneda}`,
        metodo: 'PUT',
        cuerpo: input,
        contexto: { ejercicio, mes, moneda, ifMatch: ifMatch ?? null },
      });
      if (idem.repetida) return tipoCierreDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, ejercicio, mes);
      await this.exigirMesAbierto(tx, ejercicio, mes);
      const [aprobada] = await tx
        .select({ id: fxRevaluations.id })
        .from(fxRevaluations)
        .where(
          and(
            eq(fxRevaluations.companyId, companyId),
            eq(fxRevaluations.year, ejercicio),
            eq(fxRevaluations.month, mes),
            eq(fxRevaluations.status, 'aprobada'),
          ),
        );
      if (aprobada)
        throw errorRevaloracion(
          'FX_RATE_LOCKED',
          `La revaloración de ${mes}/${ejercicio} ya está aprobada: el tipo no se cambia`,
          { revaloracionId: aprobada.id },
        );
      const [previa] = await tx
        .select()
        .from(fxClosingRates)
        .where(
          and(
            eq(fxClosingRates.companyId, companyId),
            eq(fxClosingRates.year, ejercicio),
            eq(fxClosingRates.month, mes),
            eq(fxClosingRates.currency, moneda),
          ),
        );
      let fila: FxClosingRate;
      if (previa) {
        const version = exigirIfMatchPositivo(ifMatch, 'el tipo de cierre');
        if (version !== previa.version)
          throw precondicionFallida(previa.version);
        const [act] = await tx
          .update(fxClosingRates)
          .set({
            rate: tipo,
            source: input.fuente ?? null,
            setBy: this.usuario(),
            version: sql`${fxClosingRates.version} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(fxClosingRates.id, previa.id),
              eq(fxClosingRates.version, previa.version),
            ),
          )
          .returning();
        if (!act) throw precondicionFallida(previa.version);
        fila = act;
      } else {
        if (ifMatch !== undefined) throw precondicionFallida(0);
        [fila] = await tx
          .insert(fxClosingRates)
          .values({
            companyId,
            year: ejercicio,
            month: mes,
            currency: moneda,
            rate: tipo,
            source: input.fuente ?? null,
            setBy: this.usuario(),
          })
          .returning();
      }
      const dto = this.tipoDto(fila);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'fx_closing_rate',
        entityId: fila.id,
        action: previa ? 'update' : 'create',
        oldData: previa
          ? {
              tipo: tipoCierreTexto(tipoCierreEscalado(previa.rate)),
              fuente: previa.source,
              version: previa.version,
            }
          : null,
        newData: { tipo: dto.tipo, fuente: dto.fuente, version: dto.version },
        meta: { opcion: 3, tramo: 1, ejercicio, mes, moneda },
      });
      return dto;
    });
  }

  /* ───────────────────────────── cálculo ───────────────────────────── */

  /**
   * Saldo en divisa y contravalor histórico por cuenta bancaria en moneda
   * extranjera con los movimientos de su moneda hasta el corte, valorados al
   * tipo de cierre del mes.
   */
  private async calcular(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
    corte: string,
  ): Promise<{ calculo: CalculoRevaloracion; tipos: FxClosingRate[] }> {
    const companyId = this.dbs.getCompanyId();
    const cuentas = await ex
      .select({
        id: bankAccounts.id,
        nombre: bankAccounts.name,
        moneda: bankAccounts.currency,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          isNull(bankAccounts.deletedAt),
          ne(bankAccounts.currency, MONEDA_FUNCIONAL_REVALORACION),
        ),
      );
    const saldos =
      cuentas.length === 0
        ? []
        : await ex
            .select({
              cuenta: bankTransactions.bankAccountId,
              divisa: sql<string>`coalesce(sum(${bankTransactions.originalAmount}), 0)::text`,
              eur: sql<string>`coalesce(sum(${bankTransactions.amount}), 0)::text`,
            })
            .from(bankTransactions)
            .innerJoin(
              bankAccounts,
              eq(bankAccounts.id, bankTransactions.bankAccountId),
            )
            .where(
              and(
                eq(bankTransactions.companyId, companyId),
                inArray(
                  bankTransactions.bankAccountId,
                  cuentas.map((c) => c.id),
                ),
                eq(bankTransactions.currency, bankAccounts.currency),
                lte(bankTransactions.transactionDate, corte),
              ),
            )
            .groupBy(bankTransactions.bankAccountId);
    const porCuenta = new Map(saldos.map((s) => [s.cuenta, s]));
    const tipos = await this.filasTipos(ex, ejercicio, mes);
    const calculo = regla(() =>
      calcularRevaloracion({
        cuentas: cuentas.map((c) => ({
          bankAccountId: c.id,
          nombre: c.nombre,
          moneda: c.moneda,
          saldoDivisa: toCents(porCuenta.get(c.id)?.divisa ?? '0'),
          contravalorHistorico: toCents(porCuenta.get(c.id)?.eur ?? '0'),
        })),
        tipos: new Map(tipos.map((t) => [t.currency, t.rate])),
      }),
    );
    return { calculo, tipos };
  }

  /**
   * Fase 38.2 — control `revaloracion_divisas` del checklist de cierre
   * (con `ex` se recalcula dentro de la transacción del cierre).
   */
  async controlCierre(
    ex: DbOrTx,
    ejercicio: number,
    mes: number,
  ): Promise<ControlPrevio> {
    const f = this.fechas(ejercicio, mes);
    const [aprobada] = await ex
      .select({ neto: fxRevaluations.netCents })
      .from(fxRevaluations)
      .where(
        and(
          eq(fxRevaluations.companyId, this.dbs.getCompanyId()),
          eq(fxRevaluations.year, ejercicio),
          eq(fxRevaluations.month, mes),
          eq(fxRevaluations.status, 'aprobada'),
        ),
      );
    const calculo = aprobada
      ? { lineas: [], ganancias: 0n, perdidas: 0n, monedasSinTipo: [] }
      : (await this.calcular(ex, ejercicio, mes, f.hasta)).calculo;
    return controlRevaloracionCierre({ calculo, aprobada: aprobada ?? null });
  }

  async propuesta(
    ejercicio: number,
    mes: number,
  ): Promise<PropuestaRevaloracionDto> {
    const f = this.fechas(ejercicio, mes);
    const { calculo: c, tipos } = await this.calcular(
      this.dbs.db,
      ejercicio,
      mes,
      f.hasta,
    );
    return propuestaRevaloracionDtoSchema.parse({
      ejercicio,
      mes,
      fechaCorte: f.hasta,
      fechaReversion: f.reversion,
      tipos: tipos.map((t) => this.tipoDto(t)),
      lineas: c.lineas.map(lineaRevaloracionTexto),
      gananciasCentimos: c.ganancias.toString(),
      perdidasCentimos: c.perdidas.toString(),
      netoCentimos: c.neto.toString(),
      cuentasSinDiferencia: c.cuentasSinDiferencia,
      monedasSinTipo: c.monedasSinTipo,
    });
  }

  /* ───────────────────────────── lectura ───────────────────────────── */

  private async leer(ex: DbOrTx, id: string): Promise<FxRevaluation> {
    const [r] = await ex
      .select()
      .from(fxRevaluations)
      .where(
        and(
          eq(fxRevaluations.companyId, this.dbs.getCompanyId()),
          eq(fxRevaluations.id, id),
        ),
      );
    if (!r)
      throw errorRevaloracion(
        'FX_REVALUATION_NOT_FOUND',
        'Revaloración no encontrada',
      );
    return r;
  }

  private async lineasDe(ex: DbOrTx, id: string) {
    return ex
      .select({
        position: fxRevaluationLines.position,
        bankAccountId: fxRevaluationLines.bankAccountId,
        nombre: bankAccounts.name,
        currency: fxRevaluationLines.currency,
        foreignBalanceCents: fxRevaluationLines.foreignBalanceCents,
        bookEurCents: fxRevaluationLines.bookEurCents,
        rate: fxRevaluationLines.rate,
        valuedEurCents: fxRevaluationLines.valuedEurCents,
        differenceCents: fxRevaluationLines.differenceCents,
        account: fxRevaluationLines.account,
      })
      .from(fxRevaluationLines)
      .innerJoin(
        bankAccounts,
        eq(bankAccounts.id, fxRevaluationLines.bankAccountId),
      )
      .where(
        and(
          eq(fxRevaluationLines.companyId, this.dbs.getCompanyId()),
          eq(fxRevaluationLines.revaluationId, id),
        ),
      )
      .orderBy(asc(fxRevaluationLines.position));
  }

  private async dto(ex: DbOrTx, r: FxRevaluation): Promise<RevaloracionDto> {
    const lineas = await this.lineasDe(ex, r.id);
    return revaloracionDtoSchema.parse({
      id: r.id,
      ejercicio: r.year,
      mes: r.month,
      estado: r.status,
      fechaCorte: r.cutOffDate,
      fechaReversion: r.reversalDate,
      gananciasCentimos: r.gainCents.toString(),
      perdidasCentimos: r.lossCents.toString(),
      netoCentimos: r.netCents.toString(),
      lineas: lineas.map((l) => ({
        posicion: l.position,
        bankAccountId: l.bankAccountId,
        nombre: l.nombre,
        moneda: l.currency,
        saldoDivisaCentimos: l.foreignBalanceCents.toString(),
        contravalorHistoricoCentimos: l.bookEurCents.toString(),
        tipo: tipoCierreTexto(tipoCierreEscalado(l.rate)),
        contravalorCierreCentimos: l.valuedEurCents.toString(),
        diferenciaCentimos: l.differenceCents.toString(),
        cuenta: l.account,
      })),
      preparadaPor: r.preparedBy,
      aprobadaPor: r.approvedBy,
      aprobadaEn: iso(r.approvedAt),
      asientoId: r.journalEntryId,
      asientoReversionId: r.reversalEntryId,
      motivoAnulacion: r.cancelReason,
      version: r.version,
    });
  }

  async listar(ejercicio: number, mes: number): Promise<RevaloracionDto[]> {
    this.fechas(ejercicio, mes);
    const filas = await this.dbs.db
      .select()
      .from(fxRevaluations)
      .where(
        and(
          eq(fxRevaluations.companyId, this.dbs.getCompanyId()),
          eq(fxRevaluations.year, ejercicio),
          eq(fxRevaluations.month, mes),
        ),
      )
      .orderBy(desc(fxRevaluations.createdAt));
    const out: RevaloracionDto[] = [];
    for (const r of filas) out.push(await this.dto(this.dbs.db, r));
    return out;
  }

  async obtener(id: string): Promise<RevaloracionDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  /* ───────────────────────────── mutaciones ───────────────────────────── */

  private async insertarLineas(
    tx: Tx,
    revaluationId: string,
    c: CalculoRevaloracion,
  ) {
    await tx.insert(fxRevaluationLines).values(
      c.lineas.map((l) => ({
        companyId: this.dbs.getCompanyId(),
        revaluationId,
        position: l.posicion,
        bankAccountId: l.bankAccountId,
        currency: l.moneda,
        foreignBalanceCents: l.saldoDivisa,
        bookEurCents: l.contravalorHistorico,
        rate: l.tipo,
        valuedEurCents: l.contravalorCierre,
        differenceCents: l.diferencia,
        account: l.cuenta,
      })),
    );
  }

  async crear(
    ejercicio: number,
    mes: number,
    clave?: string,
  ): Promise<RevaloracionDto> {
    const f = this.fechas(ejercicio, mes);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/revaloracion-divisas/periodos/${ejercicio}/${mes}/revaloraciones`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { ejercicio, mes },
      });
      if (idem.repetida) return revaloracionDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, ejercicio, mes);
      await this.exigirMesAbierto(tx, ejercicio, mes);
      const [viva] = await tx
        .select({ id: fxRevaluations.id })
        .from(fxRevaluations)
        .where(
          and(
            eq(fxRevaluations.companyId, companyId),
            eq(fxRevaluations.year, ejercicio),
            eq(fxRevaluations.month, mes),
            inArray(fxRevaluations.status, VIVAS),
          ),
        );
      if (viva)
        throw errorRevaloracion(
          'FX_REVALUATION_EXISTS',
          `Ya hay una revaloración viva de ${mes}/${ejercicio}`,
          { revaloracionId: viva.id },
        );
      const { calculo: c } = await this.calcular(tx, ejercicio, mes, f.hasta);
      regla(() => exigirRevaloracionContabilizable(c));
      const [r] = await tx
        .insert(fxRevaluations)
        .values({
          companyId,
          year: ejercicio,
          month: mes,
          cutOffDate: f.hasta,
          reversalDate: f.reversion,
          gainCents: c.ganancias,
          lossCents: c.perdidas,
          netCents: c.neto,
          linesCount: c.lineas.length,
          preparedBy: this.usuario(),
        })
        .returning();
      await this.insertarLineas(tx, r.id, c);
      const dto = await this.dto(tx, r);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'fx_revaluation',
        entityId: r.id,
        action: 'create',
        newData: {
          estado: dto.estado,
          gananciasCentimos: dto.gananciasCentimos,
          perdidasCentimos: dto.perdidasCentimos,
          netoCentimos: dto.netoCentimos,
          lineas: dto.lineas.length,
        },
        meta: { opcion: 3, tramo: 1, ejercicio, mes },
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
    hacer: (tx: Tx, r: FxRevaluation) => Promise<FxRevaluation>,
  ): Promise<RevaloracionDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la revaloración');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const previa = await this.leer(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/revaloracion-divisas/revaloraciones/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return revaloracionDtoSchema.parse(idem.respuesta);
      await this.bloquearMes(tx, previa.year, previa.month);
      const r = await this.leer(tx, id);
      if (r.version !== version) throw precondicionFallida(r.version);
      const act = await hacer(tx, r);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'fx_revaluation',
        entityId: r.id,
        action: 'update',
        oldData: {
          estado: r.status,
          netoCentimos: r.netCents.toString(),
          version: r.version,
        },
        newData: {
          estado: dto.estado,
          netoCentimos: dto.netoCentimos,
          asientoId: dto.asientoId,
          asientoReversionId: dto.asientoReversionId,
          version: dto.version,
          ...cuerpo,
        },
        meta: {
          opcion: 3,
          tramo: 1,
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
    r: FxRevaluation,
    cambios: Partial<typeof fxRevaluations.$inferInsert>,
  ): Promise<FxRevaluation> {
    const [act] = await tx
      .update(fxRevaluations)
      .set({
        ...cambios,
        version: sql`${fxRevaluations.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(eq(fxRevaluations.id, r.id), eq(fxRevaluations.version, r.version)),
      )
      .returning();
    if (!act) throw precondicionFallida(r.version);
    return act;
  }

  private noBorrador(accion: string) {
    return errorRevaloracion(
      'FX_REVALUATION_NOT_DRAFT',
      `Solo se ${accion} una revaloración en borrador`,
    );
  }

  /**
   * Aprueba (otra persona) y contabiliza a fin de mes con reversión el día 1.
   * Si cambiaron saldos, contravalores o tipos desde el borrador: 409
   * FX_REVALUATION_STALE (recalcular o anular).
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aprobar', {}, async (tx, r) => {
      const guardadas = await this.lineasDe(tx, r.id);
      const concepto = `Revaloración de divisas ${r.month}/${r.year}`;
      const asiento = asientoRevaloracion(
        guardadas.map((l) => ({
          nombre: l.nombre,
          moneda: l.currency,
          diferencia: l.differenceCents,
        })),
        concepto,
      );
      const c = cuadreAsiento(asiento);
      regla(() =>
        validarAprobacionRevaloracion({
          estado: r.status as EstadoRevaloracion,
          preparadaPor: r.preparedBy,
          usuario: this.usuario(),
          cuadra: c.cuadra && c.debe === r.gainCents + r.lossCents,
        }),
      );
      await this.exigirMesAbierto(tx, r.year, r.month);
      const { calculo } = await this.calcular(
        tx,
        r.year,
        r.month,
        r.cutOffDate,
      );
      const vigente =
        calculo.monedasSinTipo.length === 0
          ? firmaRevaloracion(calculo.lineas)
          : 'sin-tipo';
      const guardada = firmaRevaloracion(
        guardadas.map((l) => ({
          bankAccountId: l.bankAccountId,
          saldoDivisa: l.foreignBalanceCents,
          contravalorHistorico: l.bookEurCents,
          tipo: l.rate,
          diferencia: l.differenceCents,
        })),
      );
      if (vigente !== guardada)
        throw errorRevaloracion(
          'FX_REVALUATION_STALE',
          'Saldos, contravalores o tipos de cierre cambiaron desde el borrador: recalcúlala o anúlala',
        );
      const original = await this.contabilidad.contabilizarEnTx(tx, {
        companyId: r.companyId,
        fecha: r.cutOffDate,
        concepto,
        origen: 'revaloracion_divisa',
        origenId: r.id,
        lineas: asiento,
      });
      const reversion = await this.contabilidad.anularEnTx(
        tx,
        r.companyId,
        original.id,
        `Reversión automática de la revaloración de divisas ${r.month}/${r.year}`,
        r.reversalDate,
      );
      return this.guardar(tx, r, {
        status: 'aprobada',
        approvedBy: this.usuario(),
        approvedAt: new Date(),
        journalEntryId: original.id,
        reversalEntryId: reversion.id,
      });
    });
  }

  /**
   * Recalcula un borrador con los saldos y tipos vigentes. Quien recalcula
   * pasa a ser el preparador (SoD al aprobar).
   */
  recalcular(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'recalcular', {}, async (tx, r) => {
      if (r.status !== 'borrador') throw this.noBorrador('recalcula');
      await this.exigirMesAbierto(tx, r.year, r.month);
      const { calculo: c } = await this.calcular(
        tx,
        r.year,
        r.month,
        r.cutOffDate,
      );
      regla(() => exigirRevaloracionContabilizable(c));
      await tx
        .delete(fxRevaluationLines)
        .where(
          and(
            eq(fxRevaluationLines.companyId, r.companyId),
            eq(fxRevaluationLines.revaluationId, r.id),
          ),
        );
      await this.insertarLineas(tx, r.id, c);
      return this.guardar(tx, r, {
        gainCents: c.ganancias,
        lossCents: c.perdidas,
        netCents: c.neto,
        linesCount: c.lineas.length,
        preparedBy: this.usuario(),
      });
    });
  }

  /** Anula un borrador con motivo (una aprobada ya se revierte el día 1). */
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
          status: 'anulada',
          cancelledBy: this.usuario(),
          cancelledAt: new Date(),
          cancelReason: motivo,
        });
      },
    );
  }
}
