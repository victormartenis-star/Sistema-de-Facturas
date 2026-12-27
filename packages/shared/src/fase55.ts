import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import { mulDivRound } from './dinero';

// Contrato HTTP. Las cantidades monetarias viajan en céntimos como texto.
// Los parámetros acotados de calendario y tipos se convierten a bigint al calcular.
const id = z
  .string()
  .uuid()
  .transform((s) => s.toLowerCase());
const fecha = z
  .string()
  .date()
  .refine((s) => !s.startsWith('0000-'), 'Fecha fuera de rango');
const diasPacto = z.number().int().min(0).max(60);
const tipos = {
  descuentoBps: z.number().int().min(1).max(9999),
  costeFinanciacionBps: z.number().int().min(0).max(10000),
};
const enteroQuery = z.union([
  z
    .string()
    .regex(/^[1-9]\d{0,6}$/)
    .transform(Number),
  z.number().int().positive(),
]);
const ambito = {
  terceroId: id.optional(),
  obra: id.optional(),
  centro: id.optional(),
};
const dimensiones = (p: { obra?: string; centro?: string }) =>
  !(p.obra && p.centro);
const corte = {
  ...ambito,
  fecha: fecha.optional(),
  fechaCorte: fecha.optional(),
  ejercicio: enteroQuery.pipe(z.number().min(2000).max(2100)).optional(),
};
const intervalo = {
  ...corte,
  desde: fecha.optional(),
  pagina: enteroQuery.pipe(z.number().max(1000000)).default(1),
  limite: enteroQuery.pipe(z.number().max(500)).default(100),
};
function normalizar<
  T extends {
    fecha?: string;
    fechaCorte?: string;
    ejercicio?: number;
    desde?: string;
    obra?: string;
    centro?: string;
  },
>(p: T, ctx: z.RefinementCtx) {
  const { fechaCorte, ...datos } = p;
  const fin =
    p.fecha ?? fechaCorte ?? (p.ejercicio ? `${p.ejercicio}-12-31` : '');
  const ejercicio = Number(fin.slice(0, 4));
  const desde = p.desde ?? `${ejercicio}-01-01`;
  if (
    !fin ||
    (p.fecha && fechaCorte) ||
    ejercicio < 2000 ||
    ejercicio > 2100 ||
    (p.ejercicio && ejercicio !== p.ejercicio) ||
    desde.slice(0, 4) !== fin.slice(0, 4) ||
    desde > fin ||
    !dimensiones(p)
  ) {
    ctx.addIssue({
      code: 'custom',
      message:
        'Indica ejercicio o fecha de corte coherentes, y una sola dimensión de obra o centro',
    });
    return z.NEVER;
  }
  return { ...datos, ejercicio, fecha: fin, desde };
}
// Un saldo a fecha no tiene intervalo. Sin `desde`, la salida normalizada
// vuelve a ser una consulta válida para los clientes MCP y Web.
export const ratiosLiquidezQuerySchema = z
  .object(corte)
  .strict()
  .transform((p, ctx) => {
    const { desde: _desde, ...q } = normalizar(p, ctx);
    return q;
  });
export const cicloCajaQuerySchema = z
  .object({
    ...intervalo,
    metodo: z.enum(['transaccional', 'saldos']).default('transaccional'),
  })
  .strict()
  .transform(normalizar);
export const morosidadQuerySchema = z
  .object(intervalo)
  .strict()
  .transform(normalizar);

export const pactoPagoSchema = z
  .object({
    terceroId: id,
    vigenteDesde: fecha,
    dias: diasPacto,
    referencia: z.string().trim().min(1).max(240),
  })
  .strict();
export const escenarioLiquidez55Schema = z
  .object({
    nombre: z.string().trim().min(1).max(120),
    fecha,
    terceroId: id.optional(),
    pmpObjetivoDias: diasPacto,
    retrasoPmcDias: z.number().int().min(0).max(365),
    liberarRetenciones: z.boolean(),
  })
  .strict();
export const estadoOfertaProntoPagoSchema = z.enum([
  'propuesta',
  'aceptada',
  'rechazada',
  'anulada',
]);
export const ofertasProntoPagoQuerySchema = z
  .object({
    ...ambito,
    estado: estadoOfertaProntoPagoSchema.optional(),
  })
  .strict()
  .refine(dimensiones, 'Indica obra o centro');
export const registrosLiquidezQuerySchema = z
  .object({ terceroId: id.optional(), fecha: fecha.optional() })
  .strict();
export type RegistrosLiquidezQuery = z.infer<
  typeof registrosLiquidezQuerySchema
>;
export const decisionOfertaSchema = z
  .object({ estado: z.enum(['aceptada', 'rechazada', 'anulada']) })
  .strict();
export type DecisionOfertaInput = z.infer<typeof decisionOfertaSchema>;
export const ofertaProntoPagoSchema = z
  .object({
    vencimientoId: id,
    fechaPago: fecha,
    ...tipos,
  })
  .strict();

const nominal = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .pipe(z.string().refine((s) => BigInt(s) <= 9223372036854775807n));
export const simulacionProntoPagoSchema = z
  .object({
    nominalCentimos: nominal,
    fechaPago: fecha,
    fechaVencimiento: fecha,
    ...tipos,
  })
  .strict()
  .refine(
    (p) => p.fechaPago < p.fechaVencimiento,
    'El pago debe anticipar el vencimiento',
  )
  .refine((p) => {
    if (
      !nominal.safeParse(p.nominalCentimos).success ||
      !Number.isInteger(p.descuentoBps)
    )
      return false;
    const n = BigInt(p.nominalCentimos);
    const d = mulDivRound(n, BigInt(p.descuentoBps), 10000n);
    return d > 0n && d < n;
  }, 'Descuento sin efecto o sin importe a pagar');

export type RatiosLiquidezQuery = z.infer<typeof ratiosLiquidezQuerySchema>;
export type CicloCajaQuery = z.infer<typeof cicloCajaQuerySchema>;
export type MorosidadQuery = z.infer<typeof morosidadQuerySchema>;
export type PactoPagoInput = z.infer<typeof pactoPagoSchema>;
export type EscenarioLiquidez55Input = z.infer<
  typeof escenarioLiquidez55Schema
>;
export type OfertaProntoPagoInput = z.infer<typeof ofertaProntoPagoSchema>;
export type OfertasProntoPagoQuery = z.infer<
  typeof ofertasProntoPagoQuerySchema
>;
export type EstadoOfertaProntoPago = z.infer<
  typeof estadoOfertaProntoPagoSchema
>;
export const OFERTA_PRONTO_PAGO_TRANSITIONS: Transiciones<EstadoOfertaProntoPago> =
  {
    propuesta: ['aceptada', 'rechazada', 'anulada'],
    aceptada: ['anulada'],
    rechazada: [],
    anulada: [],
  };
export type SimulacionProntoPagoInput = z.infer<
  typeof simulacionProntoPagoSchema
>;
