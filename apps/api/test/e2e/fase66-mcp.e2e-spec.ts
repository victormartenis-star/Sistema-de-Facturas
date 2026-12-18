import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { getDb, users } from '@erp/db';
import type {
  AcuerdoMarcoDto,
  AlertaCompraDto,
  BancoPreciosDto,
  ExcepcionCompraDto,
  IndicadoresComprasDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createPhase,
  createProject,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
// Cifras sintéticas. El comparativo se adjudica hoy.
const MES = new Date().toISOString().slice(0, 7);
const HOY = new Date().toISOString().slice(0, 10);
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

describe('Fase 66 · cliente MCP → stdio → HTTP → compra estratégica, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-compra-estrategica', version: '1' });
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

  /**
   * Comparativo de tabiquería: presupuesto 2.000 €, ofertas de 1.800, 1.900
   * y 1.700, adjudicado a la de 1.900, que no es la más barata.
   */
  async function comparativo() {
    const obra = await createProject(app, admin);
    const fase = await createPhase(app, admin, obra.id);
    const b = await createBudget(app, admin, obra.id);
    const partida = await addBudgetItem(app, admin, b.id, {
      name: 'Tabiquería de ladrillo',
      unit: 'm2',
      unitPrice: 20,
      quantity: 100,
      phaseId: fase.id,
    });
    const c = (
      await authed(app, admin)
        .post('/comparativos')
        .send({ projectId: obra.id, phaseId: fase.id, title: 'Tabiquería' })
        .expect(201)
    ).body;
    const ofertas: string[] = [];
    for (const [nombre, precio] of [
      ['Tabiques X SL', 18],
      ['Tabiques Y SL', 19],
      ['Tabiques Z SL', 17],
    ] as const) {
      const contacto = await createContact(app, admin, {
        kind: 'proveedor',
        legalName: nombre,
      });
      ofertas.push(
        (
          await authed(app, admin)
            .post(`/comparativos/${c.id}/ofertas`)
            .send({
              contactId: contacto.id,
              lineas: [
                { budgetItemId: partida.id, unitPrice: precio, quantity: 100 },
              ],
            })
            .expect(201)
        ).body.id,
      );
    }
    await authed(app, admin)
      .post(`/comparativos/${c.id}/adjudicar`)
      .send({ ofertaId: ofertas[1] })
      .expect(201);
    return { obraId: obra.id as string, comparativoId: c.id as string };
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

  it('banco con índices, excepción y acuerdo con SoD, evaluación y copiloto', async () => {
    const { comparativoId } = await comparativo();
    const a = await conectar(admin);
    const g = await conectar(gerente);

    // Banco: la adjudicación ya está; dos altas manuales dan la referencia.
    const clave = randomUUID();
    const alta = {
      concepto: 'Tabiquería de ladrillo',
      unidad: 'm2',
      precioCentimos: '2000',
      fecha: HOY,
      clave,
    };
    const p1 = datos(await a('alta_precio_manual', alta));
    // Reintento con la misma clave: el mismo precio, sin duplicar.
    expect(datos(await a('alta_precio_manual', alta)).id).toBe(p1.id);
    expect(
      await a('alta_precio_manual', { ...alta, precioCentimos: '2100' }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    datos(
      await a('alta_precio_manual', {
        ...alta,
        precioCentimos: '2100',
        clave: undefined,
      }),
    );
    expect(
      datos<{ incorporados: number }>(await a('sincronizar_banco_precios')),
    ).toEqual({ incorporados: 0 });

    // Índice: alta sin versión; corregirlo la exige.
    const ind = datos(
      await a('fijar_indice_precio', {
        serie: 'ipc-obra',
        periodo: MES,
        valorMilesimas: 100000,
      }),
    );
    expect(
      await a('fijar_indice_precio', {
        serie: 'ipc-obra',
        periodo: MES,
        valorMilesimas: 101000,
      }),
    ).toMatchObject(problema(428, 'PRECONDITION_REQUIRED'));
    datos(
      await a('fijar_indice_precio', {
        serie: 'ipc-obra',
        periodo: MES,
        valorMilesimas: 101000,
        version: ind.version,
      }),
    );
    const b = datos<BancoPreciosDto>(
      await a('banco_precios', {
        q: 'tabiqueria',
        unidad: 'm2',
        serie: 'ipc-obra',
      }),
    );
    expect(b.items).toHaveLength(3);
    expect(b.referencia).toMatchObject({ n: 3, medianaCents: '2000' });
    expect(b.serie).toMatchObject({ valorMilesimas: '101000' });
    const adjudicado = b.items.find((i) => i.origen === 'comparativo')!;
    expect(adjudicado).toMatchObject({
      precioCentimos: '1900',
      precioActualizadoCentimos: '1900',
      proveedor: { nombre: 'Tabiques Y SL' },
    });

    // Cuadro: ahorro de 100 € y adjudicación no a la más barata.
    const k = datos<IndicadoresComprasDto>(
      await a('cuadro_compras', { periodo: MES }),
    );
    expect(k).toMatchObject({
      cerrado: false,
      ahorro: { ahorroCents: '10000', ahorroPb: 500 },
      disciplina: { lotes: 1, noMasBarato: 1, sinJustificar: 1 },
    });
    expect(
      datos<{ items: AlertaCompraDto[] }>(await a('alertas_compras')).items,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tipo: 'lote_sin_justificar' }),
      ]),
    );

    // Excepción: la pide administración y no la decide quien la pidió.
    const e = datos<ExcepcionCompraDto>(
      await a('pedir_excepcion_compra', {
        lote: 'comparativo',
        loteId: comparativoId,
        tipo: 'no_mas_barato',
        motivo: 'Plazo de entrega sintético más corto',
      }),
    );
    const decision = { id: e.id, aprobar: true, nota: 'De acuerdo' };
    expect(
      await a('decidir_excepcion_compra', { ...decision, version: e.version }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      datos(
        await g('decidir_excepcion_compra', {
          ...decision,
          version: e.version,
        }),
      ),
    ).toMatchObject({ estado: 'aprobada' });
    expect(
      datos<IndicadoresComprasDto>(await a('cuadro_compras', { periodo: MES }))
        .disciplina.sinJustificar,
    ).toBe(0);

    // Acuerdo marco: lo crea administración y lo firma otra persona.
    const acuerdo = datos<AcuerdoMarcoDto>(
      await a('crear_acuerdo_marco', {
        codigo: 'AM-TAB',
        proveedorId: adjudicado.proveedor!.id,
        familia: 'tabiquería',
        desde: HOY,
        hasta: `${Number(HOY.slice(0, 4)) + 1}${HOY.slice(4)}`,
        plazoPagoDias: 60,
        tramos: [{ desdeCentimos: '0', pb: 100 }],
      }),
    );
    expect(
      await a('activar_acuerdo_marco', {
        id: acuerdo.id,
        version: acuerdo.version,
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      datos(
        await g('activar_acuerdo_marco', {
          id: acuerdo.id,
          version: acuerdo.version,
        }),
      ),
    ).toMatchObject({ estado: 'vigente', version: acuerdo.version + 1 });
    expect(
      datos<{ items: unknown[] }>(
        await a('acuerdos_marco', { estado: 'vigente' }),
      ).items,
    ).toHaveLength(1);

    // Evaluación del proveedor adjudicado.
    expect(
      datos(
        await a('evaluar_proveedor', {
          proveedorId: adjudicado.proveedor!.id,
          fecha: HOY,
          familia: 'tabiquería',
          calidad: 80,
          plazo: 70,
          prl: 90,
        }),
      ),
    ).toMatchObject({ resultado: 'homologado' });
    expect(
      datos<{ items: unknown[] }>(
        await a('evaluaciones_proveedor', {
          proveedorId: adjudicado.proveedor!.id,
        }),
      ).items,
    ).toHaveLength(1);

    // El copiloto resume con las mismas cifras.
    expect(
      await preguntar(admin, 'precio_de_mercado', {
        q: 'tabiqueria',
        unidad: 'm2',
      }),
    ).toMatchObject({
      referencia: { n: 3, medianaCents: '2000' },
      precios: 3,
    });
    const v = await preguntar(admin, 'cuadro_compras', { periodo: MES });
    expect(v).toMatchObject({
      ahorro: { ahorroCents: '10000' },
      disciplina: { sinJustificar: 0 },
      acuerdos: { vigentes: 1 },
      lotesSinJustificar: [],
    });
  }, 120_000);

  it('roles, entradas no válidas y otra empresa', async () => {
    const { obraId } = await comparativo();
    const tokenJefe = (await createObraUser(app, admin, [obraId])).tokens
      .accessToken;
    const jefe = await conectar(tokenJefe);
    // El jefe de obra consulta el banco, pero no el cuadro ni escribe.
    expect(
      datos<BancoPreciosDto>(await jefe('banco_precios', { q: 'tabiqueria' }))
        .items,
    ).toHaveLength(1);
    expect(await jefe('cuadro_compras', { periodo: MES })).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    expect(
      await jefe('alta_precio_manual', {
        concepto: 'Precio del jefe',
        unidad: 'ud',
        precioCentimos: '100',
        fecha: HOY,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 403 } },
    });
    await expect(
      preguntar(tokenJefe, 'cuadro_compras', { periodo: MES }),
    ).rejects.toThrow('403');

    const a = await conectar(admin);
    for (const [n, d] of [
      ['evaluaciones_proveedor', { proveedorId: 'no-es-uuid' }],
      ['cuadro_compras', { periodo: '2026-13' }],
      ['banco_precios', { q: 'tabiqueria', extra: 1 }],
      ['crear_acuerdo_marco', { codigo: 'AM-1', plazoPagoDias: 'x' }],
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
    const otro = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(
      datos<BancoPreciosDto>(await otro('banco_precios', { q: 'tabiqueria' }))
        .items,
    ).toEqual([]);
    expect(
      datos<IndicadoresComprasDto>(
        await otro('cuadro_compras', { periodo: MES }),
      ).lotes,
    ).toEqual([]);
  }, 120_000);
});
