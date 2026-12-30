import type { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  budgetControlSnapshots,
  companies,
  contacts,
  deliveryNotes,
  getDb,
  purchaseOrders,
  users,
} from '@erp/db';
import {
  alertaDesviacionDtoSchema,
  controlObraDtoSchema,
  evaluacionControlObraDtoSchema,
  modificacionPresupuestoDtoSchema,
  hoyMadrid,
  umbralesObraDtoSchema,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

/** Mes `n` meses después del de `hoy` (con cambio de año). */
function mesMas(hoy: string, n: number) {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return { ejercicio: Math.floor(total / 12), mes: (total % 12) + 1 };
}

describe('Opción 2 · Tramo 2 · control presupuestario por obra', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let empresaId: string;
  let obraA: string;
  let obraB: string;
  let proveedor: string;
  let pedidoId: string;
  let modificacionId: string;
  let alertaId: string;
  const hoy = hoyMadrid();
  const m0 = mesMas(hoy, 0);
  const m1 = mesMas(hoy, 1);
  const m2 = mesMas(hoy, 2);
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);
  const ruta = (p = obraA) => `/control-presupuestario/obras/${p}`;
  const consultar = async (q = '') =>
    controlObraDtoSchema.parse(
      (await api().get(`${ruta()}${q}`).expect(200)).body,
    );
  const crearMod = (
    token: string,
    lineas: { capitulo: string; importeCentimos: string }[],
    clave?: string,
  ) => {
    const r = api(token).post(`${ruta()}/modificaciones`);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send({ motivo: `Modificado ${u()}`, lineas });
  };
  const decidir = (
    id: string,
    accion: 'aprobar' | 'rechazar' | 'anular',
    token: string,
    ifMatch?: string,
    body: object = {},
  ) => {
    const r = api(token).post(
      `/control-presupuestario/modificaciones/${id}/${accion}`,
    );
    if (ifMatch !== undefined) r.set('If-Match', ifMatch);
    return r.send(body);
  };
  const evaluar = (
    p: { ejercicio: number; mes: number },
    clave?: string,
    token = administracion,
  ) => {
    const r = api(token).post(`${ruta()}/evaluar`);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(p);
  };

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Control obra · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otra,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Control obra',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: ajeno,
        companyId: otra,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    obraA = (await createProject(app, admin)).id;
    obraB = (await createProject(app, admin)).id;
    obraUser = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    proveedor = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: `Estructuras ${u()}`,
      })
    ).id;
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, proveedor));

    // Presupuesto activo: capítulo 01 = 6.000 €, capítulo 02 = 4.000 €.
    const b = await createBudget(app, admin, obraA);
    await addBudgetItem(app, admin, b.id, {
      code: '01.01',
      unitPrice: 60,
      quantity: 100,
    });
    await addBudgetItem(app, admin, b.id, {
      code: '02.01',
      unitPrice: 40,
      quantity: 100,
    });
    await activateBudget(app, admin, b.id);

    // Comprometido: pedido emitido de 3.000 €.
    const [ped] = await getDb()
      .insert(purchaseOrders)
      .values({
        companyId: empresaId,
        projectId: obraA,
        contactId: proveedor,
        seq: 1,
        orderNumber: `PED-${u()}`,
        orderDate: hoy,
        description: 'Hormigón',
        amount: '3000.00',
        status: 'emitido',
      })
      .returning({ id: purchaseOrders.id });
    pedidoId = ped.id;

    // Coste real: factura de compra aprobada de 5.000 € de base.
    const f = (
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: proveedor,
          invoiceNumber: `FC-${u()}`,
          issueDate: hoy,
          dueDate: hoy,
          lines: [
            {
              description: 'Ferralla',
              baseAmount: 5000,
              vatPct: 21,
              projectId: obraA,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    // Cotejo: la compra se aprueba contra su albarán (ya facturado, no devenga).
    await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId: proveedor,
        projectId: obraA,
        noteNumber: `ALB-${u()}`,
        noteDate: hoy,
        amount: '5000.00',
        status: 'validado',
        invoiceId: f.id,
      });
    await api().post(`/invoices/${f.id}/aprobar`).expect(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) consulta en vivo: vigente por capítulo, comprometido y real en céntimos', async () => {
    const c = await consultar();
    expect(c).toMatchObject({
      originalCentimos: '1000000',
      modificacionesCentimos: '0',
      vigenteCentimos: '1000000',
      comprometidoCentimos: '300000',
      costeRealCentimos: '500000',
      periodificadoCentimos: '0',
      totalCentimos: '800000',
      disponibleCentimos: '200000',
      desviacionCentimos: '-200000',
      desviacionBps: '-2000',
      consumoBps: '8000',
      nivel: 'ok',
      periodo: null,
      umbrales: {
        avisoBps: 9000,
        criticoBps: 10000,
        version: 0,
        porDefecto: true,
      },
      alerta: null,
    });
    expect(c.capitulos).toEqual([
      expect.objectContaining({ capitulo: '01', vigenteCentimos: '600000' }),
      expect.objectContaining({ capitulo: '02', vigenteCentimos: '400000' }),
    ]);
    expect((await api().get(`${ruta()}?ejercicio=2026`)).status).toBe(400);
  });

  it('(b) modificaciones: idempotencia, vigente no negativo, If-Match y SoD', async () => {
    const k = `mod-${u()}`;
    const lineas = [
      { capitulo: '01', importeCentimos: '200000' },
      { capitulo: '02', importeCentimos: '-50000' },
    ];
    const r1 = await crearMod(administracion, lineas, k).expect(201);
    const m = modificacionPresupuestoDtoSchema.parse(r1.body);
    expect(m).toMatchObject({
      estado: 'borrador',
      totalCentimos: '150000',
      version: 1,
    });
    // Misma clave y mismo cuerpo: la misma respuesta.
    const r2 = await api(administracion)
      .post(`${ruta()}/modificaciones`)
      .set('Idempotency-Key', k)
      .send({ motivo: m.motivo, lineas });
    expect(r2.status).toBe(201);
    expect(r2.body.id).toBe(m.id);
    problema(
      await crearMod(administracion, lineas, k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await crearMod(administracion, [
        { capitulo: '02', importeCentimos: '-400001' },
      ]),
      'BUDGET_MOD_NEGATIVE',
      422,
    );
    expect(
      (
        await crearMod(administracion, [
          { capitulo: '01', importeCentimos: '0' },
        ])
      ).status,
    ).toBe(400);

    problema(
      await decidir(m.id, 'aprobar', gerente),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await decidir(m.id, 'aprobar', gerente, '"x"'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await decidir(m.id, 'aprobar', gerente, '"5"'),
      'VERSION_CONFLICT',
      412,
    );
    problema(
      await decidir(m.id, 'aprobar', administracion, '"1"'),
      'PERMISSION_DENIED',
      403,
    );

    // SoD: el gerente prepara otra y no puede decidirla; la rechaza el admin.
    const otra = modificacionPresupuestoDtoSchema.parse(
      (
        await crearMod(gerente, [
          { capitulo: '02', importeCentimos: '1000' },
        ]).expect(201)
      ).body,
    );
    problema(
      await decidir(otra.id, 'aprobar', gerente, '"1"'),
      'SOD_CONFLICT',
      403,
    );
    problema(
      await decidir(otra.id, 'rechazar', gerente, '"1"', {
        motivo: 'No procede',
      }),
      'SOD_CONFLICT',
      403,
    );
    expect((await decidir(otra.id, 'rechazar', admin, '"1"', {})).status).toBe(
      400,
    );
    const rechazada = modificacionPresupuestoDtoSchema.parse(
      (
        await decidir(otra.id, 'rechazar', admin, '"1"', {
          motivo: 'No procede',
        }).expect(200)
      ).body,
    );
    expect(rechazada).toMatchObject({ estado: 'rechazada', version: 2 });

    const ok = modificacionPresupuestoDtoSchema.parse(
      (await decidir(m.id, 'aprobar', gerente, '"1"').expect(200)).body,
    );
    expect(ok).toMatchObject({ estado: 'aprobada', version: 2 });
    problema(
      await decidir(m.id, 'aprobar', admin, '"2"'),
      'BUDGET_MOD_NOT_DRAFT',
      409,
    );
    modificacionId = m.id;

    const c = await consultar();
    expect(c).toMatchObject({
      modificacionesCentimos: '150000',
      vigenteCentimos: '1150000',
      modificacionesPendientes: 0,
    });
    expect(c.capitulos.map((x) => [x.capitulo, x.vigenteCentimos])).toEqual([
      ['01', '800000'],
      ['02', '350000'],
    ]);
    // El control de disponibilidad de pedidos usa ya el vigente.
    const disp = await api()
      .get(`/projects/${obraA}/control-presupuestario`)
      .expect(200);
    expect(disp.body.evaluacion.presupuestado).toBe(11500);

    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'budget_modification'),
          eq(auditLog.entityId, m.id),
          eq(auditLog.action, 'update'),
        ),
      );
    expect(aud).toMatchObject({
      oldData: { estado: 'borrador', version: 1 },
      newData: { estado: 'aprobada', version: 2 },
    });
  });

  it('(c) umbrales, foto del mes con periodificación y ciclo de la alerta', async () => {
    // Albarán de 1.000 € del pedido, periodificado y aprobado en el mes.
    await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId: proveedor,
        projectId: obraA,
        orderId: pedidoId,
        noteNumber: `ALB-${u()}`,
        noteDate: hoy,
        amount: '1000.00',
        status: 'validado',
      });
    const per = (
      await api(administracion)
        .post(`/cierre-mensual/${m0.ejercicio}/${m0.mes}/periodificacion`)
        .expect(201)
    ).body as { id: string };
    await api(gerente)
      .post(`/cierre-mensual/periodificaciones/${per.id}/aprobar`)
      .set('If-Match', '"1"')
      .expect(200);

    const umbral = (token: string, body: object, ifMatch?: string) => {
      const r = api(token).put(`${ruta()}/umbrales`);
      if (ifMatch) r.set('If-Match', ifMatch);
      return r.send(body);
    };
    problema(
      await umbral(administracion, { avisoBps: 6500, criticoBps: 9000 }),
      'PERMISSION_DENIED',
      403,
    );
    expect(
      (await umbral(gerente, { avisoBps: 9000, criticoBps: 9000 })).status,
    ).toBe(400);
    const u1 = umbralesObraDtoSchema.parse(
      (await umbral(gerente, { avisoBps: 6500, criticoBps: 9000 }).expect(200))
        .body,
    );
    expect(u1).toMatchObject({ version: 1, porDefecto: false });
    problema(
      await umbral(gerente, { avisoBps: 6000, criticoBps: 9000 }),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await umbral(gerente, { avisoBps: 6000, criticoBps: 9000 }, '"9"'),
      'VERSION_CONFLICT',
      412,
    );

    // Mes en curso: 200.000 comprometido (3.000 − 1.000 periodificado) +
    // 500.000 real + 100.000 periodificado = 800.000 sobre 1.150.000.
    const k = `eval-${u()}`;
    const r = await evaluar(m0, k).expect(201);
    const ev = evaluacionControlObraDtoSchema.parse(r.body);
    expect(ev.foto).toMatchObject({
      vigenteCentimos: '1150000',
      comprometidoCentimos: '200000',
      costeRealCentimos: '500000',
      periodificadoCentimos: '100000',
      totalCentimos: '800000',
      disponibleCentimos: '350000',
      desviacionCentimos: '-350000',
      desviacionBps: '-3043',
      consumoBps: '6957',
      nivel: 'aviso',
      umbrales: { avisoBps: 6500, criticoBps: 9000 },
    });
    expect(ev).toMatchObject({
      transicion: 'abrir',
      alerta: {
        nivel: 'aviso',
        estado: 'abierta',
        umbralBps: 6500,
        observadoBps: '6957',
        version: 1,
      },
    });
    alertaId = ev.alerta!.id;
    expect((await evaluar(m0, k).expect(201)).body).toEqual(r.body);
    problema(await evaluar(m0), 'BUDGET_SNAPSHOT_EXISTS', 409);

    const reconocer = (ifMatch?: string) => {
      const q = api(administracion).post(
        `/control-presupuestario/alertas/${alertaId}/reconocer`,
      );
      if (ifMatch) q.set('If-Match', ifMatch);
      return q.send({ nota: 'Revisado con el jefe de obra' });
    };
    problema(await reconocer(), 'PRECONDITION_REQUIRED', 428);
    const rec = alertaDesviacionDtoSchema.parse(
      (await reconocer('"1"').expect(200)).body,
    );
    expect(rec).toMatchObject({ estado: 'reconocida', version: 2 });
    problema(await reconocer('"2"'), 'BUDGET_ALERT_NOT_OPEN', 409);

    // Mes siguiente sin periodificación y umbral crítico más bajo: escala.
    await umbral(gerente, { avisoBps: 5000, criticoBps: 6900 }, '"1"').expect(
      200,
    );
    const e1 = evaluacionControlObraDtoSchema.parse(
      (await evaluar(m1).expect(201)).body,
    );
    expect(e1.foto).toMatchObject({
      comprometidoCentimos: '300000',
      periodificadoCentimos: '0',
      totalCentimos: '800000',
      consumoBps: '6957',
      nivel: 'critico',
    });
    expect(e1).toMatchObject({
      transicion: 'escalar',
      alerta: {
        id: alertaId,
        nivel: 'critico',
        estado: 'abierta',
        umbralBps: 6900,
        version: 3,
      },
    });

    // Modificación de +10.000 €: el consumo vuelve bajo el aviso y se resuelve.
    const mod = modificacionPresupuestoDtoSchema.parse(
      (
        await crearMod(administracion, [
          { capitulo: '03', importeCentimos: '1000000' },
        ]).expect(201)
      ).body,
    );
    await decidir(mod.id, 'aprobar', admin, '"1"').expect(200);
    const e2 = evaluacionControlObraDtoSchema.parse(
      (await evaluar(m2).expect(201)).body,
    );
    expect(e2.foto).toMatchObject({
      vigenteCentimos: '2150000',
      consumoBps: '3721',
      nivel: 'ok',
    });
    expect(e2).toMatchObject({
      transicion: 'resolver',
      alerta: { id: alertaId, estado: 'resuelta', version: 4 },
    });
    const fotos = await api(lector).get(`${ruta()}/fotos`).expect(200);
    expect(fotos.body).toHaveLength(3);
    const alertas = await api(lector).get(`${ruta()}/alertas`).expect(200);
    expect(alertas.body).toHaveLength(1);

    const trazas = await getDb()
      .select({
        action: auditLog.action,
        meta: auditLog.meta,
        oldData: auditLog.oldData,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'budget_deviation_alert'),
          eq(auditLog.entityId, alertaId),
        ),
      );
    expect(
      trazas
        .map(
          (t) =>
            (t.meta as { transicion?: string; accion?: string }).transicion ??
            (t.meta as { accion?: string }).accion,
        )
        .sort(),
    ).toEqual(['abrir', 'escalar', 'reconocer', 'resolver']);
    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });

  it('(d) aislamiento por empresa y obra accesible, y roles', async () => {
    // Jefe de obra: ve su obra, no la ajena (404) y no muta (403).
    await api(obraUser).get(ruta()).expect(200);
    problema(await api(obraUser).get(ruta(obraB)), 'PROJECT_NOT_FOUND', 404);
    problema(
      await crearMod(obraUser, [{ capitulo: '01', importeCentimos: '100' }]),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await crearMod(lector, [{ capitulo: '01', importeCentimos: '100' }]),
      'READ_ONLY_PROFILE',
      403,
    );
    // Otra empresa: 404 sin filtrar recursos ajenos ni cambiar nada.
    const otro = await intruso();
    problema(await api(otro).get(ruta()), 'PROJECT_NOT_FOUND', 404);
    problema(
      await api(otro).get(
        `/control-presupuestario/modificaciones/${modificacionId}`,
      ),
      'BUDGET_MOD_NOT_FOUND',
      404,
    );
    problema(
      await api(otro)
        .post(`/control-presupuestario/modificaciones/${modificacionId}/anular`)
        .set('If-Match', '"2"')
        .send({ motivo: 'Intento ajeno' }),
      'BUDGET_MOD_NOT_FOUND',
      404,
    );
    problema(
      await api(otro)
        .post(`/control-presupuestario/alertas/${alertaId}/reconocer`)
        .set('If-Match', '"4"')
        .send({ nota: 'Intento ajeno' }),
      'BUDGET_ALERT_NOT_FOUND',
      404,
    );
    problema(
      await api(otro).post(`${ruta()}/evaluar`).send(m2),
      'PROJECT_NOT_FOUND',
      404,
    );
    const fotos = await getDb()
      .select({ id: budgetControlSnapshots.id })
      .from(budgetControlSnapshots)
      .where(eq(budgetControlSnapshots.projectId, obraA));
    expect(fotos).toHaveLength(3);
    // La obra B, sin presupuesto: sin base para el consumo.
    const b = controlObraDtoSchema.parse(
      (await api().get(ruta(obraB)).expect(200)).body,
    );
    expect(b).toMatchObject({
      vigenteCentimos: '0',
      nivel: 'sin_presupuesto',
      consumoBps: null,
    });
  });
});
