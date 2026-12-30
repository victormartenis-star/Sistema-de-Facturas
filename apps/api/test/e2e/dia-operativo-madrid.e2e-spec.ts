import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  budgetItems,
  budgets,
  contratosSubcontrata,
  getDb,
  proveedores,
} from '@erp/db';
import type { Response } from 'supertest';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  enInstante,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * A las 00:30 de Madrid el día UTC aún es el anterior. «Hoy» es el día de
 * Madrid en todos los módulos: se admite la fecha de hoy y se rechaza la de
 * mañana.
 */
const MADRUGADA = '2031-01-14T23:30:00Z';
const AYER = '2031-01-14';
const HOY = '2031-01-15';
const MANANA = '2031-01-16';

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
}

describe('Día operativo de Madrid de madrugada', () => {
  let app: INestApplication;
  let companyId: string;
  let email: string;
  let admin: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetTestDb();
    const a = await registerUser(app);
    admin = a.accessToken;
    email = a.user.email;
  });

  const enviar = (token: string, url: string, d: object) =>
    authed(app, token).post(url).set('Idempotency-Key', randomUUID()).send(d);
  /** Envía lo mismo con la fecha de mañana y con la de hoy, a las 00:30. */
  const mananaYHoy = (url: string, cuerpo: (fecha: string) => object) =>
    enInstante(app, MADRUGADA, email, async (t) => [
      await enviar(t, url, cuerpo(MANANA)),
      await enviar(t, url, cuerpo(HOY)),
    ]);
  const proveedor = () =>
    createContact(app, admin, { kind: 'proveedor', legalName: 'Proveedor' });

  it('compras: recepción de un pedido', async () => {
    const obra = await createProject(app, admin);
    const po = (
      await authed(app, admin)
        .post('/compras/pedidos')
        .send({
          projectId: obra.id,
          contactId: (await proveedor()).id,
          fecha: '2026-11-02',
          descripcion: 'Material',
          lineas: [
            {
              tipo: 'material',
              descripcion: 'Arena',
              cantidad: 10,
              precioUnitario: 5,
            },
          ],
        })
        .expect(201)
    ).body;
    const [manana, hoy] = await mananaYHoy(
      `/compras/pedidos/${po.id}/recepciones`,
      (fecha) => ({
        fecha,
        albaranNumero: 'ALB-MADRID',
        lineas: [{ lineaId: po.lineas[0].id, cantidad: 1 }],
      }),
    );
    problema(manana, 422, 'P2P_RECEIPT_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('subcontratas: acopio', async () => {
    const obra = await createProject(app, admin);
    const [p] = await getDb()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata',
        cifNif: 'B46000001',
        tipo: 'subcontrata',
        contactId: (await proveedor()).id,
      })
      .returning();
    const [contrato] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: p.id,
        proyectoId: obra.id,
        status: 'activo',
        numeroContrato: 'MAD-01',
        fechaInicio: '2030-09-01',
        fechaFinPrevista: '2031-12-31',
        importeTotal: '10000.00',
      })
      .returning();
    const [presupuesto] = await getDb()
      .insert(budgets)
      .values({
        companyId,
        projectId: obra.id,
        name: 'Presupuesto',
        status: 'activo',
      })
      .returning();
    const [partida] = await getDb()
      .insert(budgetItems)
      .values({
        budgetId: presupuesto.id,
        code: '01',
        name: 'Partida',
        unit: 'm2',
        quantity: '10.0000',
        unitPrice: '20.0000',
        totalAmount: '200.00',
      })
      .returning();
    const [manana, hoy] = await mananaYHoy(
      `/subcontratas/contratos/${contrato.id}/acopios`,
      (fecha) => ({
        fecha,
        importe: '100.00',
        referencia: 'Acopio de madrugada',
        budgetItemId: partida.id,
      }),
    );
    problema(manana, 422, 'SUB_STOCK_DATE_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('EAM: aviso de una orden de trabajo', async () => {
    const equipo = (
      await authed(app, admin)
        .post('/equipos')
        .send({ nombre: 'Grúa' })
        .expect(201)
    ).body;
    const [manana, hoy] = await mananaYHoy('/eam/ordenes', (fechaAviso) => ({
      equipoId: equipo.id,
      tipo: 'correctiva',
      descripcion: 'Fuga hidráulica',
      fechaAviso,
    }));
    problema(manana, 422, 'EAM_WO_DATES_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('aprobaciones: una delegación que acabó ayer ya no se admite', async () => {
    const delegado = await createUserWithRole(app, admin, 'gerente');
    const [ayer, hoy] = await enInstante(app, MADRUGADA, email, async (t) => {
      const delegar = (hasta: string) =>
        authed(app, t).post('/grc/delegaciones').send({
          delegadoId: delegado.user.id,
          desde: '2031-01-10',
          hasta,
          motivo: 'Vacaciones',
        });
      return [await delegar(AYER), await delegar(HOY)];
    });
    problema(ayer, 422, 'APPROVAL_DELEGATION_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('e-factura: la emitida hoy no es futura', async () => {
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const factura = async (issueDate: string) =>
      (
        await authed(app, admin)
          .post('/invoices')
          .send({
            kind: 'venta',
            contactId: cliente.id,
            invoiceNumber: `MAD-${issueDate}`,
            issueDate,
            dueDate: '2031-03-01',
            lines: [{ description: 'Obra', baseAmount: 100, vatPct: 21 }],
          })
          .expect(201)
      ).body.id as string;
    const ids = [await factura(MANANA), await factura(HOY)];
    const [manana, hoy] = await enInstante(app, MADRUGADA, email, async (t) => [
      await authed(app, t).get(`/invoices/${ids[0]}/efactura/validacion`),
      await authed(app, t).get(`/invoices/${ids[1]}/efactura/validacion`),
    ]);
    expect([manana.status, hoy.status]).toEqual([200, 200]);
    const codigos = (r: Response) =>
      r.body.errores.map((e: { codigo: string }) => e.codigo);
    expect(codigos(manana)).toContain('EFACTURA_FECHA_INVALIDA');
    expect(codigos(hoy)).not.toContain('EFACTURA_FECHA_INVALIDA');
  });

  it('fases 66, 70 y 72: evaluación, reclamaciones y materialización', async () => {
    const prov = await proveedor();
    const evaluacion = await mananaYHoy(
      `/compras/proveedores/${prov.id}/evaluaciones`,
      (fecha) => ({
        fecha,
        calidad: 5,
        plazo: 5,
        prl: 5,
        incidencias: 5,
        postventa: 5,
      }),
    );
    problema(evaluacion[0], 422, 'VALIDATION_ERROR');
    expect(evaluacion[1].status).toBe(201);

    const reclamaciones = await mananaYHoy(
      '/cobros/reclamaciones/ejecutar',
      (fecha) => ({ fecha, tipoDemoraPb: 1000 }),
    );
    expect(reclamaciones[0].status).toBe(422);
    expect(reclamaciones[1].status).toBe(201);

    const gerente = await createUserWithRole(app, admin, 'gerente');
    const riesgo = await enviar(admin, '/riesgos', {
      codigo: 'X-1',
      ambito: 'empresa',
      categoria: 'operativo',
      titulo: 'Riesgo sintético',
      descripcion: 'Descripción sintética',
      responsableId: gerente.user.id,
    }).expect(201);
    const materializacion = await mananaYHoy(
      `/riesgos/${riesgo.body.id}/materializaciones`,
      (fecha) => ({ fecha, impactoCentimos: '100', descripcion: 'Suceso' }),
    );
    expect(materializacion[0].status).toBe(422);
    expect(materializacion[1].status).toBe(201);
  });

  it('conciliación de cierre: corte de hoy', async () => {
    const [manana, hoy] = await enInstante(app, MADRUGADA, email, async (t) => [
      await authed(app, t).get(`/contabilidad/conciliacion?fecha=${MANANA}`),
      await authed(app, t).get(`/contabilidad/conciliacion?fecha=${HOY}`),
    ]);
    problema(manana, 422, 'CLOSE_RECONCILIATION_DATE_INVALID');
    expect(hoy.status).toBe(200);
  });

  it('al empezar el mes y el año, el período en curso es el de Madrid', async () => {
    const indicadores = await enInstante(
      app,
      '2031-01-31T23:30:00Z',
      email,
      async (t) => [
        await authed(app, t).get('/compras/indicadores?periodo=2031-03'),
        await authed(app, t).get('/compras/indicadores?periodo=2031-02'),
      ],
    );
    problema(indicadores[0], 400, 'PROCUREMENT_PERIOD_IN_FUTURE');
    expect(indicadores[1].status).toBe(200);

    const cuentas = await enInstante(
      app,
      '2031-12-31T23:30:00Z',
      email,
      async (t) => [
        await authed(app, t).get('/cuentas-anuales/2033'),
        await authed(app, t).get('/cuentas-anuales/2032'),
        await authed(app, t).get('/bancos/pool'),
      ],
    );
    problema(cuentas[0], 422, 'ANNUAL_YEAR_NOT_STARTED');
    expect(cuentas[1].status).toBe(200);
    expect(cuentas[2].body).toMatchObject({ fecha: '2032-01-01' });
  });
});
