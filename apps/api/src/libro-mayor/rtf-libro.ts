import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { mostrarLineaLibro } from '@erp/shared';

/** RTF admitido por Legalia; codifica el texto Unicode sin perder conceptos. */
export async function crearRtfLibro(
  entrada: string,
  salida: string,
): Promise<string> {
  const archivo = await open(salida, 'w');
  const hash = createHash('sha256');
  const escribir = async (texto: string) => {
    const bytes = Buffer.from(texto, 'ascii');
    await archivo.writeFile(bytes);
    hash.update(bytes);
  };
  try {
    await escribir(
      '{\\rtf1\\ansi\\deff0\\uc1{\\fonttbl{\\f0 Courier New;}}\\f0\\fs16\n',
    );
    const lector = createInterface({
      input: createReadStream(entrada, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const registro of lector) {
      const linea = mostrarLineaLibro(registro);
      let rtf = '';
      for (let i = 0; i < linea.length; i++) {
        const c = linea.charCodeAt(i);
        if (c === 92 || c === 123 || c === 125) rtf += `\\${linea[i]}`;
        else if (c < 32 || c > 126) rtf += `\\u${c > 32767 ? c - 65536 : c}?`;
        else rtf += linea[i];
      }
      await escribir(`${rtf}\\par\n`);
    }
    await escribir('}\n');
    return hash.digest('hex');
  } finally {
    await archivo.close();
  }
}
