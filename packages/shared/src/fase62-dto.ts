import { z } from 'zod';
import { ESTADOS_REGISTRO_FISCAL } from './fase28';
import { SEVERIDADES_ALERTA_CIERRE } from './fase56';
import {
  AVISOS_LIBRO_IVA,
  CODIGOS_ALERTA_FISCAL,
  ESTADOS_DECLARACION,
  MODELOS_FISCALES,
  MODELOS_RETENCION,
  REGIMENES_IVA,
  TRATAMIENTOS_IVA,
} from './fase62';

// Respuestas de la Fase 62. Céntimos y puntos básicos llegan como texto entero
// exacto. Un nulo es ausencia de dato y nunca equivale a cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const bps = z.number().int();
const modelo = z.enum(MODELOS_FISCALES);
const rango = { periodo: z.string(), desde: fecha, hasta: fecha };

export const regimenFiscalDtoSchema = z.object({
  id: uuid,
  ejercicio: z.number().int(),
  regimen: z.enum(REGIMENES_IVA),
  sii: z.boolean(),
  devolucionMensual: z.boolean(),
  periodicidadIva: z.enum(['trimestral', 'mensual']),
  periodicidadRetenciones: z.enum(['trimestral', 'mensual']),
  regimenPorVolumen: z.enum(REGIMENES_IVA).nullable(),
  prorrataBps: bps,
  prorrataDefinitivaBps: bps.nullable(),
  compensacionInicialCentimos: entero,
  umbralGranEmpresaCentimos: entero,
  volumenAnteriorCentimos: entero.nullable(),
  umbral347Centimos: entero,
  siiDiasHabiles: z.number().int(),
  siiDiaTope: z.number().int(),
  festivos: z.array(fecha),
  calendario: z.array(z.object({ modelo, periodo: z.string(), limite: fecha })),
  norma: z.string(),
  actualizadoPor: uuid,
  actualizadoEn: z.string(),
  version,
});
export type RegimenFiscalDto = z.infer<typeof regimenFiscalDtoSchema>;

export const calendarioFiscalDtoSchema = z.object({
  ejercicio: z.number().int(),
  vencimientos: z.array(
    z.object({
      modelo,
      periodo: z.string(),
      limite: fecha.nullable(),
      estado: z.enum(['sin_preparar', ...ESTADOS_DECLARACION]),
      rectificativa: z.boolean(),
      diasRestantes: z.number().int().nullable(),
      vencido: z.boolean(),
    }),
  ),
});
export type CalendarioFiscalDto = z.infer<typeof calendarioFiscalDtoSchema>;

export const alertasFiscalesDtoSchema = z.object({
  ejercicio: z.number().int(),
  alertas: z.array(
    z.object({
      codigo: z.enum(CODIGOS_ALERTA_FISCAL),
      severidad: z.enum(SEVERIDADES_ALERTA_CIERRE),
      detalle: z.string(),
      referencias: z.array(z.string()),
    }),
  ),
});
export type AlertasFiscalesDto = z.infer<typeof alertasFiscalesDtoSchema>;

const anotacion = z.object({
  facturaId: uuid,
  numero: z.string(),
  clase: z.enum(['compra', 'venta']),
  terceroId: uuid,
  nif: z.string().nullable(),
  nombre: z.string(),
  fechaExpedicion: fecha,
  fechaOperacion: fecha.nullable(),
  fechaRegistro: fecha.nullable(),
  fechaIva: fecha,
  tratamiento: z.enum(TRATAMIENTOS_IVA),
  isp: z.boolean(),
  rectificativa: z.boolean(),
  bienInversion: z.boolean(),
  baseCentimos: entero,
  cuotaCentimos: entero,
  garantiaCentimos: entero,
  irpfCentimos: entero,
  desglose: z.array(
    z.object({
      tipoBps: entero,
      baseCentimos: entero,
      cuotaCentimos: entero,
      autoliquidadaCentimos: entero,
    }),
  ),
  avisos: z.array(z.enum(AVISOS_LIBRO_IVA)),
});
const totalesLibro = z.object({
  facturas: z.number().int(),
  baseCentimos: entero,
  cuotaCentimos: entero,
  autoliquidadaCentimos: entero,
});
export const librosIvaDtoSchema = z.object({
  ...rango,
  totales: z.object({ expedidas: totalesLibro, recibidas: totalesLibro }),
  anotaciones: z.array(anotacion),
});
export type LibrosIvaDto = z.infer<typeof librosIvaDtoSchema>;

export const facturaFiscalDtoSchema = z.object({
  facturaId: uuid,
  numero: z.string(),
  clase: z.enum(['compra', 'venta']),
  declarado: z.boolean(),
  tratamiento: z.enum(TRATAMIENTOS_IVA),
  fechaOperacion: fecha.nullable(),
  fechaRegistro: fecha.nullable(),
  bienInversion: z.boolean(),
  fechaIva: fecha,
  incoherencia: z.string().nullable(),
  version: version.nullable(),
});
export type FacturaFiscalDto = z.infer<typeof facturaFiscalDtoSchema>;

