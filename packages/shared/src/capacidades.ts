import {
  isPortalRole,
  isReadOnlyRole,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_DIRECCION_Y_OBRA,
  tieneRol,
  type UserRole,
} from './roles';

/**
 * Capacidades de interfaz por rol. SOLO COSMÉTICO: decide qué botones se
 * muestran, no qué está permitido. La autoridad es la API (`ReadOnlyGuard`,
 * `@Roles`); ninguna regla de negocio puede depender de `can()`.
 */
export const ACCIONES_UI = [
  'crear',
  'editar',
  'borrar',
  'anular',
  'rectificar',
  'devolver',
  'duplicar',
  'importar',
  /** Aprobar, pagar/cobrar, validar, facturar, activar, cerrar. */
  'cambiarEstado',
  /** Lectura (GET): permitida al lector. */
  'exportar',
] as const;
export type AccionUi = (typeof ACCIONES_UI)[number];

export const RECURSOS_UI = [
  'presupuesto',
  'certificacion',
  'albaran',
  'factura',
  'obra',
  'partida',
  /** Contabilidad general: solo admin, gerente y administración la mutan. */
  'contabilidad',
  /** Avales bancarios: tesorería; solo admin, gerente y administración los mutan. */
  'aval',
  /** Cierre y reversión del ejercicio: solo admin y gerente (segregación). */
  'cierre_ejercicio',
  /** Estimación al cierre por obra: también el jefe de obra (en sus obras). */
  'estimacion_cierre',
  /** Cartera AR/AP (anticipos, compensaciones): admin, gerente y administración. */
  'cartera',
  /** Artículos con lote o serie y su trazabilidad (almacén). */
  'lote',
  /** Solicitud de compra: la crea también el jefe de obra; aprobarla es de `compra`. */
  'solicitud_compra',
  /** Aprobar solicitudes, peticiones de ofertas, adjudicar y pedidos: admin, gerente y administración. */
  'compra',
  /** Recepción de mercancías y servicios: también el jefe de obra. */
  'recepcion',
  /** Talonarios y talones bancarios: admin, gerente y administración. */
  'talon',
  /** Liberación y sustitución de retenciones, modificados de contrato: admin, gerente y administración. */
  'retencion',
  /** Remesas SEPA y conciliación bancaria: admin, gerente y administración. */
  'banca',
  /** Ficha, jerarquía, planes preventivos y órdenes de trabajo: admin, gerente y administración. */
  'mantenimiento',
  /** Aviso de avería y lectura de contadores: también el jefe de obra. */
  'aviso_averia',
  /** Políticas SoD, niveles de aprobación, delegaciones ajenas y escalado: admin, gerente y administración. */
  'gobierno',
  /** Centros de coste, ciclos de reparto y escenarios (y ejecutar repartos): admin y gerente. */
  'control_analitico',
  /** Fijar la tarifa interna de maquinaria (Fase 16): admin y gerente. */
  'tarifa_interna',
  /** Requisitos PRL y asignación de personal a obra (Fase 20): admin, gerente y jefe de obra. */
  'personal_obra',
  /** Habilitación CAE de subcontratas y control PRL/CAE de la obra (Fase 20): admin y gerente. */
  'cae',
  /** Firmar un acta de recepción (recepción contractual, Fase 21): admin y gerente. */
  'acta_firma',
  /** Contratos de obra con cliente o subcontrata (Fase 21): admin, gerente y administración. */
  'contrato_obra',
  /** E-factura (Facturae) y registro fiscal SII/VeriFactu (Fase 28): admin, gerente y administración. */
  'factura_electronica',
  /** Ejecutar la liquidación automática de vencimientos (Fase 28): admin, gerente y administración. */
  'liquidacion_automatica',
  /** Reglas de liquidación automática (Fase 28): admin y gerente. */
  'regla_liquidacion',
  /** Escenarios what-if de la analítica ejecutiva (Fase 29): admin, gerente y administración. */
  'escenario_what_if',
  /** Series y facturas B2B (emitir, rectificar, anular) y vincular transporte con factura (Fase 37): admin, gerente y administración. */
  'factura_b2b',
  /** Transporte fiscal de obra: alta, expedición y entrega también para el jefe de obra (Fase 37). */
  'transporte_fiscal',
  /** Aplicación de cobros a vencimientos, reversión y conciliación Norma 43 (Opción 1): admin, gerente y administración. */
  'aplicacion_cobro',
  /** Propuestas de pago a proveedores por obra, su remesado y los bloqueos de pago (Opción 1): admin, gerente y administración. */
  'propuesta_pago',
  /** Periodificaciones del cierre mensual (Opción 2): preparar y anular admin, gerente y administración; aprobar solo admin y gerente. */
  'periodificacion',
  /** Reapertura justificada de un mes cerrado (Opción 2): admin y gerente. */
  'reapertura_periodo',
  /** Modificaciones presupuestarias por obra (Opción 2 · Tramo 2): preparar y anular admin, gerente y administración; aprobar o rechazar solo admin y gerente. */
  'modificacion_presupuesto',
  /** Umbrales de desviación por obra: admin y gerente. */
  'umbral_presupuesto',
  /** Foto mensual del control y reconocimiento de alertas: admin, gerente y administración. */
  'control_presupuesto_obra',
  /** Periodificación complementaria (Opción 2 · Tramo 3): preparar, recalcular y anular admin, gerente y administración; aprobar solo admin y gerente. */
  'periodificacion_complementaria',
  /** Cierre ejecutivo CO-PA del mes: admin, gerente y administración. */
  'cierre_copa',
  /** Revaloración de saldos bancarios en divisa al cierre (Opción 3 · Fase 38): tipos de cierre, preparar, recalcular y anular admin, gerente y administración; aprobar solo admin y gerente. */
  'revaloracion_divisas',
  /** Devengo de intereses de pólizas al cierre (Opción 3 · Fase 38.1): preparar, recalcular y anular admin, gerente y administración; aprobar solo admin y gerente. */
  'devengo_intereses_poliza',
  /** Devengos del cierre mensual y ajustes de EBITDA (Opción 4 · Fase 56): preparar, proponer y fijar parámetros admin, gerente y administración; decidir solo admin y gerente. */
  'devengo_cierre',
  /** Economía de obra (Opción 4 · Fase 65): perfil, evaluar avisos y preparar el cierre admin, gerente y administración; congelar el comité y aprobar el cierre solo admin y gerente. */
  'economia_obra',
  /** Comentarios del comité de obras y reconocer avisos (Fase 65): dirección y jefe de obra, en sus obras. */
  'comite_obra',
  /** Compra estratégica (Opción 4 · Fase 66): banco de precios, índices, evaluaciones, acuerdos marco y excepciones admin, gerente y administración; activar o cancelar acuerdos, decidir excepciones y cerrar el mes solo admin y gerente. */
  'compra_estrategica',
  /** Revisión de precios y contratación pública (Opción 4 · Fase 67): fórmulas, cálculo, factura, índices, garantías y demora admin, gerente y administración; activar o anular fórmulas y registrar la clasificación solo admin y gerente. */
  'contratacion_publica',
  /** Comercial (Opción 4 · Fase 68): oportunidades, ofertas, competidores y licitaciones admin, gerente y administración; aprobar el margen, adjudicar y fijar el margen mínimo solo admin y gerente. */
  'comercial',
  /** Plan financiero (Opción 4 · Fase 69): planes, escenarios, reestimación y simulación admin, gerente y administración; aprobar el presupuesto solo admin y gerente. */
  'plan_financiero',
  /** Personal y productividad (Opción 4 · Fase 58): calcular la plantilla, importar y anular nóminas admin, gerente y administración (la anulación, otra persona que quien la registró). */
  'personal_productividad',
  /** Flota y leasing (Opción 4 · Fase 42): leasing, estudios y seguros de flota admin, gerente y administración; decidir un estudio, otra persona que quien lo propuso. */
  'flota_leasing',
  /** Riesgo de clientes (Opción 4 · Fase 70): límites, reclamaciones y seguros de crédito admin, gerente y administración; decidir un límite, otra persona que quien lo propuso. */
  'riesgo_clientes',
  /** Financiación bancaria (Opción 4 · Fase 71): posiciones, covenants, CIRBE, cierre financiero y colocaciones admin, gerente y administración; decidir una colocación, otra persona que quien la propuso. */
  'financiacion_bancaria',
] as const;
export type RecursoUi = (typeof RECURSOS_UI)[number];

