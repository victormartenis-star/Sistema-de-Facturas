import { createHash } from 'node:crypto';
import { UnprocessableEntityException } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { taxRegimes, taxReturns, type Tx } from '@erp/db';
import {
  AVISOS_LIBRO_BLOQUEANTES,
  MODELOS_RETENCION,
  PERIODICO_DE_ANUAL,
  addDays,
  asientoLiquidacionIva,
  asientoPagoIva,
  borrador303,
  borradorRetenciones,
  casillas303,
  conciliarIvaContable,
  libroRegistroIva,
  operaciones347,
  operaciones349,
  periodicidadModelo,
  periodosDelEjercicio,
  resumen390,
  resumenAnualRetenciones,
  type ApunteFiscal,
  type AsientoLibroIva,
  type AvisoLibroIva,
  type Borrador303,
  type BorradorRetenciones,
  type FacturaIva,
  type ModeloFiscal,
  type ModeloRetencion,
  type PeriodoFiscal,
  type RegimenIva,
  type RetencionIrpf,
} from '@erp/shared';
import { dto55 } from '../fase55/ambito';

export type Regimen = typeof taxRegimes.$inferSelect;
export type Declaracion = typeof taxReturns.$inferSelect;

/** Avisos del borrador. Los bloqueantes impiden cerrar el modelo. */
export type AvisoModelo =
  | AvisoLibroIva
  | 'periodo_anterior_sin_cerrar'
  | 'periodos_sin_cerrar'
  | 'facturas_sin_declarar'
  | 'falta_prorrata_definitiva'
  | 'ejercicio_incompleto'
  | 'no_cuadra_con_periodicos'
  | 'nominas_sin_perceptor';
export const AVISOS_DE_ORDEN: readonly AvisoModelo[] = [
  'periodo_anterior_sin_cerrar',
  'periodos_sin_cerrar',
];
export const AVISOS_BLOQUEANTES: readonly AvisoModelo[] = [
  ...AVISOS_LIBRO_BLOQUEANTES,
  ...AVISOS_DE_ORDEN,
  'falta_prorrata_definitiva',
  'no_cuadra_con_periodicos',
];

export async function buscarRegimen(
  tx: Tx,
  companyId: string,
  ejercicio: number,
): Promise<Regimen | undefined> {
  const [r] = await tx
    .select()
    .from(taxRegimes)
    .where(
      and(eq(taxRegimes.companyId, companyId), eq(taxRegimes.year, ejercicio)),
    );
  return r;
}

export async function exigirRegimen(
  tx: Tx,
  companyId: string,
  ejercicio: number,
): Promise<Regimen> {
  const r = await buscarRegimen(tx, companyId, ejercicio);
  if (!r)
    throw new UnprocessableEntityException({
      code: 'TAX_REGIME_REQUIRED',
      message: `Confirma antes el régimen fiscal del ejercicio ${ejercicio}`,
    });
  return r;
}

export const periodicidades = (r: Regimen) => ({
  regimen: r.regime as RegimenIva,
  sii: r.sii,
  devolucionMensual: r.monthlyRefund,
});

