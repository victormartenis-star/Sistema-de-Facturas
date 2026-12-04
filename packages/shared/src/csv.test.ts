import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';
import {
  ejercicioDe,
  esNumeroProvisional,
  formatearNumeroFactura,
} from './numeracion';

describe('toCsv', () => {
  const columnas = [
    { cabecera: 'Código', valor: (f: Fila) => f.code },
    { cabecera: 'Descripción', valor: (f: Fila) => f.name },
    { cabecera: 'Importe', valor: (f: Fila) => f.amount, decimales: 2 },
  ];
  interface Fila {
    code: string;
    name: string;
    amount: number | null;
  }

  it('BOM, separador ; y decimales con coma para Excel en español', () => {
    const csv = toCsv(columnas, [
      { code: '01.01', name: 'Excavación', amount: 1234.5 },
    ]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe(
      '﻿Código;Descripción;Importe\r\n01.01;Excavación;1234,50\r\n',
    );
  });

  it('entrecomilla textos con ; comillas o saltos de línea', () => {
    const csv = toCsv(columnas, [
      { code: 'A', name: 'Muro "tipo 1"; 30 cm\nhormigón', amount: 1 },
    ]);
    expect(csv).toContain('"Muro ""tipo 1""; 30 cm\nhormigón"');
  });

  it('neutraliza fórmulas (inyección CSV) pero no números negativos', () => {
    const csv = toCsv(columnas, [
      { code: '=HYPERLINK("x")', name: '@SUM(A1)', amount: -5 },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain(';-5,00');
  });

  it('nulos como celda vacía', () => {
    expect(toCsv(columnas, [{ code: 'X', name: 'Y', amount: null }])).toContain(
      'X;Y;\r\n',
    );
  });
});

describe('numeración de facturas', () => {
  it('serie + ejercicio + correlativo de 6 dígitos', () => {
    expect(formatearNumeroFactura('F', 2026, 42)).toBe('F2026-000042');
    expect(formatearNumeroFactura('R', 2027, 1)).toBe('R2027-000001');
  });

  it('rechaza correlativos no válidos', () => {
    expect(() => formatearNumeroFactura('F', 2026, 0)).toThrow();
    expect(() => formatearNumeroFactura('F', 2026, 1.5)).toThrow();
  });

  it('ejercicio y número provisional', () => {
    expect(ejercicioDe('2026-12-31')).toBe(2026);
    expect(esNumeroProvisional('BORRADOR-1a2b3c4d')).toBe(true);
    expect(esNumeroProvisional('F2026-000001')).toBe(false);
  });
});
