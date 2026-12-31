import { z } from 'zod';
import { type Transiciones, puedeTransitar } from './maquina-estados';
import {
  FACTURAE_REASON_CODES,
  facturaeReasonCodeErrors,
} from './facturae-reason';
import type { VerifactuStatus } from './verifactu';

/** Resultado de validar el Facturae generado contra el XSD oficial (null = no evaluado). */
export const FACTURAE_XSD_STATUSES = ['valido', 'no_valido'] as const;
export type FacturaeXsdStatus = (typeof FACTURAE_XSD_STATUSES)[number];

/**
 * Facturas de compra y de venta con:
 * - Imputación analítica por línea (obra + partida + categoría).
 * - Retención por garantía (% configurable, cobro/pago diferido).
 * - Inversión del sujeto pasivo (ISP): IVA 0 + leyenda legal obligatoria.
 * - Matching con albaranes validados (facturas de compra).
 */

export const INVOICE_KINDS = ['compra', 'venta'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = {
  compra: 'Compra',
  venta: 'Venta',
};

export const INVOICE_STATUSES = [
  'borrador',
  'aprobada',
  'pagada',
  'rectificada',
  'anulada',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  borrador: 'Borrador',
  aprobada: 'Aprobada',
  pagada: 'Pagada',
  rectificada: 'Rectificada',
  anulada: 'Anulada',
};

/**
 * Transiciones de la factura.
 * - borrador → aprobada (`aprobar`) | anulada (`anular`).
 * - aprobada → pagada (último vencimiento liquidado) | rectificada (al aprobar
 *   una rectificativa total) | anulada (ver `invoiceCancelBlockReason`).
 * - pagada → aprobada: solo sistema, cuando tesorería reabre un vencimiento;
 *   pagada → rectificada: al aprobar una rectificativa total.
 * - rectificada y anulada son terminales.
 */
export const INVOICE_TRANSITIONS: Transiciones<InvoiceStatus> = {
  borrador: ['aprobada', 'anulada'],
  aprobada: ['pagada', 'rectificada', 'anulada'],
  pagada: ['aprobada', 'rectificada'],
  rectificada: [],
  anulada: [],
};

export const RECTIFICATION_KINDS = ['total', 'diferencias'] as const;
export type RectificationKind = (typeof RECTIFICATION_KINDS)[number];

export const RECTIFICATION_KIND_LABELS: Record<RectificationKind, string> = {
  total: 'Total',
  diferencias: 'Por diferencias',
};

/**
 * Motivo oficial de la rectificación (Facturae/VeriFactu). Solo se modela
 * internamente: no se envía a ningún sistema externo todavía.
 * R1 error fundado en derecho; R2 concurso del destinatario; R3 créditos
 * incobrables; R4 resto.
 */
export const RECTIFICATION_MOTIVES = ['R1', 'R2', 'R3', 'R4'] as const;
export type RectificationMotive = (typeof RECTIFICATION_MOTIVES)[number];

export const RECTIFICATION_MOTIVE_LABELS: Record<RectificationMotive, string> =
  {
    R1: 'R1 - Error fundado en derecho',
    R2: 'R2 - Concurso del destinatario',
    R3: 'R3 - Créditos incobrables',
    R4: 'R4 - Resto de causas',
  };

/**
 * Tipo oficial de rectificativa: S sustitución, I diferencias. Es un concepto
 * distinto de `RectificationKind` (total/diferencias) y no se deriva de él.
 */
export const RECTIFICATION_TYPES = ['S', 'I'] as const;
export type RectificationType = (typeof RECTIFICATION_TYPES)[number];

export const RECTIFICATION_TYPE_LABELS: Record<RectificationType, string> = {
  S: 'Sustitución',
  I: 'Diferencias',
};

/**
 * Coherencia interna de motivo y tipo oficiales. Devuelve la lista de errores
 * (vacía si es válida). `esRectificativa = false` exige que no vengan.
 * Regla de negocio: rectificativa total ⇔ tipo 'S' (sustitución); por
 * diferencias ⇔ tipo 'I'. Cualquier otra combinación es incoherente.
 */
export function rectificationClassificationErrors(i: {
  esRectificativa: boolean;
  clase?: RectificationKind | null;
  motive?: string | null;
  type?: string | null;
}): string[] {
  const errors: string[] = [];
  const hasMotive = i.motive !== undefined && i.motive !== null;
  const hasType = i.type !== undefined && i.type !== null;
  if (!i.esRectificativa) {
    if (hasMotive || hasType) {
      errors.push(
        'El motivo y el tipo de rectificación solo se aceptan en facturas rectificativas',
      );
    }
    return errors;
  }
  if (!hasMotive) {
    errors.push('El motivo de rectificación (R1-R4) es obligatorio');
  } else if (
    !(RECTIFICATION_MOTIVES as readonly string[]).includes(i.motive as string)
  ) {
    errors.push('Motivo de rectificación no válido: use R1, R2, R3 o R4');
  }
  if (!hasType) {
    errors.push('El tipo de rectificación (S o I) es obligatorio');
  } else if (
    !(RECTIFICATION_TYPES as readonly string[]).includes(i.type as string)
  ) {
    errors.push('Tipo de rectificación no válido: use S o I');
  } else if (i.type === 'S' && i.clase !== 'total') {
    errors.push(
      "El tipo 'S' (sustitución) exige una rectificativa total: para diferencias use el tipo 'I'",
    );
  } else if (i.type === 'I' && i.clase !== 'diferencias') {
    errors.push(
      "El tipo 'I' (diferencias) exige una rectificativa por diferencias: para total use el tipo 'S'",
    );
  }
  return errors;
}

/**
 * ¿Se puede rectificar? `null` si sí; si no, el motivo para el 409.
 * Solo se rectifica una factura aprobada o pagada. Una rectificativa no se
 * rectifica en total (se emitiría otra por diferencias).
 */
export function invoiceRectifyBlockReason(
  i: { status: InvoiceStatus; isRectification: boolean },
  clase: RectificationKind,
): string | null {
  if (i.status === 'rectificada') {
    return 'La factura ya está rectificada';
  }
  if (i.status !== 'aprobada' && i.status !== 'pagada') {
    return 'Solo se rectifican facturas aprobadas o pagadas';
  }
  if (i.isRectification && clase === 'total') {
    return 'Una factura rectificativa no se rectifica en total: emite otra rectificativa por diferencias';
  }
  return null;
}

export function canTransitionInvoice(
  from: InvoiceStatus,
  to: InvoiceStatus,
): boolean {
  return puedeTransitar(INVOICE_TRANSITIONS, from, to);
}

/** Editar y borrar: solo en borrador. */
export function canEditInvoice(status: InvoiceStatus): boolean {
  return status === 'borrador';
}
export function canDeleteInvoice(status: InvoiceStatus): boolean {
  return status === 'borrador';
}

/**
 * ¿Se puede anular? `null` si sí; si no, el motivo para el 409.
 * - Borrador: siempre.
 * - Venta aprobada: no. Una factura de venta emitida se corrige con rectificativa
 *   (art. 15 RD 1619/2012).
 * - Compra aprobada: sí, solo sin vencimientos pagados (el motivo se exige en la API).
 * - Pagada o anulada: no.
 */
export function invoiceCancelBlockReason(i: {
  kind: InvoiceKind;
  status: InvoiceStatus;
  hasPaidMilestones: boolean;
}): string | null {
  if (i.status === 'borrador') return null;
  if (i.status === 'anulada') return 'La factura ya está anulada';
  if (i.status === 'pagada') {
    return 'No se puede anular una factura pagada: reabre antes el vencimiento o registra una rectificativa';
  }
  if (i.kind === 'venta') {
    return 'Una factura de venta emitida no se anula: se corrige con una factura rectificativa';
  }
  if (i.hasPaidMilestones) {
    return 'No se puede anular una factura con vencimientos pagados';
  }
  return null;
}

/** Motivo de anulación; la API lo exige fuera de borrador. */
export const invoiceCancelSchema = z.object({
  motivo: z.string().trim().min(5).max(500).optional(),
});
export type InvoiceCancelInput = z.input<typeof invoiceCancelSchema>;

/**
 * Estado que le corresponde a la factura según sus vencimientos; `null` si no
 * debe tocarse (borrador, anulada).
 */
export function invoiceStatusFromMilestones(
  current: InvoiceStatus,
  hayPrevistos: boolean,
): InvoiceStatus | null {
  if (current !== 'aprobada' && current !== 'pagada') return null;
  return hayPrevistos ? 'aprobada' : 'pagada';
}

/** Leyenda legal obligatoria cuando se aplica inversión del sujeto pasivo. */
export const ISP_LEGEND =
  'Operación con inversión del sujeto pasivo conforme al art. 84.Uno.2º.f) de la Ley 37/1992 del IVA.';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/**
 * Fracción del reparto multi-centro de una línea de compra sin obra (Fase
 * 24): por importe exacto (con el signo de la línea) o por porcentaje con
 * hasta 4 decimales; todas las fracciones de una línea en la misma modalidad.
 */
export const repartoCentroLineaSchema = z.object({
  costCenterId: z.string().uuid('Centro de coste no válido'),
  importe: z
    .number()
    .finite()
    .min(-999_999_999_999.99)
    .max(999_999_999_999.99)
    .refine(
      (n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6,
      'Como máximo dos decimales',
    )
    .nullish(),
  pct: z
    .number()
    .finite()
    .positive()
    .max(100)
    .refine(
      (n) => Math.abs(Math.round(n * 10_000) - n * 10_000) < 1e-6,
      'Como máximo cuatro decimales',
    )
    .nullish(),
});
export const repartoCentrosLineaSchema = z
  .array(repartoCentroLineaSchema)
  .min(2, 'El reparto multi-centro tiene al menos dos centros')
  .max(50);
export type RepartoCentroLineaInput = z.input<typeof repartoCentroLineaSchema>;

export const invoiceLineSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1, 'La descripción es obligatoria')
    .max(300, 'Máximo 300 caracteres'),
  baseAmount: z
    .number({ invalid_type_error: 'Debe ser un número' })
    .max(999_999_999_999.99),
  vatPct: z
    .number({ invalid_type_error: 'Debe ser un número' })
    .min(0)
    .max(100)
    .default(21),
  projectId: z.string().uuid('Obra no válida').nullish(),
  phaseId: z.string().uuid('Partida no válida').nullish(),
  categoryId: z.string().uuid('Categoría no válida').nullish(),
  /**
   * Centro de coste (CO-OM) de una línea de compra/gasto sin obra (Fase 19).
   * Excluyente con `projectId`; en ventas no se admite.
   */
  costCenterId: z.string().uuid('Centro de coste no válido').nullish(),
  /**
   * Reparto multi-centro (Fase 24): la base se divide entre varios centros
   * y cuadra al céntimo. Excluyente con `projectId` y con `costCenterId`.
   */
  reparto: repartoCentrosLineaSchema.nullish(),
  /**
   * Compras con cuadre a tres bandas: línea de pedido facturada, con su
   * cantidad y precio (la base debe ser cantidad × precio).
   */
  purchaseOrderLineId: z.string().uuid().nullish(),
  quantity: z.number().finite().positive().max(99_999_999_999).nullish(),
  unitPrice: z.number().finite().min(0).max(9_999_999_999).nullish(),
});

