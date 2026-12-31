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
 * Fase 27 — partes de personal conectados con coste/analítica y con las
 * certificaciones de subcontrata (sin duplicar importes), bloqueo PRL/CAE
 * configurable con alertas trazables y visibilidad por obra.
 */
describe('Fase 27 (integración) — gestión laboral, PRL/CAE y subcontratas', () => {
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

  type Api = () => ReturnType<typeof authed>;
  const OCT = { desde: '2026-10-01', hasta: '2026-10-28' };

  async function escenario(opciones: { cae?: boolean } = {}) {
    const admin = await registerUser(app);
    const api: Api = () => authed(app, admin.accessToken);
    const obra = await createProject(app, admin.accessToken);
    const prov = (
      await api()
        .post('/proveedores')
        .send({
          razonSocial: 'Encofrados Levante SL',
          cifNif: `B${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
          tipo: 'subcontrata',
        })
        .expect(201)
    ).body as { id: string };
    const contrato = (
      await api()
        .post(`/proveedores/${prov.id}/contratos`)
        .send({
          proveedorId: prov.id,
          proyectoId: obra.id,
          numeroContrato: `SUB-${randomUUID().slice(0, 6)}`,
          fechaInicio: '2026-09-01',
          fechaFinPrevista: '2027-03-31',
          importeTotal: 100_000,
          retencionGarantiaPct: 5,
        })
        .expect(201)
    ).body as { id: string };
    await api()
      .patch(`/proveedores/contratos/${contrato.id}`)
      .send({ status: 'activo' })
      .expect(200);
    if (opciones.cae) await caeCompleta(api, obra.id, prov.id);
    const propio = (
      await api()
        .post('/trabajadores')
        .send({ nombre: 'Ana Ruiz', tipo: 'propio' })
        .expect(201)
    ).body as { id: string };
    const sub = (
      await api()
        .post('/trabajadores')
        .send({
          nombre: 'Luis Gil',
          tipo: 'subcontratado',
          proveedorId: prov.id,
        })
        .expect(201)
    ).body as { id: string };
    return { admin, api, obra, prov, contrato, propio, sub };
  }

  async function caeCompleta(
    api: Api,
    projectId: string,
    proveedorId: string,
    tipos = ['plan_seguridad', 'seguro_rc', 'certificado_ss'],
  ) {
    await api()
      .post(`/laboral/obras/${projectId}/cae`)
      .send({ proveedorId, fechaDesde: '2026-09-01', fechaHasta: '2027-08-31' })
      .expect(201);
    await documentosEmpresa(api, proveedorId, tipos);
  }

  async function documentosEmpresa(
    api: Api,
    proveedorId: string,
    tipos: string[],
  ) {
    for (const docType of tipos) {
      await api()
        .post(`/proveedores/${proveedorId}/documentos-prl`)
        .send({
          docType,
          numeroExpediente: `${docType}-${randomUUID().slice(0, 4)}`,
          fechaEmision: '2026-01-01',
          fechaVencimiento: '2027-12-31',
        })
        .expect(201);
    }
  }

  async function parte(
    api: Api,
    projectId: string,
    trabajadorId: string | null,
    extra: Record<string, unknown> = {},
    status = 201,
  ) {
    return api()
      .post('/partes-diarios/personal')
      .send({
        projectId,
        workerName: 'Operario',
        ...(trabajadorId ? { trabajadorId } : {}),
        workDate: '2026-10-15',
        ordinaryHours: 8,
        overtimeHours: 0,
        ordinaryRate: 20,
        overtimeRate: 0,
        ...extra,
      })
      .expect(status);
  }

  async function aprobarParte(api: Api, p: { id: string; version: number }) {
    return (
      await api()
        .post(`/partes-diarios/personal/${p.id}/aprobar`)
        .set('If-Match', ifMatch(p.version))
        .expect(201)
    ).body;
  }

  async function certificar(api: Api, contratoId: string, importe: number) {
    return (
      await api()
        .post(`/subcontratas/contratos/${contratoId}/certificaciones`)
        .send({
          fecha: '2026-10-28',
          periodoDesde: OCT.desde,
          periodoHasta: OCT.hasta,
          importeOrigen: importe,
        })
        .expect(201)
    ).body as { id: string; version: number };
  }

  async function configurar(api: Api, body: object, status = 200) {
    const actual = (await api().get('/laboral/configuracion').expect(200))
      .body as { version: number };
    const req = api().patch('/laboral/configuracion');
    if (Number.isInteger(actual.version) && actual.version > 0)
      req.set('If-Match', ifMatch(actual.version));
    return (await req.send(body).expect(status)).body;
  }

  it('el parte de subcontrata con contrato no suma al coste de la obra; la certificación vincula sus horas y la anulación las libera', async () => {
    const { api, obra, contrato, propio, sub } = await escenario({ cae: true });
    const p1 = (await parte(api, obra.id, propio.id)).body;
    const p2 = (await parte(api, obra.id, sub.id, { ordinaryRate: 25 })).body;
    expect(p2.imputacionCoste).toBe('certificacion_subcontrata');
    await parte(api, obra.id, sub.id, {
      workDate: '2026-10-16',
      ordinaryHours: 4,
      ordinaryRate: 25,
    });
    await aprobarParte(api, p1);
    const p2Aprobado = await aprobarParte(api, p2);
    expect(p2Aprobado).toMatchObject({
      imputacionCoste: 'certificacion_subcontrata',
      certSubcontrataId: null,
    });

    const imp = (
      await api()
        .get(
          `/laboral/obras/${obra.id}/imputacion?desde=${OCT.desde}&hasta=${OCT.hasta}`,
        )
        .expect(200)
    ).body;
    expect(imp).toMatchObject({
      aprobado: { partes: 2, horas: 16, coste: 360 },
      pendiente: { partes: 1, horas: 4, coste: 100 },
      propio: { aprobado: { partes: 1, coste: 160 } },
      subcontrata: {
        aprobado: { partes: 1, horas: 8, coste: 200 },
        pendiente: { partes: 1, horas: 4 },
      },
      costeImputableObra: 160,
      costeCubiertoCertificacion: 200,
    });
    expect(imp.porSubcontrata[0]).toMatchObject({
      horasAprobadas: 8,
      horasPendientes: 4,
      horasVinculadas: 0,
    });

    // AC de la obra: solo el parte propio aprobado (sin duplicar con la certificación).
    const coste = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    expect(coste.acBreakdown.partesPersonal).toBe(160);
    expect(coste.partesPendientes).toMatchObject({
      partesPersonal: 0,
      numPartesPersonal: 0,
    });

    const cert = await certificar(api, contrato.id, 3_000);
    const borrador = (
      await api()
        .get(`/subcontratas/certificaciones/${cert.id}/actividad-laboral`)
        .expect(200)
    ).body;
    expect(borrador).toMatchObject({
      estadoCertificacion: 'borrador',
      partesCandidatos: 1,
      partesVinculados: 0,
      horasAprobadas: 8,
      horasPendientes: 4,
      partesPendientes: 1,
      costeInformativo: 200,
      importePeriodo: 3000,
      precioHoraImplicito: 375,
      modoControl: 'ninguno',
    });
    expect(borrador.avisos.map((a: { codigo: string }) => a.codigo)).toEqual([
      'CERT_PARTES_PENDIENTES',
    ]);

    const aprobada = (
      await api()
        .post(`/subcontratas/certificaciones/${cert.id}/aprobar`)
        .set('If-Match', ifMatch(cert.version))
        .set('Idempotency-Key', randomUUID())
        .expect(201)
    ).body;
    const tras = (
      await api()
        .get(`/subcontratas/certificaciones/${cert.id}/actividad-laboral`)
        .expect(200)
    ).body;
    expect(tras).toMatchObject({ partesVinculados: 1, horasAprobadas: 8 });
    const lista = (
      await api()
        .get(`/partes-diarios/personal?projectId=${obra.id}`)
        .expect(200)
    ).body as {
      id: string;
      certSubcontrataId: string | null;
      version: number;
    }[];
    const vinculado = lista.find((p) => p.id === p2.id)!;
    expect(vinculado.certSubcontrataId).toBe(cert.id);
    expect(vinculado.version).toBe(p2Aprobado.version + 1);
    // Vincular no cambia el coste de la obra.
    expect(
      (await api().get(`/projects/${obra.id}/cost-control`).expect(200)).body
        .acBreakdown.partesPersonal,
    ).toBe(160);

    await api()
      .post(`/subcontratas/certificaciones/${cert.id}/anular`)
      .set('If-Match', ifMatch(aprobada.version))
      .send({ motivo: 'Medición errónea' })
      .expect(201);
    const despues = (
      await api()
        .get(`/partes-diarios/personal?projectId=${obra.id}`)
        .expect(200)
    ).body as { id: string; certSubcontrataId: string | null }[];
    expect(despues.find((p) => p.id === p2.id)!.certSubcontrataId).toBeNull();

    const audit = (
      await api()
        .get(`/audit?entityType=parte_personal&entityId=${p2.id}`)
        .expect(200)
    ).body;
    const items = (audit.items ?? audit) as {
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
    expect(
      items.some(
        (i) =>
          i.oldData?.certSubcontrataId === null &&
          i.newData?.certSubcontrataId === cert.id,
      ),
    ).toBe(true);
    expect(
      items.some(
        (i) =>
          i.oldData?.certSubcontrataId === cert.id &&
          i.newData?.certSubcontrataId === null,
      ),
    ).toBe(true);
    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });

  it('certificar sin CAE: bloqueo configurable con RFC 7807 y alerta trazable; en modo aviso se permite y la alerta se revisa con If-Match', async () => {
    const { api, admin, obra, contrato } = await escenario();
    const ini = (await api().get('/laboral/configuracion').expect(200)).body;
    expect(ini).toMatchObject({ modoCertificaciones: 'obra', version: 0 });

    const obraUser = await createObraUser(app, admin.accessToken, [obra.id]);
    const r403 = await authed(app, obraUser.tokens.accessToken)
      .patch('/laboral/configuracion')
      .send({ modoCertificaciones: 'bloqueo' })
      .expect(403);
    expect(r403.body.errorCode).toBe('PERMISSION_DENIED');

    const v1 = await configurar(api, { modoCertificaciones: 'bloqueo' });
    expect(v1).toMatchObject({ modoCertificaciones: 'bloqueo', version: 1 });
    const stale = await api()
      .patch('/laboral/configuracion')
      .set('If-Match', ifMatch(7))
      .send({ modoPartes: 'aviso' })
      .expect(409);
    expect(stale.body.errorCode).toBe('VERSION_CONFLICT');

    const cert = await certificar(api, contrato.id, 2_000);
    const bloq = await api()
      .post(`/subcontratas/certificaciones/${cert.id}/aprobar`)
      .set('If-Match', ifMatch(cert.version))
      .expect(422);
    expect(bloq.body.errorCode).toBe('CERT_SUBCONTRATA_PRL_CAE_NO_CONFORME');
    expect(bloq.headers['content-type']).toContain('application/problem+json');
    expect(bloq.headers['x-request-id']).toEqual(expect.any(String));
    const sigue = (
      await api().get(`/subcontratas/certificaciones/${cert.id}`).expect(200)
    ).body;
    expect(sigue.status).toBe('borrador');

    let alertas = (
      await api()
        .get('/laboral/alertas?accion=certificacion_subcontrata')
        .expect(200)
    ).body;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({
      entidadId: cert.id,
      modo: 'bloqueo',
      resultado: 'bloqueado',
      estado: 'abierta',
      fecha: OCT.hasta,
    });
    expect(
      alertas[0].incidencias.map((i: { codigo: string }) => i.codigo),
    ).toContain('CAE_SIN_HABILITACION');

    await configurar(api, { modoCertificaciones: 'aviso' });
    await api()
      .post(`/subcontratas/certificaciones/${cert.id}/aprobar`)
      .set('If-Match', ifMatch(cert.version))
      .expect(201);
    alertas = (
      await api()
        .get('/laboral/alertas?accion=certificacion_subcontrata')
        .expect(200)
    ).body;
    expect(alertas.map((a: { resultado: string }) => a.resultado)).toEqual([
      'permitido_con_aviso',
      'bloqueado',
    ]);

    const alerta = alertas[0] as { id: string; version: number };
    const sinNota = await api()
      .post(`/laboral/alertas/${alerta.id}/revisar`)
      .send({})
      .expect(400);
    expect(sinNota.body.errorCode).toBe('VALIDATION_ERROR');
    await api()
      .post(`/laboral/alertas/${alerta.id}/revisar`)
      .set('If-Match', ifMatch(alerta.version + 5))
      .send({ nota: 'TC2 pedido' })
      .expect(409);
    const clave = randomUUID();
    const rev = await api()
      .post(`/laboral/alertas/${alerta.id}/revisar`)
      .set('If-Match', ifMatch(alerta.version))
      .set('Idempotency-Key', clave)
      .send({ nota: 'Documentación solicitada a la subcontrata' })
      .expect(200);
    expect(rev.body).toMatchObject({ estado: 'revisada', version: 2 });
    const replay = await api()
      .post(`/laboral/alertas/${alerta.id}/revisar`)
      .set('If-Match', ifMatch(alerta.version))
      .set('Idempotency-Key', clave)
      .send({ nota: 'Documentación solicitada a la subcontrata' })
      .expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const otra = await api()
      .post(`/laboral/alertas/${alerta.id}/revisar`)
      .send({ nota: 'otra vez' })
      .expect(409);
    expect(otra.body.errorCode).toBe('PRL_CAE_ALERTA_YA_REVISADA');

    const audit = (
      await api().get('/audit?entityType=prl_cae_configuracion').expect(200)
    ).body;
    const cambios = (audit.items ?? audit) as {
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
    expect(
      cambios.some(
        (c) =>
          c.oldData?.modoCertificaciones === 'bloqueo' &&
          c.newData?.modoCertificaciones === 'aviso',
      ),
    ).toBe(true);
    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });

  it('imputar horas: bloqueo global con alerta del intento, aviso con la alerta del parte y TC1/TC2 exigibles', async () => {
    const { api, obra, prov, propio, sub } = await escenario();
    await configurar(api, { modoPartes: 'bloqueo', exigirTc: true });

    const sinFicha = await parte(api, obra.id, null, {}, 422);
    expect(sinFicha.body.errorCode).toBe('PARTE_TRABAJADOR_REQUERIDO');
    const sinAsignar = await parte(api, obra.id, propio.id, {}, 422);
    expect(sinAsignar.body.errorCode).toBe('TRABAJADOR_NO_ASIGNADO_OBRA');
    expect(sinAsignar.body.bloqueos).toEqual(expect.any(Array));
    const bloqueadas = (
      await api().get('/laboral/alertas?accion=parte_personal').expect(200)
    ).body as {
      resultado: string;
      entidadId: string | null;
      incidencias: { codigo: string }[];
    }[];
    expect(bloqueadas).toHaveLength(2);
    expect(bloqueadas.every((a) => a.resultado === 'bloqueado')).toBe(true);
    expect(bloqueadas.every((a) => a.entidadId === null)).toBe(true);
    expect(
      bloqueadas.flatMap((a) => a.incidencias.map((i) => i.codigo)),
    ).toEqual(
      expect.arrayContaining(['TRABAJADOR_NO_ASIGNADO_OBRA', 'PRL_FALTANTE']),
    );
    // Nada se imputó.
    expect(
      (await api().get(`/partes-diarios/personal?projectId=${obra.id}`)).body,
    ).toHaveLength(0);

    await configurar(api, { modoPartes: 'aviso' });
    const conAviso = (await parte(api, obra.id, propio.id)).body;
    const avisos = (
      await api()
        .get(`/laboral/alertas?accion=parte_personal&projectId=${obra.id}`)
        .expect(200)
    ).body;
    expect(avisos[0]).toMatchObject({
      entidadId: conAviso.id,
      resultado: 'permitido_con_aviso',
      modo: 'aviso',
      trabajadorId: propio.id,
    });

    // TC1/TC2: con la CAE y los 3 documentos clásicos sigue no conforme.
    await caeCompleta(api, obra.id, prov.id);
    await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId: sub.id, fechaDesde: '2026-10-01' })
      .expect(201);
    const est = (
      await api()
        .get(`/laboral/obras/${obra.id}/estado?fecha=2026-10-15`)
        .expect(200)
    ).body;
    const s = est.subcontratas.find(
      (x: { proveedorId: string }) => x.proveedorId === prov.id,
    );
    expect(s.control.estado).toBe('no_conforme');
    expect(
      s.control.bloqueos.map((b: { mensaje: string }) => b.mensaje).join(),
    ).toContain('tc1');
    await documentosEmpresa(api, prov.id, ['tc1', 'tc2']);
    const est2 = (
      await api()
        .get(`/laboral/obras/${obra.id}/estado?fecha=2026-10-15`)
        .expect(200)
    ).body;
    expect(
      est2.subcontratas.find(
        (x: { proveedorId: string }) => x.proveedorId === prov.id,
      ).control.bloqueos,
    ).toEqual([]);
  });

  it('asignar personal en modo bloqueo exige PRL; la visibilidad respeta las obras accesibles', async () => {
    const { api, admin, obra, propio, contrato } = await escenario({
      cae: true,
    });
    await configurar(api, { modoAsignaciones: 'bloqueo' });
    const asig = await api()
      .post(`/laboral/obras/${obra.id}/asignaciones`)
      .send({ trabajadorId: propio.id, fechaDesde: '2026-10-01' })
      .expect(422);
    expect(asig.body.errorCode).toBe('PRL_DOCUMENTACION_NO_CONFORME');
    const alertas = (
      await api().get('/laboral/alertas?accion=asignacion').expect(200)
    ).body;
    expect(alertas).toHaveLength(1);

    const cert = await certificar(api, contrato.id, 1_000);
    const ajeno = await createObraUser(app, admin.accessToken, []);
    const A = () => authed(app, ajeno.tokens.accessToken);
    expect((await A().get('/laboral/alertas').expect(200)).body).toEqual([]);
    const imp = await A()
      .get(`/laboral/obras/${obra.id}/imputacion`)
      .expect(404);
    expect(imp.body.errorCode).toBe('PROJECT_NOT_FOUND');
    await A()
      .get(`/subcontratas/certificaciones/${cert.id}/actividad-laboral`)
      .expect(404);
    await A()
      .post(`/laboral/alertas/${alertas[0].id}/revisar`)
      .send({ nota: 'x' })
      .expect(403);

    const propia = await createObraUser(app, admin.accessToken, [obra.id]);
    const B = () => authed(app, propia.tokens.accessToken);
    expect((await B().get('/laboral/alertas').expect(200)).body).toHaveLength(
      1,
    );
    await B().get(`/laboral/obras/${obra.id}/imputacion`).expect(200);
    await B()
      .get(`/subcontratas/certificaciones/${cert.id}/actividad-laboral`)
      .expect(200);
  });
});
