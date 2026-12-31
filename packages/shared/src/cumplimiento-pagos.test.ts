import { describe, expect, it } from 'vitest';
import {
  evaluarCumplimientoPago,
  impactoBloqueoCumplimiento,
  planificarSincronizacionCumplimiento,
  textoMotivosCumplimiento,
  type DocumentoCumplimiento,
} from './cumplimiento-pagos';

const hoy = '2026-12-08';
const vigentes: DocumentoCumplimiento[] = [
  { tipo: 'plan_seguridad', rechazado: false, caduca: null },
  { tipo: 'seguro_rc', rechazado: false, caduca: '2027-06-30' },
  { tipo: 'certificado_ss', rechazado: false, caduca: '2026-12-08' },
  { tipo: 'rea', rechazado: false, caduca: '2027-01-31' },
];
const base = {
  hoy,
  requiere: true,
  documentos: vigentes,
  exencionHasta: null,
  cae: [],
};

describe('bloqueo automático de pagos por PRL/CAE', () => {
  it('detecta documentación caducada, rechazada o ausente; el día de caducidad aún vale', () => {
    expect(evaluarCumplimientoPago(base).ambitos).toEqual([]);
    const r = evaluarCumplimientoPago({
      ...base,
      documentos: [
        { tipo: 'seguro_rc', rechazado: false, caduca: '2026-12-07' },
        { tipo: 'certificado_ss', rechazado: true, caduca: '2027-12-31' },
        { tipo: 'rea', rechazado: false, caduca: '2026-01-01' },
        { tipo: 'rea', rechazado: false, caduca: '2027-01-01' },
      ],
    });
    expect(r.ambitos).toEqual([
      {
        obraId: null,
        ambito: 'documentacion',
        motivos: [
          { codigo: 'doc_falta', documento: 'plan_seguridad', fecha: null },
          {
            codigo: 'doc_vencido',
            documento: 'seguro_rc',
            fecha: '2026-12-07',
          },
          { codigo: 'doc_rechazado', documento: 'certificado_ss', fecha: null },
        ],
      },
    ]);
    expect(textoMotivosCumplimiento(r.ambitos[0].motivos)).toContain(
      'caducado el 2026-12-07',
    );
  });

  it('la exención y el fin de la exigencia levantan la documentación, no la CAE de obra', () => {
    const cae = [
      { obraId: 'o2', estado: 'habilitada' as const, hasta: '2026-12-07' },
      { obraId: 'o1', estado: 'suspendida' as const, hasta: '2027-12-31' },
      { obraId: 'o3', estado: 'habilitada' as const, hasta: hoy },
    ];
    const r = evaluarCumplimientoPago({
      ...base,
      documentos: [],
      exencionHasta: hoy,
      cae,
    });
    expect(r.exento).toBe(true);
    expect(r.resolucionDocumentacion).toBe('exencion');
    expect(r.ambitos.map((a) => [a.obraId, a.motivos[0].codigo])).toEqual([
      ['o1', 'cae_suspendida'],
      ['o2', 'cae_caducada'],
    ]);
    const n = evaluarCumplimientoPago({
      ...base,
      requiere: false,
      documentos: [],
    });
    expect([n.ambitos, n.resolucionDocumentacion]).toEqual([[], 'no_aplica']);
    expect(
      evaluarCumplimientoPago({
        ...base,
        documentos: [],
        exencionHasta: '2026-12-07',
      }).ambitos,
    ).toHaveLength(1);
  });

  it('planifica activar, actualizar y resolver de forma determinista', () => {
    const ev = evaluarCumplimientoPago({
      ...base,
      documentos: vigentes.slice(1),
      cae: [{ obraId: 'o1', estado: 'suspendida', hasta: '2027-01-01' }],
    });
    const plan = planificarSincronizacionCumplimiento(ev, [
      { id: 'b', obraId: null, motivos: [] },
      { id: 'a', obraId: 'o9', motivos: [] },
    ]);
    expect(plan.activar.map((a) => a.obraId)).toEqual(['o1']);
    expect(plan.actualizar).toEqual([
      { id: 'b', motivos: ev.ambitos[0].motivos },
    ]);
    expect(plan.resolver).toEqual([{ id: 'a', resolucion: 'regularizada' }]);
    // Mismos motivos con otro orden de claves (JSONB): sin cambios.
    const reordenados = ev.ambitos.map((x) => ({
      id: x.obraId ?? 'doc',
      obraId: x.obraId,
      motivos: x.motivos.map((m) => ({
        fecha: m.fecha,
        codigo: m.codigo,
        documento: m.documento,
      })),
    }));
    expect(planificarSincronizacionCumplimiento(ev, reordenados)).toEqual({
      activar: [],
      actualizar: [],
      resolver: [],
    });
    const limpio = planificarSincronizacionCumplimiento(
      evaluarCumplimientoPago(base),
      [{ id: 'b', obraId: null, motivos: [] }],
    );
    expect(limpio).toEqual({
      activar: [],
      actualizar: [],
      resolver: [{ id: 'b', resolucion: 'regularizada' }],
    });
  });

  it('calcula el importe retenido en BigInt por ámbito', () => {
    const v = [
      {
        id: 'v1',
        contactId: 'c1',
        obras: ['o1'],
        pendiente: 9007199254740993n,
      },
      { id: 'v2', contactId: 'c1', obras: ['o2'], pendiente: 7n },
      { id: 'v3', contactId: 'c2', obras: ['o1'], pendiente: 5n },
      { id: 'v4', contactId: 'c1', obras: ['o1'], pendiente: 0n },
    ];
    expect(
      impactoBloqueoCumplimiento(v, [{ contactId: 'c1', obraId: 'o1' }]),
    ).toEqual({ afectados: ['v1'], retenido: 9007199254740993n });
    expect(
      impactoBloqueoCumplimiento(v, [{ contactId: 'c1', obraId: null }]),
    ).toEqual({ afectados: ['v1', 'v2'], retenido: 9007199254741000n });
  });
});
