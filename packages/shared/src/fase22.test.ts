import { describe, expect, it } from 'vitest';
import {
  OPERACIONES_APROBACION,
  OPERACIONES_UMBRAL_P2P,
  OPERACION_APROBACION_LABELS,
  PUERTA_APROBACION_LABELS,
} from './aprobaciones';
import { reglaAplicable } from './calculo';
import type { RolAprobador } from './roles';
import { TITULO_POR_CODIGO } from './errores';
import {
  CODIGOS_ERROR_FASE22,
  ErrorFase22,
  desgloseCostePartes,
  importeEstimadoSolicitud,
  partesPendientesDto,
  planVencimientosRectificacion,
  resolverParteMaquinaria,
  trazaRecepcionPedido,
  type EquipoParte,
} from './fase22';
import { parteMaquinariaCreateSchema } from './partes-diarios';

const OBRA = 'obra-a';
const OTRA = 'obra-b';

const equipo = (e: Partial<EquipoParte> = {}): EquipoParte => ({
  ownership: 'propia',
  estado: 'operativo',
  fechaBaja: null,
  tarifaInternaHora: null,
  tarifaInternaDesde: null,
  ...e,
});

const codigoDe = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ErrorFase22) return `${e.codigo}:${e.estado}`;
    throw e;
  }
  return null;
};

describe('Fase 22 · coste de partes por aprobación', () => {
  it('solo lo aprobado es coste imputado; lo pendiente se separa sin duplicar', () => {
    const filas = [
      { total: '100.10', aprobado: true },
      { total: '0.20', aprobado: false },
      { total: 50, aprobado: true },
      { total: '33.33', aprobado: false },
    ];
    const copia = structuredClone(filas);
    const d = desgloseCostePartes(filas);
    expect(d.aprobado).toBe(15010n);
    expect(d.pendiente).toBe(3353n);
    expect(d.total).toBe(d.aprobado + d.pendiente);
    expect(filas).toEqual(copia);
  });

  it('admite importes negativos (correcciones) sin perder céntimos', () => {
    const d = desgloseCostePartes([
      { total: '-10.05', aprobado: true },
      { total: '10.05', aprobado: true },
      { total: '-0.01', aprobado: false },
    ]);
    expect(d.aprobado).toBe(0n);
    expect(d.pendiente).toBe(-1n);
  });

  it('el DTO de pendientes suma personal y maquinaria', () => {
    expect(
      partesPendientesDto({
        personal: 12345n,
        maquinaria: 655n,
        numPersonal: 2,
        numMaquinaria: 1,
      }),
    ).toEqual({
      partesPersonal: 123.45,
      partesMaquinaria: 6.55,
      total: 130,
      numPartesPersonal: 2,
      numPartesMaquinaria: 1,
    });
  });
});

