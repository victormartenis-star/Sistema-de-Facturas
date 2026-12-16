import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getDb, invoiceLines, invoices, users } from '@erp/db';
import type {
  AlertasFiscalesDto,
  DeclaracionFiscalDto,
  ModeloFiscalDto,
  RegimenFiscalDto,
  RetencionIrpfDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createContact,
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
const t1 = { modelo: '303', periodo: '2025-T1' };
const regimen = {
  ejercicio: 2025,
  regimen: 'pyme',
  sii: false,
  prorrataBps: 10_000,
  umbralGranEmpresaCentimos: '500000000',
  umbral347Centimos: '300000',
  siiDiasHabiles: 4,
  siiDiaTope: 15,
  calendario: [{ ...t1, limite: '2025-04-20' }],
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

describe('Fase 62 · cliente MCP → stdio → HTTP → fiscalidad de pruebas', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string, adm: string;
  let cliente: string, proveedor: string;
  const clientes: Client[] = [];

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-fiscal', version: '1' });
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
  async function venta(issueDate: string, numero: string) {
    const [f] = await getDb()
      .insert(invoices)
      .values({
        companyId,
        kind: 'venta',
        status: 'aprobada',
        contactId: cliente,
        invoiceNumber: numero,
        issueDate,
        baseAmount: '1000.00',
        vatAmount: '210.00',
        totalAmount: '1210.00',
      })
      .returning();
    await getDb().insert(invoiceLines).values({
      invoiceId: f.id,
      description: 'Línea sintética',
      baseAmount: '1000.00',
      vatPct: '21',
      sortOrder: 0,
    });
    return f;
  }
  const codigos = async (c: Llamar) =>
    datos<AlertasFiscalesDto>(
      await c('alertas_fiscales', { ejercicio: 2025 }),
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
    cliente = (await createContact(app, admin, { taxId: 'B12345674' })).id;
    proveedor = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Proveedor sintético SL',
        taxId: 'A58818501',
      })
    ).id;
  });
  afterEach(async () => {
    for (const c of clientes.splice(0)) await c.close();
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app?.close();
  });

  it('303 entre dos personas: régimen, alertas, cierre con huella, SoD, pago y rectificativa', async () => {
    const prepara = await conectar(adm);
    const direccion = await conectar(gerente);
    expect(await prepara('modelo_fiscal', t1)).toMatchObject(
      problema(422, 'TAX_REGIME_REQUIRED'),
    );
    expect(await codigos(prepara)).toEqual(['sin_regimen']);

    const alta = { ...regimen, clave: 'regimen-1' };
    const r = datos<RegimenFiscalDto>(
      await prepara('fijar_regimen_fiscal', alta),
    );
    expect(r).toMatchObject({ version: 1, periodicidadIva: 'trimestral' });
    expect(datos(await prepara('fijar_regimen_fiscal', alta))).toEqual(r);
    expect(
      await prepara('fijar_regimen_fiscal', { ...alta, prorrataBps: 9000 }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    expect(await prepara('fijar_regimen_fiscal', regimen)).toMatchObject(
      problema(428, 'PRECONDITION_REQUIRED'),
    );

    const f = await venta('2025-02-10', 'S-1');
    // Todas las lecturas dicen lo mismo que la API.
    for (const [nombre, ruta, args, consulta] of [
      ['regimen_fiscal', 'regimen/2025', { ejercicio: 2025 }, {}],
      ['calendario_fiscal', 'calendario/2025', { ejercicio: 2025 }, {}],
      ['alertas_fiscales', 'alertas', { ejercicio: 2025 }, { ejercicio: 2025 }],
      [
        'libros_iva',
        'iva/libros',
        { periodo: '2025-T1' },
        { periodo: '2025-T1' },
      ],
      [
        'conciliacion_fiscal',
        'conciliacion',
        { periodo: '2025-T1' },
        { periodo: '2025-T1' },
      ],
      [
        'estado_sii',
        'sii/estado',
        { periodo: '2025-T1' },
        { periodo: '2025-T1' },
      ],
      [
        'retenciones_irpf',
        'retenciones',
        { ejercicio: 2025 },
        { ejercicio: 2025 },
      ],
      ['datos_fiscales_factura', `facturas/${f.id}`, { id: f.id }, {}],
    ] as const) {
      const directo = await authed(app, adm)
        .get(`/fiscal/${ruta}`)
        .query(consulta)
        .expect(200);
      expect({ [nombre]: datos(await prepara(nombre, args)) }).toEqual({
        [nombre]: directo.body,
      });
    }
    expect(await codigos(prepara)).toEqual(
      expect.arrayContaining([
        'plazo_vencido',
        'iva_no_cuadra',
        'sin_fecha_limite',
      ]),
    );

    const b = datos<ModeloFiscalDto>(await prepara('modelo_fiscal', t1));
    const cierre = { ...t1, huella: b.huella, clave: 'cierre-1' };
    expect(await prepara('cerrar_modelo_fiscal', cierre)).toMatchObject(
      problema(409, 'TAX_LEDGER_MISMATCH'),
    );
    await authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(await codigos(prepara)).not.toContain('iva_no_cuadra');
    expect(
      await prepara('cerrar_modelo_fiscal', {
        ...t1,
        huella: 'a'.repeat(64),
      }),
    ).toMatchObject(problema(409, 'TAX_DRAFT_STALE'));
    const d = datos<DeclaracionFiscalDto>(
      await prepara('cerrar_modelo_fiscal', { ...cierre, clave: 'cierre-2' }),
    );
    expect(d).toMatchObject({
      estado: 'revisado',
      importeCentimos: '21000',
      huella: b.huella,
      version: 1,
    });
    expect(
      datos(
        await prepara('cerrar_modelo_fiscal', { ...cierre, clave: 'cierre-2' }),
      ),
    ).toEqual(d);
    expect(
      datos(await prepara('declaracion_fiscal', { id: d.id })),
    ).toMatchObject({ borrador: b.borrador });
    expect(
      await prepara('guardar_datos_fiscales_factura', {
        id: f.id,
        tratamiento: 'sujeto',
        fechaOperacion: '2025-02-11',
      }),
    ).toMatchObject(problema(409, 'TAX_PERIOD_CLOSED'));
    expect(await codigos(prepara)).toContain('pendiente_presentar');

    const presentar = {
      ...t1,
      justificante: 'JUST-SINTETICO',
      fecha: '2025-04-15',
      version: 1,
    };
    expect(await prepara('presentar_modelo_fiscal', presentar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(
      await direccion('presentar_modelo_fiscal', { ...presentar, version: 9 }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(await direccion('presentar_modelo_fiscal', presentar)),
    ).toMatchObject({ estado: 'presentado', version: 2 });
    expect(await codigos(prepara)).not.toContain('plazo_vencido');
    const p = datos<DeclaracionFiscalDto>(
      await prepara('pagar_modelo_fiscal', {
        ...t1,
        fecha: '2025-04-20',
        cuenta: '5720',
        version: 2,
      }),
    );
    expect(p.asientoPagoId).toBeTruthy();

    const rect = datos<DeclaracionFiscalDto>(
      await prepara('reabrir_modelo_fiscal', {
        ...t1,
        motivo,
        version: p.version,
      }),
    );
    expect(rect).toMatchObject({
      estado: 'borrador',
      secuencia: 2,
      rectificaId: d.id,
    });
    // Una rectificativa abierta no es un plazo vencido.
    const tras = await codigos(prepara);
    expect(tras).toContain('rectificativa_abierta');
    expect(tras).not.toContain('plazo_vencido');
  });

  it('retenciones, roles, entradas no válidas y otra empresa', async () => {
    const prepara = await conectar(adm);
    datos(await prepara('fijar_regimen_fiscal', regimen));
    const f = await venta('2025-05-10', 'S-2');
    const g = datos<{ version: number; tratamiento: string }>(
      await prepara('guardar_datos_fiscales_factura', {
        id: f.id,
        tratamiento: 'sujeto',
        fechaOperacion: '2025-06-30',
      }),
    );
    expect(g).toMatchObject({ version: 1, fechaIva: '2025-06-30' });

    const alta = {
      modelo: '111',
      clave: 'profesional',
      fecha: '2025-03-10',
      terceroId: proveedor,
      perceptores: 1,
      baseCentimos: '100000',
      retencionCentimos: '15000',
      referencia: 'Minuta sintética',
      claveIdempotencia: 'ret-1',
    };
    const ret = datos<RetencionIrpfDto>(
      await prepara('registrar_retencion_irpf', alta),
    );
    expect(datos(await prepara('registrar_retencion_irpf', alta))).toEqual(ret);
    expect(
      datos(
        await prepara('modelo_fiscal', { modelo: '111', periodo: '2025-T1' }),
      ),
    ).toMatchObject({ borrador: { datos: { ingresarCentimos: '15000' } } });

    // El jefe de obra y la otra empresa no llegan a nada.
    const obra = await createProject(app, admin);
    const { tokens } = await createObraUser(app, admin, [obra.id]);
    const jefe = await conectar(tokens.accessToken);
    const lector = await conectar(
      (await createUserWithRole(app, admin, 'lector')).accessToken,
    );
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
    const anular = { id: ret.id, motivo, version: ret.version };
    for (const [nombre, args] of [
      ['alertas_fiscales', { ejercicio: 2025 }],
      ['libros_iva', { periodo: '2025-T1' }],
      ['modelo_fiscal', t1],
      ['anular_retencion_irpf', anular],
    ] as const)
      expect(await jefe(nombre, args)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );
    expect(await lector('anular_retencion_irpf', anular)).toMatchObject(
      problema(403, 'READ_ONLY_PROFILE'),
    );
    expect((await lector('regimen_fiscal', { ejercicio: 2025 })).isError).toBe(
      undefined,
    );
    expect(await ajeno('regimen_fiscal', { ejercicio: 2025 })).toMatchObject(
      problema(404, 'TAX_REGIME_NOT_FOUND'),
    );
    expect(
      datos(await ajeno('retenciones_irpf', { ejercicio: 2025 })),
    ).toMatchObject({ retenciones: [] });
    expect((await ajeno('anular_retencion_irpf', anular)).isError).toBe(true);
    expect((await ajeno('datos_fiscales_factura', { id: f.id })).isError).toBe(
      true,
    );

    expect(datos(await prepara('anular_retencion_irpf', anular))).toMatchObject(
      { estado: 'anulada', version: 2 },
    );
    expect(
      (await prepara('modelo_fiscal', { modelo: '999', periodo: '2025' }))
        .isError,
    ).toBe(true);
    const sinToken = await conectar('token-no-valido');
    expect(
      await sinToken('alertas_fiscales', { ejercicio: 2025 }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 401 } },
    });
  });

  it('alertas: validan la consulta y avisan con la antelación pedida', async () => {
    const leer = (q: object, token = adm) =>
      authed(app, token).get('/fiscal/alertas').query(q);
    for (const q of [
      {},
      { ejercicio: 1999 },
      { ejercicio: 2025, diasAviso: 61 },
      { ejercicio: 2025, otra: 1 },
    ])
      expect((await leer(q)).status).toBe(400);
    const limite = new Date(Date.now() + 20 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const prepara = await conectar(adm);
    datos(
      await prepara('fijar_regimen_fiscal', {
        ...regimen,
        calendario: [{ ...t1, limite }],
      }),
    );
    const de = async (diasAviso?: number) =>
      (
        (await leer({ ejercicio: 2025, diasAviso }).expect(200))
          .body as AlertasFiscalesDto
      ).alertas.map((a) => a.codigo);
    expect(await de()).not.toContain('vencimiento_proximo');
    expect(await de(25)).toContain('vencimiento_proximo');
  });
});
