import { randomUUID } from 'node:crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  categories,
  fiscalPeriods,
  ledgerAccounts,
  payrollImports,
  taxWithholdings,
  trabajadores,
  workforceMonthly,
  workforceMonths,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE58 as E,
  ROLES_ADMINISTRACION,
  absentismoPb,
  asientoNomina,
  centsToNumeric,
  coberturaHorasPb,
  costeHoraReal,
  costeMedioFte,
  cuadrarNomina,
  fteMedio,
  limitesMes,
  lineaDeEntrada,
  mesesDelEjercicio,
  planContableFase53,
  plantillaMediaPor,
  plantillaMes,
  ratioSsSueldos,
  tieneRol,
  variacionPb,
  ventasPorFte,
  type AnularNominaInput,
  type IndicadoresPersonalQuery,
  type NominaInput,
  type NominasQuery,
  type PlantillaPeriodoInput,
  type TipoContrato,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
} from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { modeloCerradoEn } from '../fase62/lectura';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';

type Nomina = typeof payrollImports.$inferSelect;
type Fila = typeof workforceMonthly.$inferSelect;
type Cabecera = typeof workforceMonths.$inferSelect;

const nominaNoEncontrada = () =>
  noEncontrado(E.NOMINA_NO_ENCONTRADA, 'Nómina no encontrada');

/**
 * Cabecera de la nómina para cualquier lector y para la auditoría: sin el
 * desglose por trabajador ni textos libres (notas y motivo pueden nombrar a
 * alguien), que solo salen en el detalle.
 */
const dtoNomina = (n: Nomina) => ({
  id: n.id,
  periodo: n.month,
  fecha: n.accrualDate,
  referencia: n.reference,
  estado: n.status,
  trabajadores: n.workers,
  devengadoCentimos: n.grossCents,
  ssEmpresaCentimos: n.employerSsCents,
  otrosCentimos: n.otherSocialCents,
  ssTrabajadorCentimos: n.employeeSsCents,
  irpfCentimos: n.withholdingCents,
  netoCentimos: n.netCents,
  costeCentimos: n.grossCents + n.employerSsCents + n.otherSocialCents,
  horasPagadasCentesimas: n.paidHours,
  horasAusenciaCentesimas: n.absenceHours,
  asientoId: n.journalEntryId,
  retencionId: n.withholdingId,
  anuladaEn: n.cancelledAt,
  asientoAnulacionId: n.cancelEntryId,
  version: n.version,
  creadaPor: n.createdBy,
  creadaEn: n.createdAt,
});

/** Agregados de la plantilla de un mes: lo que puede ver cualquier lector. */
function resumenPlantilla(
  periodo: string,
  cabecera: Cabecera | undefined,
  filas: Fila[],
) {
  const por = (k: (f: Fila) => string | null) =>
    plantillaMediaPor(
      filas.map((f) => ({ ...f, ftePb: BigInt(f.fteBps) })),
      k,
      1,
    );
  return {
    periodo,
    calculada: cabecera !== undefined,
    personas: filas.length,
    ftePb: filas.reduce((s, f) => s + BigInt(f.fteBps), 0n),
    altas: filas.filter((f) => f.hired).length,
    bajas: filas.filter((f) => f.left).length,
    porCategoria: por((f) => f.category),
    porSexo: por((f) => f.sex),
    porContrato: por((f) => f.contractType),
    porCentro: por((f) => f.workCenter),
    sinFechaAlta: cabecera?.withoutStartDate ?? 0,
  };
}

/**
 * Personal y productividad (Fase 58): plantilla mensual en FTE, resúmenes de
 * nómina con su asiento (640/642/649 contra 476/4751/465) y su retención del
 * 111, e indicadores de productividad. Es información de toda la empresa y
 * son datos personales: el detalle por trabajador solo lo ve administración.
 */
