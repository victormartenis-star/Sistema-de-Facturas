import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { getDb, users } from '@erp/db';
import { hashPassword } from '../../src/auth/password';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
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
type Llamar = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;
const datos = <T = { id: string; version: number; estado: string }>(
  r: Record<string, unknown>,
): T => {
  if (r.isError) throw new Error(JSON.stringify(r));
  return (r.structuredContent as { resultado: T }).resultado;
};
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
describe('Fase 70 · MCP real y copiloto de riesgo de clientes', () => {
  let app: INestApplication;
  let companyId: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;
  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-riesgo', version: '1' });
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
    return (name, args = {}) => cliente.callTool({ name, arguments: args });
  }
  async function preguntar(token: string, name: string, input: object = {}) {
    global.fetch = (async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      const r = await request(app.getHttpServer())
        .get(url.pathname + url.search)
        // La cabecera que manda el copiloto, no la esperada.
        .set(
          'Authorization',
          new Headers(init?.headers).get('Authorization') ?? '',
        );
      return {
        ok: r.status < 300,
        status: r.status,
        text: async () => JSON.stringify(r.body),
        json: async () => r.body,
      } as Response;
    }) as typeof fetch;
    try {
      return await (
        app.get(CopilotoService) as unknown as {
          executeTool: (
            n: string,
            i: object,
            t: string,
          ) => Promise<Record<string, unknown>>;
        }
      ).executeTool(name, input, token);
    } finally {
      global.fetch = originalFetch;
    }
  }
  /** Factura de venta aprobada de 1000 € + IVA, vencida el 10-ene-2026. */
  const facturaVencida = async (token: string, contactId: string) => {
    const obra = await createProject(app, token);
    const f = (
      await authed(app, token)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId,
          invoiceNumber: `MCP70-${randomUUID().slice(0, 8)}`,
          issueDate: '2026-01-02',
          dueDate: '2026-01-10',
          lines: [
            {
              description: 'Obra sintética',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await authed(app, token).post(`/invoices/${f.id}/aprobar`).expect(201);
    return obra.id;
  };

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    companyId = await seedCompany();
  }, 120_000);
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
  });
  afterEach(async () => {
    while (clientes.length) await clientes.pop()!.close();
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app?.close();
  });

  it('límite con SoD, versión e idempotencia, reclamación, seguro, lecturas y aislamiento', async () => {
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const c = await createContact(app, admin, {
      kind: 'cliente',
      legalName: 'Cliente MCP sintético',
    });
    const obraId = await facturaVencida(admin, c.id);
    const a = await conectar(admin),
      g = await conectar(gerente),
      l = await conectar(lector);

    const propuesta = {
      clienteId: c.id,
      importeCentimos: '100000',
      modo: 'bloqueo',
      fechaRevision: '2027-06-30',
      motivo: 'Límite sintético por MCP',
      clave: 'limite70',
    };
    const x = datos(await a('proponer_limite_riesgo', propuesta));
    expect(datos(await a('proponer_limite_riesgo', propuesta)).id).toBe(x.id);
    expect(
      await a('proponer_limite_riesgo', { ...propuesta, importeCentimos: '9' }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(
      await l('proponer_limite_riesgo', { ...propuesta, clave: 'lector70' }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));
    expect(
      await a('aprobar_limite_riesgo', {
        limiteId: x.id,
        version: 1,
        clave: 'sod70',
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      await g('aprobar_limite_riesgo', {
        limiteId: x.id,
        version: 9,
        clave: 'version70',
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(
        await g('aprobar_limite_riesgo', {
          limiteId: x.id,
          version: 1,
          clave: 'aprobar70',
        }),
      ),
    ).toMatchObject({ estado: 'aprobado', version: 2 });
    const otro = datos(
      await a('proponer_limite_riesgo', { ...propuesta, clave: 'otro70' }),
    );
    expect(
      datos(
        await g('rechazar_limite_riesgo', {
          limiteId: otro.id,
          version: 1,
          motivo: 'Falta el informe comercial',
          clave: 'rechazar70',
        }),
      ),
    ).toMatchObject({ estado: 'rechazado' });

    const run = {
      fecha: '2026-02-15',
      tipoDemoraPb: 1015,
      clave: 'reclamar70',
    };
    expect(datos(await a('ejecutar_reclamaciones_cobro', run))).toMatchObject({
      cartas: 1,
      detalle: [{ nivel: 2, indemnizacion: '4000' }],
    });
    expect(
      await a('ejecutar_reclamaciones_cobro', { ...run, clave: 'repetida70' }),
    ).toMatchObject(problema(409, 'DUNNING_RUN_EXISTS'));
    datos(
      await a('registrar_seguro_credito', {
        contactId: c.id,
        aseguradora: 'Aseguradora sintética',
        poliza: 'MCP70-1',
        coberturaCentimos: '50000',
        coberturaPb: 9000,
        desde: '2026-01-01',
        hasta: '2026-12-31',
        plazoAvisoDias: 60,
        clave: 'seguro70',
      }),
    );

    // Lecturas con el perfil de solo lectura.
    const lista = async (n: string, args: object = {}) =>
      datos<{ items: Record<string, unknown>[] }>(await l(n, { ...args }))
        .items;
    expect(await lista('riesgo_clientes', { fecha: '2026-03-01' })).toEqual([
      expect.objectContaining({ contactId: c.id, vencido: '121000' }),
    ]);
    expect(
      datos(
        await l('riesgo_cliente', {
          clienteId: c.id.toUpperCase(),
          fecha: '2026-03-01',
          importe: '5000',
        }),
      ),
    ).toMatchObject({
      evaluacion: { exposicion: '126000', exceso: '26000', bloquea: true },
      seguro: { poliza: 'MCP70-1', cubierto: '50000' },
    });
    expect(
      await lista('limites_riesgo_clientes', { estado: 'aprobado' }),
    ).toHaveLength(1);
    expect(await lista('reclamaciones_cobro')).toHaveLength(1);
    expect(await lista('seguros_credito')).toHaveLength(1);
    expect(
      (await lista('alertas_cobros', { fecha: '2026-03-01' }))
        .map((y) => y.tipo)
        .sort(),
    ).toEqual(['cobro_no_producido', 'limite_superado']);
    const prevision = datos<{ pendiente: string }>(
      await l('prevision_cobros_clientes', { fecha: '2026-03-01', meses: 3 }),
    );
    expect(prevision.pendiente).toBe('121000');

    // Copiloto: las mismas cifras, con los permisos de quien pregunta.
    expect(
      await preguntar(admin, 'riesgo_cliente', {
        clienteId: c.id,
        fecha: '2026-03-01',
        importe: '5000',
      }),
    ).toMatchObject({ evaluacion: { exposicion: '126000' } });
    expect(
      await preguntar(admin, 'riesgo_cliente', { clienteId: '../limites' }),
    ).toEqual({ error: 'clienteId debe ser un UUID' });
    expect(
      await preguntar(admin, 'riesgo_clientes', { fecha: '2026-03-01' }),
    ).toHaveLength(1);
    expect(
      await preguntar(admin, 'prevision_cobros', {
        fecha: '2026-03-01',
        meses: 3,
      }),
    ).toMatchObject({ pendiente: '121000' });
    expect(
      await preguntar(admin, 'alertas_cobros', { fecha: '2026-03-01' }),
    ).toHaveLength(2);
    expect(
      await preguntar(admin, 'reclamaciones_cobro', { desde: '2026-02-01' }),
    ).toHaveLength(1);

    // Otra empresa no ve al cliente; un usuario de obra no ve el riesgo.
    const ajena = await crearEmpresa('Empresa ajena sintética 70');
    const email = `ajeno70-${randomUUID()}@prueba.invalid`,
      password = `Sintetica-${randomUUID()}`;
    await getDb()
      .insert(users)
      .values({
        companyId: ajena,
        email,
        fullName: 'Usuario ajeno sintético',
        role: 'admin',
        passwordHash: await hashPassword(password),
      });
    const b = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(await b('riesgo_cliente', { clienteId: c.id })).toMatchObject(
      problema(404, 'CUSTOMER_NOT_FOUND'),
    );
    expect(
      datos<{ items: unknown[] }>(await b('riesgo_clientes')).items,
    ).toHaveLength(0);
    const jefe = (await createObraUser(app, admin, [obraId])).tokens
      .accessToken;
    const j = await conectar(jefe);
    // El copiloto tampoco amplía el alcance de quien pregunta.
    await expect(
      preguntar(jefe, 'riesgo_clientes', { fecha: '2026-03-01' }),
    ).rejects.toThrow('PERMISSION_DENIED');
    expect(await j('riesgo_clientes')).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 403 } },
    });
  }, 90_000);
});