/** Facturas con efecto (aprobadas, pagadas o rectificadas) de un rango. */
export async function facturasIva(
  tx: Tx,
  companyId: string,
  rango: { desde: string; hasta: string },
): Promise<FacturaIva[]> {
  const r = await tx.execute(sql`select i.id, i.invoice_number as numero,
      i.kind::text as clase, i.contact_id as tercero, c.tax_id as nif, c.legal_name as nombre,
      i.issue_date::text as expedicion, t.operation_date::text as operacion,
      t.registration_date::text as registro, t.treatment as tratamiento,
      coalesce(t.investment_good, false) as inversion, i.isp,
      i.rectifies_invoice_id is not null as rectificativa,
      (i.base_amount*100)::bigint::text as base, (i.vat_amount*100)::bigint::text as cuota,
      (i.retention_amount*100)::bigint::text as garantia,
      coalesce((select w.withheld_cents from tax_withholdings w
        where w.company_id=i.company_id and w.invoice_id=i.id and w.status='activa'),0)::text as irpf,
      coalesce((select json_agg(json_build_object('base',(l.base_amount*100)::bigint::text,
        'tipo',(l.vat_pct*100)::bigint::text) order by l.sort_order, l.id)
        from invoice_lines l where l.invoice_id=i.id),'[]') as lineas
    from invoices i
    join contacts c on c.company_id=i.company_id and c.id=i.contact_id
    left join invoice_tax_data t on t.company_id=i.company_id and t.invoice_id=i.id
    where i.company_id=${companyId} and i.deleted_at is null
      and i.status in ('aprobada','pagada','rectificada')
      and erp_fecha_iva(i.kind='venta', i.isp, i.issue_date, t.operation_date, t.registration_date)
        between ${rango.desde} and ${rango.hasta}`);
  return (
    r.rows as {
      id: string;
      numero: string;
      clase: FacturaIva['clase'];
      tercero: string;
      nif: string | null;
      nombre: string;
      expedicion: string;
      operacion: string | null;
      registro: string | null;
      tratamiento: FacturaIva['tratamiento'];
      inversion: boolean;
      isp: boolean;
      rectificativa: boolean;
      base: string;
      cuota: string;
      garantia: string;
      irpf: string;
      lineas: { base: string; tipo: string }[];
    }[]
  ).map((f) => ({
    facturaId: f.id,
    numero: f.numero,
    clase: f.clase,
    terceroId: f.tercero,
    nif: f.nif?.trim() || null,
    nombre: f.nombre,
    fechaExpedicion: f.expedicion,
    fechaOperacion: f.operacion,
    fechaRegistro: f.registro,
    tratamiento: f.tratamiento,
    isp: f.isp,
    rectificativa: f.rectificativa,
    bienInversion: f.inversion,
    baseCentimos: BigInt(f.base),
    cuotaCentimos: BigInt(f.cuota),
    garantiaCentimos: BigInt(f.garantia),
    irpfCentimos: BigInt(f.irpf),
    lineas: f.lineas.map((l) => ({
      baseCentimos: BigInt(l.base),
      tipoBps: BigInt(l.tipo),
    })),
  }));
}

export const leerLibro = async (
  tx: Tx,
  companyId: string,
  rango: { desde: string; hasta: string },
): Promise<AsientoLibroIva[]> =>
  libroRegistroIva(await facturasIva(tx, companyId, rango), rango);

async function leerRetenciones(
  tx: Tx,
  companyId: string,
  modelo: string,
  rango: { desde: string; hasta: string },
): Promise<RetencionIrpf[]> {
  const r =
    await tx.execute(sql`select w.perception_key as clave, w.contact_id as tercero,
      c.tax_id as nif, c.legal_name as nombre, w.recipients as perceptores,
      w.base_cents::text as base, w.withheld_cents::text as retencion
    from tax_withholdings w
    left join contacts c on c.company_id=w.company_id and c.id=w.contact_id
    where w.company_id=${companyId} and w.model=${modelo} and w.status='activa'
      and w.accrual_date between ${rango.desde} and ${rango.hasta}
    order by w.accrual_date, w.id`);
  return (
    r.rows as {
      clave: RetencionIrpf['clave'];
      tercero: string | null;
      nif: string | null;
      nombre: string | null;
      perceptores: number;
      base: string;
      retencion: string;
    }[]
  ).map((f) => ({
    clave: f.clave,
    terceroId: f.tercero,
    nif: f.nif?.trim() || null,
    nombre: f.nombre,
    perceptores: f.perceptores,
    baseCentimos: BigInt(f.base),
    retencionCentimos: BigInt(f.retencion),
  }));
}

/** Declaraciones de un modelo, por fin de periodo y secuencia. */
export const declaraciones = (tx: Tx, companyId: string, modelo: string) =>
  tx
    .select()
    .from(taxReturns)
    .where(
      and(eq(taxReturns.companyId, companyId), eq(taxReturns.model, modelo)),
    )
    .orderBy(asc(taxReturns.endDate), asc(taxReturns.sequence));

/** Última secuencia de cada periodo, en orden cronológico. */
export function vigentes(filas: readonly Declaracion[]): Declaracion[] {
  return [...new Map(filas.map((d) => [d.period, d])).values()];
}

/** Datos congelados de una declaración, de vuelta a BigInt. */
export function datosDe<T>(d: Pick<Declaracion, 'content'>): T {
  return (
    JSON.parse(d.content!, (k, v: unknown) =>
      typeof v === 'string' && /(Centimos|Bps)$/.test(k) ? BigInt(v) : v,
    ) as { datos: T }
  ).datos;
}

/** Declaración cerrada que una rectificativa corrige. */
export const rectificada = (
  filas: readonly Declaracion[],
  d: Pick<Declaracion, 'rectifiesId'> | undefined,
) => filas.find((x) => x.id === d?.rectifiesId);

/**
 * Borrador de un modelo. Determinista: el mismo estado de los datos da el
 * mismo contenido y, por tanto, la misma huella.
 */
