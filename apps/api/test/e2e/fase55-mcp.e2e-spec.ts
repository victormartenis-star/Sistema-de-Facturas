import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  deliveryNotes,
  getDb,
  invoiceLines,
  invoices,
  journalEntries,
  paymentMilestones,
  paymentSettlements,
  users,
} from '@erp/db';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa } from './audit-test-utils';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
const corte = { fecha: '2026-03-31' };
const condiciones = {
  fechaPago: '2026-01-30',
  descuentoBps: 200,
  costeFinanciacionBps: 500,
};
const consultas = [
  ['ratios_liquidez', 'ratios'],
  ['periodos_medios_pago', 'periodos-medios'],
  ['ciclo_caja', 'ciclo-caja'],
  ['morosidad_proveedores', 'morosidad'],
] as const;
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: {
    resultado: { status, errorCode, correlationId: expect.any(String) },
  },
});

describe('Fase 55 · cliente MCP → stdio → HTTP → cartera de pruebas', () => {
  let app: INestApplication;
  let companyId: string, admin: string, terceroId: string;
  let obra: string, ajena: string, vencimientoId: string;
  const clientes: Client[] = [];

  async function conectar(token: string) {
    const cliente = new Client({ name: 'prueba-liquidez', version: '1' });
    clientes.push(cliente);
    await cliente.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve(mcp, 'dist/index.js')],
        env: { ERP_API_URL: await app.getUrl(), ERP_API_TOKEN: token },
        stderr: 'pipe',
      }),
    );
    await cliente.listTools();
    return (name: string, args: Record<string, unknown> = {}) =>
      cliente.callTool({ name, arguments: args });
  }
  async function compra(entrega?: string) {
    const db = getDb();
    const [f] = await db
      .insert(invoices)
      .values({
        companyId,
        kind: 'compra',
        status: 'aprobada',
        contactId: terceroId,
        invoiceNumber: randomUUID(),
        issueDate: '2026-01-01',
        baseAmount: '100.00',
        vatAmount: '21.00',
        totalAmount: '121.00',
      })
      .returning();
    await db.insert(invoiceLines).values({
      invoiceId: f.id,
      description: 'Concepto sintético',
      baseAmount: '100.00',
      projectId: obra,
    });
    if (entrega)
      await db.insert(deliveryNotes).values({
        companyId,
        contactId: terceroId,
        projectId: obra,
        noteNumber: randomUUID(),
        noteDate: entrega,
        amount: '100.00',
        status: 'facturado',
        invoiceId: f.id,
      });
    const [v] = await db
      .insert(paymentMilestones)
      .values({
        companyId,
        invoiceId: f.id,
        direction: 'pago',
        dueDate: '2026-03-01',
        amount: '121.00',
      })
      .returning();
    return v.id;
  }

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    companyId = await seedCompany();
  }, 90_000);
  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    terceroId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Proveedor sintético',
      })
    ).id;
    obra = (await createProject(app, admin)).id;
    ajena = (await createProject(app, admin)).id;
    vencimientoId = await compra('2026-01-01');
  });
  afterEach(async () => {
    for (const cliente of clientes.splice(0)) await cliente.close();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('entrega los cuatro informes como la API y distingue PMP legal incompleto', async () => {
    const llamar = await conectar(admin);
    for (const [nombre, ruta] of consultas) {
      const r = await llamar(nombre, corte);
      const directo = await authed(app, admin)
        .get(`/analisis-financiero/${ruta}`)
        .query(corte)
        .expect(200);
      expect(r.structuredContent).toEqual({ resultado: directo.body });
    }
    expect(await llamar('morosidad_proveedores', corte)).toMatchObject({
      structuredContent: {
        resultado: {
          proveedores: [
            {
              terceroNombre: 'Proveedor sintético',
              facturasMas60: 1,
              pendienteCentimos: '12100',
              alertaLegal: true,
            },
          ],
          detalle: { datos: [{ dias: '89', supera60: true }] },
          pmpIcac: { cobertura: 'completa', pmpDias: '89', alertaLegal: true },
        },
      },
    });
    await compra();
    expect(await llamar('periodos_medios_pago', corte)).toMatchObject({
      structuredContent: {
        resultado: {
          transaccional: { cobertura: 'completa' },
          pmpIcac: { cobertura: 'parcial', pmpDias: null, alertaLegal: null },
        },
      },
    });
  });

  it('simula, crea y acepta una oferta con clave, versión y otra persona', async () => {
    const creador = await conectar(admin);
    const revisor = await conectar(
      (await createUserWithRole(app, admin, 'administracion')).accessToken,
    );
    expect(
      await creador('simular_pronto_pago', {
        ...condiciones,
        nominalCentimos: '12100',
        fechaVencimiento: '2026-03-01',
      }),
    ).toMatchObject({
      structuredContent: {
        resultado: { descuentoCentimos: '242', netoCentimos: '11858' },
      },
    });
    expect(await creador('listar_ofertas_pronto_pago')).toMatchObject({
      structuredContent: { resultado: { items: [] } },
    });
    const datos = { ...condiciones, vencimientoId, clave: randomUUID() };
    const alta = await creador('crear_oferta_pronto_pago', datos);
    expect(alta).toMatchObject({
      structuredContent: { resultado: { estado: 'propuesta', version: 1 } },
    });
    expect(await creador('crear_oferta_pronto_pago', datos)).toEqual(alta);
    expect(
      await creador('crear_oferta_pronto_pago', {
        ...datos,
        descuentoBps: 300,
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    const { resultado } = alta.structuredContent as {
      resultado: { id: string };
    };
    const decision = {
      ofertaId: resultado.id,
      estado: 'aceptada',
      version: 1,
      clave: randomUUID(),
    };
    expect(await creador('decidir_oferta_pronto_pago', decision)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    const aceptada = await revisor('decidir_oferta_pronto_pago', decision);
    expect(aceptada).toMatchObject({
      structuredContent: { resultado: { estado: 'aceptada', version: 2 } },
    });
    expect(await revisor('decidir_oferta_pronto_pago', decision)).toEqual(
      aceptada,
    );
    expect(
      await revisor('decidir_oferta_pronto_pago', {
        ...decision,
        clave: randomUUID(),
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(await getDb().select().from(journalEntries)).toHaveLength(0);
    expect(await getDb().select().from(paymentSettlements)).toHaveLength(0);
    const auditoria = await authed(app, admin)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(auditoria.body.integra).toBe(true);
  });

  it('limita obra a su ámbito y deja al lector sin escritura', async () => {
    const { tokens } = await createObraUser(app, admin, [obra]);
    const jefe = await conectar(tokens.accessToken);
    expect(
      await jefe('morosidad_proveedores', { ...corte, obra }),
    ).toMatchObject({
      structuredContent: { resultado: { detalle: { total: 1 } } },
    });
    for (const [nombre, filtros, status, errorCode] of [
      ['morosidad_proveedores', corte, 403, 'PERMISSION_DENIED'],
      ['ratios_liquidez', { ...corte, obra }, 403, 'PERMISSION_DENIED'],
      ['listar_ofertas_pronto_pago', { obra }, 403, 'PERMISSION_DENIED'],
      ['ciclo_caja', { ...corte, obra: ajena }, 404, 'PROJECT_NOT_FOUND'],
    ] as const)
      expect(await jefe(nombre, filtros)).toMatchObject(
        problema(status, errorCode),
      );
    const lector = await conectar(
      (await createUserWithRole(app, admin, 'lector')).accessToken,
    );
    expect((await lector('ratios_liquidez', corte)).isError).toBeFalsy();
    expect(
      await lector('crear_oferta_pronto_pago', {
        ...condiciones,
        vencimientoId,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 403 } },
    });
  });

  it('aísla informes, vencimientos y ofertas entre dos empresas', async () => {
    const propio = await conectar(admin);
    const alta = await propio('crear_oferta_pronto_pago', {
      ...condiciones,
      vencimientoId,
    });
    const { id } = (alta.structuredContent as { resultado: { id: string } })
      .resultado;
    const email = `${randomUUID()}@prueba.invalid`;
    const password = `Prueba-${randomUUID()}-1!`;
    await getDb()
      .insert(users)
      .values({
        companyId: await crearEmpresa('Otra empresa de pruebas'),
        email,
        fullName: 'Administración de pruebas',
        role: 'administracion',
        passwordHash: await hashPassword(password),
      });
    const otro = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(await otro('morosidad_proveedores', corte)).toMatchObject({
      structuredContent: {
        resultado: { cobertura: 'sin_datos', proveedores: [] },
      },
    });
    expect(await otro('listar_ofertas_pronto_pago')).toMatchObject({
      structuredContent: { resultado: { items: [] } },
    });
    for (const [nombre, args, codigo] of [
      ['periodos_medios_pago', { ...corte, terceroId }, 'CONTACT_NOT_FOUND'],
      ['ciclo_caja', { ...corte, obra }, 'PROJECT_NOT_FOUND'],
      [
        'crear_oferta_pronto_pago',
        { ...condiciones, vencimientoId },
        'MILESTONE_NOT_FOUND',
      ],
      [
        'decidir_oferta_pronto_pago',
        { ofertaId: id, version: 1, estado: 'aceptada' },
        'EARLY_PAYMENT_NOT_FOUND',
      ],
    ] as const)
      expect(await otro(nombre, args)).toMatchObject(problema(404, codigo));
    expect(await propio('listar_ofertas_pronto_pago')).toMatchObject({
      structuredContent: {
        resultado: { items: [{ id, estado: 'propuesta', version: 1 }] },
      },
    });
  });
});
