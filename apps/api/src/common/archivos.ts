import type { Response } from 'express';

/**
 * Envía un fichero para descargar (CSV, PDF…). El nombre se sanea para la
 * cabecera `Content-Disposition` (sin comillas ni separadores de ruta) y se
 * repite en `filename*` con codificación RFC 5987 para conservar tildes y ñ.
 */
export function enviarArchivo(
  res: Response,
  nombre: string,
  tipo: 'text/csv' | 'application/pdf',
  contenido: string | Buffer,
): void {
  const seguro = nombre.replace(/[\\/:*?"<>|\r\n]+/g, '_');
  const ascii = seguro.normalize('NFD').replace(/[^\x20-\x7E]/g, '');
  res.setHeader(
    'Content-Type',
    tipo === 'text/csv' ? 'text/csv; charset=utf-8' : tipo,
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(seguro)}`,
  );
  res.send(contenido);
}
