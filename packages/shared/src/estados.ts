import type { BudgetStatus } from './budgets';
import type { InvoiceKind, InvoiceStatus } from './invoices';

/**
 * Máquinas de estado de los documentos económicos (Fase 3).
 *
 * Una sola tabla por documento con las transiciones permitidas: la API la
 * consulta antes de cada cambio de estado (`assert…`) y la web puede usar
 * las mismas funciones para decidir qué botones enseña. Lo que no está en
 * la tabla, no se puede hacer — en particular no hay vuelta atrás desde un
 * estado final.
 *
 * Funciones puras, sin base de datos, como `calculo.ts`.
 */

/** Error de transición no permitida. La API lo traduce a 409. */
export class TransicionNoPermitidaError extends Error {
  constructor(
    readonly documento: string,
    readonly desde: string,
    readonly hacia: string,
    motivo: string,
  ) {
    super(motivo);
    this.name = 'TransicionNoPermitidaError';
  }
}

/* ─────────────────────────────── facturas ─────────────────────────────── */

/**
 * - `borrador → aprobada`: emisión (venta) o conformidad (compra).
 * - `borrador → anulada`: descartar un borrador.
 * - `aprobada → pagada`: cobrada/pagada por completo (factura o tesorería).
 * - `pagada → aprobada`: reabrir un vencimiento desde tesorería.
 * - `aprobada → anulada`: **solo compra** (rechazar la factura de un
 *   proveedor antes de pagarla).
 *
 * Una factura de **venta** aprobada ya está emitida: tiene número de la
 * serie y huella VeriFactu, y la normativa (RD 1619/2012, art. 15) no
 * permite anularla ni modificarla; se corrige emitiendo una factura
 * rectificativa (`POST /invoices/:id/rectificar`), que la deja viva y la
 * compensa con importes negativos.
 */
const FACTURA: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  borrador: ['aprobada', 'anulada'],
  aprobada: ['pagada', 'anulada'],
  pagada: ['aprobada'],
  anulada: [],
};

export function puedeTransicionarFactura(
  kind: InvoiceKind,
  desde: InvoiceStatus,
  hacia: InvoiceStatus,
): boolean {
  if (!FACTURA[desde].includes(hacia)) return false;
  if (kind === 'venta' && desde !== 'borrador' && hacia === 'anulada') {
    return false;
  }
  return true;
}

export function assertTransicionFactura(
  kind: InvoiceKind,
  desde: InvoiceStatus,
  hacia: InvoiceStatus,
): void {
  if (puedeTransicionarFactura(kind, desde, hacia)) return;
  const motivo =
    kind === 'venta' && hacia === 'anulada' && desde !== 'borrador'
      ? 'Una factura de venta emitida no se puede anular: emite una factura rectificativa'
      : `Una factura ${desde} no puede pasar a ${hacia}`;
  throw new TransicionNoPermitidaError('factura', desde, hacia, motivo);
}

/** Solo un borrador se edita o se borra; lo demás se anula o se rectifica. */
export function facturaEditable(status: InvoiceStatus): boolean {
  return status === 'borrador';
}

/**
 * ¿Se puede rectificar? Solo una venta emitida (`aprobada`) que no sea ya
 * una rectificativa ni esté rectificada. Las cobradas no: devolver un cobro
 * exige un vencimiento de pago al cliente que aún no se modela.
 */
export function puedeRectificar(factura: {
  kind: InvoiceKind;
  status: InvoiceStatus;
  esRectificativa: boolean;
  rectificada: boolean;
}): boolean {
  return (
    factura.kind === 'venta' &&
    factura.status === 'aprobada' &&
    !factura.esRectificativa &&
    !factura.rectificada
  );
}

/* ───────────────────────────── presupuestos ───────────────────────────── */

/**
 * `borrador → activo → cerrado`, y `borrador → cerrado` para descartar una
 * versión que nunca se usó. **Sin vuelta atrás**: un presupuesto activo es
 * la línea base contra la que se mide la desviación de la obra; si cambia
 * el alcance se crea una versión nueva (o un modificado), no se reabre.
 */
const PRESUPUESTO: Record<BudgetStatus, readonly BudgetStatus[]> = {
  borrador: ['activo', 'cerrado'],
  activo: ['cerrado'],
  cerrado: [],
};

export function puedeTransicionarPresupuesto(
  desde: BudgetStatus,
  hacia: BudgetStatus,
): boolean {
  return PRESUPUESTO[desde].includes(hacia);
}

export function assertTransicionPresupuesto(
  desde: BudgetStatus,
  hacia: BudgetStatus,
): void {
  if (puedeTransicionarPresupuesto(desde, hacia)) return;
  throw new TransicionNoPermitidaError(
    'presupuesto',
    desde,
    hacia,
    desde === 'cerrado'
      ? 'Un presupuesto cerrado no se puede reabrir: crea una versión nueva'
      : `Un presupuesto ${desde} no puede pasar a ${hacia}`,
  );
}

/**
 * Las partidas (precio, medición, alta, baja) solo se tocan en borrador.
 * Una vez activo, el presupuesto es la referencia del control económico y
 * de las certificaciones por partida: cambiarlo reescribiría la historia.
 */
export function presupuestoEditable(status: BudgetStatus): boolean {
  return status === 'borrador';
}

/** Borrar un presupuesto activo dejaría la obra sin línea base. */
export function presupuestoBorrable(status: BudgetStatus): boolean {
  return status !== 'activo';
}
