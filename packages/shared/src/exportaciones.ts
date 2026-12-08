import type { BudgetDetailDto, BudgetItemDto } from './budgets';
import type { CertificationDto } from './certifications';
import type { ComparativoMatrizDto } from './comparativos';
import type {
  PartidaEconomicaDto,
  ResumenEconomicoDto,
} from './control-economico';
import { sumAmounts } from './calculo';
import { toCsv, type ColumnaCsv } from './csv';
import type { ResumenFiscalDto, TipoIvaDto } from './resumen-fiscal';

/**
 * Exportaciones CSV de los documentos de obra (Fase 3). Funciones puras:
 * reciben el mismo DTO que ya devuelve la API y lo pasan a filas, así el
 * fichero exportado y la pantalla nunca dicen cosas distintas.
 * Euros con 2 decimales, mediciones y precios unitarios con 4.
 */

const eur = 2;
const med = 4;

/** Presupuesto con su árbol de capítulos y partidas, en el orden del BC3. */
export function csvPresupuesto(budget: BudgetDetailDto): string {
  const columnas: ColumnaCsv<BudgetItemDto>[] = [
    { cabecera: 'Nivel', valor: (i) => i.level },
    { cabecera: 'Código', valor: (i) => i.code },
    { cabecera: 'Capítulo padre', valor: (i) => i.parentCode },
    { cabecera: 'Descripción', valor: (i) => i.name },
    { cabecera: 'Ud', valor: (i) => i.unit },
    { cabecera: 'Medición', valor: (i) => i.quantity, decimales: med },
    { cabecera: 'Precio', valor: (i) => i.unitPrice, decimales: med },
    { cabecera: 'Importe', valor: (i) => i.totalAmount, decimales: eur },
  ];
  return toCsv(columnas, budget.items);
}

/** Relación de certificaciones de una obra, a origen. */
export function csvCertificaciones(certs: CertificationDto[]): string {
  const columnas: ColumnaCsv<CertificationDto>[] = [
    { cabecera: 'Nº', valor: (c) => c.seq },
    { cabecera: 'Fecha', valor: (c) => c.certDate },
    { cabecera: '% a origen', valor: (c) => c.cumulativePct, decimales: 2 },
    {
      cabecera: 'Acumulado a origen',
      valor: (c) => c.cumulativeAmount,
      decimales: eur,
    },
    {
      cabecera: 'Certificado anterior',
      valor: (c) => c.previousAmount,
      decimales: eur,
    },
    {
      cabecera: 'Importe del periodo',
      valor: (c) => c.periodAmount,
      decimales: eur,
    },
    { cabecera: '% retención', valor: (c) => c.retentionPct, decimales: 2 },
    {
      cabecera: 'Retención garantía',
      valor: (c) => c.retentionAmount,
      decimales: eur,
    },
    { cabecera: 'Estado', valor: (c) => c.status },
  ];
  return toCsv(columnas, certs);
}

/**
 * Comparativo de ofertas: una fila por partida y, por cada oferta, dos
 * columnas (precio e importe). Cierra con una fila de totales.
 */
export function csvComparativo(m: ComparativoMatrizDto): string {
  type Fila = {
    code: string;
    name: string;
    unit: string;
    medicion: number | null;
    precioObjetivo: number | null;
    importeObjetivo: number;
    ofertas: { precio: number | null; importe: number | null }[];
  };
  const filas: Fila[] = m.partidas.map((p) => ({
    code: p.code,
    name: p.name,
    unit: p.unit,
    medicion: p.targetQuantity,
    precioObjetivo: p.targetUnitPrice,
    importeObjetivo: p.targetTotal,
    ofertas: m.ofertas.map((o) => {
      const celda = o.celdas.find((c) => c.budgetItemId === p.budgetItemId);
      return {
        precio: celda?.unitPrice ?? null,
        importe: celda?.totalAmount ?? null,
      };
    }),
  }));
  filas.push({
    code: '',
    name: 'TOTAL',
    unit: '',
    medicion: null,
    precioObjetivo: null,
    importeObjetivo: m.targetTotal,
    ofertas: m.ofertas.map((o) => ({ precio: null, importe: o.totalAmount })),
  });

  const columnas: ColumnaCsv<Fila>[] = [
    { cabecera: 'Código', valor: (f) => f.code },
    { cabecera: 'Partida', valor: (f) => f.name },
    { cabecera: 'Ud', valor: (f) => f.unit },
    { cabecera: 'Medición', valor: (f) => f.medicion, decimales: med },
    {
      cabecera: 'Precio objetivo',
      valor: (f) => f.precioObjetivo,
      decimales: med,
    },
    {
      cabecera: 'Importe objetivo',
      valor: (f) => f.importeObjetivo,
      decimales: eur,
    },
    ...m.ofertas.flatMap((o, i): ColumnaCsv<Fila>[] => {
      const nombre = `${o.contactName}${o.isAwarded ? ' (adjudicada)' : ''}`;
      return [
        {
          cabecera: `${nombre} — precio`,
          valor: (f) => f.ofertas[i].precio,
          decimales: med,
        },
        {
          cabecera: `${nombre} — importe`,
          valor: (f) => f.ofertas[i].importe,
          decimales: eur,
        },
      ];
    }),
  ];
  return toCsv(columnas, filas);
}

