import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createPhase,
  createProject,
  createTestApp,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 3: máquinas de estado, numeración de series, rectificativas,
 * contrato vigente con modificados, control económico, desglose fiscal y
 * exportaciones.
 */
describe('Fase 3 (integración) — núcleo de construcción', () => {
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
    const admin = await registerUser(app, { email: 'admin@test.dintel.es' });
    const api = authed(app, admin.accessToken);
    const project = await createProject(app, admin.accessToken, {
      contractAmount: 100_000,
    });
    const cliente = await createContact(app, admin.accessToken, {
      kind: 'cliente',
    });
    return { admin, api, project, cliente };
  }

  /** Venta sin número: lo pone la serie al aprobar. */
  function venta(
    contactId: string,
    projectId: string,
    issueDate = '2026-09-14',
    base = 1000,
  ) {
    return {
      kind: 'venta',
      contactId,
      issueDate,
      lines: [{ description: 'Obra', baseAmount: base, vatPct: 21, projectId }],
    };
  }

  describe('Numeración correlativa de ventas (serie F)', () => {
    it('el borrador lleva número provisional y la emisión asigna F<año>-000001, 000002…', async () => {
      const { api, project, cliente } = await escenario();
      const a = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      expect(a.body.invoiceNumber).toMatch(/^BORRADOR-/);
      expect(a.body.numeracionAutomatica).toBe(true);

      const b = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id, '2026-09-15'))
        .expect(201);

      const emitidaA = await api
        .post(`/invoices/${a.body.id}/aprobar`)
        .expect(201);
      const emitidaB = await api
        .post(`/invoices/${b.body.id}/aprobar`)
        .expect(201);
      expect(emitidaA.body.invoiceNumber).toBe('F2026-000001');
      expect(emitidaB.body.invoiceNumber).toBe('F2026-000002');
    });

    it('borrar un borrador no deja huecos en la serie', async () => {
      const { api, project, cliente } = await escenario();
      const descartada = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      await api.delete(`/invoices/${descartada.body.id}`).expect(204);
      const buena = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      const emitida = await api
        .post(`/invoices/${buena.body.id}/aprobar`)
        .expect(201);
      expect(emitida.body.invoiceNumber).toBe('F2026-000001');
    });

    it('no emite una factura con fecha anterior a la última de la serie', async () => {
      const { api, project, cliente } = await escenario();
      const posterior = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id, '2026-10-01'))
        .expect(201);
      await api.post(`/invoices/${posterior.body.id}/aprobar`).expect(201);

      const anterior = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id, '2026-09-01'))
        .expect(201);
      const res = await api
        .post(`/invoices/${anterior.body.id}/aprobar`)
        .expect(409);
      expect(res.body.message).toContain('anterior a la última factura');
      // …y el número no se ha consumido: la siguiente sigue la serie
      const otra = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id, '2026-10-02'))
        .expect(201);
      const ok = await api
        .post(`/invoices/${otra.body.id}/aprobar`)
        .expect(201);
      expect(ok.body.invoiceNumber).toBe('F2026-000002');
    });

    it('una compra sigue exigiendo el número del proveedor', async () => {
      const { admin, api, project } = await escenario();
      const proveedor = await createContact(app, admin.accessToken, {
        kind: 'proveedor',
      });
      const res = await api
        .post('/invoices')
        .send({ ...venta(proveedor.id as string, project.id), kind: 'compra' })
        .expect(400);
      expect(res.body.code).toBe('DATOS_NO_VALIDOS');
    });
  });

  describe('Rectificativas (serie R)', () => {
    it('una venta emitida no se anula: 409 TRANSICION_NO_PERMITIDA', async () => {
      const { api, project, cliente } = await escenario();
      const f = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      await api.post(`/invoices/${f.body.id}/aprobar`).expect(201);
      const res = await api.post(`/invoices/${f.body.id}/anular`).expect(409);
      expect(res.body).toMatchObject({
        code: 'TRANSICION_NO_PERMITIDA',
        documento: 'factura',
        desde: 'aprobada',
        hacia: 'anulada',
      });
      expect(res.body.message).toContain('rectificativa');
    });

    it('rectificar crea R<año>-000001 en negativo y enlaza ambas facturas; solo una vez', async () => {
      const { api, project, cliente } = await escenario();
      const f = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      await api.post(`/invoices/${f.body.id}/aprobar`).expect(201);

      const rect = await api
        .post(`/invoices/${f.body.id}/rectificar`)
        .send({ motivo: 'Precio unitario erróneo', issueDate: '2026-09-20' })
        .expect(201);
      expect(rect.body).toMatchObject({
        invoiceNumber: 'R2026-000001',
        status: 'aprobada',
        rectifiesInvoiceId: f.body.id,
        rectificationReason: 'Precio unitario erróneo',
        baseAmount: -1000,
        vatAmount: -210,
        totalAmount: -1210,
      });

      const original = await api.get(`/invoices/${f.body.id}`).expect(200);
      expect(original.body.rectifiedByInvoiceId).toBe(rect.body.id);

      await api
        .post(`/invoices/${f.body.id}/rectificar`)
        .send({ motivo: 'Otra vez' })
        .expect(409);
      // Una rectificativa no se rectifica a su vez
      await api
        .post(`/invoices/${rect.body.id}/rectificar`)
        .send({ motivo: 'Rectificar la rectificativa' })
        .expect(409);
    });

    it('el jefe de obra no puede rectificar', async () => {
      const { admin, api, project, cliente } = await escenario();
      const obra = await createObraUser(app, admin.accessToken, [project.id]);
      const f = await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);
      await api.post(`/invoices/${f.body.id}/aprobar`).expect(201);
      await authed(app, obra.tokens.accessToken)
        .post(`/invoices/${f.body.id}/rectificar`)
        .send({ motivo: 'Sin permiso' })
        .expect(403);
    });
  });

  describe('Máquina de estados de presupuestos', () => {
    it('sin vuelta atrás, partidas congeladas y el activo no se borra', async () => {
      const { admin, api, project } = await escenario();
      const budget = await createBudget(app, admin.accessToken, project.id);
      const item = await addBudgetItem(app, admin.accessToken, budget.id);
      await activateBudget(app, admin.accessToken, budget.id);

      const vuelta = await api
        .patch(`/budgets/${budget.id}`)
        .send({ status: 'borrador' })
        .expect(409);
      expect(vuelta.body.code).toBe('TRANSICION_NO_PERMITIDA');

      await api
        .patch(`/budget-items/${item.id}`)
        .send({ quantity: 99 })
        .expect(409);
      await api
        .post(`/budgets/${budget.id}/items`)
        .send({
          code: 'NUEVA',
          name: 'Partida nueva',
          unit: 'ud',
          unitPrice: 1,
          quantity: 1,
          level: 3,
        })
        .expect(409);
      // Ni siquiera un ADMIN borra el presupuesto activo
      const res = await api.delete(`/budgets/${budget.id}`).expect(409);
      expect(res.body.message).toContain('activo');

      await api
        .patch(`/budgets/${budget.id}`)
        .send({ status: 'cerrado' })
        .expect(200);
      await api
        .patch(`/budgets/${budget.id}`)
        .send({ status: 'activo' })
        .expect(409);
    });

    it('el importe del presupuesto suma las hojas, no capítulo + partidas', async () => {
      const { admin, project } = await escenario();
      const budget = await createBudget(app, admin.accessToken, project.id);
      await addBudgetItem(app, admin.accessToken, budget.id, {
        code: '01',
        name: 'Capítulo 1',
        level: 1,
        unitPrice: 1000,
        quantity: 1,
      });
      await addBudgetItem(app, admin.accessToken, budget.id, {
        code: '01.001',
        name: 'Partida',
        level: 3,
        parentCode: '01',
        unitPrice: 100,
        quantity: 10,
      });
      const detalle = await authed(app, admin.accessToken)
        .get(`/budgets/${budget.id}`)
        .expect(200);
      expect(detalle.body.totalAmount).toBe(1000);
      expect(detalle.body.itemCount).toBe(2);
    });
  });

  describe('Certificaciones', () => {
    it('certifica sobre el contrato vigente (con modificados aprobados) y factura con el IVA indicado', async () => {
      const { admin, api, project, cliente } = await escenario();
      const df = await createContact(app, admin.accessToken, {
        kind: 'proveedor',
        legalName: 'Dirección Facultativa SLP',
      });
      const co = await api
        .post('/change-orders')
        .send({
          projectId: project.id,
          tipo: 'modificado',
          titulo: 'Ampliación de forjado',
          descripcion: 'Planta adicional',
          lineas: [
            {
              descripcion: 'Forjado',
              unidad: 'm2',
              cantidad: 100,
              precioUnitario: 200,
            },
          ],
        })
        .expect(201);
      await api
        .post(`/change-orders/${co.body.id}/enviar`)
        .send({ direccionFacultativaContactId: df.id })
        .expect(201);
      await api
        .post(`/change-orders/${co.body.id}/resolver`)
        .send({ estado: 'aprobado', importeAprobado: 20_000 })
        .expect(201);

      // 50 % de 120.000 (100.000 + 20.000 del modificado)
      const cert = await api
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-30',
          cumulativePct: 50,
        })
        .expect(201);
      expect(cert.body.cumulativeAmount).toBe(60_000);

      // Rehabilitación de vivienda: 10 %, sin ISP
      const facturada = await api
        .post(`/certifications/${cert.body.id}/facturar`)
        .send({
          contactId: cliente.id,
          issueDate: '2026-09-30',
          isp: false,
          vatPct: 10,
        })
        .expect(201);
      const factura = await api
        .get(`/invoices/${facturada.body.invoiceId}`)
        .expect(200);
      expect(factura.body.invoiceNumber).toBe('F2026-000001');
      expect(factura.body.vatAmount).toBe(6_000);
      expect(factura.body.lines[0].vatPct).toBe(10);
    });

    it('PDF de la certificación', async () => {
      const { api, project } = await escenario();
      const cert = await api
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-30',
          cumulativePct: 25,
        })
        .expect(201);
      const res = await api
        .get(`/certifications/${cert.body.id}/pdf`)
        .buffer(true)
        .parse((r, cb) => {
          const trozos: Buffer[] = [];
          r.on('data', (c: Buffer) => trozos.push(c));
          r.on('end', () => cb(null, Buffer.concat(trozos)));
        })
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain('.pdf');
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    });
  });

  describe('Control económico y desglose fiscal', () => {
    it('control económico por partida, con contrato, certificado y pendientes', async () => {
      const { admin, api, project, cliente } = await escenario();
      const phase = await createPhase(app, admin.accessToken, project.id);
      const budget = await createBudget(app, admin.accessToken, project.id);
      await addBudgetItem(app, admin.accessToken, budget.id, {
        code: 'P1',
        unitPrice: 800,
        quantity: 100,
        phaseId: phase.id,
      });
      await activateBudget(app, admin.accessToken, budget.id);

      const proveedor = await createContact(app, admin.accessToken, {
        kind: 'proveedor',
        legalName: 'Ferralla SL',
      });
      await api
        .post('/purchase-orders')
        .send({
          projectId: project.id,
          contactId: proveedor.id,
          phaseId: phase.id,
          orderDate: '2026-09-01',
          description: 'Acero',
          amount: 30_000,
        })
        .expect(201);
      const cert = await api
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-30',
          cumulativePct: 20,
        })
        .expect(201);
      await api
        .post(`/certifications/${cert.body.id}/facturar`)
        .send({
          contactId: cliente.id,
          issueDate: '2026-09-30',
          retentionReleaseDate: '2027-09-30',
        })
        .expect(201);

      const r = await api
        .get(`/projects/${project.id}/control-economico`)
        .expect(200);
      expect(r.body).toMatchObject({
        contratoVigente: 100_000,
        certificado: 20_000,
        facturadoCliente: 20_000,
        presupuestado: 80_000,
        pendienteServir: 30_000,
        comprometido: 30_000,
        costeReal: 0,
        margenPresupuestado: 20_000,
        margenPrevisto: 20_000, // max(30.000 comprometido, 80.000) = 80.000
      });
      const partida = r.body.partidas.find(
        (p: { phaseId: string }) => p.phaseId === phase.id,
      );
      expect(partida).toMatchObject({
        presupuestado: 80_000,
        pendienteServir: 30_000,
      });
      // Factura con ISP (por defecto en certificaciones) y 5 % de retención:
      // ordinario 19.000 + retención 1.000 pendientes de cobro
      expect(r.body.pendienteCobro).toBe(20_000);
      expect(r.body.retencionGarantiaCliente).toBe(1_000);

      const csv = await api
        .get(`/projects/${project.id}/control-economico/csv`)
        .expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('TOTAL OBRA');
    });

    it('resumen fiscal del periodo; vedado al jefe de obra', async () => {
      const { admin, api, project, cliente } = await escenario();
      const f = await api
        .post('/invoices')
        .send({
          ...venta(cliente.id as string, project.id),
          lines: [
            {
              description: 'Reforma',
              baseAmount: 2_000,
              vatPct: 10,
              projectId: project.id,
            },
          ],
        })
        .expect(201);
      await api.post(`/invoices/${f.body.id}/aprobar`).expect(201);
      // Un borrador no entra en el resumen
      await api
        .post('/invoices')
        .send(venta(cliente.id as string, project.id))
        .expect(201);

      const r = await api
        .get('/invoices/resumen-fiscal?desde=2026-09-01&hasta=2026-09-30')
        .expect(200);
      expect(r.body.repercutido).toEqual([
        { vatPct: 10, base: 2_000, cuota: 200 },
      ]);
      expect(r.body.resultado).toBe(200);
      expect(r.body.numeroFacturas).toEqual({ ventas: 1, compras: 0 });

      await api
        .get('/invoices/resumen-fiscal?desde=2026-09-30&hasta=2026-09-01')
        .expect(400);
      const obra = await createObraUser(app, admin.accessToken, [project.id]);
      await authed(app, obra.tokens.accessToken)
        .get('/invoices/resumen-fiscal?desde=2026-09-01&hasta=2026-09-30')
        .expect(403);
    });
  });

  describe('Exportaciones CSV', () => {
    it('presupuesto y certificaciones descargables, con BOM para Excel', async () => {
      const { admin, api, project } = await escenario();
      const budget = await createBudget(app, admin.accessToken, project.id, {
        name: 'Versión 1',
      });
      await addBudgetItem(app, admin.accessToken, budget.id, {
        code: 'P01',
        name: 'Excavación',
        unitPrice: 358.52,
        quantity: 50.875,
      });
      const presupuesto = await api
        .get(`/budgets/${budget.id}/csv`)
        .expect(200);
      expect(presupuesto.headers['content-disposition']).toContain(
        'presupuesto_',
      );
      expect(presupuesto.text.charCodeAt(0)).toBe(0xfeff);
      expect(presupuesto.text).toContain(
        'Excavación;m2;50,8750;358,5200;18239,71',
      );

      await api
        .post('/certifications')
        .send({
          projectId: project.id,
          certDate: '2026-09-30',
          cumulativePct: 10,
        })
        .expect(201);
      const certs = await api
        .get(`/certifications/csv?projectId=${project.id}`)
        .expect(200);
      expect(certs.text).toContain('1;2026-09-30;10,00;10000,00;0,00;10000,00');
    });

    it('sin token no hay descarga', async () => {
      await request(app.getHttpServer())
        .get(
          '/certifications/csv?projectId=00000000-0000-0000-0000-000000000000',
        )
        .expect(401);
    });
  });
});
