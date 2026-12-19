import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import type {
  AdjudicacionDto,
  IndicadoresComercialDto,
  LicitacionDto,
  LicitacionesDto,
  OfertaDto,
  OportunidadDetalleDto,
  OportunidadDto,
  OportunidadesDto,
  ParametrosComercialDto,
} from '@erp/shared';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
// Cifras sintéticas: 115.856,17 € de coste y 12 % de margen → 131.654,74 €.
const LINEAS = [
  {
    codigo: '01.01',
    concepto: 'Hormigón sintético',
    unidad: 'm3',
    cantidadMilesimas: '1000000',
    costeUnitarioCentimos: '8500',
    origen: 'manual',
  },
  {
    codigo: '01.02',
    concepto: 'Solado sintético',
    unidad: 'm2',
    cantidadMilesimas: '2500500',
    costeUnitarioCentimos: '1234',
    origen: 'manual',
  },
];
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

describe('Fase 68 · cliente MCP → stdio → HTTP → comercial, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  let administracion: string, lector: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-comercial', version: '1' });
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
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
  });
  afterEach(async () => {
    while (clientes.length) await clientes.pop()!.close();
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('estudia, aprueba, presenta y adjudica una oferta por MCP; el copiloto lo resume', async () => {
    const ad = await conectar(administracion);
    const ge = await conectar(gerente);
    const cliente = await createContact(app, admin, {
      kind: 'cliente',
      legalName: 'Promotora sintética MCP',
    });
    const op = datos<OportunidadDto>(
      await ad('crear_oportunidad', {
        codigo: 'OP-MCP-1',
        titulo: 'Edificio sintético MCP',
        clienteId: cliente.id,
        tipologia: 'residencial',
        contratacion: 'privada',
        importeEstimadoCentimos: '15000000',
        probabilidadPb: 4_000,
        fechaDecision: '2027-01-20',
      }),
    );
    expect(op).toMatchObject({ stage: 'prospecto', probabilityBps: 4000 });

    const v1 = datos<OfertaDto>(
      await ad('crear_oferta', {
        oportunidadId: op.id,
        lineas: LINEAS,
        margenObjetivoPb: 1_200,
      }),
    );
    expect(v1).toMatchObject({
      costCents: '11585617',
      saleCents: '13165474',
      marginBps: 1200,
    });
    datos(
      await ge('guardar_parametros_comerciales', { margenMinimoPb: 1_500 }),
    );
    expect(
      datos<ParametrosComercialDto>(await ad('parametros_comerciales')),
    ).toEqual({ margenMinimoPb: 1500, porDefecto: false, version: 1 });
    expect(
      await ad('presentar_oferta', { ofertaId: v1.id, version: v1.version }),
    ).toMatchObject(problema(409, 'BID_MARGIN_APPROVAL_REQUIRED'));
    const aprobada = datos<OfertaDto>(
      await ge('aprobar_margen_oferta', {
        ofertaId: v1.id,
        version: v1.version,
      }),
    );
    const presentada = datos<OfertaDto>(
      await ad('presentar_oferta', {
        ofertaId: v1.id,
        version: aprobada.version,
      }),
    );
    expect(presentada.status).toBe('presentada');
    datos(
      await ad('registrar_competidor', {
        ofertaId: v1.id,
        nombre: 'Competidor sintético',
        importeCentimos: '13900000',
      }),
    );
    const ficha = datos<OportunidadDetalleDto>(
      await ad('oportunidad_comercial', { oportunidadId: op.id }),
    );
    expect(ficha).toMatchObject({
      stage: 'presentada',
      clienteNombre: 'Promotora sintética MCP',
    });
    expect(ficha.ofertas[0]!.competidores).toHaveLength(1);
    expect(
      datos<{ items: OportunidadesDto }>(
        await ad('oportunidades_comerciales', { etapa: 'presentada' }),
      ).items,
    ).toEqual([
      expect.objectContaining({
        id: op.id,
        importeCentimos: '13165474',
        ponderadoCentimos: '5266190',
      }),
    ]);

    // Administración no adjudica; dirección sí, y nace la obra.
    const adj = {
      ofertaId: v1.id,
      version: presentada.version,
      codigoObra: 'OB-MCP-68',
      fechaAdjudicacion: '2026-12-10',
    };
    expect(await ad('adjudicar_oferta', adj)).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    const ganada = datos<AdjudicacionDto>(await ge('adjudicar_oferta', adj));
    expect(ganada).toMatchObject({
      status: 'adjudicada',
      obra: { code: 'OB-MCP-68', contractAmount: '131654.74' },
    });

    const lic = datos<LicitacionDto>(
      await ad('crear_licitacion', {
        expediente: 'EXP-MCP-1',
        organismo: 'Organismo sintético',
        titulo: 'Urbanización sintética',
        tipologia: 'obra_civil',
        valorEstimadoCentimos: '60000000',
        plazoMeses: 10,
        fechaLimite: '2027-01-20',
        grupo: 'G',
        subgrupo: 6,
      }),
    );
    expect(
      datos<{ items: LicitacionesDto }>(await ad('licitaciones_publicas'))
        .items,
    ).toEqual([expect.objectContaining({ id: lic.id, resultado: null })]);
    expect(
      datos(
        await ad('descartar_licitacion', {
          licitacionId: lic.id,
          version: lic.version,
          motivo: 'Sin interés comercial sintético',
        }),
      ),
    ).toMatchObject({ status: 'descartada' });

    const ind = datos<IndicadoresComercialDto>(
      await ad('indicadores_comerciales'),
    );
    expect(ind.tasaExito.total).toMatchObject({
      decididas: 1,
      adjudicadas: 1,
      tasaNumeroPb: 10000,
    });

    // El copiloto resume con las mismas cifras.
    expect(await preguntar(gerente, 'embudo_comercial', {})).toMatchObject({
      tasaExito: { total: { adjudicadas: 1, tasaImportePb: 10000 } },
      estudiosEnCurso: 0,
    });
    expect(
      await preguntar(gerente, 'oportunidad_comercial', {
        oportunidadId: op.id,
      }),
    ).toMatchObject({
      codigo: 'OP-MCP-1',
      etapa: 'adjudicada',
      ofertas: [
        {
          version: 1,
          estado: 'adjudicada',
          ventaCents: '13165474',
          margenPb: 1200,
          competidores: [{ nombre: 'Competidor sintético', ganador: false }],
        },
      ],
    });
  }, 120_000);

  it('roles, entradas no válidas y oportunidad ajena', async () => {
    const obra = await createProject(app, admin);
    const jefe = await conectar(
      (await createObraUser(app, admin, [obra.id])).tokens.accessToken,
    );
    expect(await jefe('oportunidades_comerciales')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    const le = await conectar(lector);
    expect(
      datos<{ items: unknown[] }>(await le('oportunidades_comerciales')).items,
    ).toEqual([]);
    expect(
      await le('crear_oportunidad', {
        codigo: 'OP-LECTOR',
        titulo: 'No debería crearse',
        tipologia: 'otra',
        contratacion: 'privada',
        probabilidadPb: 100,
      }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));

    const a = await conectar(administracion);
    for (const [n, d] of [
      ['oportunidad_comercial', { oportunidadId: 'no-es-uuid' }],
      ['oportunidades_comerciales', { etapa: 'ganada' }],
      ['indicadores_comerciales', { periodo: '2026-13' }],
      ['crear_oferta', { oportunidadId: obra.id, lineas: [] }],
      ['crear_licitacion', { expediente: 'X', valorEstimadoCentimos: '0' }],
    ] as const)
      expect(await a(n, d)).toMatchObject({
        isError: true,
        structuredContent: { resultado: { status: 400 } },
      });
    expect(
      await a('oportunidad_comercial', {
        oportunidadId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toMatchObject(problema(404, 'OPPORTUNITY_NOT_FOUND'));
    await expect(
      preguntar(lector, 'embudo_comercial', {}),
    ).resolves.toMatchObject({ estudiosEnCurso: 0 });
  }, 120_000);
});
