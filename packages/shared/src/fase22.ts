import { importeLinea } from './compras';
import { centsToNumeric, fromCents, toCents } from './dinero';
import type { MaquinariaOwnership } from './partes-diarios';

/**
 * Fase 22 (SAP S/4HANA Project Costing + Activity Rates / Oracle Fusion
 * Project Costing, Procurement y Payables):
 *
 *  - **Coste de partes por estado de aprobación**: solo el parte aprobado
 *    (personal o maquinaria) es coste imputado; el pendiente se expone aparte
 *    y nunca se suma dos veces.
 *  - **Coherencia del parte de maquinaria** con la ficha del equipo: propiedad,
 *    baja, asignación a otra obra y tarifa interna por TCO (Fase 16).
 *  - **Rectificación de facturas con retenciones liberadas**: los vencimientos
 *    referenciados (liberaciones, talones, remesas) se cierran por lo
 *    liquidado en lugar de borrarse; así no se rompe ninguna clave foránea.
 *  - **Trazabilidad P2P**: lo servido incluye las hojas de servicio aceptadas
 *    y la provisión de recibido sin facturar también.
 *
 * Funciones puras en céntimos BigInt: no mutan sus entradas ni leen el reloj.
 */

export const CODIGOS_ERROR_FASE22 = {
  TARIFA_REQUERIDA: 'PARTE_MAQUINARIA_TARIFA_REQUERIDA',
  PROPIEDAD_INCOHERENTE: 'PARTE_MAQUINARIA_PROPIEDAD_INCOHERENTE',
  EQUIPO_BAJA: 'PARTE_MAQUINARIA_EQUIPO_BAJA',
  EQUIPO_EN_OTRA_OBRA: 'PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA',
  LIBERACION_FACTURA_RECTIFICADA: 'PS_RELEASE_INVOICE_RECTIFIED',
} as const;

export type CodigoErrorFase22 =
  (typeof CODIGOS_ERROR_FASE22)[keyof typeof CODIGOS_ERROR_FASE22];

/** Error de regla de la Fase 22: `estado` es el HTTP que debe devolver la API. */
export class ErrorFase22 extends Error {
  constructor(
    readonly codigo: CodigoErrorFase22,
    message: string,
    readonly estado: 409 | 422 = 422,
  ) {
    super(message);
    this.name = 'ErrorFase22';
  }
}

type Importe = string | number;

/* ─────────────── coste de partes por estado de aprobación ─────────────── */

export interface FilaCosteParte {
  total: Importe;
  aprobado: boolean;
}

export interface DesgloseCostePartes {
  /** Coste imputado: solo partes aprobados. */
  aprobado: bigint;
  /** Pendiente de aprobación: informativo, no es coste imputado. */
  pendiente: bigint;
  /** aprobado + pendiente (la cifra que se sumaba antes de la Fase 22). */
  total: bigint;
}

/** Separa el coste de unos partes entre aprobado y pendiente (céntimos exactos). */
export function desgloseCostePartes(
  filas: readonly FilaCosteParte[],
): DesgloseCostePartes {
  let aprobado = 0n;
  let pendiente = 0n;
  for (const f of filas) {
    const c = toCents(f.total);
    if (f.aprobado) aprobado += c;
    else pendiente += c;
  }
  return { aprobado, pendiente, total: aprobado + pendiente };
}

/** Coste de partes pendientes de aprobar (no imputado) de una obra. */
export interface PartesPendientesDto {
  partesPersonal: number;
  partesMaquinaria: number;
  total: number;
  numPartesPersonal: number;
  numPartesMaquinaria: number;
}

export function partesPendientesDto(p: {
  personal: bigint;
  maquinaria: bigint;
  numPersonal: number;
  numMaquinaria: number;
}): PartesPendientesDto {
  return {
    partesPersonal: fromCents(p.personal),
    partesMaquinaria: fromCents(p.maquinaria),
    total: fromCents(p.personal + p.maquinaria),
    numPartesPersonal: p.numPersonal,
    numPartesMaquinaria: p.numMaquinaria,
  };
}

/* ─────────────── coherencia del parte de maquinaria ─────────────── */

export interface EquipoParte {
  ownership: MaquinariaOwnership;
  estado: string;
  fechaBaja: string | null;
  tarifaInternaHora: Importe | null;
  tarifaInternaDesde: string | null;
}

