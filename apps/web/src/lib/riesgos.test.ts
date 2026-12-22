import { describe, expect, it } from 'vitest';
import { FORMULARIOS } from './riesgos-formularios';
import { cuerpoDe, partes, puntuacion } from './riesgos';

const ID = 'a1111111-1111-4111-8111-111111111111';

describe('puntuación', () => {
  it('distingue sin evaluar de bajo', () => {
    expect(puntuacion(null, null)).toBe('⚪ Sin evaluar');
    expect(puntuacion(4, 'bajo')).toBe('🟢 Bajo (4)');
  });
});

describe('cuerpo del formulario', () => {
  it('convierte importes y porcentajes sin flotantes', () => {
    expect(
      cuerpoDe(
        [
          { n: 'a', etiqueta: '', tipo: 'euros' },
          { n: 'b', etiqueta: '', tipo: 'porcentaje' },
          { n: 'c', etiqueta: '', tipo: 'entero' },
        ],
        { a: '90.071.992.547.409,93', b: '50', c: '4' },
      ),
    ).toEqual({ a: '9007199254740993', b: 5000, c: 4 });
  });
  it('lo vacío no se envía y lo ilegible no pasa por vacío', () => {
    const campos = [
      { n: 'a', etiqueta: '', tipo: 'euros' as const },
      { n: 'b', etiqueta: '', tipo: 'entero' as const },
      { n: 'c', etiqueta: '' },
    ];
    expect(cuerpoDe(campos, { a: ' ', b: '' })).toEqual({});
    expect(cuerpoDe(campos, { a: '1,2,3', b: '1.5' })).toEqual({
      a: null,
      b: null,
    });
  });
  it('las listas admiten espacios y delatan lo que no es un número', () => {
    expect(partes(' 1, 7 ,')).toEqual(['1', '7']);
    const c = [{ n: 'x', etiqueta: '', tipo: 'enteros' as const }];
    expect(cuerpoDe(c, { x: '1, 7' })).toEqual({ x: [1, 7] });
    expect(cuerpoDe(c, { x: '1, siete' })).toEqual({ x: [1, null] });
    expect(cuerpoDe(c, {})).toEqual({ x: [] });
  });
});

describe('formularios', () => {
  const valido = (accion: keyof typeof FORMULARIOS, v: object) => {
    const f = FORMULARIOS[accion];
    return f.esquema.safeParse(cuerpoDe(f.campos, v as Record<string, string>))
      .success;
  };
  it('la obra solo va en un riesgo de obra, aunque quede escrita', () => {
    const v = {
      codigo: 'X',
      categoria: 'obra',
      titulo: 'T',
      descripcion: 'D',
      responsableId: ID,
      obraId: ID,
    };
    expect(valido('riesgo', { ...v, ambito: 'obra' })).toBe(true);
    expect(valido('riesgo', { ...v, ambito: 'empresa' })).toBe(true);
    expect(valido('riesgo', { ...v, ambito: 'proceso' })).toBe(false);
  });
  it('la indemnización solo se envía al cerrar el siniestro', () => {
    const v = { nota: 'Nota', indemnizacionCentimos: '10' };
    expect(valido('seguimiento', { ...v, estado: 'cerrado' })).toBe(true);
    expect(valido('seguimiento', { ...v, estado: 'rechazado' })).toBe(true);
    expect(valido('seguimiento', { nota: 'x', estado: 'cerrado' })).toBe(false);
  });
  it('las listas de 1 a 5 y el trimestre van como número', () => {
    const e = { fecha: '2026-03-31', probabilidad: '4', impacto: '5' };
    expect(valido('evaluar', { ...e, justificacion: 'J' })).toBe(true);
    expect(valido('informe', { ejercicio: '2026', trimestre: '1' })).toBe(true);
    const d = { criticidad: '5', plan: 'P', responsableId: ID };
    expect(
      valido('editarDependencia', { ...d, fechaRevision: '2026-06-30' }),
    ).toBe(true);
  });
  it('un importe ilegible no se guarda', () => {
    const v = { tipo: 'decenal', origen: 'Cláusula 1' };
    expect(valido('requisito', { ...v, minimoCentimos: '1.000,50' })).toBe(
      true,
    );
    expect(valido('requisito', { ...v, minimoCentimos: 'mil' })).toBe(false);
  });
});
