import { and, desc, eq, sql } from 'drizzle-orm';
import {
  bankAccounts,
  bankFacilities,
  bankFacilityBalances,
  bankGuaranteeLines,
  cashInvestments,
  contacts,
  creditLines,
  equipmentLeases,
  loanSchedules,
  type Tx,
} from '@erp/db';
import {
  costeEfectivoCuadro,
  costeEfectivoLinea,
  cuadroLeasing,
  hoyMadrid,
  repartoPlazos,
  sumarMeses42,
  toCents,
  type FilaCuadro,
  type RiesgoEntidad,
  type TipoPosicion,
} from '@erp/shared';

export type Facilidad = typeof bankFacilities.$inferSelect;
type Leasing = typeof equipmentLeases.$inferSelect;

/** Una posición del pool a una fecha, venga de donde venga. */
export interface Posicion {
  /** Posición registrada (con comisiones); sin ella, solo el origen. */
  posicionId: string | null;
  origenId: string | null;
  tipo: TipoPosicion;
  entidad: string;
  codigoEntidad: string | null;
  referencia: string;
  limite: bigint | null;
  dispuesto: bigint;
  disponible: bigint;
  corto: bigint;
  largo: bigint;
  /** Solo cuentas: saldo a favor. */
  saldo: bigint | null;
  inicio: string | null;
  vencimiento: string | null;
  tipoPb: number | null;
  costeAnual: bigint | null;
  costeEfectivoPb: bigint | null;
  /** Fecha del dispuesto si se informa a mano. */
  dispuestoA: string | null;
  version: number | null;
}

export const cuadroDeLeasing = (l: Leasing) =>
  cuadroLeasing({
    principal: l.principalCents,
    tipoPb: l.rateBp,
    plazoMeses: l.termMonths,
    opcionCompra: l.purchaseOptionCents,
    fechaPrimeraCuota: l.firstDueDate,
  });

const comisionesDe = (f: Facilidad | undefined) => ({
  aperturaPb: f?.openingFeeBp ?? 0,
  estudio: f?.studyFeeCents ?? 0n,
  noDisposicionPb: f?.unusedFeeBp ?? 0,
});

/** Préstamos y leasing vivos a una fecha, con las filas de su cuadro. */
export async function leerDeudaConCuadro(
  tx: Tx,
  companyId: string,
  fecha: string,
) {
  const prestamos = await tx
    .select()
    .from(bankFacilities)
    .where(
      and(
        eq(bankFacilities.companyId, companyId),
        eq(bankFacilities.kind, 'prestamo'),
        sql`${bankFacilities.startDate} <= ${fecha}`,
        sql`(${bankFacilities.cancelledOn} is null or ${bankFacilities.cancelledOn} > ${fecha})`,
      ),
    )
    .orderBy(bankFacilities.reference);
  const cuotas = await tx
    .select()
    .from(loanSchedules)
    .where(eq(loanSchedules.companyId, companyId))
    .orderBy(loanSchedules.number);
  const porPrestamo = new Map<string, FilaCuadro[]>();
  for (const c of cuotas) {
    const filas = porPrestamo.get(c.facilityId) ?? [];
    filas.push({
      numero: c.number,
      tipo: 'cuota',
      fecha: c.dueDate,
      importe: c.amountCents,
      intereses: c.interestCents,
      capital: c.principalCents,
      pendiente: c.outstandingCents,
    });
    porPrestamo.set(c.facilityId, filas);
  }
  const leasings = await tx
    .select({ l: equipmentLeases, entidad: contacts.legalName })
    .from(equipmentLeases)
    .leftJoin(
      contacts,
      and(
        eq(contacts.companyId, equipmentLeases.companyId),
        eq(contacts.id, equipmentLeases.contactId),
      ),
    )
    .where(
      and(
        eq(equipmentLeases.companyId, companyId),
        sql`(${equipmentLeases.cancelledOn} is null or ${equipmentLeases.cancelledOn} > ${fecha})`,
      ),
    )
    .orderBy(equipmentLeases.reference);
  return {
    prestamos: prestamos.map((f) => ({
      f,
      filas: porPrestamo.get(f.id) ?? [],
    })),
    // El contrato no guarda la firma: cuenta desde un mes antes de la 1.ª cuota.
    leasings: leasings
      .filter(({ l }) => sumarMeses42(l.firstDueDate, -1) <= fecha)
      .map(({ l, entidad }) => ({
        l,
        entidad,
        filas: cuadroDeLeasing(l).filas,
      })),
  };
}

