import { describe, expect, it } from 'vitest';
import {
  agregarApuntesPorCuenta,
  compararSaldos,
  campoLibro,
  mostrarLineaLibro,
  libroOficialEstadoSchema,
  libroOficialGenerarSchema,
  libroOficialExportQuerySchema,
  LIBRO_OFICIAL_TRANSITIONS,
  MES_APERTURA,
  MES_CIERRE,
  paginarLibroDiario,
  periodoSaldo,
  reconstruirSaldos,
  serializarLibro,
  siguienteNumeroAsiento,
  verificarCorrelatividad,
  type AsientoLibro,
} from './libro-mayor';
import { transicion } from './maquina-estados';

describe('siguienteNumeroAsiento', () => {
  const base = {
    maximo: 0,
    unoLibre: true,
    aperturaReservada: false,
    esApertura: false,
  };

  it('primer ejercicio: el primer asiento es el 1', () => {
    expect(siguienteNumeroAsiento(base)).toBe(1);
    expect(
      siguienteNumeroAsiento({ ...base, maximo: 7, unoLibre: false }),
    ).toBe(8);
  });

  it('con continuidad: el 1 queda reservado y los demás empiezan en el 2', () => {
    const r = { ...base, aperturaReservada: true };
    expect(siguienteNumeroAsiento(r)).toBe(2);
    expect(siguienteNumeroAsiento({ ...r, maximo: 2 })).toBe(3);
  });

  it('la apertura toma el 1 aunque ya haya asientos posteriores', () => {
    expect(
      siguienteNumeroAsiento({
        ...base,
        aperturaReservada: true,
        maximo: 9,
        esApertura: true,
      }),
    ).toBe(1);
  });

  it('una segunda apertura (1 ocupado) sigue al mayor número', () => {
    expect(
      siguienteNumeroAsiento({
        maximo: 12,
        unoLibre: false,
        aperturaReservada: true,
        esApertura: true,
      }),
    ).toBe(13);
  });

  it('rechaza un máximo no entero o negativo', () => {
    expect(() => siguienteNumeroAsiento({ ...base, maximo: -1 })).toThrow(
      RangeError,
    );
    expect(() => siguienteNumeroAsiento({ ...base, maximo: 1.5 })).toThrow(
      RangeError,
    );
  });
});

describe('verificarCorrelatividad', () => {
  it('serie completa sin reserva', () => {
    const r = verificarCorrelatividad({
      numeros: [3, 1, 2],
      aperturaReservada: false,
      origenNumeroUno: 'manual',
    });
    expect(r).toMatchObject({
      correlativa: true,
      asientos: 3,
      primero: 1,
      ultimo: 3,
      totalHuecos: 0,
    });
  });

  it('detecta huecos', () => {
    const r = verificarCorrelatividad({
      numeros: [1, 2, 5, 7],
      aperturaReservada: false,
      origenNumeroUno: 'manual',
    });
    expect(r.correlativa).toBe(false);
    expect(r.huecos).toEqual([3, 4, 6]);
    expect(r.totalHuecos).toBe(3);
  });

  it('con reserva, la falta del 1 es apertura pendiente, no hueco', () => {
    const r = verificarCorrelatividad({
      numeros: [2, 3],
      aperturaReservada: true,
      origenNumeroUno: null,
    });
    expect(r).toMatchObject({
      correlativa: true,
      aperturaPendiente: true,
      totalHuecos: 0,
    });
  });

  it('con reserva, un 1 que no es apertura es solo un aviso', () => {
    const r = verificarCorrelatividad({
      numeros: [1, 2],
      aperturaReservada: true,
      origenNumeroUno: 'manual',
    });
    expect(r).toMatchObject({ correlativa: true, unoNoEsApertura: true });
  });

  it('ejercicio vacío', () => {
    const r = verificarCorrelatividad({
      numeros: [],
      aperturaReservada: false,
      origenNumeroUno: null,
    });
    expect(r).toMatchObject({
      correlativa: true,
      asientos: 0,
      primero: null,
      ultimo: null,
    });
  });

  it('lista como mucho 100 huecos pero los cuenta todos', () => {
    const r = verificarCorrelatividad({
      numeros: [1, 300],
      aperturaReservada: false,
      origenNumeroUno: 'manual',
    });
    expect(r.huecos).toHaveLength(100);
    expect(r.totalHuecos).toBe(298);
  });
});

