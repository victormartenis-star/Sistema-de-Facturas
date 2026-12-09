import { describe, expect, it } from 'vitest';
import type { BloqueoCumplimientoDto } from '@erp/shared';
import {
  bloqueoDeAmbito,
  bloqueosAutomaticos,
  filasCumplimiento,
  puedeRevisarCumplimiento,
  semaforoCumplimiento,
} from './cumplimiento-pagos';

const motivos = [
  { codigo: 'doc_vencido' as const, documento: null, fecha: '2026-11-30' },
];
const b = (
  over: Partial<BloqueoCumplimientoDto> = {},
): BloqueoCumplimientoDto => ({
  id: 'c1',
  contactId: 'p1',
  proveedor: 'Andamios',
  obraId: null,
  ambito: 'documentacion',
  bloqueoPagoId: 'h1',
  estado: 'activo',
  motivos,
  texto: 'PRL/CAE',
  detectadoEn: '2026-12-08T10:00:00.000Z',
  resueltoEn: null,
  resolucion: null,
  revisadoEn: null,
  version: 1,
  ...over,
});

describe('cumplimiento PRL/CAE en propuestas de pago', () => {
  it('pinta el semáforo por bloqueo activo e incumplimiento sin sincronizar', () => {
    expect(semaforoCumplimiento({ ambitos: [], bloqueosActivos: 0 })).toBe(
      'verde',
    );
    const ambito = { obraId: null, ambito: 'documentacion' as const, motivos };
    expect(
      semaforoCumplimiento({ ambitos: [ambito], bloqueosActivos: 0 }),
    ).toBe('ambar');
    expect(
      semaforoCumplimiento({ ambitos: [ambito], bloqueosActivos: 1 }),
    ).toBe('rojo');
  });

  it('localiza el bloqueo activo de cada ámbito por proveedor y obra', () => {
    const lista = [
      b(),
      b({ id: 'c2', ambito: 'cae_obra', obraId: 'o1', bloqueoPagoId: 'h2' }),
      b({ id: 'c3', estado: 'resuelto', bloqueoPagoId: 'h3' }),
    ];
    expect(bloqueoDeAmbito(lista, 'p1', 'documentacion', null)?.id).toBe('c1');
    expect(bloqueoDeAmbito(lista, 'p1', 'cae_obra', 'o1')?.id).toBe('c2');
    expect(bloqueoDeAmbito(lista, 'p1', 'cae_obra', 'o2')).toBeUndefined();
    expect([...bloqueosAutomaticos(lista)]).toEqual(['h1', 'h2']);
  });

  it('arma las filas: ámbitos incumplidos, bloqueos ya cumplidos o al día', () => {
    const ambito = { obraId: null, ambito: 'documentacion' as const, motivos };
    const activo = b();
    const cae = b({ id: 'c2', ambito: 'cae_obra', obraId: 'o1' });
    expect(
      filasCumplimiento({ contactId: 'p1', ambitos: [ambito] }, [activo, cae]),
    ).toEqual([
      { ...ambito, bloqueo: activo, cumpleYa: false },
      {
        ambito: 'cae_obra',
        obraId: 'o1',
        motivos: [],
        bloqueo: cae,
        cumpleYa: true,
      },
    ]);
    const [alDia] = filasCumplimiento({ contactId: 'p2', ambitos: [] }, [
      activo,
    ]);
    expect(alDia).toMatchObject({ ambito: null, bloqueo: undefined });
  });

  it('solo revisa bloqueos activos con versión positiva y permiso', () => {
    expect(puedeRevisarCumplimiento(b(), true)).toBe(true);
    expect(puedeRevisarCumplimiento(b(), false)).toBe(false);
    expect(puedeRevisarCumplimiento(b({ version: 0 }), true)).toBe(false);
    expect(puedeRevisarCumplimiento(b({ estado: 'resuelto' }), true)).toBe(
      false,
    );
  });
});
