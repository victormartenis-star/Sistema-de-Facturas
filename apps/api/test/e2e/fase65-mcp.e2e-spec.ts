import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { getDb, users } from '@erp/db';
import type {
  CarteraObrasDto,
  CierreObraDto,
  ComiteObrasDto,
  EconomiaObraDto,
  RiesgoObraDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
// Cifras sintéticas; el mes de corte ya ha terminado.
const MES = '2026-11';
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: {
    resultado: { status, errorCode, correlationId: expect.any(String) },
  },
});
type Llamar = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;
const datos = <T = { id: string; version: number }>(
  r: Record<string, unknown>,
) => {
  if (r.isError) throw new Error(JSON.stringify(r.structuredContent));
  return (r.structuredContent as { resultado: T }).resultado;
};

describe('Fase 65 · cliente MCP → stdio → HTTP → economía de obra, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-economia-obra', version: '1' });
    clientes.push(c);
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve(mcp, 'dist/index.js')],
        env: { ERP_API_URL: await app.getUrl(), ERP_API_TOKEN: token },
        stderr: 'pipe',
      }),
    );
    await c.listTools();
    return (name, args = {}) => c.callTool({ name, arguments: args });
  }

  /** Obra en curso con contrato, presupuesto de coste y una certificación. */
  async function obra(contrato: number, presupuesto: number) {
    const o = await createProject(app, admin, { contractAmount: contrato });
    const b = await createBudget(app, admin, o.id);
    await addBudgetItem(app, admin, b.id, {
      unitPrice: 10,
      quantity: presupuesto / 10,
    });
    await activateBudget(app, admin, b.id);
    await authed(app, admin)
      .post('/certifications')
      .send({ projectId: o.id, certDate: '2026-06-15', cumulativePct: 20 })
      .expect(201);
    return o.id as string;
  }

  const preguntar = (token: string, name: string, input: object) => {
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
      } as unknown as Response;
    }) as typeof fetch;
    return (
      app.get(CopilotoService) as unknown as {
        executeTool: (
          n: string,
          i: object,
          t: string,
        ) => Promise<Record<string, unknown>>;
      }
    )
      .executeTool(name, input, token)
      .finally(() => {
        global.fetch = originalFetch;
      });
  };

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
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
  });
  afterEach(async () => {
    global.fetch = originalFetch;
    await Promise.all(clientes.splice(0).map((c) => c.close()));
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('ficha, perfil con versión, avisos y comité congelado', async () => {
    const perdida = await obra(100_000, 110_000);
    const buena = await obra(200_000, 160_000);
    const a = await conectar(admin);
    const g = await conectar(gerente);

    const perfil = {
      projectId: buena,
      tipologia: 'residencial',
      ventaOfertaCentimos: '21000000',
      costeEstudioCentimos: '17000000',
      objetivoMargenPb: 1500,
    };
    const p = datos(await a('fijar_perfil_economico_obra', perfil));
    // Corregir sin la versión leída no se acepta.
    expect(await a('fijar_perfil_economico_obra', perfil)).toMatchObject(
      problema(428, 'PRECONDITION_REQUIRED'),
    );
    datos(
      await a('fijar_perfil_economico_obra', {
        ...perfil,
        objetivoMargenPb: 1800,
        version: p.version,
      }),
    );
    const f = datos<EconomiaObraDto>(
      await a('ficha_economica_obra', { projectId: buena, periodo: MES }),
    );
    expect(f.perfil).toMatchObject({ objetivoMargenPb: 1800, version: 2 });
    expect(f.cascada.map((e) => e.escalon)).toEqual([
      'estudio',
      'contratado',
      'objetivo',
      'real',
      'fin_obra',
    ]);
    const c = datos<CarteraObrasDto>(
      await a('cartera_obras', { periodo: MES }),
    );
    expect(c.total).toMatchObject({ obras: 2, cartera: '24000000' });

    expect(datos(await a('evaluar_riesgos_obras'))).toMatchObject({
      obras: 2,
    });
    const { items } = datos<{ items: RiesgoObraDto[] }>(
      await a('riesgos_obras', { projectId: perdida, estado: 'abierta' }),
    );
    const aviso = items.find((x) => x.tipo === 'perdida_prevista')!;
    expect(aviso).toMatchObject({ severidad: 'alta', version: 1 });
    expect(
      await g('reconocer_riesgo_obra', {
        id: aviso.id,
        motivo: 'Reclamación sintética en curso',
      }),
      // Sin versión, el MCP lo rechaza antes de llamar a la API.
    ).toMatchObject({
      isError: true,
      structuredContent: {
        resultado: { status: 428, errorCode: 'PRECONDITION_REQUIRED' },
      },
    });
    expect(
      datos(
        await g('reconocer_riesgo_obra', {
          id: aviso.id,
          motivo: 'Reclamación sintética en curso',
          version: aviso.version,
        }),
      ),
    ).toMatchObject({ estado: 'reconocida', version: 2 });

    datos(
      await a('comentar_comite_obra', {
        projectId: perdida,
        periodo: MES,
        comentario: 'Se negocia un modificado con la propiedad.',
      }),
    );
    const clave = randomUUID();
    const hecho = datos<{ huella: string; obras: number }>(
      await g('congelar_comite_obras', { periodo: MES, clave }),
    );
    expect(hecho).toMatchObject({ obras: 2, huella: expect.any(String) });
    // El reintento con la misma clave devuelve lo mismo; otra clave, 409.
    expect(
      datos(await g('congelar_comite_obras', { periodo: MES, clave })),
    ).toEqual(hecho);
    expect(await g('congelar_comite_obras', { periodo: MES })).toMatchObject(
      problema(409, 'COMMITTEE_ALREADY_FROZEN'),
    );
    const comite = datos<ComiteObrasDto>(
      await a('comite_obras', { periodo: MES }),
    );
    expect(comite).toMatchObject({ congelado: true, huella: hecho.huella });
    expect(comite.fichas).toHaveLength(2);

    // El copiloto resume sin curvas y nombra las obras por su código.
    const r = await preguntar(admin, 'rentabilidad_obra', {
      projectId: buena,
      periodo: MES,
    });
    expect(r).toMatchObject({
      periodo: MES,
      tipologia: 'residencial',
      margenFinObra: '4000000',
    });
    expect(r).not.toHaveProperty('curvas');
    const v = await preguntar(admin, 'cartera_y_riesgos_obras', {
      periodo: MES,
    });
    expect(v).toMatchObject({
      total: { obras: 2, cartera: '24000000' },
      avisosHoy: expect.arrayContaining([
        expect.objectContaining({
          tipo: 'perdida_prevista',
          estado: 'reconocida',
        }),
      ]),
    });
  }, 120_000);

  it('cierre: obra finalizada y SoD al aprobar', async () => {
    const id = await obra(100_000, 90_000);
    const a = await conectar(admin);
    const g = await conectar(gerente);
    const lecciones = {
      projectId: id,
      lecciones: 'Reservar antes la grúa para la estructura.',
    };
    expect(await g('guardar_cierre_obra', lecciones)).toMatchObject(
      problema(409, 'PROJECT_NOT_FINISHED'),
    );
    const p = await authed(app, admin).get(`/projects/${id}`).expect(200);
    await authed(app, admin)
      .patch(`/projects/${id}`)
      .set('If-Match', `"${p.body.version}"`)
      .send({ status: 'finalizada' })
      .expect(200);
    expect(datos(await a('cierre_obra', { projectId: id }))).toMatchObject({
      estado: null,
      propuesta: { ventaFinal: '2000000' },
    });
    const c = datos<CierreObraDto>(await g('guardar_cierre_obra', lecciones));
    expect(
      await g('aprobar_cierre_obra', { projectId: id, version: c.version }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      datos(
        await a('aprobar_cierre_obra', { projectId: id, version: c.version }),
      ),
    ).toMatchObject({ estado: 'aprobada', version: 2 });
    const obraHoy = await authed(app, admin).get(`/projects/${id}`).expect(200);
    expect(obraHoy.body.status).toBe('garantia');
  }, 120_000);

  it('roles, entradas no válidas y otra empresa', async () => {
    const suya = await obra(100_000, 90_000);
    const otra = await obra(80_000, 60_000);
    const tokenJefe = (await createObraUser(app, admin, [suya])).tokens
      .accessToken;
    const jefe = await conectar(tokenJefe);
    expect(
      datos<CarteraObrasDto>(
        await jefe('cartera_obras', { periodo: MES }),
      ).obras.map((o) => o.obra.id),
    ).toEqual([suya]);
    expect(
      await jefe('ficha_economica_obra', { projectId: otra, periodo: MES }),
    ).toMatchObject(problema(404, 'PROJECT_NOT_FOUND'));
    expect(await jefe('congelar_comite_obras', { periodo: MES })).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    expect(
      await jefe('fijar_perfil_economico_obra', {
        projectId: suya,
        tipologia: 'residencial',
      }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    // El jefe sí comenta su obra para el comité.
    datos(
      await jefe('comentar_comite_obra', {
        projectId: suya,
        periodo: MES,
        comentario: 'Sin incidencias este mes.',
      }),
    );
    await expect(
      preguntar(tokenJefe, 'rentabilidad_obra', { projectId: otra }),
    ).rejects.toThrow('404');

    const a = await conectar(admin);
    for (const [n, d] of [
      ['ficha_economica_obra', { projectId: 'no-es-uuid' }],
      ['cartera_obras', { periodo: '2026-13' }],
      ['comite_obras', { periodo: MES, extra: 1 }],
    ] as const)
      expect(await a(n, d)).toMatchObject({
        isError: true,
        structuredContent: {
          resultado: { errorCode: 'VALIDATION_ERROR' },
        },
      });

    const ajena = await crearEmpresa('Empresa ajena sintética');
    const email = `ajeno-${randomUUID()}@example.test`;
    const password = `Sintetica-${randomUUID()}`;
    await getDb()
      .insert(users)
      .values({
        companyId: ajena,
        email,
        fullName: 'Usuario ajeno',
        role: 'admin',
        passwordHash: await hashPassword(password),
      });
    const b = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(
      datos<CarteraObrasDto>(await b('cartera_obras', { periodo: MES })).obras,
    ).toEqual([]);
    expect(
      await b('ficha_economica_obra', { projectId: suya, periodo: MES }),
    ).toMatchObject(problema(404, 'PROJECT_NOT_FOUND'));
  }, 120_000);
});
