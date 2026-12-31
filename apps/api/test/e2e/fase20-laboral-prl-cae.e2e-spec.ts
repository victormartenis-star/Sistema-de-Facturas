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
 * Fase 20 — gestión laboral de obra, partes de personal y control PRL / CAE.
 */
describe('Fase 20 (integración) — partes de personal, PRL y CAE', () => {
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

  const FECHA = '2026-10-15';

  async function base() {
    const admin = await registerUser(app);
    const api = () => authed(app, admin.accessToken);
    const obra = await createProject(app, admin.accessToken);
    const trabajador = await api()
      .post('/trabajadores')
      .send({ nombre: 'Ana Ruiz', tipo: 'propio' })
      .expect(201);
    return { admin, api, obra, trabajadorId: trabajador.body.id as string };
  }

  async function prlCompleto(
    api: () => ReturnType<typeof authed>,
    trabajadorId: string,
    caducidad: string | null = '2027-12-31',
  ) {
    for (const tipo of [
      'formacion_prl',
      'reconocimiento_medico',
      'entrega_epi',
    ]) {
      await api()
        .post(`/laboral/trabajadores/${trabajadorId}/prl`)
        .send({ tipo, fechaEmision: '2026-01-10', fechaCaducidad: caducidad })
        .expect(201);
    }
  }

  async function activarControl(
    api: () => ReturnType<typeof authed>,
    projectId: string,
  ) {
    const estado = await api()
      .get(`/laboral/obras/${projectId}/estado?fecha=${FECHA}`)
      .expect(200);
    await api()
      .patch(`/laboral/obras/${projectId}/control`)
      .set('If-Match', ifMatch(estado.body.projectVersion))
      .send({ activo: true })
      .expect(200);
  }

  function parte(
    projectId: string,
    trabajadorId: string | null,
    extra: object = {},
  ) {
    return {
      projectId,
      workerName: 'Ana Ruiz',
      ...(trabajadorId ? { trabajadorId } : {}),
      workDate: FECHA,
      ordinaryHours: 8,
      overtimeHours: 1.5,
      ordinaryRate: 21.4,
      overtimeRate: 28.1,
      ...extra,
    };
  }

  it('alta y aprobación de un parte: coste en BigInt imputado a la obra y una sola aprobación', async () => {
    const { api, obra, trabajadorId } = await base();
    const r = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(201);
    // 8 × 21,40 + 1,5 × 28,10 = 171,20 + 42,15 = 213,35
    expect(r.body.totalCost).toBe(213.35);
    expect(r.body.version).toBe(1);

    const ap = await api()
      .post(`/partes-diarios/personal/${r.body.id}/aprobar`)
      .set('If-Match', ifMatch(1))
      .expect(201);
    expect(ap.body.approvedAt).toEqual(expect.any(String));
    expect(ap.body.version).toBe(2);

    const otra = await api()
      .post(`/partes-diarios/personal/${r.body.id}/aprobar`)
      .expect(409);
    expect(otra.body.errorCode).toBe('PARTE_PERSONAL_YA_APROBADO');
    expect(otra.headers['content-type']).toContain('application/problem+json');

    // Un parte aprobado no se edita ni se borra
    const ed = await api()
      .patch(`/partes-diarios/personal/${r.body.id}`)
      .set('If-Match', ifMatch(2))
      .send({ ordinaryHours: 4 })
      .expect(409);
    expect(ed.body.errorCode).toBe('PARTE_PERSONAL_APROBADO');

    const estado = await api()
      .get(`/laboral/obras/${obra.id}/estado?fecha=${FECHA}`)
      .expect(200);
    expect(estado.body.costeLaboral).toEqual({
      partes: 1,
      partesAprobados: 1,
      horas: 9.5,
      horasAprobadas: 9.5,
      coste: 213.35,
      costeAprobado: 213.35,
    });
    const coste = await api()
      .get(`/projects/${obra.id}/cost-control`)
      .expect(200);
    expect(JSON.stringify(coste.body)).toContain('213.35');
  });

  it('PATCH exige If-Match (428), detecta conflicto (409) y recalcula el coste', async () => {
    const { api, obra } = await base();
    const r = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, null))
      .expect(201);
    const sin = await api()
      .patch(`/partes-diarios/personal/${r.body.id}`)
      .send({ ordinaryHours: 6 })
      .expect(428);
    expect(sin.body.errorCode).toBe('PRECONDITION_REQUIRED');
    const ok = await api()
      .patch(`/partes-diarios/personal/${r.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ ordinaryHours: 6, overtimeHours: 0 })
      .expect(200);
    expect(ok.body.totalCost).toBe(128.4);
    expect(ok.body.version).toBe(2);
    const conflicto = await api()
      .patch(`/partes-diarios/personal/${r.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ ordinaryHours: 5 })
      .expect(409);
    expect(conflicto.body.errorCode).toBe('VERSION_CONFLICT');
    await api()
      .delete(`/partes-diarios/personal/${r.body.id}`)
      .set('If-Match', ifMatch(2))
      .expect(204);
  });

  it('Idempotency-Key: el mismo alta repetida no duplica el coste', async () => {
    const { api, obra } = await base();
    const clave = randomUUID();
    const r1 = await api()
      .post('/partes-diarios/personal')
      .set('Idempotency-Key', clave)
      .send(parte(obra.id, null))
      .expect(201);
    const r2 = await api()
      .post('/partes-diarios/personal')
      .set('Idempotency-Key', clave)
      .send(parte(obra.id, null))
      .expect(201);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(r2.body.id).toBe(r1.body.id);
    const lista = await api()
      .get(`/partes-diarios/personal?projectId=${obra.id}`)
      .expect(200);
    expect(lista.body).toHaveLength(1);
  });

  it('rechaza más de 24 h por trabajador y día entre obras', async () => {
    const { api, admin, obra, trabajadorId } = await base();
    const obra2 = await createProject(app, admin.accessToken);
    await api()
      .post('/partes-diarios/personal')
      .send(
        parte(obra.id, trabajadorId, { ordinaryHours: 12, overtimeHours: 4 }),
      )
      .expect(201);
    const r = await api()
      .post('/partes-diarios/personal')
      .send(
        parte(obra2.id, trabajadorId, { ordinaryHours: 8, overtimeHours: 1 }),
      )
      .expect(422);
    expect(r.body.errorCode).toBe('PARTE_HORAS_DIA_EXCEDIDAS');
  });

  it('período cerrado: FISCAL_PERIOD_CLOSED al imputar o aprobar en ese mes', async () => {
    const { api, obra } = await base();
    const r = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, null))
      .expect(201);
    await api()
      .post('/contabilidad/periodos/2026/10/cerrar')
      .send({})
      .expect(200);
    const alta = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, null))
      .expect(409);
    expect(alta.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    const ap = await api()
      .post(`/partes-diarios/personal/${r.body.id}/aprobar`)
      .expect(409);
    expect(ap.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
  });

  it('control PRL activo: exige ficha, asignación y documentación PRL vigente', async () => {
    const { api, obra, trabajadorId } = await base();
    await activarControl(api, obra.id);

    const sinFicha = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, null))
      .expect(422);
    expect(sinFicha.body.errorCode).toBe('PARTE_TRABAJADOR_REQUERIDO');

    const noAsignado = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(422);
    expect(noAsignado.body.errorCode).toBe('TRABAJADOR_NO_ASIGNADO_OBRA');

    // Asignar sin PRL en obra con control: bloqueado
    const asig = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(422);
    expect(asig.body.errorCode).toBe('PRL_DOCUMENTACION_NO_CONFORME');
    expect(
      asig.body.bloqueos.map((b: { codigo: string }) => b.codigo),
    ).toContain('PRL_FALTANTE');

    // PRL caducado antes de la fecha de trabajo
    await prlCompleto(api, trabajadorId, '2026-10-10');
    const caducado = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(201);
    expect(caducado.body.control.estado).toBe('con_avisos');
    const parteCaducado = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(422);
    expect(parteCaducado.body.errorCode).toBe('PRL_DOCUMENTACION_NO_CONFORME');
    expect(parteCaducado.body.bloqueos[0].codigo).toBe('PRL_CADUCADO');

    // Renovación → conforme
    await prlCompleto(api, trabajadorId, '2027-12-31');
    const ok = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(201);
    expect(ok.body.trabajadorId).toBe(trabajadorId);

    // Rechazar un requisito después del alta bloquea la aprobación
    const prl = await api()
      .get(`/laboral/trabajadores/${trabajadorId}/prl?fecha=${FECHA}`)
      .expect(200);
    for (const req of prl.body.requisitos.filter(
      (x: { tipo: string }) => x.tipo === 'reconocimiento_medico',
    )) {
      await api()
        .patch(`/laboral/prl/${req.id}`)
        .set('If-Match', ifMatch(req.version))
        .send({ rechazado: true })
        .expect(200);
    }
    const ap = await api()
      .post(`/partes-diarios/personal/${ok.body.id}/aprobar`)
      .expect(422);
    expect(ap.body.errorCode).toBe('PRL_DOCUMENTACION_NO_CONFORME');
  });

  it('control CAE: trabajador de subcontrata bloqueado sin habilitación o con ella suspendida', async () => {
    const { api, obra } = await base();
    const prov = await api()
      .post('/proveedores')
      .send({
        razonSocial: 'Estructuras Norte SL',
        cifNif: `B${Date.now().toString().slice(-8)}`,
        tipo: 'subcontrata',
      })
      .expect(201);
    const trab = await api()
      .post('/trabajadores')
      .send({
        nombre: 'Luis Gil',
        tipo: 'subcontratado',
        proveedorId: prov.body.id,
      })
      .expect(201);
    await prlCompleto(api, trab.body.id);
    await activarControl(api, obra.id);

    const sinCae = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId: trab.body.id, fechaDesde: '2026-10-01' })
      .expect(422);
    expect(sinCae.body.errorCode).toBe('CAE_HABILITACION_NO_CONFORME');

    const hab = await api()
      .post(`/laboral/obras/${obra.id}/cae`)
      .send({
        proveedorId: prov.body.id,
        fechaDesde: '2026-09-01',
        fechaHasta: '2027-08-31',
      })
      .expect(201);
    const dup = await api()
      .post(`/laboral/obras/${obra.id}/cae`)
      .send({
        proveedorId: prov.body.id,
        fechaDesde: '2026-09-01',
        fechaHasta: '2027-08-31',
      })
      .expect(409);
    expect(dup.body.errorCode).toBe('CAE_HABILITACION_DUPLICADA');

    // Falta la documentación de empresa obligatoria
    const sinDocs = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId: trab.body.id, fechaDesde: '2026-10-01' })
      .expect(422);
    expect(
      sinDocs.body.bloqueos.map((b: { codigo: string }) => b.codigo),
    ).toContain('CAE_DOCUMENTO_EMPRESA');

    for (const docType of ['plan_seguridad', 'seguro_rc', 'certificado_ss']) {
      await api()
        .post(`/proveedores/${prov.body.id}/documentos-prl`)
        .send({
          docType,
          numeroExpediente: `${docType}-1`,
          fechaEmision: '2026-01-01',
          fechaVencimiento: '2027-12-31',
        })
        .expect(201);
    }
    const asig = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId: trab.body.id, fechaDesde: '2026-10-01' })
      .expect(201);
    expect(asig.body.control.estado).toBe('conforme');
    const p = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trab.body.id))
      .expect(201);

    // Suspender la habilitación: bloquea aprobar e imputar
    const sinMotivo = await api()
      .patch(`/laboral/cae/${hab.body.id}`)
      .set('If-Match', ifMatch(hab.body.version))
      .send({ estado: 'suspendida' })
      .expect(400);
    expect(sinMotivo.body.errorCode).toBe('VALIDATION_ERROR');
    await api()
      .patch(`/laboral/cae/${hab.body.id}`)
      .set('If-Match', ifMatch(hab.body.version))
      .send({ estado: 'suspendida', motivo: 'TC2 no aportado' })
      .expect(200);
    const ap = await api()
      .post(`/partes-diarios/personal/${p.body.id}/aprobar`)
      .expect(422);
    expect(ap.body.errorCode).toBe('CAE_HABILITACION_NO_CONFORME');
    expect(ap.body.bloqueos[0].codigo).toBe('CAE_SUSPENDIDA');

    const estado = await api()
      .get(`/laboral/obras/${obra.id}/estado?fecha=${FECHA}`)
      .expect(200);
    expect(estado.body.controlActivo).toBe(true);
    expect(estado.body.subcontratas[0].control.estado).toBe('no_conforme');
    expect(estado.body.trabajadores[0].control.estado).toBe('no_conforme');
    expect(estado.body.resumen.no_conforme).toBe(2);
  });

  it('obra sin control: no bloquea, pero el panel avisa', async () => {
    const { api, obra, trabajadorId } = await base();
    const asig = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(201);
    expect(asig.body.control.estado).toBe('no_conforme');
    const dup = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-02' })
      .expect(409);
    expect(dup.body.errorCode).toBe('ASIGNACION_OBRA_DUPLICADA');
    await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(201);
    const estado = await api()
      .get(`/laboral/obras/${obra.id}/estado?fecha=${FECHA}`)
      .expect(200);
    expect(estado.body.controlActivo).toBe(false);
    expect(estado.body.resumen.no_conforme).toBe(1);

    const fin = await api()
      .post(`/laboral/asignaciones/${asig.body.id}/finalizar`)
      .set('If-Match', ifMatch(1))
      .send({ fechaHasta: '2026-10-20' })
      .expect(200);
    expect(fin.body.estado).toBe('finalizada');
    const otra = await api()
      .post(`/laboral/asignaciones/${asig.body.id}/finalizar`)
      .send({ fechaHasta: '2026-10-21' })
      .expect(409);
    expect(otra.body.errorCode).toBe('ASIGNACION_OBRA_FINALIZADA');
  });

  it('visibilidad por getObrasAccesibles y segregación de permisos', async () => {
    const { admin, api, obra, trabajadorId } = await base();
    const ajena = await createProject(app, admin.accessToken);
    const usuarioObra = await createObraUser(app, admin.accessToken, [obra.id]);
    const obraApi = () => authed(app, usuarioObra.tokens.accessToken);

    await api()
      .post('/partes-diarios/personal')
      .send(parte(ajena.id, null))
      .expect(201);
    await obraApi().get(`/laboral/obras/${ajena.id}/estado`).expect(404);
    await obraApi().get(`/laboral/obras/${ajena.id}/asignaciones`).expect(404);
    const lista = await obraApi()
      .get(`/partes-diarios/personal?projectId=${ajena.id}`)
      .expect(200);
    expect(lista.body).toEqual([]);
    await obraApi()
      .post(`/laboral/obras/${ajena.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(404);

    // El personal de obra asigna en su obra, pero no habilita CAE ni activa el control
    await obraApi()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(201);
    await obraApi()
      .patch(`/laboral/obras/${obra.id}/control`)
      .set('If-Match', ifMatch(1))
      .send({ activo: true })
      .expect(403);
    await obraApi()
      .post(`/laboral/obras/${obra.id}/cae`)
      .send({
        proveedorId: randomUUID(),
        fechaDesde: '2026-09-01',
        fechaHasta: '2027-08-31',
      })
      .expect(403);
  });

  it('cadena de auditoría íntegra con antes/después', async () => {
    const { api, obra, trabajadorId } = await base();
    await prlCompleto(api, trabajadorId);
    const asig = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId, fechaDesde: '2026-10-01' })
      .expect(201);
    const p = await api()
      .post('/partes-diarios/personal')
      .send(parte(obra.id, trabajadorId))
      .expect(201);
    await api()
      .patch(`/partes-diarios/personal/${p.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ ordinaryHours: 7 })
      .expect(200);
    await api()
      .post(`/partes-diarios/personal/${p.body.id}/aprobar`)
      .expect(201);

    const auditParte = await api()
      .get(`/audit?entityType=parte_personal&entityId=${p.body.id}`)
      .expect(200);
    const acciones = auditParte.body
      .map((a: { action: string }) => a.action)
      .sort();
    expect(acciones).toEqual(['create', 'update', 'update']);
    const edicion = auditParte.body.find(
      (a: { action: string; oldData: { ordinaryHours?: string } | null }) =>
        a.action === 'update' && a.oldData?.ordinaryHours !== undefined,
    );
    expect(edicion.oldData.ordinaryHours).toBe('8.00');
    expect(edicion.newData.ordinaryHours).toBe('7.00');

    const auditAsig = await api()
      .get(`/audit?entityType=asignacion_obra&entityId=${asig.body.id}`)
      .expect(200);
    expect(auditAsig.body).toHaveLength(1);
    const auditPrl = await api()
      .get('/audit?entityType=requisito_prl')
      .expect(200);
    expect(auditPrl.body).toHaveLength(3);

    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});