/**
 * Pool bancario a una fecha: cuentas, pólizas, préstamos, leasing, líneas de
 * avales y posiciones informadas. Las que ya viven en otro módulo se leen de
 * allí; la posición registrada solo aporta comisiones y código de entidad. El
 * dispuesto de pólizas y avales se reconstruye con sus movimientos y el
 * informado, con su historial; el saldo de las cuentas es siempre el actual.
 */
export async function leerPosiciones(
  tx: Tx,
  companyId: string,
  fecha: string,
): Promise<Posicion[]> {
  const facilidades = await tx
    .select()
    .from(bankFacilities)
    .where(
      and(
        eq(bankFacilities.companyId, companyId),
        sql`(${bankFacilities.cancelledOn} is null or ${bankFacilities.cancelledOn} > ${fecha})`,
      ),
    )
    .orderBy(bankFacilities.reference);
  const de = (
    campo: 'creditLineId' | 'leaseId' | 'guaranteeLineId',
    id: string,
  ) => facilidades.find((f) => f[campo] === id);
  const base = (f: Facilidad | undefined) => ({
    posicionId: f?.id ?? null,
    codigoEntidad: f?.entityCode ?? null,
    version: f?.version ?? null,
    corto: 0n,
    largo: 0n,
    saldo: null,
    dispuestoA: null,
  });
  const salida: Posicion[] = [];

  const cuentas = await tx
    .select()
    .from(bankAccounts)
    .where(
      and(
        eq(bankAccounts.companyId, companyId),
        eq(bankAccounts.kind, 'banco'),
        eq(bankAccounts.isActive, true),
        sql`${bankAccounts.deletedAt} is null`,
      ),
    )
    .orderBy(bankAccounts.name);
  for (const c of cuentas)
    salida.push({
      ...base(undefined),
      origenId: c.id,
      tipo: 'cuenta',
      entidad: c.name,
      referencia: c.iban ?? c.name,
      limite: null,
      dispuesto: 0n,
      disponible: 0n,
      saldo: toCents(c.currentBalance),
      inicio: null,
      vencimiento: null,
      tipoPb: null,
      costeAnual: null,
      costeEfectivoPb: null,
    });

  const polizas = await tx
    .select({
      l: creditLines,
      // Lo dispuesto o amortizado después de la fecha se deshace. Con el
      // nombre de la tabla: Drizzle no califica las columnas sin un join.
      posterior: sql<string>`coalesce((select sum(case m.kind when 'disposicion' then m.amount
          when 'amortizacion' then -m.amount else 0 end)
        from credit_line_movements m
        where m.company_id = credit_lines.company_id and m.credit_line_id = credit_lines.id
          and m.status = 'vigente' and m.movement_date > ${fecha}), 0)::text`,
    })
    .from(creditLines)
    .where(
      and(
        eq(creditLines.companyId, companyId),
        sql`${creditLines.startDate} <= ${fecha}`,
        sql`(${creditLines.isActive} or ${creditLines.cancelledOn} > ${fecha})`,
      ),
    )
    .orderBy(creditLines.reference);
  for (const { l, posterior } of polizas) {
    const f = de('creditLineId', l.id);
    const limite = toCents(l.limitAmount);
    const neto = toCents(l.drawnAmount) - toCents(posterior);
    const dispuesto = neto > 0n ? neto : 0n;
    const tipoPb =
      l.interestRatePct === null ? null : Number(toCents(l.interestRatePct));
    const coste =
      tipoPb === null
        ? null
        : costeEfectivoLinea({
            limite,
            dispuesto,
            tipoPb,
            comisiones: comisionesDe(f),
            inicio: l.startDate,
            vencimiento: l.maturityDate,
          });
    salida.push({
      ...base(f),
      origenId: l.id,
      tipo: 'poliza',
      entidad: l.entity,
      referencia: l.reference,
      limite,
      dispuesto,
      disponible:
        l.maturityDate > fecha && limite > dispuesto ? limite - dispuesto : 0n,
      corto: dispuesto,
      inicio: l.startDate,
      vencimiento: l.maturityDate,
      tipoPb,
      costeAnual: coste?.costeAnual ?? null,
      costeEfectivoPb: coste?.costeEfectivoPb ?? null,
    });
  }

  const deuda = await leerDeudaConCuadro(tx, companyId, fecha);
  for (const { f, filas } of deuda.prestamos) {
    const r = repartoPlazos(filas, fecha);
    if (r.vivo === 0n) continue;
    salida.push({
      ...base(f),
      origenId: null,
      tipo: 'prestamo',
      entidad: f.entity,
      referencia: f.reference,
      limite: f.limitCents,
      dispuesto: r.vivo,
      disponible: 0n,
      corto: r.corto,
      largo: r.largo,
      inicio: f.startDate,
      vencimiento: f.maturityDate,
      tipoPb: f.rateBp,
      costeAnual: null,
      costeEfectivoPb: costeEfectivoCuadro(
        f.limitCents!,
        filas,
        comisionesDe(f),
      ),
    });
  }
  for (const { l, entidad, filas } of deuda.leasings) {
    const r = repartoPlazos(filas, fecha);
    if (r.vivo === 0n) continue;
    const f = de('leaseId', l.id);
    salida.push({
      ...base(f),
      origenId: l.id,
      tipo: 'leasing',
      entidad: f?.entity ?? entidad ?? 'Sin entidad',
      referencia: l.reference,
      limite: l.principalCents,
      dispuesto: r.vivo,
      disponible: 0n,
      corto: r.corto,
      largo: r.largo,
      inicio: sumarMeses42(l.firstDueDate, -1),
      vencimiento: filas.at(-1)!.fecha,
      tipoPb: l.rateBp,
      costeAnual: null,
      costeEfectivoPb: costeEfectivoCuadro(
        l.principalCents,
        filas,
        comisionesDe(f),
      ),
    });
  }

  // Avales emitidos vivos a la fecha, por entidad, con o sin línea.
  const { rows: avales } = await tx.execute<{
    clave: string;
    entidad: string;
    vivo: string;
  }>(sql`
    select lower(g.issuer) as clave, min(g.issuer) as entidad, sum(m.vivo)::text as vivo
    from bank_guarantees g
    cross join lateral (
      select x.outstanding_after as vivo from bank_guarantee_movements x
      where x.company_id = g.company_id and x.guarantee_id = g.id and x.movement_date <= ${fecha}
      order by x.movement_date desc, x.created_at desc limit 1
    ) m
    where g.company_id = ${companyId} and g.direction = 'emitido' and m.vivo > 0
    group by lower(g.issuer)`);
  const lineas = await tx
    .select()
    .from(bankGuaranteeLines)
    .where(
      and(
        eq(bankGuaranteeLines.companyId, companyId),
        eq(bankGuaranteeLines.isActive, true),
      ),
    )
    .orderBy(bankGuaranteeLines.issuer);
  const aval = (
    p: Pick<Posicion, 'entidad' | 'referencia' | 'limite' | 'vencimiento'>,
    dispuesto: bigint,
    linea?: string,
  ): Posicion => ({
    ...base(linea ? de('guaranteeLineId', linea) : undefined),
    origenId: linea ?? null,
    tipo: 'avales',
    ...p,
    dispuesto,
    disponible:
      p.limite !== null &&
      p.limite > dispuesto &&
      (!p.vencimiento || p.vencimiento >= fecha)
        ? p.limite - dispuesto
        : 0n,
    inicio: null,
    tipoPb: null,
    costeAnual: null,
    costeEfectivoPb: null,
  });
  for (const l of lineas) {
    const a = avales.find((x) => x.clave === l.issuer.toLowerCase());
    salida.push(
      aval(
        {
          entidad: l.issuer,
          referencia: `Línea de avales ${l.issuer}`,
          limite: toCents(l.limitAmount),
          vencimiento: l.expiryDate,
        },
        a ? toCents(a.vivo) : 0n,
        l.id,
      ),
    );
  }
  for (const a of avales)
    if (!lineas.some((l) => l.issuer.toLowerCase() === a.clave))
      salida.push(
        aval(
          {
            entidad: a.entidad,
            referencia: `Avales sin línea ${a.entidad}`,
            limite: null,
            vencimiento: null,
          },
          toCents(a.vivo),
        ),
      );

  // El último dispuesto informado a la fecha (o el primero, si aún no había).
  const saldos = await tx
    .selectDistinctOn([bankFacilityBalances.facilityId])
    .from(bankFacilityBalances)
    .where(eq(bankFacilityBalances.companyId, companyId))
    .orderBy(
      bankFacilityBalances.facilityId,
      sql`(${bankFacilityBalances.balanceDate} <= ${fecha}) desc`,
      sql`case when ${bankFacilityBalances.balanceDate} <= ${fecha}
        then ${bankFacilityBalances.balanceDate} end desc`,
      sql`case when ${bankFacilityBalances.balanceDate} > ${fecha}
        then ${bankFacilityBalances.balanceDate} end`,
      desc(bankFacilityBalances.sequence),
    );
  for (const f of facilidades) {
    const s = saldos.find((x) => x.facilityId === f.id);
    if (!s || f.startDate! > fecha) continue;
    const coste = costeEfectivoLinea({
      limite: s.limitCents,
      dispuesto: s.drawnCents,
      tipoPb: f.rateBp!,
      comisiones: comisionesDe(f),
      inicio: f.startDate!,
      vencimiento: f.maturityDate!,
    });
    salida.push({
      ...base(f),
      origenId: null,
      tipo: f.kind as TipoPosicion,
      entidad: f.entity,
      referencia: f.reference,
      limite: s.limitCents,
      dispuesto: s.drawnCents,
      disponible: f.maturityDate! > fecha ? s.limitCents - s.drawnCents : 0n,
      corto: s.drawnCents,
      inicio: f.startDate,
      vencimiento: f.maturityDate,
      tipoPb: f.rateBp,
      costeAnual: coste.costeAnual,
      costeEfectivoPb: coste.costeEfectivoPb,
      dispuestoA: s.balanceDate,
    });
  }
  return salida;
}

