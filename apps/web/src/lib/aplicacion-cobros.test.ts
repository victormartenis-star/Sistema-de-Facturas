import { describe, expect, it } from 'vitest';
import {
  asignacionesDePropuesta,
  centimosATexto,
  puedeCobro,
  totalesAsignacion,
} from './aplicacion-cobros';

describe('aplicación de cobros en la web', () => {
  it('habilita acciones por estado, versión y permiso', () => {
    expect(
      puedeCobro({ estado: 'borrador', version: 1 }, 'aplicar', true),
    ).toBe(true);
    expect(
      puedeCobro({ estado: 'borrador', version: 1 }, 'aplicar', false),
    ).toBe(false);
    expect(puedeCobro({ estado: 'borrador', version: 0 }, 'anular', true)).toBe(
      false,
    );
    expect(
      puedeCobro({ estado: 'aplicado', version: 2 }, 'revertir', true),
    ).toBe(true);
    expect(puedeCobro({ estado: 'aplicado', version: 2 }, 'anular', true)).toBe(
      false,
    );
    expect(
      puedeCobro({ estado: 'revertido', version: 1.5 }, 'revertir', true),
    ).toBe(false);
  });

  it('suma en BigInt sin flotantes y detecta remanente o exceso', () => {
    const a = asignacionesDePropuesta({
      contactId: 'c',
      importeCentimos: '9007199254740993',
      aplicadoCentimos: '9007199254740992',
      remanenteCentimos: '1',
      lineas: [
        {
          vencimientoId: 'v',
          facturaId: 'f',
          numeroFactura: 'FV-1',
          projectId: null,
          fechaVencimiento: '2026-12-31',
          pendienteCentimos: '9007199254740992',
          importeCentimos: '9007199254740992',
          diferenciaCentimos: '0',
          pendienteRestanteCentimos: '0',
        },
      ],
    });
    expect(totalesAsignacion('9007199254740993', a)).toEqual({
      aplicado: 9007199254740992n,
      diferencias: 0n,
      remanente: 1n,
    });
    expect(totalesAsignacion('1', a)?.remanente).toBe(-9007199254740991n);
    expect(
      totalesAsignacion('1', [{ ...a[0], importeCentimos: '1.5' }]),
    ).toBeNull();
    expect(totalesAsignacion(null, a)).toBeNull();
    expect(centimosATexto('9007199254740993')).toBe('90071992547409,93');
    expect(centimosATexto('-5')).toBe('-0,05');
  });
});
