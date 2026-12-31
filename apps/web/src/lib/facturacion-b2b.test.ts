import { describe, expect, it } from 'vitest';
import type { FacturaB2bDto, TransporteDto } from '@erp/shared';
import {
  aEscalado,
  euros,
  puedeEmitirFacturaB2b,
  puedeRectificarFacturaB2b,
  puedeTransporte,
} from './facturacion-b2b';

const factura = (p: Partial<FacturaB2bDto>) =>
  ({
    estado: 'borrador',
    rectificaId: null,
    version: 1,
    ...p,
  }) as FacturaB2bDto;
const transporte = (p: Partial<TransporteDto>) =>
  ({
    estado: 'borrador',
    estadoFiscal: 'sin_factura',
    version: 1,
    ...p,
  }) as TransporteDto;

describe('facturación B2B en la web', () => {
  it('convierte decimales a enteros escalados sin flotantes', () => {
    expect(aEscalado('1.000,0050'.replace('.', ''), 4)).toBe('10000050');
    expect(aEscalado('2,5', 3)).toBe('2500');
    expect(aEscalado('0.1', 2)).toBe('10');
    expect(aEscalado('1,23456', 4)).toBeNull();
    expect(aEscalado('-1', 3)).toBeNull();
    expect(aEscalado('-1', 3, { negativo: true })).toBe('-1000');
    expect(aEscalado('abc', 2)).toBeNull();
    expect(euros('123456')).toBe(1234.56);
  });

  it('solo emite borradores y rectifica emitidas ordinarias con versión válida', () => {
    expect(puedeEmitirFacturaB2b(factura({}), true)).toBe(true);
    expect(puedeEmitirFacturaB2b(factura({}), false)).toBe(false);
    expect(puedeEmitirFacturaB2b(factura({ version: 0 }), true)).toBe(false);
    expect(
      puedeRectificarFacturaB2b(factura({ estado: 'emitida' }), true),
    ).toBe(true);
    expect(
      puedeRectificarFacturaB2b(
        factura({ estado: 'emitida', rectificaId: '1' }),
        true,
      ),
    ).toBe(false);
  });

  it('sigue las transiciones del transporte fiscal', () => {
    expect(puedeTransporte(transporte({}), 'expedir', true)).toBe(true);
    expect(puedeTransporte(transporte({}), 'entregar', true)).toBe(false);
    expect(
      puedeTransporte(transporte({ estado: 'expedido' }), 'vincular', true),
    ).toBe(true);
    expect(
      puedeTransporte(
        transporte({ estado: 'entregado', estadoFiscal: 'facturado' }),
        'anular',
        true,
      ),
    ).toBe(false);
    expect(puedeTransporte(transporte({ version: 1.5 }), 'expedir', true)).toBe(
      false,
    );
  });
});
