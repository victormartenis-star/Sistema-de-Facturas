import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getDb, users } from '@erp/db';
import type { AsientoDto } from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa } from './audit-test-utils';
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
const periodo = { ejercicio: 2026, mes: 3 };
const motivo = 'Motivo sintético de prueba';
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

describe('Fase 56 · cliente MCP → stdio → HTTP → cierre de pruebas', () => {
  let app: INestApplication;
  let admin: string, gerente: string, adm: string;
  const clientes: Client[] = [];

  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-resultado', version: '1' });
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
  const asiento = (fecha: string, debe: string, haber: string, n: number) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: [
          { cuenta: debe, debe: n },
          { cuenta: haber, haber: n },
        ],
      })
      .expect(201);

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    await seedCompany();
  }, 90_000);
  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    adm = (await createUserWithRole(app, admin, 'administracion')).accessToken;
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect(200);
    await asiento('2026-03-10', '5720', '7050', 1000);
    await asiento('2026-03-11', '6250', '5720', 200);
  });
  afterEach(async () => {
    for (const cliente of clientes.splice(0)) await cliente.close();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('entrega los informes como la API y propone y aprueba un ajuste entre dos personas', async () => {
    const proponente = await conectar(adm);
    const direccion = await conectar(gerente);
    for (const [nombre, ruta, args] of [
      ['ebitda_recurrente', '/analisis-financiero/ebitda', periodo],
      ['umbral_rentabilidad', '/analisis-financiero/umbral', periodo],
      ['listar_ajustes_ebitda', '/analisis-financiero/ajustes-ebitda', periodo],
      ['alertas_cierre', '/cierre-mensual/alertas', periodo],
    ] as const) {
      const directo = await authed(app, adm).get(ruta).query(args).expect(200);
      expect(datos(await proponente(nombre, args))).toEqual(directo.body);
    }
    const metricas = await authed(app, adm)
      .get('/cierre-mensual/metricas/2026')
      .expect(200);
    expect(
      datos(await proponente('metricas_cierre', { ejercicio: 2026 })),
    ).toEqual(metricas.body);

    const diario = (
      await proponente('libro_diario', {
        desde: '2026-03-11',
        hasta: '2026-03-11',
      })
    ).structuredContent as { items: AsientoDto[] };
    const apunteId = diario.items[0].lineas.find(
      (l) => l.cuenta === '6250',
    )!.id;
    const propuesta = {
      apunteId,
      importeCentimos: '5000',
      motivo,
      referencia: 'Expediente',
      clave: 'ajuste-1',
    };
    const a = datos<{ id: string; version: number }>(
      await proponente('proponer_ajuste_ebitda', propuesta),
    );
    expect(
      datos(await proponente('proponer_ajuste_ebitda', propuesta)),
    ).toEqual(a);
    expect(
      await proponente('proponer_ajuste_ebitda', {
        ...propuesta,
        importeCentimos: '1',
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    const decision = { id: a.id, estado: 'aprobada', version: a.version };
    expect(await proponente('decidir_ajuste_ebitda', decision)).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    expect(
      await direccion('decidir_ajuste_ebitda', { ...decision, version: 7 }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    datos(await direccion('decidir_ajuste_ebitda', decision));
    expect(datos(await direccion('ebitda_recurrente', periodo))).toMatchObject({
      delMes: {
        ebitdaCentimos: '80000',
        ajustesCentimos: '5000',
        ebitdaRecurrenteCentimos: '85000',
      },
    });
  });

  it('devenga el mes con segregación y las alertas siguen su estado', async () => {
    const preparador = await conectar(adm);
    const direccion = await conectar(gerente);
    const codigos = async () =>
      datos<{ alertas: { codigo: string }[] }>(
        await preparador('alertas_cierre', periodo),
      ).alertas.map((a) => a.codigo);
    expect(
      await preparador('parametros_devengo', { ejercicio: 2026 }),
    ).toMatchObject(problema(404, 'ACCRUAL_PARAMETERS_NOT_FOUND'));
    expect(await codigos()).toEqual(
      expect.arrayContaining(['sin_devengar', 'faltan_parametros']),
    );
    await authed(app, admin)
      .put('/cierre-mensual/parametros-devengo/2026')
      .set('Idempotency-Key', randomUUID())
      .send({
        tipoImpuestoBps: 1000,
        pagasAnualCentimos: '0',
        norma: 'Norma sintética',
      })
      .expect(200);
    datos(await preparador('parametros_devengo', { ejercicio: 2026 }));
    const { documento } = datos<{
      documento: { id: string; version: number; lineas: object[] };
    }>(await preparador('preparar_devengos_mes', periodo));
    expect(documento.lineas).toMatchObject([
      { concepto: 'impuesto', importeCentimos: '8000' },
    ]);
    expect(await codigos()).toContain('devengo_sin_aprobar');

    const decision = {
      id: documento.id,
      estado: 'aprobada',
      version: documento.version,
    };
    // Fijó los parámetros: no aprueba su efecto.
    expect(
      await (
        await conectar(admin)
      )('decidir_devengos_mes', decision),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    datos(await direccion('decidir_devengos_mes', decision));
    expect(datos(await preparador('devengos_mes', periodo))).toMatchObject({
      pendiente: { lineas: [], faltanParametros: [] },
    });
    const tras = await codigos();
    for (const c of [
      'sin_devengar',
      'faltan_parametros',
      'devengo_sin_aprobar',
    ])
      expect(tras).not.toContain(c);

    const checklist = (await preparador('cockpit_cierre', periodo))
      .structuredContent as { tareas: object[] };
    expect(checklist.tareas).toHaveLength(24);
  });

  it('una excepción firmada deja de ser crítica y sigue visible', async () => {
    const direccion = await conectar(gerente);
    const severidades = async () =>
      datos<{ alertas: { codigo: string; severidad: string }[] }>(
        await direccion('alertas_cierre', periodo),
      ).alertas.filter((a) =>
        ['sin_devengar', 'excepcion_firmada'].includes(a.codigo),
      );
    await direccion('firmar_tarea_cierre', {
      ...periodo,
      codigo: 'impuesto_devengado',
      estado: 'no_aplica',
      evidencia: 'Cuota compensada',
    });
    expect(await severidades()).toMatchObject([
      { codigo: 'excepcion_firmada', severidad: 'info' },
    ]);
    const abril = { ejercicio: 2026, mes: 4 };
    await authed(app, admin)
      .post('/contabilidad/periodos/2026/4/cerrar')
      .expect(200);
    expect(datos(await direccion('alertas_cierre', abril))).toMatchObject({
      alertas: expect.arrayContaining([
        expect.objectContaining({
          codigo: 'sin_devengar',
          severidad: 'critica',
          tareas: ['impuesto_devengado'],
        }),
      ]),
    });
  });

  it('hereda permisos y no cruza empresas', async () => {
    const obra = await createProject(app, admin);
    const { tokens } = await createObraUser(app, admin, [obra.id]);
    const jefe = await conectar(tokens.accessToken);
    for (const nombre of [
      'ebitda_recurrente',
      'alertas_cierre',
      'devengos_mes',
    ])
      expect(await jefe(nombre, periodo)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );

    const { documento } = await (async () => {
      await authed(app, admin)
        .put('/cierre-mensual/parametros-devengo/2026')
        .set('Idempotency-Key', randomUUID())
        .send({
          tipoImpuestoBps: 1000,
          pagasAnualCentimos: '0',
          norma: 'Norma sintética',
        })
        .expect(200);
      return datos<{ documento: { id: string } }>(
        await (
          await conectar(adm)
        )('preparar_devengos_mes', periodo),
      );
    })();
    const otra = await crearEmpresa('Empresa B');
    const email = `ajena-${randomUUID()}@example.test`;
    await getDb()
      .insert(users)
      .values({
        companyId: otra,
        email,
        fullName: 'Persona ajena',
        role: 'admin',
        passwordHash: await hashPassword('Test1234!'),
      });
    const ajeno = await conectar(
      (await loginUser(app, email, 'Test1234!')).accessToken,
    );
    expect(datos(await ajeno('ebitda_recurrente', periodo))).toMatchObject({
      delMes: { ebitdaCentimos: '0' },
    });
    expect(
      await ajeno('decidir_devengos_mes', {
        id: documento.id,
        estado: 'anulada',
        motivo,
        version: 1,
      }),
    ).toMatchObject(problema(404, 'MONTHLY_ACCRUAL_NOT_FOUND'));
  });
});
