import type { OrigenLiquidacion } from './cartera';
import { mulDivRound, repartirCents, sumCents } from './dinero';
import type { CoberturaFinanciera } from './liquidez-pgc';

function dia(fecha: string) {
  const t = Date.parse(fecha + 'T00:00:00Z');
  if (
    !Number.isSafeInteger(t) ||
    new Date(t).toISOString().slice(0, 10) !== fecha
  )
    throw new RangeError('Fecha civil no válida');
  return BigInt(t) / 86400000n;
}
export function diasNaturales55(desde: string, hasta: string) {
  return dia(hasta) - dia(desde);
}

export interface LiquidacionPlazos {
  id: string;
  importeCentimos: bigint;
  fecha: string;
  origen: OrigenLiquidacion;
  fechaAnulacion?: string | null;
  /** Ausente si coincide con fecha. Un talón sin compensar lleva null. */
  fechaCaja?: string | null;
}
export interface VencimientoPlazos {
  id: string;
  tipo: 'ordinario' | 'retencion';
  fechaVencimiento: string;
  importeCentimos: bigint;
  liquidaciones: readonly LiquidacionPlazos[];
  /** Las garantías exigen acreditación específica de su exigibilidad. */
  sujetaLeyMorosidad?: boolean | null;
}
export interface FacturaPlazos {
  id: string;
  terceroId: string;
  tipo: 'compra' | 'venta';
  fechaFactura: string;
  fechaRecepcionFactura?: string | null;
  fechaPrestacion?: string | null;
  sujetaLeyMorosidad?: boolean | null;
  plazoPactadoDias?: bigint | null;
  subcontrata?: boolean;
  baseCentimos: bigint;
  ivaCentimos: bigint;
  isp: boolean;
  retencionCentimos: bigint;
  /** Un abono no es un cobro de la factura original. */
  rectificativa?: boolean;
  vencimientos: readonly VencimientoPlazos[];
  /** Fracciones de línea en orden estable, solo para una consulta analítica. */
  imputaciones?: readonly {
    baseCentimos: bigint;
    ivaBps: bigint;
    visible: boolean;
  }[];
}
type EstadoPlazo = 'pagada' | 'pendiente' | 'no_monetaria' | 'en_transito';
export interface OperacionPlazo {
  facturaId: string;
  terceroId: string;
  vencimientoId: string;
  liquidacionId: string | null;
  tipo: 'compra' | 'venta';
  retencion: boolean;
  isp: boolean;
  subcontrata: boolean;
  estado: EstadoPlazo;
  enPeriodo: boolean;
  facturadaEnPeriodo: boolean;
  importeCentimos: bigint;
  baseCentimos: bigint;
  fecha: string;
  dias: bigint;
  diasVencidos: bigint;
  plazoPactadoDias: bigint | null;
  sujetaLeyMorosidad: boolean | null;
  diasLegales: bigint | null;
}
interface Periodo {
  desde: string;
  corte: string;
}
type Exclusion = {
  facturaId: string;
  tipo: FacturaPlazos['tipo'];
  motivo: 'rectificativa' | 'importes' | 'descuadre' | 'fecha';
};
interface CarteraAlCorte {
  operaciones: readonly OperacionPlazo[];
  excluidas: readonly Exclusion[];
  diasPeriodo: bigint;
}
function comprobarFactura(f: FacturaPlazos): Exclusion['motivo'] | null {
  if (f.rectificativa) return 'rectificativa';
  if (
    f.imputaciones &&
    (f.imputaciones.some((x) => x.baseCentimos < 0n || x.ivaBps < 0n) ||
      sumCents(f.imputaciones.map((x) => x.baseCentimos)) !== f.baseCentimos)
  )
    return 'descuadre';
  if (
    f.baseCentimos <= 0n ||
    f.ivaCentimos < 0n ||
    (f.isp && f.ivaCentimos !== 0n) ||
    f.retencionCentimos < 0n ||
    f.retencionCentimos > f.baseCentimos
  )
    return 'importes';
  let retencion = 0n,
    total = 0n;
  const ids = new Set<string>();
  for (const v of f.vencimientos) {
    if (ids.has(v.id)) throw new RangeError('Vencimiento repetido');
    ids.add(v.id);
    if (v.importeCentimos < 0n) return 'importes';
    total += v.importeCentimos;
    if (v.tipo === 'retencion') retencion += v.importeCentimos;
  }
  if (
    total !== f.baseCentimos + f.ivaCentimos ||
    retencion !== f.retencionCentimos
  )
    return 'descuadre';
  return null;
}

