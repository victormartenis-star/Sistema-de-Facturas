import { expect, it } from 'vitest';
import type { CotejoRecepcionesDto } from '@erp/shared';
import { puedeAprobarCotejo } from './cotejo-recepciones';

const linea = {
  lineaFacturaId: '11111111-1111-4111-8111-111111111111',
  lineaPedidoId: '22222222-2222-4222-8222-222222222222',
  cantidadPedidaMilesimas: '10000',
  precioUnitarioPedido: '1.0000',
  precioUnitarioFacturado: '1.0000',
  cantidadFacturadaMilesimas: '10000',
  sinRecepcionMilesimas: '0',
  facturaCentimos: '1000',
  recibidoCentimos: '1000',
  diferenciaCentimos: '0',
  costeDirectoCentimos: '0',
  valorStockCentimos: '1000',
  imputaciones: [],
};
const base: CotejoRecepcionesDto = {
  facturaId: '33333333-3333-4333-8333-333333333333',
  version: 2,
  bloqueada: false,
  aplicado: false,
  motivos: [],
  lineas: [linea],
};
const ok = { borrador: true, permitido: true };

it('aprueba solo un borrador cotejado, permitido y sin bloqueo', () => {
  expect(puedeAprobarCotejo(base, ok)).toBe(true);
  expect(puedeAprobarCotejo(undefined, ok)).toBe(false);
  expect(puedeAprobarCotejo(base, { ...ok, permitido: false })).toBe(false);
  expect(puedeAprobarCotejo(base, { ...ok, borrador: false })).toBe(false);
  expect(puedeAprobarCotejo({ ...base, bloqueada: true }, ok)).toBe(false);
  expect(puedeAprobarCotejo({ ...base, aplicado: true }, ok)).toBe(false);
});

it('exige versión entera positiva para enviar If-Match salvo sin líneas', () => {
  for (const version of [0, -1, 1.5, Number.NaN])
    expect(puedeAprobarCotejo({ ...base, version }, ok)).toBe(false);
  expect(puedeAprobarCotejo({ ...base, version: 0, lineas: [] }, ok)).toBe(
    true,
  );
});
