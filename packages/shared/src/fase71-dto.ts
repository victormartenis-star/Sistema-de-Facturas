import { z } from 'zod';
import {
  ESTADOS_COLOCACION,
  GRUPOS_CIERRE_FINANCIERO,
  METRICAS_COVENANT,
  RESULTADOS_COVENANT,
  TIPOS_COLOCACION,
  TIPOS_POSICION,
} from './fase71';

// Contratos de salida de la Fase 71: céntimos y cocientes como texto entero
// (sin flotantes), fechas ISO e instantes con zona.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const id = z.string().uuid();
const fecha = z.string().date();
const instante = z.string().datetime({ offset: true });
const mes = z.string().regex(/^\d{4}-\d{2}$/);
const texto = z.string();
const version = z.number().int().positive();
const pb = z.number().int();

const posicionPoolDtoSchema = z.object({
  posicionId: id.nullable(),
  origenId: id.nullable(),
  tipo: z.enum(TIPOS_POSICION),
  entidad: texto,
  codigoEntidad: texto.nullable(),
  referencia: texto,
  limiteCentimos: entero.nullable(),
  dispuestoCentimos: entero,
  disponibleCentimos: entero,
  cortoPlazoCentimos: entero,
  largoPlazoCentimos: entero,
  saldoCentimos: entero.nullable(),
  fechaInicio: fecha.nullable(),
  fechaVencimiento: fecha.nullable(),
  tipoInteresPb: pb.nullable(),
  costeAnualCentimos: entero.nullable(),
  costeEfectivoPb: entero.nullable(),
  fechaDispuesto: fecha.nullable(),
  version: version.nullable(),
});
export type PosicionPoolDto = z.infer<typeof posicionPoolDtoSchema>;

export const poolBancarioDtoSchema = z.object({
  fecha,
  totales: z.object({
    dispuestoCentimos: entero,
    avalesCentimos: entero,
    disponibleCentimos: entero,
    disponibleAvalesCentimos: entero,
    saldoCuentasCentimos: entero,
  }),
  entidades: z.array(
    z.object({
      entidad: texto,
      limiteCentimos: entero,
      dispuestoCentimos: entero,
      avalesCentimos: entero,
      disponibleCentimos: entero,
      costeAnualLineasCentimos: entero,
    }),
  ),
  posiciones: z.array(posicionPoolDtoSchema),
  cuadre: z.array(
    z.object({
      grupo: texto,
      poolCentimos: entero,
      mayorCentimos: entero,
      diferenciaCentimos: entero,
    }),
  ),
  cuadra: z.boolean(),
});

export const posicionBancariaDtoSchema = z.object({
  id,
  tipo: z.enum(TIPOS_POSICION),
  referencia: texto,
  entidad: texto,
  codigoEntidad: texto.nullable(),
  origenId: id.nullable(),
  limiteCentimos: entero.nullable(),
  dispuestoCentimos: entero.nullable(),
  fechaDispuesto: fecha.nullable(),
  tipoInteresPb: pb.nullable(),
  fechaInicio: fecha.nullable(),
  fechaVencimiento: fecha.nullable(),
  plazoMeses: z.number().int().nullable(),
  cuotaCentimos: entero.nullable(),
  comisionAperturaPb: pb,
  gastosEstudioCentimos: entero,
  comisionNoDisposicionPb: pb,
  estado: z.enum(['activa', 'cancelada']),
  canceladaEn: fecha.nullable(),
  motivoCancelacion: texto.nullable(),
  creadaPor: id,
  creadaEn: instante,
  version,
});
export const posicionDetalleDtoSchema = posicionBancariaDtoSchema.extend({
  prestamo: z
    .object({
      fecha,
      capitalVivoCentimos: entero,
      cortoPlazoCentimos: entero,
      largoPlazoCentimos: entero,
      interesesDevengadosCentimos: entero,
      costeEfectivoPb: entero,
      cuadro: z.array(
        z.object({
          numero: z.number().int(),
          tipo: z.literal('cuota'),
          fecha,
          importe: entero,
          intereses: entero,
          capital: entero,
          pendiente: entero,
        }),
      ),
    })
    .nullable(),
});

