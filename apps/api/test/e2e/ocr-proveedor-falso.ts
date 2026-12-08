import { ExtractionResult } from '@erp/shared';
import { getRequestContext } from '../../src/common/request-context';
import { LecturaOcr, OcrProvider } from '../../src/ocr/ocr.provider';

/**
 * Doble determinista del lector OCR/IA externo: sin red, sin Anthropic.
 * El "original" subido es un JSON que dicta lo que el lector devuelve:
 *
 * - `{ "caso": "normal", "invoiceNumber": "F-1", "issuerTaxId": "…" }` →
 *   extracción normal con esos datos.
 * - Mismo caso `normal` con un número + NIF ya leído en otro documento →
 *   el pipeline debe añadir el aviso de duplicado (lo decide el ERP, no el
 *   lector).
 * - `{ "caso": "fallo" }` → el lector lanza (red caída, respuesta inválida…).
 *
 * `retardoMs` alarga la lectura para forzar solapes entre workers.
 * Cada llamada queda registrada (empresa, obras recibidas y si había
 * contexto HTTP) para que las pruebas comprueben el aislamiento.
 */
export interface OrdenOcrFalsa {
  caso: 'normal' | 'fallo';
  invoiceNumber?: string;
  issuerTaxId?: string;
  projectHint?: string;
  retardoMs?: number;
}

export interface LlamadaOcrFalsa {
  companyId: string;
  documentId: string;
  fileName: string;
  obras: string[];
  conContextoHttp: boolean;
}

export function originalFalso(orden: OrdenOcrFalsa): Buffer {
  return Buffer.from(JSON.stringify(orden), 'utf8');
}

export class OcrProveedorFalso implements OcrProvider {
  readonly enabled = true;
  readonly model = 'ocr-falso-determinista';
  readonly llamadas: LlamadaOcrFalsa[] = [];

  reiniciar(): void {
    this.llamadas.length = 0;
  }

  async leer(lectura: LecturaOcr): Promise<ExtractionResult> {
    this.llamadas.push({
      companyId: lectura.companyId,
      documentId: lectura.documentId,
      fileName: lectura.fileName,
      obras: lectura.obras.map((o) => o.code),
      conContextoHttp: getRequestContext() !== undefined,
    });
    const orden = JSON.parse(
      lectura.contenido.toString('utf8'),
    ) as OrdenOcrFalsa;
    if (orden.retardoMs) {
      await new Promise((r) => setTimeout(r, orden.retardoMs));
    }
    if (orden.caso === 'fallo') {
      throw new Error('Lector OCR falso: fallo simulado del proveedor');
    }
    return {
      payload: {
        docType: 'factura_compra',
        invoiceNumber: orden.invoiceNumber ?? null,
        issueDate: '2026-11-30',
        dueDate: null,
        issuerName: 'Proveedor de Pruebas SL',
        issuerTaxId: orden.issuerTaxId ?? null,
        baseAmount: 100,
        vatAmount: 21,
        totalAmount: 121,
        paymentMethod: 'transferencia',
        categorySlug: 'materiales',
        projectHint: orden.projectHint ?? null,
        summary: `Factura ${orden.invoiceNumber ?? 'sin número'}`,
      },
      confidence: {
        docType: 1,
        invoiceNumber: 1,
        issueDate: 1,
        dueDate: 0,
        issuerName: 1,
        issuerTaxId: 1,
        baseAmount: 1,
        vatAmount: 1,
        totalAmount: 1,
        paymentMethod: 1,
        categorySlug: 1,
        projectHint: orden.projectHint ? 1 : 0,
      },
      warnings: [],
    };
  }
}
