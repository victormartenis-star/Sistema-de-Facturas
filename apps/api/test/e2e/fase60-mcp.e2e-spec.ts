import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { documents, getDb, invoices, users } from '@erp/db';
import type {
  ContratoSocioDto,
  ExpedienteValorDto,
  InteresVinculadoDto,
  LimiteVinculadasDto,
  OperacionesVinculadasDto,
  PartesVinculadasDto,
  ResumenVinculadasDto,
} from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { CopilotoService } from '../../src/copiloto/copiloto.service';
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
// Cifras sintéticas en un ejercicio ya terminado.
const EJ = 2024;
const anual = { ejercicio: EJ };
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
type Fila = { id: string; version: number };
const datos = <T = Fila>(r: Record<string, unknown>) => {
  if (r.isError) throw new Error(JSON.stringify(r.structuredContent));
  return (r.structuredContent as { resultado: T }).resultado;
};

describe('Fase 60 · cliente MCP → stdio → HTTP → vinculadas, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-vinculadas', version: '1' });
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
  async function documento() {
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [d] = await getDb()
      .insert(documents)
      .values({
        companyId,
        storageKey: `prueba/${fileSha256}`,
        fileName: 'soporte.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    return d.id;
  }
  /** Socio único con la 5510, en la que presta 10.000 € el 1 de enero. */
  async function socio(a: Llamar) {
    await authed(app, admin)
      .post('/contabilidad/cuentas/inicializar')
      .expect(200);
    for (const [codigo, tipo] of [
      ['5510', 'activo'],
      ['6620', 'gasto'],
    ])
      await authed(app, admin)
        .post('/contabilidad/cuentas')
        .send({ codigo, nombre: `Cuenta ${codigo}`, tipo })
        .expect(201);
    const contacto = await createContact(app, admin, {
      legalName: 'Socio sintético',
    });
    const p = datos(
      await a('crear_parte_vinculada', {
        contactoId: contacto.id,
        tipo: 'socio_unico',
        motivo,
        desde: '2020-01-01',
      }),
    );
    const cuenta = datos(
      await a('marcar_cuenta_vinculada', { parteId: p.id, cuenta: '5510' }),
    );
    await authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha: `${EJ}-01-01`,
        concepto: 'Préstamo sintético',
        lineas: [
          { cuenta: '5720', debe: 10_000 },
          { cuenta: '5510', haber: 10_000 },
        ],
      })
      .expect(201);
    return { p, cuenta, contactoId: contacto.id };
  }
  const operaciones = async (c: Llamar, d: object = {}) =>
    datos<OperacionesVinculadasDto>(
      await c('operaciones_vinculadas', { ...anual, ...d }),
    );
  const resumen = async (c: Llamar) =>
    datos<ResumenVinculadasDto>(await c('resumen_vinculadas', anual));
  const preguntar = (token: string, name: string) => {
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
      .executeTool(name, anual, token)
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

  it('operaciones: se leen, se reclasifican con versión y se miden con los límites', async () => {
    const a = await conectar(admin);
    const { p, cuenta, contactoId } = await socio(a);
    const [f] = await getDb()
      .insert(invoices)
      .values({
        companyId,
        kind: 'compra',
        contactId: contactoId,
        invoiceNumber: 'F-60',
        issueDate: `${EJ}-05-10`,
        dueDate: `${EJ}-06-10`,
        baseAmount: '200.05',
        vatAmount: '0',
        totalAmount: '200.05',
        status: 'aprobada',
      })
      .returning();
    const manual = {
      parteId: p.id,
      fecha: `${EJ}-09-01`,
      tipo: 'cesion_personal',
      sentido: 'pago',
      importeCentimos: '30000',
      descripcion: 'Cesión sintética',
      clave: randomUUID(),
    };
    const o = datos(await a('registrar_operacion_vinculada', manual));
    // Repetir la petición con su clave no la duplica.
    expect(datos(await a('registrar_operacion_vinculada', manual)).id).toBe(
      o.id,
    );
    expect(await operaciones(a, { limite: 1 })).toMatchObject({
      total: 3,
      operaciones: [{ origen: 'apunte', tipo: 'prestamo', version: null }],
    });

    const clase = {
      origen: 'factura',
      origenId: f.id,
      tipo: 'bienes',
      motivo,
    };
    const c = datos(await a('clasificar_operacion_vinculada', clase));
    expect(await a('clasificar_operacion_vinculada', clase)).toMatchObject(
      problema(428, 'PRECONDITION_REQUIRED'),
    );
    datos(
      await a('clasificar_operacion_vinculada', {
        ...clase,
        tipo: 'excluida',
        version: c.version,
      }),
    );
    expect(
      (await operaciones(a, { tipo: 'excluida' })).operaciones,
    ).toMatchObject([{ origenId: f.id, importeCentimos: '20005', version: 2 }]);
    expect((await resumen(a)).partes).toMatchObject([
      { nombre: 'Socio sintético', totalCentimos: '1030000' },
    ]);
    datos(
      await a('anular_operacion_vinculada', {
        id: o.id,
        version: o.version,
        motivo,
      }),
    );

    expect(datos(await a('alertas_vinculadas', anual))).toMatchObject({
      alertas: [{ codigo: 'sin_limites' }, { codigo: 'saldo_sin_documentar' }],
    });
    const limite = {
      ...anual,
      finalidad: 'informacion',
      ambito: 'persona',
      limiteCentimos: '100',
      baseLegal: 'Norma sintética',
    };
    const l = datos(await a('fijar_limite_vinculadas', limite));
    datos(
      await a('fijar_limite_vinculadas', {
        ...limite,
        limiteCentimos: '999999',
        version: l.version,
      }),
    );
    expect(
      datos<{ limites: LimiteVinculadasDto[] }>(
        await a('limites_vinculadas', anual),
      ).limites,
    ).toMatchObject([{ limiteCentimos: '999999', version: 2 }]);
    expect(await preguntar(admin, 'operaciones_vinculadas')).toMatchObject({
      partes: [{ nombre: 'Socio sintético', totalCentimos: '1000000' }],
      saldos: [
        {
          cuenta: '5510',
          parte: 'Socio sintético',
          saldoCentimos: '-1000000',
        },
      ],
      avisos: [
        {
          codigo: 'umbral_informacion',
          parte: 'Socio sintético',
          limiteCentimos: '999999',
        },
        { codigo: 'saldo_sin_documentar', parte: 'Socio sintético' },
      ],
    });

    const retirada = { id: cuenta.id, version: cuenta.version, motivo };
    datos(await a('retirar_cuenta_vinculada', retirada));
    datos(
      await a('cerrar_parte_vinculada', {
        id: p.id,
        version: p.version,
        hasta: `${EJ}-12-31`,
        motivo,
      }),
    );
    expect(
      datos<PartesVinculadasDto>(await a('partes_vinculadas')),
    ).toMatchObject({ partes: [{ hasta: `${EJ}-12-31` }], cuentas: [] });
  });

  it('expediente, contrato e intereses: los decide otra persona', async () => {
    const a = await conectar(admin);
    const g = await conectar(gerente);
    const { p, cuenta } = await socio(a);
    const documentoId = await documento();

    const e = datos<ExpedienteValorDto>(
      await a('crear_expediente_valor', {
        ...anual,
        parteId: p.id,
        tipo: 'prestamo',
        metodo: 'precio_libre_comparable',
        comparables: [
          { descripcion: 'Comparable', fuente: 'Fuente', valor: '5 %' },
        ],
        conclusion: 'El precio está en rango de mercado',
        documentoId,
      }),
    );
    const aprobar = { id: e.id, version: e.version, estado: 'aprobado' };
    expect(await a('decidir_expediente_valor', aprobar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    datos(await g('decidir_expediente_valor', aprobar));
    expect(await g('decidir_expediente_valor', aprobar)).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 409 } },
    });

    const c = datos<ContratoSocioDto>(
      await a('crear_contrato_socio_unico', {
        parteId: p.id,
        fecha: `${EJ}-01-01`,
        objeto: 'Préstamo sintético',
        condiciones: 'Condiciones sintéticas',
        importeCentimos: '1000000',
        documentoId,
      }),
    );
    datos(
      await a('decidir_contrato_socio_unico', {
        id: c.id,
        version: c.version,
        estado: 'inscrito',
        fecha: `${EJ}-02-01`,
      }),
    );
    expect(datos(await a('libro_contratos_socio_unico'))).toMatchObject({
      contratos: [{ numero: 1, inscripcion: { fecha: `${EJ}-02-01` } }],
    });

    const i = datos<InteresVinculadoDto>(
      await a('proponer_intereses_vinculados', {
        cuentaVinculadaId: cuenta.id,
        desde: `${EJ}-01-01`,
        hasta: `${EJ}-12-31`,
        tipoPb: 500,
        fundamento: 'Tipo de referencia sintético',
        retencionPb: 1_900,
        cuentaGasto: '6620',
      }),
    );
    // 10.000 € × 5 % × 366/365 = 501,37; retención del 19 % = 95,26.
    expect(i).toMatchObject({
      enContraCentimos: '50137',
      retencionCentimos: '9526',
    });
    const asentar = { id: i.id, version: i.version, estado: 'contabilizado' };
    expect(await a('decidir_intereses_vinculados', asentar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(
      datos<InteresVinculadoDto>(
        await g('decidir_intereses_vinculados', asentar),
      ).asientoId,
    ).toBeTruthy();
    expect(
      (await operaciones(a, { tipo: 'intereses' })).operaciones,
    ).toMatchObject([{ sentido: 'pago', importeCentimos: '50137' }]);

    expect(await preguntar(admin, 'documentacion_vinculadas')).toEqual({
      ejercicio: EJ,
      expedientes: [
        {
          parte: 'Socio sintético',
          tipo: 'prestamo',
          metodo: 'precio_libre_comparable',
          estado: 'aprobado',
        },
      ],
      intereses: [
        {
          cuenta: '5510',
          desde: `${EJ}-01-01`,
          hasta: `${EJ}-12-31`,
          tipoPb: 500,
          aFavorCentimos: '0',
          enContraCentimos: '50137',
          retencionCentimos: '9526',
          estado: 'contabilizado',
        },
      ],
      contratosSocioUnico: [
        {
          numero: 1,
          fecha: `${EJ}-01-01`,
          objeto: 'Préstamo sintético',
          importeCentimos: '1000000',
          estado: 'inscrito',
        },
      ],
      decisionesSocioUnico: [],
    });
  });

  it('roles y empresas: sin acceso para obra y cada token ve lo suyo', async () => {
    const a = await conectar(admin);
    const { p, cuenta } = await socio(a);
    const obra = await createProject(app, admin);
    const tokenJefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    const jefe = await conectar(tokenJefe);
    for (const [n, d] of [
      ['partes_vinculadas', {}],
      ['libro_contratos_socio_unico', {}],
      ['resumen_vinculadas', anual],
      ['intereses_vinculados', anual],
      ['cuadre_vinculadas_consolidacion', { ...anual, grupoId: randomUUID() }],
    ] as const)
      expect(await jefe(n, d)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );
    for (const n of ['operaciones_vinculadas', 'documentacion_vinculadas'])
      await expect(preguntar(tokenJefe, n)).rejects.toThrow('403');

    // Administración propone, pero no decide; el lector solo lee.
    const adm = await conectar(
      (await createUserWithRole(app, admin, 'administracion')).accessToken,
    );
    expect(
      await adm('decidir_intereses_vinculados', {
        id: randomUUID(),
        version: 1,
        estado: 'contabilizado',
      }),
    ).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    const lector = await conectar(
      (await createUserWithRole(app, admin, 'lector')).accessToken,
    );
    expect((await resumen(lector)).partes).toHaveLength(1);
    expect(
      await lector('marcar_cuenta_vinculada', {
        parteId: p.id,
        cuenta: '5510',
      }),
    ).toMatchObject(problema(403, 'READ_ONLY_PROFILE'));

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
    expect(datos(await b('partes_vinculadas'))).toEqual({
      partes: [],
      cuentas: [],
    });
    expect(
      await b('retirar_cuenta_vinculada', {
        id: cuenta.id,
        version: cuenta.version,
        motivo,
      }),
    ).toMatchObject(problema(404, 'RELATED_ACCOUNT_NOT_FOUND'));
    // Son cinco servidores MCP, uno por usuario.
  }, 90_000);
});
