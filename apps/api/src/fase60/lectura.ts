import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  contacts,
  ledgerAccounts,
  relatedParties as partes,
  relatedPartyAccounts as cuentas,
  relatedPartyLimits as limites,
  relatedPartyOperations as operaciones,
  soleShareholderContracts as contratos,
  transferPricingFiles as expedientes,
  type DbOrTx,
} from '@erp/db';
import {
  CUENTA_CORRIENTE_VINCULADA_RE,
  agregarOperacionesVinculadas,
  avisosVinculadas,
  operacionesAsientoVinculado,
  sentidoApunteVinculado,
  superaUmbralInformacion,
  type AmbitoLimite,
  type ClasificacionVinculada,
  type FinalidadLimite,
  type OperacionVinculada,
  type ResumenParteVinculada,
  type SentidoVinculada,
  type SuperacionVinculada,
  type TipoOperacionVinculada,
  type TipoParteVinculada,
} from '@erp/shared';

export interface OperacionLeida extends OperacionVinculada {
  origen: 'factura' | 'apunte' | 'manual';
  origenId: string;
  fecha: string;
  descripcion: string;
  /** Versión de la clasificación o de la operación a mano; nulo si es automática. */
  version: number | null;
}

/** Asientos vivos. El cierre y la apertura que lo continúa no mueven saldos. */
const asientoVivo = sql`e.status = 'contabilizado' and e.reverses_id is null
  and e.source <> 'cierre_ejercicio' and not (e.source = 'apertura_ejercicio' and exists (
    select 1 from journal_entries ci where ci.company_id = e.company_id
      and ci.source = 'cierre_ejercicio' and ci.fiscal_year = e.fiscal_year - 1
      and ci.status = 'contabilizado' and ci.reverses_id is null))`;
/**
 * Asientos por su fecha: uno anulado cuenta hasta el día de su contraasiento.
 * El cierre y la apertura que lo continúa, con sus reversiones, no mueven saldos.
 */
const asientoPorFecha = sql`not exists (
    select 1 from journal_entries o where o.company_id = e.company_id
      and o.id = coalesce(e.reverses_id, e.id)
      and (o.source = 'cierre_ejercicio' or (o.source = 'apertura_ejercicio' and exists (
        select 1 from journal_entries ci where ci.company_id = o.company_id
          and ci.source = 'cierre_ejercicio' and ci.fiscal_year = o.fiscal_year - 1))))`;
const enVigor = (f: ReturnType<typeof sql>) =>
  sql`${f} >= p.valid_from and (p.valid_to is null or ${f} <= p.valid_to)`;

/**
 * Operaciones con partes vinculadas entre dos fechas, leídas de su documento:
 * facturas con efecto (las mismas que elimina la consolidación), asientos de
 * las cuentas marcadas y las registradas a mano.
 */