export interface AsignacionEquipo {
  projectId: string;
  desde: string;
  hasta: string | null;
}

export type OrigenTarifaMaquinaria = 'manual' | 'tarifa_interna';

export interface ParteMaquinariaResuelto {
  ownership: MaquinariaOwnership;
  /** Tarifa €/h con dos decimales, lista para persistir. */
  hourlyRate: string;
  origenTarifa: OrigenTarifaMaquinaria;
}

const vigenteEn = (a: AsignacionEquipo, fecha: string) =>
  a.desde <= fecha && (a.hasta === null || a.hasta >= fecha);

/**
 * Resuelve propiedad y tarifa de un parte de maquinaria contra la ficha del
 * equipo (si la tiene):
 *  - un equipo dado de baja antes de la fecha del parte no imputa (422);
 *  - la propiedad indicada debe coincidir con la del equipo (422); sin
 *    indicarla, se toma la del equipo;
 *  - si el equipo está asignado ese día a otra obra (y no a esta), 409: la
 *    máquina no puede estar en dos obras a la vez. Sin asignaciones ese día
 *    no se bloquea (no todas las empresas planifican el parque);
 *  - sin tarifa manual, se aplica la tarifa interna por TCO vigente en la
 *    fecha; sin ninguna de las dos, 422.
 */
export function resolverParteMaquinaria(p: {
  projectId: string;
  workDate: string;
  hourlyRate?: Importe | null;
  ownership?: MaquinariaOwnership | null;
  equipo: EquipoParte | null;
  asignaciones?: readonly AsignacionEquipo[];
}): ParteMaquinariaResuelto {
  const e = p.equipo;
  if (e) {
    const deBaja = e.fechaBaja ? p.workDate > e.fechaBaja : e.estado === 'baja';
    if (deBaja) {
      throw new ErrorFase22(
        CODIGOS_ERROR_FASE22.EQUIPO_BAJA,
        `El equipo está dado de baja${e.fechaBaja ? ` desde el ${e.fechaBaja}` : ''}: no admite partes en esa fecha`,
      );
    }
    if (p.ownership && p.ownership !== e.ownership) {
      throw new ErrorFase22(
        CODIGOS_ERROR_FASE22.PROPIEDAD_INCOHERENTE,
        `El equipo es ${e.ownership} en su ficha: el parte no puede declararlo ${p.ownership}`,
      );
    }
    const delDia = (p.asignaciones ?? []).filter((a) =>
      vigenteEn(a, p.workDate),
    );
    if (delDia.length > 0 && !delDia.some((a) => a.projectId === p.projectId)) {
      throw new ErrorFase22(
        CODIGOS_ERROR_FASE22.EQUIPO_EN_OTRA_OBRA,
        `El ${p.workDate} el equipo está asignado a otra obra`,
        409,
      );
    }
  }
  const ownership = p.ownership ?? e?.ownership ?? 'propia';
  if (p.hourlyRate !== undefined && p.hourlyRate !== null) {
    const c = toCents(p.hourlyRate);
    if (c < 0n) {
      throw new ErrorFase22(
        CODIGOS_ERROR_FASE22.TARIFA_REQUERIDA,
        'La tarifa horaria no puede ser negativa',
      );
    }
    return { ownership, hourlyRate: centsToNumeric(c), origenTarifa: 'manual' };
  }
  if (
    e &&
    e.tarifaInternaHora !== null &&
    e.tarifaInternaDesde !== null &&
    e.tarifaInternaDesde <= p.workDate
  ) {
    return {
      ownership,
      hourlyRate: centsToNumeric(toCents(e.tarifaInternaHora)),
      origenTarifa: 'tarifa_interna',
    };
  }
  throw new ErrorFase22(
    CODIGOS_ERROR_FASE22.TARIFA_REQUERIDA,
    e
      ? 'Indica la tarifa horaria: el equipo no tiene tarifa interna vigente en esa fecha'
      : 'Indica la tarifa horaria del parte',
  );
}

/* ─────────── rectificación de facturas con retenciones liberadas ─────────── */

export interface VencimientoRectificable {
  id: string;
  status: 'previsto' | 'pagado' | string;
  amount: Importe;
  settledAmount: Importe;
}

