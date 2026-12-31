import {
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  type DetalleImportacionDto,
  type FilaHistorica,
} from '@erp/shared';

/** Entrada normalizada de intercambio. Sin separadores de miles ni redondeo. */
function decimal(texto: string, linea: number): string {
  const partes = /^(\d{1,12})(?:[,.](\d{1,2}))?$/.exec(texto);
  if (!partes)
    throw new Error(
      `Línea ${linea}. Usa importes positivos con hasta dos decimales y sin separadores de miles.`,
    );
  return `${BigInt(partes[1])}.${(partes[2] ?? '').padEnd(2, '0')}`;
}

export function leerFilasHistoricas(texto: string): FilaHistorica[] {
  const filas: FilaHistorica[] = [];
  for (const [indice, linea] of texto.split(/\r?\n/).entries()) {
    if (!linea.trim()) continue;
    const campos = linea.split(/[;\t]/).map((c) => c.trim());
    if (
      !filas.length &&
      /^cuenta(?:externa)?;debe;haber$/i.test(campos.join(';'))
    )
      continue;
    const numero = indice + 1;
    if (campos.length !== 3 || !/^\d{3,12}$/.test(campos[0]))
      throw new Error(
        `Línea ${numero}. Indica cuenta, debe y haber separados por punto y coma o tabulador.`,
      );
    const fila = {
      cuentaExterna: campos[0],
      debe: decimal(campos[1], numero),
      haber: decimal(campos[2], numero),
    };
    if ((fila.debe === '0.00') === (fila.haber === '0.00'))
      throw new Error(`Línea ${numero}. Debe haber un único lado positivo.`);
    filas.push(fila);
    if (filas.length > 5000)
      throw new Error('El máximo por mes es de 5.000 filas.');
  }
  if (filas.length < 2) throw new Error('Añade al menos dos filas al mes.');
  return importacionHistoricaSchema.shape.filas.parse(filas);
}

export function umbralCentimos(texto: string) {
  if (!texto.trim()) return null;
  const m = /^(\d{1,17})(?:[,.](\d{1,2}))?$/.exec(texto.trim());
  if (!m)
    throw new Error(
      'Usa un umbral en euros sin miles y con hasta dos decimales.',
    );
  const centimos = BigInt(m[1] + (m[2] ?? '').padEnd(2, '0')).toString();
  if (
    !cuentaAtributos53Schema
      .innerType()
      .shape.umbralDesgloseCentimos.safeParse(centimos).success
  )
    throw new Error('El umbral supera el límite admitido.');
  return centimos;
}

export function impedimentoConfirmacion(
  d: DetalleImportacionDto,
): string | null {
  if (d.estado === 'confirmado') return 'El mes ya está contabilizado.';
  if (d.propio)
    return 'Otra persona de administración debe revisar y confirmar este borrador.';
  if (d.pendientes.length)
    return 'Resuelve los mapeos pendientes antes de confirmar.';
  if (!d.cuadra || BigInt(d.debeCentimos) !== BigInt(d.haberCentimos))
    return 'Debe y haber no cuadran.';
  if (
    !Number.isInteger(d.version) ||
    d.version <= 0 ||
    !/^[a-f0-9]{64}$/.test(d.huellaRevision)
  )
    return 'Actualiza el borrador para obtener una versión y una huella válidas.';
  return null;
}

export function periodoTexto(ejercicio: number, mes: number) {
  return `${String(mes).padStart(2, '0')}/${ejercicio}`;
}
