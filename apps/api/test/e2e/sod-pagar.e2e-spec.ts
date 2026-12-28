import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');

/**
 * «Quien aprueba la factura de compra no la paga» en los pagos de un clic:
 * `/treasury/milestones/:id/pagar` (también desde MCP) y `/invoices/:id/pagar`,
 * con la misma política que la liquidación parcial.
 */
describe('SoD en los dos /pagar y en MCP (integración)', () => {
  let app: INestApplication;
  let aprobador: string;
  let otro: string;
  let facturaId: string;
  let vencimientoId: string;
  let cliente: Client | undefined;

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    await seedCompany();
  }, 90_000);

  afterAll(async () => {
    await app.close();
  });

  const politica = async (modo: string) => {
    const actual = (
      (await authed(app, aprobador).get('/grc/sod/politicas').expect(200))
        .body as { conflicto: string; version: number }[]
    ).find((p) => p.conflicto === 'aprobador_paga');
    const r = authed(app, aprobador).put('/grc/sod/politicas/aprobador_paga');
    if (actual?.version) r.set('If-Match', `"${actual.version}"`);
    await r.send({ modo }).expect(200);
  };
  const pagarVencimiento = (token: string) =>
    authed(app, token).post(`/treasury/milestones/${vencimientoId}/pagar`);
  const pagarFactura = (token: string) =>
    authed(app, token).post(`/invoices/${facturaId}/pagar`);
  const eventos = async (resultado: string) =>
    (
      (await authed(app, aprobador).get('/grc/sod/eventos').expect(200))
        .body as {
        entidadId: string;
        datos: { resultado: string; operacion: string };
      }[]
    )
      .filter(
        (e) =>
          e.datos.resultado === resultado &&
          e.datos.operacion === 'pago_factura',
      )
      .map((e) => e.entidadId);
  const sinPagar = async () => {
    const v = (
      await authed(app, aprobador)
        .get(`/treasury/milestones/${vencimientoId}`)
        .expect(200)
    ).body;
    expect(v).toMatchObject({ settledAmount: 0, settlements: [] });
    const f = await authed(app, aprobador).get(`/invoices/${facturaId}`);
    expect(f.body.status).toBe('aprobada');
  };

  /** Factura de compra que `aprobador` aprueba por el circuito de aprobaciones. */
  beforeEach(async () => {
    await resetTestDb();
    aprobador = (await registerUser(app)).accessToken;
    otro = (await createUserWithRole(app, aprobador, 'administracion'))
      .accessToken;
    const obra = await createProject(app, aprobador, { code: 'OB-SOD' });
    const prov = await createContact(app, aprobador, {
      kind: 'proveedor',
      legalName: 'Suministros de Prueba SL',
    });
    const alta = async (ruta: string, cuerpo: object, token = aprobador) =>
      (await authed(app, token).post(ruta).send(cuerpo).expect(201)).body;
    await alta('/aprobaciones/reglas', {
      nombre: 'Facturas de compra',
      operacion: 'factura_compra',
      importeMinimo: 100,
      rolRequerido: 'admin',
    });
    const pedido = await alta('/purchase-orders', {
      projectId: obra.id,
      contactId: prov.id,
      orderDate: '2026-11-01',
      description: 'Material',
      amount: 1000,
    });
    const albaran = await alta('/delivery-notes', {
      contactId: prov.id,
      orderId: pedido.id,
      noteNumber: 'ALB-SOD-1',
      noteDate: '2026-11-02',
      amount: 1000,
    });
    await alta(`/delivery-notes/${albaran.id}/validar`, {});
    facturaId = (
      await alta(
        '/invoices',
        {
          kind: 'compra',
          contactId: prov.id,
          invoiceNumber: 'FC-SOD-1',
          issueDate: '2026-11-02',
          dueDate: '2026-12-02',
          deliveryNoteIds: [albaran.id],
          lines: [
            {
              description: 'Material',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        },
        otro,
      )
    ).id;
    const solicitud = await alta(
      '/aprobaciones/solicitudes',
      { operacion: 'factura_compra', entidadId: facturaId },
      otro,
    );
    await authed(app, aprobador)
      .post(`/aprobaciones/solicitudes/${solicitud.id}/aprobar`)
      .send({})
      .expect(200);
    await alta(`/invoices/${facturaId}/aprobar`, {});
    vencimientoId = (
      (await authed(app, aprobador).get('/treasury/milestones').expect(200))
        .body as { id: string; invoiceId: string }[]
    ).find((m) => m.invoiceId === facturaId)!.id;
  });

  afterEach(async () => {
    await cliente?.close();
    cliente = undefined;
  });

  it('bloquear: 403 SOD_CONFLICT en ambos, nada pagado y rechazo auditado; otra persona sí paga', async () => {
    await politica('bloquear');
    for (const pagar of [pagarVencimiento, pagarFactura]) {
      const r = await pagar(aprobador).expect(403);
      expect(r.headers['content-type']).toContain('application/problem+json');
      expect(r.body.errorCode).toBe('SOD_CONFLICT');
    }
    await sinPagar();
    expect((await eventos('bloqueado')).sort()).toEqual(
      [vencimientoId, facturaId].sort(),
    );
    await pagarFactura(otro).expect(201);
    const integridad = await authed(app, aprobador)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('justificar: sin justificación, 422 en ambos y nada pagado; con ella se paga y queda la excepción', async () => {
    await politica('justificar');
    for (const pagar of [pagarVencimiento, pagarFactura]) {
      const r = await pagar(aprobador).expect(422);
      expect(r.body.errorCode).toBe('SOD_JUSTIFICATION_REQUIRED');
    }
    await pagarFactura(aprobador).send({ justificacionSod: 7 }).expect(400);
    await sinPagar();
    await pagarFactura(aprobador)
      .send({ justificacionSod: 'Única persona disponible' })
      .expect(201);
    expect(await eventos('permitido')).toEqual([facturaId]);
  });

  it.each([
    ['vencimiento', pagarVencimiento, 204],
    ['factura', pagarFactura, 201],
  ] as const)(
    'auditar (por defecto): el pago de %s pasa y deja la excepción',
    async (tipo, pagar, estado) => {
      await pagar(aprobador).expect(estado);
      expect(await eventos('permitido')).toEqual([
        tipo === 'factura' ? facturaId : vencimientoId,
      ]);
    },
  );

  it('MCP: marcar_vencimiento_pagado recibe 403 SOD_CONFLICT y admite justificación', async () => {
    await politica('bloquear');
    cliente = new Client({ name: 'prueba-sod', version: '1' });
    await cliente.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve(mcp, 'dist/index.js')],
        env: { ERP_API_URL: await app.getUrl(), ERP_API_TOKEN: aprobador },
        stderr: 'pipe',
      }),
    );
    const pagar = (extra: object = {}) =>
      cliente!.callTool({
        name: 'marcar_vencimiento_pagado',
        arguments: { id: vencimientoId, ...extra },
      });
    const r = await pagar();
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).toContain('SOD_CONFLICT');
    await sinPagar();
    await politica('justificar');
    expect(JSON.stringify(await pagar())).toContain(
      'SOD_JUSTIFICATION_REQUIRED',
    );
    const ok = await pagar({ justificacionSod: 'Única persona disponible' });
    expect(ok.isError).toBeFalsy();
    expect(await eventos('permitido')).toEqual([vencimientoId]);
  });
});