export type AccionVencimientoRectificacion = 'borrar' | 'cerrar' | 'mantener';

export interface PlanVencimientoRectificacion {
  id: string;
  accion: AccionVencimientoRectificacion;
  /** Importe con el que queda el vencimiento al cerrarse (= liquidado). */
  importeFinal: string;
}

/**
 * Qué hacer con cada vencimiento de la factura original en una rectificación
 * total. `referenciados` son los vencimientos a los que apuntan otras tablas
 * sin borrado en cascada (líneas de liberación de retenciones —también como
 * origen de una liberación parcial—, talones y líneas de remesa):
 *  - liquidado entero (`pagado`): se mantiene;
 *  - vivo sin liquidar y sin referencias: se borra (la rectificativa lo cubre);
 *  - vivo con algo liquidado o referenciado: se cierra por lo liquidado
 *    (importe = liquidado, `pagado`), así sus liquidaciones y la traza de la
 *    liberación o el aval siguen apuntando a una fila existente.
 */
export function planVencimientosRectificacion(
  vencimientos: readonly VencimientoRectificable[],
  referenciados: ReadonlySet<string>,
): PlanVencimientoRectificacion[] {
  return vencimientos.map((m) => {
    const liquidado = toCents(m.settledAmount);
    if (m.status !== 'previsto') {
      return {
        id: m.id,
        accion: 'mantener' as const,
        importeFinal: centsToNumeric(toCents(m.amount)),
      };
    }
    if (liquidado === 0n && !referenciados.has(m.id)) {
      return { id: m.id, accion: 'borrar' as const, importeFinal: '0.00' };
    }
    return {
      id: m.id,
      accion: 'cerrar' as const,
      importeFinal: centsToNumeric(liquidado),
    };
  });
}

/* ─────────────── umbrales P2P y trazabilidad: recepciones y SES ─────────────── */

/**
 * Importe que se compara con el umbral P2P de una solicitud de compra:
 * Σ cantidad × precio estimado (las líneas sin precio no suman).
 */
export function importeEstimadoSolicitud(
  lineas: readonly {
    cantidad: Importe;
    precioEstimado: Importe | null | undefined;
  }[],
): bigint {
  let total = 0n;
  for (const l of lineas) {
    if (l.precioEstimado === null || l.precioEstimado === undefined) continue;
    total += importeLinea(l.cantidad, l.precioEstimado);
  }
  return total;
}

export interface TrazaRecepcionEntrada {
  /** Importe del pedido (comprometido inicial). */
  pedido: Importe;
  /** Albaranes imputados (cualquier estado no borrado). */
  albaranes: Importe;
  /** Albaranes validados o facturados. */
  albaranesValidados: Importe;
  /** Hojas de servicio aceptadas (conformidad dada). */
  serviciosAceptados: Importe;
  /** Hojas de servicio pendientes de conformidad (aún no es recibido). */
  serviciosPendientes: Importe;
  /** Facturado contra albaranes y contra líneas del pedido. */
  facturado: Importe;
}

export interface TrazaRecepcionResultado {
  servido: bigint;
  recibido: bigint;
  pendienteServir: bigint;
  /** Recibido (albaranes + SES aceptadas) y no facturado. */
  provision: bigint;
  pendienteConformidad: bigint;
}

/**
 * Lo servido de un pedido son sus albaranes y sus hojas de servicio
 * aceptadas; lo recibido, los albaranes validados y las hojas aceptadas. La
 * provisión de recibido sin facturar sale de lo servido menos lo facturado.
 * Una hoja pendiente no cuenta: solo se informa.
 */
export function trazaRecepcionPedido(
  p: TrazaRecepcionEntrada,
): TrazaRecepcionResultado {
  const servido = toCents(p.albaranes) + toCents(p.serviciosAceptados);
  const recibido =
    toCents(p.albaranesValidados) + toCents(p.serviciosAceptados);
  const pedido = toCents(p.pedido);
  const facturado = toCents(p.facturado);
  return {
    servido,
    recibido,
    pendienteServir: pedido > servido ? pedido - servido : 0n,
    // Sin recortar a cero (como el cuadro anterior): facturar por encima de
    // lo recibido aflora como provisión negativa, que es una alerta.
    provision: servido - facturado,
    pendienteConformidad: toCents(p.serviciosPendientes),
  };
}
