import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import type {
  IndicadoresPersonalDto,
  NominaDetalleDto,
  NominaDto,
  PlantillaMesDto,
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
// Cifras sintéticas (ninguna de DINTEL ni de FIX).
const linea = (trabajadorId: string) => ({
  trabajadorId,
  devengadoCentimos: '200000',
  ssEmpresaCentimos: '64000',
  ssTrabajadorCentimos: '12700',
  irpfCentimos: '30000',
  netoCentimos: '157300',
  horasPagadasCentesimas: '16000',
  horasAusenciaCentesimas: '800',
});

describe('Fase 58 · cliente MCP → stdio → HTTP → personal, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, administracion: string;
  let lector: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-personal', version: '1' });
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

  it('calcula la plantilla, registra y anula nóminas por MCP con RGPD por rol; el copiloto solo ve agregados', async () => {
    const trabajador = (
      await authed(app, admin)
        .post('/trabajadores')
        .send({ nombre: 'Trabajador MCP', fechaAlta: '2020-01-01', sexo: 'M' })
        .expect(201)
    ).body.id as string;
    await authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-04-15',
        concepto: 'Venta sintética',
        lineas: [
          { cuenta: '4300', debe: 10_000 },
          { cuenta: '7000', haber: 10_000 },
        ],
      })
      .expect(201);
    const ad = await conectar(administracion);
    const le = await conectar(lector);
    const ge = await conectar(admin);

    // Plantilla: idempotente por clave; el lector no la calcula.
    expect(
      await le('calcular_plantilla', { periodo: '2026-04', clave: 'p-le' }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));
    const p = datos<PlantillaMesDto>(
      await ad('calcular_plantilla', { periodo: '2026-04', clave: 'p-1' }),
    );
    expect(p).toMatchObject({ personas: 1, ftePb: '10000', calculada: true });
    expect(
      datos<PlantillaMesDto>(
        await ad('calcular_plantilla', { periodo: '2026-04', clave: 'p-1' }),
      ),
    ).toEqual(p);
    expect(
      await ad('calcular_plantilla', { periodo: '2026-05', clave: 'p-1' }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));

    // RGPD: el lector ve agregados; administración, el detalle.
    const pl = datos<PlantillaMesDto>(
      await le('plantilla_personal', { periodo: '2026-04' }),
    );
    expect(pl.trabajadores).toBeUndefined();
    const pa = datos<PlantillaMesDto>(
      await ad('plantilla_personal', { periodo: '2026-04' }),
    );
    expect(pa.trabajadores?.[0]).toMatchObject({
      trabajadorId: trabajador,
      nombre: 'Trabajador MCP',
    });

    // Nómina: validación, registro y desglose solo para administración.
    expect(
      await ad('registrar_nomina', {
        periodo: '2026-04',
        referencia: 'NOM-MCP-04',
        lineas: [{ ...linea(trabajador), netoCentimos: '1' }],
        clave: 'n-mal',
      }),
    ).toMatchObject(problema(422, 'PAYROLL_UNBALANCED'));
    const n = datos<NominaDto>(
      await ad('registrar_nomina', {
        periodo: '2026-04',
        referencia: 'NOM-MCP-04',
        notas: 'Nota sintética con Trabajador MCP',
        lineas: [linea(trabajador)],
        clave: 'n-1',
      }),
    );
    expect(n).toMatchObject({
      estado: 'registrada',
      costeCentimos: '264000',
      netoCentimos: '157300',
      version: 1,
    });
    const lista = datos<{ items: NominaDto[] }>(
      await le('nominas', { ejercicio: 2026 }),
    );
    expect(lista.items).toHaveLength(1);
    expect(JSON.stringify(lista)).not.toContain('Trabajador MCP');
    expect(await le('nomina', { nominaId: n.id })).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    const det = datos<NominaDetalleDto>(await ad('nomina', { nominaId: n.id }));
    expect(det.lineas[0].trabajadorId).toBe(trabajador);
    expect(det.notas).toBe('Nota sintética con Trabajador MCP');

    // Indicadores (agregados) por MCP y por el copiloto.
    const ind = datos<IndicadoresPersonalDto>(
      await le('indicadores_personal', { ejercicio: 2026 }),
    );
    expect(ind.anual).toMatchObject({
      mesesComputados: 1,
      fteMedioPb: '10000',
      costeCentimos: '264000',
      costeMedioFteCentimos: '264000',
      ventasPorFteCentimos: '1000000',
      ratioSsSueldosPb: '3200',
      absentismoPb: '500',
      diferenciaMayorCentimos: '0',
    });
    for (const token of [admin, lector]) {
      const c = await preguntar(token, 'indicadores_personal', {
        ejercicio: 2026,
      });
      expect(c).toMatchObject({
        ejercicio: 2026,
        anual: { costeMedioFteCentimos: '264000' },
      });
      expect(c.meses).toHaveLength(1);
      const pc = await preguntar(token, 'plantilla_personal', {
        periodo: '2026-04',
      });
      expect(pc).toMatchObject({ personas: 1, ftePb: '10000' });
      expect(pc).not.toHaveProperty('trabajadores');
      expect(JSON.stringify(pc)).not.toContain('Trabajador MCP');
    }

    // Anulación: versión, SoD y anulación por otra persona.
    expect(
      await ad('anular_nomina', {
        nominaId: n.id,
        motivo: 'Importación con error de prueba',
        clave: 'a-0',
      }),
    ).toMatchObject({ isError: true });
    expect(
      await ad('anular_nomina', {
        nominaId: n.id,
        version: 1,
        motivo: 'Importación con error de prueba',
        clave: 'a-1',
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      await ge('anular_nomina', {
        nominaId: n.id,
        version: 9,
        motivo: 'Importación con error de prueba',
        clave: 'a-2',
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    const an = datos<NominaDto>(
      await ge('anular_nomina', {
        nominaId: n.id,
        version: 1,
        motivo: 'Importación con error de prueba',
        clave: 'a-3',
      }),
    );
    expect(an).toMatchObject({ estado: 'anulada', version: 2 });
    expect(an).not.toHaveProperty('motivoAnulacion');

    // Quien solo ve algunas obras no entra en datos de toda la empresa.
    const obra = await createProject(app, admin);
    const jefe = await createObraUser(app, admin, [obra.id]);
    const jo = await conectar(jefe.tokens.accessToken);
    expect(await jo('indicadores_personal', { ejercicio: 2026 })).toMatchObject(
      { isError: true },
    );
  });
});
