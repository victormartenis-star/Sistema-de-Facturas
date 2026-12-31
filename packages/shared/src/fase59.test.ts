import { describe, expect, it } from 'vitest';
import {
  antiguedadRetenciones,
  asientoBaja,
  asientoDeterioro,
  asientoReversion,
  deterioroPropuesto,
  deterioroSchema,
  gestionCobroSchema,
  limitesTrimestre,
  previsionLiberacion,
  requisitosDeducibilidadDeterioro,
  revertirDeterioroSchema,
  sumarMesesFecha,
  tramoRetencion,
  type LineaAsiento59,
} from './fase59';

// Cifras sintéticas.
const cuadra = (l: LineaAsiento59[]) =>
  l.reduce((s, x) => s + x.debeCentimos - x.haberCentimos, 0n);
const corto = (l: LineaAsiento59[]) =>
  l.map((x) => `${x.cuenta}:${x.debeCentimos}/${x.haberCentimos}`);

describe('deterioro y asientos', () => {
  it('propone valor contable menos recuperable, nunca negativo', () => {
    expect(deterioroPropuesto(100_000n, 60_000n)).toBe(40_000n);
    expect(deterioroPropuesto(100_000n, 120_000n)).toBe(0n);
  });

  it('existencias: 693 a 393/395 y reversión a 793', () => {
    const a = asientoDeterioro({
      tipo: 'existencias',
      cuenta: '3950',
      importe: 40_000n,
      reclasificado: 0n,
    });
    expect(corto(a)).toEqual(['6930:40000/0', '3950:0/40000']);
    const r = asientoReversion({
      tipo: 'existencias',
      cuenta: '3950',
      importe: 15_000n,
      cobrado: 0n,
    });
    expect(corto(r)).toEqual(['3950:15000/0', '7930:0/15000']);
    expect(cuadra(a)).toBe(0n);
    expect(cuadra(r)).toBe(0n);
  });

  it('crédito: reclasifica 4300 → 4360 y dota 694/490; revierte lo cobrado', () => {
    const a = asientoDeterioro({
      tipo: 'credito',
      cuenta: '4900',
      importe: 60_000n,
      reclasificado: 100_000n,
    });
    expect(corto(a)).toEqual([
      '4360:100000/0',
      '4300:0/100000',
      '6940:60000/0',
      '4900:0/60000',
    ]);
    const r = asientoReversion({
      tipo: 'credito',
      cuenta: '4900',
      importe: 30_000n,
      cobrado: 50_000n,
    });
    expect(corto(r)).toEqual([
      '4900:30000/0',
      '7940:0/30000',
      '4300:50000/0',
      '4360:0/50000',
    ]);
    expect(cuadra(a)).toBe(0n);
    expect(cuadra(r)).toBe(0n);
  });

  it('baja definitiva: 490 hasta lo dotado, el resto a 650 y el exceso a 794', () => {
    const corta = asientoBaja({
      deterioroVigente: 60_000n,
      pendiente4360: 100_000n,
    });
    expect(corto(corta)).toEqual([
      '4900:60000/0',
      '6500:40000/0',
      '4360:0/100000',
    ]);
    const sobra = asientoBaja({
      deterioroVigente: 80_000n,
      pendiente4360: 50_000n,
    });
    expect(corto(sobra)).toEqual([
      '4900:50000/0',
      '4360:0/50000',
      '4900:30000/0',
      '7940:0/30000',
    ]);
    expect(cuadra(corta)).toBe(0n);
    expect(cuadra(sobra)).toBe(0n);
  });
});

describe('deducibilidad del deterioro (art. 13.1 LIS)', () => {
  const base = {
    tipo: 'credito' as const,
    fecha: '2026-12-31',
    vencimiento: '2026-06-30',
    concurso: false,
    liquidacionConcursal: false,
    reclamacionJudicial: false,
    litigioExistencia: false,
    deudorPublico: false,
    deudorVinculado: false,
  };
  it('seis meses desde el vencimiento, concurso o reclamación', () => {
    expect(requisitosDeducibilidadDeterioro(base).deducible).toBe(true);
    const pronto = requisitosDeducibilidadDeterioro({
      ...base,
      vencimiento: '2026-07-01',
    });
    expect(pronto.deducible).toBe(false);
    expect(pronto.faltan).toHaveLength(1);
    expect(
      requisitosDeducibilidadDeterioro({
        ...base,
        vencimiento: '2026-07-01',
        concurso: true,
      }).cumplidos,
    ).toEqual(['Deudor en concurso']);
  });
  it('deudor público solo con litigio sobre existencia o cuantía; vinculado solo en liquidación concursal', () => {
    const d = (o: Partial<typeof base>) =>
      requisitosDeducibilidadDeterioro({ ...base, ...o }).deducible;
    expect(d({ deudorPublico: true })).toBe(false);
    expect(d({ deudorPublico: true, reclamacionJudicial: true })).toBe(false);
    expect(d({ deudorPublico: true, litigioExistencia: true })).toBe(true);
    expect(d({ deudorVinculado: true, reclamacionJudicial: true })).toBe(false);
    expect(d({ deudorVinculado: true, concurso: true })).toBe(false);
    expect(d({ deudorVinculado: true, liquidacionConcursal: true })).toBe(true);
  });
  it('existencias: deducible', () => {
    expect(
      requisitosDeducibilidadDeterioro({ ...base, tipo: 'existencias' })
        .deducible,
    ).toBe(true);
  });
});

