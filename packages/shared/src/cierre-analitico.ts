/**
 * Opción 3 · Fase 39 — Controles del checklist de cierre para la analítica
 * de obra (Opción 2 · Tramo 3, 0109): periodificación complementaria
 * aprobada y cierre CO-PA del mes. Reglas puras en céntimos `BigInt`; el
 * API las recalcula dentro de la transacción del cierre atómico.
 */
import { centsToNumeric } from './dinero';
import type { ControlPrevio } from './cierre-mensual';

/**
 * `periodificacion_complementaria`: con servicios de subcontrata devengados
 * sin facturar al corte, o con una complementaria del mes en borrador, el
 * mes exige la complementaria aprobada (o una excepción firmada). La
 * producción ejecutada no certificada se declara a mano: sin servicios ni
 * borrador no se exige.
 */
export function controlComplementariaCierre(p: {
  servicios: { numero: number; importe: bigint };
  borrador: { total: bigint } | null;
  aprobada: { total: bigint } | null;
}): ControlPrevio {
  if (p.servicios.numero < 0 || p.servicios.importe < 0n)
    throw new RangeError('Servicios devengados negativos');
  if (p.aprobada)
    return {
      estado: 'ok',
      detalle: `Periodificación complementaria aprobada (${centsToNumeric(p.aprobada.total)} €)`,
      incidencias: 0,
      importe: null,
    };
  if (p.borrador)
    return {
      estado: 'pendiente',
      detalle: `Periodificación complementaria en borrador sin aprobar (${centsToNumeric(p.borrador.total)} €)`,
      incidencias: 1,
      importe: p.borrador.total,
    };
  if (p.servicios.numero === 0)
    return {
      estado: 'ok',
      detalle:
        'Sin servicios de subcontrata devengados ni complementaria en curso',
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle: `${p.servicios.numero} servicio(s) de subcontrata devengado(s) sin facturar sin complementaria aprobada`,
    incidencias: p.servicios.numero,
    importe: p.servicios.importe,
  };
}

/**
 * `cierre_copa`: con obras con presupuesto activo, el mes exige el CO-PA
 * congelado. Si la complementaria del mes se aprobó después de congelarlo,
 * el CO-PA no recoge su coste periodificado (no hay reapertura): queda
 * pendiente y solo se salva con una excepción firmada.
 */
export function controlCopaCierre(p: {
  obrasConPresupuesto: number;
  cierre: { obras: number; creadoEn: Date } | null;
  complementariaAprobadaEn: Date | null;
}): ControlPrevio {
  if (p.obrasConPresupuesto < 0)
    throw new RangeError('Número de obras negativo');
  if (p.cierre) {
    if (
      p.complementariaAprobadaEn &&
      p.complementariaAprobadaEn.getTime() > p.cierre.creadoEn.getTime()
    )
      return {
        estado: 'pendiente',
        detalle:
          'CO-PA congelado antes de aprobar la periodificación complementaria: no recoge su coste (requiere excepción)',
        incidencias: 1,
        importe: null,
      };
    return {
      estado: 'ok',
      detalle: `CO-PA del mes cerrado (${p.cierre.obras} obra(s))`,
      incidencias: 0,
      importe: null,
    };
  }
  if (p.obrasConPresupuesto === 0)
    return {
      estado: 'ok',
      detalle: 'Sin obras con presupuesto activo',
      incidencias: 0,
      importe: null,
    };
  return {
    estado: 'pendiente',
    detalle: `CO-PA del mes sin cerrar (${p.obrasConPresupuesto} obra(s) con presupuesto activo)`,
    incidencias: p.obrasConPresupuesto,
    importe: null,
  };
}
