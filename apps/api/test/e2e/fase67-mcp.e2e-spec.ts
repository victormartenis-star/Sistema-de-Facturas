import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { certifications, contratosObra, getDb } from '@erp/db';
import type {
  ClasificacionDto,
  FormulaRevisionDto,
  GarantiasContratoDto,
  ImportacionIndicesDto,
  RequisitoClasificacionDto,
  RevisionContratoDto,
  RevisionPreciosDto,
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
// Cifras sintéticas: las del test de oro de la Fase 67 (Kt 1,035).
const FORMULA = {
  tipo: 'oficial',
  referencia: 'Fórmula sintética MCP',
  terminos: [
    { indice: 'C', coeficientePb: 1_500 },
    { indice: 'S', coeficientePb: 2_000 },
    { indice: 'E', coeficientePb: 1_000 },
  ],
  fijoPb: 5_500,
  periodoBase: '2023-12',
  fechaFormalizacion: '2024-01-10',
};
const INDICES = {
  fuente: 'Serie sintética de pruebas',
  indices: [
    { codigo: 'C', periodo: '2023-12', valor: '1.2', definitivo: true },
    { codigo: 'S', periodo: '2023-12', valor: '2', definitivo: true },
    { codigo: 'E', periodo: '2023-12', valor: '1.5', definitivo: true },
    { codigo: 'C', periodo: '2026-03', valor: '1.32', definitivo: true },
    { codigo: 'S', periodo: '2026-03', valor: '2.3', definitivo: true },
    { codigo: 'E', periodo: '2026-03', valor: '1.35' },
  ],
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
const datos = <T = { id: string; version: number }>(
  r: Record<string, unknown>,
) => {
  if (r.isError) throw new Error(JSON.stringify(r.structuredContent));
  return (r.structuredContent as { resultado: T }).resultado;
};

describe('Fase 67 · cliente MCP → stdio → HTTP → revisión de precios, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string, gerente2: string;
  let administracion: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-revision-precios', version: '1' });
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

  /** Obra, cliente y contrato de 1.000.000 € con la certificación de marzo. */
  async function contrato() {
    const obra = await createProject(app, admin);
    const cliente = await createContact(app, admin, {
      kind: 'cliente',
      legalName: 'Administración sintética MCP',
    });
    const [c] = await getDb()
      .insert(contratosObra)
      .values({
        companyId,
        projectId: obra.id,
        contactId: cliente.id,
        tipo: 'cliente',
        importe: '1000000.00',
        fechaFirma: '2024-01-10',
        retencionPct: '0.00',
      })
      .returning();
    const [cert] = await getDb()
      .insert(certifications)
      .values({
        companyId,
        projectId: obra.id,
        seq: 1,
        certDate: '2026-03-31',
        cumulativePct: '0.00',
        cumulativeAmount: '350000.00',
        periodAmount: '200000.00',
      })
      .returning();
    return { obraId: obra.id as string, id: c!.id, certId: cert!.id };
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
    gerente2 = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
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

  it('índices, fórmula con SoD, cálculo, factura, clasificación, garantías y copiloto', async () => {
    const c = await contrato();
    const g = await conectar(gerente);
    const g2 = await conectar(gerente2);
    const ad = await conectar(administracion);
    const a = await conectar(admin);

    expect(
      datos<ImportacionIndicesDto>(
        await ad('importar_indices_oficiales', { ...INDICES, clave: 'i-1' }),
      ),
    ).toMatchObject({ importados: 6, sinCambios: 0 });
    // Repetir la misma clave devuelve lo mismo y no duplica.
    expect(
      datos<ImportacionIndicesDto>(
        await ad('importar_indices_oficiales', { ...INDICES, clave: 'i-1' }),
      ).importados,
    ).toBe(6);
    expect(
      await ad('importar_indices_oficiales', {
        ...INDICES,
        fuente: 'Otra fuente sintética',
        clave: 'i-1',
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(
      datos<{ items: unknown[] }>(await g('indices_oficiales', { codigo: 'C' }))
        .items,
    ).toHaveLength(2);

    const borrador = datos<FormulaRevisionDto>(
      await g('crear_formula_revision', { contratoId: c.id, ...FORMULA }),
    );
    expect(borrador).toMatchObject({ status: 'borrador', minMonths: 24 });
    const activar = { contratoId: c.id, formulaId: borrador.id };
    expect(
      await g('activar_formula_revision', {
        ...activar,
        version: borrador.version,
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      await g2('activar_formula_revision', { ...activar, version: 99 }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 409 } },
    });
    const vigente = datos<FormulaRevisionDto>(
      await g2('activar_formula_revision', {
        ...activar,
        version: borrador.version,
      }),
    );
    expect(vigente.terms.map((t) => t.baseMicro)).toEqual([
      '1200000',
      '2000000',
      '1500000',
    ]);

    const rev = datos<RevisionPreciosDto>(
      await ad('calcular_revision_precios', {
        contratoId: c.id,
        certificationId: c.certId,
      }),
    );
    expect(rev).toMatchObject({
      ktMicro: '1035000',
      amountCents: '525000',
      provisional: true,
      status: 'calculada',
    });
    const facturar = {
      contratoId: c.id,
      revisionId: rev.id,
      version: rev.version,
      invoiceNumber: 'REV-MCP-1',
      issueDate: '2026-04-15',
    };
    expect(await ad('facturar_revision_precios', facturar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(await a('facturar_revision_precios', facturar)).toMatchObject(
      problema(409, 'PRICE_REVISION_CERTIFICATION_NOT_INVOICED'),
    );
    await getDb().execute(
      sql`UPDATE certifications SET status = 'facturada' WHERE id = ${c.certId}`,
    );
    const facturada = datos<RevisionPreciosDto>(
      await a('facturar_revision_precios', facturar),
    );
    expect(facturada).toMatchObject({ status: 'facturada' });
    expect(facturada.invoiceId).toBeTruthy();
    const resumen = datos<RevisionContratoDto>(
      await g('revision_precios_contrato', { contratoId: c.id }),
    );
    expect(resumen.revisiones).toHaveLength(1);
    expect(resumen.pendientes).toHaveLength(0);

    // Clasificación C-2 categoría 3; una obra de 600.000 € en 12 meses pide la 3.
    expect(
      await ad('registrar_clasificacion_contratista', {
        grupo: 'C',
        subgrupo: 2,
        categoria: 3,
        fechaResolucion: '2025-01-01',
        caducidad: '2099-01-01',
      }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    expect(
      datos<ClasificacionDto>(
        await g('registrar_clasificacion_contratista', {
          grupo: 'C',
          subgrupo: 2,
          categoria: 3,
          fechaResolucion: '2025-01-01',
          caducidad: '2099-01-01',
        }),
      ),
    ).toMatchObject({ groupCode: 'C', category: 3 });
    const requisito = {
      grupo: 'C',
      subgrupo: 2,
      valorEstimadoCentimos: '60000000',
      plazoMeses: 12,
    };
    expect(
      datos<RequisitoClasificacionDto>(
        await ad('requisito_clasificacion', requisito),
      ),
    ).toMatchObject({ exigible: true, categoriaExigida: 3, cumple: true });
    expect(
      datos<{ items: ClasificacionDto[] }>(
        await ad('clasificacion_contratista'),
      ).items[0],
    ).toMatchObject({ estado: 'vigente' });

    expect(
      datos<GarantiasContratoDto>(
        await ad('garantias_contrato', { contratoId: c.id }),
      ),
    ).toMatchObject({
      avales: [],
      definitivaExigible: '50000.00',
      faltaDefinitiva: '50000.00',
    });
    expect(
      datos<{ items: unknown[] }>(
        await ad('intereses_demora_contrato', { contratoId: c.id }),
      ).items,
    ).toEqual([]);

    // El copiloto resume con las mismas cifras.
    expect(
      await preguntar(gerente, 'revision_precios_contrato', {
        contratoId: c.id,
      }),
    ).toMatchObject({
      formula: { referencia: FORMULA.referencia, decimalesKt: 3 },
      facturadoCents: '525000',
      calculadoCents: '0',
      provisionales: 1,
      revisiones: [{ periodo: '2026-03', ktMicro: '1035000' }],
      sinRevisar: [],
    });
    expect(
      await preguntar(gerente, 'requisito_clasificacion', requisito),
    ).toMatchObject({ categoriaPropia: 3, cumple: true });
  }, 120_000);

  it('roles, entradas no válidas y otra empresa', async () => {
    const c = await contrato();
    const tokenJefe = (await createObraUser(app, admin, [c.obraId])).tokens
      .accessToken;
    const jefe = await conectar(tokenJefe);
    // El jefe de obra consulta la revisión de su obra, no las garantías.
    expect(
      datos<RevisionContratoDto>(
        await jefe('revision_precios_contrato', { contratoId: c.id }),
      ),
    ).toMatchObject({ formulas: [], pendientes: [] });
    expect(
      await jefe('garantias_contrato', { contratoId: c.id }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    expect(
      await jefe('crear_formula_revision', { contratoId: c.id, ...FORMULA }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    await expect(
      preguntar(tokenJefe, 'requisito_clasificacion', {
        grupo: 'C',
        subgrupo: 2,
        valorEstimadoCentimos: '1',
        plazoMeses: 1,
      }),
    ).resolves.toMatchObject({ exigible: false, cumple: true });

    const a = await conectar(admin);
    for (const [n, d] of [
      ['revision_precios_contrato', { contratoId: 'no-es-uuid' }],
      ['revision_precios_contrato', { contratoId: c.id, extra: 1 }],
      ['indices_oficiales', { desde: '2026-13' }],
      ['requisito_clasificacion', { grupo: 'Z', subgrupo: 1 }],
      ['crear_formula_revision', { contratoId: c.id, ...FORMULA, fijoPb: 1 }],
      ['calcular_revision_precios', { contratoId: c.id }],
      ['registrar_clasificacion_contratista', { grupo: 'C', subgrupo: 'x' }],
    ] as const)
      expect(await a(n, d)).toMatchObject({
        isError: true,
        structuredContent: { resultado: { status: 400 } },
      });
    // Un contrato que no existe para la empresa es 404.
    expect(
      await a('revision_precios_contrato', {
        contratoId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toMatchObject(problema(404, 'CONTRACT_NOT_FOUND'));
  }, 120_000);
});
