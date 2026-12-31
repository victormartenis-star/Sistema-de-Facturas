import { INestApplication } from '@nestjs/common';
import { companies, getDb, users } from '@erp/db';
import type { CockpitCierreDto } from '@erp/shared';
import { CierreService } from '../../src/cierre/cierre.service';
import {
  authed,
  createContact,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
  reabrirPeriodo,
  devengoSinImpuesto,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 11: cierre atómico del Close Cockpit (re-verificación de los
 * controles volátiles bajo el bloqueo del periodo, dentro de la misma
 * transacción que cierra) y política del cierre técnico directo
 * (compatible / estricto con excepción de admin auditada).
 */
describe('Cierre atómico y política del cierre técnico (integración)', () => {
  let app: INestApplication;
  let companyB: string;
  let token: string;
  const PASSWORD = 'Test1234!';

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    const [b] = await getDb()
      .insert(companies)
      .values({
        name: 'Sociedad Compatible SL',
        taxId: 'B-66.666.666',
        createdAt: new Date('2000-01-01T00:00:00Z'),
      })
      .returning();
    companyB = b.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetTestDb();
    token = (
      await registerUser(app, {
        email: `ca11-${Date.now()}@test.dintel.es`,
        password: PASSWORD,
      })
    ).accessToken;
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
  });

  const A = () => authed(app, token);
  const clave = () => crypto.randomUUID();

  /** Deja el mes listo: cadena verificada y visto bueno firmado. */
  async function prepararListo(mes: number) {
    await A()
      .post(`/cierre/2026/${mes}/verificar`)
      .set('Idempotency-Key', clave())
      .send({})
      .expect(200);
    const c = await A()
      .put(`/cierre/2026/${mes}/tareas/revision_gerencia`)
      .send({ estado: 'completada', evidencia: 'Revisado y conforme' })
      .expect(200);
    expect(c.body.estado).toBe('listo');
    return c.body as CockpitCierreDto;
  }

  async function asiento(fecha: string) {
    return A()
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Aportación',
        lineas: [
          { cuenta: '5720', debe: 100 },
          { cuenta: '1000', haber: 100 },
        ],
      });
  }

  const estadoMes = async (mes: number) =>
    (await A().get(`/cierre/2026/${mes}`).expect(200)).body.periodo.estado;

  it('re-verifica dentro de la transacción: una factura que entra tras la consulta bloquea el cierre', async () => {
    const listo = await prepararListo(3);
    // Entre la evaluación y el cierre se aprueba una venta en marzo.
    const cliente = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Cliente Concurrente SA',
      taxId: 'A87654321',
    });
    const f = await A()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `FV-${Date.now()}`,
        issueDate: '2026-03-20',
        dueDate: '2026-04-20',
        lines: [{ description: 'Obra', baseAmount: 500, vatPct: 21 }],
      })
      .expect(201);
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    // Simula la carrera: la evaluación previa (fuera de la transacción) ve el
    // estado de antes de la factura.
    const espia = jest
      .spyOn(
        CierreService.prototype as unknown as {
          calcular: () => Promise<CockpitCierreDto>;
        },
        'calcular',
      )
      .mockResolvedValueOnce(listo);
    const r = await A()
      .post('/cierre/2026/3/cerrar')
      .set('Idempotency-Key', clave())
      .send({});
    expect(espia).toHaveBeenCalled();
    expect(r.status).toBe(409);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
    expect(r.body).toMatchObject({
      errorCode: 'CLOSE_BLOCKED_CONCURRENT',
      nuevosBloqueos: ['interfaz_contable'],
    });
    expect(r.body.detalle.interfaz_contable).toContain('sin contabilizar');
    expect(await estadoMes(3)).toBe('abierto');
    const cierres = await A()
      .get('/audit?entityType=fiscal_period_close')
      .expect(200);
    expect((cierres.body.items ?? cierres.body).length).toBe(0);

    // Corregido (interfaz), cierra y la auditoría registra la re-verificación.
    await devengoSinImpuesto(app, token, 2026);
    await A().post('/contabilidad/interfaz/contabilizar').expect(200);
    await A()
      .post('/cierre/2026/3/cerrar')
      .set('Idempotency-Key', clave())
      .send({})
      .expect(200);
    const tras = await A()
      .get('/audit?entityType=fiscal_period_close')
      .expect(200);
    const [evento] = (tras.body.items ?? tras.body) as {
      newData: { via: string; reverificados: string[] };
    }[];
    expect(evento.newData.via).toBe('cockpit');
    expect(evento.newData.reverificados).toContain('interfaz_contable');
  });

  it('carrera real asiento ↔ cierre: o el asiento entra antes o lo rechaza el periodo cerrado', async () => {
    await prepararListo(3);
    const [cierre, mov] = await Promise.all([
      A()
        .post('/cierre/2026/3/cerrar')
        .set('Idempotency-Key', clave())
        .send({}),
      asiento('2026-03-31'),
    ]);
    expect(cierre.status).toBe(200);
    expect([201, 409]).toContain(mov.status);
    if (mov.status === 409)
      expect(mov.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect(await estadoMes(3)).toBe('cerrado');
    // Nada entra ya en el mes cerrado.
    const despues = await asiento('2026-03-15');
    expect(despues.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    const integ = await A().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });

  it('política del cierre técnico: compatible auditado, estricto con excepción de admin y aislamiento', async () => {
    const pol0 = await A().get('/cierre/politica').expect(200);
    expect(pol0.body).toMatchObject({ modo: 'compatible', version: 0 });

    // Compatible: el cierre técnico funciona (sin cuerpo) y queda auditado.
    await A().post('/contabilidad/periodos/2026/4/cerrar').expect(200);
    const fp = await A().get('/audit?entityType=fiscal_period').expect(200);
    expect(
      ((fp.body.items ?? fp.body) as { newData: { via?: string } }[]).some(
        (e) => e.newData.via === 'tecnico',
      ),
    ).toBe(true);

    // Solo admin cambia la política; If-Match cuando ya existe.
    const gerente = await createUserWithRole(app, token, 'gerente');
    const G = authed(app, gerente.accessToken);
    await G.put('/cierre/politica').send({ modo: 'estricto' }).expect(403);
    const p1 = await A()
      .put('/cierre/politica')
      .send({ modo: 'estricto' })
      .expect(200);
    expect(p1.body).toMatchObject({ modo: 'estricto', version: 1 });
    await A().put('/cierre/politica').send({ modo: 'estricto' }).expect(428);
    await A()
      .put('/cierre/politica')
      .set('If-Match', '"1"')
      .send({ modo: 'estricto' })
      .expect(200);
    const vieja = await A()
      .put('/cierre/politica')
      .set('If-Match', '"1"')
      .send({ modo: 'compatible' });
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Estricto: el directo se rechaza; el bypass es solo de admin con motivo.
    const directo = await A().post('/contabilidad/periodos/2026/5/cerrar');
    expect(directo.status).toBe(409);
    expect(directo.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(directo.body.errorCode).toBe('CLOSE_TECHNICAL_FORBIDDEN');
    const porGerente = await G.post(
      '/contabilidad/periodos/2026/5/cerrar',
    ).send({
      forzar: true,
      motivo: 'Necesidad urgente de cierre',
    });
    expect(porGerente.status).toBe(403);
    expect(porGerente.body.errorCode).toBe('CLOSE_BYPASS_FORBIDDEN');
    const sinMotivo = await A()
      .post('/contabilidad/periodos/2026/5/cerrar')
      .send({ forzar: true, motivo: 'corto' });
    expect(sinMotivo.status).toBe(422);
    expect(sinMotivo.body.errorCode).toBe('CLOSE_BYPASS_REASON_REQUIRED');
    await A()
      .post('/contabilidad/periodos/2026/5/cerrar')
      .send({ forzar: true, motivo: 'Migración de saldos iniciales' })
      .expect(200);
    const fp2 = await A().get('/audit?entityType=fiscal_period').expect(200);
    expect(
      (
        (fp2.body.items ?? fp2.body) as {
          newData: { via?: string; motivo?: string; forzado?: boolean };
        }[]
      ).some(
        (e) =>
          e.newData.via === 'excepcion' &&
          e.newData.forzado === true &&
          e.newData.motivo === 'Migración de saldos iniciales',
      ),
    ).toBe(true);
    // Reabrir no depende de la política.
    expect((await reabrirPeriodo(app, token, 2026, 5)).status).toBe(200);

    // En estricto, el cockpit sigue cerrando (es la vía prevista).
    await prepararListo(6);
    await A()
      .post('/contabilidad/periodos/2026/5/cerrar')
      .send({ forzar: true, motivo: 'Cierre de mayo tras revisión' })
      .expect(200);
    await A()
      .post('/cierre/2026/6/cerrar')
      .set('Idempotency-Key', clave())
      .send({})
      .expect(200);
    expect(await estadoMes(6)).toBe('cerrado');

    // Otra sociedad conserva su propia política (compatible).
    const [ua] = await getDb().select().from(users).limit(1);
    const emailB = `ca11-b-${Date.now()}@test.dintel.es`;
    await getDb().insert(users).values({
      companyId: companyB,
      email: emailB,
      passwordHash: ua.passwordHash,
      fullName: 'Admin B',
      role: 'admin',
    });
    const B = authed(app, (await loginUser(app, emailB, PASSWORD)).accessToken);
    expect((await B.get('/cierre/politica').expect(200)).body.modo).toBe(
      'compatible',
    );
    await B.post('/contabilidad/periodos/2026/5/cerrar').expect(200);

    const pol = await A().get('/audit?entityType=close_policy').expect(200);
    expect((pol.body.items ?? pol.body).length).toBe(2);
    const integ = await A().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
