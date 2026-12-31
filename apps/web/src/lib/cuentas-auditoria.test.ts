import { describe, expect, it } from 'vitest';
import {
  extractoCsv,
  filasDeNota,
  muestraCsv,
  rutaDeAuditor,
  tablaExtracto,
  validarAjuste,
} from './cuentas-auditoria';

/** Los importes llevan espacios duros; aquí solo importa el texto. */
const plano = (s: string) => s.replace(/\s/g, ' ');
const nota = (...p: Parameters<typeof filasDeNota>) =>
  filasDeNota(...p).map((f) => `${f.concepto}: ${plano(f.valor)}`);

describe('rutas del auditor externo', () => {
  it('solo las dos suyas, sin dejar pasar otras que empiecen igual', () => {
    expect(rutaDeAuditor('/auditoria-externa')).toBe(true);
    expect(rutaDeAuditor('/cuentas-anuales')).toBe(true);
    for (const r of ['/', '/cuentas', '/cuentas-anuales-2', '/liquidez'])
      expect(rutaDeAuditor(r)).toBe(false);
  });
});

describe('cifras de las notas', () => {
  it('pone la unidad de cada cifra y nombra las cuentas', () => {
    expect(
      nota('situacion_fiscal', {
        tipoEfectivoBps: '2500',
        modelo200Centimos: null,
        saldosDeudores: {
          cuentas: [
            {
              cuenta: '470',
              nombre: 'Hacienda deudora',
              importeCentimos: '123456',
            },
          ],
          totalCentimos: '123456',
        },
      }),
    ).toEqual([
      'Cuota del modelo 200: —',
      'Tipo efectivo: 25,00 %',
      'Saldos deudores · 470 Hacienda deudora: 1234,56 €',
      'Saldos deudores · Total: 1234,56 €',
    ]);
  });
  it('el movimiento se lee en su orden aunque llegue en el alfabético', () => {
    expect(
      nota('inmovilizado', {
        coste: {
          altasCentimos: '100',
          finalCentimos: '100',
          inicialCentimos: '0',
        },
      }),
    ).toEqual([
      'Coste · saldo inicial: 0,00 €',
      'Coste · altas: 1,00 €',
      'Coste · saldo final: 1,00 €',
    ]);
  });
  it('separa días, personas y recuentos, y omite lo que no es una cifra', () => {
    expect(
      nota('periodo_medio_pago', {
        actual: { cobertura: 'parcial', pmpDias: '1', facturasEnPlazo: 12 },
        variacionDias: '-3',
      }),
    ).toEqual([
      'Ejercicio · periodo medio de pago: 1 día',
      'Ejercicio · facturas pagadas en plazo: 12',
      'Variación del periodo medio: -3 días',
    ]);
    expect(
      nota('plantilla', {
        categorias: [{ categoria: 'Oficial', hombresCentesimas: '250' }],
        sinFecha: 0,
      }),
    ).toEqual([
      'Oficial · hombres: 2,50 personas',
      'Trabajadores sin fecha de alta: 0',
    ]);
  });
  it('las operaciones vinculadas llevan su tipo y los saldos, su signo', () => {
    expect(
      nota('operaciones_vinculadas', {
        operaciones: [
          {
            nombre: 'Socio',
            tipo: 'prestamo',
            ingresosCentimos: '100',
            pagosCentimos: '0',
          },
        ],
        saldos: [{ cuenta: '5510', nombre: 'Socio', saldoCentimos: '-100' }],
        contratosSocioUnico: 2,
      }),
    ).toEqual([
      'Socio · Préstamos y cuentas corrientes · ingresos: 1,00 €',
      'Socio · Préstamos y cuentas corrientes · pagos: 0,00 €',
      '5510 Socio · saldo: −1,00 €',
      'Contratos inscritos con el socio único: 2',
    ]);
  });
  it('la aplicación del resultado llega en euros', () => {
    expect(
      nota('aplicacion_resultado', {
        reparto: [{ cuenta: '112', nombre: 'Reserva legal', importe: 100.1 }],
      }),
    ).toEqual(['112 Reserva legal: 100,10 €']);
    expect(nota('aplicacion_resultado', null)).toEqual([]);
  });
});

