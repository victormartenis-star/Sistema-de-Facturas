import { INestApplication } from '@nestjs/common';
import { companies, getDb, users } from '@erp/db';
import {
  authed,
  createContact,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
  devengoSinImpuesto,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Financial Close Cockpit (Fase 10): checklist del mes con controles en
 * vivo (interfaz contable, auxiliares, amortización, periodo anterior),
 * verificación de la cadena de auditoría bajo demanda, firmas con evidencia,
 * excepciones solo donde se admiten, segregación, concurrencia, idempotencia,
 * cierre bloqueado hasta cumplir y aislamiento entre sociedades.
 */
describe('Close Cockpit: checklist, controles de integridad y cierre (integración)', () => {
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
        name: 'Otra Sociedad SL',
        taxId: 'B-77.777.777',
        createdAt: new Date('2000-01-01T00:00:00Z'),
      })
      .returning();
    companyB = b.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    token = (
      await registerUser(app, {
        email: `cc-${Date.now()}@test.dintel.es`,
        password: PASSWORD,
      })
    ).accessToken;
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
  });

  const A = () => authed(app, token);
  const clave = () => crypto.randomUUID();
  const tarea = (body: { tareas: { codigo: string }[] }, codigo: string) =>
    body.tareas.find((t) => t.codigo === codigo) as unknown as {
      satisfecha: boolean;
      motivo: string;
      version: number;
      automatico: {
        estado: string;
        incidencias: number;
        importe: number | null;
      } | null;
      firma: { estado: string; evidencia: string } | null;
    };

  async function ventaMarzo() {
    const cliente = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Cliente Cierre SA',
      taxId: 'A12345678',
    });
    const f = await A()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `FV-${Date.now()}`,
        issueDate: '2026-03-10',
        dueDate: '2026-04-10',
        lines: [{ description: 'Obra', baseAmount: 1000, vatPct: 21 }],
      })
      .expect(201);
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
  }

  it('controles en vivo, verificación, firmas con If-Match y cierre solo sin bloqueos', async () => {
    await ventaMarzo();
    const c0 = await A().get('/cierre/2026/3').expect(200);
    expect(c0.body).toMatchObject({
      ejercicio: 2026,
      mes: 3,
      desde: '2026-03-01',
      hasta: '2026-03-31',
      estado: 'bloqueado',
      periodo: { estado: 'abierto' },
    });
    expect(c0.body.tareas).toHaveLength(24);
    expect(tarea(c0.body, 'interfaz_contable').automatico).toMatchObject({
      estado: 'pendiente',
      incidencias: 1,
      importe: 1000,
    });
    expect(tarea(c0.body, 'conciliacion_auxiliares').automatico!.estado).toBe(
      'error',
    );
    expect(tarea(c0.body, 'asientos_cuadrados').satisfecha).toBe(true);
    expect(tarea(c0.body, 'periodo_anterior').satisfecha).toBe(true);
    expect(c0.body.bloqueos).toEqual(
      expect.arrayContaining([
        'interfaz_contable',
        'conciliacion_auxiliares',
        'cadena_auditoria',
        'revision_gerencia',
      ]),
    );
    // En marzo la obra en curso no es obligatoria.
    expect(c0.body.bloqueos).not.toContain('obra_en_curso');

    // La interfaz no se firma como excepción: se corrige.
    const noFirmable = await A()
      .put('/cierre/2026/3/tareas/interfaz_contable')
      .send({ estado: 'completada', evidencia: 'Lo revisaré' });
    expect(noFirmable.status).toBe(422);
    expect(noFirmable.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(noFirmable.body.errorCode).toBe('CLOSE_TASK_NOT_SIGNABLE');
    expect(noFirmable.headers['x-request-id']).toEqual(expect.any(String));

    await A().post('/contabilidad/interfaz/contabilizar').expect(200);
    const c1 = await A().get('/cierre/2026/3').expect(200);
    expect(tarea(c1.body, 'interfaz_contable').satisfecha).toBe(true);
    expect(tarea(c1.body, 'conciliacion_auxiliares').satisfecha).toBe(true);

    // Cerrar con bloqueos: 409 con la lista.
    const bloqueado = await A().post('/cierre/2026/3/cerrar').send({});
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body).toMatchObject({
      errorCode: 'CLOSE_BLOCKED',
      bloqueos: expect.arrayContaining([
        'cadena_auditoria',
        'impuesto_devengado',
        'revision_gerencia',
      ]),
    });

    await devengoSinImpuesto(app, token, 2026);
    // Verificación de la cadena: solo admin; idempotente por clave.
    const gerente = await createUserWithRole(app, token, 'gerente');
    const G = authed(app, gerente.accessToken);
    await G.post('/cierre/2026/3/verificar').expect(403);
    const k = clave();
    const v1 = await A()
      .post('/cierre/2026/3/verificar')
      .set('Idempotency-Key', k)
      .send({})
      .expect(200);
    expect(tarea(v1.body, 'cadena_auditoria')).toMatchObject({
      satisfecha: true,
    });
    const v2 = await A()
      .post('/cierre/2026/3/verificar')
      .set('Idempotency-Key', k)
      .send({})
      .expect(200);
    expect(v2.body.generadoEn).toBe(v1.body.generadoEn);

    // Visto bueno: administración no puede (segregación); evidencia obligatoria.
    const adm = await createUserWithRole(app, token, 'administracion');
    const vbAdm = await authed(app, adm.accessToken)
      .put('/cierre/2026/3/tareas/revision_gerencia')
      .send({ estado: 'completada', evidencia: 'Visto' });
    expect(vbAdm.status).toBe(403);
    expect(vbAdm.body.errorCode).toBe('CLOSE_TASK_FORBIDDEN');
    await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .send({ estado: 'completada' })
      .expect(400);
    const f1 = await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .send({ estado: 'completada', evidencia: 'Revisado el cierre de marzo' })
      .expect(200);
    expect(tarea(f1.body, 'revision_gerencia')).toMatchObject({
      satisfecha: true,
      version: 1,
      firma: { estado: 'completada', evidencia: 'Revisado el cierre de marzo' },
    });
    // Cambiar la firma exige If-Match; una versión vieja da 409.
    await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .send({ estado: 'completada', evidencia: 'Otra' })
      .expect(428);
    await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .set('If-Match', '"1"')
      .send({ estado: 'completada', evidencia: 'Revisado y conforme' })
      .expect(200);
    const viejo = await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .set('If-Match', '"1"')
      .send({ estado: 'pendiente' });
    expect(viejo.status).toBe(409);
    expect(viejo.body.errorCode).toBe('VERSION_CONFLICT');

    // Abril depende de marzo (con movimientos y abierto).
    const abril = await A().get('/cierre/2026/4').expect(200);
    expect(tarea(abril.body, 'periodo_anterior').automatico!.estado).toBe(
      'pendiente',
    );

    const cerrado = await G.post('/cierre/2026/3/cerrar')
      .set('Idempotency-Key', clave())
      .send({})
      .expect(200);
    expect(cerrado.body).toMatchObject({
      estado: 'cerrado',
      periodo: { estado: 'cerrado' },
      bloqueos: [],
    });
    const otraVez = await G.post('/cierre/2026/3/cerrar').send({});
    expect(otraVez.body.errorCode).toBe('CLOSE_PERIOD_CLOSED');
    const firmaTardia = await G.put('/cierre/2026/3/tareas/revision_gerencia')
      .set('If-Match', '"2"')
      .send({ estado: 'pendiente' });
    expect(firmaTardia.body.errorCode).toBe('CLOSE_PERIOD_CLOSED');
    const abril2 = await A().get('/cierre/2026/4').expect(200);
    expect(tarea(abril2.body, 'periodo_anterior').satisfecha).toBe(true);

    const resumen = await A().get('/cierre/2026').expect(200);
    expect(resumen.body.meses[2]).toMatchObject({
      mes: 3,
      estado: 'cerrado',
      firmas: 1,
    });

    const audit = await A()
      .get('/audit?entityType=close_checklist_item')
      .expect(200);
    expect((audit.body.items ?? audit.body).length).toBeGreaterThanOrEqual(3);
    const cierreAudit = await A()
      .get('/audit?entityType=fiscal_period_close')
      .expect(200);
    expect((cierreAudit.body.items ?? cierreAudit.body).length).toBe(1);
    const integ = await A().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });

  it('endurecimiento: altas de contacto y pedido idempotentes por Idempotency-Key', async () => {
    const k = clave();
    const cuerpo = {
      kind: 'proveedor',
      legalName: 'Proveedor Idempotente SL',
      taxId: 'B11223344',
    };
    const c1 = await A()
      .post('/contacts')
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(201);
    const c2 = await A()
      .post('/contacts')
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(201);
    expect(c2.body.id).toBe(c1.body.id);
    const otra = await A()
      .post('/contacts')
      .set('Idempotency-Key', k)
      .send({ ...cuerpo, legalName: 'Otro' });
    expect(otra.status).toBe(409);
    expect(otra.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
    const lista = await A().get('/contacts?search=Idempotente').expect(200);
    expect((lista.body.items ?? lista.body).length).toBe(1);

    const obra = await A()
      .post('/projects')
      .send({ code: `OB-${Date.now()}`, name: 'Obra', contractAmount: 1000 })
      .expect(201);
    const kp = clave();
    const pedido = {
      projectId: obra.body.id,
      contactId: c1.body.id,
      orderDate: '2026-03-01',
      description: 'Material',
      amount: 500,
    };
    const p1 = await A()
      .post('/purchase-orders')
      .set('Idempotency-Key', kp)
      .send(pedido)
      .expect(201);
    const p2 = await A()
      .post('/purchase-orders')
      .set('Idempotency-Key', kp)
      .send(pedido)
      .expect(201);
    expect(p2.body.id).toBe(p1.body.id);
    const pedidos = await A()
      .get(`/purchase-orders?projectId=${obra.body.id}`)
      .expect(200);
    expect((pedidos.body.items ?? pedidos.body).length).toBe(1);
  });

  it('excepción justificada en amortización y aislamiento entre sociedades', async () => {
    await A()
      .post('/activos')
      .send({
        codigo: 'AF-1',
        nombre: 'Equipo',
        categoria: 'maquinaria',
        fechaAdquisicion: '2026-01-01',
        fechaInicio: '2026-01-01',
        coste: 1200,
        vidaUtilMeses: 12,
      })
      .expect(201);
    const c = await A().get('/cierre/2026/3').expect(200);
    expect(tarea(c.body, 'amortizacion').automatico).toMatchObject({
      estado: 'pendiente',
      incidencias: 3,
      importe: 300,
    });
    const exc = await A()
      .put('/cierre/2026/3/tareas/amortizacion')
      .send({
        estado: 'completada',
        evidencia: 'Activo en revisión de vida útil: se amortiza en abril',
        referencia: 'ACTA-07',
      })
      .expect(200);
    expect(tarea(exc.body, 'amortizacion')).toMatchObject({
      satisfecha: true,
      motivo: 'Excepción justificada y firmada',
    });

    // Otra sociedad no ve la firma de esta.
    const [ua] = await getDb().select().from(users).limit(1);
    const emailB = `cc-b-${Date.now()}@test.dintel.es`;
    await getDb().insert(users).values({
      companyId: companyB,
      email: emailB,
      passwordHash: ua.passwordHash,
      fullName: 'Admin B',
      role: 'admin',
    });
    const B = authed(app, (await loginUser(app, emailB, PASSWORD)).accessToken);
    const cb = await B.get('/cierre/2026/3').expect(200);
    expect(tarea(cb.body, 'amortizacion')).toMatchObject({
      firma: null,
      version: 0,
    });
    expect(tarea(cb.body, 'amortizacion').automatico!.estado).toBe('ok');

    // Validaciones del periodo y de la tarea.
    const malMes = await A().get('/cierre/2026/13');
    expect(malMes.status).toBe(422);
    expect(malMes.body.errorCode).toBe('CLOSE_PERIOD_INVALID');
    const desconocida = await A()
      .put('/cierre/2026/3/tareas/inventada')
      .send({ estado: 'completada', evidencia: 'xxx' });
    expect(desconocida.status).toBe(404);
    expect(desconocida.body.errorCode).toBe('CLOSE_TASK_UNKNOWN');
    const lector = await createUserWithRole(app, token, 'lector');
    const L = authed(app, lector.accessToken);
    await L.get('/cierre/2026/3').expect(200);
    await L.put('/cierre/2026/3/tareas/amortizacion')
      .send({ estado: 'pendiente' })
      .expect(403);
  });
});