export const retencionIrpfDtoSchema = z.object({
  id: uuid,
  modelo: z.enum(MODELOS_RETENCION),
  clave: z.string(),
  fecha,
  facturaId: uuid.nullable(),
  terceroId: uuid.nullable(),
  perceptores: z.number().int(),
  baseCentimos: entero,
  retencionCentimos: entero,
  referencia: z.string(),
  estado: z.enum(['activa', 'anulada']),
  motivoAnulacion: z.string().nullable(),
  version,
});
export type RetencionIrpfDto = z.infer<typeof retencionIrpfDtoSchema>;
export const retencionesIrpfDtoSchema = z.object({
  ejercicio: z.number().int(),
  retenciones: z.array(retencionIrpfDtoSchema),
});

const parCuadre = z.object({
  libro: z.object({ baseCentimos: entero, cuotaCentimos: entero }),
  sii: z.object({ baseCentimos: entero, cuotaCentimos: entero }),
});
const estadoSii = z.enum(['sin_registrar', ...ESTADOS_REGISTRO_FISCAL]);
export const estadoSiiDtoSchema = z.object({
  periodo: z.string(),
  aplica: z.boolean(),
  resumen: z.record(z.number().int()),
  fueraDePlazo: z.number().int(),
  cuadre: z.object({
    emitidas: parCuadre,
    recibidas: parCuadre,
    cuadra: z.boolean(),
  }),
  facturas: z.array(
    z.object({
      facturaId: uuid,
      numero: z.string(),
      libro: z.enum(['emitidas', 'recibidas']),
      fechaIva: fecha,
      limite: fecha,
      estado: estadoSii,
      intentos: z.number().int(),
      remitidoEl: fecha.nullable(),
      csv: z.string().nullable(),
      respuesta: z.string().nullable(),
      incidencia: z.literal('SII_DEADLINE_EXCEEDED').nullable(),
    }),
  ),
});
export type EstadoSiiDto = z.infer<typeof estadoSiiDtoSchema>;

export const conciliacionFiscalDtoSchema = z
  .object({
    ...rango,
    filas: z.array(
      z.object({
        cuenta: z.string(),
        fiscalCentimos: entero,
        contableCentimos: entero,
        diferenciaCentimos: entero,
      }),
    ),
    cuadra: z.boolean(),
  })
  .refine(
    (c) => c.cuadra === c.filas.every((f) => f.diferenciaCentimos === '0'),
    'El cuadre contradice sus diferencias',
  );
export type ConciliacionFiscalDto = z.infer<typeof conciliacionFiscalDtoSchema>;

/* ───────────────────────── borradores y declaraciones ───────────────────── */

const baseCuota = z.object({ baseCentimos: entero, cuotaCentimos: entero });
const deduccion = baseCuota.extend({ deducibleCentimos: entero });
const operacionesIva = {
  devengado: z.object({
    porTipo: z.array(baseCuota.extend({ tipoBps: entero })),
    intracomunitarias: baseCuota,
    isp: baseCuota,
    rectificaciones: baseCuota,
    totalCentimos: entero,
  }),
  deducible: z.object({
    corrientes: deduccion,
    inversion: deduccion,
    intracomunitariasCorrientes: deduccion,
    intracomunitariasInversion: deduccion,
    rectificaciones: deduccion,
    soportadoCentimos: entero,
    regularizacionProrrataCentimos: entero,
    totalCentimos: entero,
  }),
  informativas: z.object({
    entregasIntracomunitarias: entero,
    noSujetas: entero,
    ispEmitidas: entero,
    exentas: entero,
  }),
  contable: z.object({ cuota477Centimos: entero, cuota472Centimos: entero }),
  resultadoPrevioCentimos: entero,
};
const grupoRetencion = z.object({
  clave: z.string(),
  perceptores: z.number().int(),
  baseCentimos: entero,
  retencionCentimos: entero,
});
const tercero = {
  terceroId: uuid,
  nif: z.string().nullable(),
  nombre: z.string(),
};
const cabecera = {
  ...rango,
  regimen: z.object({
    version,
    regimen: z.enum(REGIMENES_IVA),
    sii: z.boolean(),
    prorrataBps: entero,
    norma: z.string(),
  }),
  avisos: z.array(z.string()),
};

