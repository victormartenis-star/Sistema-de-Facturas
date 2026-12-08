import { describe, expect, it } from 'vitest';
import type { BloqueoPagoDto } from '@erp/shared';
import {
  lineaRevisable,
  puedeLevantar,
  puedePropuesta,
  totalIncluido,
} from './propuestas-pago';

const p = {
  estado: 'borrador' as const,
  version: 1,
  creadaPor: 'u1',
  seleccionados: 2,
};

describe('propuestas de pago en la web', () => {
  it('respeta estado, versión, permiso y segregación', () => {
    expect(puedePropuesta(p, 'revisar', true)).toBe(true);
    expect(puedePropuesta(p, 'aprobar', true, 'u1')).toBe(false);
    expect(puedePropuesta(p, 'aprobar', true, 'u2')).toBe(true);
    expect(
      puedePropuesta({ ...p, seleccionados: 0 }, 'aprobar', true, 'u2'),
    ).toBe(false);
    expect(puedePropuesta(p, 'remesar', true)).toBe(false);
    expect(puedePropuesta({ ...p, estado: 'aprobada' }, 'remesar', true)).toBe(
      true,
    );
    expect(puedePropuesta({ ...p, estado: 'remesada' }, 'anular', true)).toBe(
      false,
    );
    expect(puedePropuesta({ ...p, version: 0 }, 'anular', true)).toBe(false);
    expect(puedePropuesta(p, 'anular', false)).toBe(false);
  });

  it('solo revisa motivos manuales o de límite y suma en BigInt', () => {
    expect(lineaRevisable(false, 'sin_saldo')).toBe(true);
    expect(lineaRevisable(false, 'bloqueado')).toBe(false);
    expect(lineaRevisable(true, null)).toBe(true);
    expect(
      totalIncluido([
        { pendienteCentimos: '9007199254740993', incluido: true },
        { pendienteCentimos: '7', incluido: false },
        { pendienteCentimos: '1', incluido: true },
      ]),
    ).toBe(9007199254740994n);
    const b = { estado: 'activo', version: 1 } as BloqueoPagoDto;
    expect(puedeLevantar(b, true)).toBe(true);
    expect(puedeLevantar({ ...b, estado: 'levantado' }, true)).toBe(false);
  });
});
