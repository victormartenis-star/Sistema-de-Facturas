import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, lte, sql } from 'drizzle-orm';
import {
  bankFacilities,
  covenants,
  covenantTests,
  financialPlanLines,
  financialPlans,
  fiscalPeriods,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE71 as E,
  ebitdaRecurrente,
  evaluarCovenant,
  fraccionCovenant,
  hoyMadrid,
  limitesPeriodo,
  partidaPyg,
  type CovenantInput,
  type EvaluarCovenantsInput,
  type MagnitudesCovenant,
  type MetricaCovenant,
  type MotivoBancosInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { usuarioPersistible } from '../common/request-context';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { leerRatios } from '../fase55/saldos';
import { ajustesAprobados, saldosVentana } from '../fase56/lectura';
import { conflicto, noEncontrado } from '../fase64/comun';
import { escribir67 } from '../fase67/comun';
import { ambitoEmpresa71, leer71 } from './comun';

type Covenant = typeof covenants.$inferSelect;
type Prueba = typeof covenantTests.$inferSelect;

/** Magnitudes con los dos EBITDA; `motivo` si el balance no es utilizable. */
interface Base {
  magnitudes: MagnitudesCovenant | null;
  ebitdaRecurrente: bigint | null;
  motivo: string | null;
}

const dtoPrueba = (p: Prueba) => ({
  id: p.id,
  covenantId: p.covenantId,
  secuencia: p.sequence,
  fecha: p.testDate,
  origen: p.source,
  umbral: p.threshold,
  numeradorCentimos: p.numeratorCents,
  denominadorCentimos: p.denominatorCents,
  valor: p.value,
  holguraPb: p.headroomBp,
  resultado: p.result,
  motivo: p.reason,
  creadaEn: p.createdAt,
});

const dtoCovenant = (c: Covenant) => ({
  id: c.id,
  nombre: c.name,
  entidad: c.entity,
  posicionId: c.facilityId,
  metrica: c.metric,
  umbral: c.threshold,
  ebitdaRecurrente: c.recurringEbitda,
  fechaInicio: c.startDate,
  fechaFin: c.endDate,
  estado: c.status,
  motivoBaja: c.closeReason,
  creadoPor: c.createdBy,
  creadoEn: c.createdAt,
  version: c.version,
});

const mesDe = (n: number) =>
  `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
const indice = (mes: string) =>
  Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1;

/**
 * Covenants bancarios: alta, baja, prueba automática al cerrar cada mes (por
 * cualquier vía de cierre) o a petición, y proyección con el plan aprobado de
 * la Fase 69.
 */
@Injectable()
export class CovenantsService implements OnModuleInit {
  private readonly logger = new Logger(CovenantsService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  onModuleInit() {
    // En un punto de guardado: un fallo aquí no impide cerrar el mes, y el
    // covenant sin prueba queda a la vista en las alertas.
    this.contabilidad.alCerrarMes(async (tx, companyId, ejercicio, mes) => {
      try {
        await tx.transaction((sp) =>
          this.probar(sp, companyId, ejercicio, mes, 'cierre'),
        );
      } catch (e) {
        this.logger.error(
          `Covenants sin evaluar en el cierre de ${mes}/${ejercicio} de la empresa ${companyId}: ${String(e)}`,
        );
      }
    });
  }

  /* ─────────────────────────── lectura ─────────────────────────── */

  listar() {
    return leer71(this.dbs, (tx, companyId) => this.situacion(tx, companyId));
  }

  /**
   * Covenants con su última prueba hasta una fecha y los meses cerrados sin
   * probar: los cerrados después de darlo de alta y, siempre, el último.
   */
  async situacion(tx: Tx, companyId: string, fecha = hoyMadrid()) {
    const filas = await tx
      .select()
      .from(covenants)
      .where(eq(covenants.companyId, companyId))
      .orderBy(desc(covenants.status), asc(covenants.entity), covenants.name);
    const pruebas = await tx
      .selectDistinctOn([covenantTests.covenantId, covenantTests.testDate])
      .from(covenantTests)
      .where(
        and(
          eq(covenantTests.companyId, companyId),
          lte(covenantTests.testDate, fecha),
        ),
      )
      .orderBy(
        covenantTests.covenantId,
        desc(covenantTests.testDate),
        desc(covenantTests.sequence),
      );
    const cierres = (
      await tx
        .select({
          year: fiscalPeriods.year,
          month: fiscalPeriods.month,
          closedAt: fiscalPeriods.closedAt,
        })
        .from(fiscalPeriods)
        .where(
          and(
            eq(fiscalPeriods.companyId, companyId),
            eq(fiscalPeriods.status, 'cerrado'),
          ),
        )
        .orderBy(asc(fiscalPeriods.year), asc(fiscalPeriods.month))
    )
      .map((p) => ({
        fecha: limitesPeriodo(p.year, p.month).hasta,
        cerradoEn: p.closedAt,
      }))
      .filter((p) => p.fecha <= fecha);
    return filas.map((c) => {
      const suyas = pruebas.filter((x) => x.covenantId === c.id);
      return {
        ...dtoCovenant(c),
        ultimaPrueba: suyas[0] ? dtoPrueba(suyas[0]) : null,
        mesesSinEvaluar:
          c.status !== 'vigente'
            ? []
            : cierres
                .filter(
                  (p, i) =>
                    c.startDate <= p.fecha &&
                    (!c.endDate || c.endDate >= p.fecha) &&
                    (i === cierres.length - 1 ||
                      (p.cerradoEn && p.cerradoEn >= c.createdAt)) &&
                    !suyas.some((x) => x.testDate === p.fecha),
                )
                .map((p) => p.fecha),
      };
    });
  }

  pruebas(id: string) {
    return leer71(this.dbs, async (tx, companyId) => {
      const c = await this.buscar(tx, companyId, id);
      const filas = await tx
        .select()
        .from(covenantTests)
        .where(
          and(
            eq(covenantTests.companyId, companyId),
            eq(covenantTests.covenantId, id),
          ),
        )
        .orderBy(desc(covenantTests.testDate), desc(covenantTests.sequence));
      return { ...dtoCovenant(c), pruebas: filas.map(dtoPrueba) };
    });
  }

  private async buscar(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(covenants)
      .where(and(eq(covenants.companyId, companyId), eq(covenants.id, id)));
    const [c] = bloquear ? await q.for('no key update') : await q;
    if (!c) throw noEncontrado(E.COVENANT, 'Covenant no encontrado');
    return c;
  }

  /* ─────────────────────────── escritura ─────────────────────────── */

  async crear(d: CovenantInput, clave?: string) {
    await ambitoEmpresa71(this.dbs);
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'covenant',
        ruta: 'bancos/covenants',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'covenants',
        fase: 71,
      },
      async (tx, companyId, userId) => {
        if (d.posicionId) {
          const [f] = await tx
            .select({ id: bankFacilities.id })
            .from(bankFacilities)
            .where(
              and(
                eq(bankFacilities.companyId, companyId),
                eq(bankFacilities.id, d.posicionId),
              ),
            );
          if (!f)
            throw noEncontrado(E.POSICION, 'Posición bancaria no encontrada');
        }
        const [ya] = await tx
          .select({ id: covenants.id })
          .from(covenants)
          .where(
            and(
              eq(covenants.companyId, companyId),
              eq(covenants.entity, d.entidad),
              eq(covenants.name, d.nombre),
              eq(covenants.status, 'vigente'),
            ),
          );
        if (ya)
          throw conflicto(
            E.COVENANT_DUPLICADO,
            `Ya hay un covenant vigente «${d.nombre}» con ${d.entidad}`,
          );
        const [c] = await tx
          .insert(covenants)
          .values({
            companyId,
            createdBy: userId,
            name: d.nombre,
            entity: d.entidad,
            facilityId: d.posicionId ?? null,
            metric: d.metrica,
            threshold: BigInt(d.umbral),
            recurringEbitda: d.ebitdaRecurrente ?? false,
            startDate: d.fechaInicio,
            endDate: d.fechaFin ?? null,
          })
          .returning();
        return { respuesta: dtoCovenant(c!), entidadId: c!.id };
      },
    );
  }

  async darDeBaja(
    id: string,
    d: MotivoBancosInput,
    ifMatch?: string,
    clave?: string,
  ) {
    await ambitoEmpresa71(this.dbs);
    const version = exigirIfMatchPositivo(ifMatch, 'el covenant');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'covenant',
        ruta: `bancos/covenants/${id}/baja`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'covenants',
        fase: 71,
      },
      async (tx, companyId) => {
        const c = await this.buscar(tx, companyId, id, true);
        if (c.version !== version) throw conflictoVersion(c.version);
        if (c.status !== 'vigente')
          throw conflicto(
            E.COVENANT_ESTADO,
            'El covenant ya está dado de baja',
          );
        const n = await cambiarEstado(
          tx,
          covenants,
          'covenant',
          id,
          'vigente',
          'baja',
          { closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoCovenant(n),
          entidadId: id,
          anterior: dtoCovenant(c),
        };
      },
    );
  }

  /** Prueba a petición de los covenants en vigor al cierre de un mes. */
  async evaluar(d: EvaluarCovenantsInput, clave?: string) {
    await ambitoEmpresa71(this.dbs);
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'covenant_test',
        ruta: 'bancos/covenants/evaluar',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'covenants',
        fase: 71,
      },
      async (tx, companyId) => ({
        respuesta: {
          ejercicio: d.ejercicio,
          mes: d.mes,
          pruebas: await this.probar(
            tx,
            companyId,
            d.ejercicio,
            d.mes,
            'manual',
          ),
        },
      }),
    );
  }

  /**
   * Evalúa y registra, con auditoría de cada prueba. Sin cerrojos propios: el
   * cierre llega aquí con la cadena de auditoría tomada y esperar a otra
   * evaluación sería un interbloqueo.
   */
  private async probar(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
    origen: 'cierre' | 'manual',
  ) {
    const fecha = limitesPeriodo(ejercicio, mes).hasta;
    const vigentes = await tx
      .select()
      .from(covenants)
      .where(
        and(
          eq(covenants.companyId, companyId),
          eq(covenants.status, 'vigente'),
          sql`${covenants.startDate} <= ${fecha}`,
          sql`(${covenants.endDate} is null or ${covenants.endDate} >= ${fecha})`,
        ),
      )
      .orderBy(covenants.entity, covenants.name);
    if (vigentes.length === 0) return [];
    const base = await this.magnitudes(tx, companyId, ejercicio, mes);
    const salida: ReturnType<typeof dtoPrueba>[] = [];
    for (const c of vigentes) {
      const r = this.calcular(c, base);
      const [p] = await tx
        .insert(covenantTests)
        .values({
          companyId,
          covenantId: c.id,
          testDate: fecha,
          source: origen,
          threshold: c.threshold,
          numeratorCents: r.fraccion?.numerador ?? null,
          denominatorCents: r.fraccion?.denominador ?? null,
          value: r.valor,
          headroomBp: r.holguraPb,
          result: r.resultado,
          reason: r.motivo,
          createdBy: usuarioPersistible(),
        })
        .returning();
      const dto = dtoPrueba(p!);
      await this.audit.registrar(tx, {
        entityType: 'covenant_test',
        entityId: p!.id,
        action: 'create',
        newData: dto55(dto),
        meta: { fase: 71 },
      });
      salida.push(dto);
    }
    return salida;
  }

  private calcular(
    c: Pick<Covenant, 'metric' | 'threshold' | 'recurringEbitda'>,
    b: Base,
  ) {
    const metrica = c.metric as MetricaCovenant;
    const fraccion =
      b.magnitudes &&
      fraccionCovenant(metrica, {
        ...b.magnitudes,
        ebitda: c.recurringEbitda ? b.ebitdaRecurrente : b.magnitudes.ebitda,
      });
    const r = evaluarCovenant({ metrica, umbral: c.threshold, fraccion });
    return {
      ...r,
      fraccion,
      motivo:
        r.resultado === 'sin_datos'
          ? (b.motivo ?? 'No hay doce meses de resultados contabilizados')
          : null,
    };
  }

  /** Balance de la Fase 55 al cierre del mes y resultados de doce meses. */
  private async magnitudes(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ): Promise<Base> {
    const r = await leerRatios(
      tx,
      { companyId, moneda: '', restringido: false },
      ejercicio,
      limitesPeriodo(ejercicio, mes).hasta,
    );
    if (r.cobertura !== 'completa')
      return {
        magnitudes: null,
        ebitdaRecurrente: null,
        motivo: r.aperturaPendiente
          ? 'Falta el asiento de apertura del ejercicio'
          : r.sinClasificar.length > 0
            ? `Cuentas sin masa de balance: ${r.sinClasificar.slice(0, 10).join(', ')}`
            : 'El balance no tiene saldos o no cuadra',
      };
    const anual =
      r.coberturaDoceMeses === 'completa'
        ? await this.docemeses(tx, companyId, ejercicio, mes)
        : null;
    const b = r.masas;
    return {
      motivo: null,
      ebitdaRecurrente: anual?.recurrente ?? null,
      magnitudes: {
        deudaFinanciera: b.deudaFinancieraCentimos,
        efectivo: b.efectivoCentimos,
        activoTotal: b.activoCorrienteCentimos + b.activoNoCorrienteCentimos,
        patrimonioNeto: b.patrimonioNetoCentimos,
        activoCorriente: b.activoCorrienteCentimos,
        pasivoCorriente: b.pasivoCorrienteCentimos,
        ebitda: anual?.ebitda ?? null,
        gastosFinancieros: anual?.gastosFinancieros ?? null,
      },
    };
  }

  private async resultados(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    desde: number,
    hasta: number,
  ) {
    const saldos = await saldosVentana(tx, companyId, ejercicio, desde, hasta);
    const ajustes = (
      await ajustesAprobados(tx, companyId, ejercicio, hasta)
    ).filter((a) => a.mes >= desde);
    return { saldos, ajustes };
  }

  private async docemeses(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ) {
    const actual = await this.resultados(tx, companyId, ejercicio, 1, mes);
    const previo =
      mes < 12
        ? await this.resultados(tx, companyId, ejercicio - 1, mes + 1, 12)
        : { saldos: [], ajustes: [] };
    const saldos = [...previo.saldos, ...actual.saldos];
    const r = ebitdaRecurrente(saldos, [...previo.ajustes, ...actual.ajustes]);
    return {
      ebitda: r.ebitdaCentimos,
      recurrente: r.ebitdaRecurrenteCentimos,
      gastosFinancieros: saldos
        .filter((s) => partidaPyg(s.codigo) === 'gastosFinancieros')
        .reduce((t, s) => t + s.netoDeudorCentimos, 0n),
    };
  }

  /* ─────────────────────────── proyección ─────────────────────────── */

  /**
   * Covenants vigentes sobre el plan aprobado más reciente (Fase 69), mes a
   * mes. Los doce meses de EBITDA e intereses se completan con el mayor antes
   * del inicio del plan. El plan no separa activo y pasivo corriente ni
   * ajustes no recurrentes: la liquidez queda sin datos y el EBITDA es el
   * previsto.
   */
  proyeccion() {
    return leer71(this.dbs, async (tx, companyId) => {
      const [plan] = await tx
        .select()
        .from(financialPlans)
        .where(
          and(
            eq(financialPlans.companyId, companyId),
            eq(financialPlans.status, 'aprobado'),
          ),
        )
        .orderBy(
          desc(financialPlans.startMonth),
          desc(financialPlans.approvedAt),
        )
        .limit(1);
      if (!plan) return { plan: null, covenants: [] };
      const lineas = await tx
        .select()
        .from(financialPlanLines)
        .where(
          and(
            eq(financialPlanLines.companyId, companyId),
            eq(financialPlanLines.runId, plan.approvedRunId!),
          ),
        );
      const valores = new Map(
        lineas.map((l) => [
          `${l.statement}|${l.concept}|${l.month}`,
          l.amountCents,
        ]),
      );
      const v = (clave: string) => valores.get(clave) ?? null;
      const inicio = indice(plan.startMonth);
      const reales = new Map<
        number,
        { ebitda: bigint; intereses: bigint } | null
      >();
      for (let i = inicio - 11; i < inicio; i++) {
        const [a, m] = mesDe(i).split('-').map(Number) as [number, number];
        const { saldos } = await this.resultados(tx, companyId, a, m, m);
        reales.set(
          i,
          saldos.length === 0
            ? null
            : {
                ebitda: ebitdaRecurrente(saldos, []).ebitdaCentimos,
                intereses: saldos
                  .filter((s) => partidaPyg(s.codigo) === 'gastosFinancieros')
                  .reduce((t, s) => t + s.netoDeudorCentimos, 0n),
              },
        );
      }
      const delMes = (i: number) => {
        if (i < inicio) return reales.get(i) ?? null;
        const ebitda = v(`pyg|ebitda|${mesDe(i)}`);
        const intereses = v(`pyg|gastosFinancieros|${mesDe(i)}`);
        return ebitda === null || intereses === null
          ? null
          : { ebitda, intereses };
      };
      const vigentes = await tx
        .select()
        .from(covenants)
        .where(
          and(
            eq(covenants.companyId, companyId),
            eq(covenants.status, 'vigente'),
          ),
        )
        .orderBy(asc(covenants.entity), covenants.name);
      const meses = Array.from({ length: plan.months }, (_, k) => {
        const i = inicio + k;
        const mes = mesDe(i);
        const ventana = Array.from({ length: 12 }, (_, j) => delMes(i - j));
        const completa = ventana.every((x) => x !== null);
        const masa = (c: string) => v(`balance|${c}|${mes}`);
        const deuda = masa('deuda');
        const caja = masa('caja');
        const activo = masa('totalActivo');
        const pn = masa('patrimonioNeto');
        const hay =
          deuda !== null && caja !== null && activo !== null && pn !== null;
        const ebitda = completa
          ? ventana.reduce((s, x) => s + x!.ebitda, 0n)
          : null;
        return {
          mes,
          base: {
            motivo: hay ? null : 'El plan no tiene balance de ese mes',
            ebitdaRecurrente: ebitda,
            magnitudes: hay
              ? {
                  deudaFinanciera: deuda,
                  efectivo: caja,
                  activoTotal: activo,
                  patrimonioNeto: pn,
                  activoCorriente: null,
                  pasivoCorriente: null,
                  ebitda,
                  gastosFinancieros: completa
                    ? ventana.reduce((s, x) => s + x!.intereses, 0n)
                    : null,
                }
              : null,
          },
        };
      });
      return {
        plan: {
          id: plan.id,
          codigo: plan.code,
          escenario: plan.scenario,
          mesInicio: plan.startMonth,
          meses: plan.months,
        },
        covenants: vigentes.map((c) => ({
          id: c.id,
          nombre: c.name,
          entidad: c.entity,
          metrica: c.metric,
          umbral: c.threshold,
          meses: meses
            .filter(({ mes }) => {
              const fin = limitesPeriodo(
                Number(mes.slice(0, 4)),
                Number(mes.slice(5, 7)),
              ).hasta;
              return c.startDate <= fin && (!c.endDate || c.endDate >= fin);
            })
            .map(({ mes, base }) => {
              const r = this.calcular(c, base);
              return {
                mes,
                valor: r.valor,
                holguraPb: r.holguraPb,
                resultado: r.resultado,
              };
            }),
        })),
      };
    });
  }
}