describe('extractos entregados', () => {
  it('una lista es una tabla, sin identificadores y con los tramos abiertos', () => {
    const t = tablaExtracto([
      {
        tipo: 'cliente',
        terceroId: 'x',
        tramos: { no_vencido: '100', mas_90: '-100050' },
        totalCentimos: '100',
        terceroNombre: '=Cliente; uno',
      },
    ])!;
    expect(t.columnas).toEqual([
      'Tercero',
      'Tipo',
      'No vencido',
      'Más de 90 días',
      'Total',
    ]);
    expect(t.filas[0].map(plano)).toEqual([
      '=Cliente; uno',
      'cliente',
      '1,00 €',
      '−1000,50 €',
      '1,00 €',
    ]);
    // Ni separadores sueltos ni fórmulas al abrirlo en una hoja de cálculo.
    expect(extractoCsv(t).split('\r\n')[1]).toBe(
      `"'=Cliente; uno";"cliente";"1,00";"-1000,50";"1,00"`,
    );
  });
  it('lo que no es una lista se enseña tal cual', () => {
    expect(tablaExtracto({ estado: 'cerrado' })).toBeNull();
    expect(tablaExtracto([])).toEqual({ columnas: [], filas: [] });
  });
});

describe('muestra', () => {
  it('lleva la semilla y la huella para poder repetirla', () => {
    const csv = muestraCsv({
      ejercicio: 2025,
      poblacion: 'facturas_venta',
      tamano: 1,
      semilla: 'auditor',
      totalPoblacion: 3,
      importePoblacionCentimos: '300',
      huellaPoblacion: 'f'.repeat(64),
      elementos: [
        { id: 'a', numero: 'F-1', fecha: '2025-03-01', importeCentimos: '100' },
      ],
    });
    expect(csv).toContain('"Semilla";"auditor"');
    expect(csv).toContain('f'.repeat(64));
    expect(csv.split('\r\n').at(-1)).toBe('"F-1";"2025-03-01";"1,00";"a"');
  });
});

describe('ajuste escrito en euros', () => {
  const base = {
    ejercicio: 2025,
    tipo: 'ajuste' as const,
    descripcion: 'Deterioro de cliente',
    referencia: 'PT-01',
  };
  const gasto = [
    { cuenta: '694', debe: '100,50', haber: '' },
    { cuenta: '490', debe: '', haber: '100,50' },
  ];
  it('pasa a céntimos, ignora las filas vacías y calcula el efecto', () => {
    const r = validarAjuste({
      ...base,
      lineas: [...gasto, { cuenta: '', debe: '', haber: '' }],
    });
    expect(r.error).toBeNull();
    expect(r.efecto).toBe('-10050');
    expect(r.datos?.lineas).toEqual([
      { cuenta: '694', debeCentimos: '10050', haberCentimos: '0' },
      { cuenta: '490', debeCentimos: '0', haberCentimos: '10050' },
    ]);
  });
  it('explica el descuadre y la reclasificación que cambia el resultado', () => {
    const mal = [gasto[0], { ...gasto[1], haber: '100' }];
    expect(validarAjuste({ ...base, lineas: mal })).toMatchObject({
      datos: null,
      error: 'El debe y el haber no cuadran',
    });
    expect(
      validarAjuste({ ...base, tipo: 'reclasificacion', lineas: gasto }),
    ).toMatchObject({
      datos: null,
      error: 'Una reclasificación no puede cambiar el resultado',
    });
  });
  it('un importe mal escrito no se toma por cero', () => {
    const lineas = [{ ...gasto[0], haber: 'abc' }, gasto[1]];
    expect(validarAjuste({ ...base, lineas }).datos).toBeNull();
  });
});