export const pruebaCovenantDtoSchema = z.object({
  id,
  covenantId: id,
  secuencia: z.number().int(),
  fecha,
  origen: z.enum(['cierre', 'manual']),
  umbral: entero,
  numeradorCentimos: entero.nullable(),
  denominadorCentimos: entero.nullable(),
  /** Pb del cociente, o céntimos en `fondos_propios`. */
  valor: entero.nullable(),
  holguraPb: entero.nullable(),
  resultado: z.enum(RESULTADOS_COVENANT),
  motivo: texto.nullable(),
  creadaEn: instante,
});
export const covenantDtoSchema = z.object({
  id,
  nombre: texto,
  entidad: texto,
  posicionId: id.nullable(),
  metrica: z.enum(METRICAS_COVENANT),
  umbral: entero,
  ebitdaRecurrente: z.boolean(),
  fechaInicio: fecha,
  fechaFin: fecha.nullable(),
  estado: z.enum(['vigente', 'baja']),
  motivoBaja: texto.nullable(),
  creadoPor: id,
  creadoEn: instante,
  version,
});
export const covenantsDtoSchema = z.array(
  covenantDtoSchema.extend({
    ultimaPrueba: pruebaCovenantDtoSchema.nullable(),
    mesesSinEvaluar: z.array(fecha),
  }),
);
export type CovenantListaDto = z.infer<typeof covenantsDtoSchema>[number];
export const covenantHistorialDtoSchema = covenantDtoSchema.extend({
  pruebas: z.array(pruebaCovenantDtoSchema),
});
export const evaluacionCovenantsDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  pruebas: z.array(pruebaCovenantDtoSchema),
});
export const proyeccionCovenantsDtoSchema = z.object({
  plan: z
    .object({
      id,
      codigo: texto,
      escenario: texto,
      mesInicio: mes,
      meses: z.number().int(),
    })
    .nullable(),
  covenants: z.array(
    z.object({
      id,
      nombre: texto,
      entidad: texto,
      metrica: z.enum(METRICAS_COVENANT),
      umbral: entero,
      meses: z.array(
        z.object({
          mes,
          valor: entero.nullable(),
          holguraPb: entero.nullable(),
          resultado: z.enum(RESULTADOS_COVENANT),
        }),
      ),
    }),
  ),
});

export const informesCirbeDtoSchema = z.array(
  z.object({
    id,
    fecha,
    fichero: texto.nullable(),
    lineas: z.number().int(),
    importadoPor: id,
    importadoEn: instante,
  }),
);
export const conciliacionCirbeDtoSchema = z.object({
  id,
  fecha,
  fichero: texto.nullable(),
  toleranciaCentimos: entero,
  importadoPor: id,
  importadoEn: instante,
  cuadra: z.boolean(),
  lineas: z.array(
    z.object({
      entidad: texto,
      codigoEntidad: texto.nullable(),
      clase: z.enum(['financiero', 'avales']),
      dispuestoPoolCentimos: entero,
      dispuestoCirbeCentimos: entero,
      diferenciaDispuestoCentimos: entero,
      disponiblePoolCentimos: entero,
      disponibleCirbeCentimos: entero,
      diferenciaDisponibleCentimos: entero,
      cuadra: z.boolean(),
    }),
  ),
});

export const cierreFinancieroDtoSchema = z.object({
  fecha,
  grupos: z.array(
    z.object({
      grupo: z.enum(GRUPOS_CIERRE_FINANCIERO),
      cortoCuadroCentimos: entero,
      largoCuadroCentimos: entero,
      cortoMayorCentimos: entero,
      largoMayorCentimos: entero,
      diferenciaCentimos: entero,
      cuadra: z.boolean(),
      traspasoCentimos: entero,
    }),
  ),
  devengo: z.object({
    interesesDeudaCentimos: entero,
    ajusteDeudaCentimos: entero,
    interesesColocacionesCentimos: entero,
    ajusteColocacionesCentimos: entero,
  }),
  apuntes: z.array(
    z.object({ cuenta: texto, debeCentimos: entero, haberCentimos: entero }),
  ),
  asientoId: id.nullable(),
});

