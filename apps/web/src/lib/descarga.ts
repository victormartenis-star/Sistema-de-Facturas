/** Guarda un contenido como fichero en el equipo de quien lo pide. */
export function descargar(nombre: string, contenido: Blob) {
  const url = URL.createObjectURL(contenido);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/** Con la marca BOM, para que Excel respete los acentos. */
export const descargarCsv = (nombre: string, csv: string) =>
  descargar(
    nombre,
    new Blob([String.fromCharCode(0xfeff), csv], {
      type: 'text/csv;charset=utf-8',
    }),
  );
