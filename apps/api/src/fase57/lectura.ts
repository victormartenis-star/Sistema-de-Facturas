import { createHash } from 'node:crypto';
import { UnprocessableEntityException } from '@nestjs/common';
import { and, asc, between, eq, lte, ne, or, sql } from 'drizzle-orm';
import {
  corporateTaxReturns as modelos,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  ledgerBalancesMonthly,
  taxAdjustments,
  taxParameters,
  taxReserveMovements,
  taxReserves,
  type DbOrTx,
} from '@erp/db';
import {
  MES_FRACCIONADO,
  PERIODOS_FRACCIONADO,
  SIN_DECISIONES,
  ajustesDeCuentas,
  asientoImpuestoAnual,
  casillas200,
  esCuentaDeResultados,
  limitesPeriodo,
  liquidarSociedades,
  pagoFraccionado,
  partidaPyg,
  provisionImpuesto,
  type AjusteIs,
  type ClaseSaldoFiscal,
  type DecisionesIs,
  type LiquidacionIs,
  type ParametrosFraccionado,
  type ParametrosIs,
  type PeriodoFraccionado,
  type SaldoFiscal,
} from '@erp/shared';
import { dto55 } from '../fase55/ambito';

export type Parametros57 = typeof taxParameters.$inferSelect;
export type Modelo57 = typeof modelos.$inferSelect;

/* ───────────────────────────── parámetros ───────────────────────────── */

export async function buscarParametros(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
): Promise<Parametros57 | undefined> {
  const [p] = await ex
    .select()
    .from(taxParameters)
    .where(
      and(
        eq(taxParameters.companyId, companyId),
        eq(taxParameters.year, ejercicio),
      ),
    );
  return p;
}

export async function exigirParametros(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
) {
  const p = await buscarParametros(ex, companyId, ejercicio);
  if (!p)
    throw new UnprocessableEntityException({
      code: 'TAX_PARAMETERS_REQUIRED',
      message: `Faltan los parámetros del Impuesto sobre Sociedades de ${ejercicio}`,
    });
  return p;
}

const parametrosIs = (p: Parametros57): ParametrosIs => ({
  tramos: p.brackets.map((t) => ({
    hastaCentimos: t.hastaCentimos === null ? null : BigInt(t.hastaCentimos),
    tipoBps: BigInt(t.tipoBps),
  })),
  tipoDiferidoBps: BigInt(p.deferredRateBps),
  binLimiteBps: BigInt(p.lossLimitBps),
  binMinimoCentimos: p.lossMinimumCents,
  deduccionesLimiteBps: BigInt(p.deductionLimitBps),
  capitalizacionBps: BigInt(p.capitalizationBps),
  capitalizacionLimiteBps: BigInt(p.capitalizationLimitBps),
  capitalizacionAniosMantenimiento: p.capitalizationHoldYears,
  capitalizacionAniosPendiente: p.capitalizationCarryYears,
  nivelacionBps: BigInt(p.levelingBps),
  nivelacionMaximoCentimos: p.levelingCapCents,
  nivelacionAnios: p.levelingYears,
  umbralReducidaDimensionCentimos: p.smallCompanyThresholdCents,
  cifraNegociosAnteriorCentimos: p.priorTurnoverCents,
});

const parametrosFraccionado = (p: Parametros57): ParametrosFraccionado => ({
  umbralBaseCentimos: p.installmentThresholdCents,
  opcionBase: p.installmentBaseElected,
  cuotaBps: BigInt(p.installmentQuotaBps),
  baseBps: BigInt(p.installmentBaseBps),
  umbralMinimoCentimos: p.installmentMinimumThresholdCents,
  minimoBps: BigInt(p.installmentMinimumBps),
  cifraNegociosAnteriorCentimos: p.priorTurnoverCents,
});

/* ─────────────────────────────── modelos ─────────────────────────────── */

/** Modelos no anulados de un ejercicio, o de todos si no se indica. */
export const modelosVivos = (
  ex: DbOrTx,
  companyId: string,
  modelo: '200' | '202',
  ejercicio?: number,
) =>
  ex
    .select()
    .from(modelos)
    .where(
      and(
        eq(modelos.companyId, companyId),
        eq(modelos.model, modelo),
        ne(modelos.status, 'anulado'),
        ejercicio === undefined ? undefined : eq(modelos.year, ejercicio),
      ),
    )
    .orderBy(asc(modelos.year), asc(modelos.period));

