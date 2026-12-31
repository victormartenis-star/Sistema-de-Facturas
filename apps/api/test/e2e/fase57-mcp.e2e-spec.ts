import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getDb, users } from '@erp/db';
import type {
  AjusteFiscalDto,
  EstadoSociedadesDto,
  Modelo200Dto,
  ModeloSociedadesDto,
  PagosFraccionadosDto,
  SaldosFiscalesDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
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
const ejercicio = 2025;
// Parámetros y cifras sintéticos.
const parametros = {
  ejercicio,
  tramos: [
    { hastaCentimos: '5000000', tipoBps: 2100 },
    { hastaCentimos: null, tipoBps: 2200 },
  ],
  tipoDiferidoBps: 2500,
  binLimiteBps: 7000,
  binMinimoCentimos: '100000000',
  deduccionesLimiteBps: 2500,
  capitalizacionBps: 2000,
  capitalizacionLimiteBps: 2000,
  capitalizacionAniosMantenimiento: 3,
  capitalizacionAniosPendiente: 2,
  nivelacionBps: 1000,
  nivelacionMaximoCentimos: '100000000',
  nivelacionAnios: 5,
  umbralReducidaDimensionCentimos: '1000000000',
  cifraNegociosAnteriorCentimos: '500000000',
  umbralFraccionadoBaseCentimos: '600000000',
  fraccionadoCuotaBps: 1800,
  fraccionadoBaseBps: 1700,
  umbralFraccionadoMinimoCentimos: '1000000000',
  fraccionadoMinimoBps: 2300,
  cuotaReferencia1PCentimos: '1000000',
  norma: 'Norma sintética de prueba',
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

describe('Fase 57 · cliente MCP → stdio → HTTP → Impuesto sobre Sociedades', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string, adm: string;
  const clientes: Client[] = [];

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-sociedades', version: '1' });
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
  const codigos = async (c: Llamar) =>
    datos<EstadoSociedadesDto>(
      await c('estado_sociedades', { ejercicio }),
    ).alertas.map((a) => a.codigo);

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
    adm = (await createUserWithRole(app, admin, 'administracion')).accessToken;
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect(200);
  });
  afterEach(async () => {
    for (const c of clientes.splice(0)) await c.close();
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app?.close();
  });

  it('del parámetro al pago entre dos personas, con 202, ajuste y 200', async () => {
    const prepara = await conectar(adm);
    const direccion = await conectar(gerente);
    expect(await codigos(prepara)).toEqual(['sin_parametros']);
    expect(await prepara('modelo_200', { ejercicio })).toMatchObject(
      problema(422, 'TAX_PARAMETERS_REQUIRED'),
    );
    const alta = { ...parametros, clave: 'parametros-1' };
    const p = datos(await prepara('fijar_parametros_sociedades', alta));
    expect(p).toMatchObject({ version: 1 });
    expect(datos(await prepara('fijar_parametros_sociedades', alta))).toEqual(
      p,
    );
    expect(
      await prepara('fijar_parametros_sociedades', {
        ...alta,
        binLimiteBps: 1,
      }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(
      await prepara('fijar_parametros_sociedades', parametros),
    ).toMatchObject(problema(428, 'PRECONDITION_REQUIRED'));
    await venta('2025-02-10', 100_000);

    const a = datos<AjusteFiscalDto>(
      await prepara('proponer_ajuste_sociedades', {
        fecha: '2025-06-30',
        clase: 'permanente',
        importeCentimos: '200000',
        motivo,
        referencia: 'Documento sintético',
      }),
    );
    const aprobar = { id: a.id, version: a.version, estado: 'aprobada' };
    expect(await prepara('decidir_ajuste_sociedades', aprobar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(
      datos(await direccion('decidir_ajuste_sociedades', aprobar)),
    ).toMatchObject({ estado: 'aprobada', version: 2 });
    datos(
      await prepara('registrar_reserva_sociedades', {
        clase: 'base_negativa',
        ejercicioOrigen: 2022,
        importeCentimos: '1000000',
        descripcion: 'Saldo inicial sintético',
      }),
    );

    // Todas las lecturas dicen lo mismo que la API.
    for (const [nombre, ruta, args] of [
      ['estado_sociedades', '2025/sociedades', { ejercicio }],
      ['parametros_sociedades', 'parametros/2025', { ejercicio }],
      ['ajustes_sociedades', 'ajustes?ejercicio=2025', { ejercicio }],
      ['reservas_sociedades', 'reservas', {}],
      [
        'conciliacion_sociedades',
        '2025/conciliacion?mes=6',
        { ejercicio, mes: 6 },
      ],
      ['modelo_200', '2025/modelo-200', { ejercicio }],
      ['pagos_fraccionados_202', '2025/pagos-fraccionados', { ejercicio }],
    ] as const) {
      const directo = await authed(app, adm).get(`/fiscal/${ruta}`).expect(200);
      expect({ [nombre]: datos(await prepara(nombre, args)) }).toEqual({
        [nombre]: directo.body,
      });
    }

    const simulado = datos<{ ahorroCuotaCentimos: string }>(
      await prepara('simular_sociedades', {
        ejercicio,
        nivelacionCentimos: '100000',
      }),
    );
    // 1.000,00 de minoración al 22 %.
    expect(simulado.ahorroCuotaCentimos).toBe('22000');

    const [pago] = datos<PagosFraccionadosDto>(
      await prepara('pagos_fraccionados_202', { ejercicio }),
    ).periodos;
    expect(pago.borrador.importeCentimos).toBe('180000');
    const uno = { ejercicio, periodo: '1P' };
    datos(
      await prepara('cerrar_pago_fraccionado_202', {
        ...uno,
        huella: pago.huella,
      }),
    );
    const m202 = { ...uno, modelo: '202' };
    const presentacion = { justificante: 'JUST-202', fecha: '2025-04-15' };
    expect(
      await prepara('presentar_modelo_sociedades', {
        ...m202,
        ...presentacion,
        version: 1,
      }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    datos(
      await direccion('presentar_modelo_sociedades', {
        ...m202,
        ...presentacion,
        version: 1,
      }),
    );
    expect(await codigos(prepara)).toContain('pendiente_pago');
    expect(
      datos(
        await prepara('pagar_modelo_sociedades', {
          ...m202,
          version: 2,
          fecha: '2025-04-20',
          cuenta: '5720',
        }),
      ),
    ).toMatchObject({ asientoPagoId: expect.any(String), version: 3 });

    const decisiones = { ejercicio, nivelacionCentimos: '100000' };
    const b = datos<Modelo200Dto>(await prepara('modelo_200', decisiones));
    // 10.200.000 − 1.000.000 − 100.000 = 9.100.000 → 1.952.000 − 180.000.
    expect(b.borrador.liquidacion).toMatchObject({
      baseImponibleCentimos: '9100000',
      cuotaLiquidaCentimos: '1952000',
      cuotaDiferencialCentimos: '1772000',
    });
    expect(
      await prepara('cerrar_modelo_200', { ejercicio, huella: b.huella }),
    ).toMatchObject(problema(409, 'TAX_DRAFT_STALE'));
    const cierre = { ...decisiones, huella: b.huella, clave: 'cierre-200' };
    const c = datos<ModeloSociedadesDto>(
      await prepara('cerrar_modelo_200', cierre),
    );
    expect(c).toMatchObject({ estado: 'revisado', importeCentimos: '1772000' });
    expect(datos(await prepara('cerrar_modelo_200', cierre))).toEqual(c);
    const saldos = datos<SaldosFiscalesDto>(
      await prepara('reservas_sociedades'),
    );
    expect(saldos.reversionNivelacion).toEqual([
      { ejercicio: 2030, importeCentimos: '100000' },
    ]);

    const m200 = { ejercicio, modelo: '200' };
    expect(
      datos(
        await prepara('reabrir_modelo_sociedades', {
          ...m200,
          version: 1,
          motivo,
        }),
      ),
    ).toMatchObject({ estado: 'anulado' });
    datos(
      await prepara('cerrar_modelo_200', {
        ...decisiones,
        huella: datos<Modelo200Dto>(await prepara('modelo_200', decisiones))
          .huella,
      }),
    );
    datos(
      await direccion('presentar_modelo_sociedades', {
        ...m200,
        version: 1,
        justificante: 'JUST-200',
        fecha: '2026-07-20',
      }),
    );
    expect(
      await direccion('reabrir_modelo_sociedades', {
        ...m200,
        version: 2,
        motivo,
      }),
    ).toMatchObject(problema(409, 'TAX_RETURN_ALREADY_FILED'));
    datos(
      await direccion('pagar_modelo_sociedades', {
        ...m200,
        version: 2,
        fecha: '2026-07-20',
        cuenta: '5720',
      }),
    );
    const integridad = await authed(app, admin)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('roles, obra, otra empresa y token no válido', async () => {
    const prepara = await conectar(adm);
    const saldo = datos<{ id: string }>(
      await prepara('registrar_reserva_sociedades', {
        clase: 'base_negativa',
        ejercicioOrigen: 2022,
        importeCentimos: '1000',
        descripcion: 'Saldo inicial sintético',
      }),
    );
    datos(await prepara('fijar_parametros_sociedades', parametros));
    const anular = { id: saldo.id, version: 1, motivo };

    const obra = await createProject(app, admin);
    const { tokens } = await createObraUser(app, admin, [obra.id]);
    const jefe = await conectar(tokens.accessToken);
    const lector = await conectar(
      (await createUserWithRole(app, admin, 'lector')).accessToken,
    );
    for (const [nombre, args] of [
      ['estado_sociedades', { ejercicio }],
      ['modelo_200', { ejercicio }],
      ['simular_sociedades', { ejercicio }],
      ['anular_reserva_sociedades', anular],
    ] as const)
      expect(await jefe(nombre, args)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );
    expect((await lector('modelo_200', { ejercicio })).isError).toBe(undefined);
    expect(await lector('anular_reserva_sociedades', anular)).toMatchObject(
      problema(403, 'READ_ONLY_PROFILE'),
    );

    const otra = await crearEmpresa('Empresa ajena sintética');
    const email = `ajeno-${randomUUID()}@example.test`;
    const password = `Sintetica-${randomUUID()}`;
    await getDb()
      .insert(users)
      .values({
        companyId: otra,
        email,
        fullName: 'Usuario ajeno',
        role: 'admin',
        passwordHash: await hashPassword(password),
      });
    const ajeno = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(await ajeno('parametros_sociedades', { ejercicio })).toMatchObject(
      problema(404, 'TAX_PARAMETERS_NOT_FOUND'),
    );
    expect(datos(await ajeno('reservas_sociedades'))).toMatchObject({
      saldos: [],
    });
    expect(await ajeno('anular_reserva_sociedades', anular)).toMatchObject(
      problema(404, 'TAX_RESERVE_NOT_FOUND'),
    );
    expect(
      datos(await prepara('anular_reserva_sociedades', anular)),
    ).toMatchObject({ estado: 'anulada', version: 2 });
    const sinToken = await conectar('token-no-valido');
    expect(await sinToken('estado_sociedades', { ejercicio })).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 401 } },
    });
  });
});
