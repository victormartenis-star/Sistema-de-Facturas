import { z } from 'zod';
import { sumAmounts, vatBreakdown, type InvoiceLineAmount } from './calculo';
import type { InvoiceKind } from './invoices';

/**
 * Desglose impositivo de un periodo (Fase 3): la base para preparar el
 * modelo 303 y cuadrar los libros registro de IVA.
 *
 * Particularidad del sector: la **inversión del sujeto pasivo** (art.
 * 84.Uno.2º.f LIVA, ejecuciones de obra entre empresas). Con ISP:
 * - En **ventas** no se repercute cuota; la base se declara aparte
 *   (casilla de operaciones con ISP), sin IVA.
 * - En **compras** el destinatario —nosotros— **autoliquida**: la cuota se
 *   devenga y, si es deducible, se deduce a la vez. Resultado neto cero,
 *   pero las dos mitades deben declararse; si no aparecen aquí, faltan en
 *   el 303.
 *
 * Cada cuota se toma de la factura ya desglosada por tipo (`vatBreakdown`,
 * redondeada por tipo y factura, como en el libro registro), y después se
 * suman los importes por tipo entre facturas.
 */

export interface FacturaFiscalInput {
  kind: InvoiceKind;
  isp: boolean;
  retentionAmount: number;
  lines: InvoiceLineAmount[];
}

export interface TipoIvaDto {
  vatPct: number;
  base: number;
  cuota: number;
}

export interface ResumenFiscalDto {
  /** IVA repercutido en ventas sin ISP, por tipo. */
  repercutido: TipoIvaDto[];
  /** Base de ventas con inversión del sujeto pasivo (sin cuota). */
  baseVentasIsp: number;
  /** IVA soportado en compras sin ISP, por tipo. */
  soportado: TipoIvaDto[];
  /** Compras con ISP: cuota autoliquidada (devengada y deducible), por tipo. */
  autoliquidacionIsp: TipoIvaDto[];
  totalRepercutido: number;
  totalSoportado: number;
  totalAutoliquidacionIsp: number;
  /**
   * Repercutido + autoliquidado − (soportado + autoliquidado). La ISP se
   * compensa; positivo = a ingresar, negativo = a compensar/devolver.
   * Supone IVA soportado 100 % deducible (sin prorrata).
   */
  resultado: number;
  /** Retención de garantía practicada por los clientes en nuestras ventas. */
  retencionGarantiaVentas: number;
  /** Retención de garantía que practicamos a proveedores y subcontratas. */
  retencionGarantiaCompras: number;
  numeroFacturas: { ventas: number; compras: number };
}

function acumular(
  destino: Map<number, { base: number[]; cuota: number[] }>,
  lines: InvoiceLineAmount[],
): void {
  for (const g of vatBreakdown(lines)) {
    const acc = destino.get(g.vatPct) ?? { base: [], cuota: [] };
    acc.base.push(g.baseAmount);
    acc.cuota.push(g.vatAmount);
    destino.set(g.vatPct, acc);
  }
}

function aLista(
  mapa: Map<number, { base: number[]; cuota: number[] }>,
): TipoIvaDto[] {
  return [...mapa.entries()]
    .sort(([a], [b]) => a - b)
    .map(([vatPct, acc]) => ({
      vatPct,
      base: sumAmounts(acc.base),
      cuota: sumAmounts(acc.cuota),
    }));
}

const totalCuota = (tipos: TipoIvaDto[]) =>
  sumAmounts(tipos.map((t) => t.cuota));

/** Solo facturas emitidas/conformadas (aprobadas o pagadas) del periodo. */
export function computeResumenFiscal(
  facturas: FacturaFiscalInput[],
): ResumenFiscalDto {
  const repercutido = new Map<number, { base: number[]; cuota: number[] }>();
  const soportado = new Map<number, { base: number[]; cuota: number[] }>();
  const autoliquidacion = new Map<
    number,
    { base: number[]; cuota: number[] }
  >();
  const basesVentasIsp: number[] = [];
  const retVentas: number[] = [];
  const retCompras: number[] = [];

  for (const f of facturas) {
    if (f.kind === 'venta') {
      retVentas.push(f.retentionAmount);
      if (f.isp) basesVentasIsp.push(...f.lines.map((l) => l.baseAmount));
      else acumular(repercutido, f.lines);
    } else {
      retCompras.push(f.retentionAmount);
      acumular(f.isp ? autoliquidacion : soportado, f.lines);
    }
  }

  const rep = aLista(repercutido);
  const sop = aLista(soportado);
  const isp = aLista(autoliquidacion);
  const totalRepercutido = totalCuota(rep);
  const totalSoportado = totalCuota(sop);
  const totalAutoliquidacionIsp = totalCuota(isp);

  return {
    repercutido: rep,
    baseVentasIsp: sumAmounts(basesVentasIsp),
    soportado: sop,
    autoliquidacionIsp: isp,
    totalRepercutido,
    totalSoportado,
    totalAutoliquidacionIsp,
    // La autoliquidación suma en devengado y en deducible: se anula.
    resultado: sumAmounts([totalRepercutido, -totalSoportado]),
    retencionGarantiaVentas: sumAmounts(retVentas),
    retencionGarantiaCompras: sumAmounts(retCompras),
    numeroFacturas: {
      ventas: facturas.filter((f) => f.kind === 'venta').length,
      compras: facturas.filter((f) => f.kind === 'compra').length,
    },
  };
}

const fechaIso = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

/** `GET /invoices/resumen-fiscal?desde=…&hasta=…` (ambas incluidas). */
export const resumenFiscalQuerySchema = z
  .object({ desde: fechaIso, hasta: fechaIso })
  .refine((q) => q.desde <= q.hasta, {
    message: 'La fecha final no puede ser anterior a la inicial',
    path: ['hasta'],
  });
export type ResumenFiscalQuery = z.infer<typeof resumenFiscalQuerySchema>;
