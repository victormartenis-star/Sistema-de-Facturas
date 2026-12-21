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
describe('Fase 59 · MCP real y copiloto', () => {
  let app: INestApplication;
  let companyId: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;
  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-activos', version: '1' });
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
    global.fetch = (async (u: string | URL) => {
      const url = new URL(String(u));
      const r = await request(app.getHttpServer())
        .get(url.pathname + url.search)
        .set('Authorization', `Bearer ${token}`);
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

  it('propone, decide por otra persona, revierte y firma con idempotencia, versión y roles', async () => {
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const obra = await createProject(app, admin);
    const a = await conectar(admin),
      g = await conectar(gerente),
      l = await conectar(lector);
    const alta = {
      referencia: 'MCP59-SINTETICO',
      tipo: 'existencias',
      cuenta: '3930',
      projectId: obra.id,
      fecha: '2026-07-01',
      motivo: 'Revisión sintética de existencias',
      valorContableCentimos: '90000',
      valorRecuperableCentimos: '50000',
      clave: 'alta59',
    };
    const x = datos(await a('proponer_deterioro', alta));
    expect(datos(await a('proponer_deterioro', alta)).id).toBe(x.id);
    expect(
      await a('proponer_deterioro', {
        ...alta,
        valorRecuperableCentimos: '40000',
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(
      await l('proponer_deterioro', { ...alta, clave: 'lector59' }),
    ).toMatchObject({ isError: true });
    expect(
      await a('aprobar_deterioro', {
        expedienteId: x.id,
        version: 1,
        clave: 'sod59',
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      await g('aprobar_deterioro', {
        expedienteId: x.id,
        version: 9,
        clave: 'version59',
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(
        await g('aprobar_deterioro', {
          expedienteId: x.id,
          version: 1,
          clave: 'aprobar59',
        }),
      ),
    ).toMatchObject({ estado: 'aprobado', version: 2 });
    expect(
      datos(
        await g('revertir_deterioro', {
          expedienteId: x.id,
          version: 2,
          fecha: '2026-09-01',
          importeCentimos: '40000',
          motivo: 'Recuperación sintética total',
          clave: 'revertir59',
        }),
      ),
    ).toMatchObject({ estado: 'revertido', version: 3 });
    const detalle = datos<{ gestiones: unknown[] }>(
      await l('deterioro', { expedienteId: x.id }),
    );
    expect(detalle.gestiones).toEqual([]);
    expect(
      datos(await l('revision_activos', { trimestre: '2026-T3' })),
    ).toMatchObject({ expedientesAbiertos: [], firmada: null });
    datos(
      await g('firmar_revision_activos', {
        trimestre: '2026-T3',
        clave: 'firma59',
      }),
    );
    expect(
      datos(await l('revision_activos', { trimestre: '2026-T3' })),
    ).toMatchObject({ firmada: { id: expect.any(String) } });
    expect(await preguntar(lector, 'deterioros')).toMatchObject({
      items: [expect.objectContaining({ id: x.id })],
    });
    expect(
      await preguntar(lector, 'dudoso_cobro', { fecha: '2026-09-30' }),
    ).toMatchObject({ items: [], pendienteCentimos: '0' });
    expect(
      await preguntar(lector, 'revision_activos', { trimestre: '2026-T3' }),
    ).toMatchObject({ firmada: { id: expect.any(String) } });
    const jefe = await createObraUser(app, admin, []);
    const j = await conectar(jefe.tokens.accessToken);
    expect(await j('deterioros')).toMatchObject({ isError: true });
    expect(datos(await j('retenciones_calidad_activos'))).toMatchObject({
      items: [],
      totalCentimos: '0',
    });
    expect(
      await preguntar(jefe.tokens.accessToken, 'retenciones_obra'),
    ).toMatchObject({ items: [] });
    const ajena = await crearEmpresa('Empresa ajena sintética');
    const email = `ajeno-${randomUUID()}@prueba.invalid`,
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
    expect(datos(await b('deterioros'))).toMatchObject({ items: [] });
    expect(await b('deterioro', { expedienteId: x.id })).toMatchObject(
      problema(404, 'IMPAIRMENT_NOT_FOUND'),
    );
    expect(
      await b('revertir_deterioro', {
        expedienteId: x.id,
        version: 3,
        fecha: '2026-09-30',
        importeCentimos: '1',
        motivo: 'Intento de otra empresa',
        clave: 'ajena59',
      }),
    ).toMatchObject(problema(404, 'IMPAIRMENT_NOT_FOUND'));
    await authed(app, admin).get('/audit/verify-integrity').expect(200);
  }, 120_000);

  it('gestiona crédito y retención por MCP con DTO reales y baja por otra persona', async () => {
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const obra = await createProject(app, admin),
      cliente = await createContact(app, admin);
    const factura = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cliente.id,
          invoiceNumber: 'MCP59-CREDITO',
          issueDate: '2026-03-01',
          dueDate: '2026-04-01',
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Certificación sintética',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await authed(app, admin)
      .post(`/invoices/${factura.id}/aprobar`)
      .expect(201);
    await authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);
    const a = await conectar(admin),
      g = await conectar(gerente);
    const ret = datos<{ items: { id: string; version: number }[] }>(
      await a('retenciones_calidad_activos', { fecha: '2026-09-30' }),
    ).items[0]!;
    expect(
      datos(
        await a('prevision_retencion', {
          retencionId: ret.id,
          version: ret.version,
          fechaPrevista: '2027-08-31',
          motivo: 'Previsión sintética acordada',
          clave: 'prevision59',
        }),
      ),
    ).toMatchObject({ fechaPrevista: '2027-08-31', version: ret.version + 1 });
    const x = datos(
      await a('proponer_deterioro', {
        referencia: 'MCP59-CREDITO',
        tipo: 'credito',
        invoiceId: factura.id,
        fecha: '2026-09-01',
        motivo: 'Crédito sintético impagado',
        valorRecuperableCentimos: '16000',
        clave: 'credito59',
      }),
    );
    datos(
      await g('aprobar_deterioro', {
        expedienteId: x.id,
        version: 1,
        clave: 'aprobar-credito59',
      }),
    );
    for (const accion of ['revertir', 'baja']) {
      expect(
        await a(`${accion}_deterioro`, {
          expedienteId: x.id,
          version: 2,
          fecha: '2026-09-10',
          motivo: 'Operación del propio proponente',
          clave: `sod-${accion}`,
          ...(accion === 'revertir' ? { importeCentimos: '10000' } : {}),
        }),
      ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    }
    datos(
      await a('registrar_gestion_cobro', {
        expedienteId: x.id,
        fecha: '2026-09-15',
        tipo: 'burofax',
        resultado: 'Entregado sin respuesta',
        proximaAccion: 'Reclamar judicialmente',
        proximaFecha: '2026-10-15',
        clave: 'gestion59',
      }),
    );
    expect(
      datos(await a('dudoso_cobro', { fecha: '2026-09-30' })),
    ).toMatchObject({
      items: [
        expect.objectContaining({
          gestiones: 1,
          proximaAccion: 'Reclamar judicialmente',
        }),
      ],
    });
    expect(
      datos(
        await g('baja_deterioro', {
          expedienteId: x.id,
          version: 2,
          fecha: '2026-10-01',
          motivo: 'Crédito sintético incobrable',
          clave: 'baja59',
        }),
      ),
    ).toMatchObject({ estado: 'baja' });
  }, 120_000);
});
