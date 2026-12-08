import { round2, sumAmounts } from './calculo';

/**
 * Control económico de obra (Fase 3): Presupuestado vs. Comprometido vs.
 * Ejecutado, partida a partida, y el margen que resulta.
 *
 * Cada euro de coste está en **una sola** de estas cajas, para que nada se
 * cuente dos veces:
 *
 * - **Facturado**: líneas de facturas de compra **aprobadas o pagadas**. Un
 *   borrador (p. ej. recién leído por OCR) todavía no es coste: puede estar
 *   mal, duplicado o ser de otra obra.
 * - **Devengado**: albaranes **validados y aún sin facturar**. El material
 *   ya está en obra y se debe aunque no haya llegado la factura; sin esto
 *   el coste del mes sale falseado a la baja (la provisión del cierre).
 * - **Partes**: mano de obra propia y maquinaria imputadas en partes diarios.
 * - **Pendiente de servir**: lo pedido que aún no ha llegado (pedido menos
 *   albaranes recibidos), en pedidos vivos.
 *
 * Coste real (ejecutado) = facturado + devengado + partes.
 * Coste comprometido     = coste real + pendiente de servir.
 *
 * Funciones puras: el servicio junta las cifras de la base de datos y aquí
 * solo se suman, sin coma flotante (`sumAmounts`).
 */

export interface PartidaEconomicaInput {
  /** `null` = coste imputado a la obra sin partida concreta. */
  phaseId: string | null;
  code: string;
  name: string;
  presupuestado: number;
  facturado: number;
  devengado: number;
  partes: number;
  pendienteServir: number;
}

export interface PartidaEconomicaDto extends PartidaEconomicaInput {
  /** Facturado + devengado + partes. */
  costeReal: number;
  /** Coste real + pendiente de servir. */
  comprometido: number;
  /**
   * Coste previsto a término de la partida: lo comprometido o, si aún no
   * se ha comprometido todo, lo presupuestado (se asume que lo que falta
   * costará lo previsto). Nunca menos de lo ya comprometido.
   */
  previstoFinal: number;
  /** Comprometido − presupuestado. Positivo = sobrecoste. */
  desviacion: number;
  /** Desviación sobre lo presupuestado, en %. `null` sin presupuesto. */
  desviacionPct: number | null;
  /** % del presupuesto ya consumido en coste real. `null` sin presupuesto. */
  consumoPct: number | null;
  sobrecoste: boolean;
}

export interface ResumenEconomicoInput {
  /** Importe de contrato original (sin IVA). */
  contrato: number;
  /** Importes de los modificados/contradictorios **aprobados**. */
  modificadosAprobados: number[];
  /** Producción certificada a origen (última certificación, sin IVA). */
  certificado: number;
  /** Base facturada al cliente (ventas emitidas, rectificativas restando). */
  facturadoCliente: number;
  partidas: PartidaEconomicaInput[];
  /** Vencimientos previstos (sin cobrar/pagar) de las facturas de la obra. */
  pendienteCobro: number;
  pendientePago: number;
  /** Retenciones de garantía previstas, aún no liberadas. */
  retencionGarantiaCliente: number;
  retencionGarantiaProveedores: number;
}

export interface ResumenEconomicoDto {
  contrato: number;
  modificados: number;
  /** Contrato + modificados aprobados: lo que de verdad se va a cobrar. */
  contratoVigente: number;
  certificado: number;
  /** % de la obra certificado sobre el contrato vigente. */
  avanceCertificadoPct: number | null;
  facturadoCliente: number;
  /** Certificado y aún no facturado (obra ejecutada pendiente de facturar). */
  certificadoPendienteFacturar: number;

  presupuestado: number;
  facturado: number;
  devengado: number;
  partes: number;
  costeReal: number;
  pendienteServir: number;
  comprometido: number;
  previstoFinal: number;