/** Roles que la API deja rectificar/devolver (espejo de `@Roles`). */
const ROLES_RECTIFICAR = ROLES_ADMINISTRACION;

export function can(
  rol: UserRole | null | undefined,
  accion: AccionUi,
  recurso?: RecursoUi,
): boolean {
  if (!rol) return false;
  if (isPortalRole(rol)) return false;
  if (accion === 'exportar') return true;
  if (isReadOnlyRole(rol)) return false;
  if (
    recurso === 'cierre_ejercicio' ||
    recurso === 'reapertura_periodo' ||
    recurso === 'umbral_presupuesto' ||
    (recurso === 'modificacion_presupuesto' && accion === 'cambiarEstado') ||
    (recurso === 'periodificacion_complementaria' &&
      accion === 'cambiarEstado') ||
    (recurso === 'periodificacion' && accion === 'cambiarEstado') ||
    (recurso === 'revaloracion_divisas' && accion === 'cambiarEstado') ||
    (recurso === 'devengo_intereses_poliza' && accion === 'cambiarEstado') ||
    (recurso === 'devengo_cierre' && accion === 'cambiarEstado') ||
    (recurso === 'economia_obra' && accion === 'cambiarEstado') ||
    (recurso === 'compra_estrategica' && accion === 'cambiarEstado') ||
    (recurso === 'contratacion_publica' && accion === 'cambiarEstado') ||
    (recurso === 'comercial' && accion === 'cambiarEstado') ||
    (recurso === 'plan_financiero' && accion === 'cambiarEstado') ||
    recurso === 'control_analitico' ||
    recurso === 'tarifa_interna' ||
    recurso === 'cae' ||
    recurso === 'acta_firma' ||
    recurso === 'regla_liquidacion'
  )
    return tieneRol(rol, ROLES_DIRECCION);
  if (recurso === 'personal_obra' || recurso === 'comite_obra')
    return tieneRol(rol, ROLES_DIRECCION_Y_OBRA);
  const restringida =
    (accion === 'rectificar' &&
      (recurso === 'factura' || recurso === 'certificacion')) ||
    (accion === 'devolver' && recurso === 'albaran') ||
    recurso === 'contabilidad' ||
    recurso === 'aval' ||
    recurso === 'cartera' ||
    recurso === 'compra' ||
    recurso === 'talon' ||
    recurso === 'retencion' ||
    recurso === 'banca' ||
    recurso === 'mantenimiento' ||
    recurso === 'gobierno' ||
    recurso === 'contrato_obra' ||
    recurso === 'factura_electronica' ||
    recurso === 'liquidacion_automatica' ||
    recurso === 'escenario_what_if' ||
    recurso === 'factura_b2b' ||
    recurso === 'aplicacion_cobro' ||
    recurso === 'propuesta_pago' ||
    recurso === 'periodificacion' ||
    recurso === 'modificacion_presupuesto' ||
    recurso === 'control_presupuesto_obra' ||
    recurso === 'periodificacion_complementaria' ||
    recurso === 'cierre_copa' ||
    recurso === 'revaloracion_divisas' ||
    recurso === 'devengo_intereses_poliza' ||
    recurso === 'devengo_cierre' ||
    recurso === 'economia_obra' ||
    recurso === 'compra_estrategica' ||
    recurso === 'contratacion_publica' ||
    recurso === 'comercial' ||
    recurso === 'plan_financiero' ||
    recurso === 'personal_productividad' ||
    recurso === 'flota_leasing' ||
    recurso === 'riesgo_clientes' ||
    recurso === 'financiacion_bancaria';
  if (restringida) return tieneRol(rol, ROLES_RECTIFICAR);
  return true;
}
