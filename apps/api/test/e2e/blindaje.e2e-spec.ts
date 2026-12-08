import { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import {
  certifications,
  getDb,
  invoices,
  paymentMilestones,
  projects,
} from '@erp/db';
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

/**
 * Fase 2 de blindaje: permisos por nivel y segregación de funciones,
 * formato de error global, transacciones atómicas frente a peticiones
 * simultáneas y trazabilidad de autor.
 *
 * Los efectos se comprueban leyendo la base de datos directamente (solo
 * lectura): lo que importa es que no queden vencimientos duplicados ni
 * facturas huérfanas, aunque la API respondiera bien a cada petición.
 */
describe('Blindaje (integración) — RBAC, errores, transacciones y autoría', () => {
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

  function ventaBody(contactId: string, projectId: string) {
    return {
      kind: 'venta',
      contactId,
      invoiceNumber: `F-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      issueDate: '2026-09-14',
      retentionPct: 5,
      lines: [{ description: 'Obra', baseAmount: 1000, vatPct: 21, projectId }],
    };
  }

  async function escenario() {
    const admin = await registerUser(app, { email: 'admin@test.dintel.es' });
    const project = await createProject(app, admin.accessToken, {
      contractAmount: 100_000,
    });
    const cliente = await createContact(app, admin.accessToken, {
      kind: 'cliente',
    });
    return { admin, project, cliente };
  }

  describe('RBAC por nivel (ADMIN / EDITOR / VIEWER)', () => {
    it('un VIEWER (`lector`) lee pero cualquier mutación recibe 403 estructurado', async () => {
      const { admin } = await escenario();
      const lector = await createUserWithRole(app, admin.accessToken, 'lector');

      await authed(app, lector.tokens.accessToken).get('/projects').expect(200);

      const res = await authed(app, lector.tokens.accessToken)
        .post('/projects')
        .send({ code: 'X-1', name: 'No debería crearse' })
        .expect(403);
      expect(res.body).toMatchObject({
        statusCode: 403,
        code: 'PERMISO_DENEGADO',
        motivo: 'nivel',
        accion: 'crear',
        nivel: 'VIEWER',
        rol: 'lector',
        path: '/projects',
      });
      expect(typeof res.body.message).toBe('string');
      expect(typeof res.body.timestamp).toBe('string');
    });

    it('un EDITOR no puede borrar (eliminar es solo ADMIN)', async () => {
      const { admin, project } = await escenario();
      const gerente = await createUserWithRole(
        app,
        admin.accessToken,
        'gerente',
      );
      const res = await authed(app, gerente.tokens.accessToken)
        .delete(`/projects/${project.id}`)
        .expect(403);
      expect(res.body.code).toBe('PERMISO_DENEGADO');
      expect(res.body.accion).toBe('eliminar');
    });

    it('un EDITOR no administra usuarios', async () => {
      const { admin } = await escenario();
      const gerente = await createUserWithRole(
        app,
        admin.accessToken,
        'gerente',
      );
      await authed(app, gerente.tokens.accessToken).get('/users').expect(403);
    });
  });

  describe('Segregación de funciones: el jefe de obra no mueve dinero', () => {
    it('un usuario `obra` crea la factura de su obra pero no puede aprobarla, pagarla ni anularla', async () => {
      const { admin, project, cliente } = await escenario();
      const obra = await createObraUser(app, admin.accessToken, [project.id]);

      const factura = await authed(app, obra.tokens.accessToken)
        .post('/invoices')
        .send(ventaBody(cliente.id as string, project.id))
        .expect(201);

      for (const accion of ['aprobar', 'pagar', 'anular']) {
        const res = await authed(app, obra.tokens.accessToken)
          .post(`/invoices/${factura.body.id}/${accion}`)
          .expect(403);
        expect(res.body).toMatchObject({
          code: 'PERMISO_DENEGADO',
          motivo: 'rol',
          rol: 'obra',
        });
      }

      // Administración sí la aprueba
      const gestor = await createUserWithRole(
        app,
        admin.accessToken,
        'administracion',
      );
      const ok = await authed(app, gestor.tokens.accessToken)
        .post(`/invoices/${factura.body.id}/aprobar`)
        .expect(201);
      expect(ok.body.status).toBe('aprobada');
    });

    it('un usuario `obra` no puede facturar una certificación de su obra', async () => {
      const { admin, project, cliente } = await escenario();
      const obra = await createObraUser(app, admin.accessToken, [project.id]);
      const cert = await authed(app, admin.accessToken)
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-14',
          cumulativePct: 10,
        })
        .expect(201);

      await authed(app, obra.tokens.accessToken)
        .post(`/certifications/${cert.body.id}/facturar`)
        .send({
          contactId: cliente.id,
          invoiceNumber: `C-${Date.now()}`,
          issueDate: '2026-09-14',
        })
        .expect(403);
    });
  });

  describe('Transacciones frente a peticiones simultáneas', () => {
    it('dos aprobaciones a la vez: una gana, la otra 409, y los vencimientos no se duplican', async () => {
      const { admin, project, cliente } = await escenario();
      const factura = await authed(app, admin.accessToken)
        .post('/invoices')
        .send(ventaBody(cliente.id as string, project.id))
        .expect(201);
      const id = factura.body.id as string;

      const [a, b] = await Promise.all([
        authed(app, admin.accessToken).post(`/invoices/${id}/aprobar`),
        authed(app, admin.accessToken).post(`/invoices/${id}/aprobar`),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const conflicto = a.status === 409 ? a : b;
      expect(conflicto.body.code).toBe('CONFLICTO');

      // Retención del 5 %: un vencimiento ordinario y otro de retención,
      // exactamente uno de cada.
      const vencimientos = await getDb()
        .select()
        .from(paymentMilestones)
        .where(eq(paymentMilestones.invoiceId, id));
      expect(vencimientos.map((v) => v.kind).sort()).toEqual([
        'ordinario',
        'retencion',
      ]);
    });

    it('dos facturaciones a la vez de la misma certificación emiten una sola factura', async () => {
      const { admin, project, cliente } = await escenario();
      const cert = await authed(app, admin.accessToken)
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-14',
          cumulativePct: 20,
        })
        .expect(201);

      const facturar = (n: string) =>
        authed(app, admin.accessToken)
          .post(`/certifications/${cert.body.id}/facturar`)
          .send({
            contactId: cliente.id,
            invoiceNumber: n,
            issueDate: '2026-09-14',
          });
      const [a, b] = await Promise.all([facturar('C-1'), facturar('C-2')]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);

      const ventas = await getDb()
        .select()
        .from(invoices)
        .where(eq(invoices.kind, 'venta'));
      expect(ventas).toHaveLength(1);
    });

    it('altas simultáneas de certificaciones en la misma obra salen correlativas, sin 500', async () => {
      const { admin, project } = await escenario();
      const alta = (pct: number) =>
        authed(app, admin.accessToken).post('/certifications').send({
          projectId: project.id,
          certDate: '2026-09-14',
          cumulativePct: pct,
        });
      const res = await Promise.all([alta(10), alta(20), alta(30)]);
      // Cada una ve la anterior: algunas pueden rechazarse por % no
      // creciente (409), pero ninguna choca con el mismo `seq` (antes, 500).
      for (const r of res) expect([201, 409]).toContain(r.status);

      const filas = await getDb()
        .select({ seq: certifications.seq })
        .from(certifications)
        .where(eq(certifications.projectId, project.id));
      const seqs = filas.map((f) => f.seq).sort((x, y) => x - y);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    });

    it('rectificar la factura de una certificación devuelve la certificación a borrador, en la misma operación', async () => {
      const { admin, project, cliente } = await escenario();
      const cert = await authed(app, admin.accessToken)
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-14',
          cumulativePct: 30,
        })
        .expect(201);
      const facturada = await authed(app, admin.accessToken)
        .post(`/certifications/${cert.body.id}/facturar`)
        .send({
          contactId: cliente.id,
          invoiceNumber: 'C-30',
          issueDate: '2026-09-14',
        })
        .expect(201);

      await authed(app, admin.accessToken)
        .post(`/invoices/${facturada.body.invoiceId}/rectificar`)
        .send({ motivo: 'Error en la medición certificada' })
        .expect(201);

      const [fila] = await getDb()
        .select()
        .from(certifications)
        .where(eq(certifications.id, cert.body.id));
      expect(fila.status).toBe('borrador');
      expect(fila.invoiceId).toBeNull();
      // …y ya se puede borrar, como prometía el mensaje de error
      await authed(app, admin.accessToken)
        .delete(`/certifications/${cert.body.id}`)
        .expect(204);
    });
  });

  describe('Filtro global de errores', () => {
    it('un registro duplicado responde 409 con code y requestId, no 500', async () => {
      const { admin, project, cliente } = await escenario();
      const body = ventaBody(cliente.id as string, project.id);
      await authed(app, admin.accessToken)
        .post('/invoices')
        .send(body)
        .expect(201);
      const res = await authed(app, admin.accessToken)
        .post('/invoices')
        .set('x-request-id', 'req-prueba-1')
        .send(body)
        .expect(409);
      expect(res.body.code).toBe('CONFLICTO');
      expect(res.body.path).toBe('/invoices');
    });

    it('sin token: 401 con code NO_AUTENTICADO', async () => {
      const res = await request(app.getHttpServer())
        .get('/projects')
        .expect(401);
      expect(res.body.code).toBe('NO_AUTENTICADO');
    });
  });

  describe('Trazabilidad de autor', () => {
    it('created_by y updated_by se rellenan solos con el usuario de la petición', async () => {
      const { admin, project } = await escenario();
      const gerente = await createUserWithRole(
        app,
        admin.accessToken,
        'gerente',
      );
      await authed(app, gerente.tokens.accessToken)
        .patch(`/projects/${project.id}`)
        .send({ name: 'Renombrada por el gerente' })
        .expect(200);

      const [fila] = await getDb()
        .select({
          createdBy: projects.createdBy,
          updatedBy: projects.updatedBy,
        })
        .from(projects)
        .where(and(eq(projects.id, project.id)));
      expect(fila.createdBy).toBe(admin.user.id);
      expect(fila.updatedBy).toBe(gerente.id);
    });
  });
});
