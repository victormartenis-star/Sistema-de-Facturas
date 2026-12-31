import {
  and,
  between,
  eq,
  gte,
  inArray,
  isNotNull,
  like,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import {
  accrualParameters,
  closeChecklistItems,
  ebitdaAdjustments,
  fixedAssetDepreciations,
  fixedAssets,
  insurancePolicies,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  ledgerBalancesMonthly,
  monthlyAccrualLines,
  monthlyAccruals,
  type DbOrTx,
} from '@erp/db';
import {
  calcularDevengosMes,
  clavePeriodo,
  controlDevengo,
  controlNoRecurrentes,
  cuadroAmortizacion,
  cuentaAjustable,
  esCuentaDeResultados,
  limitesPeriodo,
  partidaPyg,
  toCents,
  type ControlPrevio,
} from '@erp/shared';
import { impuestoMensual } from '../fase57/lectura';

/** Saldos de resultados y de tesorería entre dos meses del ejercicio. */
export async function saldosVentana(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  desde: number,
  hasta: number,
) {
  const b = ledgerBalancesMonthly;
  return ex
    .select({
      codigo: ledgerAccounts.code,
      nombre: ledgerAccounts.name,
      recurrente: ledgerAccounts.recurrente,
      naturaleza: ledgerAccounts.naturalezaCoste,
      porcentajeVariable: ledgerAccounts.porcentajeVariable,
      netoDeudorCentimos:
        sql<bigint>`sum(${b.debitCents} - ${b.creditCents})`.mapWith(BigInt),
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
        // 0 es la apertura y 13 la regularización: no son resultado del mes.
        between(b.month, desde, hasta),
        or(
          like(ledgerAccounts.code, '6%'),
          like(ledgerAccounts.code, '7%'),
          like(ledgerAccounts.code, '57%'),
        ),
      ),
    )
    .groupBy(ledgerAccounts.id);
}

/** Cuotas del cuadro de amortización sin contabilizar hasta el mes. */
export async function cuotasPendientes(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
) {
  const activos = await ex
    .select()
    .from(fixedAssets)
    .where(
      and(
        eq(fixedAssets.companyId, companyId),
        eq(fixedAssets.status, 'activo'),
        lte(fixedAssets.startDate, limitesPeriodo(ejercicio, mes).hasta),
      ),
    );
  if (activos.length === 0) return { activos: 0, cuotas: 0, importe: 0n };
  const hechas = await ex
    .select({
      assetId: fixedAssetDepreciations.assetId,
      year: fixedAssetDepreciations.year,
      month: fixedAssetDepreciations.month,
    })
    .from(fixedAssetDepreciations)
    .where(
      and(
        eq(fixedAssetDepreciations.companyId, companyId),
        inArray(
          fixedAssetDepreciations.assetId,
          activos.map((a) => a.id),
        ),
      ),
    );
  const ya = new Set(
    hechas.map((h) => `${h.assetId}|${clavePeriodo(h.year, h.month)}`),
  );
  const limite = clavePeriodo(ejercicio, mes);
  let cuotas = 0;
  let importe = 0n;
  for (const a of activos)
    for (const c of cuadroAmortizacion({
      coste: a.cost,
      residual: a.residualValue,
      vidaMeses: a.usefulLifeMonths,
      inicio: a.startDate,
    })) {
      const clave = clavePeriodo(c.ejercicio, c.mes);
      if (clave > limite) break;
      if (c.cuota > 0 && !ya.has(`${a.id}|${clave}`)) {
        cuotas += 1;
        importe += toCents(c.cuota);
      }
    }
  return { activos: activos.length, cuotas, importe };
}

/**
 * Devengos que faltan por contabilizar al cierre del mes. `amortizacion`
 * estima el resultado con las cuotas que aún no están en el mayor.
 */
export async function leerDevengos(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
  amortizacion = 0n,
) {
  const { desde, hasta } = limitesPeriodo(ejercicio, mes);
  const l = monthlyAccrualLines;
  const d = monthlyAccruals;
  const aprobados = and(
    eq(d.companyId, companyId),
    eq(d.year, ejercicio),
    eq(d.status, 'aprobada'),
  );
  const [parametros] = await ex
    .select()
    .from(accrualParameters)
    .where(
      and(
        eq(accrualParameters.companyId, companyId),
        eq(accrualParameters.year, ejercicio),
      ),
    );
  const polizas = await ex
    .select({
      id: insurancePolicies.id,
      numero: insurancePolicies.policyNumber,
      cuentaGasto: insurancePolicies.expenseAccount,
      obraId: insurancePolicies.projectId,
      centroId: insurancePolicies.costCenterId,
      primaCentimos: insurancePolicies.premiumCents,
      desde: insurancePolicies.startDate,
      hasta: insurancePolicies.endDate,
      // Sin la prima en el mayor al corte no hay gasto que diferir.
      anulada: sql<boolean>`(${insurancePolicies.status} = 'anulada' or not exists (
        select 1 from ${journalEntries} je
        where je.company_id = ${insurancePolicies.companyId}
          and je.source = 'factura_compra' and je.source_id = ${insurancePolicies.invoiceId}
          and je.reverses_id is null and je.entry_date <= ${hasta}
          and not exists (select 1 from ${journalEntries} c
            where c.company_id = je.company_id and c.id = je.reversed_by_id
              and c.entry_date <= ${hasta})))`,
    })
    .from(insurancePolicies)
    .where(
      and(
        eq(insurancePolicies.companyId, companyId),
        gte(insurancePolicies.endDate, desde),
      ),
    );
  const periodificado = new Map(
    (
      await ex
        .select({
          id: l.policyId,
          importe: sql<bigint>`sum(${l.amountCents})`.mapWith(BigInt),
        })
        .from(l)
        .innerJoin(d, and(eq(d.companyId, l.companyId), eq(d.id, l.accrualId)))
        .where(and(aprobados, eq(d.month, mes), eq(l.concept, 'seguros')))
        .groupBy(l.policyId)
    ).map((f) => [f.id, f.importe]),
  );
  const [pagas] = await ex
    .select({
      importe: sql<bigint>`coalesce(sum(${l.amountCents}), 0)`.mapWith(BigInt),
    })
    .from(l)
    .innerJoin(d, and(eq(d.companyId, l.companyId), eq(d.id, l.accrualId)))
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntries.companyId, l.companyId),
        eq(journalEntries.id, l.journalEntryId),
      ),
    )
    .where(
      and(
        aprobados,
        lte(d.month, mes),
        eq(l.concept, 'pagas_extra'),
        // Un asiento anulado a mano deja de contar desde su contra-asiento.
        sql`not exists (select 1 from ${journalEntries} c
          where c.company_id = ${journalEntries.companyId}
            and c.id = ${journalEntries.reversedById} and c.entry_date <= ${hasta})`,
      ),
    );
  const acumulado = await saldosVentana(ex, companyId, ejercicio, 1, mes);
  let antesImpuestos = 0n;
  let impuesto = 0n;
  for (const s of acumulado) {
    if (!esCuentaDeResultados(s.codigo)) continue;
    if (partidaPyg(s.codigo) !== 'impuesto')
      antesImpuestos -= s.netoDeudorCentimos;
    // El diferido (6301) no forma parte del corriente devengado.
    else if (s.codigo.startsWith('6300')) impuesto += s.netoDeudorCentimos;
  }
  return {
    parametros,
    calculo: calcularDevengosMes({
      mes,
      corte: hasta,
      parametros: parametros
        ? {
            tipoImpuestoBps: BigInt(parametros.corporateTaxBps),
            pagasAnualCentimos: parametros.extraPayAnnualCents,
          }
        : null,
      polizas: polizas.map((p) => ({
        ...p,
        periodificadoCentimos: periodificado.get(p.id) ?? 0n,
      })),
      pagasDevengadasCentimos: pagas.importe,
      personalCentimos: acumulado
        .filter((s) => s.codigo.startsWith('64'))
        .reduce((t, s) => t + s.netoDeudorCentimos, 0n),
      resultadoAntesImpuestosCentimos: antesImpuestos - amortizacion,
      impuestoContabilizadoCentimos: impuesto,
      impuestoDebido: await impuestoMensual(ex, companyId, ejercicio, mes),
    }),
  };
}

