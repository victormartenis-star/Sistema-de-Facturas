import { describe, expect, it } from 'vitest';
import {
  computeParteMaquinariaCost,
  computePartePersonalCost,
} from './partes-diarios';
import {
  asignacionCubreFecha,
  asignacionObraCreateSchema,
  caeHabilitacionCreateSchema,
  caeHabilitacionUpdateSchema,
  combinarControlPrlCae,
  costeParteCentimos,
  costeParteMaquinariaCentimos,
  evaluarCaeSubcontrata,
  evaluarPrlTrabajador,
  horasACentesimas,
  requisitoPrlCreateSchema,
  resumenControlPrlCae,
  validarHorasDia,
  type DocumentoEmpresaEvaluable,
  type RequisitoPrlEvaluable,
} from './laboral';

const OBRA = 'obra-1';

function docsCompletos(caducidad: string | null): RequisitoPrlEvaluable[] {
  return (
    ['formacion_prl', 'reconocimiento_medico', 'entrega_epi'] as const
  ).map((tipo) => ({
    tipo,
    projectId: null,
    fechaEmision: '2026-01-01',
    fechaCaducidad: caducidad,
    rechazado: false,
  }));
}

function docsEmpresa(vto: string): DocumentoEmpresaEvaluable[] {
  return (['plan_seguridad', 'seguro_rc', 'certificado_ss'] as const).map(
    (docType) => ({
      docType,
      fechaEmision: '2026-01-01',
      fechaVencimiento: vto,
      rechazado: false,
    }),
  );
}

describe('Fase 20 — coste de partes en BigInt', () => {
  it('calcula horas ordinarias + extra en céntimos con un solo redondeo', () => {
    expect(
      costeParteCentimos({
        ordinaryHours: 8,
        overtimeHours: 2,
        ordinaryRate: 25,
        overtimeRate: 32.5,
      }),
    ).toBe(26500n);
    // 7,33 h × 17,77 €/h = 130,2541 → 130,25
    expect(
      costeParteCentimos({
        ordinaryHours: '7.33',
        overtimeHours: 0,
        ordinaryRate: '17.77',
        overtimeRate: 0,
      }),
    ).toBe(13025n);
  });

  it('coincide con el cálculo histórico en importes habituales', () => {
    const e = {
      ordinaryHours: 6.5,
      overtimeHours: 1.25,
      ordinaryRate: 21.4,
      overtimeRate: 28.1,
    };
    expect(Number(costeParteCentimos(e)) / 100).toBe(
      computePartePersonalCost(e),
    );
  });

  it('no muta la entrada', () => {
    const e = Object.freeze({
      ordinaryHours: 1,
      overtimeHours: 0,
      ordinaryRate: 10,
      overtimeRate: 0,
    });
    expect(costeParteCentimos(e)).toBe(1000n);
  });

  it('maquinaria: horas × tarifa en céntimos, igual que el cálculo histórico', () => {
    expect(costeParteMaquinariaCentimos({ hoursUsed: 4, hourlyRate: 50 })).toBe(
      20000n,
    );
    expect(
      costeParteMaquinariaCentimos({ hoursUsed: '7.25', hourlyRate: '33.33' }),
    ).toBe(24164n);
    expect(
      Number(
        costeParteMaquinariaCentimos({ hoursUsed: 6.5, hourlyRate: 41.2 }),
      ) / 100,
    ).toBe(computeParteMaquinariaCost({ hoursUsed: 6.5, hourlyRate: 41.2 }));
  });

  it('convierte horas a centésimas sin coma flotante', () => {
    expect(horasACentesimas('7.5')).toBe(750n);
    expect(horasACentesimas(0.1 + 0.2)).toBe(30n);
  });

  it('valida el máximo de 24 h por trabajador y día', () => {
    expect(validarHorasDia([800n, 800n], 800n).ok).toBe(true);
    const r = validarHorasDia([1600n], 900n);
    expect(r.ok).toBe(false);
    expect(r.excesoCentesimas).toBe(100n);
    expect(r.totalCentesimas).toBe(2500n);
  });
});

