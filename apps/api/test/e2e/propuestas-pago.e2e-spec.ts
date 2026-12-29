import type { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  contacts,
  deliveryNotes,
  getDb,
  paymentMilestones,
  sepaRemittanceItems,
  sepaRemittances,
  users,
} from '@erp/db';
import {
  addDays,
  bloqueoPagoDtoSchema,
  propuestaPagoDtoSchema,
  hoyMadrid,
  type PropuestaPagoDto,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  enInstante,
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

const IBAN_EMPRESA = 'ES9121000418450200051332';
const IBAN_PROVEEDOR = 'ES7921000813610123456789';

describe('Opción 1 · propuestas y remesas de pagos automatizadas por obra', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let lector: string;
  let obraToken: string;
  let empresaId: string;
  let cuentaId: string;
  let proveedorId: string;
  let sinIbanId: string;
  const hoy = hoyMadrid();
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);

  /** Factura de compra aprobada (líneas por obra, IVA 21 %) y su vencimiento. */
  async function compra(
    lineas: { obraId: string; base: number }[],
    dias: number,
    contactId = proveedorId,
  ) {
    const numero = `FP-${u()}`;
    const f = (
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId,
          invoiceNumber: numero,
          issueDate: addDays(hoy, -20),
          dueDate: addDays(hoy, dias),
          lines: lineas.map((l) => ({
            description: 'Suministro',
            baseAmount: l.base,
            vatPct: 21,
            projectId: l.obraId,
          })),
        })
        .expect(201)
    ).body as { id: string };
    await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId,
        projectId: lineas[0].obraId,
        noteNumber: `ALB-${u()}`,
        noteDate: addDays(hoy, -21),
        amount: (
          lineas.reduce((s, l) => s + Math.round(l.base * 100), 0) / 100
        ).toFixed(2),
        status: 'validado',
        invoiceId: f.id,
      });
    await api().post(`/invoices/${f.id}/aprobar`).expect(201);
    const [m] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, f.id));
    return { id: f.id, numero, vencimiento: m.id };
  }

  function generar(
    body: Record<string, unknown>,
    token = admin,
    clave?: string,
  ) {
    const r = api(token).post('/propuestas-pago');
    if (clave) r.set('Idempotency-Key', clave);
    return r.send({
      bankAccountId: cuentaId,
      fechaCorte: addDays(hoy, 10),
      fechaEjecucion: addDays(hoy, 1),
      ...body,
    });
  }
  async function propuesta(body: Record<string, unknown>) {
    const r = await generar(body);
    expect(r.status).toBe(201);
    return propuestaPagoDtoSchema.parse(r.body);
  }
  const accion = (
    p: { id: string; version: number },
    nombre: 'revisar' | 'aprobar' | 'remesar' | 'anular',
    body: object = {},
    token = admin,
  ) =>
    api(token)
      .post(`/propuestas-pago/${p.id}/${nombre}`)
      .set('If-Match', `"${p.version}"`)
      .send(body);
  async function ok(r: Promise<Response> | Response) {
    const res = await r;
    expect(res.status).toBe(200);
    return propuestaPagoDtoSchema.parse(res.body);
  }
  const motivos = (p: PropuestaPagoDto) =>
    Object.fromEntries(
      p.lineas.map((l) => [l.vencimientoId, l.motivoExclusion ?? 'incluido']),
    );

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    cuentaId = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: `Banco ${u()}`, iban: IBAN_EMPRESA, bic: 'CAIXESBBXXX' })
        .expect(201)
    ).body.id;
    proveedorId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Estructuras Pagos SL',
        iban: IBAN_PROVEEDOR,
      })
    ).id;
    sinIbanId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Ferralla sin IBAN SL',
      })
    ).id;
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, proveedorId));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) genera en BigInt con exclusiones, límite de tesorería y revisión manual', async () => {
    const obra = (await createProject(app, admin)).id;
    const otra = (await createProject(app, admin)).id;
    obraToken = (await createObraUser(app, admin, [obra])).tokens.accessToken;
    const f1 = await compra([{ obraId: obra, base: 100 }], -5); // 12100
    const f2 = await compra([{ obraId: obra, base: 250 }], 3); // 30250
    const tarde = await compra([{ obraId: obra, base: 500 }], 40);
    const compartida = await compra(
      [
        { obraId: obra, base: 100 },
        { obraId: otra, base: 100 },
      ],
      1,
    );
    const sinIban = await compra([{ obraId: obra, base: 10 }], 1, sinIbanId);
    const bloqueada = await compra([{ obraId: obra, base: 20 }], 1);
    const remesada = await compra([{ obraId: obra, base: 30 }], 1);
    const bloqueo = bloqueoPagoDtoSchema.parse(
      (
        await api()
          .post('/propuestas-pago/bloqueos')
          .send({
            contactId: proveedorId,
            invoiceId: bloqueada.id,
            tipo: 'discrepancia',
            motivo: 'Cantidad facturada en revisión',
          })
          .expect(201)
      ).body,
    );
    await api()
      .post(`/tesoreria/obras/${obra}/remesas`)
      .send({
        bankAccountId: cuentaId,
        fechaEjecucion: addDays(hoy, 1),
        vencimientoIds: [remesada.vencimiento],
      })
      .expect(201);

    const p1 = await propuesta({ obraId: obra, limiteCentimos: '20000' });
    expect(motivos(p1)).toEqual({
      [f1.vencimiento]: 'incluido',
      [f2.vencimiento]: 'sin_saldo',
      [compartida.vencimiento]: 'obra_compartida',
      [sinIban.vencimiento]: 'sin_iban',
      [bloqueada.vencimiento]: 'bloqueado',
      [remesada.vencimiento]: 'remesado',
    });
    expect(p1.lineas.map((l) => l.vencimientoId)).not.toContain(
      tarde.vencimiento,
    );
    expect(
      p1.lineas.find((l) => l.vencimientoId === bloqueada.vencimiento)
        ?.bloqueoId,
    ).toBe(bloqueo.id);
    expect(p1).toMatchObject({
      numero: expect.stringMatching(/^PP-\d{4}-\d{4}$/),
      estado: 'borrador',
      seleccionadoCentimos: '12100',
      seleccionados: 1,
      limiteCentimos: '20000',
      version: 1,
    });

    // Revisión: nunca supera el límite ni incluye causas estructurales.
    problema(
      await accion(p1, 'revisar', {
        cambios: [{ vencimientoId: f2.vencimiento, incluir: true }],
      }),
      'PAY_PROP_EXCEEDS_LIMIT',
      422,
    );
    problema(
      await accion(p1, 'revisar', {
        cambios: [{ vencimientoId: bloqueada.vencimiento, incluir: true }],
      }),
      'PAY_PROP_LINE_LOCKED',
      409,
    );
    const r1 = await ok(
      accion(p1, 'revisar', {
        cambios: [{ vencimientoId: f1.vencimiento, incluir: false }],
      }),
    );
    expect(r1).toMatchObject({ seleccionadoCentimos: '0', version: 2 });
    expect(motivos(r1)[f1.vencimiento]).toBe('manual');

    // Sin límite y con criterio por importe; f1 sigue libre (excluida a mano).
    const p2 = await propuesta({ obraId: obra, criterio: 'mayor_importe' });
    expect(
      p2.lineas.filter((l) => l.incluido).map((l) => l.vencimientoId),
    ).toEqual([f2.vencimiento, f1.vencimiento]);
    expect(p2.seleccionadoCentimos).toBe('42350');
    // Volver a incluirla en p1 choca con la propuesta viva p2.
    problema(
      await accion(r1, 'revisar', {
        cambios: [{ vencimientoId: f1.vencimiento, incluir: true }],
      }),
      'PAY_PROP_LINE_LOCKED',
      409,
    );
    // Una tercera ve ambas ocupadas.
    const p3 = await propuesta({ obraId: obra });
    expect(motivos(p3)[f1.vencimiento]).toBe('en_propuesta');
    expect(p3.seleccionados).toBe(0);
    problema(await accion(p3, 'aprobar', {}, gerente), 'PAY_PROP_EMPTY', 409);
  });

  it('(b) aprueba con segregación, materializa en remesa y detecta propuestas obsoletas', async () => {
    const obra = (await createProject(app, admin)).id;
    const f1 = await compra([{ obraId: obra, base: 100 }], 2);
    const f2 = await compra([{ obraId: obra, base: 40 }], 4);
    const p = await propuesta({ obraId: obra, concepto: 'Pagos semana' });
    expect(p.seleccionadoCentimos).toBe('16940');

    problema(await accion(p, 'remesar'), 'PAY_PROP_NOT_APPROVED', 409);
    problema(await accion(p, 'aprobar'), 'SOD_CONFLICT', 403);
    const aprobada = await ok(accion(p, 'aprobar', {}, gerente));
    expect(aprobada).toMatchObject({ estado: 'aprobada', version: 2 });
    problema(
      await accion(aprobada, 'revisar', {
        cambios: [{ vencimientoId: f1.vencimiento, incluir: false }],
      }),
      'PAY_PROP_NOT_DRAFT',
      409,
    );

    // Un bloqueo posterior a la aprobación deja la propuesta obsoleta.
    const bloqueo = bloqueoPagoDtoSchema.parse(
      (
        await api()
          .post('/propuestas-pago/bloqueos')
          .send({
            contactId: proveedorId,
            projectId: obra,
            tipo: 'cumplimiento',
            motivo: 'TC2 de noviembre sin aportar',
          })
          .expect(201)
      ).body,
    );
    const obsoleta = await accion(aprobada, 'remesar');
    problema(obsoleta, 'PAY_PROP_STALE', 409);
    expect(obsoleta.body.obsoletos).toHaveLength(2);
    problema(
      await api()
        .post(`/propuestas-pago/bloqueos/${bloqueo.id}/levantar`)
        .send({ motivo: 'Documentación recibida' }),
      'PRECONDITION_REQUIRED',
      428,
    );
    const levantado = bloqueoPagoDtoSchema.parse(
      (
        await api()
          .post(`/propuestas-pago/bloqueos/${bloqueo.id}/levantar`)
          .set('If-Match', String(bloqueo.version))
          .send({ motivo: 'Documentación recibida' })
          .expect(200)
      ).body,
    );
    expect(levantado).toMatchObject({ estado: 'levantado', version: 2 });
    problema(
      await api()
        .post(`/propuestas-pago/bloqueos/${bloqueo.id}/levantar`)
        .set('If-Match', '2')
        .send({ motivo: 'Otra vez' }),
      'PAY_HOLD_NOT_ACTIVE',
      409,
    );

    // Materialización: remesa de la obra con el importe exacto.
    const remesada = await ok(accion(aprobada, 'remesar'));
    expect(remesada).toMatchObject({ estado: 'remesada', version: 3 });
    const [remesa] = await getDb()
      .select()
      .from(sepaRemittances)
      .where(eq(sepaRemittances.id, remesada.remesaId!));
    expect([remesa.totalAmount, remesa.itemCount, remesa.projectId]).toEqual([
      '169.40',
      2,
      obra,
    ]);
    const partidas = await getDb()
      .select({
        m: sepaRemittanceItems.milestoneId,
        a: sepaRemittanceItems.amount,
      })
      .from(sepaRemittanceItems)
      .where(eq(sepaRemittanceItems.remittanceId, remesa.id));
    expect(partidas.map((x) => [x.m, x.a]).sort()).toEqual(
      [
        [f1.vencimiento, '121.00'],
        [f2.vencimiento, '48.40'],
      ].sort(),
    );
    // La remesa sigue su propio circuito (Fase 36) y ya no entra en propuestas.
    const nueva = await propuesta({ obraId: obra });
    expect(motivos(nueva)[f1.vencimiento]).toBe('remesado');
    problema(
      await accion(remesada, 'anular', { motivo: 'Ya no procede' }),
      'PAY_PROP_NOT_DRAFT',
      409,
    );
    const auditoria = await getDb()
      .select({ meta: auditLog.meta })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'sepa_remittance'),
          eq(auditLog.entityId, remesa.id),
        ),
      );
    expect(auditoria[0]?.meta).toMatchObject({
      propuestaId: p.id,
      obraId: obra,
    });
  });

  it('a las 00:30 de Madrid ya no admite ejecutar el día anterior, aún hoy en UTC', async () => {
    const obra = (await createProject(app, admin)).id;
    await compra([{ obraId: obra, base: 75 }], 1);
    const g = await createUserWithRole(app, admin, 'gerente');
    const [ayer, mismoDia] = await enInstante(
      app,
      '2031-01-14T23:30:00Z',
      g.user.email,
      async (t) => [
        await generar({ obraId: obra, fechaEjecucion: '2031-01-14' }, t),
        await generar({ obraId: obra, fechaEjecucion: '2031-01-15' }, t),
      ],
    );
    problema(ayer, 'PAY_PROP_DATE_INVALID', 422);
    expect(mismoDia.status).toBe(201);
  });

  it('(c) exige If-Match, serializa la concurrencia y es idempotente', async () => {
    const obra = (await createProject(app, admin)).id;
    await compra([{ obraId: obra, base: 75 }], 1);
    const clave = `pp-${u()}`;
    const a = await generar({ obraId: obra }, admin, clave).expect(201);
    const b = await generar({ obraId: obra }, admin, clave).expect(201);
    expect(b.body.id).toBe(a.body.id);
    problema(
      await generar({ obraId: obra, criterio: 'menor_importe' }, admin, clave),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await generar({ obraId: obra, fechaEjecucion: addDays(hoy, -1) }),
      'PAY_PROP_DATE_INVALID',
      422,
    );
    problema(
      await generar({ obraId: obra, limiteCentimos: '10.50' }),
      'VALIDATION_ERROR',
      400,
    );
    const p = propuestaPagoDtoSchema.parse(a.body);
    const ruta = `/propuestas-pago/${p.id}/aprobar`;
    problema(await api(gerente).post(ruta), 'PRECONDITION_REQUIRED', 428);
    problema(
      await api(gerente).post(ruta).set('If-Match', '0'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api(gerente).post(ruta).set('If-Match', '9'),
      'VERSION_CONFLICT',
      412,
    );
    const [x, y] = await Promise.all([
      accion(p, 'aprobar', {}, gerente),
      accion(p, 'aprobar', {}, gerente),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 412]);
    const aprobada = propuestaPagoDtoSchema.parse(
      (x.status === 200 ? x : y).body,
    );
    // Remesar idempotente: misma clave → misma respuesta y una sola remesa.
    const k = `rem-${u()}`;
    const r1 = await accion(aprobada, 'remesar')
      .set('Idempotency-Key', k)
      .expect(200);
    const r2 = await accion(aprobada, 'remesar')
      .set('Idempotency-Key', k)
      .expect(200);
    expect(r2.body).toEqual(r1.body);
    const remesas = await getDb()
      .select({ id: sepaRemittances.id })
      .from(sepaRemittances)
      .where(eq(sepaRemittances.projectId, obra));
    expect(remesas).toHaveLength(1);
    // Anular una viva.
    const otra = await propuesta({ obraId: obra });
    const anulada = await ok(
      accion(otra, 'anular', { motivo: 'Cambio de prioridades' }),
    );
    expect(anulada).toMatchObject({
      estado: 'anulada',
      motivoAnulacion: 'Cambio de prioridades',
    });
  });

  it('(d) audita, respeta roles y aísla empresas y obras', async () => {
    const obra = (await createProject(app, admin)).id;
    await compra([{ obraId: obra, base: 15 }], 1);
    const p = await propuesta({ obraId: obra });
    const auditoria = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'payment_proposal'),
          eq(auditLog.entityId, p.id),
        ),
      );
    expect(
      auditoria.map((a) => (a.meta as { accion?: string })?.accion),
    ).toEqual(['generar']);
    await ok(accion(p, 'aprobar', {}, gerente));
    const aprob = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'payment_proposal'),
          eq(auditLog.entityId, p.id),
        ),
      );
    const a = aprob.find(
      (x) => (x.meta as { accion?: string })?.accion === 'aprobar',
    );
    expect(a?.oldData).toMatchObject({ estado: 'borrador', version: 1 });
    expect(a?.newData).toMatchObject({ estado: 'aprobada', version: 2 });
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);

    // Roles.
    await api(lector).get(`/propuestas-pago/${p.id}`).expect(200);
    problema(await generar({ obraId: obra }, lector), 'READ_ONLY_PROFILE', 403);
    expect((await api(obraToken).get('/propuestas-pago')).status).toBe(403);

    // Otra empresa: 404 sin filtrar recursos ajenos.
    const otraEmpresa = randomUUID();
    await getDb().insert(companies).values({
      id: otraEmpresa,
      name: 'Pagos · Otra',
      taxId: otraEmpresa,
      createdByCompanyId: otraEmpresa,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otraEmpresa,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Pagos',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    const intruso = signJwt(
      {
        sub: ajeno,
        companyId: otraEmpresa,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    problema(
      await api(intruso).get(`/propuestas-pago/${p.id}`),
      'PAY_PROP_NOT_FOUND',
      404,
    );
    problema(
      await accion(p, 'anular', { motivo: 'Intrusión externa' }, intruso),
      'PAY_PROP_NOT_FOUND',
      404,
    );
    expect(
      (await api(intruso).get('/propuestas-pago').expect(200)).body,
    ).toEqual([]);
    expect(
      (await api(intruso).get('/propuestas-pago/bloqueos').expect(200)).body,
    ).toEqual([]);
    problema(
      await generar({ obraId: obra }, intruso),
      'PROJECT_NOT_FOUND',
      404,
    );
  });
});
