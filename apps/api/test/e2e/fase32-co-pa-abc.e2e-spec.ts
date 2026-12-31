import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  abcRuns,
  auditLog,
  budgetItems,
  budgets,
  getDb,
  journalEntryLines,
  paymentMilestones,
  paymentSettlements,
  projects,
} from '@erp/db';
import {
  ABC_DRIVERS,
  abcSimularSchema,
  basesCobradas,
  repartirAbc,
  sumCents,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import { crearEmpresa } from './audit-test-utils';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  ifMatch,
  registerUser,
  reabrirPeriodo,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const periodo = '2026-10';
const fecha = '2026-10-10';

function problema(r: Response, status: number, errorCode: string) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({
    status,
    errorCode,
    correlationId: r.headers['x-request-id'],
  });
}

describe('Fase 32 — CO-PA, ABC y conciliación WIP–PyG', () => {
  let app: INestApplication;
  let companyId: string;
  let token: string;
  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetTestDb();
    token = (await registerUser(app)).accessToken;
  });

  const api = () => authed(app, token);
  const post = (ruta: string, clave = randomUUID() as string) =>
    api().post(ruta).set('Idempotency-Key', clave);
  const obra = () => createProject(app, token, { contractAmount: 1000 });

  async function gasto(debe: number, projectId?: string) {
    const r = await api()
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Gasto indirecto ABC',
        lineas: [
          { cuenta: '6210', debe, projectId },
          { cuenta: '5720', haber: debe },
        ],
      })
      .expect(201);
    const [linea] = await getDb()
      .select({ id: journalEntryLines.id })
      .from(journalEntryLines)
      .where(eq(journalEntryLines.entryId, r.body.id))
      .orderBy(journalEntryLines.lineNo);
    return { asientoId: r.body.id as string, sourceLineId: linea.id };
  }

  async function escenarioAbc() {
    const a = await obra();
    const b = await obra();
    const fuente = await gasto(1.01, a.id);
    const datos = {
      periodo,
      sourceLineId: fuente.sourceLineId,
      drivers: [
        {
          driver: 'HORAS_MAQUINA',
          puntosBase: 5000,
          bases: [{ tipo: 'obra', id: b.id, base: '2' }],
        },
        {
          driver: 'COSTE_DIRECTO',
          puntosBase: 5000,
          bases: [{ tipo: 'obra', id: b.id, base: '3' }],
        },
      ],
    };
    return { a, b, fuente, datos };
  }

  it('distribuye céntimos grandes entre los cinco drivers con restos deterministas', () => {
    const a = '10000000-0000-4000-8000-000000000001';
    const b = '10000000-0000-4000-8000-000000000002';
    const drivers = ABC_DRIVERS.map((driver) => ({
      driver,
      puntosBase: 2000,
      bases: [
        { tipo: 'obra' as const, id: b, base: '0.1250' },
        { tipo: 'obra' as const, id: a, base: '0.1250' },
      ],
    }));
    const total = 90_071_992_547_409_933n;
    const reparto = repartirAbc(total, drivers);
    expect(sumCents(reparto.map((l) => l.importeCentimos))).toBe(total);
    expect(reparto).toEqual(
      repartirAbc(
        total,
        [...drivers]
          .reverse()
          .map((d) => ({ ...d, bases: [...d.bases].reverse() })),
      ),
    );
    expect(
      abcSimularSchema.safeParse({
        periodo,
        sourceLineId: a,
        drivers: [
          {
            ...drivers[0],
            puntosBase: 10000,
            bases: [{ tipo: 'obra', id: a, base: '0.0000' }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(basesCobradas(-121n, -61n, [-41n, -59n])).toEqual([-21n, -29n]);
  });

  it('simula sin asiento, postea una vez, protege el origen y revierte con contraasiento', async () => {
    const { a, b, fuente, datos } = await escenarioAbc();
    const clave = randomUUID();
    const simular = () => post('/co-pa/abc/simular', clave).send(datos);
    const { body: simulada } = await simular().expect(201);
    expect(simulada).toMatchObject({
      status: 'simulado',
      version: 1,
      journalEntryId: null,
      sourceCents: '101',
    });
    expect(
      simulada.result.map(
        (r: { importeCentimos: string }) => r.importeCentimos,
      ),
    ).toEqual(['51', '50']);
    const replay = await simular().expect(201);
    expect(replay.body).toEqual(simulada);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    const otroActor = await createUserWithRole(app, token, 'administracion');
    problema(
      await authed(app, otroActor.accessToken)
        .post('/co-pa/abc/simular')
        .set('Idempotency-Key', clave)
        .send(datos),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    const contabilizar = `/co-pa/abc/${simulada.id}/contabilizar`;
    problema(await post(contabilizar), 428, 'PRECONDITION_REQUIRED');
    problema(
      await post(contabilizar).set('If-Match', '0'),
      400,
      'IF_MATCH_INVALID',
    );
    const respuestas = await Promise.all([
      post(contabilizar).set('If-Match', ifMatch(1)),
      post(contabilizar).set('If-Match', ifMatch(1)),
    ]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    problema(
      respuestas.find((r) => r.status === 409)!,
      409,
      'VERSION_CONFLICT',
    );
    const { body: contabilizada } = respuestas.find((r) => r.status === 201)!;
    expect(contabilizada).toMatchObject({
      status: 'contabilizado',
      version: 2,
    });
    const asiento = await api()
      .get(`/contabilidad/asientos/${contabilizada.journalEntryId}`)
      .expect(200);
    expect(asiento.body.lineas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuenta: '6210',
          debe: 1.01,
          projectId: b.id,
        }),
        expect.objectContaining({
          cuenta: '6210',
          haber: 1.01,
          projectId: a.id,
        }),
      ]),
    );
    problema(
      await api()
        .post(`/contabilidad/asientos/${fuente.asientoId}/anular`)
        .send({ motivo: 'Reversión por otra ruta' }),
      409,
      'ABC_REVERSE_FROM_RUN',
    );

    const otraSim = await post('/co-pa/abc/simular').send(datos).expect(201);
    problema(
      await post(`/co-pa/abc/${otraSim.body.id}/contabilizar`).set(
        'If-Match',
        ifMatch(1),
      ),
      409,
      'ABC_SOURCE_ALREADY_ALLOCATED',
    );
    const revertir = `/co-pa/abc/${simulada.id}/revertir`;
    await api().post('/contabilidad/periodos/2026/10/cerrar').expect(200);
    await post(revertir)
      .set('If-Match', ifMatch(2))
      .send({ motivo: 'Reversión del reparto' })
      .expect(409);
    expect(
      (await api().get(`/co-pa/abc/${simulada.id}`).expect(200)).body.version,
    ).toBe(2);
    expect((await reabrirPeriodo(app, token, 2026, 10)).status).toBe(200);
    await getDb()
      .update(projects)
      .set({ deletedAt: new Date() })
      .where(and(eq(projects.companyId, companyId), eq(projects.id, b.id)));
    const rev = await post(revertir)
      .set('If-Match', ifMatch(2))
      .send({ motivo: 'Reversión del reparto' })
      .expect(201);
    expect(rev.body).toMatchObject({ status: 'revertido', version: 3 });
    const contra = await api()
      .get(`/contabilidad/asientos/${rev.body.reversalEntryId}`)
      .expect(200);
    expect(contra.body).toMatchObject({
      anulaAId: contabilizada.journalEntryId,
    });
    expect(contra.body.lineas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuenta: '6210',
          debe: 1.01,
          projectId: a.id,
        }),
        expect.objectContaining({
          cuenta: '6210',
          haber: 1.01,
          projectId: b.id,
        }),
      ]),
    );
    const auditoria = await getDb()
      .select({ oldData: auditLog.oldData, newData: auditLog.newData })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityId, simulada.id),
          eq(auditLog.entityType, 'abc_run'),
        ),
      );
    expect(auditoria).toEqual(
      expect.arrayContaining([
        {
          oldData: expect.objectContaining({ status: 'simulado', version: 1 }),
          newData: expect.objectContaining({
            status: 'contabilizado',
            version: 2,
          }),
        },
        {
          oldData: expect.objectContaining({
            status: 'contabilizado',
            version: 2,
          }),
          newData: expect.objectContaining({ status: 'revertido', version: 3 }),
        },
      ]),
    );
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('mantiene la simulación si el período está cerrado y oculta obras y orígenes ajenos', async () => {
    const { a, b, fuente, datos } = await escenarioAbc();
    const { body: simulada } = await post('/co-pa/abc/simular')
      .send(datos)
      .expect(201);
    await api().post('/contabilidad/periodos/2026/10/cerrar').expect(200);
    await post(`/co-pa/abc/${simulada.id}/contabilizar`)
      .set('If-Match', ifMatch(1))
      .expect(409);
    const [sinAsiento] = await getDb()
      .select()
      .from(abcRuns)
      .where(eq(abcRuns.id, simulada.id));
    expect(sinAsiento).toMatchObject({
      status: 'simulado',
      journalEntryId: null,
      version: 1,
    });

    const jefe = await createObraUser(app, token, [a.id]);
    const acotada = authed(app, jefe.tokens.accessToken);
    await acotada.get(`/co-pa/abc/${simulada.id}`).expect(404);
    await acotada
      .get(`/co-pa/cubo?periodo=${periodo}&obraId=${b.id}`)
      .expect(404);
    const cubo = await acotada
      .get(`/co-pa/cubo?periodo=${periodo}`)
      .expect(200);
    expect(
      cubo.body.filas.map(
        (f: { dimensiones: { obra: string } }) => f.dimensiones.obra,
      ),
    ).toEqual([a.id]);
    const otraEmpresa = await crearEmpresa('Sociedad de contraste CO-PA');
    const [ajena] = await getDb()
      .insert(projects)
      .values({ companyId: otraEmpresa, name: 'Ajena', code: 'AJ-F32' })
      .returning();
    problema(
      await post('/co-pa/abc/simular').send({
        periodo,
        sourceLineId: fuente.sourceLineId,
        drivers: [
          {
            driver: 'COSTE_DIRECTO',
            puntosBase: 10000,
            bases: [{ tipo: 'obra', id: ajena.id, base: '1' }],
          },
        ],
      }),
      404,
      'ABC_NOT_FOUND',
    );
  });

  it('separa previsto, certificado, realizado y caja y concilia el WIP con los grupos 6 y 7', async () => {
    const proyecto = await obra();
    const [budget] = await getDb()
      .insert(budgets)
      .values({
        companyId,
        projectId: proyecto.id,
        name: 'Coste previsto',
        status: 'activo',
      })
      .returning();
    await getDb().insert(budgetItems).values({
      budgetId: budget.id,
      code: '01.01',
      name: 'Partida',
      parentCode: '01',
      totalAmount: '800.00',
    });
    await api()
      .post('/certifications')
      .send({ projectId: proyecto.id, certDate: fecha, cumulativePct: 30 })
      .expect(201);
    const cliente = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Cliente CO-PA',
    });
    const factura = await api()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: 'CO-PA-1',
        issueDate: fecha,
        dueDate: fecha,
        lines: [
          {
            description: 'Ventas',
            baseAmount: 200,
            vatPct: 21,
            projectId: proyecto.id,
          },
        ],
      })
      .expect(201);
    await api().post(`/invoices/${factura.body.id}/aprobar`).expect(201);
    const [vencimiento] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, factura.body.id));
    await getDb().insert(paymentSettlements).values({
      companyId,
      milestoneId: vencimiento.id,
      amount: '60.50',
      settledOn: fecha,
    });
    await api().post('/contabilidad/interfaz/contabilizar').expect(200);
    await gasto(80, proyecto.id);
    await api()
      .post('/wip')
      .send({ periodo, projectId: proyecto.id })
      .expect(201);

    const cubo = await api()
      .get(
        `/co-pa/cubo?periodo=${periodo}&obraId=${proyecto.id}&por=sociedad,obra`,
      )
      .expect(200);
    expect(cubo.body.filas).toEqual([
      expect.objectContaining({
        dimensiones: { sociedad: companyId, obra: proyecto.id },
        previsto: { ingresos: '100000', costes: '80000', margen: '20000' },
        curso: {
          ingresos: '30000',
          costes: '8000',
          margen: '22000',
          wip: '10000',
        },
        realizado: { ingresos: '20000', costes: '8000', margen: '12000' },
        caja: { ingresos: '5000', costes: '0', margen: '5000' },
      }),
    ]);
    const concilia = await post('/co-pa/conciliaciones')
      .send({ periodo })
      .expect(201);
    expect(concilia.body).toMatchObject({
      companyId,
      period: periodo,
      result: {
        wipInicial: '0',
        wipFinal: '10000',
        wipMayor: '10000',
        wipEnPyg: '10000',
        grupo6: '8000',
        grupo7: '30000',
        resultadoPyg: '22000',
        esperado: '22000',
        cuadra: true,
        diferencias: {
          ingresos: '0',
          costes: '0',
          variacionWip: '0',
          saldoWip: '0',
          margen: '0',
        },
      },
    });
  });
});
