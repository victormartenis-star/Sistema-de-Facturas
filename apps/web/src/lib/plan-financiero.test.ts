import { describe, expect, it } from 'vitest';
import {
  camposDePalancas,
  diasDe,
  entradaDeFormulario,
  textoEuros,
  textoVector,
  vectorDe,
  type FormPlan,
} from './plan-financiero';

// Cifras sintéticas.
const form: FormPlan = {
  codigo: 'P-2027',
  nombre: 'Presupuesto sintético',
  tipo: 'presupuesto',
  inicio: '2027-01',
  meses: '12',
  ventas: '100.000',
  costeVentas: '60',
  personal: '15.000',
  estructura: '5.000',
  amortizacion: '0',
  pmc: '30',
  pmp: '45',
  interes: '4,5',
  amortizacionDeuda: '0',
  cajaMinima: '50.000',
  notas: '',
};

describe('plan financiero (web)', () => {
  it('euros ↔ céntimos sin flotantes', () => {
    expect(textoEuros('123456')).toBe('1234,56');
    expect(textoEuros('-5')).toBe('-0,05');
    expect(textoEuros('99999999999999')).toBe('999999999999,99');
    expect(textoVector(['100', '100'])).toBe('1,00');
    expect(textoVector(['100', '250'])).toBe('1,00\n2,50');
  });

  it('un importe vale para todos los meses; si no, uno por mes', () => {
    expect(vectorDe('1.000,5', 3)).toEqual(['100050', '100050', '100050']);
    expect(vectorDe('1\n2;3', 3)).toEqual(['100', '200', '300']);
    expect(vectorDe('1\n2', 3)).toBeNull();
    expect(vectorDe('1\nx\n3', 3)).toBeNull();
    expect(vectorDe('', 3)).toBeNull();
  });

  it('días entre 0 y 365', () => {
    expect(diasDe('0')).toBe(0);
    expect(diasDe('365')).toBe(365);
    expect(diasDe('366')).toBeNull();
    expect(diasDe('1,5')).toBeNull();
  });

  it('el formulario se valida con el contrato de la API', () => {
    const r = entradaDeFormulario(form);
    expect(r.error).toBeNull();
    expect(r.datos).toMatchObject({
      codigo: 'P-2027',
      meses: 12,
      apertura: null,
      palancas: {
        costeVentasPb: 6000,
        personalMensualCentimos: '1500000',
        pmpDias: 45,
        tipoInteresPb: 450,
        cajaMinimaCentimos: '5000000',
      },
    });
    expect(r.datos!.palancas.ventas).toHaveLength(12);
    expect(r.datos!.palancas.ventas[0]).toBe('10000000');
    expect(entradaDeFormulario({ ...form, meses: '48' }).datos).toBeNull();
    expect(entradaDeFormulario({ ...form, pmc: '400' }).error).toMatch(
      /pmcDias/,
    );
    expect(entradaDeFormulario({ ...form, ventas: '1\n2' }).error).toMatch(
      /Ventas/,
    );
  });

  it('al corregir conserva las palancas que el formulario no edita', () => {
    const doce = (v: string) => Array.from({ length: 12 }, () => v);
    const base = {
      ventas: doce('1'),
      ventasExtra: doce('0'),
      costeVentasExtra: doce('0'),
      costeVentasPb: 6000,
      personalMensualCentimos: '0',
      personalExtra: doce('0'),
      estructuraMensualCentimos: '0',
      amortizacionMensualCentimos: '0',
      pmcDias: 30,
      pmpDias: 30,
      tipoInteresPb: 0,
      amortizacionDeudaMensualCentimos: '0',
      tipoImpuestoPb: 2300,
      vidaInversionesMeses: 120,
      inversiones: doce('700'),
      dividendos: doce('0'),
      nuevaDeuda: doce('0'),
      cajaMinimaCentimos: '0',
    };
    const r = entradaDeFormulario(form, { base });
    expect(r.datos!.palancas).toMatchObject({
      inversiones: doce('700'),
      tipoImpuestoPb: 2300,
      vidaInversionesMeses: 120,
    });
    // Ampliar el horizonte conserva lo que había y completa con ceros.
    const r24 = entradaDeFormulario({ ...form, meses: '24' }, { base });
    expect(r24.error).toBeNull();
    expect(r24.datos!.palancas.inversiones).toEqual([
      ...doce('700'),
      ...doce('0'),
    ]);
    // Reducirlo no descarta importes ocultos en silencio.
    const largo = {
      ...base,
      inversiones: [...doce('0'), ...doce('900')],
      ventasExtra: [...doce('0'), ...doce('0')],
    };
    expect(entradaDeFormulario(form, { base: largo }).error).toMatch(
      /inversiones/,
    );
    // El coste de ventas puede pasar del 100 % (el contrato admite 200 %).
    expect(
      entradaDeFormulario({ ...form, costeVentas: '120' }).datos!.palancas
        .costeVentasPb,
    ).toBe(12_000);
    expect(
      entradaDeFormulario({ ...form, costeVentas: '250' }).datos,
    ).toBeNull();
    // Ida y vuelta: las palancas guardadas vuelven al formulario.
    expect(camposDePalancas(base)).toMatchObject({
      ventas: '0,01',
      costeVentas: '60,00',
      pmc: '30',
      cajaMinima: '0,00',
    });
  });
});