/* ──────────────────────────────── mayor ──────────────────────────────── */

/**
 * Saldos del ejercicio hasta un mes, desde los saldos mensuales del mayor. El
 * asiento del 200 ya cerrado se descuenta: el borrador se puede recalcular y
 * comparar con el congelado.
 */
async function leerMayor(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
) {
  const b = ledgerBalancesMonthly;
  const cuentas = new Map(
    (
      await ex
        .select({
          codigo: ledgerAccounts.code,
          nombre: ledgerAccounts.name,
          tratamiento: ledgerAccounts.tratamientoFiscal,
          netoDeudorCentimos:
            sql<bigint>`sum(${b.debitCents} - ${b.creditCents})`.mapWith(
              BigInt,
            ),
        })
        .from(b)
        .innerJoin(
          ledgerAccounts,
          and(
            eq(ledgerAccounts.companyId, b.companyId),
            eq(ledgerAccounts.id, b.accountId),
          ),
        )
        .where(
          and(
            eq(b.companyId, companyId),
            eq(b.fiscalYear, ejercicio),
            // La apertura (0) trae pagos a cuenta; la regularización (13) no cuenta.
            or(
              and(
                sql`${ledgerAccounts.code} ~ '^[67]'`,
                between(b.month, 1, mes),
              ),
              and(
                sql`${ledgerAccounts.code} like '473%'`,
                between(b.month, 0, mes),
              ),
            ),
          ),
        )
        .groupBy(ledgerAccounts.id)
    ).map((c) => [c.codigo, c]),
  );
  if (mes === 12) {
    const propias = await ex
      .select({
        codigo: ledgerAccounts.code,
        neto: sql<bigint>`(sum(${journalEntryLines.debit} - ${journalEntryLines.credit}) * 100)::bigint`.mapWith(
          BigInt,
        ),
      })
      .from(modelos)
      .innerJoin(
        journalEntryLines,
        and(
          eq(journalEntryLines.companyId, modelos.companyId),
          eq(journalEntryLines.entryId, modelos.entryId),
        ),
      )
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(
        and(
          eq(modelos.companyId, companyId),
          eq(modelos.model, '200'),
          eq(modelos.year, ejercicio),
          ne(modelos.status, 'anulado'),
        ),
      )
      .groupBy(ledgerAccounts.code);
    for (const p of propias) {
      const c = cuentas.get(p.codigo);
      if (c) c.netoDeudorCentimos -= p.neto;
    }
  }
  const filas = [...cuentas.values()];
  let resultado = 0n;
  let devengado = 0n;
  for (const c of filas) {
    if (!esCuentaDeResultados(c.codigo)) continue;
    if (partidaPyg(c.codigo) !== 'impuesto') resultado -= c.netoDeudorCentimos;
    else if (c.codigo.startsWith('6300')) devengado += c.netoDeudorCentimos;
  }
  const pagosACuenta = filas
    .filter((c) => c.codigo.startsWith('473') && c.netoDeudorCentimos !== 0n)
    .sort((x, y) => (x.codigo < y.codigo ? -1 : 1))
    .map((c) => ({
      cuenta: c.codigo,
      netoDeudorCentimos: c.netoDeudorCentimos,
    }));
  return {
    cuentas: filas,
    resultadoAntesImpuestosCentimos: resultado,
    devengadoCentimos: devengado,
    pagosACuenta,
    pagosACuentaCentimos: pagosACuenta.reduce(
      (t, c) => t + c.netoDeudorCentimos,
      0n,
    ),
  };
}
type Mayor57 = Awaited<ReturnType<typeof leerMayor>>;

/* ─────────────────────────── ajustes y saldos ─────────────────────────── */

async function leerAjustes(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
  mayor: Pick<Mayor57, 'cuentas'>,
) {
  const manuales = await ex
    .select()
    .from(taxAdjustments)
    .where(
      and(
        eq(taxAdjustments.companyId, companyId),
        between(
          taxAdjustments.accrualDate,
          `${ejercicio}-01-01`,
          limitesPeriodo(ejercicio, mes).hasta,
        ),
      ),
    )
    .orderBy(asc(taxAdjustments.accrualDate), asc(taxAdjustments.id));
  const ajustes: AjusteIs[] = [
    ...ajustesDeCuentas(mayor.cuentas),
    ...manuales
      .filter((a) => a.status === 'aprobada')
      .map((a) => ({
        origen: 'manual' as const,
        referencia: a.id,
        concepto: a.reason.slice(0, 240),
        clase: a.kind as AjusteIs['clase'],
        importeCentimos: a.amountCents,
        saldoId: a.reserveId,
      })),
  ];
  return {
    ajustes,
    sinDecidir: manuales.filter((a) => a.status === 'propuesta').length,
  };
}