/** Borrador de cualquier modelo. El detalle por factura se lee en los libros. */
export const borradorFiscalDtoSchema = z.discriminatedUnion('modelo', [
  z.object({
    modelo: z.literal('303'),
    ...cabecera,
    datos: z.object({
      ...operacionesIva,
      compensacion: z.object({
        pendienteCentimos: entero,
        aplicadaCentimos: entero,
        siguienteCentimos: entero,
      }),
      resultado: z.object({
        ingresarCentimos: entero,
        compensarCentimos: entero,
        devolverCentimos: entero,
      }),
      casillas: z.array(
        z.object({
          casilla: z.string().nullable(),
          concepto: z.string(),
          importeCentimos: entero,
        }),
      ),
    }),
  }),
  z.object({
    modelo: z.literal('390'),
    ...cabecera,
    datos: z.object({
      ...operacionesIva,
      periodos: z.array(z.string()),
      ingresadoCentimos: entero,
      devueltoCentimos: entero,
      pendienteFinalCentimos: entero,
    }),
  }),
  z.object({
    modelo: z.literal('347'),
    ...cabecera,
    datos: z.object({
      operaciones: z.array(
        z.object({
          clave: z.enum(['A', 'B']),
          ...tercero,
          trimestresCentimos: z.array(entero).length(4),
          totalCentimos: entero,
        }),
      ),
    }),
  }),
  z.object({
    modelo: z.literal('349'),
    ...cabecera,
    datos: z.object({
      operaciones: z.array(
        z.object({
          clave: z.enum(['E', 'A', 'S', 'I']),
          ...tercero,
          baseCentimos: entero,
        }),
      ),
    }),
  }),
  z.object({
    modelo: z.enum(['111', '115', '123']),
    ...cabecera,
    datos: z.object({
      grupos: z.array(grupoRetencion),
      baseCentimos: entero,
      ingresarCentimos: entero,
    }),
  }),
  z.object({
    modelo: z.enum(['190', '180', '193']),
    ...cabecera,
    datos: z.object({
      perceptores: z.array(
        z.object({
          clave: z.string(),
          terceroId: uuid,
          nif: z.string().nullable(),
          nombre: z.string().nullable(),
          baseCentimos: entero,
          retencionCentimos: entero,
        }),
      ),
      sinPerceptor: z.array(grupoRetencion),
      baseCentimos: entero,
      retencionCentimos: entero,
      declaradoCentimos: entero,
    }),
  }),
]);
export type BorradorFiscalDto = z.infer<typeof borradorFiscalDtoSchema>;

const camposDeclaracion = z.object({
  id: uuid,
  modelo,
  ...rango,
  secuencia: z.number().int().positive(),
  rectificaId: uuid.nullable(),
  estado: z.enum(ESTADOS_DECLARACION),
  huella: z.string().nullable(),
  importeCentimos: entero.nullable(),
  motivoReapertura: z.string().nullable(),
  motivoDescuadre: z.string().nullable(),
  cerradoPor: uuid.nullable(),
  cerradoEn: z.string().nullable(),
  asientoLiquidacionId: uuid.nullable(),
  presentadoPor: uuid.nullable(),
  fechaPresentacion: fecha.nullable(),
  justificante: z.string().nullable(),
  asientoPagoId: uuid.nullable(),
  version,
});
const estadoCoherente = (d: z.infer<typeof camposDeclaracion>) =>
  (d.estado === 'borrador') === (d.huella === null) &&
  (d.estado === 'presentado') === (d.presentadoPor !== null);
const INCOHERENTE = 'El estado de la declaración contradice sus datos';

export const declaracionFiscalDtoSchema = camposDeclaracion.refine(
  estadoCoherente,
  INCOHERENTE,
);
export type DeclaracionFiscalDto = z.infer<typeof declaracionFiscalDtoSchema>;

export const modeloFiscalDtoSchema = z.object({
  huella: z.string(),
  borrador: borradorFiscalDtoSchema,
  declaraciones: z.array(declaracionFiscalDtoSchema),
});
export type ModeloFiscalDto = z.infer<typeof modeloFiscalDtoSchema>;

/** Respuesta de la API: contenido exacto, en texto, al que se aplica la huella. */
export const declaracionCongeladaDtoSchema = camposDeclaracion
  .extend({ contenido: z.string().nullable() })
  .refine(estadoCoherente, INCOHERENTE);
/** La misma declaración con su contenido ya leído, para mostrarla. */
export const declaracionConBorradorDtoSchema = camposDeclaracion.extend({
  borrador: borradorFiscalDtoSchema.nullable(),
});
export type DeclaracionConBorradorDto = z.infer<
  typeof declaracionConBorradorDtoSchema
>;

export function leerCongelada(datos: unknown): DeclaracionConBorradorDto {
  const { contenido, ...d } = declaracionCongeladaDtoSchema.parse(datos);
  return {
    ...d,
    borrador:
      contenido === null
        ? null
        : borradorFiscalDtoSchema.parse(JSON.parse(contenido)),
  };
}
