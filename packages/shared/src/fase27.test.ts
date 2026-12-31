import { describe, expect, it } from 'vitest';
import {
  CONFIG_PRL_CAE_DEFECTO,
  agregarImputacionLaboral,
  alertaPrlCaeRevisarSchema,
  clasificarImputacionParte,
  configPrlCaeUpdateSchema,
  decidirControlPrlCae,
  documentosCaeObligatorios,
  fechasControlCertificacion,
  imputacionLaboralQuerySchema,
  modoDeAccion,
  resolverModoControl,
  seleccionarPartesCertificables,
  totalesDto,
  validarActividadCertificacion,
  type ParteImputable,
} from './fase27';
import {
  DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS,
  evaluarCaeSubcontrata,
  type ResultadoControlPrlCae,
} from './laboral';

const NO_CONFORME: ResultadoControlPrlCae = {
  estado: 'no_conforme',
  bloqueos: [{ codigo: 'PRL_CADUCADO', mensaje: 'x' }],
  avisos: [],
};
const CON_AVISOS: ResultadoControlPrlCae = {
  estado: 'con_avisos',
  bloqueos: [],
  avisos: [{ codigo: 'PRL_PROXIMO_VENCIMIENTO', mensaje: 'x' }],
};

function parte(p: Partial<ParteImputable>): ParteImputable {
  return {
    id: p.id ?? 'p',
    trabajadorId: 't1',
    trabajadorTipo: 'propio',
    proveedorId: null,
    phaseId: null,
    workDate: '2026-10-05',
    ordinaryHours: '8',
    overtimeHours: '0',
    totalCost: '160',
    aprobado: true,
    imputacionCoste: 'obra',
    certSubcontrataId: null,
    ...p,
  };
}

describe('Fase 27 — modo de control PRL/CAE configurable', () => {
  it('por defecto reproduce la Fase 20 (hereda el interruptor de la obra)', () => {
    expect(CONFIG_PRL_CAE_DEFECTO).toMatchObject({
      modoPartes: 'obra',
      modoAsignaciones: 'obra',
      modoCertificaciones: 'obra',
      exigirTc: false,
      diasAviso: 30,
    });
    expect(resolverModoControl('obra', true)).toBe('bloqueo');
    expect(resolverModoControl('obra', false)).toBe('ninguno');
    expect(resolverModoControl('aviso', true)).toBe('aviso');
    expect(resolverModoControl('bloqueo', false)).toBe('bloqueo');
  });

  it('elige el modo de cada acción', () => {
    const c = {
      ...CONFIG_PRL_CAE_DEFECTO,
      modoPartes: 'aviso' as const,
      modoAsignaciones: 'bloqueo' as const,
      modoCertificaciones: 'obra' as const,
    };
    expect(modoDeAccion(c, 'parte_personal')).toBe('aviso');
    expect(modoDeAccion(c, 'aprobacion_parte')).toBe('aviso');
    expect(modoDeAccion(c, 'asignacion')).toBe('bloqueo');
    expect(modoDeAccion(c, 'certificacion_subcontrata')).toBe('obra');
  });

  it('solo lo no conforme bloquea o deja alerta', () => {
    expect(decidirControlPrlCae('bloqueo', NO_CONFORME)).toEqual({
      permitido: false,
      alerta: 'bloqueado',
    });
    expect(decidirControlPrlCae('aviso', NO_CONFORME)).toEqual({
      permitido: true,
      alerta: 'permitido_con_aviso',
    });
    expect(decidirControlPrlCae('ninguno', NO_CONFORME)).toEqual({
      permitido: true,
      alerta: null,
    });
    expect(decidirControlPrlCae('bloqueo', CON_AVISOS)).toEqual({
      permitido: true,
      alerta: null,
    });
  });

  it('TC1/TC2 solo se exigen si se configura', () => {
    expect(documentosCaeObligatorios(false)).toEqual(
      DOCUMENTOS_CAE_EMPRESA_OBLIGATORIOS,
    );
    expect(documentosCaeObligatorios(true)).toEqual([
      'plan_seguridad',
      'seguro_rc',
      'certificado_ss',
      'tc1',
      'tc2',
    ]);
    const docs = ['plan_seguridad', 'seguro_rc', 'certificado_ss'].map(
      (docType) => ({
        docType: docType as 'plan_seguridad',
        fechaEmision: '2026-01-01',
        fechaVencimiento: '2026-12-31',
        rechazado: false,
      }),
    );
    const hab = {
      estado: 'habilitada' as const,
      fechaDesde: '2026-01-01',
      fechaHasta: '2026-12-31',
    };
    const sinTc = evaluarCaeSubcontrata({
      habilitacion: hab,
      documentos: docs,
      fecha: '2026-06-01',
    });
    expect(sinTc.estado).toBe('conforme');
    const conTc = evaluarCaeSubcontrata({
      habilitacion: hab,
      documentos: docs,
      fecha: '2026-06-01',
      obligatorios: documentosCaeObligatorios(true),
    });
    expect(conTc.estado).toBe('no_conforme');
    expect(conTc.bloqueos.map((b) => b.codigo)).toEqual([
      'CAE_DOCUMENTO_EMPRESA',
      'CAE_DOCUMENTO_EMPRESA',
    ]);
  });

  it('una certificación se controla al final del período y al certificar', () => {
    expect(
      fechasControlCertificacion({
        fecha: '2026-11-05',
        periodoHasta: '2026-10-31',
      }),
    ).toEqual(['2026-10-31', '2026-11-05']);
    expect(
      fechasControlCertificacion({
        fecha: '2026-10-31',
        periodoHasta: '2026-10-31',
      }),
    ).toEqual(['2026-10-31']);
  });
});

