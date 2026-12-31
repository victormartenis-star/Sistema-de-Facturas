import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  SQL,
} from 'drizzle-orm';
import {
  abcRuns,
  cashInvestments,
  closePolicies,
  contacts,
  costCenters,
  fiscalPeriods,
  fiscalYearClosings,
  invoiceLineCostCenterSplits,
  invoiceLines,
  invoices,
  journalEntries,
  medicionesSubcontrata,
  journalEntryLines,
  ledgerAccounts,
  paymentMilestones,
  paymentSettlements,
  projects,
  type ClosePolicy,
  type JournalEntry,
  type LedgerAccount,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  cuentaRecurrentePorDefecto,
  AsientoAnularInput,
  AsientoCreateInput,
  AsientoDto,
  CuentaContableDto,
  CuentaCreateInput,
  CuentaUpdateInput,
  LibroMayorDto,
  LineaPropuesta,
  OrigenAsiento,
  PeriodoContableDto,
  ResultadoInterfazDto,
  SumasSaldosDto,
  TipoCuenta,
  asientoAnularSchema,
  asientoCreateSchema,
  asientoDesdeFactura,
  destinosLineaFactura,
  asientoDesdeVencimiento,
  centsToNumeric,
  cuentaCreateSchema,
  cuentaUpdateSchema,
  errorCuadre,
  esCuentaTercero,
  CUENTA_TALONES_TRANSITO,
  filasSumasSaldos,
  fromCents,
  lineasContraAsiento,
  periodoDeFecha,
  planContableBase,
  saldoNatural,
  sumCents,
  tipoCuentaPorCodigo,
  toCents,
  MOTIVO_MINIMO_BYPASS_CIERRE,
  cierreTecnicoSchema,
  politicaCierreSchema,
  politicaCierreTecnico,
  type CierreTecnicoInput,
  type DecisionCierreTecnico,
  type ModoCierreTecnico,
  type PoliticaCierreDto,
  type PoliticaCierreInput,
} from '@erp/shared';
import { AuditService, type EntradaAuditoria } from '../audit/audit.service';
import {
  getRequestContext,
  usuarioPersistible,
} from '../common/request-context';
import { cambiarEstado } from '../common/cambiar-estado';
import { fechaOperacion } from '../common/fecha-operacion';
import { exigirVersionActivo, verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import {
  acumularSaldosEnTx,
  siguienteNumeroEnTx,
} from '../libro-mayor/saldos-mensuales';

/** Máximo de documentos que procesa una pasada de la interfaz contable. */
const LOTE_INTERFAZ = 500;
/** Máximo de movimientos que devuelve el libro mayor en una consulta. */
const LIMITE_MAYOR = 2000;

type AlCerrarMes = (
  tx: Tx,
  companyId: string,
  ejercicio: number,
  mes: number,
) => Promise<void>;

export interface NuevoAsiento {
  companyId: string;
  fecha: string;
  concepto: string;
  origen: OrigenAsiento;
  origenId: string | null;
  reversesId?: string | null;
  lineas: (LineaPropuesta & { contactId?: string | null })[];
  /**
   * Tercero del asiento: se anota en las líneas de cuentas de tercero
   * (430/400/438/407) que no traigan el suyo, para conciliar por tercero.
   */
  contactId?: string | null;
  /**
   * Solo el cierre del ejercicio (y su reversión): no comprueba el bloqueo
   * del ejercicio ni el del mes, porque los toma el propio cierre.
   */
  cierreEjercicio?: boolean;
}

/** Clave del bloqueo consultivo de un ejercicio (compartido al contabilizar). */
export function claveBloqueoEjercicio(companyId: string, ejercicio: number) {
  return `ejercicio:${companyId}:${ejercicio}`;
}

export function ejercicioCerrado(ejercicio: number): HttpException {
  return new ConflictException({
    code: 'FISCAL_YEAR_CLOSED',
    message: `El ejercicio ${ejercicio} está cerrado: no admite más asientos (revierte el cierre si es imprescindible)`,
  });
}

function cuentaToDto(c: LedgerAccount): CuentaContableDto {
  return {
    id: c.id,
    codigo: c.code,
    nombre: c.name,
    tipo: c.type as TipoCuenta,
    imputable: c.postable,
    activa: c.isActive,
    version: c.version,
  };
}

export const cuentaAuditable = (cuenta: LedgerAccount) => ({
  ...cuenta,
  umbralDesgloseCentimos: cuenta.umbralDesgloseCentimos?.toString() ?? null,
});

export function periodoCerrado(ejercicio: number, mes: number): HttpException {
  return new ConflictException({
    code: 'FISCAL_PERIOD_CLOSED',
    message: `El período ${String(mes).padStart(2, '0')}/${ejercicio} está cerrado: reábrelo o usa una fecha de un período abierto`,
  });
}

function validarPeriodoFiscal(ejercicio: number, mes: number): void {
  if (
    !Number.isInteger(mes) ||
    mes < 1 ||
    mes > 12 ||
    ejercicio < 2000 ||
    ejercicio > 2100
  ) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_PERIOD_INVALID',
      message: 'Período no válido: ejercicio 2000-2100 y mes 1-12',
    });
  }
}

/** Error RFC 7807 de una decisión negativa de `politicaCierreTecnico`. */
function errorCierreTecnico(
  codigo: NonNullable<DecisionCierreTecnico['errorCode']>,
): HttpException {
  switch (codigo) {
    case 'CLOSE_TECHNICAL_FORBIDDEN':
      return new ConflictException({
        code: codigo,
        message:
          'La empresa exige cerrar desde el Close Cockpit (modo estricto). Un admin puede forzarlo con motivo.',
      });
    case 'CLOSE_BYPASS_FORBIDDEN':
      return new ForbiddenException({
        code: codigo,
        message:
          'Solo un admin puede forzar el cierre técnico en modo estricto',
      });
    default:
      return new UnprocessableEntityException({
        code: codigo,
        message: `Forzar el cierre técnico exige un motivo de al menos ${MOTIVO_MINIMO_BYPASS_CIERRE} caracteres`,
      });
  }
}

function politicaDto(p: ClosePolicy | undefined): PoliticaCierreDto {
  return {
    modo: (p?.mode ?? 'compatible') as ModoCierreTecnico,
    version: p?.version ?? 0,
    actualizadaEn: p?.updatedAt.toISOString() ?? null,
    actualizadaPor: p?.updatedBy ?? null,
  };
}

