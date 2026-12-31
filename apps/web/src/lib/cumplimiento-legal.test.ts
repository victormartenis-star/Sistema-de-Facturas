import { describe, expect, it } from 'vitest';
import type { ObligacionCalendarioDto, UmbralLegalDto } from '@erp/shared';
import {
  calendarioCsv,
  formularioUmbral,
  leerMagnitudes,
  semaforoUmbral,
  textoMagnitud,
  textoVigencia,
  validarCalendario,
  validarUmbral,
  type FilaCalendario,
} from './cumplimiento-legal';

// Límites y norma sintéticos.
const umbral: UmbralLegalDto = {
  id: 'a1111111-1111-4111-8111-111111111111',
  ejercicio: 2027,
  codigo: 'auditoria',
  limites: [
    { magnitud: 'activo', valor: '90071992547409' },
    { magnitud: 'plantilla_media', valor: '5050' },
  ],
  minimoLimites: 1,
  ejerciciosConsecutivos: 2,
  mide: 'propio',
  comparador: 'mayor',
  rige: 'superado',
  fechaExigible: null,
  consecuencia: 'Consecuencia sintética',
  norma: 'Norma sintética',
  actualizadoPor: 'a1111111-1111-4111-8111-111111111111',
  actualizadoEn: '2026-12-01T00:00:00.000Z',
  version: 1,
};

describe('umbral', () => {
  it('el formulario conserva las cifras exactas', () => {
    const r = validarUmbral(formularioUmbral(umbral));
    expect(r.success && r.data.limites).toEqual(umbral.limites);
  });
  it('un alta vacía no propone nada y no es válida', () => {
    const f = formularioUmbral(undefined);
    expect(
      Object.values({ ...f, ...f.limites }).filter(
        (x) => x && typeof x === 'string',
      ),
    ).toEqual([]);
    expect(validarUmbral(f).success).toBe(false);
  });
  it('una cifra mal escrita no se ignora', () => {
    const f = formularioUmbral(umbral);
    expect(
      validarUmbral({ ...f, limites: { ...f.limites, activo: 'mil' } }).success,
    ).toBe(false);
    expect(leerMagnitudes({ activo: '1.234,5', plantilla_media: '0' })).toEqual(
      [
        { magnitud: 'activo', valor: '123450' },
        { magnitud: 'plantilla_media', valor: '0' },
      ],
    );
  });
  it('por fecha no lleva límites', () => {
    const f = { ...formularioUmbral(umbral), fechaExigible: '2027-07-01' };
    expect(validarUmbral(f).success).toBe(false);
    const r = validarUmbral({
      ...f,
      limites: formularioUmbral(undefined).limites,
    });
    expect(r.success && r.data.minimoLimites).toBe(0);
  });
  it('textos: sin dato no es un «no»', () => {
    expect(textoVigencia(null)).toBe('Sin determinar');
    expect(textoMagnitud('plantilla_media', '5050')).toBe('50,50 personas');
    expect(textoMagnitud('plantilla_media', null)).toBe('—');
    expect(
      semaforoUmbral({ cambia: false, vigente: null, vigentePrevisto: null })
        .texto,
    ).toBe('Sin datos');
  });
});

describe('calendario', () => {
  const fila: FilaCalendario = {
    tipo: 'formulacion',
    incluir: true,
    descripcion: '',
    meses: '3',
    desde: 'cierre',
    norma: 'Norma sintética',
    responsableId: '',
  };
  it('solo envía las filas marcadas y exige plazo y norma', () => {
    const otra = { ...fila, tipo: 'deposito' as const, incluir: false };
    const r = validarCalendario([fila, otra]);
    expect(r.success && r.data.obligaciones).toEqual([
      {
        tipo: 'formulacion',
        descripcion: null,
        meses: 3,
        desde: 'cierre',
        norma: 'Norma sintética',
        responsableId: null,
      },
    ]);
    for (const d of [{ meses: '' }, { norma: ' ' }, { incluir: false }])
      expect(validarCalendario([{ ...fila, ...d }]).success).toBe(false);
  });
  it('el CSV escapa comillas y neutraliza fórmulas', () => {
    const o: ObligacionCalendarioDto = {
      id: umbral.id,
      ejercicio: 2026,
      tipo: 'decision_socio_unico',
      descripcion: 'Acta "A"',
      vencimiento: '2027-06-30',
      plazo: null,
      norma: '=1+1',
      responsableId: null,
      responsable: null,
      estado: 'pendiente',
      motivo: null,
      evidencia: null,
      semaforo: 'en_plazo',
      diasRestantes: 10,
      estimado: false,
      version: 1,
    };
    const [cabecera, datos] = calendarioCsv([o]).split('\r\n');
    expect(cabecera.split(';')).toHaveLength(10);
    expect(datos).toContain('"Decisión del socio único: Acta ""A"""');
    expect(datos).toContain(`"'=1+1"`);
  });
});