describe('periodoSaldo', () => {
  it('apertura → 0, regularización y cierre → 13, resto → mes', () => {
    expect(periodoSaldo({ origen: 'apertura_ejercicio', mes: 1 })).toBe(
      MES_APERTURA,
    );
    expect(periodoSaldo({ origen: 'regularizacion_ejercicio', mes: 12 })).toBe(
      MES_CIERRE,
    );
    expect(periodoSaldo({ origen: 'cierre_ejercicio', mes: 12 })).toBe(
      MES_CIERRE,
    );
    expect(periodoSaldo({ origen: 'factura_compra', mes: 5 })).toBe(5);
  });

  it('el contra-asiento va al período del asiento anulado', () => {
    expect(
      periodoSaldo({
        origen: 'anulacion',
        origenAnulado: 'apertura_ejercicio',
        mes: 3,
      }),
    ).toBe(0);
    expect(
      periodoSaldo({ origen: 'anulacion', origenAnulado: 'manual', mes: 3 }),
    ).toBe(3);
  });

  it('rechaza meses fuera de 1–12', () => {
    expect(() => periodoSaldo({ origen: 'manual', mes: 0 })).toThrow(
      RangeError,
    );
    expect(() => periodoSaldo({ origen: 'manual', mes: 13 })).toThrow(
      RangeError,
    );
  });
});

describe('saldos mensuales', () => {
  it('agrega apuntes por cuenta en céntimos exactos', () => {
    const r = agregarApuntesPorCuenta([
      { cuentaId: 'b', debeCentimos: 1n, haberCentimos: 0n },
      { cuentaId: 'a', debeCentimos: 0n, haberCentimos: 3n },
      { cuentaId: 'b', debeCentimos: 2n, haberCentimos: 0n },
    ]);
    expect(r).toEqual([
      { cuentaId: 'a', debeCentimos: 0n, haberCentimos: 3n, lineas: 1 },
      { cuentaId: 'b', debeCentimos: 3n, haberCentimos: 0n, lineas: 2 },
    ]);
  });

  it('rechaza importes negativos', () => {
    expect(() =>
      agregarApuntesPorCuenta([
        { cuentaId: 'a', debeCentimos: -1n, haberCentimos: 0n },
      ]),
    ).toThrow(RangeError);
  });

  it('reconstruye con la misma regla de período y compara', () => {
    const rec = reconstruirSaldos([
      {
        mes: 1,
        origen: 'apertura_ejercicio',
        origenAnulado: null,
        cuentaId: 'c',
        debeCentimos: 100n,
        haberCentimos: 0n,
        lineas: 1,
      },
      {
        mes: 2,
        origen: 'manual',
        origenAnulado: null,
        cuentaId: 'c',
        debeCentimos: 50n,
        haberCentimos: 0n,
        lineas: 1,
      },
      {
        mes: 2,
        origen: 'anulacion',
        origenAnulado: 'manual',
        cuentaId: 'c',
        debeCentimos: 0n,
        haberCentimos: 50n,
        lineas: 1,
      },
    ]);
    expect(rec).toEqual([
      {
        mes: 0,
        cuentaId: 'c',
        debeCentimos: 100n,
        haberCentimos: 0n,
        lineas: 1,
      },
      {
        mes: 2,
        cuentaId: 'c',
        debeCentimos: 50n,
        haberCentimos: 50n,
        lineas: 2,
      },
    ]);
    expect(compararSaldos(rec, rec)).toEqual([]);
    const alterado = rec.map((s) =>
      s.mes === 2 ? { ...s, debeCentimos: 49n } : s,
    );
    const dif = compararSaldos(alterado, rec);
    expect(dif).toHaveLength(1);
    expect(dif[0]).toMatchObject({
      mes: 2,
      debeMaterializado: 49n,
      debeReconstruido: 50n,
    });
  });

  it('una fila que falta en un lado cuenta como cero', () => {
    const dif = compararSaldos(
      [],
      [
        {
          mes: 4,
          cuentaId: 'x',
          debeCentimos: 1n,
          haberCentimos: 0n,
          lineas: 1,
        },
      ],
    );
    expect(dif[0]).toMatchObject({
      debeMaterializado: 0n,
      debeReconstruido: 1n,
      lineasMaterializadas: 0,
    });
  });
});

const asientos: AsientoLibro[] = [
  {
    numero: 2,
    fecha: '2026-02-01',
    concepto: 'Compra | con separador',
    origen: 'manual',
    apuntes: [
      { cuenta: '600', debeCentimos: 1000n, haberCentimos: 0n },
      { cuenta: '400', debeCentimos: 0n, haberCentimos: 1000n },
    ],
  },
  {
    numero: 1,
    fecha: '2026-01-01',
    concepto: 'Apertura',
    origen: 'apertura_ejercicio',
    apuntes: [
      { cuenta: '572', debeCentimos: 500n, haberCentimos: 0n },
      { cuenta: '100', debeCentimos: 0n, haberCentimos: 500n },
    ],
  },
];