export async function calcularModelo(
  tx: Tx,
  companyId: string,
  modelo: ModeloFiscal,
  p: PeriodoFiscal,
  solicitaDevolucion: boolean,
) {
  const regimen = await exigirRegimen(tx, companyId, p.ejercicio);
  const periodicidad = periodicidadModelo(modelo, periodicidades(regimen));
  if (regimen.sii && (modelo === '390' || modelo === '347'))
    throw new UnprocessableEntityException({
      code: 'TAX_MODEL_NOT_APPLICABLE',
      message: `Con SII no se presenta el modelo ${modelo}`,
    });
  if (p.tipo !== periodicidad)
    throw new UnprocessableEntityException({
      code: 'TAX_PERIOD_INVALID',
      message: `El modelo ${modelo} es ${periodicidad} en ${p.ejercicio}`,
    });
  const puedeDevolver = p.ultimo || regimen.monthlyRefund;
  if (solicitaDevolucion && (modelo !== '303' || !puedeDevolver))
    throw new UnprocessableEntityException({
      code: 'TAX_REFUND_NOT_ALLOWED',
      message:
        'La devolución se pide en el último 303 del año, salvo devolución mensual',
    });

  const avisos = new Set<AvisoModelo>();
  const conLibro = async () => {
    const libro = await leerLibro(tx, companyId, p);
    for (const f of libro) for (const a of f.avisos) avisos.add(a);
    return libro;
  };
  let datos: unknown;
  let importe = 0n;

  if (modelo === '303') {
    const libro = await conLibro();
    const previas = vigentes(await declaraciones(tx, companyId, '303')).filter(
      (d) => d.endDate < p.desde,
    );
    const ultima = previas.at(-1);
    let pendienteCentimos = 0n;
    if (!ultima) {
      pendienteCentimos = regimen.openingCreditCents;
      // El primer 303 del ERP puede no ser el primero del año, pero solo si
      // no hay facturas anteriores que nadie haya declarado.
      const inicio = `${p.ejercicio}-01-01`;
      if (
        p.desde > inicio &&
        (
          await facturasIva(tx, companyId, {
            desde: inicio,
            hasta: addDays(p.desde, -1),
          })
        ).length
      )
        avisos.add('periodo_anterior_sin_cerrar');
    } else if (
      ultima.status === 'borrador' ||
      ultima.endDate !== addDays(p.desde, -1)
    )
      avisos.add('periodo_anterior_sin_cerrar');
    else
      pendienteCentimos =
        datosDe<Borrador303>(ultima).compensacion.siguienteCentimos;
    // Entró una factura fechada antes del primer 303 del ERP: ya no cabe en él.
    const primera = previas[0]?.startDate;
    const enero = `${p.ejercicio}-01-01`;
    if (
      primera > enero &&
      (
        await facturasIva(tx, companyId, {
          desde: enero,
          hasta: addDays(primera, -1),
        })
      ).length
    )
      avisos.add('facturas_sin_declarar');
    const delAnio = previas.filter(
      (d) => d.startDate >= `${p.ejercicio}-01-01` && d.status !== 'borrador',
    );
    const definitiva = p.ultimo ? regimen.finalProrataBps : null;
    if (p.ultimo && regimen.prorataBps < 10_000 && definitiva === null)
      avisos.add('falta_prorrata_definitiva');
    if (
      definitiva !== null &&
      delAnio.length + 1 <
        periodosDelEjercicio(p.ejercicio, periodicidad).length
    )
      avisos.add('ejercicio_incompleto');
    const acumulado = { soportadoCentimos: 0n, deducidoCentimos: 0n };
    for (const d of delAnio) {
      const b = datosDe<Borrador303>(d);
      acumulado.soportadoCentimos += b.deducible.soportadoCentimos;
      acumulado.deducidoCentimos += b.deducible.totalCentimos;
    }
    const b = borrador303({
      libro,
      prorrataBps: BigInt(regimen.prorataBps),
      prorrataDefinitivaBps: definitiva === null ? null : BigInt(definitiva),
      acumulado,
      pendienteCentimos,
      solicitaDevolucion,
    });
    datos = { ...b, casillas: casillas303(b), libro };
    importe = b.resultado.ingresarCentimos - b.resultado.devolverCentimos;
  } else if (modelo === '349') {
    datos = { operaciones: operaciones349(await conLibro()) };
  } else if (modelo === '347') {
    datos = {
      operaciones: operaciones347(await conLibro(), regimen.m347ThresholdCents),
    };
  } else {
    const periodico = PERIODICO_DE_ANUAL[modelo];
    const cerradas = new Map<string, Declaracion>();
    if (periodico) {
      for (const d of vigentes(await declaraciones(tx, companyId, periodico)))
        if (d.status !== 'borrador') cerradas.set(d.period, d);
    }
    const codigos = periodico
      ? periodosDelEjercicio(
          p.ejercicio,
          periodicidadModelo(periodico, periodicidades(regimen)),
        )
      : [];
    const delAnio = codigos.flatMap((c) => cerradas.get(c) ?? []);
    if (delAnio.length < codigos.length) avisos.add('periodos_sin_cerrar');
    if (modelo === '390')
      datos = resumen390(
        delAnio.map((d) => ({
          periodo: d.period,
          borrador: datosDe<Borrador303>(d),
        })),
      );
    else {
      const filas = await leerRetenciones(
        tx,
        companyId,
        periodico ?? modelo,
        p,
      );
      if (filas.some((f) => f.terceroId && !f.nif)) avisos.add('sin_nif');
      if (periodico) {
        const anual = resumenAnualRetenciones(filas);
        const declaradoCentimos = delAnio.reduce(
          (s, d) => s + datosDe<BorradorRetenciones>(d).ingresarCentimos,
          0n,
        );
        if (
          delAnio.length === codigos.length &&
          declaradoCentimos !== anual.retencionCentimos
        )
          avisos.add('no_cuadra_con_periodicos');
        if (anual.sinPerceptor.length) avisos.add('nominas_sin_perceptor');
        datos = { ...anual, declaradoCentimos };
      } else {
        const b = borradorRetenciones(filas);
        datos = b;
        importe = b.ingresarCentimos;
      }
    }
  }

  const borrador = dto55({
    modelo,
    periodo: p.codigo,
    desde: p.desde,
    hasta: p.hasta,
    regimen: {
      version: regimen.version,
      regimen: regimen.regime,
      sii: regimen.sii,
      prorrataBps: String(regimen.prorataBps),
      norma: regimen.legalBasis,
    },
    avisos: [...avisos].sort(),
    datos,
  });
  const contenido = JSON.stringify(borrador);
  return {
    borrador,
    contenido,
    huella: createHash('sha256').update(contenido, 'utf8').digest('hex'),
    avisos: [...avisos],
    datos,
    importe,
  };
}

