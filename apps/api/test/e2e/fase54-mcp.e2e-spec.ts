import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getDb, users } from '@erp/db';
import { comparativaYoYDtoSchema } from '@erp/shared';
import { z } from 'zod';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  loginUser,
  registerUser,
} from './helpers';
import { seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
const corte = { ejercicio: 2026, mes: 2 };

describe('Fase 54 · cliente MCP → stdio → HTTP → mayor de pruebas', () => {
  let app: INestApplication;
  let admin: string;
  let obra: string;
  let otra: string;
  let centro: string;
  const clientes: Client[] = [];

  async function conectar(token: string) {
    const cliente = new Client({ name: 'prueba-financiera', version: '1' });
    clientes.push(cliente);
    await cliente.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve(mcp, 'dist/index.js')],
        env: { ERP_API_URL: await app.getUrl(), ERP_API_TOKEN: token },
        stderr: 'pipe',
      }),
    );
    const { tools } = await cliente.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['comparativa_yoy', 'pyg_comparable']),
    );
    return (name: string, filtros: Record<string, unknown> = {}) =>
      cliente.callTool({ name, arguments: { ...corte, ...filtros } });
  }

  beforeAll(async () => {
    // El build de la API no compila el servidor stdio. Probar siempre el
    // código del árbol actual, también en un checkout sin dist.
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    await seedCompany();
    admin = (await registerUser(app)).accessToken;
    const api = authed(app, admin);
    await api.post('/contabilidad/cuentas/inicializar').expect(200);
    await api
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'normal' })
      .expect(200);
    obra = (await createProject(app, admin)).id;
    otra = (await createProject(app, admin)).id;
    const alta = await api
      .post('/control-analitico/centros')
      .set('Idempotency-Key', randomUUID())
      .send({ codigo: 'MCP54', nombre: 'Centro sintético', obraId: obra })
      .expect(201);
    centro = alta.body.id;
    for (const [fecha, importe] of [
      ['2025-01-03', 2],
      ['2026-01-03', 3],
      ['2026-02-03', 4],
    ] as const) {
      await api
        .post('/contabilidad/asientos')
        .send({
          fecha,
          concepto: 'Prueba de comparativa MCP',
          lineas: [
            { cuenta: '6291', debe: importe, projectId: obra },
            { cuenta: '5720', haber: importe },
          ],
        })
        .expect(201);
    }
  }, 90_000);

  afterEach(async () => {
    for (const cliente of clientes.splice(0)) await cliente.close();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('conserva signo, precisión y huecos del HTTP autenticado en las dos herramientas', async () => {
    const llamar = await conectar(admin);
    const r = await llamar('comparativa_yoy', { centro, subcuenta: '6291' });
    expect(r.isError).toBeFalsy();
    const { resultado: yoy } = z
      .object({ resultado: comparativaYoYDtoSchema })
      .parse(r.structuredContent);
    expect(yoy.series).toMatchObject([
      {
        clave: '6291',
        meses: [
          {
            estado: 'comparable',
            anteriorCentimos: '200',
            actualCentimos: '300',
            variacionCentimos: '100',
            variacionBps: '5000',
          },
          {
            estado: 'sin_base_anterior',
            anteriorCentimos: null,
            variacionCentimos: null,
            variacionBps: null,
          },
        ],
        ytd: {
          estado: 'parcial',
          actualCentimos: '700',
          mesesSinBaseAnterior: [2],
          variacionCentimos: null,
          variacionBps: null,
        },
      },
    ]);
    const pyg = await llamar('pyg_comparable', {
      obra,
      grupo: '6',
      epigrafe: 'otrosGastosExplotacion',
    });
    expect(pyg.isError).toBeFalsy();
    const directo = await authed(app, admin)
      .get('/analisis-financiero/pyg')
      .query({ ...corte, obra, grupo: '6' })
      .expect(200);
    expect(pyg.structuredContent).toEqual({ resultado: directo.body });
    expect(directo.body.series[0].meses[0].variacionBps).toBe('-5000');
    expect(await llamar('comparativa_yoy', { mes: 13 })).toMatchObject({
      isError: true,
      structuredContent: {
        resultado: { status: 400, errorCode: 'VALIDATION_ERROR' },
      },
    });
  });

  it('limita el token de obra a su ámbito y propaga 403/404 con referencia', async () => {
    const { tokens } = await createObraUser(app, admin, [obra]);
    const llamar = await conectar(tokens.accessToken);
    expect(
      await llamar('comparativa_yoy', { obra, agrupacion: 'centro' }),
    ).toMatchObject({
      structuredContent: { resultado: { series: [{ clave: centro }] } },
    });
    for (const [nombre, filtros, status, errorCode] of [
      ['comparativa_yoy', {}, 403, 'PERMISSION_DENIED'],
      ['pyg_comparable', { obra }, 403, 'PERMISSION_DENIED'],
      ['comparativa_yoy', { obra: otra }, 404, 'PROJECT_NOT_FOUND'],
    ] as const) {
      expect(await llamar(nombre, filtros)).toMatchObject({
        isError: true,
        structuredContent: {
          resultado: { status, errorCode, correlationId: expect.any(String) },
        },
      });
    }
  });

  it('aísla las dos herramientas por empresa y no revela dimensiones de otra sociedad', async () => {
    const companyId = await crearEmpresa('Otra empresa de pruebas');
    const email = `${randomUUID()}@prueba.invalid`;
    const password = `Prueba-${randomUUID()}-1!`;
    await getDb()
      .insert(users)
      .values({
        companyId,
        email,
        fullName: 'Lector de pruebas',
        role: 'lector',
        passwordHash: await hashPassword(password),
      });
    const otro = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    for (const nombre of ['comparativa_yoy', 'pyg_comparable']) {
      expect(await otro(nombre, { cuenta: '6291' })).toMatchObject({
        structuredContent: { resultado: { series: [] } },
      });
      for (const [dimension, errorCode] of [
        [{ obra }, 'PROJECT_NOT_FOUND'],
        [{ centro }, 'COST_CENTER_NOT_FOUND'],
      ] as const) {
        expect(await otro(nombre, dimension)).toMatchObject({
          isError: true,
          structuredContent: { resultado: { status: 404, errorCode } },
        });
      }
    }
    const original = await conectar(admin);
    expect(await original('comparativa_yoy', { cuenta: '6291' })).toMatchObject(
      {
        structuredContent: {
          resultado: {
            series: [{ clave: '6291', ytd: { actualCentimos: '700' } }],
          },
        },
      },
    );
    const auditoria = await authed(app, admin)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(auditoria.body.integra).toBe(true);
  });

  it('los cuatro informes 73.0 llegan por MCP y el rol obra no los ve', async () => {
    const informes = [
      ['balance_por_masas', { fecha: '2026-02-28' }],
      ['cambios_patrimonio_neto', { hasta: '2026-02-28' }],
      ['flujos_efectivo_mensuales', { hasta: '2026-02-28' }],
      ['sensibilidad_resultado', { fecha: '2026-02-28' }],
    ] as const;
    const jefe = (await createObraUser(app, admin, [obra])).tokens.accessToken;
    for (const token of [admin, jefe]) {
      const cliente = new Client({ name: 'prueba-informes', version: '1' });
      clientes.push(cliente);
      await cliente.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [resolve(mcp, 'dist/index.js')],
          env: { ERP_API_URL: await app.getUrl(), ERP_API_TOKEN: token },
          stderr: 'pipe',
        }),
      );
      for (const [name, args] of informes) {
        const r = await cliente.callTool({ name, arguments: args });
        if (token === jefe) {
          expect(r.isError).toBe(true);
          expect(JSON.stringify(r)).toContain('PERMISSION_DENIED');
          continue;
        }
        expect(r.isError).toBeFalsy();
        const { resultado } = r.structuredContent as {
          resultado: { filas: unknown[]; cuadra?: boolean };
        };
        expect(resultado.filas.length).toBeGreaterThan(5);
        expect(resultado.cuadra ?? true).toBe(true);
      }
    }
  });
});
