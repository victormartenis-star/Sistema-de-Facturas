import { z } from 'zod';
import type { CuentasAnualesDto } from './aplicacion-resultado';
import {
  AJUSTE_AUDITORIA_TRANSITIONS,
  CODIGOS_NOTA,
  CONFIRMACION_TRANSITIONS,
  CUENTA_ANUAL_TRANSITIONS,
  IMPEDIMENTOS_FORMULACION,
  MODELOS_CUENTAS,
  SOLICITUD_AUDITORIA_TRANSITIONS,
  TIPOS_CONFIRMACION,
  TIPOS_SOLICITUD_AUDITORIA,
} from './fase64';

// Respuestas de la Fase 64. Los importes llegan en céntimos, como texto
// entero. Un nulo es ausencia de dato, no un cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const uuid = z.string().uuid();
const version = z.number().int().positive();
const fecha = z.string().date();
const anio = z.number().int();
const huella = z.string().regex(/^[0-9a-f]{64}$/);
const modelo = z.enum(MODELOS_CUENTAS);
const codigoNota = z.enum(CODIGOS_NOTA);
const estadosDe = <E extends string>(t: Record<E, unknown>) =>
  z.enum(Object.keys(t) as [E, ...E[]]);

/* ───────────────────────────── cuentas anuales ───────────────────────────── */

const paso = z.object({ fecha, por: uuid, en: z.string() });
export const cuentaAnualDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  edicion: z.number().int(),
  modelo,
  motivoModelo: z.string().nullable(),
  estado: estadosDe(CUENTA_ANUAL_TRANSITIONS),
  cierreId: uuid.nullable(),
  huella: huella.nullable(),
  creadaPor: uuid,
  creadaEn: z.string(),
  formulacion: paso.nullable(),
  aprobacion: paso
    .extend({ documentoId: uuid, documentoHash: huella, firmaId: uuid })
    .nullable(),
  deposito: paso
    .extend({
      referencia: z.string(),
      documentoId: uuid,
      documentoHash: huella,
    })
    .nullable(),
  motivo: z.string().nullable(),
  version,
});
export type CuentaAnualDto = z.infer<typeof cuentaAnualDtoSchema>;

// Los estados contables ya tienen su contrato en `CuentasAnualesDto`.
const estados = z.custom<CuentasAnualesDto>(
  (v) => typeof v === 'object' && v !== null && 'balance' in v,
);
const nota = z.object({
  codigo: codigoNota,
  titulo: z.string(),
  texto: z.string(),
  /** Cifras calculadas del ERP; nulo si la nota es solo texto. */
  datos: z.unknown(),
});
export type NotaCuentasDto = z.infer<typeof nota>;

export const cuentasFormuladasDtoSchema = z.object({
  ejercicio: anio,
  modeloPropuesto: modelo.nullable(),
  ediciones: z.array(cuentaAnualDtoSchema),
  formulada: cuentaAnualDtoSchema
    .extend({
      contenido: z.object({
        version: z.literal('erp-dintel/cuentas-formuladas@1'),
        ejercicio: anio,
        edicion: z.number().int(),
        modelo,
        cierreId: uuid,
        estados,
        notas: z.array(nota),
      }),
      integra: z.boolean(),
      vigente: z.boolean(),
    })
    .nullable(),
  borrador: cuentaAnualDtoSchema
    .extend({
      estados,
      notas: z.array(nota.extend({ version: version.nullable() })),
      impedimentos: z.array(
        z.object({
          codigo: z.enum(IMPEDIMENTOS_FORMULACION),
          notas: z.array(codigoNota).optional(),
        }),
      ),
      avisos: z.array(z.string()),
    })
    .nullable(),
});
export type CuentasFormuladasDto = z.infer<typeof cuentasFormuladasDtoSchema>;

export const notaEditadaDtoSchema = z.object({
  id: uuid,
  codigo: codigoNota,
  texto: z.string(),
  actualizadaPor: uuid,
  actualizadaEn: z.string(),
  version,
  versionCuentas: version,
});

export const depositoCuentasDtoSchema = z.object({
  cuentas: cuentaAnualDtoSchema,
  formatoOficial: z.literal(false),
  archivos: z.array(
    z.object({ nombre: z.string(), contenido: z.string(), sha256: huella }),
  ),
  huella,
});
export type DepositoCuentasDto = z.infer<typeof depositoCuentasDtoSchema>;

export const transicionLibroDtoSchema = z.object({
  ejercicio: anio,
  puntos: z.array(
    z.object({ codigo: z.string(), cumple: z.boolean().nullable() }),
  ),
  listo: z.boolean(),
});

/* ───────────────────────────── auditoría externa ───────────────────────────── */

