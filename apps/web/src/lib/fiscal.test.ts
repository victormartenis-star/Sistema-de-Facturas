import { describe, expect, it } from 'vitest';
import type { DeclaracionFiscalDto, RegimenFiscalDto } from '@erp/shared';
import {
  declaracionPorPagar,
  escribirCalendario,
  importeEditable,
  leerCalendario,
  leerFechas,
  modelosAplicables,
  periodoInicial,
  periodosDeModelo,
  resumenReferencias,
  textoAviso,
  textoPeriodo,
} from './fiscal';
import { importeOCero } from './resultado';

const regimen = (d: Partial<RegimenFiscalDto>) =>
  ({
    ejercicio: 2026,
    regimen: 'pyme',
    sii: false,
    devolucionMensual: false,
    ...d,
  }) as RegimenFiscalDto;
const decl = (d: Partial<DeclaracionFiscalDto>) =>
  ({
    estado: 'presentado',
    importeCentimos: '100',
    asientoPagoId: null,
    ...d,
  }) as DeclaracionFiscalDto;

describe('modelos y periodos', () => {
  it('el SII quita el 390 y el 347 y hace mensual el 303, no el 111', () => {
    const sii = regimen({ sii: true });
    expect(modelosAplicables(sii)).not.toContain('390');
    expect(modelosAplicables(sii)).not.toContain('347');
    expect(modelosAplicables(regimen({}))).toHaveLength(10);
    expect(periodosDeModelo('303', sii)).toHaveLength(12);
    expect(periodosDeModelo('111', sii)).toHaveLength(4);
    expect(periodosDeModelo('390', regimen({}))).toEqual(['2026']);
  });
  it('propone el último periodo terminado', () => {
    const t = periodosDeModelo('303', regimen({}));
    expect(periodoInicial(t, '2026-03-31')).toBe('2026-T1');
    expect(periodoInicial(t, '2026-07-01')).toBe('2026-T2');
    expect(periodoInicial(t, '2028-01-01')).toBe('2026-T4');
    expect(periodoInicial(t, '2020-01-01')).toBe('2026-T1');
    expect(textoPeriodo('2026-T2')).toBe('2.º trimestre de 2026');
    expect(textoPeriodo('2026-M02')).toBe('febrero de 2026');
    expect(textoPeriodo('2026')).toBe('Año 2026');
  });
});

it('se paga primero la declaración original, aunque haya rectificativa', () => {
  const a = decl({ secuencia: 1 });
  const b = decl({ secuencia: 2 });
  expect(declaracionPorPagar([a, b])).toBe(a);
  expect(declaracionPorPagar([{ ...a, asientoPagoId: 'x' }, b])).toBe(b);
  expect(
    declaracionPorPagar([
      decl({ importeCentimos: '0' }),
      decl({ estado: 'revisado' }),
    ]),
  ).toBeUndefined();
});

it('calendario y festivos van y vuelven; una línea mal escrita no se calla', () => {
  const c = [
    { modelo: '303' as const, periodo: '2026-T1', limite: '2026-04-20' },
    { modelo: '111' as const, periodo: '2026-T1', limite: '2026-04-20' },
  ];
  expect(leerCalendario(`\n${escribirCalendario(c)}\n`)).toEqual(c);
  expect(leerCalendario('303 2026-T1')).toEqual([
    { modelo: '303', periodo: '2026-T1', limite: '' },
  ]);
  expect(leerCalendario('303 2026-T1 2026-04-20 sobra')[0].periodo).toBe('');
  expect(leerFechas('2026-01-01, 2026-01-06\n2026-05-01')).toHaveLength(3);
});

it('un importe editable vuelve a los mismos céntimos', () => {
  for (const c of ['0', '5', '123456', '99999999999999'])
    expect(importeOCero(importeEditable(c))).toBe(c);
  expect(importeEditable(null)).toBe('');
});

it('resume referencias y no oculta un aviso desconocido', () => {
  const a = {
    codigo: 'sii_rechazada' as const,
    severidad: 'critica' as const,
    detalle: '',
    referencias: ['1', '2', '3'],
  };
  expect(resumenReferencias(a, 2)).toBe('1, 2 y 1 más');
  expect(resumenReferencias(a)).toBe('1, 2, 3');
  expect(textoAviso('sin_nif')).toBe('Tercero sin NIF');
  expect(textoAviso('nuevo')).toBe('nuevo');
});
