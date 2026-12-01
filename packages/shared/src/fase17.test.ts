import { describe, expect, it } from 'vitest';
import {
  OPERACIONES_APROBACION,
  OPERACION_APROBACION_LABELS,
  PUERTA_APROBACION_LABELS,
} from './aprobaciones';
import {
  ESTADOS_PROPUESTA_LIBERACION,
  PROPUESTA_LIBERACION_TRANSITIONS,
  anularPropuestaLiberacionSchema,
  creadorSegunAuditoria,
  excluidosAvisoAprobacion,
  importeAprobadoVigente,
  modoSodEfectivo,
  propuestaLiberacionSchema,
  remesaSujetaAprobacion,
  sodCreadorAprobador,
} from './grc-operaciones';
import { decidirPaso } from './grc';
import { TITULO_POR_CODIGO } from './errores';
import { ERRORES_GRC_OPERACIONES } from './grc-operaciones';

const U = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('Fase 17 · operaciones de aprobación', () => {
  it('incluye remesas y liberaciones con etiqueta y puerta', () => {
    expect(OPERACIONES_APROBACION).toEqual(
      expect.arrayContaining(['remesa_sepa', 'liberacion_retencion']),
    );
    for (const o of OPERACIONES_APROBACION) {
      expect(OPERACION_APROBACION_LABELS[o]).toBeTruthy();
      expect(PUERTA_APROBACION_LABELS[o]).toBeTruthy();
    }
  });

  it('cataloga los códigos de error nuevos', () => {
    for (const c of ERRORES_GRC_OPERACIONES)
      expect(TITULO_POR_CODIGO[c]).toBeTruthy();
  });
});

describe('Fase 17 · SoD creador–aprobador', () => {
  it('el creador es la primera alta de la auditoría', () => {
    expect(
      creadorSegunAuditoria([
        { action: 'update', userId: U(9), sequenceNumber: 1 },
        { action: 'create', userId: U(2), sequenceNumber: 7 },
        { action: 'create', userId: U(1), sequenceNumber: 3 },
      ]),
    ).toBe(U(1));
    expect(creadorSegunAuditoria([])).toBeNull();
    expect(
      creadorSegunAuditoria([
        { action: 'update', userId: U(1), sequenceNumber: 1 },
      ]),
    ).toBeNull();
  });

  it('modo efectivo: por defecto audita y los fijos siempre bloquean', () => {
    expect(modoSodEfectivo('creador_aprueba', {})).toBe('auditar');
    expect(
      modoSodEfectivo('creador_aprueba', { creador_aprueba: 'bloquear' }),
    ).toBe('bloquear');
    expect(
      modoSodEfectivo('solicitante_aprueba', {
        solicitante_aprueba: 'auditar',
      }),
    ).toBe('bloquear');
  });

  it('detecta el conflicto directo y como delegado, y su efecto por política', () => {
    expect(
      sodCreadorAprobador({ creadorId: U(1), usuarioId: U(2), politica: {} }),
    ).toEqual({ conflicto: false, modo: 'auditar', efecto: 'ninguno' });
    expect(
      sodCreadorAprobador({ creadorId: U(1), usuarioId: U(1), politica: {} }),
    ).toMatchObject({ conflicto: true, efecto: 'auditoria' });
    expect(
      sodCreadorAprobador({
        creadorId: U(1),
        usuarioId: U(2),
        enNombreDe: U(1),
        politica: { creador_aprueba: 'bloquear' },
      }),
    ).toMatchObject({ conflicto: true, efecto: 'bloqueo' });
    expect(
      sodCreadorAprobador({
        creadorId: U(1),
        usuarioId: U(1),
        politica: { creador_aprueba: 'justificar' },
      }).efecto,
    ).toBe('justificacion');
    expect(
      sodCreadorAprobador({ creadorId: null, usuarioId: U(1), politica: {} })
        .conflicto,
    ).toBe(false);
  });

  it('coincide con decidirPaso para el creador de un pedido', () => {
    const base = {
      paso: { rolRequerido: 'gerente' as const, aprobadorId: null },
      usuario: { id: U(1), rol: 'gerente' },
      solicitanteId: U(5),
      creadorId: U(1),
      aprobadoresPrevios: [],
      delegaciones: [],
      hoy: '2026-12-01',
    };
    expect(
      decidirPaso({ ...base, politica: { creador_aprueba: 'bloquear' } })
        .impedimento,
    ).toBe('SOD_CONFLICT');
    expect(decidirPaso({ ...base, politica: {} }).impedimento).toBeNull();
  });

  it('excluye del aviso al creador solo si su conflicto se bloquea', () => {
    const p = {
      solicitanteId: U(3),
      creadorId: U(1),
      aprobadoresPrevios: [U(2)],
    };
    expect(excluidosAvisoAprobacion({ ...p, politica: {} })).toEqual([
      U(2),
      U(3),
    ]);
    expect(
      excluidosAvisoAprobacion({
        ...p,
        politica: { creador_aprueba: 'bloquear' },
      }),
    ).toEqual([U(1), U(2), U(3)]);
    expect(
      excluidosAvisoAprobacion({
        solicitanteId: null,
        creadorId: null,
        aprobadoresPrevios: [],
        politica: { creador_aprueba: 'bloquear' },
      }),
    ).toEqual([]);
  });
});

describe('Fase 17 · remesas y propuestas de liberación', () => {
  it('solo las transferencias pasan por aprobación', () => {
    expect(remesaSujetaAprobacion('transferencia')).toBe(true);
    expect(remesaSujetaAprobacion('adeudo')).toBe(false);
  });

  it('el importe ejecutado debe ser exactamente el aprobado (céntimos)', () => {
    expect(importeAprobadoVigente('1500.00', 1500)).toEqual({
      vigente: true,
      diferencia: 0n,
    });
    expect(importeAprobadoVigente('1500.00', '1499.99')).toEqual({
      vigente: false,
      diferencia: -1n,
    });
    expect(importeAprobadoVigente(0.1 + 0.2, '0.30').vigente).toBe(true);
    expect(importeAprobadoVigente('9999999999.99', '10000000000.00')).toEqual({
      vigente: false,
      diferencia: 1n,
    });
  });

  it('la propuesta solo sale de pendiente', () => {
    expect(ESTADOS_PROPUESTA_LIBERACION).toEqual([
      'pendiente',
      'ejecutada',
      'anulada',
    ]);
    expect(PROPUESTA_LIBERACION_TRANSITIONS.pendiente).toEqual([
      'ejecutada',
      'anulada',
    ]);
    expect(PROPUESTA_LIBERACION_TRANSITIONS.ejecutada).toEqual([]);
    expect(PROPUESTA_LIBERACION_TRANSITIONS.anulada).toEqual([]);
  });

  it('valida la propuesta como una liberación y exige motivo al anular', () => {
    const ok = propuestaLiberacionSchema.safeParse({
      tipo: 'hito',
      fecha: '2026-12-01',
      vencimientoIds: [U(1)],
      motivo: 'Recepción provisional',
    });
    expect(ok.success).toBe(true);
    expect(
      propuestaLiberacionSchema.safeParse({
        tipo: 'aval',
        fecha: '2026-12-01',
        vencimientoIds: [U(1)],
        motivo: 'Sin aval',
      }).success,
    ).toBe(false);
    expect(
      anularPropuestaLiberacionSchema.safeParse({ motivo: 'no' }).success,
    ).toBe(false);
  });
});
