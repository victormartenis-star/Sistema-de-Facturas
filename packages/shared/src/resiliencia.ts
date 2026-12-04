import { z } from 'zod';

const enteroQuery = (minimo: number, maximo: number) =>
  z.preprocess(
    (valor) =>
      typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : valor,
    z.number().int().min(minimo).max(maximo),
  );

export const MAX_OFFSET_PAGINA = 1_000_000;

export function ventanaPagina(maximo = 200) {
  return {
    limit: enteroQuery(1, maximo).optional(),
    offset: enteroQuery(0, MAX_OFFSET_PAGINA).optional(),
  };
}

export function paginacionAcotada(limite = 50, maximo = 200) {
  return {
    limit: enteroQuery(1, maximo).default(limite),
    offset: enteroQuery(0, MAX_OFFSET_PAGINA).default(0),
  };
}

export function loteUnico<T extends z.ZodType>(elemento: T, maximo: number) {
  return z
    .array(elemento)
    .min(1)
    .max(maximo)
    .refine((valores) => new Set(valores).size === valores.length, {
      message: 'Elementos repetidos',
    });
}

export const medicionLoteSchema = z
  .object({
    elementos: z.bigint().nonnegative(),
    duracionesMicros: z.array(z.bigint().nonnegative()).min(1),
  })
  .strict();

export function medirLote(entrada: z.input<typeof medicionLoteSchema>) {
  const { elementos, duracionesMicros } = medicionLoteSchema.parse(entrada);
  const ordenadas = [...duracionesMicros].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const totalMicros = ordenadas.reduce((suma, valor) => suma + valor, 0n);
  return {
    totalMicros,
    p95Micros: ordenadas[Math.ceil(ordenadas.length * 0.95) - 1],
    elementosPorSegundo:
      totalMicros === 0n ? null : (elementos * 1_000_000n) / totalMicros,
  };
}
