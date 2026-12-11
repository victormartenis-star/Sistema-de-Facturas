import type { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  budgetItems,
  budgets,
  companies,
  contacts,
  deliveryNotes,
  fiscalPeriodReopenings,
  fiscalPeriods,
  getDb,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  users,
} from '@erp/db';
import {
  periodificacionDtoSchema,
  propuestaPeriodificacionDtoSchema,
  reaperturaPeriodoDtoSchema,
  toCents,
  type CockpitCierreDto,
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

const tarea = (c: CockpitCierreDto, codigo: string) =>
  c.tareas.find((t) => t.codigo === codigo)!;

describe('Opción 2 · cierre mensual asistido y periodificaciones', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let empresaId: string;
  let obraA: string;
  let obraB: string;
  let proveedor1: string;
  let proveedor2: string;
  let albaranes: string[] = [];
  let periodificacionId: string;
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);
  const cockpit = async () =>
    (await api().get('/cierre/2026/10').expect(200)).body as CockpitCierreDto;

  async function albaran(
    obraId: string,
    contactId: string,
    fecha: string,
    importe: string,
    invoiceId: string | null = null,
  ) {
    const [a] = await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId,
        projectId: obraId,
        noteNumber: `ALB-${u()}`,
        noteDate: fecha,
        amount: importe,
        status: 'validado',
        invoiceId,
      })
      .returning({ id: deliveryNotes.id });
    return a.id;
  }

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Cierre mensual · Otra',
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
        fullName: 'Cierre mensual',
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
    proveedor1 = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: `Áridos ${u()}`,
      })
    ).id;
    proveedor2 = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: `Ferralla ${u()}`,
      })
    ).id;
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, proveedor1));
    // Presupuesto de coste vigente de la obra A: 1.000,00 €.
    const [b] = await getDb()
      .insert(budgets)
      .values({
        companyId: empresaId,
        projectId: obraA,
        name: 'Vigente',
        status: 'activo',
      })
      .returning({ id: budgets.id });
    await getDb().insert(budgetItems).values({
      budgetId: b.id,
      code: '01',
      name: 'Estructura',
      unitPrice: '1000.00',
      quantity: '1',
      totalAmount: '1000.00',
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) checklist con bloqueos reales: albaranes sin facturar y factura en borrador', async () => {
    const borrador = (
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: proveedor2,
          invoiceNumber: `FC-${u()}`,
          issueDate: '2026-10-20',
          dueDate: '2026-11-20',
          lines: [
            {
              description: 'Ferralla',
              baseAmount: 0.03,
              vatPct: 21,
              projectId: obraB,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    albaranes = [
      await albaran(obraA, proveedor1, '2026-10-05', '700.10'),
      await albaran(obraA, proveedor1, '2026-10-30', '400.00'),
      // Facturado con una factura aún en borrador: sigue devengado.
      await albaran(obraB, proveedor2, '2026-10-31', '0.03', borrador.id),
    ];
    // Fuera del corte: no entra en octubre.
    await albaran(obraA, proveedor1, '2026-11-01', '999.00');

    const c = await cockpit();
    expect(c.tareas).toHaveLength(20);
    expect(tarea(c, 'periodificacion_costes')).toMatchObject({
      satisfecha: false,
      automatico: { estado: 'pendiente', incidencias: 3, importe: 1100.13 },
    });
    expect(tarea(c, 'facturas_borrador').automatico).toMatchObject({
      estado: 'aviso',
      incidencias: 1,
    });
    expect(c.bloqueos).toContain('periodificacion_costes');
    expect(c.bloqueos).not.toContain('facturas_borrador');
    expect(c.avisos).toEqual(expect.arrayContaining(['facturas_borrador']));
    expect(c.periodo).toMatchObject({ estado: 'abierto', version: 0 });
  });

  it('(b) propuesta BigInt: cuadre debe = haber y desviación frente al presupuesto', async () => {
    const p = propuestaPeriodificacionDtoSchema.parse(
      (
        await api(lector)
          .get('/cierre-mensual/2026/10/periodificacion/propuesta')
          .expect(200)
      ).body,
    );
    expect(p).toMatchObject({
      fechaCorte: '2026-10-31',
      fechaReversion: '2026-11-01',
      totalCentimos: '110013',
      cuadre: { debeCentimos: '110013', haberCentimos: '110013' },
    });
    expect(p.lineas.map((l) => l.albaranId).sort()).toEqual(
      [...albaranes].sort(),
    );
    expect(p.obras.find((o) => o.obraId === obraA)).toMatchObject({
      presupuestoCentimos: '100000',
      devengadoCentimos: '110010',
      desviacionCentimos: '10010',
      desviacionBp: '1001',
    });
    expect(p.obras.find((o) => o.obraId === obraB)).toMatchObject({
      presupuestoCentimos: null,
      desviacionCentimos: null,
    });
  });

  it('(c) preparar: roles, idempotencia por clave y una viva por mes', async () => {
    problema(
      await api(lector).post('/cierre-mensual/2026/10/periodificacion'),
      'READ_ONLY_PROFILE',
      403,
    );
    const obraUser = (await createObraUser(app, admin, [obraA])).tokens
      .accessToken;
    expect(
      (await api(obraUser).get('/cierre-mensual/2026/10/periodificaciones'))
        .status,
    ).toBe(403);

    const k = `prep-${u()}`;
    const r1 = await api(administracion)
      .post('/cierre-mensual/2026/10/periodificacion')
      .set('Idempotency-Key', k)
      .expect(201);
    const p1 = periodificacionDtoSchema.parse(r1.body);
    expect(p1).toMatchObject({ estado: 'borrador', version: 1 });
    expect(p1.lineas).toHaveLength(3);
    const r2 = await api(administracion)
      .post('/cierre-mensual/2026/10/periodificacion')
      .set('Idempotency-Key', k)
      .expect(201);
    expect(r2.body.id).toBe(p1.id);
    problema(
      await api(administracion)
        .post('/cierre-mensual/2026/9/periodificacion')
        .set('Idempotency-Key', k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await api(gerente).post('/cierre-mensual/2026/10/periodificacion'),
      'ACCRUAL_EXISTS',
      409,
    );
    periodificacionId = p1.id;
  });

  it('(d) aprobar: If-Match 428/400/412, SoD, asiento y reversión automática', async () => {
    const ruta = `/cierre-mensual/periodificaciones/${periodificacionId}`;
    problema(
      await api(gerente).post(`${ruta}/aprobar`),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api(gerente).post(`${ruta}/aprobar`).set('If-Match', '"0"'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api(gerente).post(`${ruta}/aprobar`).set('If-Match', '"7"'),
      'VERSION_CONFLICT',
      412,
    );
    problema(
      await api(administracion).post(`${ruta}/aprobar`).set('If-Match', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    // El gerente recalcula: pasa a ser quien prepara y no puede aprobar.
    const rec = periodificacionDtoSchema.parse(
      (
        await api(gerente)
          .post(`${ruta}/recalcular`)
          .set('If-Match', '"1"')
          .expect(200)
      ).body,
    );
    expect(rec.version).toBe(2);
    problema(
      await api(gerente).post(`${ruta}/aprobar`).set('If-Match', '"2"'),
      'SOD_CONFLICT',
      403,
    );

    const k = `apr-${u()}`;
    const ok = await api()
      .post(`${ruta}/aprobar`)
      .set('If-Match', '"2"')
      .set('Idempotency-Key', k)
      .expect(200);
    const a = periodificacionDtoSchema.parse(ok.body);
    expect(a).toMatchObject({ estado: 'aprobada', version: 3 });
    const repetida = await api()
      .post(`${ruta}/aprobar`)
      .set('If-Match', '"2"')
      .set('Idempotency-Key', k)
      .expect(200);
    expect(repetida.body).toEqual(ok.body);
    problema(
      await api()
        .post(`${ruta}/aprobar`)
        .set('If-Match', '"3"')
        .set('Idempotency-Key', k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await api().post(`${ruta}/aprobar`).set('If-Match', '"3"'),
      'ACCRUAL_NOT_DRAFT',
      409,
    );

    const db = getDb();
    const [orig] = await db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, a.asientoId!));
    const [rev] = await db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, a.asientoReversionId!));
    expect(orig).toMatchObject({
      entryDate: '2026-10-31',
      source: 'periodificacion',
      sourceId: periodificacionId,
    });
    expect(rev).toMatchObject({ entryDate: '2026-11-01', reversesId: orig.id });
    for (const id of [orig.id, rev.id]) {
      const lineas = await db
        .select({
          debit: journalEntryLines.debit,
          credit: journalEntryLines.credit,
          contactId: journalEntryLines.contactId,
          accountCode: ledgerAccounts.code,
        })
        .from(journalEntryLines)
        .innerJoin(
          ledgerAccounts,
          eq(ledgerAccounts.id, journalEntryLines.accountId),
        )
        .where(eq(journalEntryLines.entryId, id));
      const debe = lineas.reduce((s, l) => s + toCents(l.debit), 0n);
      const haber = lineas.reduce((s, l) => s + toCents(l.credit), 0n);
      expect(debe).toBe(110_013n);
      expect(haber).toBe(debe);
      expect(
        lineas
          .filter((l) => l.accountCode === '4009')
          .every((l) => l.contactId !== null),
      ).toBe(true);
    }

    const audit = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'cost_accrual'),
          eq(auditLog.entityId, periodificacionId),
        ),
      );
    expect(audit.map((x) => x.action).sort()).toEqual([
      'create',
      'update',
      'update',
    ]);
    const aprobacion = audit.find(
      (x) => (x.newData as { estado?: string } | null)?.estado === 'aprobada',
    )!;
    expect(aprobacion.oldData).toMatchObject({
      estado: 'borrador',
      version: 2,
    });

    const c = await cockpit();
    expect(tarea(c, 'periodificacion_costes').automatico!.estado).toBe('ok');
    expect(c.bloqueos).not.toContain('periodificacion_costes');
  });

  it('(e) aislamiento multiempresa: 404 sin filtrar datos ajenos', async () => {
    const otro = await intruso();
    const ruta = `/cierre-mensual/periodificaciones/${periodificacionId}`;
    problema(await api(otro).get(ruta), 'ACCRUAL_NOT_FOUND', 404);
    problema(
      await api(otro).post(`${ruta}/anular`).set('If-Match', '"3"').send({
        motivo: 'Intento ajeno',
      }),
      'ACCRUAL_NOT_FOUND',
      404,
    );
    const lista = await api(otro)
      .get('/cierre-mensual/2026/10/periodificaciones')
      .expect(200);
    expect(lista.body).toEqual([]);
    const prop = await api(otro)
      .get('/cierre-mensual/2026/10/periodificacion/propuesta')
      .expect(200);
    expect(prop.body.lineas).toEqual([]);
  });

  it('(f) cierre efectivo, asientos rechazados y reapertura auditada', async () => {
    // Fase 39: con presupuesto activo, el CO-PA del mes es obligatorio.
    await api()
      .post('/control-presupuestario/copa/cierres')
      .send({ ejercicio: 2026, mes: 10 })
      .expect(201);
    await api().post('/cierre/2026/10/verificar').send({}).expect(200);
    await api(gerente)
      .put('/cierre/2026/10/tareas/revision_gerencia')
      .send({ estado: 'completada', evidencia: 'Revisado con periodificación' })
      .expect(200);
    const cerrado = await api(gerente)
      .post('/cierre/2026/10/cerrar')
      .send({})
      .expect(200);
    expect(cerrado.body).toMatchObject({
      periodo: { estado: 'cerrado' },
      bloqueos: [],
    });
    const c = await cockpit();
    expect(c.periodo.version).toBeGreaterThan(0);
    const version = c.periodo.version;

    const asiento = {
      fecha: '2026-10-15',
      concepto: 'Ajuste tardío',
      lineas: [
        { cuenta: '6000', debe: 10, projectId: obraA },
        { cuenta: '5720', haber: 10 },
      ],
    };
    problema(
      await api().post('/contabilidad/asientos').send(asiento),
      'FISCAL_PERIOD_CLOSED',
      409,
    );

    const ruta = '/cierre-mensual/2026/10/reabrir';
    const motivo = { motivo: 'Factura de octubre recibida tras el cierre' };
    problema(await api().post(ruta).send(motivo), 'PRECONDITION_REQUIRED', 428);
    problema(
      await api().post(ruta).set('If-Match', '"x"').send(motivo),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api()
        .post(ruta)
        .set('If-Match', `"${version + 5}"`)
        .send(motivo),
      'VERSION_CONFLICT',
      412,
    );
    expect(
      (
        await api()
          .post(ruta)
          .set('If-Match', `"${version}"`)
          .send({ motivo: 'corto' })
      ).status,
    ).toBe(400);
    problema(
      await api(administracion)
        .post(ruta)
        .set('If-Match', `"${version}"`)
        .send(motivo),
      'PERMISSION_DENIED',
      403,
    );
    // Quien cerró (gerente) no reabre.
    problema(
      await api(gerente)
        .post(ruta)
        .set('If-Match', `"${version}"`)
        .send(motivo),
      'SOD_CONFLICT',
      403,
    );

    const k = `reab-${u()}`;
    const r = await api()
      .post(ruta)
      .set('If-Match', `"${version}"`)
      .set('Idempotency-Key', k)
      .send(motivo)
      .expect(200);
    const reap = reaperturaPeriodoDtoSchema.parse(r.body);
    expect(reap.versionPeriodo).toBe(version + 1);
    const otra = await api()
      .post(ruta)
      .set('If-Match', `"${version}"`)
      .set('Idempotency-Key', k)
      .send(motivo)
      .expect(200);
    expect(otra.body).toEqual(r.body);
    problema(
      await api()
        .post(ruta)
        .set('If-Match', `"${version + 1}"`)
        .send(motivo),
      'CLOSE_PERIOD_NOT_CLOSED',
      409,
    );

    const db = getDb();
    const filas = await db
      .select()
      .from(fiscalPeriodReopenings)
      .where(eq(fiscalPeriodReopenings.companyId, empresaId));
    expect(filas).toHaveLength(1);
    expect(filas[0].previouslyClosedBy).toBe(cerrado.body.periodo.cerradoPor);
    const [p] = await db
      .select()
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, empresaId),
          eq(fiscalPeriods.year, 2026),
          eq(fiscalPeriods.month, 10),
        ),
      );
    expect(p).toMatchObject({ status: 'abierto', version: version + 1 });
    const [aud] = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'fiscal_period_reopening'),
          eq(auditLog.entityId, reap.id),
        ),
      );
    expect(aud).toMatchObject({
      oldData: { estado: 'cerrado', version },
      newData: { estado: 'abierto', version: version + 1 },
    });
    const lista = await api(lector)
      .get('/cierre-mensual/2026/10/reaperturas')
      .expect(200);
    expect(lista.body).toHaveLength(1);

    // Reabierto, el asiento ya entra en octubre.
    await api().post('/contabilidad/asientos').send(asiento).expect(201);
  });
});
