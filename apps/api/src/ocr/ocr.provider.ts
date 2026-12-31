import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import {
  DOCUMENT_ACCEPTED_MIME_TYPES,
  ExtractionResult,
  extractionResultSchema,
} from '@erp/shared';
import { EXTRACTION_JSON_SCHEMA } from './extraction.schema';

const DEFAULT_MODEL = 'claude-opus-4-8';

const SYSTEM_PROMPT = `Eres el lector documental de un ERP de una empresa de construcción española.
Recibes el original de una factura, albarán, ticket o documento similar y extraes sus datos.

Reglas:
- Todos los importes en euros, como número (1210.5), nunca con separador de miles ni símbolo.
- Las fechas siempre en formato AAAA-MM-DD. Ojo: en España el formato habitual es DD/MM/AAAA.
- El NIF/CIF del emisor en mayúsculas, sin espacios ni guiones.
- Si un dato no aparece en el documento, devuelve null. No lo inventes ni lo deduzcas.
- El emisor es quien emite la factura (el proveedor en una factura de compra),
  no la empresa que la recibe.
- En inversión del sujeto pasivo (habitual en construcción) la cuota de IVA es 0
  y suele aparecer una leyenda legal; refléjalo en los avisos.
- La confianza de cada campo es 0-1: usa valores bajos cuando el original esté
  borroso, cortado o el dato sea ambiguo, y 0 en los campos que devuelvas null.
- En los avisos señala en español todo lo que un humano deba revisar: descuadres
  entre base, IVA y total, NIF con formato extraño, fechas improbables,
  documento ilegible o parcialmente cortado.`;

/**
 * Token de inyección del lector OCR/IA externo. Separarlo de
 * `ExtractionService` permite sustituirlo en pruebas por un doble
 * determinista sin red (ver `test/e2e/ocr-proveedor-falso.ts`).
 */
export const OCR_PROVIDER = Symbol('OCR_PROVIDER');

/** Lo que el lector necesita de un documento: siempre de UNA empresa. */
export interface LecturaOcr {
  companyId: string;
  documentId: string;
  fileName: string;
  mimeType: string;
  contenido: Buffer;
  /** Obras abiertas de `companyId` (nunca de otra empresa). */
  obras: { code: string; name: string }[];
}

export interface OcrProvider {
  readonly enabled: boolean;
  readonly model: string;
  leer(lectura: LecturaOcr): Promise<ExtractionResult>;
}

/** Lector real: modelo de visión de Anthropic con salida estructurada. */
@Injectable()
export class AnthropicOcrProvider implements OcrProvider {
  private client: Anthropic | null = null;

  get enabled(): boolean {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }

  get model(): string {
    return process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  }

  async leer(lectura: LecturaOcr): Promise<ExtractionResult> {
    const data = lectura.contenido.toString('base64');
    const projectList = lectura.obras
      .map((p) => `- ${p.code}: ${p.name}`)
      .join('\n');

    const response = await this.anthropic().messages.create({
      model: this.model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      thinking: { type: 'adaptive' },
      output_config: {
        format: {
          type: 'json_schema',
          schema: EXTRACTION_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      },
      messages: [
        {
          role: 'user',
          content: [
            lectura.mimeType === 'application/pdf'
              ? {
                  type: 'document',
                  source: {
                    type: 'base64',
                    media_type: 'application/pdf',
                    data,
                  },
                }
              : {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: imageMediaType(lectura.mimeType),
                    data,
                  },
                },
            {
              type: 'text',
              text: [
                `Extrae los datos de este documento (archivo "${lectura.fileName}").`,
                projectList
                  ? `Obras abiertas de la empresa, por si el documento menciona alguna:\n${projectList}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n\n'),
            },
          ],
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      throw new Error(
        'El modelo rechazó procesar el documento por motivos de seguridad',
      );
    }
    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    if (!text.trim()) {
      throw new Error(
        `El modelo no devolvió datos (stop_reason: ${response.stop_reason})`,
      );
    }
    // La salida estructurada garantiza el esquema; validamos igualmente para
    // no propagar sorpresas al resto del sistema.
    return extractionResultSchema.parse(JSON.parse(text));
  }

  private anthropic(): Anthropic {
    if (!this.client) {
      if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error(
          'Falta ANTHROPIC_API_KEY en el .env: el pipeline OCR/IA está desactivado',
        );
      }
      this.client = new Anthropic();
    }
    return this.client;
  }
}

function imageMediaType(
  mimeType: string,
): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (
    mimeType === 'image/jpeg' ||
    mimeType === 'image/png' ||
    mimeType === 'image/webp'
  ) {
    return mimeType;
  }
  throw new Error(
    `Tipo de archivo no soportado por el pipeline: ${mimeType}. ` +
      `Admitidos: ${DOCUMENT_ACCEPTED_MIME_TYPES.join(', ')}`,
  );
}