export const colocacionDtoSchema = z.object({
  id,
  referencia: texto,
  tipo: z.enum(TIPOS_COLOCACION),
  entidad: texto,
  principalCentimos: entero,
  tipoInteresPb: pb,
  fechaInicio: fecha,
  fechaVencimiento: fecha,
  notas: texto.nullable(),
  estado: z.enum(ESTADOS_COLOCACION),
  dias: z.number().int(),
  interesesEsperadosCentimos: entero,
  interesesDevengadosCentimos: entero,
  propuestaPor: id,
  propuestaEn: instante,
  revisadaPor: id.nullable(),
  revisadaEn: instante.nullable(),
  motivoRevision: texto.nullable(),
  asientoId: id.nullable(),
  liquidadaEn: fecha.nullable(),
  interesesCentimos: entero.nullable(),
  retencionCentimos: entero.nullable(),
  asientoLiquidacionId: id.nullable(),
  motivoAnulacion: texto.nullable(),
  version,
});
export type ColocacionDto = z.infer<typeof colocacionDtoSchema>;
export const colocacionesDtoSchema = z.array(colocacionDtoSchema);
export const excedentesDtoSchema = z.object({
  fecha,
  cajaCentimos: entero,
  colchonCentimos: entero,
  excedenteCentimos: entero,
  colocadoCentimos: entero,
  rendimientoMedioPb: entero.nullable(),
  colocaciones: colocacionesDtoSchema,
  prontoPago: z.array(
    z.object({
      ofertaId: id,
      tercero: texto,
      factura: texto,
      nominalCentimos: entero,
      rentabilidadAnualPb: entero,
    }),
  ),
});

export const TIPOS_ALERTA_BANCOS = [
  'covenant_en_riesgo',
  'covenant_sin_evaluar',
  'linea_vence',
  'cirbe_descuadrada',
] as const;
export const alertasBancosDtoSchema = z.object({
  fecha,
  alertas: z.array(
    z.object({
      tipo: z.enum(TIPOS_ALERTA_BANCOS),
      prioridad: z.enum(['alta', 'media']),
      referenciaId: id.nullable(),
      mensaje: texto,
    }),
  ),
});

export const packBancarioDtoSchema = z.object({
  empresa: z.object({ nombre: texto, nif: texto, moneda: texto }),
  fecha,
  estados: z.object({
    cobertura: z.enum(['completa', 'parcial', 'sin_datos']),
    aperturaPendiente: z.boolean().nullable(),
    masas: z.object({
      activoCorrienteCentimos: entero,
      pasivoCorrienteCentimos: entero,
      efectivoCentimos: entero,
      existenciasCentimos: entero,
      activoNoCorrienteCentimos: entero,
      pasivoNoCorrienteCentimos: entero,
      patrimonioNetoCentimos: entero,
      deudaFinancieraCentimos: entero,
      clientesCentimos: entero,
      proveedoresCentimos: entero,
    }),
    resultadosEjercicio: z
      .object({
        ebitdaCentimos: entero,
        gastosFinancierosCentimos: entero,
        aprovisionamientosCentimos: entero,
        ventasCentimos: entero,
      })
      .nullable(),
    liquidez: z
      .object({
        fondoManiobraCentimos: entero,
        liquidezGeneralBps: entero.nullable(),
        pruebaAcidaBps: entero.nullable(),
        tesoreriaBps: entero.nullable(),
        alertaLiquidez: z.boolean().nullable(),
      })
      .nullable(),
    solvencia: z
      .object({
        endeudamientoBps: entero.nullable(),
        autonomiaBps: entero.nullable(),
        calidadDeudaBps: entero.nullable(),
        deudaFinancieraBrutaCentimos: entero,
        posicionFinancieraNetaCentimos: entero,
        dfnEbitdaBps: entero.nullable(),
        coberturaInteresesBps: entero.nullable(),
      })
      .nullable(),
  }),
  pool: poolBancarioDtoSchema,
  covenants: covenantsDtoSchema,
  cirbe: conciliacionCirbeDtoSchema.nullable(),
  cartera: z.object({
    pendienteCentimos: entero,
    obras: z.array(
      z.object({
        obraId: id,
        codigo: texto,
        nombre: texto,
        contratadoCentimos: entero,
        facturadoCentimos: entero,
        pendienteCentimos: entero,
      }),
    ),
  }),
});