export const invoiceRectifySchema = z
  .object({
    clase: z.enum(RECTIFICATION_KINDS),
    issueDate: isoDate,
    motivo: z.string().trim().min(5).max(500),
    /** Motivo oficial R1-R4 (obligatorio). */
    rectificationMotive: z.enum(RECTIFICATION_MOTIVES, {
      required_error: 'El motivo de rectificación (R1-R4) es obligatorio',
    }),
    /** Tipo oficial S/I (obligatorio). */
    rectificationType: z.enum(RECTIFICATION_TYPES, {
      required_error: 'El tipo de rectificación (S o I) es obligatorio',
    }),
    /**
     * Código de motivo Facturae (ReasonCode), elegido por el titular y acotado
     * por el motivo R1-R4 (`allowedFacturaeReasonCodes`). Obligatorio: sin
     * valor por defecto ni mapeo automático.
     */
    facturaeReasonCode: z
      .string({
        required_error: 'El código de motivo Facturae es obligatorio',
      })
      .refine((c) => Object.hasOwn(FACTURAE_REASON_CODES, c), {
        message: 'Código de motivo Facturae no válido',
      }),
    /** Obligatorias si clase = 'diferencias'; prohibidas si clase = 'total' (se derivan). */
    lines: z.array(invoiceLineSchema).min(1).optional(),
  })
  .superRefine((v, ctx) => {
    for (const message of rectificationClassificationErrors({
      esRectificativa: true,
      clase: v.clase,
      motive: v.rectificationMotive,
      type: v.rectificationType,
    })) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rectificationType'],
        message,
      });
    }
    if (RECTIFICATION_MOTIVES.includes(v.rectificationMotive)) {
      for (const message of facturaeReasonCodeErrors(
        v.rectificationMotive,
        v.facturaeReasonCode,
      )) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['facturaeReasonCode'],
          message,
        });
      }
    }
    if (v.clase === 'diferencias' && !v.lines) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lines'],
        message: 'La rectificativa por diferencias exige líneas con el delta',
      });
    }
    if (v.clase === 'total' && v.lines) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lines'],
        message: 'La rectificativa total deriva sus líneas de la original',
      });
    }
  });
