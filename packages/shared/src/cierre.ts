/**
 * Financial Close Cockpit (SAP S/4HANA Financial Closing Cockpit / Advanced
 * Financial Closing, Oracle Close Manager): checklist de cierre mensual por
 * sociedad con controles automáticos de integridad, firmas con evidencia,
 * excepciones justificadas y cierre del periodo solo sin bloqueos. Regla
 * pura en `calculo.ts` (`evaluarCierre`, `resumenDescuadreAsientos`).
 */

import { z } from 'zod';
import type {
  EstadoControlCierre,
  EstadoGlobalCierre,
  ModoCierreTecnico,
  TipoTareaCierre,
} from './calculo';

export type {
  EstadoControlCierre,
  EstadoGlobalCierre,
  ModoCierreTecnico,
  TipoTareaCierre,
} from './calculo';

/**
 * Controles que pueden cambiar por un asiento, una factura o un movimiento
 * concurrente: se recalculan dentro de la transacción del cierre, bajo el
 * bloqueo del periodo (cierre atómico).
 */
export const CONTROLES_VOLATILES_CIERRE = [
  'periodo_anterior',
  'interfaz_contable',
  'asientos_cuadrados',
  'amortizacion',
  'extractos_bancarios',
  'stock_negativo',
  'periodificacion_costes',
  'revaloracion_divisas',
  'devengo_intereses_polizas',
  'periodificacion_complementaria',
  'cierre_copa',
  'devengo_seguros',
  'devengo_pagas_extra',
  'impuesto_devengado',
  'no_recurrentes',
] as const;

export const MODOS_CIERRE_TECNICO = [
  'compatible',
  'estricto',
] as const satisfies readonly ModoCierreTecnico[];

export const MODO_CIERRE_TECNICO_LABELS: Record<ModoCierreTecnico, string> = {
  compatible: 'Compatible: el cierre técnico directo se permite y se audita',
  estricto:
    'Estricto: solo el Close Cockpit cierra; el directo es una excepción de admin con motivo',
};

export const politicaCierreSchema = z.object({
  modo: z.enum(MODOS_CIERRE_TECNICO),
});
export type PoliticaCierreInput = z.input<typeof politicaCierreSchema>;

/** Cuerpo opcional del cierre técnico directo de contabilidad. */
export const cierreTecnicoSchema = z
  .object({
    forzar: z.boolean().optional(),
    motivo: z.string().trim().max(240).optional(),
  })
  .default({});
export type CierreTecnicoInput = z.input<typeof cierreTecnicoSchema>;

export interface PoliticaCierreDto {
  modo: ModoCierreTecnico;
  /** 0 si la empresa nunca la cambió (modo compatible por defecto). */
  version: number;
  actualizadaEn: string | null;
  actualizadaPor: string | null;
}

export interface DefinicionTareaCierre {
  codigo: string;
  etiqueta: string;
  descripcion: string;
  tipo: TipoTareaCierre;
  /** Bloquea el cierre si no se cumple (o solo en diciembre: `'anual'`). */
  obligatoria: boolean | 'anual';
  /** Admite firmarse como excepción justificada cuando el control falla. */
  admiteExcepcion: boolean;
  /** Firma reservada a admin y gerente (segregación de funciones). */
  soloDireccion?: boolean;
}

