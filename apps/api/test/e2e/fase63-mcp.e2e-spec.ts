import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { documents, getDb, users } from '@erp/db';
import {
  hoyMadrid,
  type EvaluacionUmbralesDto,
  type ObligacionCalendarioDto,
  type ObligacionDto,
  type SituacionUmbralesDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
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
const motivo = 'Motivo sintético de prueba';
const ANIO = Number(hoyMadrid().slice(0, 4));
// Límites y plazos sintéticos: ninguno es un valor legal.
const norma = 'Norma sintética de prueba';
const umbral = {
  ejercicio: ANIO,
  codigo: 'fraccionado_base',
  limites: [{ magnitud: 'cifra_negocios', valor: '500000' }],
  minimoLimites: 1,
  mide: 'anterior',
  comparador: 'mayor',
  rige: 'superado',
  consecuencia: 'Consecuencia sintética',
  norma,
};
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
const datos = <T>(r: Record<string, unknown>) => {
  if (r.isError) throw new Error(JSON.stringify(r.structuredContent));
  return (r.structuredContent as { resultado: T }).resultado;
};

describe('Fase 63 · cliente MCP → stdio → HTTP → cumplimiento, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-cumplimiento', version: '1' });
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
  const venta = (fecha: string, euros: number) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: [
          { cuenta: '5720', debe: euros },
          { cuenta: '7050', haber: euros },
        ],
      })
      .expect(201);
  const alertas = async (c: Llamar, d: object = {}) =>
    datos<{ alertas: { codigo: string; referencias: string[] }[] }>(
      await c('alertas_cumplimiento', { ejercicio: ANIO, ...d }),
    ).alertas;
  const codigos = async (c: Llamar) => (await alertas(c)).map((a) => a.codigo);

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
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect((r) => expect([200, 201]).toContain(r.status));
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

  it('umbral, alertas y evaluación con la decisión de otra persona', async () => {
    const a = await conectar(admin);
    const g = await conectar(gerente);
    expect(await codigos(a)).toEqual(['sin_calendario', 'sin_catalogo']);
    await venta(`${ANIO - 1}-05-05`, 5_000.01);
    expect(await a('fijar_umbral_legal', { ...umbral, norma: '' })).toEqual(
      expect.objectContaining({ isError: true }),
    );
    datos(await a('fijar_umbral_legal', umbral));
    expect(await a('fijar_umbral_legal', umbral)).toMatchObject(
      problema(428, 'PRECONDITION_REQUIRED'),
    );
    // Sin saber cómo estaba antes, haberlo superado se avisa igual.
    expect((await alertas(a))[0]).toMatchObject({
      codigo: 'umbral_cruzado',
      referencias: [expect.stringContaining('se supera')],
    });

    const s = datos<SituacionUmbralesDto>(
      await a('situacion_umbrales', { ejercicio: ANIO }),
    );
    expect(s.umbrales[0]).toMatchObject({
      superado: true,
      vigente: true,
      limites: [{ valor: '500001' }],
    });
    const m = s.magnitudes.find((x) => x.ejercicio === ANIO - 1)!;
    const e = datos<EvaluacionUmbralesDto>(
      await a('proponer_evaluacion_umbrales', {
        ejercicio: ANIO - 1,
        huella: m.huella,
        declaradas: [{ magnitud: 'cifra_negocios', valor: '400000' }],
        referencia: 'Cuentas sintéticas',
      }),
    );
    expect(await codigos(a)).toContain('evaluacion_pendiente');
    const aprobar = { id: e.id, version: 1, estado: 'aprobada' };
    expect(await a('decidir_evaluacion_umbrales', aprobar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    datos(await g('decidir_evaluacion_umbrales', aprobar));
    // Lo declarado, por debajo del límite, deja sin efecto el cruce.
    expect(await codigos(a)).not.toContain('umbral_cruzado');
    await venta(`${ANIO - 1}-06-05`, 1);
    expect(await codigos(a)).toContain('evaluacion_desfasada');
  });

  it('calendario: vencidas, evidencia, reapertura y descarte', async () => {
    const a = await conectar(admin);
    const regla = { desde: 'cierre', norma };
    datos(
      await a('generar_calendario_societario', {
        ejercicio: ANIO - 2,
        obligaciones: [
          { ...regla, tipo: 'formulacion', meses: 3 },
          { ...regla, tipo: 'legalizacion_libros', meses: 4 },
        ],
      }),
    );
    // Una obligación vencida de otro ejercicio también se avisa.
    const vencida = async () =>
      (await alertas(a)).find((x) => x.codigo === 'obligacion_vencida')
        ?.referencias.length;
    expect(await vencida()).toBe(2);
    expect(await codigos(a)).toContain('obligacion_sin_responsable');
    const lista = datos<{ obligaciones: ObligacionCalendarioDto[] }>(
      await a('calendario_societario', { ejercicio: ANIO - 2 }),
    ).obligaciones;
    expect(lista.map((o) => o.semaforo)).toEqual(['vencida', 'vencida']);

    const { responsables } = datos<{
      responsables: { id: string; nombre: string }[];
    }>(await a('responsables_cumplimiento'));
    expect(responsables).toHaveLength(2);
    expect(Object.keys(responsables[0]).sort()).toEqual(['id', 'nombre']);
    const asignada = datos<ObligacionDto>(
      await a('editar_obligacion_societaria', {
        id: lista[0].id,
        version: 1,
        responsableId: responsables[0].id,
      }),
    );
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [doc] = await getDb()
      .insert(documents)
      .values({
        companyId,
        storageKey: `prueba/${fileSha256}`,
        fileName: 'acta.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    const prueba = {
      id: asignada.id,
      documentoId: doc.id,
      fecha: `${ANIO - 1}-02-01`,
      referencia: 'Acta 1',
    };
    expect(
      await a('aportar_evidencia_societaria', { ...prueba, version: 1 }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos<ObligacionDto>(
        await a('aportar_evidencia_societaria', { ...prueba, version: 2 }),
      ),
    ).toMatchObject({ estado: 'cumplida', evidencia: { sha256: fileSha256 } });
    expect(await vencida()).toBe(1);
    datos(
      await a('reabrir_obligacion_societaria', {
        id: asignada.id,
        version: 3,
        motivo,
      }),
    );
    const descartar = { id: lista[1].id, version: 1, motivo };
    const adm = await conectar(
      (await createUserWithRole(app, admin, 'administracion')).accessToken,
    );
    expect(
      await adm('descartar_obligacion_societaria', descartar),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    datos(await a('descartar_obligacion_societaria', descartar));
    expect(await vencida()).toBe(1);
  });

  it('el copiloto responde con los permisos de quien pregunta', async () => {
    datos(await (await conectar(admin))('fijar_umbral_legal', umbral));
    const preguntar = (
      token: string,
      name: string,
      input: Record<string, unknown>,
    ) => {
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
      ).executeTool(name, input, token);
    };
    const r = await preguntar(admin, 'umbrales_legales', { ejercicio: ANIO });
    expect(r).toMatchObject({
      ejercicio: ANIO,
      umbrales: [{ codigo: 'fraccionado_base' }],
      alertas: expect.arrayContaining([
        expect.objectContaining({ codigo: 'sin_catalogo' }),
      ]),
    });
    expect(
      await preguntar(admin, 'calendario_societario', { anio: ANIO }),
    ).toMatchObject({ obligaciones: [] });
    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    await expect(
      preguntar(jefe, 'umbrales_legales', { ejercicio: ANIO }),
    ).rejects.toThrow('403');
  });

  it('roles y empresas: sin acceso para obra y cada token ve lo suyo', async () => {
    const a = await conectar(admin);
    datos(await a('fijar_umbral_legal', umbral));
    const obra = await createProject(app, admin);
    const jefe = await conectar(
      (await createObraUser(app, admin, [obra.id])).tokens.accessToken,
    );
    for (const [n, d] of [
      ['alertas_cumplimiento', { ejercicio: ANIO }],
      ['situacion_umbrales', { ejercicio: ANIO }],
      ['calendario_societario', { anio: ANIO }],
      ['responsables_cumplimiento', {}],
    ] as const)
      expect(await jefe(n, d)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );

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
      datos<SituacionUmbralesDto>(
        await b('situacion_umbrales', { ejercicio: ANIO }),
      ).umbrales,
    ).toEqual([]);
    expect(datos(await b('responsables_cumplimiento'))).toEqual({
      responsables: [{ id: expect.any(String), nombre: 'Usuario ajeno' }],
    });
  });
});
