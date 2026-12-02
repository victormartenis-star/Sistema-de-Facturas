import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  ifMatch,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Auditoría transversal de las 20 fases: visibilidad por obra en los
 * módulos satélite (incidencias PRL, actas y repasos, permisos, firma
 * electrónica) y partes de maquinaria con el mismo contrato que los de
 * personal (If-Match, período cerrado, aprobación única, auditoría).
 */
describe('Auditoría 20 fases (integración)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  async function escenario() {
    const admin = await registerUser(app);
    const api = () => authed(app, admin.accessToken);
    const propia = await createProject(app, admin.accessToken);
    const ajena = await createProject(app, admin.accessToken);
    const jefe = await createObraUser(app, admin.accessToken, [propia.id]);
    const obraApi = () => authed(app, jefe.tokens.accessToken);
    return { admin, api, propia, ajena, obraApi };
  }

  it('incidencias PRL: el jefe de obra solo ve y crea en sus obras; obra inexistente → 404', async () => {
    const { api, propia, ajena, obraApi } = await escenario();
    const cuerpo = (projectId: string) => ({
      projectId,
      fecha: '2026-10-01',
      puntoInspeccion: 'Andamio fachada',
      descripcion: 'Falta rodapié',
    });
    const enAjena = await api()
      .post('/incidencias-prl')
      .send(cuerpo(ajena.id))
      .expect(201);
    await api().post('/incidencias-prl').send(cuerpo(propia.id)).expect(201);

    const lista = await obraApi().get('/incidencias-prl').expect(200);
    expect(lista.body).toHaveLength(1);
    expect(lista.body[0].projectId).toBe(propia.id);
    await obraApi().get(`/incidencias-prl/${enAjena.body.id}`).expect(404);
    const crearAjena = await obraApi()
      .post('/incidencias-prl')
      .send(cuerpo(ajena.id))
      .expect(404);
    expect(crearAjena.body.errorCode).toBe('PROJECT_NOT_FOUND');
    const inexistente = await api()
      .post('/incidencias-prl')
      .send(cuerpo(randomUUID()))
      .expect(404);
    expect(inexistente.body.errorCode).toBe('PROJECT_NOT_FOUND');
  });

  it('actas: un repaso de una obra no accesible no se puede modificar conociendo su id', async () => {
    const { api, ajena, obraApi } = await escenario();
    const acta = await api()
      .post('/actas-recepcion')
      .send({ projectId: ajena.id, tipo: 'provisional', fecha: '2026-10-01' })
      .expect(201);
    const repaso = await api()
      .post(`/actas-recepcion/${acta.body.id}/repasos`)
      .send({ descripcion: 'Rejuntado de baño' })
      .expect(201);

    const r = await obraApi()
      .patch(`/actas-recepcion/repasos/${repaso.body.id}`)
      .set('If-Match', ifMatch(repaso.body.version))
      .send({ descripcion: 'Manipulado' })
      .expect(404);
    expect(r.body.errorCode).toBe('REVIEW_NOT_FOUND');
    const repasos = await api()
      .get(`/actas-recepcion/${acta.body.id}/repasos`)
      .expect(200);
    expect(repasos.body[0].descripcion).toBe('Rejuntado de baño');
    expect((await obraApi().get('/actas-recepcion').expect(200)).body).toEqual(
      [],
    );
    await api()
      .patch(`/actas-recepcion/repasos/${randomUUID()}`)
      .set('If-Match', ifMatch(1))
      .send({ descripcion: 'x' })
      .expect(404);
  });

  it('permisos y firmas: listados filtrados por obra y alta sin obra rechazada a roles de obra', async () => {
    const { api, propia, ajena, obraApi } = await escenario();
    await api()
      .post('/permisos')
      .send({
        projectId: ajena.id,
        tipo: 'licencia_obra',
        organismoPublico: 'Ayuntamiento',
        fechaSolicitud: '2026-09-01',
      })
      .expect(201);
    expect((await obraApi().get('/permisos').expect(200)).body).toEqual([]);

    const firma = (projectId?: string) => ({
      ...(projectId ? { projectId } : {}),
      entityTipo: 'otro',
      entityId: randomUUID(),
      titulo: 'Conformidad',
      firmantes: [{ nombre: 'Ana' }],
    });
    await api().post('/e-signature/requests').send(firma(ajena.id)).expect(201);
    await obraApi()
      .post('/e-signature/requests')
      .send(firma(propia.id))
      .expect(201);
    const lista = await obraApi().get('/e-signature/requests').expect(200);
    expect(lista.body).toHaveLength(1);
    expect(lista.body[0].projectId).toBe(propia.id);
    const sinObra = await obraApi()
      .post('/e-signature/requests')
      .send(firma())
      .expect(422);
    expect(sinObra.body.errorCode).toBe('PROJECT_REQUIRED');
  });

  it('partes de maquinaria: If-Match, aprobación única, aprobado inmutable y auditoría', async () => {
    const { api, propia } = await escenario();
    const clave = randomUUID();
    const cuerpo = {
      projectId: propia.id,
      machineName: 'Retro 1',
      workDate: '2026-10-15',
      hoursUsed: 7.25,
      hourlyRate: 33.33,
    };
    const p = await api()
      .post('/partes-diarios/maquinaria')
      .set('Idempotency-Key', clave)
      .send(cuerpo)
      .expect(201);
    expect(p.body.totalCost).toBe(241.64);
    expect(p.body.version).toBe(1);
    const replay = await api()
      .post('/partes-diarios/maquinaria')
      .set('Idempotency-Key', clave)
      .send(cuerpo)
      .expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(p.body.id);

    const sin = await api()
      .patch(`/partes-diarios/maquinaria/${p.body.id}`)
      .send({ hoursUsed: 8 })
      .expect(428);
    expect(sin.body.errorCode).toBe('PRECONDITION_REQUIRED');
    const ed = await api()
      .patch(`/partes-diarios/maquinaria/${p.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ hoursUsed: 8 })
      .expect(200);
    expect(ed.body.totalCost).toBe(266.64);
    await api()
      .patch(`/partes-diarios/maquinaria/${p.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ hoursUsed: 9 })
      .expect(409);

    await api()
      .post(`/partes-diarios/maquinaria/${p.body.id}/aprobar`)
      .expect(201);
    const otra = await api()
      .post(`/partes-diarios/maquinaria/${p.body.id}/aprobar`)
      .expect(409);
    expect(otra.body.errorCode).toBe('PARTE_MAQUINARIA_YA_APROBADO');
    const borrar = await api()
      .delete(`/partes-diarios/maquinaria/${p.body.id}`)
      .set('If-Match', ifMatch(3))
      .expect(409);
    expect(borrar.body.errorCode).toBe('PARTE_MAQUINARIA_APROBADO');

    const audit = await api()
      .get(`/audit?entityType=parte_maquinaria&entityId=${p.body.id}`)
      .expect(200);
    expect(audit.body.map((a: { action: string }) => a.action).sort()).toEqual([
      'create',
      'update',
      'update',
    ]);
    const edicion = audit.body.find(
      (a: { oldData: { hoursUsed?: string } | null }) =>
        a.oldData?.hoursUsed !== undefined,
    );
    expect(edicion.oldData.hoursUsed).toBe('7.25');
    expect(edicion.newData.hoursUsed).toBe('8.00');
  });

  it('partes de maquinaria: período cerrado → FISCAL_PERIOD_CLOSED', async () => {
    const { api, propia } = await escenario();
    const p = await api()
      .post('/partes-diarios/maquinaria')
      .send({
        projectId: propia.id,
        machineName: 'Grúa',
        workDate: '2026-10-15',
        hoursUsed: 2,
        hourlyRate: 90,
      })
      .expect(201);
    await api()
      .post('/contabilidad/periodos/2026/10/cerrar')
      .send({})
      .expect(200);
    const ap = await api()
      .post(`/partes-diarios/maquinaria/${p.body.id}/aprobar`)
      .expect(409);
    expect(ap.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    const del = await api()
      .delete(`/partes-diarios/maquinaria/${p.body.id}`)
      .set('If-Match', ifMatch(1))
      .expect(409);
    expect(del.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
  });
});