const CONTROLES = {
  devengo_seguros: 'seguros',
  devengo_pagas_extra: 'pagas_extra',
  impuesto_devengado: 'impuesto',
} as const;

/** Controles del checklist de la Fase 56 (null si el código no es suyo). */
export async function controlCierre56(
  ex: DbOrTx,
  companyId: string,
  codigo: string,
  ejercicio: number,
  mes: number,
): Promise<ControlPrevio | null> {
  if (codigo in CONTROLES) {
    const { calculo } = await leerDevengos(ex, companyId, ejercicio, mes);
    return controlDevengo(calculo, CONTROLES[codigo as keyof typeof CONTROLES]);
  }
  if (codigo !== 'no_recurrentes') return null;
  const { desde, hasta } = limitesPeriodo(ejercicio, mes);
  const [p] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(ebitdaAdjustments)
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntries.companyId, ebitdaAdjustments.companyId),
        eq(journalEntries.id, ebitdaAdjustments.entryId),
      ),
    )
    .where(
      and(
        eq(ebitdaAdjustments.companyId, companyId),
        eq(ebitdaAdjustments.status, 'propuesta'),
        between(journalEntries.entryDate, desde, hasta),
      ),
    );
  const marcadas = (
    await saldosVentana(ex, companyId, ejercicio, mes, mes)
  ).filter(
    (s) =>
      !s.recurrente && cuentaAjustable(s.codigo) && s.netoDeudorCentimos !== 0n,
  );
  return controlNoRecurrentes({
    propuestos: p.n,
    cuentas: marcadas.length,
    importe: marcadas.reduce((t, s) => t + s.netoDeudorCentimos, 0n),
  });
}

