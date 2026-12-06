import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { and, asc, eq } from 'drizzle-orm';
import {
  auditLog,
  budgetItems,
  budgets,
  certifications,
  companies,
  getDb,
  idempotencyKeys,
  mesesLineaBasePlanificacion,
  projectPhases,
  projects,
  userProjectAccess,
  users,
} from '@erp/db';
import { curvaSSchema, lineaBaseSchema, type UserRole } from '@erp/shared';
import { AuditModule } from '../../src/audit/audit.module';
import { AuditIntegrityService } from '../../src/audit/audit-integrity.service';
import { AuthModule } from '../../src/auth/auth.module';
import { signJwt } from '../../src/auth/jwt';
import { CommonModule } from '../../src/common/common.module';
import { DbModule } from '../../src/db/db.module';
import { PhasesModule } from '../../src/phases/phases.module';
import { ProjectsModule } from '../../src/projects/projects.module';
import { TEST_JWT_SECRET } from './test-db';

async function empresa() {
  const id = randomUUID();
  // Sociedad aislada de fixtures y del alta pública, sin limpieza global.
  await getDb().insert(companies).values({
    id,
    name: 'Fase 33 · integración',
    taxId: id,
    createdByCompanyId: id,
  });
  return id;
}

async function actor(companyId: string, role: UserRole) {
  const id = randomUUID();
  const email = `${id}@prueba.invalid`;
  await getDb().insert(users).values({
    id,
    companyId,
    email,
    fullName: 'Fase 33',
    passwordHash: 'fixture',
    role,
  });
  const iat = Math.floor(Date.now() / 1000);
  return {
    id,
    token: signJwt(
      { sub: id, companyId, role, email, iat, exp: iat + 3600 },
      TEST_JWT_SECRET,
    ),
  };
}

async function obraPlanificada(companyId: string) {
  const db = getDb();
  const [obra] = await db
    .insert(projects)
    .values({ companyId, name: 'Obra Fase 33', code: randomUUID() })
    .returning();
  const [presupuesto] = await db
    .insert(budgets)
    .values({
      companyId,
      projectId: obra.id,
      name: 'Ejecución',
      status: 'activo',
    })
    .returning();
  const [fase, invertida] = await db
    .insert(projectPhases)
    .values([
      {
        companyId,
        projectId: obra.id,
        code: 'P1',
        name: 'Partida 1',
        plannedStartDate: '2026-01-31',
        plannedEndDate: '2026-03-01',
      },
      {
        companyId,
        projectId: obra.id,
        code: 'P2',
        name: 'Rango inválido',
        plannedStartDate: '2026-05-01',
        plannedEndDate: '2026-04-01',
      },
    ])
    .returning();
  await db.insert(budgetItems).values([
    {
      budgetId: presupuesto.id,
      code: 'CAP',
      name: 'Capítulo agregado',
      level: 1,
      totalAmount: '118.03',
    },
    {
      budgetId: presupuesto.id,
      code: '1',
      parentCode: 'CAP',
      name: 'Programada',
      phaseId: fase.id,
      totalAmount: '100.00',
    },
    {
      budgetId: presupuesto.id,
      code: '2',
      parentCode: 'CAP',
      name: 'Sin fase',
      totalAmount: '13.01',
    },
    {
      budgetId: presupuesto.id,
      code: '3',
      parentCode: 'CAP',
      name: 'Rango invertido',
      phaseId: invertida.id,
      totalAmount: '5.02',
    },
  ]);
  return { obraId: obra.id, faseId: fase.id, presupuestoId: presupuesto.id };
}

