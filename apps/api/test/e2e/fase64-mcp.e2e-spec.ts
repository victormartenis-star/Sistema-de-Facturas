import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import request from 'supertest';
import { documents, getDb, users } from '@erp/db';
import type {
  AccesoAuditorDto,
  AjusteAuditoriaDto,
  ConfirmacionSaldoDto,
  CuentaAnualDto,
  CuentasFormuladasDto,
  DepositoCuentasDto,
  SolicitudAuditoriaDto,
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
const datos = <T>(r: Record<string, unknown>) => {
  if (r.isError) throw new Error(JSON.stringify(r.structuredContent));
  return (r.structuredContent as { resultado: T }).resultado;
};

describe('Fase 64 · cliente MCP → stdio → HTTP → cuentas y auditoría, y copiloto', () => {
  let app: INestApplication;
  let companyId: string, admin: string, gerente: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;

  async function conectar(token: string): Promise<Llamar> {
    const c = new Client({ name: 'prueba-cuentas', version: '1' });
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
  const asiento = (fecha: string, debe: string, haber: string, euros: number) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: [
          { cuenta: debe, debe: euros },
          { cuenta: haber, haber: euros },
        ],
      })
      .expect(201);
  async function documento() {
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [d] = await getDb()
      .insert(documents)
      .values({
        companyId,
        storageKey: `prueba/${fileSha256}`,
        fileName: 'acta.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    return d.id;
  }
  const leerCuentas = async (c: Llamar) =>
    datos<CuentasFormuladasDto>(await c('cuentas_anuales_formuladas', anual));
  async function formular(c: Llamar) {
    datos(
      await c('abrir_borrador_cuentas', { ...anual, modelo: 'normal', motivo }),
    );
    for (const n of (await leerCuentas(c)).borrador!.notas)
      if (!n.texto)
        datos(
          await c('editar_nota_memoria', {
            ...anual,
            codigo: n.codigo,
            texto: `Texto sintético de ${n.codigo}`,
            version: n.version,
          }),
        );
    const { borrador } = await leerCuentas(c);
    expect(borrador!.impedimentos).toEqual([]);
    return datos<CuentaAnualDto>(
      await c('formular_cuentas_anuales', {
        ...anual,
        fecha: `${EJ + 1}-03-31`,
        version: borrador!.version,
      }),
    );
  }
  async function auditor(a: Llamar, ejercicio = EJ) {
    const t = await createUserWithRole(app, admin, 'auditor');
    const acceso = datos<AccesoAuditorDto>(
      await a('dar_acceso_auditor', {
        usuarioId: t.user.id,
        ejercicio,
        hasta: '2099-12-31',
      }),
    );
    return { token: t.accessToken, acceso };
  }
  const preguntar = (
    token: string,
    name: string,
    input: Record<string, unknown>,
  ) => {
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
    ).executeTool(name, input, token);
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
    await asiento(`${EJ}-01-10`, '5720', '1000', 10_000);
    await asiento(`${EJ}-06-30`, '5720', '7050', 5_000.07);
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
  const cerrar = () =>
    authed(app, admin)
      .post(`/contabilidad/ejercicios/${EJ}/cerrar`)
      .expect(200);

  it('cuentas: borrador, formulación, firma, aprobación por otra persona y depósito', async () => {
    const a = await conectar(admin);
    const g = await conectar(gerente);
    await cerrar();
    const f = await formular(a);
    expect(f).toMatchObject({ estado: 'formulada', edicion: 1 });
    const s = await leerCuentas(a);
    expect(s.formulada).toMatchObject({ integra: true, vigente: true });
    expect(s.formulada!.contenido.estados.balance.cuadra).toBe(true);

    const firma = await authed(app, admin)
      .post('/e-signature/requests')
      .set('Idempotency-Key', randomUUID())
      .send({
        entityTipo: 'cuentas_anuales',
        entityId: f.id,
        titulo: 'Cuentas sintéticas',
        firmantes: [{ nombre: 'Persona sintética' }],
      })
      .expect(201);
    await authed(app, admin)
      .post(
        `/e-signature/requests/${firma.body.id}/firmantes/${firma.body.firmantes[0].id}/firmar`,
      )
      .send({ firmaData: 'ZmlybWE=' })
      .expect((r) => expect([200, 201]).toContain(r.status));
    const { firmas } = datos<{
      firmas: { id: string; entityId: string; estado: string }[];
    }>(await a('firmas_cuentas_anuales'));
    expect(firmas).toEqual([
      expect.objectContaining({ entityId: f.id, estado: 'completada' }),
    ]);

    const aprobar = {
      ...anual,
      fecha: `${EJ + 1}-06-30`,
      documentoId: await documento(),
      firmaId: firmas[0].id,
      version: f.version,
    };
    expect(await a('aprobar_cuentas_anuales', aprobar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(
      await g('aprobar_cuentas_anuales', { ...aprobar, version: 99 }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    const ok = datos<CuentaAnualDto>(
      await g('aprobar_cuentas_anuales', aprobar),
    );
    const paquete = datos<DepositoCuentasDto>(
      await a('deposito_cuentas_anuales', anual),
    );
    expect(paquete).toMatchObject({ formatoOficial: false });
    expect(paquete.archivos).toHaveLength(4);
    expect(
      datos<CuentaAnualDto>(
        await a('registrar_deposito_cuentas', {
          ...anual,
          fecha: `${EJ + 1}-07-15`,
          documentoId: await documento(),
          referencia: 'Depósito sintético',
          version: ok.version,
        }),
      ).estado,
    ).toBe('depositada');
    expect(datos(await a('transicion_libro_oficial', anual))).toMatchObject({
      listo: false,
    });

    expect(await preguntar(admin, 'estado_cuentas_anuales', anual)).toEqual({
      ejercicio: EJ,
      modeloPropuesto: null,
      ediciones: [
        {
          edicion: 1,
          modelo: 'normal',
          estado: 'depositada',
          formulada: `${EJ + 1}-03-31`,
          aprobada: `${EJ + 1}-06-30`,
          depositada: `${EJ + 1}-07-15`,
        },
      ],
      vigente: true,
      borrador: null,
    });
  });

  it('auditoría: lista PBC, circularización, muestra y ajuste con SoD', async () => {
    const a = await conectar(admin);
    const g = await conectar(gerente);
    const s = datos<SolicitudAuditoriaDto>(
      await a('crear_solicitud_auditoria', {
        ...anual,
        tipo: 'sumas_saldos',
        descripcion: 'Sumas y saldos',
        vencimiento: `${EJ + 1}-04-30`,
      }),
    );
    datos(await a('entregar_solicitud_auditoria', { id: s.id, version: 1 }));
    expect(
      datos(await a('entrega_solicitud_auditoria', { id: s.id })),
    ).toMatchObject({ integra: true, contenido: { tipo: 'sumas_saldos' } });
    datos(
      await a('resolver_solicitud_auditoria', {
        id: s.id,
        version: 2,
        estado: 'aceptada',
      }),
    );

    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const c = datos<ConfirmacionSaldoDto>(
      await a('crear_confirmacion_saldo', {
        ...anual,
        tipo: 'cliente',
        terceroId: cliente.id,
      }),
    );
    expect(c.librosCentimos).toBe('0');
    const avanzar = (version: number, d: object) =>
      a('avanzar_confirmacion_saldo', { id: c.id, version, ...d });
    datos(await avanzar(1, { accion: 'enviar', fecha: `${EJ + 1}-01-15` }));
    datos(
      await avanzar(2, {
        accion: 'responder',
        fecha: `${EJ + 1}-02-01`,
        documentoId: await documento(),
        confirmadoCentimos: '1500',
      }),
    );
    expect(
      await avanzar(3, {
        accion: 'conciliar',
        partidas: [{ concepto: 'Cobro en tránsito', importeCentimos: '1000' }],
      }),
    ).toMatchObject(problema(422, 'CONFIRMATION_NOT_RECONCILED'));

    const muestra = {
      ...anual,
      poblacion: 'asientos',
      tamano: 1,
      semilla: 'x',
    };
    const m1 = datos<{ totalPoblacion: number }>(
      await a('muestra_auditoria', muestra),
    );
    expect(m1.totalPoblacion).toBe(2);
    expect(datos(await g('muestra_auditoria', muestra))).toEqual(m1);

    const aj = datos<AjusteAuditoriaDto>(
      await a('proponer_ajuste_auditoria', {
        ...anual,
        tipo: 'ajuste',
        descripcion: 'Gasto sin registrar',
        referencia: 'AJ-1',
        lineas: [
          { cuenta: '6210', debeCentimos: '12345', haberCentimos: '0' },
          { cuenta: '4100', debeCentimos: '0', haberCentimos: '12345' },
        ],
      }),
    );
    const aceptar = { id: aj.id, version: 1, estado: 'aceptado' };
    expect(await a('decidir_ajuste_auditoria', aceptar)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    datos(await g('decidir_ajuste_auditoria', aceptar));
    expect(
      datos<AjusteAuditoriaDto>(
        await g('decidir_ajuste_auditoria', {
          id: aj.id,
          version: 2,
          estado: 'contabilizado',
        }),
      ).asientoId,
    ).toEqual(expect.any(String));

    expect(await preguntar(admin, 'auditoria_externa', anual)).toEqual({
      ejercicio: EJ,
      solicitudes: [
        expect.objectContaining({ tipo: 'sumas_saldos', estado: 'aceptada' }),
      ],
      confirmaciones: [
        expect.objectContaining({
          estado: 'con_diferencia',
          sinExplicarCentimos: '1500',
        }),
      ],
      ajustes: [
        {
          tipo: 'ajuste',
          referencia: 'AJ-1',
          descripcion: 'Gasto sin registrar',
          efectoResultadoCentimos: '-12345',
          estado: 'contabilizado',
        },
      ],
    });
  });

  it('el auditor lee solo sus ejercicios y no escribe ni usa el copiloto', async () => {
    const a = await conectar(admin);
    await cerrar();
    const { token, acceso } = await auditor(a);
    const x = await conectar(token);
    expect(datos(await x('ejercicios_auditor'))).toEqual({
      ejercicios: [{ ejercicio: EJ, hasta: '2099-12-31' }],
    });
    // El borrador no es para el auditor; lo formulado, sí.
    datos(
      await a('abrir_borrador_cuentas', { ...anual, modelo: 'normal', motivo }),
    );
    expect(await x('cuentas_anuales_formuladas', anual)).toMatchObject(
      problema(404, 'ANNUAL_ACCOUNTS_NOT_FOUND'),
    );
    datos(
      await a('descartar_borrador_cuentas', { ...anual, motivo, version: 1 }),
    );
    await formular(a);
    expect(await leerCuentas(x)).toMatchObject({
      ediciones: [{ estado: 'formulada' }],
      borrador: null,
    });

    const lecturas = [
      'cuentas_anuales_formuladas',
      'solicitudes_auditoria',
      'confirmaciones_saldo',
      'ajustes_auditoria',
    ];
    for (const n of lecturas) {
      datos(await x(n, anual));
      expect(await x(n, { ejercicio: EJ - 1 })).toMatchObject(
        problema(403, 'AUDIT_YEAR_FORBIDDEN'),
      );
    }
    for (const [n, d] of [
      ['transicion_libro_oficial', anual],
      ['firmas_cuentas_anuales', {}],
      ['accesos_auditor', {}],
      ['alertas_cumplimiento', anual],
    ] as const)
      expect(await x(n, d)).toMatchObject(problema(403, 'PERMISSION_DENIED'));
    expect(
      await x('crear_solicitud_auditoria', {
        ...anual,
        tipo: 'otro',
        descripcion: 'Contratos',
        vencimiento: `${EJ + 1}-04-30`,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { resultado: { status: 403 } },
    });
    await authed(app, token)
      .post('/copiloto/query')
      .send({ question: 'Hola', history: [] })
      .expect(403);

    datos(
      await a('revocar_acceso_auditor', {
        id: acceso.id,
        version: acceso.version,
        motivo,
      }),
    );
    expect(await x('cuentas_anuales_formuladas', anual)).toMatchObject(
      problema(403, 'AUDIT_YEAR_FORBIDDEN'),
    );
  });

  it('roles y empresas: sin acceso para obra y cada token ve lo suyo', async () => {
    const a = await conectar(admin);
    datos(
      await a('abrir_borrador_cuentas', { ...anual, modelo: 'normal', motivo }),
    );
    const obra = await createProject(app, admin);
    const tokenJefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    const jefe = await conectar(tokenJefe);
    for (const n of ['cuentas_anuales_formuladas', 'solicitudes_auditoria'])
      expect(await jefe(n, anual)).toMatchObject(
        problema(403, 'PERMISSION_DENIED'),
      );
    const adm = await conectar(
      (await createUserWithRole(app, admin, 'administracion')).accessToken,
    );
    expect(await adm('accesos_auditor')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    for (const n of ['estado_cuentas_anuales', 'auditoria_externa'])
      await expect(preguntar(tokenJefe, n, anual)).rejects.toThrow('403');
    expect(
      await preguntar(admin, 'estado_cuentas_anuales', anual),
    ).toMatchObject({
      borrador: {
        impedimentos: expect.arrayContaining([{ codigo: 'ejercicio_abierto' }]),
        notasSinTexto: expect.arrayContaining(['Existencias']),
      },
    });
    global.fetch = originalFetch;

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
    expect(await leerCuentas(b)).toMatchObject({
      ediciones: [],
      formulada: null,
      borrador: null,
    });
  });
});