@Injectable()
export class ContabilidadService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Trabajo de otros módulos al cerrar un mes, por cualquiera de las vías de
   * cierre (covenants de la Fase 71). Va en la transacción del cierre.
   */
  private readonly alCerrar: AlCerrarMes[] = [];

  alCerrarMes(fn: AlCerrarMes) {
    this.alCerrar.push(fn);
  }

  private async avisarMesCerrado(...a: Parameters<AlCerrarMes>) {
    for (const fn of this.alCerrar) await fn(...a);
  }

  /* ─────────────────────────── plan de cuentas ─────────────────────────── */

  /** Crea las cuentas del PGC base que falten (idempotente). Devuelve cuántas creó. */
  async inicializarPlan(): Promise<{ creadas: number }> {
    const companyId = this.dbs.getCompanyId();
    const creadas = await this.dbs.db.transaction((tx) =>
      this.asegurarPlan(tx, companyId),
    );
    return { creadas };
  }

  private async asegurarPlan(tx: Tx, companyId: string): Promise<number> {
    const filas = await tx
      .insert(ledgerAccounts)
      .values(
        planContableBase().map((c) => ({
          companyId,
          code: c.codigo,
          name: c.nombre,
          type: c.tipo,
          postable: c.imputable,
          recurrente: cuentaRecurrentePorDefecto(c.codigo),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: ledgerAccounts.id });
    return filas.length;
  }

  async listarCuentas(opciones: {
    q?: string;
    soloImputables?: boolean;
  }): Promise<CuentaContableDto[]> {
    const companyId = this.dbs.getCompanyId();
    const filtros: SQL[] = [eq(ledgerAccounts.companyId, companyId)];
    if (opciones.soloImputables)
      filtros.push(eq(ledgerAccounts.postable, true));
    if (opciones.q) {
      const patron = `%${opciones.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      filtros.push(
        sql`(${ledgerAccounts.code} LIKE ${patron} OR ${ledgerAccounts.name} ILIKE ${patron})`,
      );
    }
    const filas = await this.dbs.db
      .select()
      .from(ledgerAccounts)
      .where(and(...filtros))
      .orderBy(asc(ledgerAccounts.code));
    return filas.map(cuentaToDto);
  }

  async crearCuenta(input: CuentaCreateInput): Promise<CuentaContableDto> {
    const companyId = this.dbs.getCompanyId();
    const data = cuentaCreateSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const [creada] = await tx
        .insert(ledgerAccounts)
        .values({
          companyId,
          code: data.codigo,
          name: data.nombre,
          type: data.tipo ?? tipoCuentaPorCodigo(data.codigo),
          postable: data.imputable,
          recurrente: cuentaRecurrentePorDefecto(data.codigo),
        })
        .onConflictDoNothing()
        .returning();
      if (!creada) {
        throw new ConflictException({
          code: 'LEDGER_ACCOUNT_DUPLICATE',
          message: `Ya existe la cuenta ${data.codigo}`,
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'ledger_account',
        entityId: creada.id,
        action: 'create',
        newData: creada,
      });
      return cuentaToDto(creada);
    });
  }

  async actualizarCuenta(
    id: string,
    input: CuentaUpdateInput,
    versionEsperada: number | undefined,
  ): Promise<CuentaContableDto> {
    const companyId = this.dbs.getCompanyId();
    const data = cuentaUpdateSchema.parse(input);
    return this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.id, id),
            eq(ledgerAccounts.companyId, companyId),
          ),
        )
        .for('no key update')
        .limit(1);
      if (!actual) throw this.cuentaNoEncontrada(id);
      verificarVersion(actual.version, versionEsperada);
      const [nueva] = await tx
        .update(ledgerAccounts)
        .set({
          ...(data.nombre !== undefined && { name: data.nombre }),
          ...(data.activa !== undefined && { isActive: data.activa }),
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.id, id),
          ),
        )
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'ledger_account',
        entityId: id,
        action: 'update',
        oldData: cuentaAuditable(actual),
        newData: cuentaAuditable(nueva),
      });
      return cuentaToDto(nueva);
    });
  }

  private cuentaNoEncontrada(ref: string): HttpException {
    return new NotFoundException({
      code: 'LEDGER_ACCOUNT_NOT_FOUND',
      message: `Cuenta contable no encontrada: ${ref}`,
    });
  }

  /* ─────────────────────────────── asientos ─────────────────────────────── */

  /**
   * Núcleo de contabilización. Serializa por período (cierre concurrente) y
   * por ejercicio (numeración correlativa) con bloqueos consultivos de
   * transacción; el cuadre se comprueba aquí y, de respaldo, en el trigger
   * diferido de la base.
   */
  private async contabilizar(
    tx: Tx,
    a: NuevoAsiento,
    auditoria?: EntradaAuditoria[],
  ): Promise<JournalEntry> {
    const descuadre = errorCuadre(a.lineas);
    if (descuadre) {
      throw new UnprocessableEntityException({
        code: 'JOURNAL_ENTRY_UNBALANCED',
        message: descuadre,
      });
    }
    const { ejercicio, mes } = periodoDeFecha(a.fecha);
    // Orden de bloqueos (sin interbloqueos con el cierre del ejercicio):
    // primero el ejercicio (compartido; el cierre lo toma exclusivo y ya lo
    // tiene), después el período.
    if (!a.cierreEjercicio) {
      await tx.execute(
        sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(a.companyId, ejercicio)}))`,
      );
      const [cerrado] = await tx
        .select({ id: fiscalYearClosings.id })
        .from(fiscalYearClosings)
        .where(
          and(
            eq(fiscalYearClosings.companyId, a.companyId),
            eq(fiscalYearClosings.year, ejercicio),
            eq(fiscalYearClosings.status, 'cerrado'),
          ),
        )
        .limit(1);
      if (cerrado) throw ejercicioCerrado(ejercicio);
    }
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`periodo:${a.companyId}:${ejercicio}:${mes}`}))`,
    );
    const [periodo] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, a.companyId),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      )
      .limit(1);
    // Los asientos del propio cierre van al 31-12 / 01-01 aunque el mes esté
    // cerrado (el equivalente a los períodos especiales 13-16 de SAP).
    if (periodo?.status === 'cerrado' && !a.cierreEjercicio) {
      throw periodoCerrado(ejercicio, mes);
    }

    // Cuentas: deben existir, estar activas y ser imputables.
    const codigos = [...new Set(a.lineas.map((l) => l.cuenta))];
    const cuentas = await tx
      .select()
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, a.companyId),
          inArray(ledgerAccounts.code, codigos),
        ),
      );
    const porCodigo = new Map(cuentas.map((c) => [c.code, c]));
    for (const codigo of codigos) {
      const c = porCodigo.get(codigo);
      if (!c) {
        throw new UnprocessableEntityException({
          code: 'LEDGER_ACCOUNT_NOT_FOUND',
          message: `La cuenta ${codigo} no existe en el plan contable`,
        });
      }
      if (!c.postable || !c.isActive || c.bloqueada) {
        throw new UnprocessableEntityException({
          code: 'LEDGER_ACCOUNT_NOT_POSTABLE',
          message: `La cuenta ${codigo} ${c.bloqueada ? 'está bloqueada' : c.isActive ? 'es de agrupación y no admite apuntes' : 'está dada de baja'}`,
        });
      }
    }

    // Obras de la imputación analítica: deben ser de la empresa.
    const obras = [
      ...new Set(
        a.lineas.map((l) => l.projectId).filter((p): p is string => !!p),
      ),
    ];
    if (obras.length > 0) {
      const encontradas = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(eq(projects.companyId, a.companyId), inArray(projects.id, obras)),
        );
      if (encontradas.length !== obras.length) {
        throw new UnprocessableEntityException({
          code: 'PROJECT_NOT_FOUND',
          message: 'Alguna obra de la imputación analítica no existe',
        });
      }
    }

    // Centros de coste (CO-OM): de la empresa, excluyentes con la obra y
    // activos (un contra-asiento sí admite centros dados de baja).
    if (a.lineas.some((l) => l.projectId && l.costCenterId)) {
      throw new UnprocessableEntityException({
        code: 'COST_CENTER_PROJECT_CONFLICT',
        message: 'Un apunte va a una obra o a un centro de coste, no a ambos',
      });
    }
    const centros = [
      ...new Set(
        a.lineas.map((l) => l.costCenterId).filter((c): c is string => !!c),
      ),
    ];
    if (centros.length > 0) {
      const encontrados = await tx
        .select({ id: costCenters.id, activo: costCenters.isActive })
        .from(costCenters)
        .where(
          and(
            eq(costCenters.companyId, a.companyId),
            inArray(costCenters.id, centros),
          ),
        );
      if (encontrados.length !== centros.length) {
        throw new UnprocessableEntityException({
          code: 'COST_CENTER_NOT_FOUND',
          message: 'Algún centro de coste de la imputación no existe',
        });
      }
      if (!a.reversesId && encontrados.some((c) => !c.activo)) {
        throw new UnprocessableEntityException({
          code: 'COST_CENTER_INACTIVE',
          message: 'No se imputa a un centro de coste inactivo',
        });
      }
    }

    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`asiento:${a.companyId}:${ejercicio}`}))`,
    );
    // Tramo 53.0: correlativa sin huecos, con el 1 reservado a la apertura
    // cuando el ejercicio tiene continuidad (mismo criterio que el trigger).
    const siguiente = await siguienteNumeroEnTx(
      tx,
      a.companyId,
      ejercicio,
      a.origen,
    );
    let origenAnulado: string | null = null;
    if (a.reversesId) {
      const [o] = await tx
        .select({ source: journalEntries.source })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.id, a.reversesId),
            eq(journalEntries.companyId, a.companyId),
          ),
        )
        .limit(1);
      origenAnulado = o?.source ?? null;
    }

    const total = sumCents(a.lineas.map((l) => toCents(l.debe)));
    const [asiento] = await tx
      .insert(journalEntries)
      .values({
        companyId: a.companyId,
        number: Number(siguiente),
        fiscalYear: ejercicio,
        entryDate: a.fecha,
        description: a.concepto.slice(0, 240),
        source: a.origen,
        sourceId: a.origenId,
        reversesId: a.reversesId ?? null,
        totalAmount: centsToNumeric(total),
        createdBy: usuarioPersistible(),
      })
      .returning();
    await tx.insert(journalEntryLines).values(
      a.lineas.map((l, i) => ({
        companyId: a.companyId,
        entryId: asiento.id,
        lineNo: i + 1,
        accountId: porCodigo.get(l.cuenta)!.id,
        debit: centsToNumeric(toCents(l.debe)),
        credit: centsToNumeric(toCents(l.haber)),
        projectId: l.projectId ?? null,
        costCenterId: l.costCenterId ?? null,
        description: l.concepto ? l.concepto.slice(0, 240) : null,
        contactId: esCuentaTercero(l.cuenta)
          ? (l.contactId ?? a.contactId ?? null)
          : null,
      })),
    );
    // Saldos mensuales precalculados (ADR-F2) en la misma transacción.
    await acumularSaldosEnTx(tx, {
      companyId: a.companyId,
      ejercicio,
      mesNatural: mes,
      origen: a.origen,
      origenAnulado,
      apuntes: a.lineas.map((l) => ({
        accountId: porCodigo.get(l.cuenta)!.id,
        debitCents: toCents(l.debe),
        creditCents: toCents(l.haber),
      })),
    });
    const evento: EntradaAuditoria = {
      entityType: 'journal_entry',
      entityId: asiento.id,
      action: 'create',
      newData: { ...asiento, lineas: a.lineas },
    };
    if (auditoria) auditoria.push(evento);
    else await this.audit.registrar(tx, evento);
    return asiento;
  }

  /**
   * Asiento generado por otro módulo (amortización, baja de inmovilizado)
   * dentro de SU transacción: mismas reglas de cuadre, cuentas, período
   * cerrado y numeración que cualquier asiento. Asegura antes el plan base.
   */
  async contabilizarEnTx(
    tx: Tx,
    a: NuevoAsiento,
    auditoria?: EntradaAuditoria[],
  ): Promise<JournalEntry> {
    await this.asegurarPlan(tx, a.companyId);
    return this.contabilizar(tx, a, auditoria);
  }

  /**
   * Contabiliza una liquidación en el momento, dentro de la transacción del
   * llamador (talones: respeta el período cerrado al emitir). La interfaz no
   * la vuelve a contabilizar porque ya tiene asiento vivo.
   */
  async contabilizarLiquidacionEnTx(
    tx: Tx,
    companyId: string,
    settlementId: string,
  ): Promise<void> {
    await this.asegurarPlan(tx, companyId);
    await this.contabilizarLiquidacion(tx, companyId, settlementId);
  }

  /**
   * Anula (contra-asiento a `fecha`) el asiento vivo de un origen, si existe.
   * Devuelve el id del contra-asiento o null. La interfaz no vuelve a
   * anularlo porque ya no está contabilizado.
   */
  async anularDeOrigenEnTx(
    tx: Tx,
    companyId: string,
    origenes: OrigenAsiento[],
    origenId: string,
    motivo: string,
    fecha: string,
  ): Promise<string | null> {
    const [vivo] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          inArray(journalEntries.source, origenes),
          eq(journalEntries.sourceId, origenId),
          eq(journalEntries.status, 'contabilizado'),
          isNull(journalEntries.reversesId),
        ),
      )
      .limit(1);
    if (!vivo) return null;
    const contra = await this.anularEnTx(tx, companyId, vivo.id, motivo, fecha);
    return contra.id;
  }

  /**
   * Recontabiliza una factura ya contabilizada tras cambiar su imputación
   * analítica (Fase 19): anula el asiento vivo en su fecha y lo vuelve a
   * generar desde las líneas actuales, en la misma transacción. Sin asiento
   * vivo no hace nada (la interfaz la contabilizará con los centros nuevos).
   */
  async recontabilizarFacturaEnTx(
    tx: Tx,
    companyId: string,
    invoiceId: string,
    motivo: string,
  ): Promise<{ anuladoId: string; nuevoId: string } | null> {
    const [vivo] = await tx
      .select({ id: journalEntries.id, fecha: journalEntries.entryDate })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          inArray(journalEntries.source, ['factura_venta', 'factura_compra']),
          eq(journalEntries.sourceId, invoiceId),
          eq(journalEntries.status, 'contabilizado'),
          isNull(journalEntries.reversesId),
        ),
      )
      .limit(1);
    if (!vivo) return null;
    const contra = await this.anularEnTx(
      tx,
      companyId,
      vivo.id,
      motivo.slice(0, 240),
      vivo.fecha,
    );
    await this.asegurarPlan(tx, companyId);
    await this.contabilizarFactura(tx, companyId, invoiceId);
    const [nuevo] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.sourceId, invoiceId),
          eq(journalEntries.status, 'contabilizado'),
          isNull(journalEntries.reversesId),
        ),
      )
      .limit(1);
    return { anuladoId: contra.id, nuevoId: nuevo.id };
  }

  async crearAsientoManual(input: AsientoCreateInput): Promise<AsientoDto> {
    const companyId = this.dbs.getCompanyId();
    const data = asientoCreateSchema.parse(input);
    const asiento = await this.dbs.db.transaction(async (tx) => {
      await this.asegurarPlan(tx, companyId);
      return this.contabilizar(tx, {
        companyId,
        fecha: data.fecha,
        concepto: data.concepto,
        origen: 'manual',
        origenId: null,
        lineas: data.lineas.map((l) => ({
          cuenta: l.cuenta,
          debe: l.debe.toFixed(2),
          haber: l.haber.toFixed(2),
          projectId: l.projectId ?? null,
          costCenterId: l.costCenterId ?? null,
          concepto: l.concepto ?? data.concepto,
        })),
      });
    });
    return this.obtenerAsiento(asiento.id);
  }

  /** Anula un asiento generando su contra-asiento (las líneas no se tocan). */
  async anularAsiento(
    id: string,
    input: AsientoAnularInput,
    versionEsperada: number | undefined,
  ): Promise<AsientoDto> {
    const companyId = this.dbs.getCompanyId();
    const data = asientoAnularSchema.parse(input);
    const contraId = await this.dbs.db.transaction(async (tx) => {
      // El asiento de una nómina (Fase 58) se anula con la nómina: así no se
      // separa de su retención ni se salta la segregación de funciones.
      const [o] = await tx
        .select({ source: journalEntries.source })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.id, id),
            eq(journalEntries.companyId, companyId),
          ),
        );
      if (o?.source === 'nomina')
        throw new ConflictException({
          code: 'PAYROLL_REVERSE_FROM_IMPORT',
          message: 'El asiento de una nómina se anula desde la propia nómina',
        });
      if (o?.source === 'deterioro')
        throw new ConflictException({
          code: 'IMPAIRMENT_REVERSE_FROM_FILE',
          message:
            'El asiento de un deterioro se revierte o da de baja desde su expediente',
        });
      if (o?.source === 'interes_vinculado')
        throw new ConflictException({
          code: 'RELATED_INTEREST_REVERSE_FROM_SOURCE',
          message:
            'El asiento de unos intereses vinculados se anula desde Operaciones vinculadas',
        });
      if (o?.source === 'ajuste_auditoria')
        throw new ConflictException({
          code: 'AUDIT_ADJUSTMENT_REVERSE_FROM_SOURCE',
          message:
            'El asiento de un ajuste de auditoría se anula desde el propio ajuste',
        });
      if (o?.source === 'financiacion') {
        const [colocacion] = await tx
          .select({ id: cashInvestments.id })
          .from(cashInvestments)
          .where(
            and(
              eq(cashInvestments.companyId, companyId),
              or(
                eq(cashInvestments.entryId, id),
                eq(cashInvestments.settlementEntryId, id),
              ),
            ),
          );
        if (colocacion)
          throw new ConflictException({
            code: 'CASH_INVESTMENT_REVERSE_FROM_SOURCE',
            message:
              'El asiento de una colocación se anula desde la propia colocación',
          });
      }
      const contra = await this.anularEnTx(
        tx,
        companyId,
        id,
        data.motivo,
        data.fecha,
        versionEsperada,
      );
      return contra.id;
    });
    return this.obtenerAsiento(contraId);
  }

  /**
   * Anula un asiento por contra-asiento dentro de la transacción del
   * llamador (p. ej. la anulación de un cierre de obra en curso).
   */
  async anularEnTx(
    tx: Tx,
    companyId: string,
    id: string,
    motivo: string,
    fecha: string | undefined,
    versionEsperada?: number,
    /** Solo la reversión del cierre del ejercicio. */
    cierreEjercicio = false,
    repartoAbcId?: string,
  ): Promise<JournalEntry> {
    const [original] = await tx
      .select()
      .from(journalEntries)
      .where(
        and(eq(journalEntries.id, id), eq(journalEntries.companyId, companyId)),
      )
      .for('update')
      .limit(1);
    if (!original) {
      throw new NotFoundException({
        code: 'JOURNAL_ENTRY_NOT_FOUND',
        message: 'Asiento no encontrado',
      });
    }
    verificarVersion(original.version, versionEsperada);
    if (original.status === 'anulado') {
      throw new ConflictException({
        code: 'JOURNAL_ENTRY_ALREADY_REVERSED',
        message: `El asiento ${original.number}/${original.fiscalYear} ya está anulado`,
      });
    }
    if (original.reversesId) {
      throw new ConflictException({
        code: 'JOURNAL_ENTRY_IS_REVERSAL',
        message:
          'Un contra-asiento no se anula: contabiliza el asiento correcto de nuevo',
      });
    }
    const dependenciasAbc = await tx
      .select({ id: abcRuns.id, journalEntryId: abcRuns.journalEntryId })
      .from(abcRuns)
      .innerJoin(
        journalEntryLines,
        eq(journalEntryLines.id, abcRuns.sourceLineId),
      )
      .where(
        and(
          eq(abcRuns.companyId, companyId),
          eq(abcRuns.status, 'contabilizado'),
          or(eq(abcRuns.journalEntryId, id), eq(journalEntryLines.entryId, id)),
        ),
      );
    if (
      dependenciasAbc.some(
        (r) => r.id !== repartoAbcId || r.journalEntryId !== id,
      )
    ) {
      throw new ConflictException({
        code: 'ABC_REVERSE_FROM_RUN',
        message:
          'Revierte el reparto ABC antes de anular su asiento de origen o desde su propia ejecución',
      });
    }
    const lineas = await tx
      .select({
        cuenta: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        projectId: journalEntryLines.projectId,
        costCenterId: journalEntryLines.costCenterId,
        concepto: journalEntryLines.description,
        contactId: journalEntryLines.contactId,
      })
      .from(journalEntryLines)
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(eq(journalEntryLines.entryId, id))
      .orderBy(asc(journalEntryLines.lineNo));
    // El contra-asiento exige que las cuentas sigan activas: si alguna se dio
    // de baja, hay que reactivarla antes de anular (queda en la auditoría).
    const contra = await this.contabilizar(tx, {
      companyId,
      fecha: fecha ?? original.entryDate,
      concepto: `Anulación asiento ${original.number}/${original.fiscalYear}: ${motivo}`,
      origen: 'anulacion',
      origenId: null,
      reversesId: original.id,
      cierreEjercicio,
      lineas: lineasContraAsiento(
        lineas.map((l) => ({
          cuenta: l.cuenta,
          debe: l.debe,
          haber: l.haber,
          projectId: l.projectId,
          costCenterId: l.costCenterId,
          concepto: l.concepto ?? '',
          // El contra-asiento conserva el tercero de cada línea.
          contactId: l.contactId,
        })),
      ),
    });
    // Punto único de escritura de estado: WHERE status = 'contabilizado' y
    // versión leída (FOR UPDATE), +1 de versión.
    await cambiarEstado(
      tx,
      journalEntries,
      'journal_entry',
      original.id,
      'contabilizado',
      'anulado',
      { reversedById: contra.id, reversalReason: motivo.slice(0, 240) },
      original.version,
    );
    await this.audit.registrar(tx, {
      entityType: 'journal_entry',
      entityId: original.id,
      action: 'update',
      oldData: { status: original.status },
      newData: { status: 'anulado', reversedById: contra.id, motivo },
    });
    return contra;
  }

  async obtenerAsiento(id: string): Promise<AsientoDto> {
    const companyId = this.dbs.getCompanyId();
    const [dto] = await this.cargarAsientos([
      eq(journalEntries.companyId, companyId),
      eq(journalEntries.id, id),
    ]);
    if (!dto) {
      throw new NotFoundException({
        code: 'JOURNAL_ENTRY_NOT_FOUND',
        message: 'Asiento no encontrado',
      });
    }
    return dto;
  }

  /** Libro diario: asientos con sus líneas, del más reciente al más antiguo. */
  async listarAsientos(f: {
    desde?: string;
    hasta?: string;
    origen?: OrigenAsiento;
    projectId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: AsientoDto[]; total: number }> {
    const companyId = this.dbs.getCompanyId();
    const filtros: SQL[] = [eq(journalEntries.companyId, companyId)];
    if (f.desde) filtros.push(gte(journalEntries.entryDate, f.desde));
    if (f.hasta) filtros.push(lte(journalEntries.entryDate, f.hasta));
    if (f.origen) filtros.push(eq(journalEntries.source, f.origen));
    if (f.projectId) {
      filtros.push(
        sql`exists (select 1 from ${journalEntryLines} l where l.entry_id = ${journalEntries.id} and l.project_id = ${f.projectId})`,
      );
    }
    const [{ total }] = await this.dbs.db
      .select({ total: sql<number>`count(*)::int` })
      .from(journalEntries)
      .where(and(...filtros));
    const items = await this.cargarAsientos(filtros, f.limit, f.offset);
    return { items, total: Number(total) };
  }

  private async cargarAsientos(
    filtros: SQL[],
    limit = 1,
    offset = 0,
  ): Promise<AsientoDto[]> {
    const cabeceras = await this.dbs.db
      .select()
      .from(journalEntries)
      .where(and(...filtros))
      .orderBy(
        desc(journalEntries.entryDate),
        desc(journalEntries.fiscalYear),
        desc(journalEntries.number),
      )
      .limit(limit)
      .offset(offset);
    if (cabeceras.length === 0) return [];
    const lineas = await this.dbs.db
      .select({
        id: journalEntryLines.id,
        entryId: journalEntryLines.entryId,
        lineNo: journalEntryLines.lineNo,
        cuenta: ledgerAccounts.code,
        nombreCuenta: ledgerAccounts.name,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        projectId: journalEntryLines.projectId,
        costCenterId: journalEntryLines.costCenterId,
        concepto: journalEntryLines.description,
      })
      .from(journalEntryLines)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerAccounts.id, journalEntryLines.accountId),
          eq(ledgerAccounts.companyId, journalEntryLines.companyId),
        ),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, this.dbs.getCompanyId()),
          inArray(
            journalEntryLines.entryId,
            cabeceras.map((c) => c.id),
          ),
        ),
      )
      .orderBy(asc(journalEntryLines.lineNo));
    const porAsiento = new Map<string, typeof lineas>();
    for (const linea of lineas) {
      const grupo = porAsiento.get(linea.entryId) ?? [];
      grupo.push(linea);
      porAsiento.set(linea.entryId, grupo);
    }
    return cabeceras.map((c) => {
      const propias = porAsiento.get(c.id) ?? [];
      return {
        id: c.id,
        numero: c.number,
        ejercicio: c.fiscalYear,
        fecha: c.entryDate,
        concepto: c.description,
        origen: c.source as OrigenAsiento,
        origenId: c.sourceId,
        estado: c.status,
        anuladoPorId: c.reversedById,
        anulaAId: c.reversesId,
        totalDebe: fromCents(sumCents(propias.map((l) => toCents(l.debe)))),
        totalHaber: fromCents(sumCents(propias.map((l) => toCents(l.haber)))),
        version: c.version,
        createdAt: c.createdAt.toISOString(),
        lineas: propias.map((l) => ({
          id: l.id,
          cuenta: l.cuenta,
          nombreCuenta: l.nombreCuenta,
          debe: Number(l.debe),
          haber: Number(l.haber),
          projectId: l.projectId,
          costCenterId: l.costCenterId,
          concepto: l.concepto,
        })),
      };
    });
  }

  /* ─────────────────────────────── informes ─────────────────────────────── */

  async libroMayor(f: {
    cuenta: string;
    desde?: string;
    hasta?: string;
    projectId?: string;
    /** Sin regularización ni cierre, como los informes financieros. */
    sinCierre?: boolean;
    /** Sin asiento de apertura, como los flujos de efectivo. */
    sinApertura?: boolean;
  }): Promise<LibroMayorDto> {
    const companyId = this.dbs.getCompanyId();
    const [cuenta] = await this.dbs.db
      .select()
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.code, f.cuenta),
        ),
      )
      .limit(1);
    if (!cuenta) throw this.cuentaNoEncontrada(f.cuenta);
    const tipo = cuenta.type as TipoCuenta;

    const base: SQL[] = [
      eq(journalEntryLines.companyId, companyId),
      eq(journalEntryLines.accountId, cuenta.id),
    ];
    if (f.projectId) base.push(eq(journalEntryLines.projectId, f.projectId));
    // Un contra-asiento sigue al asiento que anula.
    const excluidos = [
      ...(f.sinCierre ? ['regularizacion_ejercicio', 'cierre_ejercicio'] : []),
      ...(f.sinApertura ? ['apertura_ejercicio'] : []),
    ];
    if (excluidos.length)
      base.push(sql`coalesce((select o.source from journal_entries o
        where o.company_id = ${companyId} and o.id = ${journalEntries.reversesId}), ${journalEntries.source})
        not in (${sql.join(
          excluidos.map((x) => sql`${x}`),
          sql`, `,
        )})`);

    let saldoInicial = 0;
    if (f.desde) {
      const [previo] = await this.dbs.db
        .select({
          debe: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`,
          haber: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)`,
        })
        .from(journalEntryLines)
        .innerJoin(
          journalEntries,
          eq(journalEntries.id, journalEntryLines.entryId),
        )
        .where(
          and(
            ...base,
            sql`${journalEntries.entryDate} < ${f.desde}`,
            // Sin el cierre, un ejercicio anterior no se compensa: su saldo ya
            // está en la apertura del ejercicio pedido.
            excluidos.length
              ? eq(journalEntries.fiscalYear, Number(f.desde.slice(0, 4)))
              : undefined,
          ),
        );
      saldoInicial = saldoNatural(tipo, previo.debe, previo.haber);
    }

    const rango: SQL[] = [...base];
    if (f.desde) rango.push(gte(journalEntries.entryDate, f.desde));
    if (f.hasta) rango.push(lte(journalEntries.entryDate, f.hasta));
    const [tot] = await this.dbs.db
      .select({
        debe: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`,
        haber: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntries.id, journalEntryLines.entryId),
      )
      .where(and(...rango));
    const filas = await this.dbs.db
      .select({
        asientoId: journalEntries.id,
        numero: journalEntries.number,
        fecha: journalEntries.entryDate,
        conceptoAsiento: journalEntries.description,
        concepto: journalEntryLines.description,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        projectId: journalEntryLines.projectId,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntries.id, journalEntryLines.entryId),
      )
      .where(and(...rango))
      .orderBy(
        asc(journalEntries.entryDate),
        asc(journalEntries.fiscalYear),
        asc(journalEntries.number),
        asc(journalEntryLines.lineNo),
      )
      .limit(LIMITE_MAYOR + 1);

    const truncado = filas.length > LIMITE_MAYOR;
    let saldo = toCents(saldoInicial);
    const movimientos = filas.slice(0, LIMITE_MAYOR).map((m) => {
      saldo += toCents(saldoNatural(tipo, m.debe, m.haber));
      return {
        asientoId: m.asientoId,
        numero: m.numero,
        fecha: m.fecha,
        concepto: m.concepto ?? m.conceptoAsiento,
        debe: Number(m.debe),
        haber: Number(m.haber),
        saldo: fromCents(saldo),
        projectId: m.projectId,
      };
    });
    const movimientoPeriodo = saldoNatural(tipo, tot.debe, tot.haber);
    return {
      cuenta: cuentaToDto(cuenta),
      desde: f.desde ?? null,
      hasta: f.hasta ?? null,
      saldoInicial,
      totalDebe: Number(tot.debe),
      totalHaber: Number(tot.haber),
      saldoFinal: fromCents(toCents(saldoInicial) + toCents(movimientoPeriodo)),
      movimientos,
      truncado,
    };
  }

  /** Balance de sumas y saldos por cuenta imputable con movimiento. */
  async sumasSaldos(f: {
    desde?: string;
    hasta?: string;
    projectId?: string;
  }): Promise<SumasSaldosDto> {
    const companyId = this.dbs.getCompanyId();
    const filtros: SQL[] = [eq(journalEntryLines.companyId, companyId)];
    if (f.desde) filtros.push(gte(journalEntries.entryDate, f.desde));
    if (f.hasta) filtros.push(lte(journalEntries.entryDate, f.hasta));
    if (f.projectId) filtros.push(eq(journalEntryLines.projectId, f.projectId));
    const filas = await this.dbs.db
      .select({
        codigo: ledgerAccounts.code,
        nombre: ledgerAccounts.name,
        tipo: ledgerAccounts.type,
        debe: sql<string>`sum(${journalEntryLines.debit})`,
        haber: sql<string>`sum(${journalEntryLines.credit})`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntries.id, journalEntryLines.entryId),
      )
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(and(...filtros))
      .groupBy(ledgerAccounts.code, ledgerAccounts.name, ledgerAccounts.type)
      .orderBy(asc(ledgerAccounts.code));
    return {
      desde: f.desde ?? null,
      hasta: f.hasta ?? null,
      projectId: f.projectId ?? null,
      ...filasSumasSaldos(
        filas.map((r) => ({ ...r, tipo: r.tipo as TipoCuenta })),
      ),
    };
  }

  /* ─────────────────────────────── períodos ─────────────────────────────── */

  async periodos(ejercicio: number): Promise<PeriodoContableDto[]> {
    const companyId = this.dbs.getCompanyId();
    const estados = await this.dbs.db
      .select()
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
        ),
      );
    const conteos = await this.dbs.db
      .select({
        mes: sql<number>`extract(month from ${journalEntries.entryDate})::int`,
        n: sql<number>`count(*)::int`,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio),
        ),
      )
      .groupBy(sql`1`);
    return Array.from({ length: 12 }, (_, i) => {
      const mes = i + 1;
      const p = estados.find((e) => e.month === mes);
      return {
        ejercicio,
        mes,
        estado: p?.status ?? 'abierto',
        asientos: Number(conteos.find((c) => Number(c.mes) === mes)?.n ?? 0),
        cerradoEn:
          p?.status === 'cerrado' ? (p.closedAt?.toISOString() ?? null) : null,
        version: p?.version ?? 0,
      };
    });
  }

  /**
   * Cambio de estado de un mes por la vía directa de contabilidad. Al cerrar
   * aplica la política de cierre de la empresa (`politicaCierreTecnico`):
   * en modo compatible se permite y se audita como `tecnico`; en estricto
   * solo un admin con `forzar` y motivo (auditado como `excepcion`).
   */
  async cambiarEstadoPeriodo(
    ejercicio: number,
    mes: number,
    estado: 'abierto' | 'cerrado',
    opciones: CierreTecnicoInput = {},
  ): Promise<PeriodoContableDto> {
    validarPeriodoFiscal(ejercicio, mes);
    const companyId = this.dbs.getCompanyId();
    const ctx = getRequestContext();
    const d = cierreTecnicoSchema.parse(opciones);
    await this.dbs.db.transaction(async (tx) => {
      let via: 'tecnico' | 'excepcion' | null = null;
      if (estado === 'cerrado') {
        const [pol] = await tx
          .select({ modo: closePolicies.mode })
          .from(closePolicies)
          .where(eq(closePolicies.companyId, companyId));
        const decision = politicaCierreTecnico({
          modo: (pol?.modo ?? 'compatible') as ModoCierreTecnico,
          rol: ctx?.role,
          forzar: d.forzar,
          motivo: d.motivo,
        });
        if (!decision.permitido) throw errorCierreTecnico(decision.errorCode!);
        via = decision.via;
      }
      await this.fijarEstadoPeriodoEnTx(tx, companyId, ejercicio, mes, estado, {
        ...(via && { via }),
        ...(d.motivo && { motivo: d.motivo }),
        ...(d.forzar && { forzado: true }),
      });
    });
    const lista = await this.periodos(ejercicio);
    return lista[mes - 1];
  }

  /**
   * Fija el estado de un mes dentro de una transacción ajena (lo usa el
   * Close Cockpit para cerrar en la misma transacción en la que re-verifica
   * el checklist). Toma el bloqueo del periodo (el mismo que `contabilizar`):
   * mientras dure la transacción no entra ningún asiento en ese mes.
   */
  async fijarEstadoPeriodoEnTx(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
    estado: 'abierto' | 'cerrado',
    auditoria: Record<string, unknown> = {},
  ): Promise<{
    id: string;
    estadoAnterior: 'abierto' | 'cerrado';
    version: number;
  }> {
    validarPeriodoFiscal(ejercicio, mes);
    const userId = getRequestContext()?.userId ?? null;
    if (estado === 'abierto') {
      // Un mes de un ejercicio cerrado no se reabre: se revierte el cierre.
      await tx.execute(
        sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
      );
      const [cerrado] = await tx
        .select({ id: fiscalYearClosings.id })
        .from(fiscalYearClosings)
        .where(
          and(
            eq(fiscalYearClosings.companyId, companyId),
            eq(fiscalYearClosings.year, ejercicio),
            eq(fiscalYearClosings.status, 'cerrado'),
          ),
        )
        .limit(1);
      if (cerrado) throw ejercicioCerrado(ejercicio);
    }
    await this.bloquearPeriodoEnTx(tx, companyId, ejercicio, mes);
    const [anterior] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    const estadoAnterior = (anterior?.status ?? 'abierto') as
      'abierto' | 'cerrado';
    const [fila] = await tx
      .insert(fiscalPeriods)
      .values({
        companyId,
        year: ejercicio,
        month: mes,
        status: estado,
        closedAt: estado === 'cerrado' ? new Date() : null,
        closedBy: estado === 'cerrado' ? userId : null,
      })
      .onConflictDoUpdate({
        target: [
          fiscalPeriods.companyId,
          fiscalPeriods.year,
          fiscalPeriods.month,
        ],
        set: {
          status: estado,
          closedAt: estado === 'cerrado' ? new Date() : null,
          closedBy: estado === 'cerrado' ? userId : null,
          // Opción 2: toda transición del mes cambia su versión (If-Match).
          version: sql`${fiscalPeriods.version} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning();
    await this.audit.registrar(tx, {
      entityType: 'fiscal_period',
      entityId: fila.id,
      action: 'update',
      oldData: { ejercicio, mes, estado: estadoAnterior },
      newData: { ejercicio, mes, estado, ...auditoria },
    });
    if (estado === 'cerrado')
      await this.avisarMesCerrado(tx, companyId, ejercicio, mes);
    return { id: fila.id, estadoAnterior, version: fila.version };
  }

  /**
   * Exige que la fecha caiga en un ejercicio y un período abiertos, con los
   * mismos bloqueos que `contabilizar` (operaciones logísticas que pueden no
   * generar asiento, como anular una recepción sin entrada en almacén).
   */
  async exigirPeriodoAbiertoEnTx(
    tx: Tx,
    companyId: string,
    fecha: string,
  ): Promise<void> {
    const { ejercicio, mes } = periodoDeFecha(fecha);
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
    );
    const [cerrado] = await tx
      .select({ id: fiscalYearClosings.id })
      .from(fiscalYearClosings)
      .where(
        and(
          eq(fiscalYearClosings.companyId, companyId),
          eq(fiscalYearClosings.year, ejercicio),
          eq(fiscalYearClosings.status, 'cerrado'),
        ),
      )
      .limit(1);
    if (cerrado) throw ejercicioCerrado(ejercicio);
    await this.bloquearPeriodoEnTx(tx, companyId, ejercicio, mes);
    const [periodo] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      )
      .limit(1);
    if (periodo?.status === 'cerrado') throw periodoCerrado(ejercicio, mes);
  }

  /** Bloqueo del mes: el mismo que toma `contabilizar` antes de numerar. */
  async bloquearPeriodoEnTx(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`periodo:${companyId}:${ejercicio}:${mes}`}))`,
    );
  }

  /** Política de cierre de la empresa (sin fila: compatible, versión 0). */
  async politicaCierre(): Promise<PoliticaCierreDto> {
    const [p] = await this.dbs.db
      .select()
      .from(closePolicies)
      .where(eq(closePolicies.companyId, this.dbs.getCompanyId()));
    return politicaDto(p);
  }

  /** Cambia la política (admin). If-Match obligatorio si ya existe la fila. */
  async fijarPoliticaCierre(
    input: PoliticaCierreInput,
    version?: number,
  ): Promise<PoliticaCierreDto> {
    const { modo } = politicaCierreSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    const userId = getRequestContext()?.userId ?? null;
    const fila = await this.dbs.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`politica-cierre:${companyId}`}))`,
      );
      const [actual] = await tx
        .select()
        .from(closePolicies)
        .where(eq(closePolicies.companyId, companyId))
        .for('update');
      if (actual) {
        if (version === undefined && exigirVersionActivo()) {
          throw new HttpException(
            {
              code: 'PRECONDITION_REQUIRED',
              message:
                'Falta la cabecera If-Match con la versión de la política',
            },
            428,
          );
        }
        verificarVersion(actual.version, version);
        const [nueva] = await tx
          .update(closePolicies)
          .set({
            mode: modo,
            updatedBy: userId,
            version: actual.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(closePolicies.id, actual.id))
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'close_policy',
          entityId: nueva.id,
          action: 'update',
          oldData: { modo: actual.mode, version: actual.version },
          newData: { modo: nueva.mode, version: nueva.version },
        });
        return nueva;
      }
      const [nueva] = await tx
        .insert(closePolicies)
        .values({ companyId, mode: modo, updatedBy: userId })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'close_policy',
        entityId: nueva.id,
        action: 'create',
        oldData: { modo: 'compatible', version: 0 },
        newData: { modo: nueva.mode, version: nueva.version },
      });
      return nueva;
    });
    return politicaDto(fila);
  }

  /**
   * Fija el estado de varios meses de un ejercicio dentro de la transacción
   * del cierre del ejercicio. Devuelve los meses que cambiaron de estado.
   */
  async fijarPeriodosEnTx(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    meses: readonly number[],
    estado: 'abierto' | 'cerrado',
  ): Promise<number[]> {
    if (meses.length === 0) return [];
    const actuales = await tx
      .select({ month: fiscalPeriods.month, status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
        ),
      );
    const estadoDe = (m: number) =>
      actuales.find((a) => a.month === m)?.status ?? 'abierto';
    const cambian = meses.filter((m) => estadoDe(m) !== estado);
    if (cambian.length === 0) return [];
    const userId = getRequestContext()?.userId ?? null;
    const cerrado = estado === 'cerrado';
    await tx
      .insert(fiscalPeriods)
      .values(
        cambian.map((month) => ({
          companyId,
          year: ejercicio,
          month,
          status: estado,
          closedAt: cerrado ? new Date() : null,
          closedBy: cerrado ? userId : null,
        })),
      )
      .onConflictDoUpdate({
        target: [
          fiscalPeriods.companyId,
          fiscalPeriods.year,
          fiscalPeriods.month,
        ],
        set: {
          status: estado,
          closedAt: cerrado ? new Date() : null,
          closedBy: cerrado ? userId : null,
          updatedAt: new Date(),
        },
      });
    if (cerrado)
      for (const mes of [...cambian].sort((a, b) => a - b))
        await this.avisarMesCerrado(tx, companyId, ejercicio, mes);
    return cambian;
  }

  /**
   * Saldos (debe y haber) por cuenta y obra de los asientos de un ejercicio,
   * anulados y contra-asientos incluidos (se compensan entre sí).
   */
  async saldosEjercicio(
    ex: DbOrTx,
    companyId: string,
    ejercicio: number,
  ): Promise<
    {
      cuenta: string;
      nombre: string;
      tipo: string;
      projectId: string | null;
      debe: string;
      haber: string;
    }[]
  > {
    return ex
      .select({
        cuenta: ledgerAccounts.code,
        nombre: ledgerAccounts.name,
        tipo: ledgerAccounts.type,
        projectId: journalEntryLines.projectId,
        debe: sql<string>`sum(${journalEntryLines.debit})`,
        haber: sql<string>`sum(${journalEntryLines.credit})`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntries.id, journalEntryLines.entryId),
      )
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio),
        ),
      )
      .groupBy(
        ledgerAccounts.code,
        ledgerAccounts.name,
        ledgerAccounts.type,
        journalEntryLines.projectId,
      );
  }

  /**
   * Movimientos del ejercicio por cuenta y naturaleza del asiento, para ECPN
   * y EFE: `apertura`, `aplicacion` (aplicación del resultado), `cierre`
   * (regularización y cierre) u `otro`. Un contra-asiento cuenta con la
   * naturaleza del asiento que anula, así ambos se compensan en su fila.
   */
  async movimientosPorOrigen(
    ex: DbOrTx,
    companyId: string,
    ejercicio: number,
  ): Promise<
    {
      cuenta: string;
      tipo: string;
      origen: 'apertura' | 'aplicacion' | 'baja' | 'cierre' | 'otro';
      debe: string;
      haber: string;
    }[]
  > {
    const filas = await ex.execute(sql`
      select la.code as cuenta, la.type as tipo,
        case coalesce(r.source, je.source)
          when 'apertura_ejercicio' then 'apertura'
          when 'aplicacion_resultado' then 'aplicacion'
          when 'baja_inmovilizado' then 'baja'
          when 'regularizacion_ejercicio' then 'cierre'
          when 'cierre_ejercicio' then 'cierre'
          else 'otro' end as origen,
        coalesce(sum(l.debit), 0)::text as debe,
        coalesce(sum(l.credit), 0)::text as haber
      from journal_entry_lines l
      join journal_entries je on je.id = l.entry_id
      join ledger_accounts la on la.id = l.account_id
      left join journal_entries r on r.id = je.reverses_id
      where l.company_id = ${companyId} and je.fiscal_year = ${ejercicio}
      group by 1, 2, 3`);
    return filas.rows as {
      cuenta: string;
      tipo: string;
      origen: 'apertura' | 'aplicacion' | 'baja' | 'cierre' | 'otro';
      debe: string;
      haber: string;
    }[];
  }

  /**
   * Saldo deudor (debe − haber) por cuenta a una fecha, de todos los
   * ejercicios: los cierres y aperturas se compensan, así que es el saldo
   * vivo de cada cuenta en esa fecha. Con `prefijos`, solo esas cuentas.
   */
  async saldosAFecha(
    ex: DbOrTx,
    companyId: string,
    fecha: string,
    prefijos: readonly string[],
  ): Promise<Map<string, bigint>> {
    const filas = await ex
      .select({
        cuenta: ledgerAccounts.code,
        saldo: sql<string>`coalesce(sum(${journalEntryLines.debit} - ${journalEntryLines.credit}), 0)`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntries.id, journalEntryLines.entryId),
      )
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, companyId),
          lte(journalEntries.entryDate, fecha),
          sql`(${sql.join(
            prefijos.map((p) => sql`${ledgerAccounts.code} LIKE ${`${p}%`}`),
            sql` OR `,
          )})`,
        ),
      )
      .groupBy(ledgerAccounts.code);
    return new Map(filas.map((f) => [f.cuenta, toCents(f.saldo)]));
  }

  /* ─────────────────────────── interfaz contable ─────────────────────────── */

  /**
   * Sincroniza el libro con facturación y tesorería (idempotente):
   *  1. Contabiliza facturas aprobadas/pagadas/rectificadas sin asiento vivo.
   *  2. Anula los asientos de facturas que se anularon o borraron después.
   *  3. Contabiliza cada liquidación vigente (cobro o pago, total o parcial).
   *  4. Anula los asientos de liquidaciones anuladas.
   * Cada documento va en su propia transacción: un período cerrado omite
   * ese documento (se informa) sin bloquear el resto.
   * `fecha` es la de los contra-asientos que no tienen fecha propia (2 y 4
   * sin liquidación); por defecto, hoy en Madrid.
   */
  async contabilizarPendientes(fecha?: string): Promise<ResultadoInterfazDto> {
    const companyId = this.dbs.getCompanyId();
    const res: ResultadoInterfazDto = {
      contabilizados: 0,
      anulados: 0,
      omitidos: [],
    };
    await this.dbs.db.transaction((tx) => this.asegurarPlan(tx, companyId));

    const vivo = (origenes: OrigenAsiento[], ref: SQL) =>
      sql`exists (select 1 from ${journalEntries} je where je.company_id = ${companyId} and je.source in (${sql.join(
        origenes.map((o) => sql`${o}`),
        sql`, `,
      )}) and je.source_id = ${ref} and je.status = 'contabilizado' and je.reverses_id is null)`;

    // 1. Facturas pendientes de contabilizar.
    const facturas = await this.dbs.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          isNull(invoices.deletedAt),
          inArray(invoices.status, ['aprobada', 'pagada', 'rectificada']),
          sql`not ${vivo(['factura_venta', 'factura_compra'], sql`${invoices.id}`)}`,
        ),
      )
      .orderBy(asc(invoices.issueDate), asc(invoices.createdAt))
      .limit(LOTE_INTERFAZ);
    for (const { id } of facturas) {
      await this.procesar(res, 'factura_venta', id, async (tx) => {
        await this.contabilizarFactura(tx, companyId, id);
        res.contabilizados++;
      });
    }

    // 2. Asientos vivos de facturas anuladas o borradas.
    const facturasCaidas = await this.dbs.db
      .select({
        id: journalEntries.id,
        origenId: journalEntries.sourceId,
        origen: journalEntries.source,
      })
      .from(journalEntries)
      .innerJoin(invoices, eq(invoices.id, journalEntries.sourceId))
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          inArray(journalEntries.source, ['factura_venta', 'factura_compra']),
          eq(journalEntries.status, 'contabilizado'),
          isNull(journalEntries.reversesId),
          sql`(${invoices.status} = 'anulada' or ${invoices.deletedAt} is not null)`,
        ),
      )
      .limit(LOTE_INTERFAZ);
    for (const e of facturasCaidas) {
      await this.procesar(
        res,
        e.origen as OrigenAsiento,
        e.origenId!,
        async (tx) => {
          await this.anularEnTx(
            tx,
            companyId,
            e.id,
            'factura anulada',
            fechaOperacion(fecha, 'interfaz contable: factura anulada'),
          );
          res.anulados++;
        },
      );
    }

    // 3. Liquidaciones vigentes (cobros y pagos, totales o parciales) sin asiento.
    const liquidaciones = await this.dbs.db
      .select({
        id: paymentSettlements.id,
        direction: paymentMilestones.direction,
      })
      .from(paymentSettlements)
      .innerJoin(
        paymentMilestones,
        eq(paymentMilestones.id, paymentSettlements.milestoneId),
      )
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(
        and(
          eq(paymentSettlements.companyId, companyId),
          eq(paymentSettlements.status, 'vigente'),
          isNull(invoices.deletedAt),
          sql`not ${vivo(['cobro', 'pago'], sql`${paymentSettlements.id}`)}`,
        ),
      )
      .orderBy(
        asc(paymentSettlements.settledOn),
        asc(paymentSettlements.createdAt),
      )
      .limit(LOTE_INTERFAZ);
    for (const l of liquidaciones) {
      await this.procesar(
        res,
        l.direction as OrigenAsiento,
        l.id,
        async (tx) => {
          await this.contabilizarLiquidacion(tx, companyId, l.id);
          res.contabilizados++;
        },
      );
    }

    // 4. Asientos vivos de liquidaciones anuladas (o de vencimientos borrados).
    const anuladas = await this.dbs.db
      .select({
        id: journalEntries.id,
        origenId: journalEntries.sourceId,
        origen: journalEntries.source,
        anuladaEn: paymentSettlements.reversedAt,
        liquidadaEl: paymentSettlements.settledOn,
      })
      .from(journalEntries)
      .leftJoin(
        paymentSettlements,
        eq(paymentSettlements.id, journalEntries.sourceId),
      )
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          inArray(journalEntries.source, ['cobro', 'pago']),
          eq(journalEntries.status, 'contabilizado'),
          isNull(journalEntries.reversesId),
          sql`(${paymentSettlements.id} is null or ${paymentSettlements.status} = 'anulada')`,
        ),
      )
      .limit(LOTE_INTERFAZ);
    for (const e of anuladas) {
      await this.procesar(
        res,
        e.origen as OrigenAsiento,
        e.origenId!,
        async (tx) => {
          // El contra-asiento va a la fecha en que se anuló la liquidación
          // (nunca antes de la propia liquidación): así el mayor a una fecha
          // de corte coincide con el auxiliar, que cuenta la liquidación hasta
          // el día de su anulación. Sin liquidación (vencimiento borrado), hoy.
          // El día UTC de `reversed_at` es deliberado: es el mismo criterio que
          // la conciliación de cierre (`conciliacion-cierre.service.ts`).
          const anulada = e.anuladaEn
            ? e.anuladaEn.toISOString().slice(0, 10)
            : fechaOperacion(fecha, 'interfaz contable: vencimiento borrado');
          await this.anularEnTx(
            tx,
            companyId,
            e.id,
            'cobro o pago anulado',
            e.liquidadaEl && anulada < e.liquidadaEl ? e.liquidadaEl : anulada,
          );
          res.anulados++;
        },
      );
    }
    return res;
  }

  /** Ejecuta un paso de la interfaz en su transacción; los rechazos de negocio se omiten. */
  private async procesar(
    res: ResultadoInterfazDto,
    origen: OrigenAsiento,
    origenId: string,
    paso: (tx: Tx) => Promise<void>,
  ): Promise<void> {
    try {
      await this.dbs.db.transaction(paso);
    } catch (e) {
      if (!(e instanceof HttpException) || e.getStatus() >= 500) throw e;
      const cuerpo = e.getResponse() as { message?: string } | string;
      res.omitidos.push({
        origen,
        origenId,
        motivo:
          typeof cuerpo === 'string' ? cuerpo : (cuerpo.message ?? e.message),
      });
    }
  }

  /** Cierre FI de una factura de medición ya validada en la misma transacción. */
  async contabilizarFacturaMedidaEnTx(
    tx: Tx,
    companyId: string,
    id: string,
  ): Promise<JournalEntry> {
    await this.asegurarPlan(tx, companyId);
    const asiento = await this.contabilizarFactura(tx, companyId, id);
    if (!asiento)
      throw new NotFoundException({
        code: 'INVOICE_NOT_FOUND',
        message: 'Factura de certificación no encontrada',
      });
    return asiento;
  }

  private async contabilizarFactura(tx: Tx, companyId: string, id: string) {
    const [f] = await tx
      .select({
        id: invoices.id,
        kind: invoices.kind,
        invoiceNumber: invoices.invoiceNumber,
        issueDate: invoices.issueDate,
        baseAmount: invoices.baseAmount,
        vatAmount: invoices.vatAmount,
        totalAmount: invoices.totalAmount,
        retentionAmount: invoices.retentionAmount,
        certSubcontrataId: invoices.certSubcontrataId,
        contactId: invoices.contactId,
        contactName: contacts.legalName,
      })
      .from(invoices)
      .innerJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(and(eq(invoices.id, id), eq(invoices.companyId, companyId)))
      .limit(1);
    if (!f) return;
    const filas = await tx
      .select({
        id: invoiceLines.id,
        baseAmount: invoiceLines.baseAmount,
        projectId: invoiceLines.projectId,
        costCenterId: invoiceLines.costCenterId,
      })
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, id))
      .orderBy(asc(invoiceLines.sortOrder));
    // Reparto multi-centro (Fase 24): una fracción por centro; la suma es la
    // base de la línea, así que el gasto no se duplica.
    const fracciones =
      filas.length === 0
        ? []
        : await tx
            .select({
              lineId: invoiceLineCostCenterSplits.invoiceLineId,
              costCenterId: invoiceLineCostCenterSplits.costCenterId,
              importe: invoiceLineCostCenterSplits.amount,
            })
            .from(invoiceLineCostCenterSplits)
            .where(
              inArray(
                invoiceLineCostCenterSplits.invoiceLineId,
                filas.map((l) => l.id),
              ),
            )
            .orderBy(
              asc(invoiceLineCostCenterSplits.invoiceLineId),
              asc(invoiceLineCostCenterSplits.sortOrder),
            );
    const lineas = filas.flatMap((l) =>
      destinosLineaFactura(
        l,
        fracciones.filter((x) => x.lineId === l.id),
      ),
    );
    const [medida] = f.certSubcontrataId
      ? await tx
          .select({ id: medicionesSubcontrata.certId })
          .from(medicionesSubcontrata)
          .where(
            and(
              eq(medicionesSubcontrata.certId, f.certSubcontrataId),
              eq(medicionesSubcontrata.companyId, companyId),
            ),
          )
      : [];
    return this.contabilizar(tx, {
      companyId,
      fecha: f.issueDate,
      concepto: `${f.kind === 'venta' ? 'Factura emitida' : 'Factura recibida'} ${f.invoiceNumber} · ${f.contactName}`,
      origen: f.kind === 'venta' ? 'factura_venta' : 'factura_compra',
      origenId: f.id,
      contactId: f.contactId,
      lineas: asientoDesdeFactura({
        kind: f.kind,
        invoiceNumber: f.invoiceNumber,
        contactName: f.contactName,
        baseAmount: f.baseAmount,
        vatAmount: f.vatAmount,
        totalAmount: f.totalAmount,
        retentionAmount: f.retentionAmount,
        esSubcontrata: f.certSubcontrataId !== null,
        esSubcontrataMedida: Boolean(medida),
        lineas,
      }),
    });
  }

  /** Asiento de una liquidación (cobro o pago, total o parcial) en su fecha. */
  private async contabilizarLiquidacion(tx: Tx, companyId: string, id: string) {
    const [l] = await tx
      .select({
        id: paymentSettlements.id,
        amount: paymentSettlements.amount,
        settledOn: paymentSettlements.settledOn,
        direction: paymentMilestones.direction,
        kind: paymentMilestones.kind,
        invoiceNumber: invoices.invoiceNumber,
        contactId: invoices.contactId,
        contactName: contacts.legalName,
        source: paymentSettlements.source,
        offsetAccount: paymentSettlements.offsetAccount,
        checkId: paymentSettlements.checkId,
      })
      .from(paymentSettlements)
      .innerJoin(
        paymentMilestones,
        eq(paymentMilestones.id, paymentSettlements.milestoneId),
      )
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .innerJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(
        and(
          eq(paymentSettlements.id, id),
          eq(paymentSettlements.companyId, companyId),
        ),
      )
      .limit(1);
    if (!l) return;
    const lineas = asientoDesdeVencimiento({
      direction: l.direction,
      kind: l.kind,
      amount: l.amount,
      invoiceNumber: l.invoiceNumber,
      contactName: l.contactName,
      // Liquidación no monetaria (anticipo, compensación) o por talón: el
      // talón va a 5729 (en tránsito) hasta que el banco lo compensa.
      contrapartida:
        l.offsetAccount ?? (l.checkId ? CUENTA_TALONES_TRANSITO : undefined),
      detalle:
        l.source === 'anticipo'
          ? 'aplicación de anticipo'
          : l.source === 'compensacion'
            ? 'compensación'
            : l.checkId
              ? 'talón'
              : undefined,
    });
    if (lineas.length < 2) return;
    await this.contabilizar(tx, {
      companyId,
      fecha: l.settledOn,
      concepto: lineas[0].concepto,
      origen: l.direction,
      origenId: l.id,
      contactId: l.contactId,
      lineas,
    });
  }
}