describe('Fase 33 · Línea base versionada y Curva S', () => {
  let app: INestApplication;
  let companyId: string;
  let admin: Awaited<ReturnType<typeof actor>>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        DbModule,
        CommonModule,
        AuthModule,
        AuditModule,
        ProjectsModule,
        PhasesModule,
      ],
    }).compile();
    app = modulo.createNestApplication({ logger: false });
    await app.init();
    companyId = await empresa();
    admin = await actor(companyId, 'admin');
  });

  afterAll(async () => {
    await app?.close();
  });

  function api(obraId: string, token = admin.token) {
    const ruta = `/projects/${obraId}/lineas-base`;
    const http = request(app.getHttpServer());
    return {
      generar: () => http.post(ruta).auth(token, { type: 'bearer' }),
      aprobar: (id: string) =>
        http.post(`${ruta}/${id}/aprobar`).auth(token, { type: 'bearer' }),
      lista: () => http.get(ruta).auth(token, { type: 'bearer' }),
      detalle: (id: string) =>
        http.get(`${ruta}/${id}`).auth(token, { type: 'bearer' }),
      curva: (id: string) =>
        http.get(`${ruta}/${id}/curva-s`).auth(token, { type: 'bearer' }),
    };
  }

  it('conserva el PV aprobado tras mover fechas y aprobar otra versión', async () => {
    const { obraId, faseId, presupuestoId } = await obraPlanificada(companyId);
    const cliente = api(obraId);
    const borrador = lineaBaseSchema.parse(
      (await cliente.generar().expect(201)).body,
    );
    expect(borrador).toMatchObject({
      numero: 1,
      version: 1,
      estado: 'borrador',
      presupuestoId,
      presupuestoProgramadoCentimos: '10000',
      presupuestoSinProgramarCentimos: '1803',
      fechaInicio: '2026-01-31',
      fechaFin: '2026-03-01',
    });
    expect(borrador.meses.map((mes) => mes.pvLineaBaseCentimos)).toEqual([
      '3334',
      '3333',
      '3333',
    ]);
    expect(
      borrador.meses.reduce(
        (total, mes) => total + BigInt(mes.pvLineaBaseCentimos),
        0n,
      ),
    ).toBe(10000n);
    await cliente.curva(borrador.id).expect(409);
    const aprobada = lineaBaseSchema.parse(
      (await cliente.aprobar(borrador.id).set('If-Match', '"1"').expect(200))
        .body,
    );
    expect(aprobada).toMatchObject({ estado: 'aprobada', version: 2 });

    await request(app.getHttpServer())
      .patch(`/phases/${faseId}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ plannedStartDate: '2026-03-01', plannedEndDate: '2026-04-30' })
      .expect(200);
    const siguiente = lineaBaseSchema.parse(
      (await cliente.generar().expect(201)).body,
    );
    await cliente.aprobar(siguiente.id).set('If-Match', '1').expect(200);
    expect(siguiente).toMatchObject({
      numero: 2,
      fechaInicio: '2026-03-01',
      fechaFin: '2026-04-30',
    });

    await getDb()
      .insert(certifications)
      .values([
        {
          companyId,
          projectId: obraId,
          seq: 1,
          certDate: '2026-01-30',
          cumulativePct: '20',
          cumulativeAmount: '20.00',
          periodAmount: '20.00',
          status: 'facturada',
        },
        {
          companyId,
          projectId: obraId,
          seq: 2,
          certDate: '2026-01-31',
          cumulativePct: '90',
          cumulativeAmount: '90.00',
          periodAmount: '70.00',
          status: 'borrador',
        },
        {
          companyId,
          projectId: obraId,
          seq: 3,
          certDate: '2026-04-30',
          cumulativePct: '17',
          cumulativeAmount: '17.00',
          periodAmount: '-3.00',
          status: 'facturada',
        },
      ]);
    expect((await cliente.detalle(aprobada.id).expect(200)).body).toEqual(
      aprobada,
    );
    const curva = curvaSSchema.parse(
      (await cliente.curva(aprobada.id).expect(200)).body,
    );
    expect(curva.lineaBase.id).toBe(aprobada.id);
    expect(curva.puntos.map(({ mes }) => mes)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    expect(curva.puntos[0].mensual).toEqual({
      pvLineaBaseCentimos: '3334',
      planVigenteCentimos: '0',
      avanceCertificadoCentimos: '2000',
      desviacionPlanCentimos: '-3334',
      desviacionAvanceCentimos: '-1334',
    });
    expect(curva.puntos[3].acumulado).toMatchObject({
      pvLineaBaseCentimos: '10000',
      planVigenteCentimos: '10000',
      avanceCertificadoCentimos: '1700',
    });
    expect(
      (await cliente.curva(siguiente.id).expect(200)).body.puntos[0].mensual
        .pvLineaBaseCentimos,
    ).toBe('0');
    expect((await cliente.lista().expect(200)).body).toMatchObject([
      { numero: 2, estado: 'aprobada' },
      { numero: 1, estado: 'aprobada' },
    ]);

    await expect(
      getDb().insert(mesesLineaBasePlanificacion).values({
        companyId,
        lineaBaseId: aprobada.id,
        mes: '2026-05',
        pvCentimos: 1n,
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('serializa generaciones y aprobaciones y revierte la reserva de las peticiones fallidas', async () => {
    const { obraId } = await obraPlanificada(companyId);
    const cliente = api(obraId);
    const creaciones = await Promise.all([
      cliente.generar().expect(201),
      cliente.generar().expect(201),
    ]);
    expect(creaciones.map(({ body }) => body.numero).sort()).toEqual([1, 2]);
    const id = lineaBaseSchema.parse(creaciones[0].body).id;

    const sinVersion = await cliente
      .aprobar(id)
      .set('X-Request-Id', 'fase33-sin-version')
      .expect(428);
    expect(sinVersion.headers['content-type']).toMatch(
      /^application\/problem\+json/,
    );
    expect(sinVersion.headers['x-request-id']).toBe('fase33-sin-version');
    expect(sinVersion.body).toMatchObject({
      errorCode: 'PRECONDITION_REQUIRED',
      correlationId: 'fase33-sin-version',
    });
    for (const invalida of ['0', '1.5', '*', 'W/"1"', '"1', '1, 2']) {
      const error = await cliente
        .aprobar(id)
        .set('If-Match', invalida)
        .expect(400);
      expect(error.body.errorCode).toBe('IF_MATCH_INVALID');
    }

    const claves = [randomUUID(), randomUUID()];
    const respuestas = await Promise.all(
      claves.map((clave) =>
        cliente.aprobar(id).set('If-Match', '1').set('Idempotency-Key', clave),
      ),
    );
    expect(respuestas.map(({ status }) => status).sort()).toEqual([200, 412]);
    const fallida = respuestas.findIndex(({ status }) => status === 412);
    expect(respuestas[fallida].body).toMatchObject({
      errorCode: 'VERSION_CONFLICT',
      versionActual: 2,
    });
    const conflicto = await cliente
      .aprobar(id)
      .set('If-Match', '2')
      .set('Idempotency-Key', claves[fallida])
      .expect(409);
    expect(conflicto.body.errorCode).toBe('INVALID_TRANSITION');
  });

  it('repite por actor y contexto y registra una vez cada operación en la cadena', async () => {
    const { obraId } = await obraPlanificada(companyId);
    const cliente = api(obraId);
    const creacion = randomUUID();
    const creaciones = await Promise.all(
      [0, 1].map(() =>
        cliente.generar().set('Idempotency-Key', creacion).expect(201),
      ),
    );
    const linea = lineaBaseSchema.parse(creaciones[0].body);
    expect(creaciones[1].body).toEqual(linea);
    expect(
      creaciones.filter(
        ({ headers }) => headers['idempotent-replayed'] === 'true',
      ),
    ).toHaveLength(1);
    const clave = randomUUID();
    const aprobada = await cliente
      .aprobar(linea.id)
      .set('If-Match', '1')
      .set('Idempotency-Key', clave)
      .set('X-Request-Id', 'fase33-aprobacion')
      .expect(200);
    const repetida = await cliente
      .aprobar(linea.id)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', clave)
      .expect(200);
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    expect(repetida.body).toEqual(aprobada.body);
    const otro = await actor(companyId, 'admin');
    const conflictos = await Promise.all([
      api(obraId, otro.token)
        .generar()
        .set('Idempotency-Key', creacion)
        .expect(409),
      cliente
        .aprobar(linea.id)
        .set('If-Match', '2')
        .set('Idempotency-Key', clave)
        .expect(409),
      cliente
        .aprobar(linea.id)
        .set('If-Match', '1')
        .set('Idempotency-Key', creacion)
        .expect(409),
    ]);
    expect(conflictos.map(({ body }) => body.errorCode)).toEqual(
      Array(3).fill('IDEMPOTENCY_KEY_REUSED'),
    );

    const [registro] = await getDb()
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.companyId, companyId),
          eq(idempotencyKeys.key, clave),
        ),
      );
    expect(registro).toMatchObject({
      userId: admin.id,
      requestContextHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      status: 'completada',
    });
    const eventos = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityType, 'linea_base_planificacion'),
          eq(auditLog.entityId, linea.id),
        ),
      )
      .orderBy(asc(auditLog.sequenceNumber));
    expect(eventos).toMatchObject([
      { action: 'create', userId: admin.id, oldData: null, newData: linea },
      {
        action: 'update',
        userId: admin.id,
        oldData: linea,
        newData: aprobada.body,
        correlationId: 'fase33-aprobacion',
      },
    ]);
    expect(
      (await app.get(AuditIntegrityService).verificar(companyId)).integra,
    ).toBe(true);
  });

  it('aísla por sociedad, obra asignada, identificador y reintento tras revocación', async () => {
    const { obraId } = await obraPlanificada(companyId);
    const otraObra = await obraPlanificada(companyId);
    const otraEmpresa = await empresa();
    const externo = await actor(otraEmpresa, 'admin');
    const jefe = await actor(companyId, 'obra');
    const lector = await actor(companyId, 'lector');
    const linea = lineaBaseSchema.parse(
      (await api(obraId).generar().expect(201)).body,
    );
    const ocultas = await Promise.all([
      api(obraId, externo.token).detalle(linea.id).expect(404),
      api(obraId, externo.token)
        .aprobar(linea.id)
        .set('If-Match', '1')
        .expect(404),
      api(obraId, jefe.token).lista().expect(404),
      api(obraId, jefe.token).generar().expect(404),
    ]);
    expect(ocultas.map(({ body }) => body.errorCode)).toEqual(
      Array(4).fill('PROJECT_NOT_FOUND'),
    );
    await api(otraObra.obraId).detalle(linea.id).expect(404);

    await getDb()
      .insert(userProjectAccess)
      .values({ userId: jefe.id, projectId: obraId });
    const clave = randomUUID();
    const borrador = await api(obraId, jefe.token)
      .generar()
      .set('Idempotency-Key', clave)
      .expect(201);
    await api(obraId, jefe.token).detalle(borrador.body.id).expect(200);
    const denegada = await api(obraId, jefe.token)
      .aprobar(borrador.body.id)
      .set('If-Match', '1')
      .expect(403);
    expect(denegada.body.errorCode).toBe('PERMISSION_DENIED');
    await api(obraId, lector.token).lista().expect(200);
    await api(obraId, lector.token).generar().expect(403);
    await request(app.getHttpServer())
      .get(`/projects/${obraId}/lineas-base`)
      .expect(401);
    await getDb()
      .delete(userProjectAccess)
      .where(
        and(
          eq(userProjectAccess.userId, jefe.id),
          eq(userProjectAccess.projectId, obraId),
        ),
      );
    await api(obraId, jefe.token)
      .generar()
      .set('Idempotency-Key', clave)
      .expect(404);
  });
});