describe('Fase 20 — vigencia PRL del trabajador', () => {
  it('conforme con los tres requisitos obligatorios vigentes', () => {
    const r = evaluarPrlTrabajador(
      docsCompletos('2027-12-31'),
      '2026-06-01',
      OBRA,
    );
    expect(r.estado).toBe('conforme');
    expect(r.bloqueos).toEqual([]);
  });

  it('documentación permanente (sin caducidad) es conforme', () => {
    expect(
      evaluarPrlTrabajador(docsCompletos(null), '2030-01-01', OBRA).estado,
    ).toBe('conforme');
  });

  it('bloquea por requisito faltante', () => {
    const docs = docsCompletos('2027-12-31').filter(
      (d) => d.tipo !== 'reconocimiento_medico',
    );
    const r = evaluarPrlTrabajador(docs, '2026-06-01', OBRA);
    expect(r.estado).toBe('no_conforme');
    expect(r.bloqueos.map((b) => b.codigo)).toEqual(['PRL_FALTANTE']);
  });

  it('bloquea por requisito caducado en la fecha de trabajo', () => {
    const r = evaluarPrlTrabajador(
      docsCompletos('2026-05-31'),
      '2026-06-01',
      OBRA,
    );
    expect(r.estado).toBe('no_conforme');
    expect(r.bloqueos.every((b) => b.codigo === 'PRL_CADUCADO')).toBe(true);
    expect(r.bloqueos).toHaveLength(3);
  });

  it('el día de caducidad todavía es válido y genera aviso', () => {
    const r = evaluarPrlTrabajador(
      docsCompletos('2026-06-01'),
      '2026-06-01',
      OBRA,
    );
    expect(r.estado).toBe('con_avisos');
    expect(r.avisos[0]?.codigo).toBe('PRL_PROXIMO_VENCIMIENTO');
  });

  it('ignora documentos rechazados, futuros o de otra obra', () => {
    const docs: RequisitoPrlEvaluable[] = [
      ...docsCompletos('2027-12-31').filter((d) => d.tipo !== 'entrega_epi'),
      {
        tipo: 'entrega_epi',
        projectId: null,
        fechaEmision: '2026-01-01',
        fechaCaducidad: null,
        rechazado: true,
      },
      {
        tipo: 'entrega_epi',
        projectId: 'otra-obra',
        fechaEmision: '2026-01-01',
        fechaCaducidad: null,
        rechazado: false,
      },
      {
        tipo: 'entrega_epi',
        projectId: OBRA,
        fechaEmision: '2026-07-01',
        fechaCaducidad: null,
        rechazado: false,
      },
    ];
    expect(evaluarPrlTrabajador(docs, '2026-06-01', OBRA).estado).toBe(
      'no_conforme',
    );
    // El de la propia obra ya emitido sí cuenta
    expect(evaluarPrlTrabajador(docs, '2026-07-02', OBRA).estado).toBe(
      'conforme',
    );
  });
});