/**
 * Saldos fiscales con lo pendiente al empezar un ejercicio: solo restan las
 * liquidaciones anteriores no anuladas.
 */
export async function leerSaldos(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
) {
  const r = taxReserves;
  const filas = await ex
    .select({
      fila: r,
      usado:
        sql<bigint>`coalesce(sum(${taxReserveMovements.amountCents}) filter (where ${modelos.id} is not null), 0)`.mapWith(
          BigInt,
        ),
      usadoDiferido:
        sql<bigint>`coalesce(sum(${taxReserveMovements.deferredCents}) filter (where ${modelos.id} is not null), 0)`.mapWith(
          BigInt,
        ),
    })
    .from(r)
    .leftJoin(
      taxReserveMovements,
      and(
        eq(taxReserveMovements.companyId, r.companyId),
        eq(taxReserveMovements.reserveId, r.id),
      ),
    )
    .leftJoin(
      modelos,
      and(
        eq(modelos.companyId, taxReserveMovements.companyId),
        eq(modelos.id, taxReserveMovements.returnId),
        ne(modelos.status, 'anulado'),
        sql`${modelos.year} < ${ejercicio}`,
      ),
    )
    .where(
      and(
        eq(r.companyId, companyId),
        eq(r.status, 'activa'),
        lte(r.originYear, ejercicio),
        // Lo que nació en una liquidación anulada ya no existe.
        sql`not exists (select 1 from corporate_tax_returns a
          where a.company_id = ${r.companyId} and a.id = ${r.returnId} and a.status = 'anulado')`,
      ),
    )
    .groupBy(r.id)
    .orderBy(asc(r.originYear), asc(r.kind), asc(r.id));
  return filas.map(({ fila, usado, usadoDiferido }) => ({
    fila,
    saldo: {
      id: fila.id,
      clase: fila.kind as ClaseSaldoFiscal,
      ejercicioOrigen: fila.originYear,
      ejercicioLimite: fila.limitYear,
      pendienteCentimos: fila.amountCents - usado,
      diferidoCentimos: fila.deferredCents - usadoDiferido,
    } satisfies SaldoFiscal,
  }));
}

/* ───────────────────────────── liquidación ───────────────────────────── */

/** Un `RangeError` del motor es una reversión que ya no cabe en su saldo. */
function liquidar(e: Parameters<typeof liquidarSociedades>[0]): LiquidacionIs {
  try {
    return liquidarSociedades(e);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    throw new UnprocessableEntityException({
      code: 'TAX_REVERSAL_INVALID',
      message: err.message,
    });
  }
}

/** Fraccionados pagados con asiento hasta el fin del mes. */
async function fraccionadosPagados(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
) {
  const [r] = await ex
    .select({
      total: sql<bigint>`coalesce(sum(${modelos.dueCents}), 0)`.mapWith(BigInt),
    })
    .from(modelos)
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntries.companyId, modelos.companyId),
        eq(journalEntries.id, modelos.paymentEntryId),
      ),
    )
    .where(
      and(
        eq(modelos.companyId, companyId),
        eq(modelos.model, '202'),
        eq(modelos.year, ejercicio),
        ne(modelos.status, 'anulado'),
        lte(journalEntries.entryDate, limitesPeriodo(ejercicio, mes).hasta),
      ),
    );
  return r.total;
}

export async function calcularLiquidacion(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
  decisiones: DecisionesIs = SIN_DECISIONES,
  /** Solo el simulador: sustituye al resultado del mayor. */
  resultado?: bigint,
) {
  const parametros = await exigirParametros(ex, companyId, ejercicio);
  const mayor = await leerMayor(ex, companyId, ejercicio, mes);
  const { ajustes, sinDecidir } = await leerAjustes(
    ex,
    companyId,
    ejercicio,
    mes,
    mayor,
  );
  const fraccionados = await fraccionadosPagados(ex, companyId, ejercicio, mes);
  const liquidacion = liquidar({
    ejercicio,
    resultadoAntesImpuestosCentimos:
      resultado ?? mayor.resultadoAntesImpuestosCentimos,
    ajustes,
    saldos: (await leerSaldos(ex, companyId, ejercicio)).map((s) => s.saldo),
    parametros: parametrosIs(parametros),
    decisiones,
    retencionesCentimos: mayor.pagosACuentaCentimos - fraccionados,
    fraccionadosCentimos: fraccionados,
  });
  return { parametros, mayor, liquidacion, sinDecidir };
}