/* ─────────────────────────── conciliación ─────────────────────────── */

const ORIGENES_FUERA = sql`('liquidacion_iva','pago_impuesto','regularizacion_ejercicio','cierre_ejercicio','apertura_ejercicio')`;

/**
 * Movimiento del mayor por prefijo de cuenta, deudor positivo. Sin `desde`
 * es el saldo a la fecha; con él, el movimiento del periodo sin las propias
 * liquidaciones, los pagos ni los asientos de cierre (o sus anulaciones).
 */
async function mayor(
  tx: Tx,
  companyId: string,
  prefijos: string[],
  hasta: string,
  desde?: string,
): Promise<Record<string, bigint>> {
  const r = await tx.execute(sql`select p.prefijo,
      coalesce(sum((l.debit-l.credit)*100),0)::bigint::text as neto
    from unnest(array[${sql.join(
      prefijos.map((x) => sql`${x}`),
      sql`,`,
    )}]::text[]) p(prefijo)
    join ledger_accounts a on a.company_id=${companyId} and a.code like p.prefijo||'%'
    join journal_entry_lines l on l.company_id=a.company_id and l.account_id=a.id
    join journal_entries e on e.company_id=l.company_id and e.id=l.entry_id
    left join journal_entries o on o.company_id=e.company_id and o.id=e.reverses_id
    where e.entry_date<=${hasta}
      ${desde ? sql`and e.entry_date>=${desde} and coalesce(o.source,e.source)::text not in ${ORIGENES_FUERA}` : sql``}
    group by p.prefijo`);
  return Object.fromEntries(
    (r.rows as { prefijo: string; neto: string }[]).map((f) => [
      f.prefijo,
      BigInt(f.neto),
    ]),
  );
}

/** 472 y 477 del periodo: libros frente al mayor. */
export const conciliarCuotas = async (
  tx: Tx,
  companyId: string,
  p: PeriodoFiscal,
  contable: Borrador303['contable'],
) =>
  conciliarIvaContable(
    { '472': contable.cuota472Centimos, '477': -contable.cuota477Centimos },
    await mayor(tx, companyId, ['472', '477'], p.hasta, p.desde),
  );