/**
 * Apuntes con la historia completa, que sustituye a la apertura si hay cierre
 * del ejercicio anterior. Original anulado y contra-asiento cuentan los dos.
 */
export const apuntesDe = (companyId: string) => sql`
    from journal_entries je
    join journal_entry_lines l on l.company_id = je.company_id and l.entry_id = je.id
    join ledger_accounts la on la.company_id = l.company_id and la.id = l.account_id
    left join journal_entries o on o.company_id = je.company_id and o.id = je.reverses_id
    where je.company_id = ${companyId}
      and coalesce(o.source, je.source) not in ('cierre_ejercicio', 'regularizacion_ejercicio')
      and not (coalesce(o.source, je.source) = 'apertura_ejercicio' and exists (
        select 1 from journal_entries ci
        where ci.company_id = je.company_id and ci.source = 'cierre_ejercicio'
          and ci.fiscal_year = coalesce(o.fiscal_year, je.fiscal_year) - 1))`;

/** Saldo acreedor del mayor a una fecha por prefijo de cuenta. */
export async function leerMayor(tx: Tx, companyId: string, fecha: string) {
  const { rows } = await tx.execute<{ codigo: string; neto: string }>(sql`
    select la.code as codigo, sum(l.credit - l.debit)::text as neto
    ${apuntesDe(companyId)} and je.entry_date <= ${fecha}
      and la.code ~ '^(17|52|54|572)'
    group by la.code`);
  return (...prefijos: string[]) =>
    rows
      .filter((r) => prefijos.some((p) => r.codigo.startsWith(p)))
      .reduce((s, r) => s + toCents(r.neto), 0n);
}