describe('Fase 22 · coherencia del parte de maquinaria', () => {
  it('sin equipo exige tarifa y toma propiedad propia por defecto', () => {
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-11-10',
        hourlyRate: 41.2,
        equipo: null,
      }),
    ).toEqual({
      ownership: 'propia',
      hourlyRate: '41.20',
      origenTarifa: 'manual',
    });
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-11-10',
          equipo: null,
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.TARIFA_REQUERIDA}:422`);
  });

  it('aplica la tarifa interna TCO vigente en la fecha y la propiedad del equipo', () => {
    const e = equipo({
      ownership: 'alquilada',
      tarifaInternaHora: '57.5',
      tarifaInternaDesde: '2026-11-01',
    });
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-11-01',
        equipo: e,
      }),
    ).toEqual({
      ownership: 'alquilada',
      hourlyRate: '57.50',
      origenTarifa: 'tarifa_interna',
    });
    // Anterior a la vigencia: no hay tarifa que aplicar.
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-10-31',
          equipo: e,
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.TARIFA_REQUERIDA}:422`);
    // La tarifa manual prevalece sobre la interna.
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-11-05',
        hourlyRate: '10',
        equipo: e,
      }).origenTarifa,
    ).toBe('manual');
  });

  it('rechaza propiedad incoherente con la ficha', () => {
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-11-05',
          hourlyRate: 10,
          ownership: 'alquilada',
          equipo: equipo(),
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.PROPIEDAD_INCOHERENTE}:422`);
  });

  it('rechaza equipos de baja después de su fecha de baja', () => {
    const e = equipo({ estado: 'baja', fechaBaja: '2026-11-15' });
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-11-15',
        hourlyRate: 10,
        equipo: e,
      }).hourlyRate,
    ).toBe('10.00');
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-11-16',
          hourlyRate: 10,
          equipo: e,
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.EQUIPO_BAJA}:422`);
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-11-01',
          hourlyRate: 10,
          equipo: equipo({ estado: 'baja' }),
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.EQUIPO_BAJA}:422`);
  });

  it('409 si ese día el equipo está asignado a otra obra (y no a esta)', () => {
    const asignaciones = [
      { projectId: OTRA, desde: '2026-11-01', hasta: '2026-11-10' },
      { projectId: OBRA, desde: '2026-11-11', hasta: null },
    ];
    expect(
      codigoDe(() =>
        resolverParteMaquinaria({
          projectId: OBRA,
          workDate: '2026-11-10',
          hourlyRate: 10,
          equipo: equipo(),
          asignaciones,
        }),
      ),
    ).toBe(`${CODIGOS_ERROR_FASE22.EQUIPO_EN_OTRA_OBRA}:409`);
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-11-11',
        hourlyRate: 10,
        equipo: equipo(),
        asignaciones,
      }).ownership,
    ).toBe('propia');
    // Sin asignación ese día: no se bloquea.
    expect(
      resolverParteMaquinaria({
        projectId: OBRA,
        workDate: '2026-10-01',
        hourlyRate: 10,
        equipo: equipo(),
        asignaciones,
      }).hourlyRate,
    ).toBe('10.00');
  });

  it('el esquema admite omitir tarifa y propiedad', () => {
    const r = parteMaquinariaCreateSchema.parse({
      projectId: '00000000-0000-4000-8000-000000000001',
      machineName: 'Retro',
      workDate: '2026-11-01',
      hoursUsed: 4,
    });
    expect(r.hourlyRate).toBeUndefined();
    expect(r.ownership).toBeUndefined();
  });
});

describe('Fase 22 · rectificación con retenciones liberadas', () => {
  const v = (
    id: string,
    status: string,
    amount: string,
    settledAmount: string,
  ) => ({ id, status, amount, settledAmount });

  it('cierra por lo liquidado los referenciados y borra solo los libres', () => {
    const vencimientos = [
      v('ord', 'previsto', '900.00', '0'),
      v('ret-origen', 'previsto', '60.00', '0'),
      v('ret-liberada', 'previsto', '40.00', '0'),
      v('parcial', 'previsto', '100.00', '25.50'),
      v('pagado', 'pagado', '10.00', '10.00'),
    ];
    const copia = structuredClone(vencimientos);
    const plan = planVencimientosRectificacion(
      vencimientos,
      new Set(['ret-origen', 'ret-liberada']),
    );
    expect(plan).toEqual([
      { id: 'ord', accion: 'borrar', importeFinal: '0.00' },
      { id: 'ret-origen', accion: 'cerrar', importeFinal: '0.00' },
      { id: 'ret-liberada', accion: 'cerrar', importeFinal: '0.00' },
      { id: 'parcial', accion: 'cerrar', importeFinal: '25.50' },
      { id: 'pagado', accion: 'mantener', importeFinal: '10.00' },
    ]);
    expect(vencimientos).toEqual(copia);
  });

  it('funciona con importes negativos (rectificativa de rectificativa)', () => {
    expect(
      planVencimientosRectificacion(
        [v('n', 'previsto', '-50.00', '-20.00')],
        new Set(),
      ),
    ).toEqual([{ id: 'n', accion: 'cerrar', importeFinal: '-20.00' }]);
  });
});

describe('Fase 22 · trazabilidad P2P y umbrales', () => {
  it('lo servido y la provisión incluyen las hojas aceptadas; las pendientes solo se informan', () => {
    const t = trazaRecepcionPedido({
      pedido: '1000',
      albaranes: '300',
      albaranesValidados: '200',
      serviciosAceptados: '250.25',
      serviciosPendientes: '100',
      facturado: '400',
    });
    expect(t).toEqual({
      servido: 55025n,
      recibido: 45025n,
      pendienteServir: 44975n,
      provision: 15025n,
      pendienteConformidad: 10000n,
    });
  });

  it('sin hojas el cuadro es el de siempre (provisión negativa si se factura de más)', () => {
    const t = trazaRecepcionPedido({
      pedido: 100,
      albaranes: 100,
      albaranesValidados: 100,
      serviciosAceptados: 0,
      serviciosPendientes: 0,
      facturado: 120,
    });
    expect(t.provision).toBe(-2000n);
    expect(t.pendienteServir).toBe(0n);
  });

  it('el importe estimado de la solicitud ignora las líneas sin precio', () => {
    const lineas = [
      { cantidad: '2.500', precioEstimado: '10.1234' },
      { cantidad: 3, precioEstimado: null },
      { cantidad: 1, precioEstimado: 100 },
    ];
    const copia = structuredClone(lineas);
    expect(importeEstimadoSolicitud(lineas)).toBe(12531n);
    expect(lineas).toEqual(copia);
  });

  it('las operaciones P2P tienen etiqueta, puerta y título de error', () => {
    expect(OPERACIONES_APROBACION).toEqual(
      expect.arrayContaining([...OPERACIONES_UMBRAL_P2P]),
    );
    for (const o of OPERACIONES_UMBRAL_P2P) {
      expect(OPERACION_APROBACION_LABELS[o]).toBeTruthy();
      expect(PUERTA_APROBACION_LABELS[o]).toBeTruthy();
    }
    for (const c of Object.values(CODIGOS_ERROR_FASE22)) {
      expect(TITULO_POR_CODIGO[c]).toBeTruthy();
    }
  });

  it('el umbral por empresa solo aplica a su operación y desde su importe', () => {
    const regla = (
      operacion: 'solicitud_compra' | 'hoja_servicio',
      importeMinimo: string,
      rolRequerido: RolAprobador = 'gerente',
    ) => ({
      id: `${operacion}-${importeMinimo}`,
      operacion,
      importeMinimo,
      projectId: null,
      rolRequerido,
      activa: true,
    });
    const reglas = [
      regla('solicitud_compra', '5000'),
      regla('hoja_servicio', '1000', 'admin'),
    ];
    expect(
      reglaAplicable(reglas, {
        operacion: 'solicitud_compra',
        projectId: OBRA,
        importe: '4999.99',
      }),
    ).toBeNull();
    expect(
      reglaAplicable(reglas, {
        operacion: 'solicitud_compra',
        projectId: OBRA,
        importe: '5000',
      })?.id,
    ).toBe('solicitud_compra-5000');
    expect(
      reglaAplicable(reglas, {
        operacion: 'hoja_servicio',
        projectId: OBRA,
        importe: '1000.00',
      })?.rolRequerido,
    ).toBe('admin');
  });
});
