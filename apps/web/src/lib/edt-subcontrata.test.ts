import { expect, it } from 'vitest';
import { datosEdt, filaEdt } from './edt-subcontrata';

const actividadId = '11111111-1111-4111-8111-111111111111';
const partidaId = '22222222-2222-4222-8222-222222222222';

it('envía el histórico en céntimos exactos y adjunta las unidades solo con partida', () => {
  const historica = {
    ...filaEdt(),
    actividadId,
    importe: '999999999999,99',
    cantidad: '1,2500',
  };
  expect(datosEdt('historica', '', [historica])).toMatchObject({
    success: true,
    data: {
      lineaBaseId: null,
      asignaciones: [{ actividadId, importeCentimos: '99999999999999' }],
    },
  });
  expect(
    datosEdt('historica', '', [{ ...historica, partidaId }]),
  ).toMatchObject({
    success: true,
    data: {
      asignaciones: [{ actividadId, partidaId, cantidad: '1.2500' }],
    },
  });
  expect(
    datosEdt('historica', '', [{ ...historica, importe: '1,005' }]).success,
  ).toBe(false);
});

it('envía los identificadores de línea real y de versión aprobada', () => {
  const datos = {
    ...filaEdt(),
    actividadId,
    lineaMedicionId: partidaId,
    cantidad: '0,1250',
  };
  expect(datosEdt('medicion', actividadId, [datos])).toEqual({
    success: true,
    data: {
      tipo: 'medicion',
      lineaBaseId: actividadId,
      asignaciones: [
        { actividadId, lineaMedicionId: partidaId, cantidad: '0.1250' },
      ],
    },
  });
  expect(
    datosEdt('medicion', '', [{ ...datos, lineaMedicionId: '' }]).success,
  ).toBe(false);
});