/**
 * Conceptos sin devengar ni excepción firmada en el checklist. La aplicación
 * del resultado los exige vacíos en diciembre.
 */
export async function devengosSinJustificar(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  mes: number,
): Promise<string[]> {
  const { calculo } = await leerDevengos(ex, companyId, ejercicio, mes);
  const pendientes = Object.entries(CONTROLES)
    .filter(([, c]) => controlDevengo(calculo, c).estado !== 'ok')
    .map(([codigo]) => codigo);
  if ((await cuotasPendientes(ex, companyId, ejercicio, mes)).cuotas > 0)
    pendientes.unshift('amortizacion');
  if (pendientes.length === 0) return [];
  const firmadas = await ex
    .select({ codigo: closeChecklistItems.taskCode })
    .from(closeChecklistItems)
    .where(
      and(
        eq(closeChecklistItems.companyId, companyId),
        eq(closeChecklistItems.year, ejercicio),
        eq(closeChecklistItems.month, mes),
        isNotNull(closeChecklistItems.status),
        inArray(closeChecklistItems.taskCode, pendientes),
      ),
    );
  const con = new Set(firmadas.map((f) => f.codigo));
  return pendientes.filter((c) => !con.has(c));
}

/**
 * Ajustes aprobados del ejercicio con su mes. Si el asiento se anuló, el
 * ajuste se compensa en el mes del contra-asiento, como hace el mayor.
 */
export async function ajustesAprobados(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  hastaMes: number,
) {
  const contra = sql`(select c.entry_date from ${journalEntries} c
    where c.company_id = ${journalEntries.companyId} and c.id = ${journalEntries.reversedById})`;
  const filas = await ex
    .select({
      codigo: ledgerAccounts.code,
      fecha: journalEntries.entryDate,
      fechaContra: sql<string | null>`${contra}::text`,
      importe: ebitdaAdjustments.amountCents,
      deudor: sql<boolean>`${journalEntryLines.debit} > ${journalEntryLines.credit}`,
    })
    .from(ebitdaAdjustments)
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntries.companyId, ebitdaAdjustments.companyId),
        eq(journalEntries.id, ebitdaAdjustments.entryId),
      ),
    )
    .innerJoin(
      journalEntryLines,
      and(
        eq(journalEntryLines.companyId, ebitdaAdjustments.companyId),
        eq(journalEntryLines.id, ebitdaAdjustments.entryLineId),
      ),
    )
    .innerJoin(
      ledgerAccounts,
      and(
        eq(ledgerAccounts.companyId, journalEntryLines.companyId),
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      ),
    )
    .where(
      and(
        eq(ebitdaAdjustments.companyId, companyId),
        eq(ebitdaAdjustments.status, 'aprobada'),
      ),
    );
  const salida: { mes: number; codigo: string; netoDeudorCentimos: bigint }[] =
    [];
  for (const f of filas) {
    const neto = f.deudor ? f.importe : -f.importe;
    for (const [fecha, netoDeudorCentimos] of [
      [f.fecha, neto],
      [f.fechaContra, -neto],
    ] as const) {
      const mes = Number(fecha?.slice(5, 7));
      if (fecha?.startsWith(`${ejercicio}-`) && mes <= hastaMes)
        salida.push({ mes, codigo: f.codigo, netoDeudorCentimos });
    }
  }
  return salida;
}