/** Orden = orden del checklist (dependencias primero). */
export const TAREAS_CIERRE: readonly DefinicionTareaCierre[] = [
  {
    codigo: 'periodo_anterior',
    etiqueta: 'Periodo anterior cerrado',
    descripcion:
      'Dependencia: el mes anterior debe estar cerrado si tiene movimientos.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'interfaz_contable',
    etiqueta: 'Interfaz contable al día',
    descripcion:
      'Facturas aprobadas, pagadas o rectificadas hasta fin de mes con su asiento.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: false,
  },
  {
    codigo: 'asientos_cuadrados',
    etiqueta: 'Asientos cuadrados',
    descripcion: 'Integridad: debe = haber en cada asiento del periodo.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: false,
  },
  {
    codigo: 'amortizacion',
    etiqueta: 'Amortización del mes',
    descripcion:
      'Cuotas del cuadro de amortización de los activos en uso hasta el mes contabilizadas.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'conciliacion_auxiliares',
    etiqueta: 'Auxiliares conciliados con el mayor',
    descripcion:
      'Clientes y proveedores (con retenciones), anticipos, avales, amortización, obra en curso, provisión y almacén a fin de mes.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'extractos_bancarios',
    etiqueta: 'Movimientos bancarios conciliados',
    descripcion: 'Sin movimientos de extracto pendientes hasta fin de mes.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'remesas',
    etiqueta: 'Remesas SEPA remitidas',
    descripcion:
      'Remesas generadas con ejecución hasta fin de mes sin remitir.',
    tipo: 'automatica',
    obligatoria: false,
    admiteExcepcion: true,
  },
  {
    codigo: 'stock_negativo',
    etiqueta: 'Existencias sin saldos negativos',
    descripcion: 'Ningún artículo con stock negativo en un almacén.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'repartos_analiticos',
    etiqueta: 'Centros de coste repartidos',
    descripcion:
      'Saldo pendiente de repartir de los centros de coste en el mes (control analítico).',
    tipo: 'automatica',
    obligatoria: false,
    admiteExcepcion: true,
  },
  {
    codigo: 'periodificacion_costes',
    etiqueta: 'Costes devengados periodificados',
    descripcion:
      'Opción 2: albaranes validados hasta fin de mes sin factura cubiertos por la periodificación aprobada del mes (6000/4009 con reversión el día 1).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'revaloracion_divisas',
    etiqueta: 'Saldos en divisa revalorados',
    descripcion:
      'Opción 3: con saldos bancarios en divisa con diferencia al tipo de cierre (o sin tipo), revaloración del mes aprobada (5720 ↔ 7680/6680 con reversión el día 1).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'devengo_intereses_polizas',
    etiqueta: 'Intereses de pólizas devengados',
    descripcion:
      'Opción 3: con intereses de pólizas de crédito sin liquidar al corte, devengo del mes aprobado (6623 ↔ 5270 con reversión el día 1).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'periodificacion_complementaria',
    etiqueta: 'Periodificación complementaria aprobada',
    descripcion:
      'Opción 3 · Fase 39: con servicios de subcontrata devengados sin facturar (o una complementaria en borrador), complementaria del mes aprobada (producción 4309/7050 y servicios 6070/4009 con reversión el día 1).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'cierre_copa',
    etiqueta: 'CO-PA del mes cerrado',
    descripcion:
      'Opción 3 · Fase 39: con obras con presupuesto activo, CO-PA ejecutivo del mes congelado después de aprobar la complementaria.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'devengo_seguros',
    etiqueta: 'Seguros periodificados',
    descripcion:
      'Opción 4 · Fase 56: prima no consumida de las pólizas a fin de mes (4800 a la cuenta de la prima, con reversión el día 1).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'devengo_pagas_extra',
    etiqueta: 'Pagas extraordinarias devengadas',
    descripcion:
      'Opción 4 · Fase 56: parte mensual de las pagas extraordinarias (6400 a 4650).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'impuesto_devengado',
    etiqueta: 'Impuesto del resultado devengado',
    descripcion:
      'Opción 4 · Fase 56: impuesto estimado sobre el resultado acumulado del ejercicio (6300 a 4752).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'no_recurrentes',
    etiqueta: 'Apuntes no recurrentes confirmados',
    descripcion:
      'Opción 4 · Fase 56: ajustes de EBITDA decididos y movimientos en cuentas no recurrentes confirmados con firma.',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: true,
  },
  {
    codigo: 'facturas_borrador',
    etiqueta: 'Facturas en borrador',
    descripcion:
      'Opción 2: facturas con fecha hasta fin de mes que siguen en borrador (sin aprobar ni contabilizar).',
    tipo: 'automatica',
    obligatoria: false,
    admiteExcepcion: true,
  },
  {
    codigo: 'cobros_sin_aplicar',
    etiqueta: 'Cobros recibidos aplicados',
    descripcion:
      'Opción 2: cobros recibidos hasta fin de mes pendientes de aplicar a facturas.',
    tipo: 'automatica',
    obligatoria: false,
    admiteExcepcion: true,
  },
  {
    codigo: 'alertas_prl_cae',
    etiqueta: 'Alertas PRL/CAE revisadas',
    descripcion:
      'Opción 2: alertas PRL/CAE abiertas con fecha hasta fin de mes.',
    tipo: 'automatica',
    obligatoria: false,
    admiteExcepcion: true,
  },
  {
    codigo: 'cadena_auditoria',
    etiqueta: 'Cadena de auditoría íntegra',
    descripcion:
      'Integridad: verificación de la cadena hash del audit_log (bajo demanda, solo admin).',
    tipo: 'automatica',
    obligatoria: true,
    admiteExcepcion: false,
  },
  {
    codigo: 'obra_en_curso',
    etiqueta: 'Obra en curso y provisión por pérdidas',
    descripcion:
      'Revisión del cierre de obra en curso y de la provisión por pérdidas (obligatoria en diciembre).',
    tipo: 'manual',
    obligatoria: 'anual',
    admiteExcepcion: true,
  },
  {
    codigo: 'revision_gerencia',
    etiqueta: 'Visto bueno de dirección',
    descripcion: 'Revisión final del cierre por admin o gerente.',
    tipo: 'manual',
    obligatoria: true,
    admiteExcepcion: true,
    soloDireccion: true,
  },
];

