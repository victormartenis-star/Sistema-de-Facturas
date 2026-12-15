import { mulDivRound } from './dinero';
import { diasNaturales55 } from './periodos-medios';

export interface CondicionesProntoPago {
  nominalCentimos: bigint;
  descuentoBps: bigint;
  costeFinanciacionBps: bigint;
  diasAnticipo: bigint;
}

/** Rentabilidad anual simple ACT/365, calculada sobre el capital adelantado.
 * El descuento y el coste son importes monetarios redondeados por separado. */
export function rentabilidadProntoPago(p: CondicionesProntoPago) {
  const { nominalCentimos, descuentoBps, costeFinanciacionBps, diasAnticipo } =
    p;
  if (
    nominalCentimos <= 0n ||
    descuentoBps <= 0n ||
    descuentoBps >= 10000n ||
    costeFinanciacionBps < 0n ||
    costeFinanciacionBps > 10000n ||
    diasAnticipo <= 0n
  )
    throw new RangeError('Condiciones de pronto pago no válidas');
  const descuentoCentimos = mulDivRound(nominalCentimos, descuentoBps, 10000n);
  const netoCentimos = nominalCentimos - descuentoCentimos;
  if (!descuentoCentimos || !netoCentimos)
    throw new RangeError('Descuento sin efecto o sin importe a pagar');
  const capitalDias = netoCentimos * diasAnticipo;
  const rentabilidadAnualBps = mulDivRound(
    descuentoCentimos,
    365n * 10000n,
    capitalDias,
  );
  const costeFinanciacionCentimos = mulDivRound(
    capitalDias,
    costeFinanciacionBps,
    365n * 10000n,
  );
  const ahorroNetoCentimos = descuentoCentimos - costeFinanciacionCentimos;
  return {
    diasAnticipo,
    descuentoCentimos,
    netoCentimos,
    costeFinanciacionCentimos,
    ahorroNetoCentimos,
    rentabilidadAnualBps,
    diferencialBps: rentabilidadAnualBps - costeFinanciacionBps,
    conviene: ahorroNetoCentimos > 0n,
  };
}
export function simularProntoPago(
  p: Omit<CondicionesProntoPago, 'diasAnticipo'> & {
    fechaPago: string;
    fechaVencimiento: string;
  },
) {
  return rentabilidadProntoPago({
    ...p,
    diasAnticipo: diasNaturales55(p.fechaPago, p.fechaVencimiento),
  });
}

export interface CandidataProntoPago extends CondicionesProntoPago {
  vencimientoId: string;
  bloqueado: boolean;
}

/** Prioridad por diferencial anual exacto; selecciona vencimientos completos.
 * El circuito de propuestas sigue siendo responsable de validar y aprobar. */
export function priorizarProntoPago(
  candidatas: readonly CandidataProntoPago[],
  excedenteCentimos: bigint,
) {
  if (excedenteCentimos < 0n) throw new RangeError('Excedente negativo');
  const opciones = candidatas
    .filter((c) => !c.bloqueado)
    .map((c) => {
      const r = rentabilidadProntoPago(c);
      const capitalDias = r.netoCentimos * c.diasAnticipo;
      const margen =
        r.descuentoCentimos * 365n * 10000n -
        capitalDias * c.costeFinanciacionBps;
      return {
        capitalDias,
        margen,
        oferta: { vencimientoId: c.vencimientoId, ...r },
      };
    })
    .filter((c) => c.oferta.conviene);
  opciones.sort((a, b) => {
    const dif = a.margen * b.capitalDias - b.margen * a.capitalDias;
    if (dif !== 0n) return dif > 0n ? -1 : 1;
    const ahorro = a.oferta.ahorroNetoCentimos - b.oferta.ahorroNetoCentimos;
    if (ahorro !== 0n) return ahorro > 0n ? -1 : 1;
    return a.oferta.vencimientoId.localeCompare(b.oferta.vencimientoId);
  });
  const usadas = new Set<string>();
  const elegidas: (typeof opciones)[number]['oferta'][] = [];
  let saldoCentimos = excedenteCentimos;
  for (const { oferta } of opciones) {
    if (usadas.has(oferta.vencimientoId) || oferta.netoCentimos > saldoCentimos)
      continue;
    usadas.add(oferta.vencimientoId);
    elegidas.push(oferta);
    saldoCentimos -= oferta.netoCentimos;
  }
  return { elegidas, saldoCentimos };
}

/** Sensibilidad de caja sobre flujos netos observados durante el periodo.
 * Un signo positivo libera caja. La simulación no modifica la cartera. */
export function escenarioPmp(p: {
  diasPeriodo: bigint;
  comprasNetasCentimos: bigint;
  ventasNetasCentimos: bigint;
  pmpActualDias: bigint | null;
  pmpObjetivoDias: bigint;
  retrasoPmcDias: bigint;
  liberarRetenciones: boolean;
  retencionesClientesCentimos: bigint;
  retencionesProveedoresCentimos: bigint;
}) {
  if (
    p.diasPeriodo <= 0n ||
    p.pmpObjetivoDias < 0n ||
    p.pmpObjetivoDias > 60n ||
    p.retrasoPmcDias < 0n ||
    p.retrasoPmcDias > 365n ||
    (p.pmpActualDias !== null && p.pmpActualDias < 0n) ||
    p.retencionesClientesCentimos < 0n ||
    p.retencionesProveedoresCentimos < 0n
  )
    throw new RangeError('Parámetros de escenario no válidos');
  const impactoPmpCentimos =
    p.pmpActualDias === null || p.comprasNetasCentimos <= 0n
      ? null
      : mulDivRound(
          p.comprasNetasCentimos,
          p.pmpObjetivoDias - p.pmpActualDias,
          p.diasPeriodo,
        );
  const impactoPmcCentimos =
    p.ventasNetasCentimos < 0n
      ? null
      : mulDivRound(-p.ventasNetasCentimos, p.retrasoPmcDias, p.diasPeriodo);
  const impactoRetencionesCentimos = p.liberarRetenciones
    ? p.retencionesClientesCentimos - p.retencionesProveedoresCentimos
    : 0n;
  const impactoCajaCentimos =
    impactoPmpCentimos === null || impactoPmcCentimos === null
      ? null
      : impactoPmpCentimos + impactoPmcCentimos + impactoRetencionesCentimos;
  return {
    impactoPmpCentimos,
    impactoPmcCentimos,
    impactoRetencionesCentimos,
    impactoCajaCentimos,
  };
}
