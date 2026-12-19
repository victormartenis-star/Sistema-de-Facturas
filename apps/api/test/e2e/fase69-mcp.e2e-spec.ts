import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import type {
  ComparativaPlanDto,
  FuentesPlanDto,
  PlanCalculadoDto,
  PlanDetalleDto,
  PlanFinancieroDto,
  PlanesFinancierosDto,
  ReestimacionPlanDto,
  SimulacionPlanDto,
} from '@erp/shared';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

const mcp = resolve(__dirname, '../../../mcp');
const doce = (v: string) => Array.from({ length: 12 }, () => v);
// Cifras sintéticas: ventas de 100.000 €/mes con un 60 % de coste.
const PLAN = {
  codigo: 'P-MCP-2026',
  nombre: 'Presupuesto sintético MCP',
  tipo: 'presupuesto',
  inicio: '2026-04',
  meses: 12,
  palancas: {
    ventas: doce('10000000'),
    costeVentasPb: 6_000,
    personalMensualCentimos: '1500000',
    estructuraMensualCentimos: '500000',
    amortizacionMensualCentimos: '0',
    pmcDias: 30,
    pmpDias: 30,
    tipoInteresPb: 0,
    amortizacionDeudaMensualCentimos: '0',
    cajaMinimaCentimos: '5000000',
  },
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

describe('Fase 69 · cliente MCP → stdio → HTTP → plan financiero, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  let administracion: string, lector: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-plan-financiero', version: '1' });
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

  const asiento = (
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: `Prueba sintética ${fecha}`, lineas })
      .expect(201);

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

  it('crea, escenariza, aprueba, reestima, compara y simula por MCP; el copiloto lo resume', async () => {
    // Mayor hasta marzo: caja 290.000, clientes 100.000, proveedores 60.000.
    await asiento('2026-01-10', [
      { cuenta: '5720', debe: 300_000 },
      { cuenta: '1000', haber: 300_000 },
    ]);
    await asiento('2026-02-15', [
      { cuenta: '4300', debe: 100_000 },
      { cuenta: '7000', haber: 100_000 },
    ]);
    await asiento('2026-02-20', [
      { cuenta: '6000', debe: 60_000 },
      { cuenta: '4000', haber: 60_000 },
    ]);
    await asiento('2026-03-31', [
      { cuenta: '6400', debe: 10_000 },
      { cuenta: '5720', haber: 10_000 },
    ]);
    const ad = await conectar(administracion);
    const ge = await conectar(gerente);

    const f = datos<FuentesPlanDto>(
      await ad('fuentes_plan_financiero', { inicio: '2026-04', meses: 12 }),
    );
    expect(f).toMatchObject({
      aperturaCuadra: true,
      apertura: { caja: '29000000', patrimonioNeto: '33000000' },
    });

    // Alta idempotente: la misma clave devuelve el mismo plan.
    const c = datos<PlanCalculadoDto>(
      await ad('crear_plan_financiero', { ...PLAN, clave: 'clave-mcp-69' }),
    );
    expect(c).toMatchObject({
      status: 'borrador',
      openingSource: 'mayor',
      version: 1,
      resumen: { descuadreMaximo: '0', meses: 12 },
    });
    expect(c).not.toHaveProperty('companyId');
    expect(
      datos<PlanCalculadoDto>(
        await ad('crear_plan_financiero', { ...PLAN, clave: 'clave-mcp-69' }),
      ).id,
    ).toBe(c.id);
    expect(
      await ad('crear_plan_financiero', {
        ...PLAN,
        codigo: 'P-OTRO',
        clave: 'clave-mcp-69',
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));

    // Corrección con If-Match: sin versión no sale; con la leída, recalcula.
    expect(
      await ad('editar_plan_financiero', { planId: c.id, ...PLAN }),
    ).toMatchObject({ isError: true });
    const e = datos<PlanCalculadoDto>(
      await ad('editar_plan_financiero', {
        planId: c.id,
        version: 1,
        ...PLAN,
        palancas: { ...PLAN.palancas, pmpDias: 60 },
      }),
    );
    expect(e.version).toBe(2);
    expect(
      await ad('editar_plan_financiero', { planId: c.id, version: 1, ...PLAN }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));

    const pes = datos<PlanCalculadoDto>(
      await ad('crear_escenario_plan', {
        planId: c.id,
        escenario: 'pesimista',
        codigo: 'P-MCP-PES',
      }),
    );
    expect(pes).toMatchObject({ scenario: 'pesimista', basePlanId: c.id });
    expect(BigInt(pes.resumen.ventas) < BigInt(e.resumen.ventas)).toBe(true);
    const ficha = datos<PlanDetalleDto>(
      await ad('plan_financiero', { planId: c.id }),
    );
    expect(ficha.calculo!.meses).toHaveLength(12);
    expect(ficha.escenarios).toEqual([
      expect.objectContaining({ id: pes.id, escenario: 'pesimista' }),
    ]);
    expect(
      datos<{ items: PlanesFinancierosDto }>(
        await ad('planes_financieros', { estado: 'borrador' }),
      ).items.map((p) => p.code),
    ).toEqual(expect.arrayContaining(['P-MCP-2026', 'P-MCP-PES']));

    // Aprueba dirección: administración no puede; el presupuesto se congela.
    expect(
      await ad('aprobar_plan_financiero', { planId: c.id, version: 2 }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    const ap = datos<PlanFinancieroDto>(
      await ge('aprobar_plan_financiero', { planId: c.id, version: 2 }),
    );
    expect(ap).toMatchObject({ status: 'aprobado', version: 3 });

    // Reestimación tras cerrar abril.
    expect(
      await ad('reestimar_plan_financiero', { planId: c.id }),
    ).toMatchObject(problema(409, 'FINANCIAL_PLAN_NO_CLOSED_MONTH'));
    await asiento('2026-04-15', [
      { cuenta: '4300', debe: 90_000 },
      { cuenta: '7000', haber: 90_000 },
    ]);
    await authed(app, admin)
      .post('/contabilidad/periodos/2026/4/cerrar')
      .expect(200);
    const re = datos<ReestimacionPlanDto>(
      await ad('reestimar_plan_financiero', { planId: c.id }),
    );
    expect(re).toMatchObject({ cierre: '2026-04', mesesReales: 1 });
    const cmp = datos<ComparativaPlanDto>(
      await ad('comparativa_plan_financiero', { planId: c.id }),
    );
    expect(cmp).toMatchObject({
      presupuestoRunId: ap.approvedRunId,
      forecastRunId: re.id,
      reestimacionPendiente: false,
    });
    expect(cmp.meses[0]).toMatchObject({
      periodo: '2026-04',
      presupuesto: { ventas: '10000000' },
      real: { ventas: '9000000' },
      desviacionReal: { ventas: '-1000000' },
    });

    // Simulación sin escritura.
    const sim = datos<SimulacionPlanDto>(
      await ad('simular_plan_financiero', {
        planId: c.id,
        decisiones: [
          { tipo: 'dividendo', importeCentimos: '1000000', periodo: '2026-12' },
        ],
        tensiones: [{ tipo: 'caida_ventas', pb: 3_000 }],
        dividendo: { periodo: '2026-12', cajaMinimaCentimos: '5000000' },
      }),
    );
    expect(sim.decisiones!.efecto.cajaFinal).toBe('-1000000');
    expect(BigInt(sim.tensiones[0]!.efectoCajaFinal) < 0n).toBe(true);
    expect(sim.dividendo!.limitadoPor).toBe('caja');

    // El copiloto resume con las mismas cifras.
    expect(
      await preguntar(gerente, 'planes_financieros', { tipo: 'presupuesto' }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigo: 'P-MCP-2026', estado: 'aprobado' }),
      ]),
    );
    expect(
      await preguntar(gerente, 'plan_financiero', { planId: c.id }),
    ).toMatchObject({
      codigo: 'P-MCP-2026',
      estado: 'aprobado',
      escenarios: [{ escenario: 'pesimista', codigo: 'P-MCP-PES' }],
      ultimaReestimacion: { cierre: '2026-04' },
      comparativa: {
        ultimoMesCerrado: '2026-04',
        reestimacionPendiente: false,
        desviacionReal: [{ periodo: '2026-04', ventas: '-1000000' }],
      },
    });
  }, 180_000);

  it('roles, entradas no válidas y plan inexistente', async () => {
    const obra = await createProject(app, admin);
    const jefe = await conectar(
      (await createObraUser(app, admin, [obra.id])).tokens.accessToken,
    );
    expect(await jefe('planes_financieros')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    const le = await conectar(lector);
    expect(
      datos<{ items: unknown[] }>(await le('planes_financieros')).items,
    ).toEqual([]);
    expect(
      await le('crear_plan_financiero', {
        ...PLAN,
        apertura: {
          caja: '100',
          clientes: '0',
          inmovilizado: '0',
          otrosActivos: '0',
          proveedores: '0',
          deuda: '0',
          impuestoPendiente: '0',
          otrosPasivos: '0',
          patrimonioNeto: '100',
        },
      }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));

    const a = await conectar(administracion);
    for (const [n, d] of [
      ['plan_financiero', { planId: 'no-es-uuid' }],
      ['planes_financieros', { estado: 'cerrado' }],
      ['fuentes_plan_financiero', { inicio: '2026-13', meses: 12 }],
      ['crear_plan_financiero', { ...PLAN, meses: 40 }],
      ['simular_plan_financiero', { planId: obra.id }],
    ] as const)
      expect(await a(n, d)).toMatchObject({
        isError: true,
        structuredContent: { resultado: { status: 400 } },
      });
    expect(
      await a('plan_financiero', {
        planId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toMatchObject(problema(404, 'FINANCIAL_PLAN_NOT_FOUND'));
    await expect(preguntar(lector, 'planes_financieros', {})).resolves.toEqual(
      [],
    );
  }, 120_000);
});
