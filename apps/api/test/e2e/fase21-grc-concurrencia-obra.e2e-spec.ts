import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { companies, contacts, getDb } from '@erp/db';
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
 * Fase 21 — endurecimiento transversal GRC, concurrencia y auditoría de obra:
 * audit_log con antes/después en entidades documentales de obra, contacto y
 * documento de la misma empresa en contratos, @Roles explícitos y If-Match.
 */
describe('Fase 21 (integración) — GRC, concurrencia y auditoría de obra', () => {
  let app: INestApplication;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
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
    const obra = await createProject(app, admin.accessToken);
    const jefe = await createObraUser(app, admin.accessToken, [obra.id]);
    const obraApi = () => authed(app, jefe.tokens.accessToken);
    return { api, obra, obraApi };
  }

  const incidencia = (projectId: string) => ({
    projectId,
    fecha: '2026-11-20',
    puntoInspeccion: 'Acopio de ferralla',
    descripcion: 'Sin señalizar',
  });

  it('incidencias PRL: If-Match (428/409/200) y auditoría antes/después de alta, edición y baja', async () => {
    const { api, obra } = await escenario();
    const i = await api()
      .post('/incidencias-prl')
      .send(incidencia(obra.id))
      .expect(201);
    expect(i.body.version).toBe(1);

    const sin = await api()
      .patch(`/incidencias-prl/${i.body.id}`)
      .send({ estado: 'en_subsanacion' })
      .expect(428);
    expect(sin.body.errorCode).toBe('PRECONDITION_REQUIRED');
    const ok = await api()
      .patch(`/incidencias-prl/${i.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ estado: 'en_subsanacion' })
      .expect(200);
    expect(ok.body.version).toBe(2);
    const conflicto = await api()
      .patch(`/incidencias-prl/${i.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ estado: 'cerrada' })
      .expect(409);
    expect(conflicto.body.errorCode).toBe('VERSION_CONFLICT');
    expect(conflicto.headers['content-type']).toContain(
      'application/problem+json',
    );
    await api()
      .delete(`/incidencias-prl/${i.body.id}`)
      .set('If-Match', ifMatch(2))
      .expect(204);

    const audit = await api()
      .get(`/audit?entityType=incidencia_prl&entityId=${i.body.id}`)
      .expect(200);
    const porAccion = Object.fromEntries(
      audit.body.map((a: { action: string }) => [a.action, a]),
    );
    expect(Object.keys(porAccion).sort()).toEqual([
      'create',
      'delete',
      'update',
    ]);
    expect(porAccion.update.oldData.estado).toBe('abierta');
    expect(porAccion.update.newData.estado).toBe('en_subsanacion');
    expect(porAccion.update.meta.projectId).toBe(obra.id);
    expect(porAccion.delete.oldData.version).toBe(2);
  });

  it('actas: repasos con If-Match y auditoría; firmar solo dirección y auditado', async () => {
    const { api, obra, obraApi } = await escenario();
    const acta = await obraApi()
      .post('/actas-recepcion')
      .send({ projectId: obra.id, tipo: 'provisional', fecha: '2026-11-20' })
      .expect(201);
    const repaso = await obraApi()
      .post(`/actas-recepcion/${acta.body.id}/repasos`)
      .send({ descripcion: 'Sellado de juntas' })
      .expect(201);
    await obraApi()
      .patch(`/actas-recepcion/repasos/${repaso.body.id}`)
      .send({ estado: 'subsanado' })
      .expect(428);
    const sub = await obraApi()
      .patch(`/actas-recepcion/repasos/${repaso.body.id}`)
      .set('If-Match', ifMatch(repaso.body.version))
      .send({ estado: 'subsanado', fechaSubsanacion: '2026-11-21' })
      .expect(200);
    expect(sub.body.version).toBe(2);

    // Firmar es un acto contractual: el jefe de obra no puede
    await obraApi().post(`/actas-recepcion/${acta.body.id}/firmar`).expect(403);
    const firmada = await api()
      .post(`/actas-recepcion/${acta.body.id}/firmar`)
      .set('If-Match', ifMatch(acta.body.version))
      .expect(201);
    expect(firmada.body.estado).toBe('firmada_sin_reservas');
    expect(firmada.body.version).toBe(2);

    const auditRepaso = await api()
      .get(`/audit?entityType=acta_repaso&entityId=${repaso.body.id}`)
      .expect(200);
    const upd = auditRepaso.body.find(
      (a: { action: string }) => a.action === 'update',
    );
    expect(upd.oldData.estado).toBe('pendiente');
    expect(upd.newData.estado).toBe('subsanado');
    const auditActa = await api()
      .get(`/audit?entityType=acta_recepcion&entityId=${acta.body.id}`)
      .expect(200);
    expect(
      auditActa.body.some(
        (a: { meta: { operacion?: string } | null }) =>
          a.meta?.operacion === 'firmar',
      ),
    ).toBe(true);
    await obraApi()
      .delete(`/actas-recepcion/${acta.body.id}`)
      .set('If-Match', ifMatch(2))
      .expect(403);
  });

  it('contratos de obra: contacto y documento de la empresa, roles y auditoría', async () => {
    const { api, obra, obraApi } = await escenario();
    // Contacto de otra sociedad (creada como dependiente para no alterar la
    // empresa por defecto del registro).
    const db = getDb();
    const [otra] = await db
      .insert(companies)
      .values({
        name: 'Otra Sociedad SL',
        taxId: `B${Date.now().toString().slice(-8)}`,
        createdByCompanyId: companyId,
      })
      .returning();
    const [ajeno] = await db
      .insert(contacts)
      .values({ companyId: otra.id, kind: 'proveedor', legalName: 'Ajeno SA' })
      .returning();
    const contacto = await api()
      .post('/contacts')
      .send({ kind: 'proveedor', legalName: 'Estructuras Sur SL' })
      .expect(201);
    const cuerpo = (contactId: string, documentId?: string) => ({
      projectId: obra.id,
      contactId,
      tipo: 'subcontrata',
      importe: 120000,
      ...(documentId ? { documentId } : {}),
    });

    const r1 = await api()
      .post('/contratos-obra')
      .send(cuerpo(ajeno.id))
      .expect(422);
    expect(r1.body.errorCode).toBe('CONTRATO_OBRA_CONTACTO_AJENO');
    const r2 = await api()
      .post('/contratos-obra')
      .send(cuerpo(contacto.body.id, randomUUID()))
      .expect(422);
    expect(r2.body.errorCode).toBe('CONTRATO_OBRA_DOCUMENTO_AJENO');

    // El jefe de obra consulta, pero no contrata
    await obraApi()
      .post('/contratos-obra')
      .send(cuerpo(contacto.body.id))
      .expect(403);
    const c = await api()
      .post('/contratos-obra')
      .send(cuerpo(contacto.body.id))
      .expect(201);
    const visto = await obraApi()
      .get(`/contratos-obra/${c.body.id}`)
      .expect(200);
    expect(visto.body.version).toBe(1);

    await api()
      .patch(`/contratos-obra/${c.body.id}`)
      .send({ importe: 125000 })
      .expect(428);
    const upd = await api()
      .patch(`/contratos-obra/${c.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ importe: 125000 })
      .expect(200);
    expect(upd.body.importe).toBe(125000);
    const audit = await api()
      .get(`/audit?entityType=contrato_obra&entityId=${c.body.id}`)
      .expect(200);
    const u = audit.body.find((a: { action: string }) => a.action === 'update');
    expect(u.oldData.importe).toBe('120000.00');
    expect(u.newData.importe).toBe('125000.00');
  });

  it('permisos y firmas: If-Match obligatorio, auditoría y cancelación versionada', async () => {
    const { api, obra, obraApi } = await escenario();
    const p = await obraApi()
      .post('/permisos')
      .send({
        projectId: obra.id,
        tipo: 'licencia_obra',
        organismoPublico: 'Ayuntamiento',
        fechaSolicitud: '2026-11-01',
      })
      .expect(201);
    await obraApi()
      .patch(`/permisos/${p.body.id}`)
      .send({ status: 'concedido' })
      .expect(428);
    await obraApi()
      .patch(`/permisos/${p.body.id}`)
      .set('If-Match', ifMatch(1))
      .send({ status: 'concedido', fechaResolucion: '2026-11-10' })
      .expect(200);
    await obraApi()
      .delete(`/permisos/${p.body.id}`)
      .set('If-Match', ifMatch(2))
      .expect(403);
    const audit = await api()
      .get(`/audit?entityType=permiso_publico&entityId=${p.body.id}`)
      .expect(200);
    expect(audit.body).toHaveLength(2);

    const solicitud = await api()
      .post('/e-signature/requests')
      .send({
        projectId: obra.id,
        entityTipo: 'otro',
        entityId: randomUUID(),
        titulo: 'Conformidad',
        firmantes: [{ nombre: 'Ana' }],
      })
      .expect(201);
    expect(solicitud.body.version).toBe(1);
    await api()
      .patch(`/e-signature/requests/${solicitud.body.id}/cancelar`)
      .expect(428);
    const cancelada = await api()
      .patch(`/e-signature/requests/${solicitud.body.id}/cancelar`)
      .set('If-Match', ifMatch(1))
      .expect(200);
    expect(cancelada.body.estado).toBe('cancelada');
    expect(cancelada.body.version).toBe(2);
    const auditFirma = await api()
      .get(`/audit?entityType=signature_request&entityId=${solicitud.body.id}`)
      .expect(200);
    expect(
      auditFirma.body.some(
        (a: { meta: { operacion?: string } | null }) =>
          a.meta?.operacion === 'cancelar',
      ),
    ).toBe(true);
  });

  it('@Roles: el jefe de obra no muta maestros económicos (proveedores, homologación, equipos, tesorería)', async () => {
    const { obraApi } = await escenario();
    await obraApi()
      .post('/proveedores')
      .send({ razonSocial: 'X', cifNif: 'B11111111' })
      .expect(403);
    await obraApi().post('/equipos').send({ nombre: 'Grúa' }).expect(403);
    await obraApi()
      .post(`/contacts/${randomUUID()}/cumplimiento/bloquear`)
      .send({ motivo: 'x' })
      .expect(403);
    await obraApi()
      .post(`/treasury/milestones/${randomUUID()}/pagar`)
      .expect(403);
    // Operativa propia sí: incidencias y trabajadores
    await obraApi()
      .post('/trabajadores')
      .send({ nombre: 'Peón', tipo: 'propio' })
      .expect(201);
    const sin = await obraApi()
      .post('/proveedores')
      .send({ razonSocial: 'X', cifNif: 'B22222222' })
      .expect(403);
    expect(sin.body.errorCode).toBe('PERMISSION_DENIED');
    expect(sin.headers['content-type']).toContain('application/problem+json');
  });
});