export async function leerOperaciones(
  ex: DbOrTx,
  companyId: string,
  desde: string,
  hasta: string,
): Promise<OperacionLeida[]> {
  const facturas = await ex.execute(sql`
    select i.id, i.issue_date::text as fecha, p.id as parte, i.kind::text as clase,
      (i.base_amount * 100)::bigint::text as base, i.invoice_number as numero,
      o.kind as tipo, o.version
    from invoices i
    join related_parties p on p.company_id = i.company_id and p.contact_id = i.contact_id
      and ${enVigor(sql`i.issue_date`)}
    left join related_party_operations o on o.company_id = i.company_id
      and o.source = 'factura' and o.source_id = i.id
    where i.company_id = ${companyId} and i.deleted_at is null
      and i.status in ('aprobada', 'pagada', 'rectificada')
      and i.issue_date between ${desde} and ${hasta}`);
  const apuntes = await ex.execute(sql`
    with m as (
      select e.id, e.entry_date, e.description, r.party_id, l.account_id,
        bool_or(${enVigor(sql`e.entry_date`)}) as vigente, sum(l.debit - l.credit) as neto
      from related_party_accounts r
      join related_parties p on p.company_id = r.company_id and p.id = r.party_id
      join journal_entry_lines l on l.company_id = r.company_id and l.account_id = r.account_id
      join journal_entries e on e.company_id = l.company_id and e.id = l.entry_id
      where r.company_id = ${companyId} and r.removed_at is null
        and e.entry_date between ${desde} and ${hasta}
        and e.source not in ('apertura_ejercicio', 'interes_vinculado') and ${asientoVivo}
      group by e.id, r.party_id, l.account_id
      having sum(l.debit - l.credit) <> 0)
    select m.id, m.entry_date::text as fecha, m.description as descripcion, m.party_id as parte,
      (m.neto * 100)::bigint::text as neto, m.vigente, x.codigos, x.gasto, x.ingreso, o.kind as tipo, o.version
    from m
    cross join lateral (
      select coalesce(array_agg(distinct a.code), '{}') as codigos,
        (coalesce(sum(l.debit - l.credit) filter (where a.code ~ '^66[0-5]'), 0) * 100)::bigint::text as gasto,
        (coalesce(sum(l.credit - l.debit) filter (where a.code ~ '^76[1-3]'), 0) * 100)::bigint::text as ingreso
      from journal_entry_lines l
      join ledger_accounts a on a.company_id = l.company_id and a.id = l.account_id
      where l.company_id = ${companyId} and l.entry_id = m.id and l.account_id <> m.account_id) x
    left join related_party_operations o on o.company_id = ${companyId}
      and o.source = 'apunte' and o.source_id = m.id
    order by m.id, m.account_id`);
  // Los intereses propuestos guardan sus dos brutos; el asiento, solo el neto.
  const intereses = await ex.execute(sql`
    select e.id, e.entry_date::text as fecha, e.description as descripcion, r.party_id as parte,
      i.receivable_cents::text as cobro, i.payable_cents::text as pago, o.kind as tipo, o.version
    from related_party_interests i
    join related_party_accounts r on r.company_id = i.company_id and r.id = i.party_account_id
      and r.removed_at is null
    join related_parties p on p.company_id = r.company_id and p.id = r.party_id
    join journal_entries e on e.company_id = i.company_id and e.id = i.journal_entry_id
    left join related_party_operations o on o.company_id = i.company_id
      and o.source = 'apunte' and o.source_id = e.id
    where i.company_id = ${companyId} and e.entry_date between ${desde} and ${hasta}
      and ${enVigor(sql`e.entry_date`)} and ${asientoVivo}`);
  const manuales = await ex
    .select()
    .from(operaciones)
    .where(
      and(
        eq(operaciones.companyId, companyId),
        eq(operaciones.source, 'manual'),
        eq(operaciones.status, 'vigente'),
        sql`${operaciones.operationDate} between ${desde} and ${hasta}`,
      ),
    );
  const salida: OperacionLeida[] = [];
  for (const f of facturas.rows as {
    id: string;
    fecha: string;
    parte: string;
    clase: string;
    base: string;
    numero: string;
    tipo: ClasificacionVinculada | null;
    version: number | null;
  }[])
    salida.push({
      origen: 'factura',
      origenId: f.id,
      fecha: f.fecha,
      parteId: f.parte,
      tipo: f.tipo ?? 'servicios',
      sentido: f.clase === 'venta' ? 'ingreso' : 'pago',
      importeCentimos: BigInt(f.base),
      descripcion: `Factura ${f.numero}`,
      version: f.version,
    });
  const apunte = (
    a: Apunte,
    automatico: ClasificacionVinculada,
    neto: bigint,
  ) => {
    const tipo = a.tipo ?? automatico;
    salida.push({
      origen: 'apunte',
      origenId: a.id,
      fecha: a.fecha,
      parteId: a.parte,
      tipo,
      sentido: sentidoApunteVinculado(tipo, neto),
      importeCentimos: neto < 0n ? -neto : neto,
      descripcion: a.descripcion,
      version: a.version,
    });
  };
  const asientos = new Map<string, ApunteCuenta[]>();
  for (const a of apuntes.rows as unknown as ApunteCuenta[])
    asientos.set(a.id, [...(asientos.get(a.id) ?? []), a]);
  for (const filas of asientos.values())
    operacionesAsientoVinculado({
      cuentas: filas.map((a) => ({
        contrapartidas: a.codigos,
        netoCentimos: BigInt(a.neto),
      })),
      gastoCentimos: BigInt(filas[0].gasto),
      ingresoCentimos: BigInt(filas[0].ingreso),
    }).forEach((ops, i) => {
      if (filas[i].vigente)
        for (const o of ops) apunte(filas[i], o.tipo, o.netoCentimos);
    });
  for (const i of intereses.rows as unknown as (Apunte & {
    cobro: string;
    pago: string;
  })[])
    for (const neto of [BigInt(i.cobro), -BigInt(i.pago)])
      if (neto !== 0n) apunte(i, 'intereses', neto);
  for (const m of manuales)
    salida.push({
      origen: 'manual',
      origenId: m.id,
      fecha: m.operationDate!,
      parteId: m.partyId!,
      tipo: m.kind as TipoOperacionVinculada,
      sentido: m.direction as SentidoVinculada,
      importeCentimos: m.amountCents!,
      descripcion: m.description,
      version: m.version,
    });
  return salida.sort(
    (a, b) =>
      a.fecha.localeCompare(b.fecha) || a.origenId.localeCompare(b.origenId),
  );
}