describe('Fase 27 — imputación de partes sin duplicar importes', () => {
  it('clasifica el personal de subcontrata con contrato en la obra', () => {
    const contratos = new Set(['prov-A']);
    expect(
      clasificarImputacionParte(
        { tipo: 'subcontratado', proveedorId: 'prov-A' },
        contratos,
      ),
    ).toBe('certificacion_subcontrata');
    expect(
      clasificarImputacionParte(
        { tipo: 'subcontratado', proveedorId: 'prov-B' },
        contratos,
      ),
    ).toBe('obra');
    expect(
      clasificarImputacionParte(
        { tipo: 'propio', proveedorId: null },
        contratos,
      ),
    ).toBe('obra');
  });

  it('agrega en BigInt separando aprobado/pendiente y coste imputable', () => {
    const partes: ParteImputable[] = [
      parte({ id: 'a', phaseId: 'f1', totalCost: '160.10' }),
      parte({ id: 'b', aprobado: false, ordinaryHours: '4', totalCost: '80' }),
      parte({
        id: 'c',
        trabajadorTipo: 'subcontratado',
        proveedorId: 'prov-A',
        imputacionCoste: 'certificacion_subcontrata',
        ordinaryHours: '7.5',
        overtimeHours: '0.25',
        totalCost: '200.05',
        certSubcontrataId: 'cert-1',
      }),
      parte({
        id: 'd',
        trabajadorTipo: 'subcontratado',
        proveedorId: 'prov-A',
        aprobado: false,
        imputacionCoste: 'certificacion_subcontrata',
        ordinaryHours: '2',
        totalCost: '50',
      }),
    ];
    const copia = JSON.parse(JSON.stringify(partes));
    const r = agregarImputacionLaboral(partes);
    expect(partes).toEqual(copia);
    expect(r.aprobado).toEqual({
      partes: 2,
      centesimas: 1575n,
      centimos: 36015n,
    });
    expect(r.pendiente).toEqual({
      partes: 2,
      centesimas: 600n,
      centimos: 13000n,
    });
    // Solo el propio aprobado es coste de la obra; el de subcontrata lo
    // absorbe la certificación (informativo).
    expect(r.costeImputableObra).toBe(16010n);
    expect(r.costeCubiertoCertificacion).toBe(20005n);
    expect(r.porPartida.get('f1')).toEqual({
      centesimas: 800n,
      centimos: 16010n,
    });
    expect(r.porSubcontrata.get('prov-A')).toEqual({
      aprobadas: 775n,
      pendientes: 200n,
      vinculadas: 775n,
      centimos: 25005n,
    });
    expect(totalesDto(r.subcontrata.aprobado)).toEqual({
      partes: 1,
      horas: 7.75,
      coste: 200.05,
    });
  });

  it('una certificación solo vincula horas aprobadas, de su subcontrata, del período y sin certificar', () => {
    const base = {
      trabajadorTipo: 'subcontratado' as const,
      proveedorId: 'prov-A',
      imputacionCoste: 'certificacion_subcontrata' as const,
    };
    const partes = [
      parte({ ...base, id: 'ok', workDate: '2026-10-10' }),
      parte({ ...base, id: 'pendiente', aprobado: false }),
      parte({ ...base, id: 'otra', proveedorId: 'prov-B' }),
      parte({ ...base, id: 'fuera', workDate: '2026-11-01' }),
      parte({ ...base, id: 'ya', certSubcontrataId: 'cert-0' }),
      parte({ id: 'propio' }),
    ];
    expect(
      seleccionarPartesCertificables(partes, {
        proveedorId: 'prov-A',
        periodoDesde: '2026-10-01',
        periodoHasta: '2026-10-31',
      }).map((p) => p.id),
    ).toEqual(['ok']);
  });

  it('contrasta la certificación con la actividad laboral', () => {
    const ok = validarActividadCertificacion({
      importePeriodoCentimos: 300000n,
      centesimasAprobadas: 8000n,
      costePartesCentimos: 200000n,
      partesPendientes: 0,
    });
    expect(ok.avisos).toEqual([]);
    expect(ok.precioHoraImplicitoCentimos).toBe(3750n); // 3.000 € / 80 h
    const mal = validarActividadCertificacion({
      importePeriodoCentimos: 100000n,
      centesimasAprobadas: 0n,
      costePartesCentimos: 0n,
      partesPendientes: 2,
    });
    expect(mal.precioHoraImplicitoCentimos).toBeNull();
    expect(mal.avisos.map((a) => a.codigo)).toEqual([
      'CERT_SIN_ACTIVIDAD_LABORAL',
      'CERT_PARTES_PENDIENTES',
    ]);
    const caro = validarActividadCertificacion({
      importePeriodoCentimos: 1000n,
      centesimasAprobadas: 100n,
      costePartesCentimos: 1001n,
      partesPendientes: 0,
    });
    expect(caro.avisos.map((a) => a.codigo)).toEqual([
      'CERT_COSTE_PARTES_SUPERA_IMPORTE',
    ]);
  });
});

describe('Fase 27 — esquemas', () => {
  it('configuración: al menos un campo y días acotados', () => {
    expect(configPrlCaeUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      configPrlCaeUpdateSchema.safeParse({ modoPartes: 'bloqueo' }).success,
    ).toBe(true);
    expect(configPrlCaeUpdateSchema.safeParse({ diasAviso: 400 }).success).toBe(
      false,
    );
    expect(
      configPrlCaeUpdateSchema.safeParse({ modoPartes: 'siempre' }).success,
    ).toBe(false);
  });

  it('revisar exige nota y el período debe estar ordenado', () => {
    expect(alertaPrlCaeRevisarSchema.safeParse({ nota: ' ' }).success).toBe(
      false,
    );
    expect(
      imputacionLaboralQuerySchema.safeParse({
        desde: '2026-10-31',
        hasta: '2026-10-01',
      }).success,
    ).toBe(false);
  });
});
