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
describe('Fase 42 · MCP real y copiloto de flota y leasing', () => {
  let app: INestApplication;
  let companyId: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;
  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-flota', version: '1' });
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
  const equipo = async (token: string, nombre: string) =>
    (await authed(app, token).post('/equipos').send({ nombre }).expect(201))
      .body as { id: string };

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

  it('alta, estudio de cancelación decidido por otra persona, idempotencia, versión y roles', async () => {
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const eq = await equipo(admin, 'Excavadora MCP sintética');
    const a = await conectar(admin),
      g = await conectar(gerente),
      l = await conectar(lector);
    const alta = {
      referencia: 'MCP42-SINTETICO',
      equipoId: eq.id,
      fechaPrimeraCuota: '2026-01-15',
      plazoMeses: 48,
      principalCentimos: '6000000',
      tipoInteresPb: 450,
      opcionCompraCentimos: '600000',
      comisionCancelacionPb: 100,
      clave: 'alta42',
    };
    const x = datos(await a('alta_leasing', alta));
    expect(datos(await a('alta_leasing', alta)).id).toBe(x.id);
    expect(await a('alta_leasing', { ...alta, plazoMeses: 36 })).toMatchObject(
      problema(409, 'IDEMPOTENCY_KEY_REUSED'),
    );
    expect(
      await l('alta_leasing', { ...alta, clave: 'lector42' }),
    ).toMatchObject({ isError: true });
    expect(
      await a('alta_leasing', {
        ...alta,
        principalCentimos: '1.5',
        clave: 'dec42',
      }),
    ).toMatchObject({ isError: true });

    const cancelar = datos<{
      id: string;
      version: number;
      recomendacion: string;
    }>(
      await a('proponer_cancelacion_leasing', {
        leasingId: x.id,
        fecha: '2026-06-20',
        tasaDescuentoPb: 100,
        cajaDisponibleCentimos: '50000000',
        colchonCajaCentimos: '10000000',
        clave: 'cancelacion42',
      }),
    );
    expect(cancelar.recomendacion).toBe('cancelar');
    expect(
      await a('aprobar_estudio_leasing', {
        estudioId: cancelar.id,
        version: 1,
        clave: 'sod42',
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      await g('aprobar_estudio_leasing', {
        estudioId: cancelar.id,
        version: 9,
        clave: 'version42',
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(
        await g('aprobar_estudio_leasing', {
          estudioId: cancelar.id,
          version: 1,
          clave: 'aprobar42',
        }),
      ),
    ).toMatchObject({ estado: 'aprobado', version: 2 });
    const ficha = datos<{ estado: string; cuadro: { tipo: string }[] }>(
      await l('leasing_equipo', { leasingId: x.id, fecha: '2026-12-01' }),
    );
    expect(ficha.estado).toBe('cancelado');
    expect(ficha.cuadro.at(-1)!.tipo).toBe('cancelacion');
    expect(
      datos<{ items: unknown[] }>(await l('leasings', {})).items,
    ).toHaveLength(1);
    expect(
      datos<{ items: { estado: string }[] }>(
        await l('estudios_leasing', { estado: 'aprobado' }),
      ).items,
    ).toHaveLength(1);
    expect(
      datos(await l('resumen_leasing', { fecha: '2026-12-01' })),
    ).toMatchObject({ contratosVigentes: 0, capitalVivoCentimos: '0' });

    const compra = datos<{ id: string; recomendacion: string }>(
      await a('proponer_compra_leasing', {
        fecha: '2026-11-02',
        descripcion: 'Dúmper MCP: contado o leasing',
        precioContadoCentimos: '6000000',
        plazoMeses: 48,
        tipoInteresPb: 450,
        fechaPrimeraCuota: '2026-12-02',
        tasaDescuentoPb: 200,
        cajaDisponibleCentimos: '20000000',
        colchonCajaCentimos: '5000000',
        clave: 'compra42',
      }),
    );
    expect(compra.recomendacion).toBe('comprar');
    expect(
      datos(
        await g('rechazar_estudio_leasing', {
          estudioId: compra.id,
          version: 1,
          motivo: 'Se conserva la caja este trimestre',
          clave: 'rechazo42',
        }),
      ),
    ).toMatchObject({ estado: 'rechazado' });
  });

  it('coste, previsión y seguros de flota por MCP y copiloto, sin cruzar empresas ni obras', async () => {
    const admin = (await registerUser(app)).accessToken;
    const eq = await equipo(admin, 'Pala MCP sintética');
    const a = await conectar(admin);
    const coste = datos<{ equipoId: string; totalCentimos: string }>(
      await a('coste_total_equipo', {
        equipoId: eq.id,
        desde: '2026-01-01',
        hasta: '2026-03-31',
        margenPb: 1000,
      }),
    );
    expect(coste).toMatchObject({ equipoId: eq.id, totalCentimos: '0' });
    expect(
      await a('coste_total_equipo', {
        equipoId: eq.id,
        desde: '2026-03-01',
        hasta: '2026-01-01',
      }),
    ).toMatchObject({ isError: true });
    expect(
      datos(await a('prevision_revisiones_equipo', { equipoId: eq.id })),
    ).toMatchObject({ equipoId: eq.id, planes: [] });
    expect(
      datos(await a('seguros_flota', { fecha: '2026-06-30' })),
    ).toMatchObject({ sinSeguro: 1 });

    // Copiloto: las mismas lecturas, con los permisos de quien pregunta.
    expect(await preguntar(admin, 'seguros_flota')).toMatchObject({
      sinSeguro: 1,
    });
    expect(
      await preguntar(admin, 'coste_hora_equipo', {
        equipoId: eq.id,
        desde: '2026-01-01',
        hasta: '2026-03-31',
        margenPb: 1000,
      }),
    ).toMatchObject({ equipoId: eq.id, costeHoraCentimos: null });
    expect(
      await preguntar(admin, 'prevision_revisiones', { equipoId: eq.id }),
    ).toMatchObject({ planes: [] });
    expect(await preguntar(admin, 'leasing_flota')).toMatchObject({
      contratosVigentes: 0,
    });
    expect(
      await preguntar(admin, 'coste_hora_equipo', {
        equipoId: '../leasing',
        desde: '2026-01-01',
        hasta: '2026-03-31',
      }),
    ).toEqual({ error: 'equipoId debe ser un UUID' });

    // Otra empresa no ve el equipo; el jefe de obra no ve la flota.
    const ajena = await crearEmpresa('Empresa ajena sintética 42');
    const email = `ajeno42-${randomUUID()}@prueba.invalid`,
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
    expect(
      await b('coste_total_equipo', {
        equipoId: eq.id,
        desde: '2026-01-01',
        hasta: '2026-01-31',
      }),
    ).toMatchObject(problema(404, 'LEASE_EQUIPMENT_INVALID'));
    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    const j = await conectar(jefe);
    expect(await j('resumen_leasing', {})).toMatchObject({ isError: true });
  });
});