interface Apunte {
  id: string;
  fecha: string;
  descripcion: string;
  parte: string;
  tipo: ClasificacionVinculada | null;
  version: number | null;
}
interface ApunteCuenta extends Apunte {
  neto: string;
  vigente: boolean;
  codigos: string[];
  gasto: string;
  ingreso: string;
}

/**
 * Los límites son de la persona: se suman todas sus vinculaciones, que pueden
 * ser varias en el año (administrador hasta junio y socio único después).
 */
const agregarPorPersona = (
  ops: readonly OperacionVinculada[],
  partesLeidas: readonly { id: string; contactoId: string }[],
) => {
  const persona = new Map(partesLeidas.map((p) => [p.id, p.contactoId]));
  return agregarOperacionesVinculadas(
    ops.map((o) => ({ ...o, parteId: persona.get(o.parteId)! })),
  );
};

/** Mayor total por persona de cada ejercicio; nulo si no hay partes marcadas. */
export async function leerMayorPorPersona(
  ex: DbOrTx,
  companyId: string,
  ejercicios: readonly number[],
  hoy: string,
): Promise<Map<number, bigint>> {
  const marcadas = await ex
    .select({ id: partes.id, contactoId: partes.contactId })
    .from(partes)
    .where(eq(partes.companyId, companyId));
  if (!marcadas.length || !ejercicios.length) return new Map();
  const fin = `${Math.max(...ejercicios)}-12-31`;
  const ops = await leerOperaciones(
    ex,
    companyId,
    `${Math.min(...ejercicios)}-01-01`,
    fin < hoy ? fin : hoy,
  );
  const salida = new Map<number, bigint>();
  for (const e of ejercicios) {
    if (`${e}-01-01` > hoy) continue;
    const resumen = agregarPorPersona(
      ops.filter((o) => o.fecha.startsWith(`${e}-`)),
      marcadas,
    );
    salida.set(
      e,
      resumen.reduce((t, p) => (p.totalCentimos > t ? p.totalCentimos : t), 0n),
    );
  }
  return salida;
}

export const leerPartes = async (ex: DbOrTx, companyId: string) =>
  (
    await ex
      .select({
        p: partes,
        nombre: contacts.legalName,
        nif: contacts.taxId,
      })
      .from(partes)
      .innerJoin(
        contacts,
        and(
          eq(contacts.companyId, partes.companyId),
          eq(contacts.id, partes.contactId),
        ),
      )
      .where(eq(partes.companyId, companyId))
      .orderBy(asc(contacts.legalName), asc(partes.validFrom), asc(partes.id))
  ).map(({ p, nombre, nif }) => ({
    id: p.id,
    contactoId: p.contactId,
    nombre,
    nif,
    tipo: p.kind as TipoParteVinculada,
    motivo: p.reason,
    desde: p.validFrom,
    hasta: p.validTo,
    motivoFin: p.endReason,
    version: p.version,
  }));