export const CODIGOS_TAREA_CIERRE = TAREAS_CIERRE.map((t) => t.codigo);

export const ESTADOS_FIRMA_CIERRE = [
  'completada',
  'no_aplica',
  'pendiente',
] as const;
export type EstadoFirmaCierre = (typeof ESTADOS_FIRMA_CIERRE)[number];

/** Firmar una tarea: `pendiente` retira la firma. */
export const firmaTareaCierreSchema = z
  .object({
    estado: z.enum(ESTADOS_FIRMA_CIERRE),
    evidencia: z.string().trim().max(1000).nullish(),
    referencia: z.string().trim().max(240).nullish(),
  })
  .refine((f) => f.estado === 'pendiente' || (f.evidencia?.length ?? 0) >= 3, {
    path: ['evidencia'],
    message: 'La firma exige evidencia o justificación (mínimo 3 caracteres)',
  });
export type FirmaTareaCierreInput = z.input<typeof firmaTareaCierreSchema>;

/* ────────────────────────────── DTOs ────────────────────────────── */

export interface ControlAutomaticoDto {
  estado: EstadoControlCierre;
  detalle: string;
  /** Recuento de incidencias del control (documentos, movimientos…). */
  incidencias: number;
  /** Importe afectado, si lo hay (descuadre, saldo pendiente…). */
  importe: number | null;
  /** Fecha de la última verificación (controles bajo demanda). */
  verificadoEn?: string | null;
}

export interface FirmaCierreDto {
  estado: 'completada' | 'no_aplica';
  evidencia: string;
  referencia: string | null;
  firmadoPor: string | null;
  firmadoPorNombre: string | null;
  firmadoEn: string;
}

export interface TareaCierreDto {
  codigo: string;
  etiqueta: string;
  descripcion: string;
  tipo: TipoTareaCierre;
  obligatoria: boolean;
  admiteExcepcion: boolean;
  soloDireccion: boolean;
  automatico: ControlAutomaticoDto | null;
  firma: FirmaCierreDto | null;
  satisfecha: boolean;
  /** Por qué cuenta (control correcto, firma o excepción justificada). */
  motivo: string;
  /** Versión de la fila de firma (0 si nunca se firmó: sin If-Match). */
  version: number;
}

export interface CockpitCierreDto {
  ejercicio: number;
  mes: number;
  desde: string;
  hasta: string;
  generadoEn: string;
  periodo: {
    estado: 'abierto' | 'cerrado';
    cerradoEn: string | null;
    /** Opción 2: versión del mes para `If-Match` al reabrir (0 sin fila). */
    version: number;
    cerradoPor: string | null;
  };
  estado: EstadoGlobalCierre;
  progresoPct: number;
  bloqueos: string[];
  avisos: string[];
  tareas: TareaCierreDto[];
}

export interface ResumenCierreEjercicioDto {
  ejercicio: number;
  meses: {
    mes: number;
    estado: 'abierto' | 'cerrado';
    cerradoEn: string | null;
    firmas: number;
  }[];
}
