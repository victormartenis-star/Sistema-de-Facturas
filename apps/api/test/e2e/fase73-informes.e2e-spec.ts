import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getDb, ledgerAccounts, users } from '@erp/db';
import {
  balanceDtoSchema,
  flujosDtoSchema,
  patrimonioDtoSchema,
  sensibilidadDtoSchema,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  enInstante,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/*
 * Tramo 73.0 + 54.1. Un mayor sintético con las cuentas que cada fase
 * clasificaba a su manera: impuesto diferido, cuentas corrientes acreedoras,
 * anticipos, saldos contrarios al normal, un descubierto y una masa asignada.
 */
type Linea = {
  cuenta: string;
  debe?: number;
  haber?: number;
  projectId?: string;
};
const MAYOR: [string, Linea[]][] = [
  [
    '2026-01-02',
    [
      { cuenta: '5720', debe: 1000 },
      { cuenta: '1000', haber: 1000 },
    ],
  ],
  [
    '2026-01-20',
    [
      { cuenta: '2130', debe: 400 },
      { cuenta: '4740', debe: 50 },
      { cuenta: '5720', haber: 450 },
    ],
  ],
  [
    '2026-02-10',
    [
      { cuenta: '4300', debe: 600 },
      { cuenta: '7000', haber: 600 },
    ],
  ],
  [
    '2026-02-15',
    [
      { cuenta: '6000', debe: 200 },
      { cuenta: '3000', debe: 30 },
      { cuenta: '4000', haber: 230 },
    ],
  ],
  [
    '2026-03-05',
    [
      { cuenta: '4070', debe: 40 },
      { cuenta: '4380', haber: 70 },
      { cuenta: '5510', haber: 80 },
      { cuenta: '4790', haber: 25 },
      { cuenta: '4720', haber: 15 },
      { cuenta: '4751', debe: 12 },
      { cuenta: '5720', debe: 138 },
    ],
  ],
  [
    '2026-03-31',
    [
      { cuenta: '6810', debe: 20 },
      { cuenta: '2813', haber: 20 },
      { cuenta: '5700', haber: 5 },
      { cuenta: '4300', debe: 5 },
    ],
  ],
  // Después del corte de marzo: no puede aparecer en él.
  [
    '2026-04-15',
    [
      { cuenta: '5720', debe: 90 },
      { cuenta: '4300', haber: 90 },
    ],
  ],
];

describe('Tramo 73.0 · núcleo de informes', () => {
  let app: INestApplication;
  let admin: string, companyId: string;
  const leer = async (url: string, token = admin) =>
    (await authed(app, token).get(url).expect(200)).body;
  const asiento = (fecha: string, lineas: Linea[]) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: `Prueba sintética ${fecha}`, lineas })
      .expect(201);
  const asignarMasa = (codigo: string, masaBalance: string) =>
    getDb()
      .update(ledgerAccounts)
      .set({ masaBalance })
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.code, codigo),
        ),
      );

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    await authed(app, admin)
      .post('/contabilidad/cuentas/inicializar')
      .expect(200);
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'normal' })
      .expect(200);
    for (const [fecha, lineas] of MAYOR) await asiento(fecha, lineas);
    // Un depósito de clientes a más de un año, clasificado a mano.
    await asignarMasa('4380', 'pnc');
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('las Fases 55, 64 y 69 dan el mismo balance sobre el mismo mayor', async () => {
    const r55 = await leer(
      '/analisis-financiero/ratios?ejercicio=2026&fecha=2026-03-31',
    );
    const r64 = await leer('/contabilidad/ejercicios/2026/cuentas-anuales');
    const r69 = await leer('/plan-financiero/fuentes?inicio=2026-04&meses=12');
    const masas64 = Object.fromEntries(
      Object.entries(r64.balance).map(([k, v]) => [
        k,
        (v as { total?: number }).total ?? v,
      ]),
    );
    expect({
      f55: { ...r55.masas, descuadre: r55.descuadreCentimos },
      f64: masas64,
      f69: r69.apertura,
    }).toEqual({
      f55: {
        activoCorrienteCentimos: '134300',
        activoNoCorrienteCentimos: '43000',
        clientesCentimos: '60500',
        descuadre: '0',
        deudaFinancieraCentimos: '0',
        efectivoCentimos: '68300',
        existenciasCentimos: '7000',
        pasivoCorrienteCentimos: '29800',
        pasivoNoCorrienteCentimos: '9500',
        patrimonioNetoCentimos: '138000',
        proveedoresCentimos: '23000',
      },
      f64: {
        activoCorriente: 1343,
        activoNoCorriente: 430,
        cuadra: true,
        pasivoCorriente: 298,
        pasivoNoCorriente: 95,
        patrimonioNeto: 1380,
        resultadoEjercicio: 380,
        totalActivo: 1773,
        totalPatrimonioNetoYPasivo: 1773,
      },
      f69: {
        caja: '68300',
        clientes: '60500',
        deuda: '0',
        impuestoPendiente: '0',
        inmovilizado: '38000',
        otrosActivos: '10500',
        otrosPasivos: '16300',
        patrimonioNeto: '138000',
        proveedores: '23000',
      },
    });
  });

  const fila = (
    r: { filas: { clave: string; valores: (string | null)[] }[] },
    clave: string,
  ) => r.filas.find((f) => f.clave === clave)!.valores;
  const avisos = (r: { avisos: { codigo: string }[] }) =>
    r.avisos.map((a) => a.codigo);

  it('14, 15 y 18 van a pasivo no corriente en las tres fases, salvo masa asignada', async () => {
    const cuentas = [
      ['1420', 100],
      ['1500', 200],
      ['1800', 300],
    ] as const;
    for (const [codigo, haber] of cuentas) {
      await authed(app, admin)
        .post('/contabilidad/cuentas')
        .send({ codigo, nombre: `Sintética ${codigo}` });
      // El alta las deja como patrimonio y sin masa.
      const [c] = await getDb()
        .update(ledgerAccounts)
        .set({ type: 'patrimonio', masaBalance: null })
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.code, codigo),
          ),
        )
        .returning();
      expect(c.code).toBe(codigo);
      await asiento('2026-03-15', [
        { cuenta: '5720', debe: haber },
        { cuenta: codigo, haber },
      ]);
    }
    const balances = async () => {
      const { masas } = await leer(
        '/analisis-financiero/ratios?ejercicio=2026&fecha=2026-03-31',
      );
      const { balance, ecpn } = await leer(
        '/contabilidad/ejercicios/2026/cuentas-anuales',
      );
      const { apertura } = await leer(
        '/plan-financiero/fuentes?inicio=2026-04&meses=12',
      );
      expect(ecpn.cuadraConBalance).toBe(true);
      const p = patrimonioDtoSchema.parse(
        await leer('/analisis-financiero/patrimonio?hasta=2026-03-31'),
      );
      expect(p.cuadra).toBe(true);
      return {
        f55: [masas.pasivoNoCorrienteCentimos, masas.patrimonioNetoCentimos],
        f64: [balance.pasivoNoCorriente.total, balance.patrimonioNeto.total],
        f69: [apertura.otrosPasivos, apertura.patrimonioNeto],
      };
    };
    // 600 € más de pasivo; el patrimonio sigue en 1.380 €.
    expect(await balances()).toEqual({
      f55: ['69500', '138000'],
      f64: [695, 1380],
      f69: ['76300', '138000'],
    });
    await asignarMasa('1800', 'pn');
    expect(await balances()).toEqual({
      f55: ['39500', '168000'],
      f64: [395, 1680],
      f69: ['46300', '168000'],
    });
  });

  it('balance: el mismo que la Fase 55 a cualquier día, cuadrado y con aviso del descubierto', async () => {
    for (const fecha of ['2026-02-12', '2026-03-31']) {
      const b = balanceDtoSchema.parse(
        await leer(`/analisis-financiero/balance?fecha=${fecha}`),
      );
      const { masas } = await leer(
        `/analisis-financiero/ratios?ejercicio=2026&fecha=${fecha}`,
      );
      expect(b.descuadreCentimos).toEqual(['0', null, null]);
      expect(b.columnas.map((c) => [c.hasta, c.cobertura])).toEqual([
        [fecha, 'completa'],
        ['2025-12-31', 'sin_datos'],
        [fecha.replace('2026', '2025'), 'sin_datos'],
      ]);
      for (const [linea, masa] of [
        ['activoNoCorriente', 'activoNoCorrienteCentimos'],
        ['activoCorriente', 'activoCorrienteCentimos'],
        ['efectivo', 'efectivoCentimos'],
        ['patrimonioNeto', 'patrimonioNetoCentimos'],
        ['pasivoNoCorriente', 'pasivoNoCorrienteCentimos'],
        ['pasivoCorriente', 'pasivoCorrienteCentimos'],
      ])
        expect([linea, fila(b, linea)[0]]).toEqual([linea, masas[masa]]);
      // La caja solo está en negativo desde el 31 de marzo.
      expect(avisos(b)).toEqual(
        fecha === '2026-03-31' ? ['BANCO_DESCUBIERTO'] : [],
      );
    }
  });

  it('un asiento anulado después del corte sigue contando hasta su anulación', async () => {
    const a = await asiento('2026-03-10', [
      { cuenta: '6230', debe: 100 },
      { cuenta: '4100', haber: 100 },
    ]);
    await authed(app, admin)
      .post(`/contabilidad/asientos/${a.body.id}/anular`)
      .set('If-Match', `"${a.body.version}"`)
      .send({ motivo: 'Anulación sintética', fecha: '2026-04-20' })
      .expect(201);
    const marzo = await leer('/analisis-financiero/balance?fecha=2026-03-31');
    const abril = await leer('/analisis-financiero/balance?fecha=2026-04-30');
    expect(fila(marzo, 'proveedores')[0]).toBe('33000');
    expect(fila(abril, 'proveedores')[0]).toBe('23000');
    expect(fila(abril, 'patrimonioNeto')[0]).toBe('138000');
    const p = patrimonioDtoSchema.parse(
      await leer(
        '/analisis-financiero/patrimonio?desde=2026-04-01&hasta=2026-04-30',
      ),
    );
    expect(p.cuadra).toBe(true);
    expect(fila(p, 'total')).toEqual([
      '128000',
      '10000',
      '0',
      '0',
      '0',
      '138000',
    ]);
  });

  it('patrimonio y flujos explican el balance, con apertura, cierre y aplicación', async () => {
    // Actividad en 2025: hasta cerrar, a 2026 le falta la apertura.
    await asiento('2025-05-05', [
      { cuenta: '5720', debe: 500 },
      { cuenta: '1000', haber: 500 },
    ]);
    await asiento('2025-06-05', [
      { cuenta: '6230', debe: 60 },
      { cuenta: '5720', haber: 60 },
    ]);
    const antes = await leer('/analisis-financiero/balance?fecha=2026-03-31');
    expect(avisos(antes)).toContain('APERTURA_PENDIENTE');
    expect(antes.columnas[0].cobertura).toBe('parcial');
    expect(
      avisos(await leer('/analisis-financiero/flujos?hasta=2026-03-31')),
    ).toEqual(['APERTURA_PENDIENTE']);

    await authed(app, admin)
      .post('/contabilidad/ejercicios/2025/cerrar')
      .expect(200);
    const b = await leer('/analisis-financiero/balance?fecha=2026-03-31');
    expect(b.descuadreCentimos).toEqual(['0', '0', null]);
    expect(avisos(b)).not.toContain('APERTURA_PENDIENTE');
    expect(fila(b, 'patrimonioNeto').slice(0, 2)).toEqual(['182000', '44000']);

    const p = patrimonioDtoSchema.parse(
      await leer('/analisis-financiero/patrimonio?hasta=2026-03-31'),
    );
    expect(p.cuadra).toBe(true);
    // El saldo inicial es el patrimonio del cierre anterior.
    expect(fila(p, 'total')[0]).toBe('44000');
    expect(fila(p, 'total')[5]).toBe('182000');

    const f = flujosDtoSchema.parse(
      await leer(
        '/analisis-financiero/flujos?desde=2026-02-01&hasta=2026-04-30',
      ),
    );
    expect(f).toMatchObject({ cuadra: true, meses: [2, 3, 4] });
    // 440 de apertura + 1.000 − 450 de enero; después, +133 y +90.
    expect(f.efectivoInicialCentimos).toEqual([
      '99000',
      '99000',
      '112300',
      '99000',
    ]);
    expect(f.efectivoFinalCentimos.at(-1)).toBe('121300');
    expect(f.balanceFinalCentimos).toBe('121300');
    expect(fila(f, 'flujoNeto')).toEqual(f.variacionEfectivoCentimos);
  });

  it('ingreso con masa asignada, meses sin apuntes y apuntes sin el cierre', async () => {
    // Una masa puesta a un ingreso no lo cuenta dos veces en el patrimonio.
    await asignarMasa('7000', 'pn');
    const { ecpn } = await leer(
      '/contabilidad/ejercicios/2026/cuentas-anuales',
    );
    expect(ecpn.cuadraConBalance).toBe(true);

    // Mayo no tiene apuntes: el acumulado es parcial y no se estima.
    await asiento('2026-06-10', [
      { cuenta: '6230', debe: 10 },
      { cuenta: '4100', haber: 10 },
    ]);
    const s = await leer('/analisis-financiero/sensibilidad?fecha=2026-06-30');
    expect(avisos(s)).toEqual(['MESES_SIN_APUNTES']);
    expect(s.columnas[0].cobertura).toBe('parcial');
    expect(fila(s, 'cifraNegocios')[3]).toBeNull();

    // Un apunte posterior al corte no completa el mes.
    const corte = await leer(
      '/analisis-financiero/sensibilidad?fecha=2026-06-05',
    );
    expect(corte.avisos[0].mensaje).toContain('5, 6');

    // Cerrado el ejercicio, los apuntes del informe no incluyen el cierre.
    await asiento('2025-06-05', [
      { cuenta: '4300', debe: 500 },
      { cuenta: '7000', haber: 500 },
    ]);
    await authed(app, admin)
      .post('/contabilidad/ejercicios/2025/cerrar')
      .expect(200);
    const mayor = '/contabilidad/mayor/7000?desde=2025-01-01&hasta=2025-12-31';
    expect((await leer(mayor)).saldoFinal).toBe(0);
    expect((await leer(`${mayor}&sinCierre=true`)).saldoFinal).toBe(500);
    // El saldo de 2025 llega una sola vez, por la apertura de 2026.
    const clientes =
      '/contabilidad/mayor/4300?desde=2026-02-01&hasta=2026-02-05&sinCierre=true';
    expect((await leer(clientes)).saldoInicial).toBe(500);
    expect((await leer(`${clientes}&sinApertura=true`)).saldoInicial).toBe(0);
    const ventas = '/contabilidad/mayor/7000?desde=2026-02-01&hasta=2026-02-05';
    expect((await leer(`${ventas}&sinCierre=true`)).saldoInicial).toBe(0);
    const b = await leer('/analisis-financiero/sensibilidad?fecha=2025-12-31');
    expect(fila(b, 'cifraNegocios')[0]).toBe('50000');
  });

  it('sensibilidad: periodo anterior, estimación y filtro de obra', async () => {
    const obra = (await createProject(app, admin)).id;
    await asiento('2026-03-20', [
      { cuenta: '4300', debe: 300, projectId: obra },
      { cuenta: '7000', haber: 300, projectId: obra },
    ]);
    const s = sensibilidadDtoSchema.parse(
      await leer('/analisis-financiero/sensibilidad?fecha=2026-03-31'),
    );
    expect(fila(s, 'cifraNegocios')).toEqual(['90000', null, null, '360000']);
    expect(s.columnas.map((c) => c.estimacion)).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(s.columnas[2].desde).toBe('2025-04-01');
    expect(s.sensibilidad[0]).toEqual({
      puntoAprovisionamientosCentimos: '900',
      ventasUnoPorCientoCentimos: '700',
    });
    const o = await leer(
      `/analisis-financiero/sensibilidad?fecha=2026-03-31&obra=${obra}`,
    );
    expect(fila(o, 'cifraNegocios')).toEqual(['30000', null, null, '120000']);
    const b = await leer(
      `/analisis-financiero/balance?fecha=2026-03-31&obra=${obra}`,
    );
    expect(b.analitico).toBe(true);
    expect(avisos(b)).toContain('INFORME_PARCIAL_POR_AMBITO');
  });

  it('roles, empresas y validación', async () => {
    const rutas = [
      'balance?fecha=2026-03-31',
      'patrimonio?hasta=2026-03-31',
      'flujos?hasta=2026-03-31',
      'sensibilidad?fecha=2026-03-31',
    ].map((r) => `/analisis-financiero/${r}`);
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const obra = (await createObraUser(app, admin, [])).tokens.accessToken;
    // Otra empresa, con su propio administrador y sin apuntes.
    const otra = await crearEmpresa('Empresa de contraste');
    const email = `otra-${randomUUID()}@prueba.invalid`;
    await getDb()
      .insert(users)
      .values({
        companyId: otra,
        email,
        fullName: 'Otra persona',
        role: 'admin',
        passwordHash: await hashPassword('Test1234!'),
      });
    const ajeno = (await loginUser(app, email, 'Test1234!')).accessToken;
    for (const ruta of rutas) {
      await leer(ruta, lector);
      const r = await authed(app, obra).get(ruta).expect(403);
      expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(r.body.errorCode).toBe('PERMISSION_DENIED');
      const vacio = await leer(ruta, ajeno);
      expect(
        vacio.filas.every((f: { cuentas: unknown[] }) => !f.cuentas.length),
      ).toBe(true);
    }
    for (const mal of [
      'balance',
      'balance?fecha=2026-02-30',
      'balance?fecha=2026-03-31&tercero=x',
      'patrimonio?desde=2025-12-01&hasta=2026-03-31',
      'flujos?desde=2026-04-01&hasta=2026-03-31',
    ]) {
      const r = await authed(app, admin)
        .get(`/analisis-financiero/${mal}`)
        .expect(400);
      expect(r.body.errorCode).toBe('VALIDATION_ERROR');
    }
  });

  it('a las 00:30 de Madrid da las mismas cifras', async () => {
    const email = `noche-${randomUUID()}@prueba.invalid`;
    await createUserWithRole(app, admin, 'gerente', { email });
    const rutas = [
      '/analisis-financiero/balance?fecha=2026-03-31',
      '/analisis-financiero/patrimonio?hasta=2026-03-31',
      '/analisis-financiero/flujos?hasta=2026-03-31',
      '/analisis-financiero/sensibilidad?fecha=2026-03-31',
    ];
    const deDia = [];
    for (const r of rutas) deDia.push(await leer(r));
    const deNoche = await enInstante(
      app,
      '2026-12-31T23:30:00Z',
      email,
      async (token) => {
        const out = [];
        for (const r of rutas) out.push(await leer(r, token));
        return out;
      },
    );
    expect(deNoche).toEqual(deDia);
  });
});