/** 472, 477 y 4751 del periodo y saldos de 4700 y 4750 a su fin. */
export async function conciliarPeriodo(
  tx: Tx,
  companyId: string,
  p: PeriodoFiscal,
) {
  const libro = await leerLibro(tx, companyId, p);
  const { contable } = borrador303({
    libro,
    prorrataBps: 10_000n,
    pendienteCentimos: 0n,
    solicitaDevolucion: false,
  });
  let retenido = 0n;
  for (const m of MODELOS_RETENCION satisfies readonly ModeloRetencion[])
    retenido += borradorRetenciones(
      await leerRetenciones(tx, companyId, m, p),
    ).ingresarCentimos;

  // Saldo esperado en 4700 y 4750: lo que debieron mover las declaraciones.
  const filas = await declaraciones(tx, companyId, '303');
  const fechas = new Map(
    (
      (
        await tx.execute(sql`select e.id, e.entry_date::text as fecha
        from journal_entries e where e.company_id=${companyId}
          and e.source in ('liquidacion_iva','pago_impuesto')`)
      ).rows as { id: string; fecha: string }[]
    ).map((e) => [e.id, e.fecha]),
  );
  const primera = filas[0];
  const inicial = await buscarRegimen(
    tx,
    companyId,
    primera ? Number(primera.startDate.slice(0, 4)) : p.ejercicio,
  );
  const saldos: Record<string, bigint> = {
    '4700': inicial?.openingCreditCents ?? 0n,
    '4750': 0n,
  };
  const sumar = (asientoId: string | null, apuntes: ApunteFiscal[]) => {
    const fecha = asientoId && fechas.get(asientoId);
    if (!fecha || fecha > p.hasta) return;
    for (const a of apuntes)
      if (a.cuenta in saldos) saldos[a.cuenta] += a.importeCentimos;
  };
  for (const d of filas) {
    if (d.status === 'borrador') continue;
    const b = datosDe<Borrador303>(d);
    const previa = rectificada(filas, d);
    const anterior = previa && datosDe<Borrador303>(previa);
    sumar(d.settlementEntryId, asientoLiquidacionIva(b, anterior));
    sumar(d.paymentEntryId, asientoPagoIva(b, 'banco', anterior));
  }
  return conciliarIvaContable(
    {
      '472': contable.cuota472Centimos,
      '477': -contable.cuota477Centimos,
      '4751': -retenido,
      ...saldos,
    },
    {
      ...(await mayor(tx, companyId, ['472', '477', '4751'], p.hasta, p.desde)),
      ...(await mayor(tx, companyId, ['4700', '4750'], p.hasta)),
    },
  );
}

/* ─────────────────────────────── SII ─────────────────────────────── */

/** Último registro SII de cada factura, con su fecha de remisión local. */
export async function registrosSii(
  tx: Tx,
  companyId: string,
  facturas: readonly string[],
) {
  if (!facturas.length) return new Map<string, RegistroSii>();
  const r =
    await tx.execute(sql`select distinct on (f.invoice_id) f.invoice_id as factura,
      f.estado, f.intentos, f.csv, f.descripcion_respuesta as respuesta,
      (f.remitido_at at time zone 'Europe/Madrid')::date::text as remitido,
      (f.base*100)::bigint::text as base, (f.cuota*100)::bigint::text as cuota
    from registros_fiscales f
    where f.company_id=${companyId} and f.sistema='sii'
      and f.invoice_id = any(array[${sql.join(
        facturas.map((x) => sql`${x}::uuid`),
        sql`,`,
      )}])
    order by f.invoice_id, f.secuencia desc`);
  return new Map(
    (r.rows as unknown as RegistroSii[]).map((x) => [x.factura, x]),
  );
}
export interface RegistroSii {
  factura: string;
  estado: string;
  intentos: number;
  csv: string | null;
  respuesta: string | null;
  remitido: string | null;
  base: string;
  cuota: string;
}

/** Modelo cerrado (última secuencia no en borrador) que cubre alguna fecha. */
export async function modeloCerradoEn(
  tx: Tx,
  companyId: string,
  modelos: readonly string[],
  fechas: readonly string[],
): Promise<Declaracion | undefined> {
  for (const m of modelos) {
    const d = vigentes(await declaraciones(tx, companyId, m)).find(
      (x) =>
        x.status !== 'borrador' &&
        fechas.some((f) => f >= x.startDate && f <= x.endDate),
    );
    if (d) return d;
  }
  return undefined;
}

export const ultimaDeclaracion = async (
  tx: Tx,
  companyId: string,
  modelo: string,
  periodo: string,
) =>
  (
    await tx
      .select()
      .from(taxReturns)
      .where(
        and(
          eq(taxReturns.companyId, companyId),
          eq(taxReturns.model, modelo),
          eq(taxReturns.period, periodo),
        ),
      )
      .orderBy(desc(taxReturns.sequence))
      .limit(1)
      .for('no key update')
  )[0] as Declaracion | undefined;
