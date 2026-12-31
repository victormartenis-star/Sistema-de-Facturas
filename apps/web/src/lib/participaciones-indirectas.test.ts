import { describe, expect, it } from 'vitest';
import type {
  GrupoDto,
  InversionPatrimonioDto,
  ParticipacionesGrupoDto,
} from '@erp/shared';
import {
  TITULAR_DOMINANTE,
  TITULAR_SIN_CAMBIOS,
  eurDeCentimos,
  filasParticipacion,
  opcionesTitular,
  pctTexto,
  titularDeSeleccion,
} from './participaciones-indirectas';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const grupo = {
  id: 'g',
  matrizId: A,
  miembros: [
    { companyId: A, nombre: 'Matriz', metodo: 'global', fechaBaja: null },
    { companyId: B, nombre: 'Filial', metodo: 'global', fechaBaja: null },
    { companyId: C, nombre: 'Nieta', metodo: 'global', fechaBaja: null },
    {
      companyId: D,
      nombre: 'Asociada',
      metodo: 'proporcional',
      fechaBaja: null,
    },
  ],
} as unknown as GrupoDto;

describe('participaciones indirectas (web)', () => {
  it('titulares posibles: miembros globales vigentes salvo la propia y la matriz', () => {
    expect(opcionesTitular(grupo, C).map((o) => o.id)).toEqual([B]);
    expect(opcionesTitular(grupo, null).map((o) => o.id)).toEqual([B, C]);
  });

  it('selección de titular: sin cambios, dominante (null) o sociedad', () => {
    expect(titularDeSeleccion(TITULAR_SIN_CAMBIOS)).toBeUndefined();
    expect(titularDeSeleccion(TITULAR_DOMINANTE)).toBeNull();
    expect(titularDeSeleccion(B)).toBe(B);
  });

  it('porcentajes y euros en texto exacto, sin flotantes', () => {
    expect(pctTexto('48.000000')).toBe('48,0000 %');
    expect(pctTexto('33.333333', 6)).toBe('33,333333 %');
    expect(pctTexto('60.00')).toBe('60,0000 %');
    expect(eurDeCentimos('123456789')).toBe('1.234.567,89 €');
    expect(eurDeCentimos('9007199254740993')).toBe('90.071.992.547.409,93 €');
    expect(eurDeCentimos('-5')).toBe('-0,05 €');
  });

  it('filas: cadena con nombres y socios externos indirectos del periodo', () => {
    const dto: ParticipacionesGrupoDto = {
      grupoId: 'g',
      dominanteId: A,
      hasta: '2026-12-31',
      miembros: [
        {
          companyId: B,
          nombre: 'Filial',
          titularCompanyId: null,
          titularNombre: null,
          nivel: 1,
          cadena: [A, B],
          metodo: 'global',
          participacionDirectaPct: '80.00',
          participacionEfectivaPct: '80.000000',
          sociosExternosPct: '20.000000',
          version: 1,
        },
        {
          companyId: C,
          nombre: 'Nieta',
          titularCompanyId: B,
          titularNombre: 'Filial',
          nivel: 2,
          cadena: [A, B, C],
          metodo: 'global',
          participacionDirectaPct: '60.00',
          participacionEfectivaPct: '48.000000',
          sociosExternosPct: '52.000000',
          version: 2,
        },
      ],
    };
    const inv = [
      { companyId: C, sociosExternosIndirectosCentimos: '120000' },
    ] as unknown as InversionPatrimonioDto[];
    const [f1, f2] = filasParticipacion(dto, inv);
    expect(f1).toMatchObject({
      titular: 'Dominante',
      cadena: 'Dominante → Filial',
      sociosExternosIndirectosCentimos: null,
    });
    expect(f2).toMatchObject({
      titular: 'Filial',
      cadena: 'Dominante → Filial → Nieta',
      nivel: 2,
      directa: '60,0000 %',
      efectiva: '48,0000 %',
      sociosExternos: '52,0000 %',
      sociosExternosIndirectosCentimos: '120000',
    });
  });
});
