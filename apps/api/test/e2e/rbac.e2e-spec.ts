import { INestApplication } from '@nestjs/common';
import {
  addBudgetItem,
  authed,
  createBudget,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Matriz de acciones del `RolesGuard` (niveles ADMIN / EDITOR / VIEWER de
 * `@erp/shared` → `rbac.ts`): `admin` es ADMIN, `gerente` es EDITOR y
 * `lector` es VIEWER.
 */
describe('RBAC (integración) — perfiles ADMIN / EDITOR / VIEWER', () => {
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

  async function perfiles() {
    const admin = await registerUser(app);
    const editor = await createUserWithRole(app, admin.accessToken, 'gerente');
    const lector = await createUserWithRole(app, admin.accessToken, 'lector');
    return {
      admin: authed(app, admin.accessToken),
      adminToken: admin.accessToken,
      editor: authed(app, editor.tokens.accessToken),
      editorToken: editor.tokens.accessToken,
      lector: authed(app, lector.tokens.accessToken),
    };
  }

  describe('VIEWER (lector)', () => {
    it('lee listados y detalles', async () => {
      const { adminToken, lector } = await perfiles();
      const project = await createProject(app, adminToken);

      const list = (await lector.get('/projects').expect(200)).body as {
        id: string;
      }[];
      expect(list.map((p) => p.id)).toContain(project.id);
      await lector.get(`/projects/${project.id}`).expect(200);
    });

    it('lee también rutas limitadas a gerencia por `@Roles` (lee como un gerente)', async () => {
      const { lector } = await perfiles();
      // `@Roles('admin', 'gerente', 'administracion')` en el GET.
      await lector.get('/investment-accounts').expect(200);
    });

    it('no puede crear, editar ni borrar: 403 con mensaje claro', async () => {
      const { adminToken, lector } = await perfiles();
      const project = await createProject(app, adminToken);

      const res = await lector
        .post('/projects')
        .send({ code: 'X-1', name: 'No', contractAmount: 1 })
        .expect(403);
      expect((res.body as { message: string }).message).toMatch(
        /Lector.*crear/,
      );

      await lector
        .patch(`/projects/${project.id}`)
        .send({ name: 'Renombrada' })
        .expect(403);
      await lector.delete(`/projects/${project.id}`).expect(403);
    });

    it('no puede escribir aunque el endpoint no tenga `@Roles`', async () => {
      const { lector } = await perfiles();
      // `POST /contacts` no lleva `@Roles`: solo lo frena la matriz de acciones.
      await lector
        .post('/contacts')
        .send({ kind: 'proveedor', name: 'Proveedor' })
        .expect(403);
    });

    it('sí puede las acciones personales marcadas como lectura', async () => {
      const { lector } = await perfiles();
      await lector
        .post('/alerts/notifications/marcar-todas-leidas')
        .expect(204);
    });
  });

  describe('EDITOR (gerente)', () => {
    it('crea y edita registros operativos', async () => {
      const { editor, editorToken } = await perfiles();
      const project = await createProject(app, editorToken);
      await editor
        .patch(`/projects/${project.id}`)
        .send({ name: 'Renombrada' })
        .expect(200);
    });

    it('no puede borrar registros críticos', async () => {
      const { editor, editorToken } = await perfiles();
      const project = await createProject(app, editorToken);
      const res = await editor.delete(`/projects/${project.id}`).expect(403);
      expect((res.body as { message: string }).message).toMatch(
        /Editor.*eliminar/,
      );
    });

    it('sí puede quitar una partida de un presupuesto (`@Accion("editar")`)', async () => {
      const { editor, editorToken } = await perfiles();
      const project = await createProject(app, editorToken);
      const budget = await createBudget(app, editorToken, project.id);
      const item = await addBudgetItem(app, editorToken, budget.id);
      await editor.delete(`/budget-items/${item.id}`).expect(204);
    });

    it('no administra: usuarios, auditoría y reglas de alerta son solo de ADMIN', async () => {
      const { editor } = await perfiles();
      await editor.get('/users').expect(403);
      await editor
        .post('/users')
        .send({
          email: 'nuevo@test.dintel.es',
          password: 'Test1234!',
          fullName: 'Nuevo',
          role: 'admin',
        })
        .expect(403);
      await editor.get('/audit').expect(403);
      await editor
        .patch('/alerts/rules/permiso')
        .send({ thresholdDays: 5 })
        .expect(403);
    });
  });

  describe('ADMIN', () => {
    it('borra registros y administra', async () => {
      const { admin, adminToken } = await perfiles();
      const project = await createProject(app, adminToken);
      await admin.delete(`/projects/${project.id}`).expect(204);
      await admin.get('/users').expect(200);
      await admin.get('/audit').expect(200);
    });
  });
});
