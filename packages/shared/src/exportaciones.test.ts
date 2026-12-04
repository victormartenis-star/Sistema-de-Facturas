import { describe, expect, it } from 'vitest';
import { computeResumenEconomico } from './control-economico';
import {
  csvComparativo,
  csvControlEconomico,
  csvPresupuesto,
  csvResumenFiscal,
} from './exportaciones';
import { computeResumenFiscal } from './resumen-fiscal';
import type { BudgetDetailDto } from './budgets';
import type { ComparativoMatrizDto } from './comparativos';

const lineas = (csv: string) => csv.replace('﻿', '').trim().split('\r\n');

describe('exportaciones CSV', () => {
  it('presupuesto: mediciones y precios con 4 decimales, importes con 2', () => {
    const budget = {
      items: [
        {
          level: 3,
          code: '01.001',
          parentCode: '01',
          name: 'Excavación',
          unit: 'm3',
          quantity: 50.875,
          unitPrice: 358.52,
          totalAmount: 18239.71,
        },
      ],
    } as unknown as BudgetDetailDto;
    const [cabecera, fila] = lineas(csvPresupuesto(budget));
    expect(cabecera).toBe(
      'Nivel;Código;Capítulo padre;Descripción;Ud;Medición;Precio;Importe',
    );
    expect(fila).toBe('3;01.001;01;Excavación;m3;50,8750;358,5200;18239,71');
  });

  it('comparativo: dos columnas por oferta y fila de totales', () => {
    const m = {
      targetTotal: 1000,
      partidas: [
        {
          budgetItemId: 'p1',
          code: 'P1',
          name: 'Hormigón',
          unit: 'm3',
          targetQuantity: 10,
          targetUnitPrice: 100,
          targetTotal: 1000,
        },
      ],
      ofertas: [
        {
          contactName: 'Hormigones SA',
          isAwarded: true,
          totalAmount: 950,
          celdas: [
            {
              budgetItemId: 'p1',
              unitPrice: 95,
              quantity: 10,
              totalAmount: 950,
            },
          ],
        },
        {
          contactName: 'Áridos SL',
          isAwarded: false,
          totalAmount: 1100,
          celdas: [],
        },
      ],
    } as unknown as ComparativoMatrizDto;
    const [cabecera, fila, total] = lineas(csvComparativo(m));
    expect(cabecera).toContain('Hormigones SA (adjudicada) — precio');
    expect(cabecera).toContain('Áridos SL — importe');
    expect(fila).toBe(
      'P1;Hormigón;m3;10,0000;100,0000;1000,00;95,0000;950,00;;',
    );
    expect(total).toBe(';TOTAL;;;;1000,00;;950,00;;1100,00');
  });

  it('control económico: una fila por partida más el total de la obra', () => {
    const r = computeResumenEconomico({
      contrato: 100,
      modificadosAprobados: [],
      certificado: 0,
      facturadoCliente: 0,
      pendienteCobro: 0,
      pendientePago: 0,
      retencionGarantiaCliente: 0,
      retencionGarantiaProveedores: 0,
      partidas: [
        {
          phaseId: 'f',
          code: '01',
          name: 'A',
          presupuestado: 0.3,
          facturado: 0.1,
          devengado: 0.2,
          partes: 0.1,
          pendienteServir: 0,
        },
      ],
    });
    const filas = lineas(csvControlEconomico(r));
    expect(filas).toHaveLength(3);
    // Sin ruido de coma flotante en la desviación del total (0,4 − 0,3)
    expect(filas[2]).toContain(';0,10;');
  });

  it('resumen fiscal: bloques por tipo y resultado', () => {
    const csv = csvResumenFiscal(
      computeResumenFiscal([
        {
          kind: 'venta',
          isp: false,
          retentionAmount: 0,
          lines: [{ baseAmount: 100, vatPct: 21 }],
        },
      ]),
    );
    expect(csv).toContain('IVA repercutido;21,00;100,00;21,00');
    expect(csv).toContain('Resultado (a ingresar si es positivo);;;21,00');
  });
});