describe('retenciones de obra', () => {
  it('fechas sin desbordar el mes y trimestres', () => {
    expect(sumarMesesFecha('2026-01-31', 1)).toBe('2026-02-28');
    expect(sumarMesesFecha('2024-08-31', 6)).toBe('2025-02-28');
    expect(sumarMesesFecha('2026-11-15', 14)).toBe('2028-01-15');
    expect(limitesTrimestre('2026-T4')).toEqual({
      desde: '2026-10-01',
      hasta: '2026-12-31',
    });
    expect(limitesTrimestre('2028-T1')).toEqual({
      desde: '2028-01-01',
      hasta: '2028-03-31',
    });
  });

  it('previsión de liberación por orden de fuente', () => {
    const v = '2027-06-30';
    expect(previsionLiberacion({ vencimiento: v })).toEqual({
      fecha: v,
      fuente: 'vencimiento',
    });
    expect(
      previsionLiberacion({ vencimiento: v, actaProvisional: '2026-03-15' }),
    ).toEqual({
      fecha: '2027-03-15',
      fuente: 'fin_garantia',
    });
    expect(
      previsionLiberacion({
        vencimiento: v,
        actaProvisional: '2026-03-15',
        actaDefinitiva: '2027-02-01',
      }).fuente,
    ).toBe('acta_definitiva');
    expect(
      previsionLiberacion({
        vencimiento: v,
        liberacion: '2026-12-01',
        actaDefinitiva: '2027-02-01',
      }).fuente,
    ).toBe('liberacion');
    expect(
      previsionLiberacion({
        vencimiento: v,
        manual: '2028-01-01',
        liberacion: '2026-12-01',
      }),
    ).toEqual({ fecha: '2028-01-01', fuente: 'manual' });
  });

  it('antigüedad, vencido sin cobrar y previsión de cobro por mes', () => {
    expect(tramoRetencion('2026-01-01', '2026-12-31')).toBe('hasta_1');
    expect(tramoRetencion('2025-12-31', '2026-12-31')).toBe('1_2');
    expect(tramoRetencion('2023-01-01', '2026-12-31')).toBe('mas_3');
    const a = antiguedadRetenciones(
      [
        {
          fechaFactura: '2026-03-01',
          pendiente: 10_000n,
          prevista: '2026-11-30',
        },
        {
          fechaFactura: '2024-05-01',
          pendiente: 25_000n,
          prevista: '2027-02-15',
        },
        {
          fechaFactura: '2022-01-10',
          pendiente: 5_000n,
          prevista: '2027-02-01',
        },
        { fechaFactura: '2026-01-10', pendiente: 0n, prevista: '2026-01-01' },
      ],
      '2026-12-31',
    );
    expect(a.totalCentimos).toBe(40_000n);
    expect(a.vencidasCentimos).toBe(10_000n);
    expect(
      a.tramos.map((t) => [t.tramo, t.partidas, t.pendienteCentimos]),
    ).toEqual([
      ['hasta_1', 1, 10_000n],
      ['1_2', 0, 0n],
      ['2_3', 1, 25_000n],
      ['mas_3', 1, 5_000n],
    ]);
    expect(a.previsionCobro).toEqual([
      { mes: '2026-12', centimos: 10_000n },
      { mes: '2027-02', centimos: 30_000n },
    ]);
  });
});

describe('contratos', () => {
  const A = 'a1111111-1111-4111-8111-111111111111';
  it('existencias exigen obra, cuenta y deterioro positivo; el crédito, factura', () => {
    const ok = deterioroSchema.safeParse({
      referencia: 'DET-1',
      tipo: 'existencias',
      cuenta: '3930',
      projectId: A,
      fecha: '2026-12-31',
      motivo: 'Obra parada con valor de mercado inferior',
      valorContableCentimos: '100000',
      valorRecuperableCentimos: '60000',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      for (const campo of ['valorContableCentimos', 'valorRecuperableCentimos'])
        expect(
          deterioroSchema.safeParse({ ...ok.data, [campo]: '2.2' }).success,
        ).toBe(false);
    }
    expect(
      deterioroSchema.safeParse({
        referencia: 'DET-1',
        tipo: 'existencias',
        cuenta: '3930',
        projectId: A,
        fecha: '2026-12-31',
        motivo: 'Obra parada con valor de mercado inferior',
        valorContableCentimos: '100000',
        valorRecuperableCentimos: '100000',
      }).success,
    ).toBe(false);
    expect(
      deterioroSchema.safeParse({
        referencia: 'DET-2',
        tipo: 'credito',
        invoiceId: A,
        cuenta: '3930',
        fecha: '2026-12-31',
        motivo: 'Cliente con impagos reiterados',
        valorRecuperableCentimos: '0',
      }).success,
    ).toBe(false);
  });
  it('reversión con deterioro o con lo cobrado, y próxima gestión no anterior', () => {
    expect(
      revertirDeterioroSchema.safeParse({
        fecha: '2026-12-31',
        importeCentimos: '0',
        cobradoCentimos: '5000',
        motivo: 'Cobro tras revertir todo el deterioro',
      }).success,
    ).toBe(true);
    expect(
      revertirDeterioroSchema.safeParse({
        fecha: '2026-12-31',
        importeCentimos: '0',
        motivo: 'Cobro parcial del cliente',
      }).success,
    ).toBe(false);
    expect(
      gestionCobroSchema.safeParse({
        fecha: '2026-12-10',
        tipo: 'burofax',
        resultado: 'Entregado',
        proximaFecha: '2026-12-01',
      }).success,
    ).toBe(false);
  });
});