/** Saldo de bancos (572) más bajo desde una fecha, día a día. */
export async function cajaMinimaDesde(
  tx: Tx,
  companyId: string,
  desde: string,
) {
  const { rows } = await tx.execute<{ minimo: string }>(sql`
    select min(d.saldo)::text as minimo from (
      select x.dia, sum(sum(x.neto)) over (order by x.dia) as saldo from (
        select greatest(je.entry_date, ${desde}::date) as dia, l.debit - l.credit as neto
        ${apuntesDe(companyId)} and la.code like '572%'
      ) x group by x.dia
    ) d`);
  return toCents(rows[0]?.minimo ?? '0');
}

/**
 * Pool frente al mayor por grupos. Los avales y el confirming no tienen
 * cuenta de deuda (contingente y proveedores). Las cuentas solo se comparan
 * hoy: su saldo no se guarda por fecha.
 */
export async function cuadrePool(
  tx: Tx,
  companyId: string,
  fecha: string,
  posiciones: readonly Posicion[],
) {
  const mayor = await leerMayor(tx, companyId, fecha);
  const pool = (...tipos: TipoPosicion[]) =>
    posiciones
      .filter((p) => tipos.includes(p.tipo))
      .reduce((s, p) => s + p.dispuesto, 0n);
  const colocado = (await leerColocaciones(tx, companyId, fecha)).reduce(
    (s, c) => s + c.principalCents,
    0n,
  );
  const grupos: [string, bigint, bigint][] = [
    ['prestamos', pool('prestamo'), mayor('170', '5200')],
    ['polizas', pool('poliza'), mayor('5201')],
    ['leasing', pool('leasing'), mayor('174', '524')],
    ['descuento', pool('descuento'), mayor('5208')],
    ['factoring', pool('factoring'), mayor('5209')],
    ['colocaciones', colocado, -mayor('541', '548')],
  ];
  if (fecha === hoyMadrid())
    grupos.push([
      'cuentas',
      posiciones.reduce((s, p) => s + (p.saldo ?? 0n), 0n),
      -mayor('572'),
    ]);
  return grupos.map(([grupo, enPool, enMayor]) => ({
    grupo,
    poolCentimos: enPool,
    mayorCentimos: enMayor,
    diferenciaCentimos: enMayor - enPool,
  }));
}

/** Colocaciones vivas a una fecha (también las liquidadas después). */
export async function leerColocaciones(
  tx: Tx,
  companyId: string,
  fecha: string,
) {
  return tx
    .select()
    .from(cashInvestments)
    .where(
      and(
        eq(cashInvestments.companyId, companyId),
        sql`${cashInvestments.startDate} <= ${fecha}`,
        sql`(${cashInvestments.status} = 'vigente' or (${cashInvestments.status} = 'liquidada'
          and ${cashInvestments.settledOn} > ${fecha}))`,
      ),
    )
    .orderBy(cashInvestments.maturityDate, cashInvestments.reference);
}

/** Pool en los términos de la CIRBE: riesgo por entidad, sin las cuentas. */
export const riesgosDelPool = (
  posiciones: readonly Posicion[],
): RiesgoEntidad[] =>
  posiciones
    .filter((p) => p.tipo !== 'cuenta')
    .map((p) => ({
      entidad: p.entidad,
      codigoEntidad: p.codigoEntidad,
      clase:
        p.tipo === 'avales' ? ('avales' as const) : ('financiero' as const),
      dispuesto: p.dispuesto,
      disponible: p.disponible,
    }));