export const solicitudAuditoriaDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  tipo: z.enum(TIPOS_SOLICITUD_AUDITORIA),
  descripcion: z.string(),
  vencimiento: fecha,
  responsableId: uuid.nullable(),
  estado: estadosDe(SOLICITUD_AUDITORIA_TRANSITIONS),
  entrega: z
    .object({
      por: uuid,
      en: z.string(),
      documentoId: uuid.nullable(),
      huella,
    })
    .nullable(),
  motivo: z.string().nullable(),
  creadaPor: uuid,
  version,
});
export type SolicitudAuditoriaDto = z.infer<typeof solicitudAuditoriaDtoSchema>;
export const solicitudesAuditoriaDtoSchema = z.object({
  ejercicio: anio,
  solicitudes: z.array(solicitudAuditoriaDtoSchema),
});
export const entregaAuditoriaDtoSchema = z.object({
  solicitud: solicitudAuditoriaDtoSchema,
  /** Extracto congelado del ERP; nulo si se entregó un documento. */
  contenido: z
    .object({
      version: z.literal('erp-dintel/extracto-auditoria@1'),
      tipo: z.enum(TIPOS_SOLICITUD_AUDITORIA),
      ejercicio: anio,
      corte: fecha,
      datos: z.unknown(),
    })
    .nullable(),
  integra: z.boolean().nullable(),
});

export const muestraAuditoriaDtoSchema = z.object({
  ejercicio: anio,
  poblacion: z.string(),
  tamano: z.number().int(),
  semilla: z.string(),
  totalPoblacion: z.number().int(),
  importePoblacionCentimos: entero,
  huellaPoblacion: huella,
  elementos: z.array(
    z.object({
      id: uuid,
      numero: z.string(),
      fecha,
      importeCentimos: entero,
    }),
  ),
});
export type MuestraAuditoriaDto = z.infer<typeof muestraAuditoriaDtoSchema>;

export const confirmacionSaldoDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  corte: fecha,
  tipo: z.enum(TIPOS_CONFIRMACION),
  terceroId: uuid.nullable(),
  cuentaBancariaId: uuid.nullable(),
  destinatario: z.string(),
  librosCentimos: entero.nullable(),
  confirmadoCentimos: entero.nullable(),
  partidas: z.array(
    z.object({ concepto: z.string(), importeCentimos: entero }),
  ),
  diferencia: z
    .object({
      diferenciaCentimos: entero,
      explicadaCentimos: entero,
      sinExplicarCentimos: entero,
      conforme: z.boolean(),
      conciliada: z.boolean(),
    })
    .nullable(),
  estado: estadosDe(CONFIRMACION_TRANSITIONS),
  enviada: fecha.nullable(),
  respondida: fecha.nullable(),
  documentoId: uuid.nullable(),
  documentoHash: huella.nullable(),
  motivo: z.string().nullable(),
  version,
});
const confirmacionConCarta = confirmacionSaldoDtoSchema.extend({
  carta: z.string(),
});
export type ConfirmacionSaldoDto = z.infer<typeof confirmacionConCarta>;
export const confirmacionesSaldoDtoSchema = z.object({
  ejercicio: anio,
  confirmaciones: z.array(confirmacionConCarta),
});

export const ajusteAuditoriaDtoSchema = z.object({
  id: uuid,
  ejercicio: anio,
  tipo: z.enum(['ajuste', 'reclasificacion']),
  descripcion: z.string(),
  referencia: z.string(),
  lineas: z.array(
    z.object({
      cuenta: z.string(),
      debeCentimos: entero,
      haberCentimos: entero,
      obraId: uuid.nullable(),
    }),
  ),
  efectoResultadoCentimos: entero,
  estado: estadosDe(AJUSTE_AUDITORIA_TRANSITIONS),
  propuestoPor: uuid,
  decididoPor: uuid.nullable(),
  decididoEn: z.string().nullable(),
  asientoId: uuid.nullable(),
  contabilizadoPor: uuid.nullable(),
  motivo: z.string().nullable(),
  version,
});
export type AjusteAuditoriaDto = z.infer<typeof ajusteAuditoriaDtoSchema>;
export const ajustesAuditoriaDtoSchema = z.object({
  ejercicio: anio,
  ajustes: z.array(ajusteAuditoriaDtoSchema),
});

export const ejerciciosAuditorDtoSchema = z.object({
  ejercicios: z.array(z.object({ ejercicio: anio, hasta: fecha })),
});
export const accesoAuditorDtoSchema = z.object({
  id: uuid,
  usuarioId: uuid,
  ejercicio: anio,
  hasta: fecha,
  revocado: z
    .object({ en: z.string(), por: uuid, motivo: z.string() })
    .nullable(),
  version,
});
export type AccesoAuditorDto = z.infer<typeof accesoAuditorDtoSchema>;
export const accesosAuditorDtoSchema = z.object({
  accesos: z.array(accesoAuditorDtoSchema),
});