describe('Fase 20 — habilitación CAE de subcontratas', () => {
  const habilitacion = {
    estado: 'habilitada' as const,
    fechaDesde: '2026-01-01',
    fechaHasta: '2026-12-31',
  };

  it('conforme con habilitación vigente y documentación de empresa', () => {
    const r = evaluarCaeSubcontrata({
      habilitacion,
      documentos: docsEmpresa('2027-06-30'),
      fecha: '2026-06-01',
    });
    expect(r.estado).toBe('conforme');
  });

  it('bloquea sin habilitación, suspendida o fuera de vigencia', () => {
    const docs = docsEmpresa('2027-06-30');
    expect(
      evaluarCaeSubcontrata({
        habilitacion: null,
        documentos: docs,
        fecha: '2026-06-01',
      }).bloqueos[0]?.codigo,
    ).toBe('CAE_SIN_HABILITACION');
    expect(
      evaluarCaeSubcontrata({
        habilitacion: { ...habilitacion, estado: 'suspendida' },
        documentos: docs,
        fecha: '2026-06-01',
      }).bloqueos[0]?.codigo,
    ).toBe('CAE_SUSPENDIDA');
    expect(
      evaluarCaeSubcontrata({
        habilitacion,
        documentos: docs,
        fecha: '2027-01-01',
      }).bloqueos[0]?.codigo,
    ).toBe('CAE_HABILITACION_VENCIDA');
  });

  it('bloquea con documentación de empresa vencida o rechazada', () => {
    const docs = docsEmpresa('2027-06-30');
    docs[0] = { ...docs[0]!, rechazado: true };
    docs[1] = { ...docs[1]!, fechaVencimiento: '2026-05-01' };
    const r = evaluarCaeSubcontrata({
      habilitacion,
      documentos: docs,
      fecha: '2026-06-01',
    });
    expect(r.estado).toBe('no_conforme');
    expect(r.bloqueos).toHaveLength(2);
  });

  it('avisa cuando la habilitación vence pronto', () => {
    const r = evaluarCaeSubcontrata({
      habilitacion,
      documentos: docsEmpresa('2027-06-30'),
      fecha: '2026-12-15',
    });
    expect(r.estado).toBe('con_avisos');
  });
});

describe('Fase 20 — asignaciones y combinación', () => {
  it('la asignación cubre la fecha entre desde y hasta (incluidos)', () => {
    const a = [
      {
        fechaDesde: '2026-03-01',
        fechaHasta: '2026-03-31',
        estado: 'finalizada' as const,
      },
    ];
    expect(asignacionCubreFecha(a, '2026-03-01')).toBe(true);
    expect(asignacionCubreFecha(a, '2026-03-31')).toBe(true);
    expect(asignacionCubreFecha(a, '2026-04-01')).toBe(false);
    expect(
      asignacionCubreFecha(
        [{ fechaDesde: '2026-03-01', fechaHasta: null, estado: 'activa' }],
        '2030-01-01',
      ),
    ).toBe(true);
  });

  it('combina PRL y CAE: cualquier bloqueo hace no conforme', () => {
    const ok = { estado: 'conforme' as const, bloqueos: [], avisos: [] };
    const aviso = {
      estado: 'con_avisos' as const,
      bloqueos: [],
      avisos: [{ codigo: 'X', mensaje: 'x' }],
    };
    const ko = {
      estado: 'no_conforme' as const,
      bloqueos: [{ codigo: 'Y', mensaje: 'y' }],
      avisos: [],
    };
    expect(combinarControlPrlCae(ok, null).estado).toBe('conforme');
    expect(combinarControlPrlCae(ok, aviso).estado).toBe('con_avisos');
    expect(combinarControlPrlCae(aviso, ko).estado).toBe('no_conforme');
    expect(resumenControlPrlCae([ok, aviso, ko, ko])).toEqual({
      conforme: 1,
      con_avisos: 1,
      no_conforme: 2,
    });
  });

  it('los esquemas rechazan fechas invertidas y suspensión sin motivo', () => {
    expect(
      requisitoPrlCreateSchema.safeParse({
        tipo: 'formacion_prl',
        fechaEmision: '2026-05-01',
        fechaCaducidad: '2026-04-01',
      }).success,
    ).toBe(false);
    expect(
      asignacionObraCreateSchema.safeParse({
        trabajadorId: '00000000-0000-4000-8000-000000000000',
        fechaDesde: '2026-05-01',
        fechaHasta: '2026-04-01',
      }).success,
    ).toBe(false);
    expect(
      caeHabilitacionCreateSchema.safeParse({
        proveedorId: '00000000-0000-4000-8000-000000000000',
        fechaDesde: '2026-05-01',
        fechaHasta: '2026-04-30',
      }).success,
    ).toBe(false);
    expect(
      caeHabilitacionUpdateSchema.safeParse({ estado: 'suspendida' }).success,
    ).toBe(false);
    expect(
      caeHabilitacionUpdateSchema.safeParse({
        estado: 'suspendida',
        motivo: 'TC2 caducado',
      }).success,
    ).toBe(true);
  });
});
