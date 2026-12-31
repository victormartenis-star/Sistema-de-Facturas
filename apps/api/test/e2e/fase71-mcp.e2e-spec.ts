import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { getDb, users } from '@erp/db';
import { hashPassword } from '../../src/auth/password';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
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
type Llamar = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;
const datos = <T = { id: string; version: number; estado: string }>(
  r: Record<string, unknown>,
): T => {
  if (r.isError) throw new Error(JSON.stringify(r));
  return (r.structuredContent as { resultado: T }).resultado;
};
const problema = (status: number, errorCode: string) => ({
  isError: true,
  structuredContent: { resultado: { status, errorCode } },
});

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
describe('Fase 71 · MCP real y copiloto de financiación bancaria', () => {
  let app: INestApplication;
  let companyId: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;
  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-bancos', version: '1' });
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
  async function preguntar(token: string, name: string, input: object = {}) {
    global.fetch = (async (u: string | URL, init?: RequestInit) => {
      const url = new URL(String(u));
      const r = await request(app.getHttpServer())
        .get(url.pathname + url.search)
        // La cabecera que manda el copiloto, no la esperada.
        .set(
          'Authorization',
          new Headers(init?.headers).get('Authorization') ?? '',
        );
      return {
        ok: r.status < 300,
        status: r.status,
        text: async () => JSON.stringify(r.body),
        json: async () => r.body,
      } as Response;
    }) as typeof fetch;
    try {
      return await (
        app.get(CopilotoService) as unknown as {
          executeTool: (
            n: string,
            i: object,
            t: string,
          ) => Promise<Record<string, unknown>>;
        }
      ).executeTool(name, input, token);
    } finally {
      global.fetch = originalFetch;
    }
  }
  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', mcp],
      { windowsHide: true },
    );
    app = await createTestApp();
    companyId = await seedCompany();
  }, 120_000);
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
  });
  afterEach(async () => {
    while (clientes.length) await clientes.pop()!.close();
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app?.close();
  });

  it('posiciones, pool, covenants, CIRBE, cierre, colocaciones con SoD, lecturas y aislamiento', async () => {
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const a = await conectar(admin),
      g = await conectar(gerente),
      l = await conectar(lector);
    const asiento = (
      fecha: string,
      debe: string,
      haber: string,
      importe: number,
    ) =>
      authed(app, admin)
        .post('/contabilidad/asientos')
        .send({
          fecha,
          concepto: 'Asiento sintético',
          lineas: [
            { cuenta: debe, debe: importe, haber: 0 },
            { cuenta: haber, debe: 0, haber: importe },
          ],
        })
        .expect(201);
    await asiento('2025-01-02', '5720', '1000', 50_000);
    await asiento('2025-12-10', '5720', '1700', 24_000);

    // Préstamo sin intereses: 24 cuotas de 1 000 €.
    const prestamo = {
      tipo: 'prestamo',
      referencia: 'MCP71-PR',
      entidad: 'Banco Uno',
      codigoEntidad: '9001',
      principalCentimos: '2400000',
      tipoInteresPb: 0,
      plazoMeses: 24,
      fechaInicio: '2025-12-10',
      fechaPrimeraCuota: '2026-01-10',
      clave: 'prestamo71',
    };
    const p = datos(await a('registrar_posicion_bancaria', prestamo));
    expect(datos(await a('registrar_posicion_bancaria', prestamo)).id).toBe(
      p.id,
    );
    expect(
      await a('registrar_posicion_bancaria', { ...prestamo, plazoMeses: 12 }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(
      await l('registrar_posicion_bancaria', { ...prestamo, clave: 'lector' }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));
    expect(
      await a('actualizar_posicion_bancaria', {
        posicionId: p.id,
        version: 9,
        comisionAperturaPb: 100,
      }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(
        await a('actualizar_posicion_bancaria', {
          posicionId: p.id,
          version: 1,
          comisionAperturaPb: 100,
        }),
      ),
    ).toMatchObject({ version: 2, comisionAperturaPb: 100 });
    const fecha = '2025-12-31';
    expect(
      datos(await l('posicion_bancaria', { posicionId: p.id, fecha })),
    ).toMatchObject({
      prestamo: {
        capitalVivoCentimos: '2400000',
        cortoPlazoCentimos: '1200000',
        largoPlazoCentimos: '1200000',
      },
    });
    const descuento = datos(
      await a('registrar_posicion_bancaria', {
        tipo: 'descuento',
        referencia: 'MCP71-DE',
        entidad: 'Banco Tres',
        limiteCentimos: '100',
        dispuestoCentimos: '0',
        fechaDispuesto: '2025-12-01',
        tipoInteresPb: 400,
        fechaInicio: '2025-01-01',
        fechaVencimiento: '2026-12-31',
      }),
    );
    expect(
      datos(
        await a('cancelar_posicion_bancaria', {
          posicionId: descuento.id,
          version: 1,
          fecha: '2025-12-15',
          motivo: 'Línea sintética sin uso',
        }),
      ),
    ).toMatchObject({ estado: 'cancelada' });
    expect(datos(await l('pool_bancario', { fecha }))).toMatchObject({
      cuadra: true,
      totales: { dispuestoCentimos: '2400000' },
      posiciones: [{ posicionId: p.id, version: 2 }],
    });

    // CIRBE.
    const cirbe = datos<{ id: string; cuadra: boolean }>(
      await a('importar_cirbe', {
        fecha,
        fichero: 'cirbe-sintetica.pdf',
        lineas: [
          {
            entidad: 'B. UNO',
            codigoEntidad: '9001',
            clase: 'financiero',
            dispuestoCentimos: '2300000',
            disponibleCentimos: '0',
          },
        ],
        clave: 'cirbe71',
      }),
    );
    expect(cirbe.cuadra).toBe(false);
    expect(
      datos<{ items: object[] }>(await l('informes_cirbe')).items,
    ).toMatchObject([{ id: cirbe.id, lineas: 1 }]);
    expect(
      datos(await l('conciliacion_cirbe', { informeId: cirbe.id })),
    ).toMatchObject({ lineas: [{ dispuestoPoolCentimos: '2400000' }] });

    // Cierre financiero: vista previa, contabilizar y repetir.
    const apuntes = [
      { cuenta: '1700', debeCentimos: '1200000', haberCentimos: '0' },
      { cuenta: '5200', debeCentimos: '0', haberCentimos: '1200000' },
    ];
    expect(
      datos(await l('prevision_cierre_financiero', { fecha })),
    ).toMatchObject({ apuntes, asientoId: null });
    expect(
      datos(await a('contabilizar_cierre_financiero', { fecha })),
    ).toMatchObject({ apuntes, asientoId: expect.any(String) });
    expect(
      datos(
        await a('contabilizar_cierre_financiero', { fecha, clave: 'otra71' }),
      ),
    ).toMatchObject({ apuntes: [], asientoId: null });

    // Covenants.
    const c = datos(
      await a('registrar_covenant', {
        nombre: 'Fondos propios',
        entidad: 'Banco Uno',
        metrica: 'fondos_propios',
        umbral: '9000000',
        fechaInicio: '2025-01-01',
      }),
    );
    expect(
      datos(await a('evaluar_covenants', { ejercicio: 2025, mes: 12 })),
    ).toMatchObject({
      pruebas: [{ valor: '5000000', resultado: 'incumplido' }],
    });
    expect(
      datos<{ items: object[] }>(await l('covenants_bancarios')).items,
    ).toMatchObject([{ id: c.id, ultimaPrueba: { origen: 'manual' } }]);
    expect(
      datos<{ pruebas: object[] }>(
        await l('historial_covenant', { covenantId: c.id }),
      ).pruebas,
    ).toHaveLength(1);
    expect(datos(await l('proyeccion_covenants'))).toEqual({
      plan: null,
      covenants: [],
    });
    const tipos = (r: { alertas: { tipo: string }[] }) =>
      r.alertas.map((x) => x.tipo).sort();
    const esperadas = ['cirbe_descuadrada', 'covenant_en_riesgo'];
    expect(tipos(datos(await l('alertas_bancos', { fecha })))).toEqual(
      esperadas,
    );
    expect(datos(await l('pack_bancario', { fecha }))).toMatchObject({
      pool: { cuadra: true },
      covenants: [{ id: c.id }],
      cirbe: { id: cirbe.id },
    });

    // Colocaciones: propone uno y decide otro.
    const deposito = {
      referencia: 'MCP71-DEP',
      tipo: 'deposito',
      entidad: 'Banco Dos',
      principalCentimos: '4000000',
      tipoInteresPb: 250,
      fechaInicio: '2025-02-01',
      fechaVencimiento: '2025-08-01',
    };
    const d = datos(await a('proponer_colocacion', deposito));
    expect(
      await a('aprobar_colocacion', { colocacionId: d.id, version: 1 }),
    ).toMatchObject(problema(403, 'SOD_CONFLICT'));
    expect(
      datos(await g('aprobar_colocacion', { colocacionId: d.id, version: 1 })),
    ).toMatchObject({ estado: 'vigente', version: 2 });
    expect(
      datos(
        await a('liquidar_colocacion', {
          colocacionId: d.id,
          version: 2,
          fecha: '2025-08-01',
          interesesCentimos: '49589',
          retencionCentimos: '9422',
        }),
      ),
    ).toMatchObject({ estado: 'liquidada' });
    const motivo = 'Decisión sintética de prueba';
    const d2 = datos(
      await a('proponer_colocacion', { ...deposito, referencia: 'MCP71-R' }),
    );
    datos(
      await g('rechazar_colocacion', {
        colocacionId: d2.id,
        version: 1,
        motivo,
      }),
    );
    const d3 = datos(
      await a('proponer_colocacion', {
        ...deposito,
        referencia: 'MCP71-A',
        tipo: 'letras',
        fechaInicio: '2025-09-01',
        fechaVencimiento: '2025-12-01',
      }),
    );
    datos(await g('aprobar_colocacion', { colocacionId: d3.id, version: 1 }));
    expect(
      datos(
        await g('anular_colocacion', {
          colocacionId: d3.id,
          version: 2,
          motivo,
        }),
      ),
    ).toMatchObject({ estado: 'anulada' });
    expect(
      datos<{ items: { estado: string }[] }>(await l('colocaciones_excedentes'))
        .items.map((x) => x.estado)
        .sort(),
    ).toEqual(['anulada', 'liquidada', 'rechazada']);
    // 50 000 + 24 000 + 401,67 € de intereses netos.
    const caja = { cajaCentimos: '7440167', excedenteCentimos: '7340167' };
    const q = { fecha, colchonCentimos: '100000' };
    expect(datos(await l('excedentes_tesoreria', q))).toMatchObject(caja);

    // Copiloto: las mismas cifras, con los permisos de quien pregunta.
    expect(await preguntar(lector, 'pool_bancario', { fecha })).toMatchObject({
      totales: { dispuestoCentimos: '2400000' },
    });
    expect(
      await preguntar(admin, 'posicion_bancaria', { posicionId: p.id, fecha }),
    ).toMatchObject({ prestamo: { cortoPlazoCentimos: '1200000' } });
    for (const [n, i, campo] of [
      ['posicion_bancaria', {}, 'posicionId'],
      ['posicion_bancaria', { posicionId: '../pool' }, 'posicionId'],
      ['conciliacion_cirbe', { informeId: '../pool' }, 'informeId'],
    ] as const)
      expect(await preguntar(admin, n, i)).toEqual({
        error: `${campo} debe ser un UUID`,
      });
    expect(await preguntar(admin, 'covenants_bancarios')).toHaveLength(1);
    expect(await preguntar(admin, 'proyeccion_covenants')).toMatchObject({
      plan: null,
    });
    expect(await preguntar(admin, 'conciliacion_cirbe')).toHaveLength(1);
    expect(
      await preguntar(admin, 'conciliacion_cirbe', { informeId: cirbe.id }),
    ).toMatchObject({ cuadra: false });
    expect(await preguntar(admin, 'excedentes_tesoreria', q)).toMatchObject(
      caja,
    );
    expect(
      tipos((await preguntar(admin, 'alertas_bancos', { fecha })) as never),
    ).toEqual(esperadas);
    datos(
      await a('dar_baja_covenant', { covenantId: c.id, version: 1, motivo }),
    );

    // Otra empresa no ve nada; un usuario de obra no entra.
    const ajena = await crearEmpresa('Empresa ajena sintética 71');
    const email = `ajeno71-${randomUUID()}@prueba.invalid`,
      password = `Sintetica-${randomUUID()}`;
    await getDb()
      .insert(users)
      .values({
        companyId: ajena,
        email,
        fullName: 'Usuario ajeno sintético',
        role: 'admin',
        passwordHash: await hashPassword(password),
      });
    const b = await conectar(
      (await loginUser(app, email, password)).accessToken,
    );
    expect(await b('posicion_bancaria', { posicionId: p.id })).toMatchObject(
      problema(404, 'BANK_FACILITY_NOT_FOUND'),
    );
    expect(await b('historial_covenant', { covenantId: c.id })).toMatchObject(
      problema(404, 'COVENANT_NOT_FOUND'),
    );
    expect(
      await b('conciliacion_cirbe', { informeId: cirbe.id }),
    ).toMatchObject(problema(404, 'CIRBE_IMPORT_NOT_FOUND'));
    expect(datos(await b('pool_bancario', { fecha }))).toMatchObject({
      posiciones: [],
    });
    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    await expect(preguntar(jefe, 'pool_bancario')).rejects.toThrow(
      'PERMISSION_DENIED',
    );
    expect(await (await conectar(jefe))('pool_bancario')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
  }, 120_000);
});
