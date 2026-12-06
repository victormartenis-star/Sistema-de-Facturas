import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import { and, asc, eq } from 'drizzle-orm';
import {
  auditLog,
  budgetItems,
  budgets,
  companies,
  contacts,
  contratosSubcontrata,
  getDb,
  idempotencyKeys,
  medicionesSubcontrataLineas,
  projectPhases,
  projects,
  revisionesEdtSubcontrata,
  userProjectAccess,
  users,
} from '@erp/db';
import {
  avanceEdtSubcontrataSchema,
  expedienteEdtSubcontrataSchema,
  type AsignarEdtSubcontrataInput,
  type UserRole,
} from '@erp/shared';
import { AuditIntegrityService } from '../../src/audit/audit-integrity.service';
import { signJwt } from '../../src/auth/jwt';
import { proveedores } from '@erp/db';
import { TestAppModule } from './test-app.module';
import { TEST_JWT_SECRET } from './test-db';

const certRuta = (id: string) => `/subcontratas/certificaciones/${id}`;

function problema(respuesta: Response, codigo: string, status: number) {
  expect(respuesta.headers['content-type']).toMatch(
    /^application\/problem\+json/,
  );
  expect(respuesta.headers['x-request-id']).toBeTruthy();
  expect(respuesta.body).toMatchObject({
    status,
    errorCode: codigo,
    correlationId: respuesta.headers['x-request-id'],
  });
}

