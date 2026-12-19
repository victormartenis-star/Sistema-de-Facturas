import { describe, expect, it } from 'vitest';
import {
  centesimasDe,
  entradaNomina,
  filaVacia,
  fteTexto,
  horasTexto,
  netoDeFila,
  pctTexto,
} from './personal';

// Cifras sintéticas.
const A = 'a1111111-1111-4111-8111-111111111111';
const B = 'b2222222-2222-4222-8222-222222222222';
const form = {
  periodo: '2026-04',
  referencia: 'NOM-2026-04',
  fecha: '',
  notas: '',
};
const nombre = (id: string) => (id === A ? 'Trabajador A' : 'Trabajador B');
const filaA = {
  ...filaVacia(A),
  devengado: '2.000,00',
  ssEmpresa: '640',
  ssTrabajador: '127',
  irpf: '300',
  horasPagadas: '160',
  horasAusencia: '8',
};

describe('formato sin flotantes', () => {
  it('FTE, porcentajes y horas', () => {
    expect(fteTexto('12500')).toBe('1,25');
    expect(fteTexto(3333)).toBe('0,33');
    expect(fteTexto('125000')).toBe('12,50');
    expect(pctTexto('3200')).toBe('32,00 %');
    expect(pctTexto('-150')).toBe('-1,50 %');
    expect(pctTexto(null)).toBe('—');
    expect(horasTexto('22000')).toBe('220,00 h');
  });

  it('horas escritas a centésimas', () => {
    expect(centesimasDe('8,5')).toBe('850');
    expect(centesimasDe('160')).toBe('16000');
    expect(centesimasDe('0,25')).toBe('25');
    expect(centesimasDe('8.5')).toBeNull();
    expect(centesimasDe('-1')).toBeNull();
  });
});

describe('nómina desde el formulario', () => {
  it('calcula el líquido para que cuadre y omite las filas vacías', () => {
    expect(netoDeFila(filaA)).toBe('157300');
    const r = entradaNomina(form, [filaA, filaVacia(B)], nombre);
    expect(r.error).toBeNull();
    expect(r.datos).toMatchObject({
      periodo: '2026-04',
      referencia: 'NOM-2026-04',
      notas: null,
      lineas: [
        {
          trabajadorId: A,
          devengadoCentimos: '200000',
          ssEmpresaCentimos: '64000',
          otrosCentimos: '0',
          ssTrabajadorCentimos: '12700',
          irpfCentimos: '30000',
          netoCentimos: '157300',
          horasPagadasCentesimas: '16000',
          horasAusenciaCentesimas: '800',
        },
      ],
    });
  });

  it('señala la fila con importes que no se entienden o líquido negativo', () => {
    expect(
      entradaNomina(form, [{ ...filaA, ssEmpresa: '1.5.0' }], nombre).error,
    ).toBe('Revisa los importes y horas de Trabajador A');
    expect(
      entradaNomina(form, [{ ...filaA, irpf: '5.000' }], nombre).error,
    ).toBe('El líquido de Trabajador A sale negativo');
    expect(entradaNomina(form, [filaVacia(A)], nombre).error).toBe(
      'Escribe el devengado de algún trabajador',
    );
  });

  it('respeta el contrato de la API (fecha dentro del mes, referencia)', () => {
    expect(
      entradaNomina({ ...form, fecha: '2026-05-01' }, [filaA], nombre).datos,
    ).toBeNull();
    expect(
      entradaNomina({ ...form, referencia: 'con espacio' }, [filaA], nombre)
        .datos,
    ).toBeNull();
    expect(
      entradaNomina({ ...form, notas: ' Nota ' }, [filaA], nombre).datos?.notas,
    ).toBe('Nota');
  });
});
