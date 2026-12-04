/**
 * Exportación a CSV pensada para abrirse con doble clic en Excel en español
 * (Fase 3):
 *
 * - Separador `;` — con configuración regional española Excel usa la coma
 *   como separador decimal, así que un CSV separado por comas se abre en
 *   una sola columna.
 * - Decimales con coma (`1234,56`) y sin separador de miles, para que Excel
 *   los lea como número y se pueda sumar.
 * - BOM UTF-8 al principio: sin él Excel abre el fichero como ANSI y las
 *   tildes y la ñ salen rotas.
 * - Saltos de línea `\r\n` (RFC 4180).
 */

export type CeldaCsv = string | number | boolean | null | undefined;

export interface ColumnaCsv<T> {
  cabecera: string;
  valor: (fila: T) => CeldaCsv;
  /** Importes y cantidades: decimales fijos (2 para euros, 4 para mediciones). */
  decimales?: number;
}

const BOM = '﻿';

function formatear(valor: CeldaCsv, decimales?: number): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return '';
    const texto =
      decimales === undefined ? String(valor) : valor.toFixed(decimales);
    return texto.replace('.', ',');
  }
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
  return valor;
}

function escapar(texto: string): string {
  // Comillas si hay separador, comillas, saltos de línea o espacios en los
  // extremos. Además se neutraliza la inyección de fórmulas: una celda que
  // empieza por = + - @ la ejecuta Excel al abrir el fichero.
  const seguro =
    /^[=+\-@\t\r]/.test(texto) && !/^-?\d/.test(texto) ? `'${texto}` : texto;
  return /[";\r\n]|^\s|\s$/.test(seguro)
    ? `"${seguro.replace(/"/g, '""')}"`
    : seguro;
}

export function toCsv<T>(columnas: ColumnaCsv<T>[], filas: T[]): string {
  const lineas = [
    columnas.map((c) => escapar(c.cabecera)).join(';'),
    ...filas.map((fila) =>
      columnas
        .map((c) => escapar(formatear(c.valor(fila), c.decimales)))
        .join(';'),
    ),
  ];
  return BOM + lineas.join('\r\n') + '\r\n';
}
