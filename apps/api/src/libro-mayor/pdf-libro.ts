import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { mostrarLineaLibro } from '@erp/shared';

/** PDF sencillo de lectura; el fichero estructurado conserva el contenido íntegro. */
export async function crearPdfLibro(
  entrada: string,
  salida: string,
): Promise<string> {
  const archivo = await open(salida, 'w');
  const hash = createHash('sha256');
  const offsets: number[] = [0];
  const paginas: number[] = [];
  let posicion = 0;
  let siguiente = 4;
  const escribir = async (texto: string) => {
    const bytes = Buffer.from(texto, 'latin1');
    await archivo.writeFile(bytes);
    hash.update(bytes);
    posicion += bytes.length;
  };
  const objeto = async (id: number, contenido: string) => {
    offsets[id] = posicion;
    await escribir(`${id} 0 obj\n${contenido}\nendobj\n`);
  };
  const pagina = async (lineas: string[]) => {
    const texto =
      [
        'BT',
        '/F1 8 Tf',
        '36 800 Td',
        '10 TL',
        ...lineas.map((l) => {
          const limpio = l
            .replace(/€/g, 'EUR')
            .replace(/[^\x20-\x7e\xa0-\xff]/g, '?')
            .replace(/([\\()])/g, '\\$1');
          return `(${limpio}) Tj T*`;
        }),
        'ET',
      ].join('\n') + '\n';
    const contenidoId = siguiente++;
    const paginaId = siguiente++;
    await objeto(
      contenidoId,
      `<< /Length ${Buffer.byteLength(texto, 'latin1')} >>\nstream\n${texto}endstream`,
    );
    await objeto(
      paginaId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contenidoId} 0 R >>`,
    );
    paginas.push(paginaId);
  };
  try {
    await escribir('%PDF-1.4\n');
    await objeto(1, '<< /Type /Catalog /Pages 2 0 R >>');
    await objeto(
      3,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    );
    const lector = createInterface({
      input: createReadStream(entrada, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    let lineas: string[] = [];
    for await (const linea of lector) {
      const visible = mostrarLineaLibro(linea);
      for (let i = 0; i < visible.length || i === 0; i += 110) {
        lineas.push(visible.slice(i, i + 110));
        if (lineas.length === 72) {
          await pagina(lineas);
          lineas = [];
        }
      }
    }
    if (lineas.length || !paginas.length) await pagina(lineas);
    await objeto(
      2,
      `<< /Type /Pages /Count ${paginas.length} /Kids [${paginas.map((p) => `${p} 0 R`).join(' ')}] >>`,
    );
    const inicioXref = posicion;
    await escribir(`xref\n0 ${siguiente}\n0000000000 65535 f \n`);
    for (let id = 1; id < siguiente; id++) {
      await escribir(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    }
    await escribir(
      `trailer\n<< /Size ${siguiente} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`,
    );
    return hash.digest('hex');
  } finally {
    await archivo.close();
  }
}
