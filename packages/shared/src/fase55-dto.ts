import { z } from 'zod';
import { estadoOfertaProntoPagoSchema } from './fase55';

// Respuestas de la Fase 55. Céntimos, días y puntos básicos llegan como texto
// entero exacto. Un nulo es ausencia de base y nunca equivale a cero.
const entero = z.string().regex(/^-?(0|[1-9]\d*)$/);
const opcional = entero.nullable();
const cobertura = z.enum(['completa', 'parcial', 'sin_datos']);
const moneda = z.string().length(3);
const uuid = z.string().uuid();
const cuenta = z.number().int().nonnegative();
const corte = {
  moneda,
  ejercicio: z.number().int(),
  fecha: z.string().date(),
};

export const ratiosLiquidezDtoSchema = z
  .object({
    ...corte,
    cobertura,
    sinClasificar: z.array(z.string()),
    analitico: z.boolean(),
    aperturaPendiente: z.boolean().nullable(),
    coberturaDoceMeses: z.enum(['sin_base', 'completa']),
    masas: z.object({
      activoCorrienteCentimos: entero,
      pasivoCorrienteCentimos: entero,
      efectivoCentimos: entero,
      existenciasCentimos: entero,
      activoNoCorrienteCentimos: entero,
      pasivoNoCorrienteCentimos: entero,
      patrimonioNetoCentimos: entero,
      deudaFinancieraCentimos: entero,
      clientesCentimos: entero,
      proveedoresCentimos: entero,
    }),
    descuadreCentimos: entero,
    liquidez: z
      .object({
        fondoManiobraCentimos: entero,
        liquidezGeneralBps: opcional,
        pruebaAcidaBps: opcional,
        tesoreriaBps: opcional,
        alertaLiquidez: z.boolean().nullable(),
      })
      .nullable(),
    solvencia: z
      .object({
        endeudamientoBps: opcional,
        autonomiaBps: opcional,
        calidadDeudaBps: opcional,
        deudaFinancieraBrutaCentimos: entero,
        posicionFinancieraNetaCentimos: entero,
        dfnEbitdaBps: opcional,
        coberturaInteresesBps: opcional,
      })
      .nullable(),
    nofCentimos: opcional,
    flujos: z
      .object({
        ebitdaCentimos: entero,
        gastosFinancierosCentimos: entero,
        aprovisionamientosCentimos: entero,
        ventasCentimos: entero,
      })
      .nullable(),
    cuentas: z.array(
      z.object({
        codigo: z.string(),
        tipo: z.string(),
        netoDeudorCentimos: entero,
        masaBalance: z.string().nullable(),
        ciclo: z.string().nullable(),
        deudaFinanciera: z.boolean(),
      }),
    ),
  })
  .refine(
    (r) =>
      [r.liquidez, r.solvencia, r.nofCentimos, r.flujos].every(
        (v) => (v !== null) === (r.cobertura === 'completa'),
      ),
    'Los ratios contradicen la cobertura declarada',
  );

const media = z.object({
  importeCentimos: entero,
  dias: opcional,
  centesimasDia: opcional,
});
const medias = z.object({ pmc: media, pmp: media, pmcSinRetenciones: media });
const saldos = z.object({
  ventasCentimos: entero,
  comprasCentimos: entero,
  clientesCentimos: entero,
  proveedoresCentimos: entero,
  pmcDias: opcional,
  pmpDias: opcional,
});
const excluidas = z.array(
  z.object({
    facturaId: uuid,
    tipo: z.enum(['compra', 'venta']),
    motivo: z.enum(['rectificativa', 'importes', 'descuadre', 'fecha']),
  }),
);
const pmpIcac = z
  .object({
    cobertura,
    sinBase: z.array(uuid),
    pagadas: media,
    pendientes: media,
    pmpDias: opcional,
    alertaLegal: z.boolean().nullable(),
    facturasPagadas: cuenta,
    facturasEnPlazo: cuenta,
    volumenPagadoCentimos: entero,
    volumenEnPlazoCentimos: entero,
    facturasInferiorMaximo: cuenta,
    volumenInferiorMaximoCentimos: entero,
    porcentajeFacturasInferiorBps: opcional,
    porcentajeVolumenInferiorBps: opcional,
  })
  .refine(
    (p) =>
      p.cobertura === 'completa'
        ? p.pmpDias !== null && p.alertaLegal !== null
        : p.pmpDias === null && p.alertaLegal === null,
    'El PMP legal contradice la cobertura declarada',
  );