async function empresa() {
  const id = randomUUID();
  await getDb().insert(companies).values({
    id,
    name: 'F34 · integración',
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
    fullName: 'Fase 34',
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

describe('Fase 34 · mediciones, saldos históricos y avance EDT', () => {
  let app: INestApplication;
  let companyId: string;
  let admin: Awaited<ReturnType<typeof actor>>;
  const db = () => getDb();

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();
    app = modulo.createNestApplication({ logger: false });
    await app.init();
    companyId = await empresa();
    admin = await actor(companyId, 'admin');
  });
  afterAll(async () => {
    await app?.close();
  });

  const api = (token = admin.token) => {
    const http = request(app.getHttpServer());
    return {
      get: (ruta: string) => http.get(ruta).auth(token, { type: 'bearer' }),
      post: (ruta: string) => http.post(ruta).auth(token, { type: 'bearer' }),
      put: (ruta: string) => http.put(ruta).auth(token, { type: 'bearer' }),
    };
  };

  async function obra() {
    const [p] = await db()
      .insert(projects)
      .values({ companyId, code: randomUUID(), name: 'Obra Fase 34' })
      .returning();
    const fases = await db()
      .insert(projectPhases)
      .values(
        ['A', 'B', 'C'].map((code) => ({
          companyId,
          projectId: p.id,
          code,
          name: `Actividad ${code}`,
          plannedStartDate: '2026-09-01',
          plannedEndDate: '2026-10-31',
        })),
      )
      .returning();
    const [presupuesto] = await db()
      .insert(budgets)
      .values({
        companyId,
        projectId: p.id,
        name: 'Ejecución',
        status: 'activo',
      })
      .returning();
    const partidas = await db()
      .insert(budgetItems)
      .values(
        fases.map((fase) => ({
          budgetId: presupuesto.id,
          code: fase.code,
          name: fase.name,
          phaseId: fase.id,
          quantity: '12',
          unitPrice: '0.3333',
          totalAmount: '4.00',
          unit: 'm2',
        })),
      )
      .returning();
    const [contacto] = await db()
      .insert(contacts)
      .values({
        companyId,
        kind: 'proveedor',
        legalName: 'Subcontrata Fase 34',
      })
      .returning();
    const [proveedor] = await db()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata Fase 34',
        cifNif: randomUUID(),
        tipo: 'subcontrata',
        contactId: contacto.id,
      })
      .returning();
    const [contrato] = await db()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: proveedor.id,
        proyectoId: p.id,
        status: 'activo',
        numeroContrato: randomUUID(),
        fechaInicio: '2026-09-01',
        fechaFinPrevista: '2027-03-31',
        importeTotal: '1000.00',
      })
      .returning();
    return {
      obraId: p.id,
      fases,
      partidas,
      contrato,
      ruta: `/subcontratas/contratos/${contrato.id}`,
    };
  }

  const periodo = (mes: '09' | '10') => ({
    fecha: `2026-${mes}-30`,
    periodoDesde: `2026-${mes}-01`,
    periodoHasta: `2026-${mes}-30`,
  });
  async function medir(
    e: Awaited<ReturnType<typeof obra>>,
    cantidadOrigen: string,
    mes: '09' | '10' = '09',
  ) {
    const { body } = await api()
      .post(`${e.ruta}/mediciones`)
      .send({
        ...periodo(mes),
        lineas: [
          { origen: 'presupuesto', origenId: e.partidas[0].id, cantidadOrigen },
        ],
      })
      .expect(201);
    const [linea] = await db()
      .select()
      .from(medicionesSubcontrataLineas)
      .where(
        and(
          eq(medicionesSubcontrataLineas.companyId, companyId),
          eq(medicionesSubcontrataLineas.certId, body.certificacion.id),
        ),
      );
    return { id: body.certificacion.id as string, linea };
  }
  const aprobar = (id: string, version: number) =>
    api()
      .post(`${certRuta(id)}/aprobar`)
      .set('If-Match', `"${version}"`);
  const asignar = (
    id: string,
    data: AsignarEdtSubcontrataInput,
    version: number,
    clave?: string,
  ) => {
    const peticion = api()
      .put(`${certRuta(id)}/edt`)
      .set('If-Match', `"${version}"`)
      .send(data);
    return clave ? peticion.set('Idempotency-Key', clave) : peticion;
  };
  async function avance(obraId: string) {
    return avanceEdtSubcontrataSchema.parse(
      (
        await api()
          .get(`/projects/${obraId}/avance-edt-subcontratas`)
          .expect(200)
      ).body,
    );
  }

  it('imputa unidades y céntimos a actividades y revalida el presupuesto al aprobar', async () => {
    const e = await obra();
    const medida = await medir(e, '3');
    const base = (
      await api().post(`/projects/${e.obraId}/lineas-base`).expect(201)
    ).body;
    const destinos = e.fases.map(({ id }) => ({
      actividadId: id,
      lineaMedicionId: medida.linea.id,
      cantidad: '1',
    }));
    const data = {
      tipo: 'medicion',
      lineaBaseId: base.id,
      asignaciones: destinos,
    } as const;
    problema(
      await asignar(medida.id, data, 1).expect(404),
      'SUB_EDT_BASELINE_NOT_FOUND',
      404,
    );
    await api()
      .post(`/projects/${e.obraId}/lineas-base/${base.id}/aprobar`)
      .set('If-Match', '1')
      .expect(200);
    problema(
      await asignar(
        medida.id,
        { ...data, asignaciones: destinos.slice(0, 2) },
        1,
      ).expect(422),
      'SUB_EDT_MEASUREMENT_QUANTITY',
      422,
    );
    const asignada = expedienteEdtSubcontrataSchema.parse(
      (await asignar(medida.id, data, 1).expect(200)).body,
    );
    expect(asignada).toMatchObject({
      lineaBaseId: base.id,
      pendienteCentimos: '0',
      version: 2,
      revision: 2,
    });
    expect(asignada.asignaciones.map((a) => a.importeCentimos)).toEqual([
      '34',
      '33',
      '33',
    ]);
    expect((await avance(e.obraId)).meses).toEqual([]);

    await db()
      .update(budgetItems)
      .set({ phaseId: null })
      .where(eq(budgetItems.id, e.partidas[1].id));
    problema(
      await aprobar(medida.id, 2).expect(422),
      'SUB_EDT_ACTIVITY_BUDGET',
      422,
    );
    await db()
      .update(budgetItems)
      .set({ phaseId: e.fases[1].id })
      .where(eq(budgetItems.id, e.partidas[1].id));
    await aprobar(medida.id, 2).expect(201);
    const [mes] = (await avance(e.obraId)).meses;
    expect(mes).toMatchObject({
      mes: '2026-09',
      costeCertificadoCentimos: '100',
      obraMedidaCentimos: '100',
      historicoCentimos: '0',
      obraMedidaSinImputarCentimos: '0',
    });
    expect(mes.actividades).toHaveLength(3);
    expect(mes.actividades.map((a) => a.unidades[0])).toEqual(
      Array(3).fill({ unidad: 'm2', medida: '1.0000', historica: '0.0000' }),
    );
    problema(
      await asignar(medida.id, data, 3).expect(409),
      'SUB_EDT_STATE_INVALID',
      409,
    );
    expect(
      (
        await api()
          .get(`/projects/${e.obraId}/lineas-base/${base.id}`)
          .expect(200)
      ).body.meses,
    ).toEqual(base.meses);
  });

  it('conserva el certificado a importe y cuenta solo las unidades nuevas de la medición posterior', async () => {
    const e = await obra();
    const anterior = (
      await api()
        .post(`${e.ruta}/certificaciones`)
        .send({ ...periodo('09'), importeOrigen: 0.25 })
        .expect(201)
    ).body;
    await aprobar(anterior.id, anterior.version).expect(201);
    expect((await avance(e.obraId)).meses[0]).toMatchObject({
      costeCertificadoCentimos: '25',
      historicoSinImputarCentimos: '25',
      actividades: [],
    });
    const data: AsignarEdtSubcontrataInput = {
      tipo: 'historica',
      asignaciones: [
        {
          actividadId: e.fases[0].id,
          partidaId: e.partidas[0].id,
          cantidad: '1',
          importeCentimos: '20',
        },
      ],
    };
    const historica = expedienteEdtSubcontrataSchema.parse(
      (await asignar(anterior.id, data, 2).expect(200)).body,
    );
    expect(historica.pendienteCentimos).toBe('5');
    const medida = await medir(e, '3', '10');
    expect(medida.linea).toMatchObject({
      cantidadOrigen: 30_000n,
      cantidadPeriodo: 20_000n,
      periodoCentimos: 67n,
    });
    problema(
      await asignar(
        anterior.id,
        { tipo: 'historica', asignaciones: [] },
        3,
      ).expect(409),
      'SUB_EDT_HISTORICAL_QUANTITY_LOCKED',
      409,
    );
    await asignar(
      medida.id,
      {
        tipo: 'medicion',
        asignaciones: [
          {
            actividadId: e.fases[0].id,
            lineaMedicionId: medida.linea.id,
            cantidad: '2',
          },
        ],
      },
      1,
    ).expect(200);
    const aprobada = (await aprobar(medida.id, 2).expect(201)).body;
    expect(aprobada).toMatchObject({
      importeOrigen: 0.92,
      importePeriodo: 0.67,
    });
    const meses = (await avance(e.obraId)).meses;
    expect(meses).toMatchObject([
      {
        mes: '2026-09',
        costeCertificadoCentimos: '25',
        historicoCentimos: '25',
        historicoSinImputarCentimos: '5',
        actividades: [
          {
            historicaCentimos: '20',
            unidades: [{ historica: '1.0000', medida: '0.0000' }],
          },
        ],
      },
      {
        mes: '2026-10',
        costeCertificadoCentimos: '67',
        obraMedidaCentimos: '67',
        historicoCentimos: '0',
        actividades: [
          {
            medidaCentimos: '67',
            unidades: [{ historica: '0.0000', medida: '2.0000' }],
          },
        ],
      },
    ]);
    expect(
      meses.reduce(
        (total, mes) => total + BigInt(mes.costeCertificadoCentimos),
        0n,
      ),
    ).toBe(92n);
    await api()
      .post(`${certRuta(medida.id)}/anular`)
      .set('If-Match', '3')
      .send({ motivo: 'Revisión de la medición' })
      .expect(201);
    expect((await avance(e.obraId)).meses).toEqual([meses[0]]);
  });

  it('serializa el consumo del presupuesto de una actividad entre dos contratos', async () => {
    const e = await obra();
    const [otro] = await db()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: e.contrato.proveedorId,
        proyectoId: e.obraId,
        status: 'activo',
        numeroContrato: randomUUID(),
        fechaInicio: e.contrato.fechaInicio,
        fechaFinPrevista: e.contrato.fechaFinPrevista,
        importeTotal: '1000.00',
      })
      .returning();
    const a = await medir(e, '9');
    const b = await medir(
      {
        ...e,
        partidas: [e.partidas[2]],
        ruta: `/subcontratas/contratos/${otro.id}`,
      },
      '9',
    );
    for (const medida of [a, b])
      await asignar(
        medida.id,
        {
          tipo: 'medicion',
          asignaciones: [
            {
              actividadId: e.fases[1].id,
              lineaMedicionId: medida.linea.id,
              cantidad: '9',
            },
          ],
        },
        1,
      ).expect(200);
    const respuestas = await Promise.all([aprobar(a.id, 2), aprobar(b.id, 2)]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 422]);
    problema(
      respuestas.find((r) => r.status === 422)!,
      'SUB_EDT_ACTIVITY_BUDGET',
      422,
    );
    expect((await avance(e.obraId)).meses[0]).toMatchObject({
      costeCertificadoCentimos: '300',
      actividades: [
        {
          actividadId: e.fases[1].id,
          medidaCentimos: '300',
          unidades: [{ unidad: 'm2', medida: '9.0000' }],
        },
      ],
    });
  });

  it('serializa la versión y conserva el aislamiento, el replay y la cadena de auditoría', async () => {
    const e = await obra();
    const ajena = await obra();
    const externo = await actor(await empresa(), 'admin');
    const jefe = await actor(companyId, 'obra');
    const lector = await actor(companyId, 'lector');
    const medida = await medir(e, '1');
    const ruta = `${certRuta(medida.id)}/edt`;
    const detalle = await api()
      .get(`${certRuta(medida.id)}/medicion`)
      .expect(200);
    expect(detalle.body.lineas[0].lineaMedicionId).toBe(medida.linea.id);
    const data: AsignarEdtSubcontrataInput = {
      tipo: 'medicion',
      asignaciones: [
        {
          actividadId: e.fases[0].id,
          lineaMedicionId: medida.linea.id,
          cantidad: '1',
        },
      ],
    };
    problema(
      await api().put(ruta).send(data).expect(428),
      'PRECONDITION_REQUIRED',
      428,
    );
    for (const invalida of ['0', '1.5', '*', 'W/"1"'])
      problema(
        await api().put(ruta).set('If-Match', invalida).send(data).expect(400),
        'IF_MATCH_INVALID',
        400,
      );
    await api(externo.token)
      .put(ruta)
      .set('If-Match', '1')
      .send(data)
      .expect(404);
    await request(app.getHttpServer()).get(ruta).expect(401);
    await api(lector.token).get(ruta).expect(200);
    problema(
      await api(lector.token)
        .put(ruta)
        .set('If-Match', '1')
        .send(data)
        .expect(403),
      'READ_ONLY_PROFILE',
      403,
    );
    await api(jefe.token).get(ruta).expect(404);
    await api(jefe.token)
      .get(`/projects/${e.obraId}/avance-edt-subcontratas`)
      .expect(404);
    problema(
      await asignar(
        medida.id,
        {
          tipo: 'medicion',
          asignaciones: [
            { ...data.asignaciones[0], actividadId: ajena.fases[0].id },
          ],
        },
        1,
      ).expect(404),
      'SUB_EDT_ACTIVITY_NOT_FOUND',
      404,
    );

    const claves = [randomUUID(), randomUUID()];
    const resultados = await Promise.all(
      claves.map((clave) => asignar(medida.id, data, 1, clave)),
    );
    expect(resultados.map((r) => r.status).sort()).toEqual([200, 412]);
    const indice = resultados.findIndex((r) => r.status === 200);
    problema(resultados[1 - indice], 'VERSION_CONFLICT', 412);
    const repetida = await asignar(medida.id, data, 1, claves[indice])
      .expect('Idempotent-Replayed', 'true')
      .expect(200);
    expect(repetida.body).toEqual(resultados[indice].body);
    problema(
      await asignar(
        medida.id,
        { tipo: 'medicion', asignaciones: [] },
        1,
        claves[indice],
      ).expect(409),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    await db()
      .insert(userProjectAccess)
      .values({ userId: jefe.id, projectId: e.obraId });
    problema(
      await api(jefe.token)
        .put(ruta)
        .set('If-Match', '1')
        .set('Idempotency-Key', claves[indice])
        .send(data)
        .expect(409),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    const actualizada = (
      await asignar(
        medida.id,
        { tipo: 'medicion', asignaciones: [] },
        2,
        claves[1 - indice],
      ).expect(200)
    ).body;
    expect(actualizada).toMatchObject({
      revision: 3,
      version: 3,
      asignaciones: [],
      pendienteCentimos: '33',
    });
    expect((await api(jefe.token).get(ruta).expect(200)).body).toEqual(
      actualizada,
    );

    const revisiones = await db()
      .select()
      .from(revisionesEdtSubcontrata)
      .where(
        and(
          eq(revisionesEdtSubcontrata.companyId, companyId),
          eq(revisionesEdtSubcontrata.certId, medida.id),
        ),
      );
    expect(revisiones).toHaveLength(2);
    const [clave] = await db()
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.companyId, companyId),
          eq(idempotencyKeys.key, claves[indice]),
        ),
      );
    expect(clave).toMatchObject({
      userId: admin.id,
      requestContextHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      status: 'completada',
    });
    const eventos = await db()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityId, medida.id),
          eq(auditLog.entityType, 'imputacion_edt_subcontrata'),
        ),
      )
      .orderBy(asc(auditLog.sequenceNumber));
    expect(eventos).toMatchObject([
      {
        action: 'create',
        oldData: { revision: null, version: 1 },
        newData: repetida.body,
        userId: admin.id,
      },
      {
        action: 'update',
        oldData: repetida.body,
        newData: actualizada,
        userId: admin.id,
      },
    ]);
    expect(
      (await app.get(AuditIntegrityService).verificar(companyId)).integra,
    ).toBe(true);
  });
});