export const leerCuentas = (ex: DbOrTx, companyId: string) =>
  ex
    .select({
      id: cuentas.id,
      parteId: cuentas.partyId,
      cuentaId: cuentas.accountId,
      cuenta: ledgerAccounts.code,
      nombre: ledgerAccounts.name,
      version: cuentas.version,
    })
    .from(cuentas)
    .innerJoin(
      ledgerAccounts,
      and(
        eq(ledgerAccounts.companyId, cuentas.companyId),
        eq(ledgerAccounts.id, cuentas.accountId),
      ),
    )
    .where(and(eq(cuentas.companyId, companyId), isNull(cuentas.removedAt)))
    .orderBy(asc(ledgerAccounts.code));

/** Movimiento diario de una cuenta (debe menos haber) hasta una fecha. */
export async function movimientosCuenta(
  ex: DbOrTx,
  companyId: string,
  accountId: string,
  hasta: string,
  sinAsiento?: string,
) {
  const r = await ex.execute(sql`
    select e.entry_date::text as fecha, (sum(l.debit - l.credit) * 100)::bigint::text as importe
    from journal_entry_lines l
    join journal_entries e on e.company_id = l.company_id and e.id = l.entry_id
    where l.company_id = ${companyId} and l.account_id = ${accountId}
      and e.entry_date <= ${hasta} and ${asientoPorFecha}
      and e.id is distinct from ${sinAsiento ?? null}::uuid
    group by 1 order by 1`);
  return (r.rows as { fecha: string; importe: string }[]).map((m) => ({
    fecha: m.fecha,
    importeCentimos: BigInt(m.importe),
  }));
}

/** Saldo de las cuentas marcadas y de toda 551 o 552, aunque no tenga parte. */
async function leerSaldos(ex: DbOrTx, companyId: string, hasta: string) {
  const r = await ex.execute(sql`
    select a.code as cuenta, a.name as nombre, r.party_id as parte,
      (coalesce(sum(l.debit - l.credit), 0) * 100)::bigint::text as saldo
    from ledger_accounts a
    left join related_party_accounts r on r.company_id = a.company_id
      and r.account_id = a.id and r.removed_at is null
    join journal_entry_lines l on l.company_id = a.company_id and l.account_id = a.id
    join journal_entries e on e.company_id = l.company_id and e.id = l.entry_id
    where a.company_id = ${companyId} and e.entry_date <= ${hasta} and ${asientoPorFecha}
      and (r.id is not null or a.code ~ ${CUENTA_CORRIENTE_VINCULADA_RE.source})
    group by a.code, a.name, r.party_id order by a.code`);
  return (
    r.rows as {
      cuenta: string;
      nombre: string;
      parte: string | null;
      saldo: string;
    }[]
  ).map((s) => ({
    cuenta: s.cuenta,
    nombre: s.nombre,
    parteId: s.parte,
    saldoCentimos: BigInt(s.saldo),
  }));
}

export const leerLimites = async (
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
) =>
  (
    await ex
      .select()
      .from(limites)
      .where(and(eq(limites.companyId, companyId), eq(limites.year, ejercicio)))
      .orderBy(asc(limites.purpose), asc(limites.scope))
  ).map(dtoLimite);
export const dtoLimite = (l: typeof limites.$inferSelect) => ({
  id: l.id,
  ejercicio: l.year,
  finalidad: l.purpose as FinalidadLimite,
  ambito: l.scope as AmbitoLimite,
  limiteCentimos: l.limitCents,
  baseLegal: l.legalBasis,
  version: l.version,
});

/**
 * Vinculación con la que se avisa de lo que supera una persona: la que aún no
 * tiene expediente del tipo, y si no, la última con operaciones.
 */
function parteDe(
  s: SuperacionVinculada,
  todas: readonly { id: string; contactoId: string }[],
  resumen: readonly ResumenParteVinculada[],
  aprobados: readonly { parteId: string; tipo: string }[],
) {
  const suyas = todas.filter(
    (p) =>
      p.contactoId === s.parteId &&
      resumen.some(
        (r) =>
          r.parteId === p.id &&
          (s.tipo === null || r.tipos.some((t) => t.tipo === s.tipo)),
      ),
  );
  const sinExpediente = suyas.filter(
    (p) => !aprobados.some((e) => e.parteId === p.id && e.tipo === s.tipo),
  );
  return (sinExpediente.at(-1) ?? suyas.at(-1))!.id;
}