const identidad = {
  facturaId: uuid,
  facturaNumero: z.string(),
  terceroId: uuid,
  terceroNombre: z.string(),
};
const operacion = z.object({
  ...identidad,
  vencimientoId: uuid,
  liquidacionId: uuid.nullable(),
  tipo: z.enum(['compra', 'venta']),
  retencion: z.boolean(),
  isp: z.boolean(),
  subcontrata: z.boolean(),
  estado: z.enum(['pagada', 'pendiente', 'no_monetaria', 'en_transito']),
  enPeriodo: z.boolean(),
  facturadaEnPeriodo: z.boolean(),
  importeCentimos: entero,
  baseCentimos: entero,
  fecha: z.string().date(),
  dias: entero,
  diasVencidos: entero,
  plazoPactadoDias: opcional,
  sujetaLeyMorosidad: z.boolean().nullable(),
  diasLegales: opcional,
});
const pagina = <T extends z.ZodTypeAny>(datos: T) =>
  z.object({
    pagina: z.number().int().positive(),
    limite: z.number().int().positive(),
    total: cuenta,
    datos: z.array(datos),
  });

export const periodosMediosDtoSchema = z.object({
  ...corte,
  desde: z.string().date(),
  metodo: z.enum(['transaccional', 'saldos']),
  pmcDias: opcional,
  pmpDias: opcional,
  transaccional: medias.extend({
    cobertura,
    diasPeriodo: entero,
    excluidas,
    pendientes: z.object({
      clientesCentimos: entero,
      proveedoresCentimos: entero,
      retencionesClientesCentimos: entero,
      retencionesProveedoresCentimos: entero,
    }),
    isp: medias,
    sinIsp: medias,
  }),
  saldos: saldos.extend({ isp: saldos, sinIsp: saldos }),
  pmpIcac,
  detalle: pagina(operacion),
});
export const cicloCajaDtoSchema = periodosMediosDtoSchema.extend({
  coberturaMayor: cobertura,
  ciclo: z
    .object({ diasExistencias: opcional, cicloDias: opcional })
    .nullable(),
  nofCentimos: opcional,
});

const tramos = z.object({
  no_vencido: entero,
  d0_30: entero,
  d31_60: entero,
  d61_90: entero,
  mas_90: entero,
});
const deudaProveedor = z.object({
  terceroId: uuid,
  terceroNombre: z.string(),
  subcontrata: z.boolean(),
  facturas: cuenta,
  facturasMas60: cuenta,
  pendienteCentimos: entero,
  pagadoCentimos: entero,
  vencidoMas60Centimos: entero,
  alertaLegal: z.boolean().nullable(),
  tramos,
});
export const morosidadDtoSchema = z.object({
  ...corte,
  desde: z.string().date(),
  cobertura,
  excluidas,
  tramos,
  proveedores: z.array(deudaProveedor),
  subcontratas: z.array(deudaProveedor),
  detalle: pagina(
    z.object({
      ...identidad,
      subcontrata: z.boolean(),
      dias: entero,
      supera60: z.boolean(),
      superaPacto: z.boolean().nullable(),
      alertaLegal: z.boolean().nullable(),
      pendienteCentimos: entero,
      pagadoCentimos: entero,
      vencidoMas60Centimos: entero,
      tramos,
    }),
  ),
  pmpIcac,
});

const simulacion = z.object({
  diasAnticipo: entero,
  descuentoCentimos: entero,
  netoCentimos: entero,
  costeFinanciacionCentimos: entero,
  ahorroNetoCentimos: entero,
  rentabilidadAnualBps: entero,
  diferencialBps: entero,
  conviene: z.boolean(),
});
export const simulacionProntoPagoDtoSchema = simulacion.extend({ moneda });
export const ofertaProntoPagoDtoSchema = z.object({
  id: uuid,
  moneda,
  version: z.number().int().positive(),
  estado: estadoOfertaProntoPagoSchema,
  terceroId: uuid,
  facturaId: uuid,
  vencimientoId: uuid,
  /** Solo en el listado. La mutación devuelve la oferta sin resolver nombres. */
  terceroNombre: z.string().optional(),
  facturaNumero: z.string().optional(),
  creadaPor: uuid,
  revisadaPor: uuid.nullable(),
  fechaRevision: z.string().nullable(),
  nominalCentimos: entero,
  fechaVencimiento: z.string().date(),
  fechaPago: z.string().date(),
  descuentoBps: z.number().int(),
  costeFinanciacionBps: z.number().int(),
  simulacion,
});

export type RatiosLiquidezDto = z.infer<typeof ratiosLiquidezDtoSchema>;
export type PeriodosMediosDto = z.infer<typeof periodosMediosDtoSchema>;
export type CicloCajaDto = z.infer<typeof cicloCajaDtoSchema>;
export type MorosidadDto = z.infer<typeof morosidadDtoSchema>;
export type SimulacionProntoPagoDto = z.infer<
  typeof simulacionProntoPagoDtoSchema
>;
export type OfertaProntoPagoDto = z.infer<typeof ofertaProntoPagoDtoSchema>;