@Injectable()
export class PersonalService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  private async ambitoEmpresa(tx?: Tx) {
    if ((await this.dbs.getObrasAccesibles(tx)) !== null)
      throw new ForbiddenException({
        code: E.ALCANCE,
        message:
          'La plantilla y las nóminas abarcan toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private verDetalle() {
    return tieneRol(this.dbs.getContext().role, ROLES_ADMINISTRACION);
  }

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) => {
        await this.ambitoEmpresa(tx);
        return dto55(await fn(tx, this.dbs.getCompanyId()));
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async escribir<T>(
    o: {
      entidad: 'workforce_monthly' | 'payroll_import';
      ruta: string;
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      { ...o, metodo: 'POST', ruta: `personal/${o.ruta}`, fase: 58 },
      ejecutar,
    );
  }

  private async mesCerrado(tx: Tx, companyId: string, periodo: string) {
    const [p] = await tx
      .select({ id: fiscalPeriods.id })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, Number(periodo.slice(0, 4))),
          eq(fiscalPeriods.month, Number(periodo.slice(5, 7))),
          eq(fiscalPeriods.status, 'cerrado'),
        ),
      );
    return !!p;
  }

  private filasMes(tx: Tx, companyId: string, meses: string[]) {
    return tx
      .select()
      .from(workforceMonthly)
      .where(
        and(
          eq(workforceMonthly.companyId, companyId),
          inArray(workforceMonthly.month, meses),
        ),
      )
      .orderBy(asc(workforceMonthly.month), asc(workforceMonthly.trabajadorId));
  }

  private cabeceras(tx: Tx, companyId: string, meses: string[]) {
    return tx
      .select()
      .from(workforceMonths)
      .where(
        and(
          eq(workforceMonths.companyId, companyId),
          inArray(workforceMonths.month, meses),
        ),
      );
  }

  /* ─────────────────────────── plantilla ─────────────────────────── */

  plantilla(q: PlantillaPeriodoInput) {
    const detalle = this.verDetalle();
    return this.leer(async (tx, companyId) => {
      const filas = await this.filasMes(tx, companyId, [q.periodo]);
      const [cabecera] = await this.cabeceras(tx, companyId, [q.periodo]);
      return {
        ...resumenPlantilla(q.periodo, cabecera, filas),
        ...(detalle ? { trabajadores: await this.detalle(tx, filas) } : {}),
      };
    });
  }

  private async detalle(tx: Tx, filas: Fila[]) {
    const ids = filas.map((f) => f.trabajadorId);
    const nombres = new Map(
      ids.length
        ? (
            await tx
              .select({ id: trabajadores.id, nombre: trabajadores.nombre })
              .from(trabajadores)
              .where(inArray(trabajadores.id, ids))
          ).map((t) => [t.id, t.nombre])
        : [],
    );
    return filas.map((f) => ({
      trabajadorId: f.trabajadorId,
      nombre: nombres.get(f.trabajadorId) ?? null,
      categoria: f.category,
      sexo: f.sex,
      contrato: f.contractType,
      centro: f.workCenter,
      dias: f.days,
      jornadaPb: f.workdayBps,
      ftePb: f.fteBps,
      alta: f.hired,
      baja: f.left,
    }));
  }

  /**
   * Recalcula la plantilla del mes desde la ficha de los trabajadores propios
   * y la congela. Con el mes cerrado en contabilidad ya no cambia.
   */
  calcularPlantilla(d: PlantillaPeriodoInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'workforce_monthly',
        ruta: 'plantilla/calcular',
        cuerpo: d,
        clave,
        cerrojo: `plantilla:${d.periodo}`,
      },
      async (tx, companyId, userId) => {
        // El mismo cerrojo que el cierre mensual: o cierra antes y aquí se
        // ve cerrado, o espera a que la plantilla quede escrita.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`periodo:${companyId}:${Number(d.periodo.slice(0, 4))}:${Number(d.periodo.slice(5, 7))}`}))`,
        );
        if (await this.mesCerrado(tx, companyId, d.periodo))
          throw conflicto(
            E.PLANTILLA_PERIODO_CERRADO,
            `El mes ${d.periodo} está cerrado: su plantilla ya no cambia`,
          );
        const [cabAnterior] = await this.cabeceras(tx, companyId, [d.periodo]);
        const anterior = resumenPlantilla(
          d.periodo,
          cabAnterior,
          await this.filasMes(tx, companyId, [d.periodo]),
        );
        const fichas = await tx
          .select({
            id: trabajadores.id,
            alta: trabajadores.fechaAlta,
            baja: trabajadores.fechaBaja,
            jornadaPb: trabajadores.jornadaPb,
            categoria: categories.name,
            sexo: trabajadores.sexo,
            contrato: trabajadores.tipoContrato,
            centro: trabajadores.centroTrabajo,
          })
          .from(trabajadores)
          .leftJoin(
            categories,
            and(
              eq(categories.id, trabajadores.categoryId),
              eq(categories.companyId, companyId),
            ),
          )
          .where(
            and(
              eq(trabajadores.companyId, companyId),
              eq(trabajadores.tipo, 'propio'),
              isNull(trabajadores.deletedAt),
            ),
          )
          .orderBy(asc(trabajadores.id));
        const p = plantillaMes(
          fichas.map((t) => ({ ...t, contrato: t.contrato as TipoContrato })),
          d.periodo,
        );
        await tx
          .delete(workforceMonthly)
          .where(
            and(
              eq(workforceMonthly.companyId, companyId),
              eq(workforceMonthly.month, d.periodo),
            ),
          );
        const filas = p.filas.length
          ? await tx
              .insert(workforceMonthly)
              .values(
                p.filas.map((f) => ({
                  companyId,
                  createdBy: userId,
                  month: d.periodo,
                  trabajadorId: f.trabajadorId,
                  category: f.categoria,
                  sex: f.sexo,
                  contractType: f.contrato,
                  workCenter: f.centro,
                  days: f.dias,
                  workdayBps: f.jornadaPb,
                  fteBps: Number(f.ftePb),
                  hired: f.alta,
                  left: f.baja,
                })),
              )
              .returning()
          : [];
        const [cabecera] = await tx
          .insert(workforceMonths)
          .values({
            companyId,
            createdBy: userId,
            month: d.periodo,
            people: filas.length,
            fteBps: Number(p.ftePb),
            withoutStartDate: p.sinFecha,
          })
          .onConflictDoUpdate({
            target: [workforceMonths.companyId, workforceMonths.month],
            set: {
              createdBy: userId,
              createdAt: new Date(),
              people: filas.length,
              fteBps: Number(p.ftePb),
              withoutStartDate: p.sinFecha,
            },
          })
          .returning();
        // El evento de auditoría es de la plantilla de la empresa en ese mes
        // (agregados, sin datos personales).
        return {
          respuesta: resumenPlantilla(d.periodo, cabecera, filas),
          entidadId: companyId,
          anterior: anterior.calculada ? anterior : undefined,
          meta: { periodo: d.periodo },
        };
      },
    );
  }

  /* ─────────────────────────── nóminas ─────────────────────────── */

  nominas(q: NominasQuery) {
    return this.leer(async (tx, companyId) => ({
      items: (
        await tx
          .select()
          .from(payrollImports)
          .where(
            and(
              eq(payrollImports.companyId, companyId),
              q.ejercicio
                ? sql`left(${payrollImports.month}, 4) = ${String(q.ejercicio)}`
                : undefined,
              q.estado ? eq(payrollImports.status, q.estado) : undefined,
            ),
          )
          .orderBy(desc(payrollImports.month), desc(payrollImports.createdAt))
      ).map(dtoNomina),
    }));
  }

  /** Con el desglose por trabajador: solo administración (controlador). */
  nomina(id: string) {
    return this.leer(async (tx, companyId) => {
      const n = await this.buscarNomina(tx, companyId, id);
      return {
        ...dtoNomina(n),
        notas: n.notes,
        motivoAnulacion: n.cancelReason,
        lineas: n.lines,
      };
    });
  }

  private async buscarNomina(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(payrollImports)
      .where(
        and(eq(payrollImports.companyId, companyId), eq(payrollImports.id, id)),
      );
    const [n] = bloquear ? await q.for('no key update') : await q;
    if (!n) throw nominaNoEncontrada();
    return n;
  }

  /**
   * Orden de bloqueos de las operaciones con asiento y retención (como la
   * Fase 62): ejercicio contable y, sin esperar, el IVA y las retenciones.
   */
  private async bloquearFiscal(tx: Tx, companyId: string, fecha: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, Number(fecha.slice(0, 4)))}))`,
    );
    const r = await tx.execute(
      sql`select pg_try_advisory_xact_lock(hashtext(${`iva:${companyId}`})) as ok`,
    );
    if (!(r.rows[0] as { ok: boolean }).ok)
      throw conflicto(
        'TAX_PERIOD_BUSY',
        'Hay operaciones fiscales registrándose en este momento: repite la operación',
      );
    const cerrado = await modeloCerradoEn(
      tx,
      companyId,
      ['111', '190'],
      [fecha],
    );
    if (cerrado)
      throw conflicto(
        'TAX_PERIOD_CLOSED',
        `El ${cerrado.model} de ${cerrado.period} está cerrado: rectifícalo antes de cambiar sus retenciones`,
      );
  }

  /**
   * Registra el resumen de nómina del mes: cuadra cada línea, exige que los
   * trabajadores sean propios y estén de alta en el mes, contabiliza el
   * asiento y deja la retención del trabajo para el 111 y el 190.
   */
  registrarNomina(d: NominaInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'payroll_import',
        ruta: 'nominas',
        cuerpo: d,
        clave,
        cerrojo: `nomina:${d.referencia}`,
      },
      async (tx, companyId, userId) => {
        const fecha = d.fecha ?? limitesMes(d.periodo).hasta;
        const lineas = d.lineas.map(lineaDeEntrada);
        const { totales, descuadres } = cuadrarNomina(lineas);
        if (descuadres.length)
          throw noValido(
            E.NOMINA_DESCUADRADA,
            `El líquido no cuadra (devengado + otros − Seguridad Social del trabajador − IRPF) en ${descuadres.length} línea(s)`,
          );
        if (lineas.some((l) => l.irpf > l.devengado))
          throw noValido(
            E.NOMINA_DESCUADRADA,
            'La retención de IRPF no puede superar lo devengado',
          );
        await this.exigirTrabajadores(tx, companyId, d);
        const [repetida] = await tx
          .select({ id: payrollImports.id })
          .from(payrollImports)
          .where(
            and(
              eq(payrollImports.companyId, companyId),
              eq(payrollImports.reference, d.referencia),
              eq(payrollImports.status, 'registrada'),
            ),
          );
        if (repetida)
          throw conflicto(
            E.NOMINA_REFERENCIA,
            `Ya hay una nómina registrada con la referencia ${d.referencia}`,
          );
        await this.bloquearFiscal(tx, companyId, fecha);
        // 6490 es del PGC completo (Fase 53): se da de alta si falta.
        if (totales.otros > 0n)
          await tx
            .insert(ledgerAccounts)
            .values(
              planContableFase53('normal')
                .filter((c) => c.codigo === '649' || c.codigo === '6490')
                .map((c) => ({
                  companyId,
                  code: c.codigo,
                  name: c.nombre,
                  type: c.tipo,
                  postable: c.imputable,
                })),
            )
            .onConflictDoNothing();
        const id = randomUUID();
        const concepto = `Nómina ${d.periodo} (${d.referencia})`;
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha,
          concepto,
          origen: 'nomina',
          origenId: id,
          lineas: asientoNomina(totales).map((l) => ({
            cuenta: l.cuenta,
            debe: centsToNumeric(l.debeCentimos),
            haber: centsToNumeric(l.haberCentimos),
            concepto,
            projectId: null,
          })),
        });
        const [retencion] =
          totales.devengado > 0n
            ? await tx
                .insert(taxWithholdings)
                .values({
                  companyId,
                  createdBy: userId,
                  model: '111',
                  perceptionKey: 'trabajo',
                  accrualDate: fecha,
                  recipients: totales.trabajadores,
                  baseCents: totales.devengado,
                  withheldCents: totales.irpf,
                  reference: concepto,
                })
                .returning({ id: taxWithholdings.id })
            : [];
        const [n] = await tx
          .insert(payrollImports)
          .values({
            id,
            companyId,
            createdBy: userId,
            month: d.periodo,
            accrualDate: fecha,
            reference: d.referencia,
            workers: totales.trabajadores,
            grossCents: totales.devengado,
            employerSsCents: totales.ssEmpresa,
            otherSocialCents: totales.otros,
            employeeSsCents: totales.ssTrabajador,
            withholdingCents: totales.irpf,
            netCents: totales.neto,
            paidHours: totales.horasPagadas,
            absenceHours: totales.horasAusencia,
            lines: d.lineas,
            journalEntryId: asiento.id,
            withholdingId: retencion?.id ?? null,
            notes: d.notas ?? null,
          })
          .returning();
        // La auditoría guarda la cabecera: el desglose personal queda en la tabla.
        return { respuesta: dtoNomina(n), entidadId: id };
      },
    );
  }

  private async exigirTrabajadores(tx: Tx, companyId: string, d: NominaInput) {
    const { desde, hasta } = limitesMes(d.periodo);
    const ids = d.lineas.map((l) => l.trabajadorId);
    const validos = await tx
      .select({ id: trabajadores.id })
      .from(trabajadores)
      .where(
        and(
          eq(trabajadores.companyId, companyId),
          inArray(trabajadores.id, ids),
          eq(trabajadores.tipo, 'propio'),
          isNull(trabajadores.deletedAt),
          sql`${trabajadores.fechaAlta} <= ${hasta}`,
          sql`(${trabajadores.fechaBaja} is null or ${trabajadores.fechaBaja} >= ${desde})`,
        ),
      );
    if (validos.length !== new Set(ids).size)
      throw noValido(
        E.NOMINA_TRABAJADOR,
        'Cada línea tiene que ser de un trabajador propio de la empresa dado de alta en el mes',
      );
  }

  /**
   * Anula la nómina: contra-asiento en su fecha y retención anulada. La
   * anula una persona distinta de quien la registró.
   */
  anularNomina(
    id: string,
    d: AnularNominaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la nómina');
    return this.escribir(
      {
        entidad: 'payroll_import',
        ruta: `nominas/${id}/anular`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `nomina-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const n = await this.buscarNomina(tx, companyId, id, true);
        if (n.version !== version) throw conflictoVersion(n.version);
        if (n.status !== 'registrada')
          throw conflicto(E.NOMINA_ANULADA, 'La nómina ya está anulada');
        if (n.createdBy === userId)
          throw sodConflicto(
            'Quien registró la nómina no puede anularla: lo hace otra persona',
          );
        await this.bloquearFiscal(tx, companyId, n.accrualDate);
        const contra = await this.contabilidad.anularDeOrigenEnTx(
          tx,
          companyId,
          ['nomina'],
          n.id,
          d.motivo,
          n.accrualDate,
        );
        if (n.withholdingId)
          await tx
            .update(taxWithholdings)
            .set({
              status: 'anulada',
              cancelledBy: userId,
              cancelledAt: new Date(),
              cancelReason: d.motivo,
              version: sql`${taxWithholdings.version} + 1`,
            })
            .where(
              and(
                eq(taxWithholdings.companyId, companyId),
                eq(taxWithholdings.id, n.withholdingId),
                eq(taxWithholdings.status, 'activa'),
              ),
            );
        const [nueva] = await tx
          .update(payrollImports)
          .set({
            status: 'anulada',
            cancelledBy: userId,
            cancelledAt: new Date(),
            cancelReason: d.motivo,
            cancelEntryId: contra,
            version: n.version + 1,
          })
          .where(
            and(
              eq(payrollImports.companyId, companyId),
              eq(payrollImports.id, id),
            ),
          )
          .returning();
        return {
          respuesta: dtoNomina(nueva),
          entidadId: id,
          anterior: dtoNomina(n),
        };
      },
    );
  }

  /* ─────────────────────────── indicadores ─────────────────────────── */

  /** Agregados del ejercicio y del anterior: no hay datos por trabajador. */
  indicadores(q: IndicadoresPersonalQuery) {
    return this.leer(async (tx, companyId) => {
      const actual = await this.ejercicio(tx, companyId, q.ejercicio);
      const anterior = await this.ejercicio(tx, companyId, q.ejercicio - 1);
      const k = actual.anual;
      const a = anterior.anual;
      return {
        ...actual,
        anterior: anterior.anual,
        variacion: {
          ftePb: variacionPb(k.fteMedioPb, a.fteMedioPb),
          costeCentimos: variacionPb(k.costeCentimos, a.costeCentimos),
          costeMedioFteCentimos: variacionPb(
            k.costeMedioFteCentimos,
            a.costeMedioFteCentimos,
          ),
          ventasPorFteCentimos: variacionPb(
            k.ventasPorFteCentimos,
            a.ventasPorFteCentimos,
          ),
        },
      };
    });
  }

  private async ejercicio(tx: Tx, companyId: string, ejercicio: number) {
    const meses = mesesDelEjercicio(ejercicio);
    const filas = await this.filasMes(tx, companyId, meses);
    const calculados = new Set(
      (await this.cabeceras(tx, companyId, meses)).map((c) => c.month),
    );
    const nominas = await tx
      .select()
      .from(payrollImports)
      .where(
        and(
          eq(payrollImports.companyId, companyId),
          eq(payrollImports.status, 'registrada'),
          inArray(payrollImports.month, meses),
        ),
      );
    const { rows: partes } = await tx.execute<{
      mes: string;
      horas: string;
    }>(sql`
      select to_char(p.work_date, 'YYYY-MM') as mes,
        coalesce(round(sum(p.ordinary_hours + coalesce(p.overtime_hours, 0)) * 100), 0)::text as horas
      from partes_personal p
      join projects o on o.id = p.project_id
      join trabajadores t on t.id = p.trabajador_id and t.company_id = o.company_id
      where o.company_id = ${companyId} and t.tipo = 'propio'
        and p.deleted_at is null
        and p.work_date between ${`${ejercicio}-01-01`} and ${`${ejercicio}-12-31`}
      group by 1`);
    const { rows: mayor } = await tx.execute<{
      mes: number;
      ventas: string;
      resultado: string;
      personal: string;
    }>(sql`
      select b.month as mes,
        coalesce(sum(b.credit_cents - b.debit_cents) filter (where a.code like '70%'), 0)::text as ventas,
        coalesce(sum(b.credit_cents - b.debit_cents) filter (where a.code like '6%' or a.code like '7%'), 0)::text as resultado,
        coalesce(sum(b.debit_cents - b.credit_cents) filter (where a.code like '640%' or a.code like '642%' or a.code like '649%'), 0)::text as personal
      from ledger_balances_monthly b
      join ledger_accounts a on a.company_id = b.company_id and a.id = b.account_id
      where b.company_id = ${companyId} and b.fiscal_year = ${ejercicio}
        and b.month between 1 and 12
      group by b.month`);
    const horasPartes = new Map(partes.map((p) => [p.mes, BigInt(p.horas)]));
    const libro = new Map(mayor.map((m) => [m.mes, m]));
    const porMes = meses.map((mes, i) => {
      const f = filas.filter((x) => x.month === mes);
      const n = nominas.filter((x) => x.month === mes);
      const s = (k: (x: Nomina) => bigint) => n.reduce((t, x) => t + k(x), 0n);
      const m = libro.get(i + 1);
      return {
        periodo: mes,
        plantillaCalculada: calculados.has(mes),
        ftePb: f.reduce((t, x) => t + BigInt(x.fteBps), 0n),
        nominas: n.length,
        sueldosCentimos: s((x) => x.grossCents),
        ssEmpresaCentimos: s((x) => x.employerSsCents),
        costeCentimos: s(
          (x) => x.grossCents + x.employerSsCents + x.otherSocialCents,
        ),
        horasPagadasCentesimas: s((x) => x.paidHours),
        horasAusenciaCentesimas: s((x) => x.absenceHours),
        horasImputadasCentesimas: horasPartes.get(mes) ?? 0n,
        ventasCentimos: BigInt(m?.ventas ?? '0'),
        resultadoCentimos: BigInt(m?.resultado ?? '0'),
        gastoPersonalMayorCentimos: BigInt(m?.personal ?? '0'),
      };
    });
    // Los indicadores del año abarcan los meses con plantilla calculada:
    // FTE medio, coste, ventas y horas salen todos de los mismos meses.
    const computados = porMes.filter((m) => m.plantillaCalculada);
    const conPlantilla = new Set(computados.map((m) => m.periodo));
    const suma = (k: (m: (typeof porMes)[number]) => bigint) =>
      computados.reduce((t, m) => t + k(m), 0n);
    const fte = fteMedio(computados.map((m) => m.ftePb));
    const coste = suma((m) => m.costeCentimos);
    const pagadas = suma((m) => m.horasPagadasCentesimas);
    const ventas = suma((m) => m.ventasCentimos);
    const mayorPersonal = suma((m) => m.gastoPersonalMayorCentimos);
    return {
      ejercicio,
      meses: porMes,
      anual: {
        mesesComputados: computados.length,
        fteMedioPb: fte,
        costeCentimos: coste,
        costeMedioFteCentimos: costeMedioFte(coste, fte),
        ventasCentimos: ventas,
        ventasPorFteCentimos: ventasPorFte(ventas, fte),
        resultadoPorFteCentimos: ventasPorFte(
          suma((m) => m.resultadoCentimos),
          fte,
        ),
        ratioSsSueldosPb: ratioSsSueldos(
          suma((m) => m.ssEmpresaCentimos),
          suma((m) => m.sueldosCentimos),
        ),
        costeHoraRealCentimos: costeHoraReal(coste, pagadas),
        absentismoPb: absentismoPb(
          suma((m) => m.horasAusenciaCentesimas),
          pagadas,
        ),
        coberturaHorasObraPb: coberturaHorasPb(
          suma((m) => m.horasImputadasCentesimas),
          pagadas,
        ),
        gastoPersonalMayorCentimos: mayorPersonal,
        /** Nóminas importadas frente al 640/642/649 del mayor (0 = cuadra). */
        diferenciaMayorCentimos: mayorPersonal - coste,
        plantillaMediaPorCategoria: computados.length
          ? plantillaMediaPor(
              filas
                .filter((f) => conPlantilla.has(f.month))
                .map((f) => ({ ...f, ftePb: BigInt(f.fteBps) })),
              (f) => f.category,
              computados.length,
            )
          : [],
      },
    };
  }
}