  /** Certificado − coste real: lo ganado hasta hoy. */
  margenActual: number;
  margenActualPct: number | null;
  /** Contrato vigente − presupuestado: el margen con el que se contrató. */
  margenPresupuestado: number;
  margenPresupuestadoPct: number | null;
  /** Contrato vigente − coste previsto a término. */
  margenPrevisto: number;
  margenPrevistoPct: number | null;

  pendienteCobro: number;
  pendientePago: number;
  retencionGarantiaCliente: number;
  retencionGarantiaProveedores: number;

  partidas: PartidaEconomicaDto[];
}

function pct(parte: number, total: number): number | null {
  return total > 0 ? round2((parte / total) * 100) : null;
}

export function computePartidaEconomica(
  p: PartidaEconomicaInput,
): PartidaEconomicaDto {
  const costeReal = sumAmounts([p.facturado, p.devengado, p.partes]);
  const comprometido = sumAmounts([costeReal, p.pendienteServir]);
  const previstoFinal = Math.max(comprometido, round2(p.presupuestado));
  const desviacion = sumAmounts([comprometido, -p.presupuestado]);
  return {
    ...p,
    presupuestado: round2(p.presupuestado),
    facturado: round2(p.facturado),
    devengado: round2(p.devengado),
    partes: round2(p.partes),
    pendienteServir: round2(p.pendienteServir),
    costeReal,
    comprometido,
    previstoFinal,
    desviacion,
    desviacionPct: pct(desviacion, p.presupuestado),
    consumoPct: pct(costeReal, p.presupuestado),
    sobrecoste: desviacion > 0,
  };
}

export function computeResumenEconomico(
  input: ResumenEconomicoInput,
): ResumenEconomicoDto {
  const partidas = input.partidas.map(computePartidaEconomica);
  const total = (k: keyof PartidaEconomicaDto) =>
    sumAmounts(partidas.map((p) => p[k] as number));

  const modificados = sumAmounts(input.modificadosAprobados);
  const contratoVigente = sumAmounts([input.contrato, modificados]);
  const presupuestado = total('presupuestado');
  const costeReal = total('costeReal');
  const previstoFinal = total('previstoFinal');

  const margenActual = sumAmounts([input.certificado, -costeReal]);
  const margenPresupuestado = sumAmounts([contratoVigente, -presupuestado]);
  const margenPrevisto = sumAmounts([contratoVigente, -previstoFinal]);

  return {
    contrato: round2(input.contrato),
    modificados,
    contratoVigente,
    certificado: round2(input.certificado),
    avanceCertificadoPct: pct(input.certificado, contratoVigente),
    facturadoCliente: round2(input.facturadoCliente),
    certificadoPendienteFacturar: sumAmounts([
      input.certificado,
      -input.facturadoCliente,
    ]),

    presupuestado,
    facturado: total('facturado'),
    devengado: total('devengado'),
    partes: total('partes'),
    costeReal,
    pendienteServir: total('pendienteServir'),
    comprometido: total('comprometido'),
    previstoFinal,

    margenActual,
    margenActualPct: pct(margenActual, input.certificado),
    margenPresupuestado,
    margenPresupuestadoPct: pct(margenPresupuestado, contratoVigente),
    margenPrevisto,
    margenPrevistoPct: pct(margenPrevisto, contratoVigente),

    pendienteCobro: round2(input.pendienteCobro),
    pendientePago: round2(input.pendientePago),
    retencionGarantiaCliente: round2(input.retencionGarantiaCliente),
    retencionGarantiaProveedores: round2(input.retencionGarantiaProveedores),

    partidas,
  };
}

/**
 * Pendiente de servir de un pedido: lo pedido menos lo ya recibido en
 * albaranes validados o facturados. Nunca negativo (si llegó de más, el
 * exceso ya está en devengado/facturado) y cero si el pedido está cerrado
 * o anulado: ya no se espera nada más de él.
 */
export function pendienteServirPedido(pedido: {
  amount: number;
  recibido: number;
  status: string;
}): number {
  if (pedido.status === 'cerrado' || pedido.status === 'anulado') return 0;
  return Math.max(sumAmounts([pedido.amount, -pedido.recibido]), 0);
}