const congelar = (borrador: object) => {
  const dto = dto55(borrador);
  const contenido = JSON.stringify(dto);
  return {
    borrador: dto,
    contenido,
    huella: createHash('sha256').update(contenido, 'utf8').digest('hex'),
  };
};

/**
 * Borrador del 200. Determinista: los mismos datos dan la misma huella, y así
 * se detecta un cambio en el mayor posterior al cierre.
 */
export async function calcular200(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  decisiones: DecisionesIs,
) {
  const c = await calcularLiquidacion(ex, companyId, ejercicio, 12, decisiones);
  const fraccionados = await modelosVivos(ex, companyId, '202', ejercicio);
  const avisos = new Set(c.liquidacion.avisos);
  if (c.sinDecidir > 0) avisos.add('AJUSTES_SIN_DECIDIR');
  if (fraccionados.some((f) => f.dueCents > 0n && !f.paymentEntryId))
    avisos.add('FRACCIONADO_SIN_PAGAR');
  return {
    ...congelar({
      modelo: '200',
      ejercicio,
      norma: c.parametros.legalBasis,
      tramos: c.parametros.brackets,
      decisiones,
      liquidacion: c.liquidacion,
      /** Orientativas hasta que la asesoría las valide. */
      casillas: casillas200(
        c.liquidacion,
        Object.fromEntries(fraccionados.map((f) => [f.period, f.dueCents])),
      ),
      /** Entran en el asiento anual: si cambian, el cierre queda desfasado. */
      contabilidad: {
        devengadoCentimos: c.mayor.devengadoCentimos,
        pagosACuenta: c.mayor.pagosACuenta,
      },
      avisos: [...avisos].sort(),
    }),
    avisos: [...avisos],
    liquidacion: c.liquidacion,
    importe: c.liquidacion.cuotaDiferencialCentimos,
    apuntes: asientoImpuestoAnual(c.liquidacion, {
      devengadoCentimos: c.mayor.devengadoCentimos,
      pagosACuenta: c.mayor.pagosACuenta,
    }),
  };
}

/** Lo que interesa de un 200 congelado (los importes viajan como texto). */
export const contenido200 = (m: Modelo57) =>
  JSON.parse(m.content) as {
    decisiones: {
      incrementoFondosPropiosCentimos: string;
      nivelacionCentimos: string;
      bonificacionesCentimos: string;
      activarCreditos: boolean;
    };
    liquidacion: { cuotaLiquidaCentimos: string; retencionesCentimos: string };
  };

export const aDecisiones = (d: {
  incrementoFondosPropiosCentimos: string;
  nivelacionCentimos: string;
  bonificacionesCentimos: string;
  activarCreditos: boolean;
}): DecisionesIs => ({
  incrementoFondosPropiosCentimos: BigInt(d.incrementoFondosPropiosCentimos),
  nivelacionCentimos: BigInt(d.nivelacionCentimos),
  bonificacionesCentimos: BigInt(d.bonificacionesCentimos),
  activarCreditos: d.activarCreditos,
});

/** El mayor o los ajustes han cambiado desde que se cerró el 200. */
export async function desfasado200(ex: DbOrTx, m: Modelo57) {
  const c = await calcular200(
    ex,
    m.companyId,
    m.year,
    aDecisiones(contenido200(m).decisiones),
  );
  return c.huella !== m.sha256;
}

/* ───────────────────────── pagos fraccionados ───────────────────────── */

/**
 * Cuota de referencia: la del último ejercicio con el plazo del 200 vencido.
 * En el primer pago (abril) todavía es la de dos años antes. Un 200 sin
 * presentar aún se puede reabrir: no sirve de referencia.
 */
async function cuotaReferencia(
  ex: DbOrTx,
  p: Parametros57,
  periodo: PeriodoFraccionado,
): Promise<bigint | null> {
  const primero = periodo === '1P';
  const [m] = await modelosVivos(
    ex,
    p.companyId,
    '200',
    p.year - (primero ? 2 : 1),
  );
  if (m?.status !== 'presentado')
    return primero ? p.quotaBaseFirstCents : p.quotaBaseRestCents;
  const { liquidacion: l } = contenido200(m);
  return BigInt(l.cuotaLiquidaCentimos) - BigInt(l.retencionesCentimos);
}

