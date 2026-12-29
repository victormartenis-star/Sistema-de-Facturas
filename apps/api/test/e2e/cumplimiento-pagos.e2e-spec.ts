import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  caeHabilitaciones,
  companies,
  complianceHoldRuns,
  contacts,
  deliveryNotes,
  getDb,
  paymentMilestones,
  proveedores,
  supplierPaymentHolds,
  users,
} from '@erp/db';
import {
  addDays,
  bloqueoCumplimientoDtoSchema,
  evaluacionCumplimientoPagoDtoSchema,
  propuestaPagoDtoSchema,
  sincronizacionCumplimientoDtoSchema,
  toCents,
  hoyMadrid,
  type BloqueoCumplimientoDto,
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

describe('Opción 1 · bloqueo automático de pagos por PRL/CAE caducada', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let lector: string;
  let empresaId: string;
  let cuentaId: string;
  const hoy = hoyMadrid();
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);

  async function proveedor(nombre: string) {
    return (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: `${nombre} ${u()}`,
        iban: IBAN_PROVEEDOR,
      })
    ).id as string;
  }

  /** Compra aprobada (antes de exigir homologación) y su vencimiento. */
  async function compra(contactId: string, obraId: string, base: number) {
    const f = (
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId,
          invoiceNumber: `FC-${u()}`,
          issueDate: addDays(hoy, -20),
          dueDate: addDays(hoy, 2),
          lines: [
            {
              description: 'Obra',
              baseAmount: base,
              vatPct: 21,
              projectId: obraId,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId,
        projectId: obraId,
        noteNumber: `ALB-${u()}`,
        noteDate: addDays(hoy, -21),
        amount: base.toFixed(2),
        status: 'validado',
        invoiceId: f.id,
      });
    await api().post(`/invoices/${f.id}/aprobar`).expect(201);
    const [m] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, f.id));
    return m.id;
  }

  const documento = (
    contactId: string,
    docType: string,
    expiresAt: string | null,
  ) =>
    api()
      .post(`/contacts/${contactId}/cumplimiento/documentos`)
      .send({ docType, issuedAt: addDays(hoy, -400), expiresAt })
      .expect(201);

  /** Homologación exigida con los cuatro bloqueantes; `caducado` vence ayer. */
  async function homologar(contactId: string, caducado?: string) {
    await api()
      .post(`/contacts/${contactId}/cumplimiento/exigir`)
      .send({ required: true })
      .expect(201);
    for (const t of ['plan_seguridad', 'seguro_rc', 'certificado_ss', 'rea'])
      await documento(
        contactId,
        t,
        t === caducado ? addDays(hoy, -1) : addDays(hoy, 200),
      );
  }

  const generar = (obraId: string, token = admin) =>
    api(token)
      .post('/propuestas-pago')
      .send({
        obraId,
        bankAccountId: cuentaId,
        fechaCorte: addDays(hoy, 30),
        fechaEjecucion: addDays(hoy, 1),
      });
  const bloqueos = async (q = '') =>
    bloqueoCumplimientoDtoSchema
      .array()
      .parse(
        (await api().get(`/cumplimiento-pagos/bloqueos${q}`).expect(200)).body,
      );
  const sincronizar = (body: object = {}, token = admin, clave?: string) => {
    const r = api(token).post('/cumplimiento-pagos/sincronizar');
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const revisar = (
    b: Pick<BloqueoCumplimientoDto, 'id' | 'version'>,
    token = admin,
  ) =>
    api(token)
      .post(`/cumplimiento-pagos/bloqueos/${b.id}/revisar`)
      .set('If-Match', `"${b.version}"`);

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
    const tmp = await proveedor('Tmp');
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, tmp));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) documentación caducada: bloquea al generar, excluye y libera al renovar', async () => {
    const obra = (await createProject(app, admin)).id;
    const p = await proveedor('Andamios');
    const v1 = await compra(p, obra, 1000); // 121000
    const v2 = await compra(p, obra, 250.5);
    await homologar(p, 'certificado_ss');

    const [ev] = evaluacionCumplimientoPagoDtoSchema
      .array()
      .parse(
        (
          await api()
            .get(`/cumplimiento-pagos/evaluacion?contactId=${p}`)
            .expect(200)
        ).body,
      );
    expect(ev).toMatchObject({
      requiere: true,
      exento: false,
      bloqueosActivos: 0,
      vencimientosAfectados: 2,
      ambitos: [
        {
          obraId: null,
          ambito: 'documentacion',
          motivos: [
            {
              codigo: 'doc_vencido',
              documento: 'certificado_ss',
              fecha: addDays(hoy, -1),
            },
          ],
        },
      ],
    });
    const pendientes = await getDb()
      .select()
      .from(paymentMilestones)
      .where(inArray(paymentMilestones.id, [v1, v2]));
    expect(BigInt(ev.retenidoCentimos)).toBe(
      pendientes.reduce(
        (s, m) => s + toCents(m.amount) - toCents(m.settledAmount),
        0n,
      ),
    );

    // Generar sincroniza primero: los dos vencimientos quedan bloqueados.
    const r = await generar(obra).expect(201);
    const prop = propuestaPagoDtoSchema.parse(r.body);
    expect(prop.seleccionados).toBe(0);
    expect(
      prop.lineas.map((l) => [l.vencimientoId, l.motivoExclusion]).sort(),
    ).toEqual(
      [
        [v1, 'bloqueado'],
        [v2, 'bloqueado'],
      ].sort(),
    );
    const [b] = await bloqueos(`?contactId=${p}&estado=activo`);
    expect(b).toMatchObject({
      ambito: 'documentacion',
      obraId: null,
      estado: 'activo',
      version: 1,
    });
    expect(b.texto).toContain('caducado');
    expect(prop.lineas[0].bloqueoId).toBe(b.bloqueoPagoId);
    const [hold] = await getDb()
      .select()
      .from(supplierPaymentHolds)
      .where(eq(supplierPaymentHolds.id, b.bloqueoPagoId));
    expect(hold).toMatchObject({
      reasonKind: 'cumplimiento',
      status: 'activo',
    });
    // El bloqueo automático no se levanta a mano.
    problema(
      await api()
        .post(`/propuestas-pago/bloqueos/${hold.id}/levantar`)
        .set('If-Match', '1')
        .send({ motivo: 'Quiero pagar ya' }),
      'PAY_HOLD_AUTOMATIC',
      409,
    );
    // Una segunda generación no duplica el bloqueo.
    await generar(obra).expect(201);
    expect(await bloqueos(`?contactId=${p}`)).toHaveLength(1);

    // Renovación: al generar de nuevo se resuelve y los vencimientos entran.
    await documento(p, 'certificado_ss', addDays(hoy, 180));
    const libre = propuestaPagoDtoSchema.parse(
      (await generar(obra).expect(201)).body,
    );
    // Siguen en las propuestas vivas anteriores (excluidos allí): `bloqueado`
    // no ocupa el vencimiento, así que entran aquí.
    expect(
      libre.lineas
        .filter((l) => l.incluido)
        .map((l) => l.vencimientoId)
        .sort(),
    ).toEqual([v1, v2].sort());
    const [resuelto] = await bloqueos(`?contactId=${p}`);
    expect(resuelto).toMatchObject({
      estado: 'resuelto',
      resolucion: 'regularizada',
      version: 2,
    });
    const [levantado] = await getDb()
      .select()
      .from(supplierPaymentHolds)
      .where(eq(supplierPaymentHolds.id, b.bloqueoPagoId));
    expect(levantado).toMatchObject({ status: 'levantado', version: 2 });
    expect(levantado.releaseReason).toMatch(/automático/);
  });

  it('(b) CAE de obra caducada y exención: ámbitos independientes y remesa obsoleta', async () => {
    const obra1 = (await createProject(app, admin)).id;
    const obra2 = (await createProject(app, admin)).id;
    const q = await proveedor('Encofrados');
    await compra(q, obra1, 400);
    const enObra2 = await compra(q, obra2, 300);
    const [prov] = await getDb()
      .insert(proveedores)
      .values({
        companyId: empresaId,
        contactId: q,
        razonSocial: 'Encofrados CAE',
        cifNif: `B${Date.now()}`.slice(0, 9),
      })
      .returning();
    const [cae] = await getDb()
      .insert(caeHabilitaciones)
      .values({
        companyId: empresaId,
        projectId: obra1,
        proveedorId: prov.id,
        fechaDesde: addDays(hoy, -100),
        fechaHasta: addDays(hoy, 100),
      })
      .returning();

    const prop = propuestaPagoDtoSchema.parse(
      (await generar(obra1).expect(201)).body,
    );
    expect(prop.seleccionados).toBe(1);
    const aprobada = propuestaPagoDtoSchema.parse(
      (
        await api(gerente)
          .post(`/propuestas-pago/${prop.id}/aprobar`)
          .set('If-Match', '1')
          .expect(200)
      ).body,
    );
    // La CAE de la obra 1 caduca: la sincronización la bloquea solo allí.
    await getDb()
      .update(caeHabilitaciones)
      .set({ fechaHasta: addDays(hoy, -2), fechaDesde: addDays(hoy, -100) })
      .where(eq(caeHabilitaciones.id, cae.id));
    const s = sincronizacionCumplimientoDtoSchema.parse(
      (await sincronizar({ contactId: q }).expect(201)).body,
    );
    expect(s).toMatchObject({
      origen: 'manual',
      contactId: q,
      activados: 1,
      resueltos: 0,
      retenidoCentimos: '48400',
      cambios: [{ contactId: q, obraId: obra1, accion: 'activado' }],
    });
    const stale = await api()
      .post(`/propuestas-pago/${aprobada.id}/remesar`)
      .set('If-Match', String(aprobada.version));
    problema(stale, 'PAY_PROP_STALE', 409);
    expect(stale.body.obsoletos).toEqual([
      expect.objectContaining({ motivo: 'bloqueado' }),
    ]);
    const p2 = propuestaPagoDtoSchema.parse(
      (await generar(obra2).expect(201)).body,
    );
    expect(p2.lineas.find((l) => l.vencimientoId === enObra2)?.incluido).toBe(
      true,
    );

    // Documentación exigida y ausente: bloqueo global; la exención lo resuelve,
    // pero la CAE de la obra 1 sigue bloqueando.
    await api()
      .post(`/contacts/${q}/cumplimiento/exigir`)
      .send({ required: true })
      .expect(201);
    await sincronizar({ contactId: q }).expect(201);
    const activos = await bloqueos(`?contactId=${q}&estado=activo`);
    expect(activos.map((b) => b.ambito).sort()).toEqual([
      'cae_obra',
      'documentacion',
    ]);
    const doc = activos.find((b) => b.ambito === 'documentacion')!;
    expect(doc.motivos.map((m) => m.codigo)).toEqual([
      'doc_falta',
      'doc_falta',
      'doc_falta',
      'doc_falta',
    ]);
    await api()
      .post(`/contacts/${q}/cumplimiento/exencion`)
      .send({ reason: 'Renovación en trámite', validUntil: addDays(hoy, 7) })
      .expect(201);
    const conExencion = sincronizacionCumplimientoDtoSchema.parse(
      (await sincronizar({ contactId: q }).expect(201)).body,
    );
    expect(conExencion.cambios).toEqual([
      { bloqueoId: doc.id, contactId: q, obraId: null, accion: 'resuelto' },
    ]);
    const tras = await bloqueos(`?contactId=${q}`);
    expect(tras.find((b) => b.id === doc.id)).toMatchObject({
      estado: 'resuelto',
      resolucion: 'exencion',
    });
    expect(tras.find((b) => b.ambito === 'cae_obra')?.estado).toBe('activo');
  });

  it('(c) revisión con If-Match, concurrencia e idempotencia', async () => {
    const obra = (await createProject(app, admin)).id;
    const p = await proveedor('Ferralla');
    await compra(p, obra, 80);
    await homologar(p, 'rea');
    const clave = `cp-${u()}`;
    const a = await sincronizar({ contactId: p }, admin, clave).expect(201);
    const b = await sincronizar({ contactId: p }, admin, clave).expect(201);
    expect(b.body).toEqual(a.body);
    problema(
      await sincronizar({}, admin, clave),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await sincronizar({ contactId: p, extra: 1 }),
      'VALIDATION_ERROR',
      400,
    );
    const [bl] = await bloqueos(`?contactId=${p}&estado=activo`);
    const ruta = `/cumplimiento-pagos/bloqueos/${bl.id}/revisar`;
    problema(await api().post(ruta), 'PRECONDITION_REQUIRED', 428);
    problema(
      await api().post(ruta).set('If-Match', '0'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api().post(ruta).set('If-Match', '7'),
      'VERSION_CONFLICT',
      412,
    );
    const [x, y] = await Promise.all([revisar(bl), revisar(bl)]);
    expect([x.status, y.status].sort()).toEqual([200, 412]);
    const revisado = bloqueoCumplimientoDtoSchema.parse(
      (x.status === 200 ? x : y).body,
    );
    expect(revisado).toMatchObject({ estado: 'activo', version: 2 });
    expect(revisado.revisadoEn).toBeTruthy();

    // Regularizada: la revisión la resuelve (idempotente con la misma clave).
    await documento(p, 'rea', addDays(hoy, 365));
    const k = `rv-${u()}`;
    const r1 = await revisar(revisado).set('Idempotency-Key', k).expect(200);
    const r2 = await revisar(revisado).set('Idempotency-Key', k).expect(200);
    expect(r2.body).toEqual(r1.body);
    expect(r1.body).toMatchObject({
      estado: 'resuelto',
      resolucion: 'regularizada',
      version: 3,
    });
    problema(
      await revisar(r1.body as BloqueoCumplimientoDto),
      'PAY_COMPLIANCE_HOLD_RESOLVED',
      409,
    );
    const runs = await getDb()
      .select()
      .from(complianceHoldRuns)
      .where(eq(complianceHoldRuns.contactId, p));
    expect(runs.map((r) => r.origin).sort()).toEqual([
      'manual',
      'revision',
      'revision',
    ]);
    expect(runs.find((r) => r.origin === 'manual')?.retainedCents).toBe(9680n);
  });

  it('(d) audita, respeta roles y aísla empresas', async () => {
    const obra = (await createProject(app, admin)).id;
    const p = await proveedor('Pintura');
    await compra(p, obra, 10);
    await homologar(p, 'seguro_rc');
    const s = sincronizacionCumplimientoDtoSchema.parse(
      (await sincronizar({ contactId: p }).expect(201)).body,
    );
    const [bl] = await bloqueos(`?contactId=${p}`);
    const auditoria = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'compliance_payment_hold'),
          eq(auditLog.entityId, bl.id),
        ),
      );
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].meta).toMatchObject({
      automatico: true,
      origen: 'manual',
      runId: s.id,
      accion: 'activar',
    });
    const [audHold] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'supplier_payment_hold'),
          eq(auditLog.entityId, bl.bloqueoPagoId),
        ),
      );
    expect(audHold.newData).toMatchObject({
      tipo: 'cumplimiento',
      contactId: p,
    });
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);

    // Roles.
    await api(lector).get('/cumplimiento-pagos/bloqueos').expect(200);
    problema(await sincronizar({}, lector), 'READ_ONLY_PROFILE', 403);
    problema(await revisar(bl, lector), 'READ_ONLY_PROFILE', 403);
    const obraToken = (await createObraUser(app, admin, [obra])).tokens
      .accessToken;
    expect(
      (await api(obraToken).get('/cumplimiento-pagos/bloqueos')).status,
    ).toBe(403);

    // Otra empresa: 404 sin filtrar recursos ajenos.
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Cumplimiento · Otra',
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
        fullName: 'Cumplimiento',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    const intruso = signJwt(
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
    problema(await revisar(bl, intruso), 'PAY_COMPLIANCE_HOLD_NOT_FOUND', 404);
    problema(
      await api(intruso).get(`/cumplimiento-pagos/evaluacion?contactId=${p}`),
      'CONTACT_NOT_FOUND',
      404,
    );
    problema(
      await sincronizar({ contactId: p }, intruso),
      'CONTACT_NOT_FOUND',
      404,
    );
    expect(
      (await api(intruso).get('/cumplimiento-pagos/bloqueos').expect(200)).body,
    ).toEqual([]);
    const vacia = sincronizacionCumplimientoDtoSchema.parse(
      (await sincronizar({}, intruso).expect(201)).body,
    );
    expect(vacia).toMatchObject({ activados: 0, resueltos: 0, cambios: [] });
    // El bloqueo de la empresa original sigue intacto.
    expect((await bloqueos(`?contactId=${p}`))[0]).toMatchObject({
      estado: 'activo',
      version: 1,
    });
  });
});