/** Todo lo del ejercicio hasta `corte`: operaciones, saldos, límites y avisos. */
export async function leerResumen(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  corte: string,
) {
  const todas = await leerPartes(ex, companyId);
  const ops = await leerOperaciones(ex, companyId, `${ejercicio}-01-01`, corte);
  const saldos = await leerSaldos(ex, companyId, corte);
  const lim = await leerLimites(ex, companyId, ejercicio);
  const resumen = agregarOperacionesVinculadas(ops);
  const porPersona = superaUmbralInformacion(
    agregarPorPersona(ops, todas),
    lim.map(({ finalidad, ambito, limiteCentimos }) => ({
      finalidad,
      ambito,
      limiteCentimos,
    })),
  );
  const aprobados = await ex
    .select({ parteId: expedientes.partyId, tipo: expedientes.kind })
    .from(expedientes)
    .where(
      and(
        eq(expedientes.companyId, companyId),
        eq(expedientes.year, ejercicio),
        eq(expedientes.status, 'aprobado'),
      ),
    );
  const superaciones = porPersona.map((s) => ({
    ...s,
    parteId: parteDe(s, todas, resumen, aprobados),
  }));
  const contratosVivos = await ex
    .select({
      id: contratos.id,
      parteId: contratos.partyId,
      // Inscrito después del corte: a esa fecha seguía pendiente.
      inscrito: sql<boolean>`coalesce(${contratos.registeredDate} <= ${corte}, false)`,
    })
    .from(contratos)
    .where(
      and(
        eq(contratos.companyId, companyId),
        lte(contratos.contractDate, corte),
        inArray(contratos.status, ['pendiente', 'inscrito']),
      ),
    )
    .orderBy(asc(contratos.contractDate), asc(contratos.id));
  const conMovimiento = new Set([
    ...resumen.map((r) => r.parteId),
    ...saldos.map((s) => s.parteId),
  ]);
  const visibles = todas.filter(
    (p) =>
      conMovimiento.has(p.id) ||
      (p.desde <= corte &&
        (p.hasta === null || p.hasta >= `${ejercicio}-01-01`)),
  );
  return {
    ejercicio,
    corte,
    partes: visibles.map((p) => {
      const r = resumen.find((x) => x.parteId === p.id);
      return {
        id: p.id,
        nombre: p.nombre,
        nif: p.nif,
        tipo: p.tipo,
        operaciones: r?.tipos ?? [],
        totalCentimos: r?.totalCentimos ?? 0n,
      };
    }),
    saldos,
    limites: lim,
    superaciones,
    contratosInscritos: contratosVivos.filter((c) => c.inscrito).length,
    avisos: avisosVinculadas({
      // Sin partes ni saldos no hay nada que medir.
      hayLimites: lim.length > 0 || conMovimiento.size === 0,
      superaciones,
      saldos,
      expedientes: aprobados as {
        parteId: string;
        tipo: TipoOperacionVinculada;
      }[],
      contratosPendientes: contratosVivos.filter((c) => !c.inscrito),
    }),
  };
}

/** Cifras de la nota de la memoria; nulo si la empresa no ha marcado partes. */
export async function notaVinculadas(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  corte: string,
) {
  const r = await leerResumen(ex, companyId, ejercicio, corte);
  if (!r.partes.length) return null;
  const nombres = new Map(r.partes.map((p) => [p.id, p.nombre]));
  return {
    operaciones: r.partes.flatMap((p) =>
      p.operaciones.map((o) => ({
        nombre: p.nombre,
        tipo: o.tipo,
        ingresosCentimos: o.ingresosCentimos,
        pagosCentimos: o.pagosCentimos,
      })),
    ),
    saldos: r.saldos.map((s) => ({
      cuenta: s.cuenta,
      nombre: (s.parteId && nombres.get(s.parteId)) ?? s.nombre,
      saldoCentimos: s.saldoCentimos,
    })),
    contratosSocioUnico: r.contratosInscritos,
  };
}