export async function calcular202(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  periodo: PeriodoFraccionado,
) {
  const mes = MES_FRACCIONADO[periodo];
  const { parametros, liquidacion, sinDecidir } = await calcularLiquidacion(
    ex,
    companyId,
    ejercicio,
    mes,
  );
  const previos = (await modelosVivos(ex, companyId, '202', ejercicio)).filter(
    (m) => m.period < periodo,
  );
  const pago = pagoFraccionado({
    parametros: parametrosFraccionado(parametros),
    cuotaReferenciaCentimos: await cuotaReferencia(ex, parametros, periodo),
    baseAcumuladaCentimos: liquidacion.baseImponibleCentimos,
    resultadoAcumuladoCentimos: liquidacion.resultadoAntesImpuestosCentimos,
    retencionesCentimos: liquidacion.retencionesCentimos,
    anterioresCentimos: previos.reduce((t, m) => t + m.dueCents, 0n),
  });
  const avisos = new Set(pago.avisos);
  // La modalidad de cuota no mira el ejercicio en curso.
  if (pago.modalidad === 'base') {
    for (const a of liquidacion.avisos) avisos.add(a);
    if (sinDecidir > 0) avisos.add('AJUSTES_SIN_DECIDIR');
  }
  return {
    ...congelar({
      modelo: '202',
      ejercicio,
      periodo,
      hastaMes: mes,
      norma: parametros.legalBasis,
      modalidad: pago.modalidad,
      ...(pago.modalidad === 'base' && {
        resultadoCentimos: liquidacion.resultadoAntesImpuestosCentimos,
        baseCentimos: liquidacion.baseImponibleCentimos,
        retencionesCentimos: liquidacion.retencionesCentimos,
        minimoCentimos: pago.minimoCentimos,
      }),
      anteriores: previos.map((m) => ({
        periodo: m.period,
        importeCentimos: m.dueCents,
      })),
      importeCentimos: pago.importeCentimos,
      avisos: [...avisos].sort(),
    }),
    avisos: [...avisos],
    importe: pago.importeCentimos,
    faltaAnterior: PERIODOS_FRACCIONADO.find(
      (x) => x < periodo && !previos.some((m) => m.period === x),
    ),
  };
}

/* ─────────────────── cierre mensual y del ejercicio ─────────────────── */

/**
 * Impuesto debido en el cierre mensual (Fase 56) cuando el ejercicio tiene
 * parámetros. Sin ellos manda el tipo único de los parámetros de devengo.
 * Con el 200 cerrado, diciembre ya está liquidado.
 */
export async function impuestoMensual(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
): Promise<((base: bigint, contabilizado: bigint) => bigint) | undefined> {
  const p = await buscarParametros(ex, companyId, ejercicio);
  if (!p) return undefined;
  if (
    mes === 12 &&
    (await modelosVivos(ex, companyId, '200', ejercicio)).length > 0
  )
    return (_base, contabilizado) => contabilizado;
  const { ajustes } = await leerAjustes(
    ex,
    companyId,
    ejercicio,
    mes,
    await leerMayor(ex, companyId, ejercicio, mes),
  );
  const permanentes = ajustes
    .filter((a) => a.clase === 'permanente')
    .reduce((t, a) => t + a.importeCentimos, 0n);
  const { tramos } = parametrosIs(p);
  return (base) => provisionImpuesto(base, permanentes, tramos);
}

/**
 * Impedimento para cerrar el ejercicio: con parámetros del impuesto, el 200
 * va antes de la regularización y debe coincidir con el mayor.
 */
export async function impedimentoSociedades(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
): Promise<{ code: string; message: string } | null> {
  if (!(await buscarParametros(ex, companyId, ejercicio))) return null;
  const [m] = await modelosVivos(ex, companyId, '200', ejercicio);
  if (!m)
    return {
      code: 'CORPORATE_TAX_NOT_SETTLED',
      message: `Cierra antes la liquidación del Impuesto sobre Sociedades de ${ejercicio}`,
    };
  return (await desfasado200(ex, m))
    ? {
        code: 'CORPORATE_TAX_STALE',
        message: `El mayor de ${ejercicio} ha cambiado desde que se liquidó el Impuesto sobre Sociedades: reabre el 200 y ciérralo de nuevo`,
      }
    : null;
}