describe('serializarLibro', () => {
  it('mantiene la misma normalización de campos para la exportación por lotes', () => {
    expect(campoLibro('  Factura |   A\nB  ')).toBe('Factura A B');
    expect(campoLibro(null)).toBe('');
    expect(
      libroOficialExportQuerySchema.safeParse({ formato: 'pdf' }).success,
    ).toBe(true);
    expect(
      libroOficialExportQuerySchema.safeParse({ formato: 'rtf' }).success,
    ).toBe(true);
    expect(
      libroOficialExportQuerySchema.safeParse({ formato: 'csv' }).success,
    ).toBe(false);
  });
  it('presenta en euros importes grandes y saldo negativo sin convertir a Number', () => {
    expect(mostrarLineaLibro('L|1|1|6210|9007199254740993|0|Servicio')).toBe(
      'L | 1 | 1 | 6210 | 90071992547409,93 | 0,00 | Servicio',
    );
    expect(mostrarLineaLibro('S|6210|0|1|-1')).toBe(
      'S | 6210 | 0,00 | 0,01 | -0,01',
    );
  });
  it('diario: ordena por número, canonicaliza y totaliza', () => {
    const r = serializarLibro('diario', 2026, asientos);
    const lineas = r.contenido.trimEnd().split('\n');
    expect(lineas[0]).toBe('LIBRO|diario|2026');
    expect(lineas[1]).toBe('A|1|2026-01-01|apertura_ejercicio|Apertura');
    expect(lineas).toContain('A|2|2026-02-01|manual|Compra con separador');
    expect(lineas.at(-1)).toBe('T|1500|1500');
    expect(r).toMatchObject({ asientos: 2, primerNumero: 1, ultimoNumero: 2 });
  });

  it('es determinista: el mismo mayor da el mismo texto', () => {
    expect(serializarLibro('diario', 2026, asientos).contenido).toBe(
      serializarLibro('diario', 2026, [...asientos].reverse()).contenido,
    );
  });

  it('mayor y sumas y saldos por cuenta', () => {
    const mayor = serializarLibro('mayor', 2026, asientos).contenido;
    expect(mayor).toContain(
      'M|600|2|2026-02-01|1000|0|1000|Compra con separador',
    );
    expect(mayor).toContain('S|400|0|1000|-1000');
    const ss = serializarLibro('sumas_saldos', 2026, asientos).contenido;
    expect(ss).not.toContain('M|');
    expect(ss).toContain('S|100|0|500|-500');
  });

  it('inventarios y cuentas anuales no se generan en este tramo', () => {
    expect(() =>
      serializarLibro('inventarios_cuentas_anuales', 2026, asientos),
    ).toThrow(RangeError);
  });
});

describe('paginarLibroDiario', () => {
  it('suma y sigue entre páginas', () => {
    const p = paginarLibroDiario(asientos, 3);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({
      sumaPaginaDebe: 1500n,
      sumaPaginaHaber: 500n,
      sumaYSigueDebe: 1500n,
    });
    expect(p[1]).toMatchObject({
      sumaAnteriorDebe: 1500n,
      sumaAnteriorHaber: 500n,
      sumaYSigueDebe: 1500n,
      sumaYSigueHaber: 1500n,
    });
    expect(() => paginarLibroDiario(asientos, 0)).toThrow(RangeError);
  });
});

describe('libro oficial: estados y contratos', () => {
  it('transiciones permitidas y prohibidas', () => {
    expect(transicion('official_book', 'generado', 'presentado')).toBe(
      'presentado',
    );
    expect(transicion('official_book', 'presentado', 'legalizado')).toBe(
      'legalizado',
    );
    expect(() =>
      transicion('official_book', 'legalizado', 'sustituido'),
    ).toThrow();
    expect(() =>
      transicion('official_book', 'generado', 'legalizado'),
    ).toThrow();
    expect(LIBRO_OFICIAL_TRANSITIONS.sustituido).toEqual([]);
  });

  it('valida la petición de generación (oficial por defecto false)', () => {
    expect(
      libroOficialGenerarSchema.parse({ ejercicio: 2026, libro: 'diario' })
        .oficial,
    ).toBe(false);
    expect(() =>
      libroOficialGenerarSchema.parse({ ejercicio: 1999, libro: 'diario' }),
    ).toThrow();
    expect(() =>
      libroOficialGenerarSchema.parse({ ejercicio: 2026, libro: 'x' }),
    ).toThrow();
    expect(() =>
      libroOficialGenerarSchema.parse({
        ejercicio: 2026,
        libro: 'diario',
        extra: 1,
      }),
    ).toThrow();
    expect(() =>
      libroOficialEstadoSchema.parse({ estado: 'generado' }),
    ).toThrow();
  });
});