/** Control económico por partida, con fila de totales de la obra. */
export function csvControlEconomico(r: ResumenEconomicoDto): string {
  type Fila = Pick<
    PartidaEconomicaDto,
    | 'code'
    | 'name'
    | 'presupuestado'
    | 'facturado'
    | 'devengado'
    | 'partes'
    | 'costeReal'
    | 'pendienteServir'
    | 'comprometido'
    | 'previstoFinal'
    | 'desviacion'
    | 'desviacionPct'
  >;
  const filas: Fila[] = [
    ...r.partidas,
    {
      code: '',
      name: 'TOTAL OBRA',
      presupuestado: r.presupuestado,
      facturado: r.facturado,
      devengado: r.devengado,
      partes: r.partes,
      costeReal: r.costeReal,
      pendienteServir: r.pendienteServir,
      comprometido: r.comprometido,
      previstoFinal: r.previstoFinal,
      desviacion: sumAmounts([r.comprometido, -r.presupuestado]),
      desviacionPct: null,
    },
  ];
  const columnas: ColumnaCsv<Fila>[] = [
    { cabecera: 'Código', valor: (f) => f.code },
    { cabecera: 'Partida', valor: (f) => f.name },
    {
      cabecera: 'Presupuestado',
      valor: (f) => f.presupuestado,
      decimales: eur,
    },
    { cabecera: 'Facturado', valor: (f) => f.facturado, decimales: eur },
    {
      cabecera: 'Devengado (albaranes)',
      valor: (f) => f.devengado,
      decimales: eur,
    },
    { cabecera: 'Partes', valor: (f) => f.partes, decimales: eur },
    { cabecera: 'Coste real', valor: (f) => f.costeReal, decimales: eur },
    {
      cabecera: 'Pendiente de servir',
      valor: (f) => f.pendienteServir,
      decimales: eur,
    },
    { cabecera: 'Comprometido', valor: (f) => f.comprometido, decimales: eur },
    {
      cabecera: 'Previsto a término',
      valor: (f) => f.previstoFinal,
      decimales: eur,
    },
    { cabecera: 'Desviación', valor: (f) => f.desviacion, decimales: eur },
    { cabecera: 'Desviación %', valor: (f) => f.desviacionPct, decimales: 2 },
  ];
  return toCsv(columnas, filas);
}

/** Desglose fiscal del periodo: un bloque por tipo de operación y tipo de IVA. */
export function csvResumenFiscal(r: ResumenFiscalDto): string {
  type Fila = {
    concepto: string;
    vatPct: number | null;
    base: number | null;
    cuota: number | null;
  };
  const tipos = (concepto: string, lista: TipoIvaDto[]): Fila[] =>
    lista.map((t) => ({
      concepto,
      vatPct: t.vatPct,
      base: t.base,
      cuota: t.cuota,
    }));
  const filas: Fila[] = [
    ...tipos('IVA repercutido', r.repercutido),
    {
      concepto: 'Ventas con inversión del sujeto pasivo',
      vatPct: null,
      base: r.baseVentasIsp,
      cuota: null,
    },
    ...tipos('IVA soportado', r.soportado),
    ...tipos(
      'Autoliquidación ISP (devengado y deducible)',
      r.autoliquidacionIsp,
    ),
    {
      concepto: 'Total IVA repercutido',
      vatPct: null,
      base: null,
      cuota: r.totalRepercutido,
    },
    {
      concepto: 'Total IVA soportado',
      vatPct: null,
      base: null,
      cuota: r.totalSoportado,
    },
    {
      concepto: 'Resultado (a ingresar si es positivo)',
      vatPct: null,
      base: null,
      cuota: r.resultado,
    },
    {
      concepto: 'Retención de garantía practicada por clientes',
      vatPct: null,
      base: null,
      cuota: r.retencionGarantiaVentas,
    },
    {
      concepto: 'Retención de garantía practicada a proveedores',
      vatPct: null,
      base: null,
      cuota: r.retencionGarantiaCompras,
    },
  ];
  return toCsv(
    [
      { cabecera: 'Concepto', valor: (f: Fila) => f.concepto },
      { cabecera: 'Tipo IVA %', valor: (f: Fila) => f.vatPct, decimales: 2 },
      { cabecera: 'Base', valor: (f: Fila) => f.base, decimales: eur },
      {
        cabecera: 'Cuota / importe',
        valor: (f: Fila) => f.cuota,
        decimales: eur,
      },
    ],
    filas,
  );
}
