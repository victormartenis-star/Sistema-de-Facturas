import { expect, it } from 'vitest';
import type { ConciliacionNorma43Dto, RemesaObraDto } from '@erp/shared';
import {
  clasificarConciliacion,
  puedeAprobarRemesaObra,
  puedeEmitirRemesaObra,
} from './tesoreria-obra';

const id = '11111111-1111-4111-8111-111111111111';
const remesa: RemesaObraDto = {
  id,
  obraId: id,
  numero: 'REM-2026-0001',
  cuentaId: id,
  estado: 'borrador',
  version: 1,
  fechaEjecucion: '2026-12-10',
  totalCentimos: '100',
  numeroOperaciones: 1,
  aprobada: false,
  aprobadaPor: null,
  ibanOrdenante: null,
  xmlHash: null,
  partidas: [],
};
const ok = { permitido: true, preparadaPorMi: false };

it('segrega la aprobación y exige versión entera positiva', () => {
  expect(puedeAprobarRemesaObra(remesa, ok)).toBe(true);
  expect(puedeAprobarRemesaObra(remesa, { ...ok, preparadaPorMi: true })).toBe(
    false,
  );
  expect(puedeAprobarRemesaObra(remesa, { ...ok, permitido: false })).toBe(
    false,
  );
  for (const version of [0, -1, 1.5])
    expect(puedeAprobarRemesaObra({ ...remesa, version }, ok)).toBe(false);
  expect(puedeAprobarRemesaObra({ ...remesa, aprobada: true }, ok)).toBe(false);
});

it('emite solo borradores aprobados', () => {
  expect(puedeEmitirRemesaObra(remesa, true)).toBe(false);
  expect(puedeEmitirRemesaObra({ ...remesa, aprobada: true }, true)).toBe(true);
  expect(puedeEmitirRemesaObra({ ...remesa, aprobada: true }, false)).toBe(
    false,
  );
  expect(
    puedeEmitirRemesaObra(
      { ...remesa, aprobada: true, estado: 'generada' },
      true,
    ),
  ).toBe(false);
});

it('separa coincidencias aplicadas de diferencias y ambigüedades', () => {
  const linea = {
    movimientoId: id,
    fecha: '2026-12-08',
    importeCentimos: '-1',
    tipo: null,
    documentoId: null,
    candidatos: [],
    obraId: null,
    diferenciaCentimos: '0',
  };
  const c: ConciliacionNorma43Dto = {
    extractoId: id,
    version: 2,
    lineas: [
      { ...linea, estado: 'exacta', aplicada: true },
      { ...linea, estado: 'diferencia', aplicada: false },
      { ...linea, estado: 'ambigua', aplicada: false },
      { ...linea, estado: 'ya_conciliado', aplicada: false },
    ],
    resumen: {
      exactas: 1,
      conDiferencia: 1,
      ambiguas: 1,
      sinCandidato: 0,
      conciliadoCentimos: '-1',
      diferenciaCentimos: '0',
    },
  };
  const r = clasificarConciliacion(c);
  expect(r.aplicadas).toHaveLength(1);
  expect(r.pendientes.map((l) => l.estado)).toEqual(['diferencia', 'ambigua']);
});