function ordenar(
  a: { fecha: string; id: string },
  b: { fecha: string; id: string },
) {
  if (a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Imputa en orden estable. Un pago anterior al inicio del informe también
 * consume base. La garantía contiene base íntegra, sin una segunda cuota. */
function desglosar(f: FacturaPlazos, p: Periodo): OperacionPlazo[] {
  const inicio =
    f.tipo === 'compra'
      ? (f.fechaRecepcionFactura ?? f.fechaFactura)
      : f.fechaFactura;
  const inicioLegal = f.fechaPrestacion ?? f.fechaRecepcionFactura;
  const baseOrdinaria = f.baseCentimos - f.retencionCentimos;
  const brutoOrdinario = baseOrdinaria + f.ivaCentimos;
  let brutoAcumulado = 0n,
    baseAcumulada = 0n;
  const liquidaciones = new Set<string>();
  const operaciones: OperacionPlazo[] = [];
  const vencimientos = f.vencimientos
    .map((v) => ({ ...v, fecha: v.fechaVencimiento }))
    .sort(ordenar);
  for (const v of vencimientos) {
    const retencion = v.tipo === 'retencion';
    const sujeta =
      f.tipo === 'venta'
        ? false
        : (v.sujetaLeyMorosidad ??
          (retencion ? null : (f.sujetaLeyMorosidad ?? null)));
    let pendiente = v.importeCentimos;
    function imputar(
      importeCentimos: bigint,
      estado: EstadoPlazo,
      fecha: string,
      liquidacionId: string | null,
    ) {
      if (importeCentimos <= 0n || importeCentimos > pendiente)
        throw new RangeError('Liquidación fuera del pendiente');
      pendiente -= importeCentimos;
      let baseCentimos = importeCentimos;
      if (!retencion) {
        brutoAcumulado += importeCentimos;
        const asignada = mulDivRound(
          baseOrdinaria,
          brutoAcumulado,
          brutoOrdinario,
        );
        baseCentimos = asignada - baseAcumulada;
        baseAcumulada = asignada;
      }
      const legales =
        sujeta && inicioLegal ? diasNaturales55(inicioLegal, fecha) : null;
      operaciones.push({
        facturaId: f.id,
        terceroId: f.terceroId,
        tipo: f.tipo,
        vencimientoId: v.id,
        liquidacionId,
        importeCentimos,
        baseCentimos,
        retencion,
        isp: f.isp,
        subcontrata: f.subcontrata ?? false,
        estado,
        fecha,
        enPeriodo: fecha >= p.desde,
        facturadaEnPeriodo: f.fechaFactura >= p.desde,
        dias: diasNaturales55(inicio, fecha),
        diasVencidos: diasNaturales55(v.fechaVencimiento, fecha),
        plazoPactadoDias: retencion ? null : (f.plazoPactadoDias ?? null),
        sujetaLeyMorosidad: sujeta,
        diasLegales: legales !== null && legales >= 0n ? legales : null,
      });
    }
    for (const l of [...v.liquidaciones].sort(ordenar)) {
      if (liquidaciones.has(l.id)) throw new RangeError('Liquidación repetida');
      liquidaciones.add(l.id);
      if (
        dia(l.fecha) > dia(p.corte) ||
        (l.fechaAnulacion && dia(l.fechaAnulacion) <= dia(p.corte))
      )
        continue;
      if (l.origen !== 'tesoreria') {
        imputar(l.importeCentimos, 'no_monetaria', l.fecha, l.id);
        continue;
      }
      const caja = l.fechaCaja === undefined ? l.fecha : l.fechaCaja;
      if (caja === null || dia(caja) > dia(p.corte))
        imputar(l.importeCentimos, 'en_transito', p.corte, l.id);
      else imputar(l.importeCentimos, 'pagada', caja, l.id);
    }
    if (pendiente > 0n) imputar(pendiente, 'pendiente', p.corte, null);
  }
  return operaciones;
}

// Igual que en computeVatBreakdown, se redondea una vez por tipo. El resto
// mayor de una cuota solo se reparte entre las fracciones del mismo tipo.
function cuotasPorTipo(
  lineas: NonNullable<FacturaPlazos['imputaciones']>,
  isp: boolean,
) {
  const cuotas = lineas.map(() => 0n);
  if (isp) return cuotas;
  const grupos = new Map<bigint, number[]>();
  for (const [i, l] of lineas.entries()) {
    const grupo = grupos.get(l.ivaBps) ?? [];
    grupo.push(i);
    grupos.set(l.ivaBps, grupo);
  }
  for (const [bps, indices] of grupos) {
    const bases = indices.map((i) => lineas[i].baseCentimos);
    const cuota = mulDivRound(sumCents(bases), bps, 10000n);
    const partes = repartirCents(cuota, bases);
    for (const [j, i] of indices.entries()) cuotas[i] = partes[j];
  }
  return cuotas;
}

// Consumir el remanente en cada parcial conserva los céntimos en todos los destinos.
function filtrarImputaciones(f: FacturaPlazos, tramos: OperacionPlazo[]) {
  const lineas = f.imputaciones;
  if (!lineas) return tramos;
  const cuotas = cuotasPorTipo(lineas, f.isp);
  if (sumCents(cuotas) !== f.ivaCentimos) return null;
  if (lineas.every((l) => l.visible)) return tramos;
  const bases = lineas.map((l) => l.baseCentimos);
  const garantias = repartirCents(f.retencionCentimos, bases);
  const ordinarias = bases.map((b, i) => b - garantias[i]);
  function parte(importe: bigint, restantes: bigint[]) {
    if (!importe) return 0n;
    const partes = repartirCents(importe, restantes);
    let visible = 0n;
    for (const [i, n] of partes.entries()) {
      restantes[i] -= n;
      if (lineas![i].visible) visible += n;
    }
    return visible;
  }
  const resultado: OperacionPlazo[] = [];
  for (const o of tramos) {
    const baseCentimos = parte(
      o.baseCentimos,
      o.retencion ? garantias : ordinarias,
    );
    const importeCentimos =
      baseCentimos + parte(o.importeCentimos - o.baseCentimos, cuotas);
    if (importeCentimos)
      resultado.push({ ...o, baseCentimos, importeCentimos });
  }
  return resultado;
}

function media() {
  let importe = 0n,
    producto = 0n;
  return {
    sumar(centimos: bigint, dias: bigint) {
      importe += centimos;
      producto += centimos * dias;
    },
    resultado: () => ({
      importeCentimos: importe,
      dias: importe ? mulDivRound(producto, 1n, importe) : null,
      centesimasDia: importe ? mulDivRound(producto, 100n, importe) : null,
    }),
    supera60: () => (importe ? producto > 60n * importe : null),
  };
}

function mediasCaja() {
  const pmc = media(),
    pmp = media(),
    pmcSinRetenciones = media();
  return {
    sumar(o: OperacionPlazo) {
      if (o.tipo === 'compra') pmp.sumar(o.baseCentimos, o.dias);
      else {
        pmc.sumar(o.baseCentimos, o.dias);
        if (!o.retencion) pmcSinRetenciones.sumar(o.baseCentimos, o.dias);
      }
    },
    resultado: () => ({
      pmc: pmc.resultado(),
      pmp: pmp.resultado(),
      pmcSinRetenciones: pmcSinRetenciones.resultado(),
    }),
  };
}
export function periodosMediosTransaccional(
  facturas: readonly FacturaPlazos[],
  periodo: Periodo,
) {
  const diasPeriodo = diasNaturales55(periodo.desde, periodo.corte) + 1n;
  if (diasPeriodo <= 0n) throw new RangeError('Periodo invertido');
  const operaciones: OperacionPlazo[] = [],
    excluidas: Exclusion[] = [];
  const global = mediasCaja(),
    isp = mediasCaja(),
    sinIsp = mediasCaja();
  const pendientes = {
    clientesCentimos: 0n,
    proveedoresCentimos: 0n,
    retencionesClientesCentimos: 0n,
    retencionesProveedoresCentimos: 0n,
  };
  const ids = new Set<string>();
  for (const f of facturas) {
    if (ids.has(f.id)) throw new RangeError('Factura repetida');
    ids.add(f.id);
    if (dia(f.fechaFactura) > dia(periodo.corte)) continue;
    const motivo = comprobarFactura(f);
    const tramos = motivo ? [] : desglosar(f, periodo);
    if (
      motivo ||
      tramos.some((o) => o.estado !== 'no_monetaria' && o.dias < 0n)
    ) {
      excluidas.push({
        facturaId: f.id,
        tipo: f.tipo,
        motivo: motivo ?? 'fecha',
      });
      continue;
    }
    const visibles = filtrarImputaciones(f, tramos);
    if (!visibles) {
      excluidas.push({ facturaId: f.id, tipo: f.tipo, motivo: 'descuadre' });
      continue;
    }
    for (const o of visibles) {
      operaciones.push(o);
      if (o.estado === 'pagada' && o.enPeriodo) {
        global.sumar(o);
        (o.isp ? isp : sinIsp).sumar(o);
      }
      if (o.estado !== 'pendiente') continue;
      if (o.tipo === 'compra') {
        pendientes.proveedoresCentimos += o.baseCentimos;
        if (o.retencion)
          pendientes.retencionesProveedoresCentimos += o.baseCentimos;
      } else {
        pendientes.clientesCentimos += o.baseCentimos;
        if (o.retencion)
          pendientes.retencionesClientesCentimos += o.baseCentimos;
      }
    }
  }
  const cobertura: CoberturaFinanciera = excluidas.length
    ? 'parcial'
    : operaciones.length
      ? 'completa'
      : 'sin_datos';
  return {
    cobertura,
    diasPeriodo,
    operaciones,
    excluidas,
    pendientes,
    ...global.resultado(),
    isp: isp.resultado(),
    sinIsp: sinIsp.resultado(),
  };
}

/** Método por saldos. Ambos términos se derivan de las mismas bases sin IVA.
 * El flujo incluye solo facturas emitidas en el periodo; el saldo, toda la
 * cartera abierta al corte aunque proceda de ejercicios anteriores. */
export function periodosMediosSaldos(c: CarteraAlCorte) {
  function saldos(isp?: boolean) {
    let ventas = 0n,
      compras = 0n,
      clientes = 0n,
      proveedores = 0n;
    for (const o of c.operaciones) {
      if (isp !== undefined && o.isp !== isp) continue;
      if (o.tipo === 'venta') {
        if (o.facturadaEnPeriodo) ventas += o.baseCentimos;
        if (o.estado === 'pendiente') clientes += o.baseCentimos;
      } else {
        if (o.facturadaEnPeriodo) compras += o.baseCentimos;
        if (o.estado === 'pendiente') proveedores += o.baseCentimos;
      }
    }
    return {
      ventasCentimos: ventas,
      comprasCentimos: compras,
      clientesCentimos: clientes,
      proveedoresCentimos: proveedores,
      pmcDias:
        ventas > 0n ? mulDivRound(clientes, c.diasPeriodo, ventas) : null,
      pmpDias:
        compras > 0n ? mulDivRound(proveedores, c.diasPeriodo, compras) : null,
    };
  }
  return { ...saldos(), isp: saldos(true), sinIsp: saldos(false) };
}

function porFactura(c: CarteraAlCorte) {
  const grupos = new Map<string, OperacionPlazo[]>();
  for (const o of c.operaciones) {
    if (o.tipo !== 'compra') continue;
    const grupo = grupos.get(o.facturaId) ?? [];
    grupo.push(o);
    grupos.set(o.facturaId, grupo);
  }
  return grupos;
}

/** Resolución ICAC de 29/01/2016, art. 5. Modelo normal. El importe es
 * el pagado o pendiente de pago material, no la base del indicador operativo.
 * Se combina la suma de productos, sin redondear las medias parciales. */
export function pmpIcac(c: CarteraAlCorte) {
  const pagadas = media(),
    pendientes = media(),
    todas = media();
  const sinBase = new Set(
    c.excluidas.filter((f) => f.tipo === 'compra').map((f) => f.facturaId),
  );
  let facturasPagadas = 0,
    facturasEnPlazo = 0,
    volumenPagadoCentimos = 0n,
    volumenEnPlazoCentimos = 0n;
  let facturasInferiorMaximo = 0,
    volumenInferiorMaximoCentimos = 0n;
  for (const [id, grupo] of porFactura(c)) {
    const sujetas = grupo.filter((o) => o.sujetaLeyMorosidad !== false);
    if (!sujetas.some((o) => o.enPeriodo)) continue;
    for (const o of sujetas) {
      if (o.diasLegales === null || o.estado === 'no_monetaria') {
        sinBase.add(id);
        continue;
      }
      if (!o.enPeriodo) continue;
      (o.estado === 'pagada' ? pagadas : pendientes).sumar(
        o.importeCentimos,
        o.diasLegales,
      );
      todas.sumar(o.importeCentimos, o.diasLegales);
    }
    if (sinBase.has(id) || !sujetas.every((o) => o.estado === 'pagada'))
      continue;
    const total = sumCents(sujetas.map((o) => o.importeCentimos));
    facturasPagadas++;
    volumenPagadoCentimos += total;
    if (sujetas.every((o) => o.diasLegales !== null && o.diasLegales <= 60n)) {
      facturasEnPlazo++;
      volumenEnPlazoCentimos += total;
    }
    // La DA 3ª de la Ley 15/2010 pide además el plazo estrictamente inferior.
    if (sujetas.every((o) => o.diasLegales !== null && o.diasLegales < 60n)) {
      facturasInferiorMaximo++;
      volumenInferiorMaximoCentimos += total;
    }
  }
  const total = todas.resultado();
  const cobertura: CoberturaFinanciera = sinBase.size
    ? 'parcial'
    : total.importeCentimos
      ? 'completa'
      : 'sin_datos';
  return {
    cobertura,
    sinBase: [...sinBase].sort(),
    pagadas: pagadas.resultado(),
    pendientes: pendientes.resultado(),
    pmpDias: sinBase.size ? null : total.dias,
    alertaLegal: sinBase.size ? null : todas.supera60(),
    facturasPagadas,
    facturasEnPlazo,
    volumenPagadoCentimos,
    volumenEnPlazoCentimos,
    facturasInferiorMaximo,
    volumenInferiorMaximoCentimos,
    porcentajeFacturasInferiorBps: facturasPagadas
      ? mulDivRound(
          BigInt(facturasInferiorMaximo),
          10000n,
          BigInt(facturasPagadas),
        )
      : null,
    porcentajeVolumenInferiorBps: volumenPagadoCentimos
      ? mulDivRound(
          volumenInferiorMaximoCentimos,
          10000n,
          volumenPagadoCentimos,
        )
      : null,
  };
}

export function pmpIcacAbreviado(
  saldoMedioAcreedoresCentimos: bigint,
  comprasYServiciosCentimos: bigint,
) {
  return saldoMedioAcreedoresCentimos >= 0n && comprasYServiciosCentimos > 0n
    ? mulDivRound(saldoMedioAcreedoresCentimos, 365n, comprasYServiciosCentimos)
    : null;
}

export function antiguedad55(diasVencidos: bigint) {
  if (diasVencidos < 0n) return 'no_vencido';
  if (diasVencidos <= 30n) return 'd0_30';
  if (diasVencidos <= 60n) return 'd31_60';
  if (diasVencidos <= 90n) return 'd61_90';
  return 'mas_90';
}
const tramosVacios = () => ({
  no_vencido: 0n,
  d0_30: 0n,
  d31_60: 0n,
  d61_90: 0n,
  mas_90: 0n,
});

function resumenFactura(grupo: readonly OperacionPlazo[]) {
  const primera = grupo[0];
  const tramos = tramosVacios();
  let pendienteCentimos = 0n,
    pagadoCentimos = 0n,
    dias = 0n;
  let alertaLegal: boolean | null = null,
    superaPacto: boolean | null = null;
  let sinBase = false;
  for (const o of grupo) {
    if (!o.enPeriodo || o.estado === 'no_monetaria') continue;
    if (o.dias > dias) dias = o.dias;
    if (o.estado === 'pendiente') {
      pendienteCentimos += o.importeCentimos;
      tramos[antiguedad55(o.diasVencidos)] += o.importeCentimos;
    }
    if (o.estado === 'pagada') pagadoCentimos += o.importeCentimos;
    if (o.plazoPactadoDias !== null)
      superaPacto = Boolean(superaPacto) || o.dias > o.plazoPactadoDias;
    if (o.diasLegales !== null)
      alertaLegal = Boolean(alertaLegal) || o.diasLegales > 60n;
    else if (o.sujetaLeyMorosidad !== false) sinBase = true;
  }
  return {
    facturaId: primera.facturaId,
    terceroId: primera.terceroId,
    subcontrata: primera.subcontrata,
    dias,
    supera60: dias > 60n,
    superaPacto,
    alertaLegal: sinBase && !alertaLegal ? null : alertaLegal,
    pendienteCentimos,
    pagadoCentimos,
    vencidoMas60Centimos: tramos.d61_90 + tramos.mas_90,
    tramos,
  };
}
function proveedor(terceroId: string) {
  return {
    terceroId,
    subcontrata: false,
    facturas: 0,
    facturasMas60: 0,
    pendienteCentimos: 0n,
    pagadoCentimos: 0n,
    vencidoMas60Centimos: 0n,
    alertaLegal: null as boolean | null,
    tramos: tramosVacios(),
  };
}

/** Antigüedad sobre la deuda exigible (con IVA). La edad de una factura
 * y los días desde vencimiento son magnitudes diferentes. */
export function morosidad(c: CarteraAlCorte) {
  const tramos = tramosVacios();
  const facturas: ReturnType<typeof resumenFactura>[] = [];
  const porTercero = new Map<string, ReturnType<typeof proveedor>>();
  for (const grupo of porFactura(c).values()) {
    if (!grupo.some((o) => o.enPeriodo && o.estado !== 'no_monetaria'))
      continue;
    const f = resumenFactura(grupo);
    facturas.push(f);
    const t = porTercero.get(f.terceroId) ?? proveedor(f.terceroId);
    t.subcontrata ||= f.subcontrata;
    if (f.supera60) t.facturasMas60++;
    t.pendienteCentimos += f.pendienteCentimos;
    t.pagadoCentimos += f.pagadoCentimos;
    t.vencidoMas60Centimos += f.vencidoMas60Centimos;
    if (!t.facturas) t.alertaLegal = f.alertaLegal;
    else if (f.alertaLegal === true) t.alertaLegal = true;
    else if (f.alertaLegal === null && !t.alertaLegal) t.alertaLegal = null;
    t.facturas++;
    for (const k of Object.keys(tramos) as (keyof typeof tramos)[]) {
      t.tramos[k] += f.tramos[k];
      tramos[k] += f.tramos[k];
    }
    porTercero.set(t.terceroId, t);
  }
  const proveedores = [...porTercero.values()].sort((a, b) =>
    a.vencidoMas60Centimos !== b.vencidoMas60Centimos
      ? a.vencidoMas60Centimos > b.vencidoMas60Centimos
        ? -1
        : 1
      : b.facturasMas60 - a.facturasMas60 ||
        a.terceroId.localeCompare(b.terceroId),
  );
  return {
    tramos,
    facturas,
    proveedores,
    subcontratas: proveedores.filter((t) => t.subcontrata),
  };
}
