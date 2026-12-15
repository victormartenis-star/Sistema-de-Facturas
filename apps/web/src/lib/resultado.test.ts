import { expect, it } from 'vitest';
import type { AsientoDto } from '@erp/shared';
import {
  apuntesAjustables,
  bloqueoAprobacion,
  importeOCero,
} from './resultado';

it('no deja aprobar a quien prepara ni a quien fijó los parámetros', () => {
  const doc = (concepto: 'seguros' | 'impuesto') => ({
    preparadoPor: 'a',
    lineas: [{ concepto }],
  });
  const parametros = { actualizadoPor: 'b' };
  expect(bloqueoAprobacion(doc('seguros'), null, 'a')).toMatch(/preparaste/);
  expect(bloqueoAprobacion(doc('impuesto'), parametros, 'b')).toMatch(
    /parámetros/,
  );
  expect(bloqueoAprobacion(doc('seguros'), parametros, 'b')).toBeNull();
  expect(bloqueoAprobacion(doc('impuesto'), parametros, 'c')).toBeNull();
});

it('solo ofrece apuntes ajustables y distingue las líneas de una cuenta', () => {
  const linea = (id: string, cuenta: string, debe: number, haber = 0) => ({
    id,
    cuenta,
    debe,
    haber,
    concepto: null,
  });
  const asiento = {
    numero: 7,
    concepto: 'Gasto',
    estado: 'contabilizado',
    origen: 'manual',
    anulaAId: null,
    lineas: [
      linea('a', '6250', 10.1),
      linea('b', '6250', 0, 5),
      linea('c', '5720', 0, 5.1),
      linea('d', '6810', 1),
    ],
  } as unknown as AsientoDto;
  expect(apuntesAjustables([asiento])).toEqual([
    { id: 'a', texto: 'Asiento 7, línea 1 · 6250 · debe 10,10 € · Gasto' },
    { id: 'b', texto: 'Asiento 7, línea 2 · 6250 · haber 5,00 € · Gasto' },
  ]);
  expect(
    apuntesAjustables([
      { ...asiento, estado: 'anulado' },
      { ...asiento, anulaAId: 'x' },
      { ...asiento, origen: 'cierre_ejercicio' },
      { ...asiento, origen: 'regularizacion_ejercicio' },
    ]),
  ).toEqual([]);
});

it('admite cero y conserva los céntimos exactos', () => {
  expect(importeOCero('0')).toBe('0');
  expect(importeOCero('0,00')).toBe('0');
  expect(importeOCero('90.071.992.547.409,93')).toBe('9007199254740993');
  expect(importeOCero('1,234')).toBeNull();
  expect(importeOCero('')).toBeNull();
});
