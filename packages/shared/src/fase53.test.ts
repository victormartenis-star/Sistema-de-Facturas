import { describe, expect, it } from 'vitest';
import {
  centimosHistoricos,
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  periodo629Schema,
  conciliarImportacion,
  mapearCuentaExterna,
  pesoCuentaCajon,
  planContableFase53,
  validarSumasYSaldos,
} from './fase53';

describe('Fase 53: PGC e importación histórica', () => {
  it('amplía el plan con 629 desglosada y sin 6290 imputable', () => {
    const cuentas = planContableFase53('normal');
    expect(cuentas.length).toBeGreaterThanOrEqual(60);
    expect(
      cuentas.filter((c) => /^629\d$/.test(c.codigo)).map((c) => c.codigo),
    ).toEqual([
      '6291',
      '6292',
      '6293',
      '6294',
      '6295',
      '6296',
      '6297',
      '6298',
      '6299',
    ]);
    expect(cuentas.find((c) => c.codigo === '629')?.imputable).toBe(false);
  });

  it('cuadra al céntimo sin convertir a coma flotante', () => {
    const filas = [
      { cuentaExterna: '62910001', debe: '999999999999.99', haber: '0.00' },
      { cuentaExterna: '57200001', debe: '0.00', haber: '999999999999.99' },
    ];
    expect(validarSumasYSaldos(filas)).toEqual({
      debeCentimos: 99999999999999n,
      haberCentimos: 99999999999999n,
      cuadra: true,
    });
    expect(centimosHistoricos('0.01')).toBe(1n);
    expect(() => centimosHistoricos('0.001')).toThrow();
  });

  it.each(['normal', 'pymes'] as const)(
    'cubre el anexo D en la plantilla %s sin repetir códigos',
    (plantilla) => {
      const plan = planContableFase53(plantilla);
      const codigos = new Set(plan.map((c) => c.codigo));
      expect(codigos.size).toBe(plan.length);
      for (let i = 540; i <= 548; i++) expect(codigos.has(`${i}0`)).toBe(true);
      expect(plan.find((c) => c.codigo === '5523')?.nombre).toContain('grupo');
    },
  );

  it('valida fechas, límites enteros de umbral y periodos', () => {
    const patch = {
      fechaEfecto: '2024-02-29',
      umbralDesgloseCentimos: '9223372036854775807',
    };
    expect(cuentaAtributos53Schema.parse(patch)).toEqual(patch);
    expect(
      cuentaAtributos53Schema.safeParse({ ...patch, fechaEfecto: '2025-02-29' })
        .success,
    ).toBe(false);
    expect(
      cuentaAtributos53Schema.safeParse({
        ...patch,
        umbralDesgloseCentimos: '9223372036854775808',
      }).success,
    ).toBe(false);
    expect(periodo629Schema.parse({ ejercicio: '2025', mes: '3' })).toEqual({
      ejercicio: 2025,
      mes: 3,
    });
    expect(
      periodo629Schema.safeParse({ ejercicio: 2025, mes: 13 }).success,
    ).toBe(false);
    expect(pesoCuentaCajon(0n, 0n)).toBe(0n);
    expect(pesoCuentaCajon(9007199254740993n, 18014398509481986n)).toBe(5000n);
  });

  it('por defecto simula y rechaza movimientos ambiguos o fuera de 2024–2026', () => {
    const datos = {
      ejercicio: 2026,
      mes: 12,
      filas: [
        { cuentaExterna: '6299', debe: '0.01', haber: '0.00' },
        { cuentaExterna: '5720', debe: '0.00', haber: '0.01' },
      ],
    };
    expect(importacionHistoricaSchema.parse(datos).dryRun).toBe(true);
    expect(
      importacionHistoricaSchema.safeParse({ ...datos, ejercicio: 2027 })
        .success,
    ).toBe(false);
    expect(
      importacionHistoricaSchema.safeParse({
        ...datos,
        filas: [{ ...datos.filas[0], haber: '0.01' }, datos.filas[1]],
      }).success,
    ).toBe(false);
  });

  it('exige mapeo manual para la cuenta cajón y concilia saldos', () => {
    const cuentas = new Set(['6291', '6299', '5720']);
    expect(mapearCuentaExterna('62910001', cuentas, new Map())).toBe('6291');
    expect(mapearCuentaExterna('62900001', cuentas, new Map())).toBeNull();
    expect(
      mapearCuentaExterna('62900001', cuentas, new Map([['62900001', '6299']])),
    ).toBe('6299');
    expect(
      conciliarImportacion(new Map([['6291', 1n]]), new Map([['6291', 2n]])),
    ).toEqual([{ cuenta: '6291', diferenciaCentimos: 1n }]);
    expect(pesoCuentaCajon(1n, 3n)).toBe(3333n);
  });
});
