import { describe, expect, it } from 'vitest';
import type {
  LiquidacionSociedadesDto,
  ParametrosSociedadesDto,
} from '@erp/shared';
import {
  CAMPOS_PARAMETROS,
  bloquea,
  finModelo,
  formularioParametros,
  leerTramos,
  pasosLiquidacion,
  textoAvisoIs,
  validarParametros,
} from './sociedades';

// Cifras y norma sintéticas.
const entrada = {
  tramos: [
    { hastaCentimos: '5000000', tipoBps: 2100 },
    { hastaCentimos: null, tipoBps: 2250 },
  ],
  tipoDiferidoBps: 2500,
  binLimiteBps: 7000,
  binMinimoCentimos: '100000000',
  deduccionesLimiteBps: 2500,
  capitalizacionBps: 2000,
  capitalizacionLimiteBps: 2000,
  capitalizacionAniosMantenimiento: 3,
  capitalizacionAniosPendiente: 2,
  nivelacionBps: 1000,
  nivelacionMaximoCentimos: '123456',
  nivelacionAnios: 5,
  umbralReducidaDimensionCentimos: '1000000000',
  cifraNegociosAnteriorCentimos: null,
  umbralFraccionadoBaseCentimos: '600000000',
  fraccionadoOpcionBase: true,
  fraccionadoCuotaBps: 1800,
  fraccionadoBaseBps: 1700,
  umbralFraccionadoMinimoCentimos: '1000000000',
  fraccionadoMinimoBps: 2300,
  cuotaReferencia1PCentimos: '0',
  cuotaReferenciaRestoCentimos: null,
  calendario: [
    { modelo: '202' as const, periodo: '1P', limite: '2025-04-20' },
    { modelo: '200' as const, periodo: '2025', limite: '2026-07-25' },
  ],
  norma: 'Norma sintética',
};
const p: ParametrosSociedadesDto = {
  id: 'a1111111-1111-4111-8111-111111111111',
  ejercicio: 2025,
  ...entrada,
  actualizadoPor: 'a1111111-1111-4111-8111-111111111111',
  actualizadoEn: '2025-01-01T00:00:00.000Z',
  version: 1,
};

describe('parámetros del impuesto', () => {
  it('lo guardado vuelve igual tras pasar por el formulario', () => {
    const f = formularioParametros(p);
    expect(f.tramos).toBe('50.000,00 21,00\nresto 22,50');
    expect(validarParametros(f, true)).toEqual({
      success: true,
      data: entrada,
    });
  });

  it('sin parámetros no propone nada y vacío nunca vale cero', () => {
    const vacio = formularioParametros(null);
    expect(new Set(Object.values(vacio))).toEqual(new Set(['']));
    const f = formularioParametros(p);
    for (const [k, , tipo] of CAMPOS_PARAMETROS) {
      expect(validarParametros({ ...f, [k]: '' }, false).success).toBe(
        tipo === 'opcional',
      );
      expect(validarParametros({ ...f, [k]: '12x' }, false).success).toBe(
        false,
      );
    }
  });

  it('lee los tramos y deja lo incompleto para el esquema', () => {
    expect(leerTramos(' 50.000 21 \n\nResto 22,5')).toEqual([
      { hastaCentimos: '5000000', tipoBps: 2100 },
      { hastaCentimos: null, tipoBps: 2250 },
    ]);
    const f = formularioParametros(p);
    for (const tramos of [
      '',
      '50000 21',
      '50000',
      'resto 22 %',
      'x 21\nresto 1',
    ])
      expect(validarParametros({ ...f, tramos }, false).success).toBe(false);
  });
});

describe('modelos', () => {
  it('los pasos suman del resultado a la base y de la cuota al diferencial', () => {
    const l = {
      resultadoAntesImpuestosCentimos: '1000',
      permanentesCentimos: '100',
      temporariasCentimos: '-50',
      capitalizacion: { aplicadaCentimos: '30' },
      basesNegativas: { compensadasCentimos: '20' },
      nivelacion: { adicionCentimos: '7', minoracionCentimos: '10' },
      baseImponibleCentimos: '997',
      cuotaIntegraCentimos: '250',
      bonificacionesCentimos: '5',
      deduccionesCentimos: '15',
      cuotaLiquidaCentimos: '230',
      retencionesCentimos: '9007199254740993',
      fraccionadosCentimos: '0',
      cuotaDiferencialCentimos: '-9007199254740763',
    } as unknown as LiquidacionSociedadesDto;
    const pasos = pasosLiquidacion(l);
    let acumulado = 0n;
    for (const x of pasos) {
      if (!x.total) acumulado += BigInt(x.importe);
      else {
        if (x.texto !== 'Cuota íntegra' && x !== pasos[0])
          expect(x.importe).toBe(acumulado.toString());
        acumulado = BigInt(x.importe);
      }
    }
  });

  it('fecha final de cada modelo y avisos que bloquean', () => {
    expect(finModelo(2025, null)).toBe('2025-12-31');
    expect(finModelo(2025, '1P')).toBe('2025-03-31');
    expect(finModelo(2025, '3P')).toBe('2025-11-30');
    expect(bloquea(['DOTAR_RESERVA_NIVELACION'])).toBe(false);
    expect(bloquea(['AJUSTES_SIN_DECIDIR'])).toBe(true);
    expect(textoAvisoIs('OTRO')).toBe('OTRO');
  });
});