export type InvoiceRectifyInput = z.input<typeof invoiceRectifySchema>;

export const invoiceCreateSchema = z.object({
  kind: z.enum(INVOICE_KINDS),
  contactId: z.string().uuid('Contacto no válido'),
  invoiceNumber: z
    .string()
    .trim()
    .min(1, 'El número de factura es obligatorio')
    .max(60, 'Máximo 60 caracteres'),
  issueDate: isoDate,
  dueDate: isoDate.nullish(),
  isp: z.boolean().default(false),
  retentionPct: z
    .number({ invalid_type_error: 'Debe ser un número' })
    .min(0, 'Entre 0 y 20')
    .max(20, 'Entre 0 y 20')
    .default(0),
  retentionReleaseDate: isoDate.nullish(),
  notes: z.string().trim().max(1000).nullish(),
  /** No se aceptan en facturas ordinarias: el servicio responde 400 si llegan. */
  rectificationMotive: z.string().nullish(),
  rectificationType: z.string().nullish(),
  lines: z.array(invoiceLineSchema).min(1, 'Añade al menos una línea'),
  /** Solo compra: albaranes validados que soportan esta factura. */
  deliveryNoteIds: z.array(z.string().uuid()).default([]),
  /**
   * Opción 4 · Fase 41: autoriza imputar por encima del umbral de una cuenta
   * cajón cuando la regla bloquea (solo cuenta para `ROLES_APROBADOR`).
   */
  autorizarExcesoPlan: z.boolean().optional(),
});

