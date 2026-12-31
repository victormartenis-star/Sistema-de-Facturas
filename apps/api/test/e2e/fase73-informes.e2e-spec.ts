import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getDb, ledgerAccounts } from '@erp/db';
import { limpiarEmpresasExtra } from './audit-test-utils';
import { authed, createTestApp, registerUser } from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/*
 * Tramo 73.0 + 54.1. Un mayor sintético con las cuentas que cada fase
 * clasificaba a su manera: impuesto diferido, cuentas corrientes acreedoras,
 * anticipos, saldos contrarios al normal, un descubierto y una masa asignada.
 */
type Linea = { cuenta: string; debe?: number; haber?: number };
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
});