export const invoiceUpdateSchema = invoiceCreateSchema
  .omit({ kind: true })
  .partial();

export type InvoiceLineInput = z.input<typeof invoiceLineSchema>;
export type InvoiceCreateInput = z.input<typeof invoiceCreateSchema>;
export type InvoiceUpdateInput = z.input<typeof invoiceUpdateSchema>;

export interface InvoiceLineDto {
  id: string;
  description: string;
  baseAmount: number;
  vatPct: number;
  projectId: string | null;
  projectCode: string | null;
  phaseId: string | null;
  phaseCode: string | null;
  categoryId: string | null;
  /** Centro de coste de la línea sin obra (Fase 19). */
  costCenterId?: string | null;
  costCenterCode?: string | null;
  /** Reparto multi-centro de la línea (Fase 24); solo si lo tiene. */
  reparto?: {
    costCenterId: string;
    costCenterCode: string;
    importe: number;
    pct: number | null;
  }[];
  purchaseOrderLineId?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
}

export interface InvoiceDeliveryNoteRef {
  id: string;
  noteNumber: string;
  amount: number;
}

export interface InvoiceDto {
  id: string;
  /** Versión optimista (If-Match): +1 en cada mutación. */
  version: number;
  kind: InvoiceKind;
  status: InvoiceStatus;
  contactId: string;
  contactName: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string | null;
  baseAmount: number;
  vatAmount: number;
  totalAmount: number;
  isp: boolean;
  retentionPct: number;
  retentionAmount: number;
  /** Importe a cobrar/pagar al vencimiento ordinario (total - retención). */
  payableAmount: number;
  retentionReleaseDate: string | null;
  certificationId: string | null;
  rectifiesInvoiceId: string | null;
  rectifiesInvoiceNumber: string | null;
  rectificationKind: RectificationKind | null;
  rectificationReason: string | null;
  rectificationMotive: RectificationMotive | null;
  rectificationType: RectificationType | null;
  /** Código de motivo Facturae (null en rectificativas legadas y de certificación). */
  facturaeReasonCode: string | null;
  /** Rectificativas activas (no anuladas) de esta factura. */
  rectifiedByInvoiceIds: string[];
  cancelReason: string | null;
  notes: string | null;
  lines: InvoiceLineDto[];
  deliveryNotes: InvoiceDeliveryNoteRef[];
  /** Estado del registro VeriFactu real (Fase 14) — distinto de la huella interna, ver `verifactu.ts`. */
  verifactuStatus: VerifactuStatus;
  /** Validación XSD del último Facturae generado: null = no evaluado. */
  facturaeXsdStatus: FacturaeXsdStatus | null;
  /** Certificación de subcontrata de origen (solo compras generadas desde ella). */
  certSubcontrataId: string | null;
  createdAt: string;
  updatedAt: string;
}
