import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { getDb, users } from '@erp/db';
import { addDays, hoyMadrid } from '@erp/shared';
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
describe('Fase 72 · MCP real y copiloto de riesgos y seguros', () => {
  let app: INestApplication;
  let companyId: string;
  const clientes: Client[] = [];
  const originalFetch = global.fetch;
  async function conectar(token: string): Promise<Llamar> {
    const cliente = new Client({ name: 'prueba-riesgos', version: '1' });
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

  it('riesgos, controles con SoD, seguros por obra, continuidad, informe y aislamiento', async () => {
    const cuenta = async (token: string) =>
      (await authed(app, token).get('/auth/me').expect(200)).body.id as string;
    const admin = (await registerUser(app)).accessToken;
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const [a, g, l] = [
      await conectar(admin),
      await conectar(gerente),
      await conectar(lector),
    ];
    const [adminId, gerenteId] = [await cuenta(admin), await cuenta(gerente)];
    const hoy = hoyMadrid();
    const motivo = 'Motivo sintético suficiente';
    const obra = await createProject(app, admin, { status: 'adjudicada' });
    const ajenaAlJefe = await createProject(app, admin);
    const jefeToken = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    const jefe = await conectar(jefeToken);

    // Los nueve riesgos del informe; repetir no duplica.
    const plantilla = {
      responsableId: gerenteId,
      responsableControlesId: gerenteId,
    };
    expect(await l('cargar_riesgos_informe', plantilla)).toMatchObject(
      problema(403, 'READ_ONLY_PROFILE'),
    );
    expect(
      datos<{ creados: string[] }>(await g('cargar_riesgos_informe', plantilla))
        .creados,
    ).toHaveLength(9);
    expect(datos(await g('cargar_riesgos_informe', plantilla))).toEqual({
      creados: [],
    });

    // Riesgo de obra: idempotencia, versión, control con SoD y evaluación.
    const nuevo = {
      codigo: 'MCP72',
      ambito: 'obra',
      obraId: obra.id,
      categoria: 'obra',
      titulo: 'Riesgo sintético',
      descripcion: 'Descripción sintética',
      responsableId: gerenteId,
      seguros: ['responsabilidad_civil'],
      clave: 'riesgo72',
    };
    const r = datos(await a('registrar_riesgo', nuevo));
    expect(datos(await a('registrar_riesgo', nuevo)).id).toBe(r.id);
    expect(
      await a('registrar_riesgo', { ...nuevo, titulo: 'Otro' }),
    ).toMatchObject(problema(409, 'IDEMPOTENCY_KEY_REUSED'));
    const cambio = {
      riesgoId: r.id,
      titulo: 'Riesgo actualizado',
      descripcion: 'Descripción sintética',
      responsableId: gerenteId,
      seguros: ['responsabilidad_civil'],
    };
    expect(
      await a('actualizar_riesgo', { ...cambio, version: 9 }),
    ).toMatchObject(problema(409, 'VERSION_CONFLICT'));
    expect(
      datos(await a('actualizar_riesgo', { ...cambio, version: 1 })).version,
    ).toBe(2);
    const datosControl = {
      nombre: 'Control sintético',
      descripcion: 'Comprobación sintética',
      responsableId: gerenteId,
    };
    const c = datos(
      await a('crear_control', {
        riesgoId: r.id,
        codigo: 'CMCP72',
        ...datosControl,
        frecuencia: 'mensual',
        mitigacionPb: 5000,
        fechaInicio: addDays(hoy, -10),
      }),
    );
    const prueba = {
      controlId: c.id,
      fecha: hoy,
      resultado: 'eficaz',
      evidencia: 'Evidencia sintética',
    };
    expect(await g('probar_control', prueba)).toMatchObject(
      problema(403, 'SOD_CONFLICT'),
    );
    expect(datos(await a('probar_control', prueba))).toMatchObject({
      probadoPor: adminId,
    });
    expect(
      datos(
        await a('evaluar_riesgo', {
          riesgoId: r.id,
          fecha: hoy,
          probabilidad: 4,
          impacto: 5,
          justificacion: 'Justificación sintética',
        }),
      ),
    ).toMatchObject({ inherente: 20, residual: 10 });
    const accion = datos(
      await a('crear_accion_riesgo', {
        riesgoId: r.id,
        descripcion: 'Acción sintética',
        responsableId: gerenteId,
        fechaLimite: addDays(hoy, 5),
      }),
    );
    expect(
      await g('cerrar_riesgo', { riesgoId: r.id, version: 2, motivo }),
    ).toMatchObject(problema(409, 'RISK_HAS_OPEN_ITEMS'));
    datos(
      await a('cerrar_accion_riesgo', {
        accionId: accion.id,
        version: 1,
        estado: 'hecha',
        resultado: motivo,
      }),
    );
    expect(
      datos(
        await a('actualizar_control', {
          controlId: c.id,
          version: 1,
          ...datosControl,
        }),
      ),
    ).toMatchObject({ version: 2 });

    // El jefe de obra registra en la suya y no ve lo de la empresa.
    datos(
      await jefe('registrar_materializacion', {
        riesgoId: r.id,
        fecha: hoy,
        impactoCentimos: '99999999999999',
        descripcion: 'Ha ocurrido',
      }),
    );
    expect(
      datos<{ riesgos: { id: string }[] }>(
        await jefe('mapa_riesgos'),
      ).riesgos.map((x) => x.id),
    ).toEqual([r.id]);
    expect(await jefe('seguros_empresa')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );
    expect(
      (await jefe('seguros_obra', { obraId: ajenaAlJefe.id })).isError,
    ).toBe(true);

    // Seguro exigido: bloquea hasta que una cobertura llega al mínimo.
    const q = datos(
      await a('exigir_seguro_obra', {
        obraId: obra.id,
        tipo: 'responsabilidad_civil',
        minimoCentimos: '100000000',
        origen: 'Cláusula sintética',
      }),
    );
    const enCurso = () =>
      authed(app, admin)
        .patch(`/projects/${obra.id}`)
        .set('If-Match', '"1"')
        .send({ status: 'en_curso' });
    expect((await enCurso()).body.errorCode).toBe('PROJECT_INSURANCE_MISSING');
    const aseguradora = await createContact(app, admin, {
      legalName: 'Aseguradora sintética',
    });
    const factura = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: aseguradora.id,
          invoiceNumber: 'MCP72-1',
          issueDate: '2026-01-01',
          dueDate: '2026-02-01',
          lines: [{ description: 'Prima', baseAmount: 365, vatPct: 0 }],
        })
        .expect(201)
    ).body.id as string;
    // Póliza de la Fase 56: su alta ya tiene sus propias pruebas.
    const polizaId = (
      await getDb().execute(sql`
        insert into insurance_policies (company_id, created_by, contact_id, invoice_id, policy_number,
          description, expense_account, premium_cents, start_date, end_date)
        values (${companyId}, ${adminId}, ${aseguradora.id}, ${factura}, 'POLMCP72', 'Póliza sintética',
          '6250', 36500, ${addDays(hoy, -10)}, ${addDays(hoy, 20)}) returning id`)
    ).rows[0]!.id as string;
    const cobertura = datos(
      await a('registrar_cobertura_seguro', {
        polizaId,
        tipo: 'responsabilidad_civil',
        sumaCentimos: '100000000',
        franquiciaCentimos: '0',
      }),
    );
    expect(
      datos(await jefe('seguros_obra', { obraId: obra.id })),
    ).toMatchObject({ cubierta: true });
    expect((await enCurso()).status).toBe(200);
    const siniestro = datos(
      await a('abrir_siniestro', {
        coberturaId: cobertura.id,
        obraId: obra.id,
        referencia: 'SIN-MCP72',
        fechaSiniestro: addDays(hoy, -2),
        fechaParte: hoy,
        descripcion: 'Daños sintéticos',
        reclamadoCentimos: '100000',
      }),
    );
    expect(
      datos(
        await a('seguir_siniestro', {
          siniestroId: siniestro.id,
          version: 1,
          estado: 'cerrado',
          nota: 'Pagado',
          indemnizacionCentimos: '90000',
        }),
      ),
    ).toMatchObject({ estado: 'cerrado', indemnizacionCentimos: '90000' });

    // Continuidad.
    const plan = {
      criticidad: 5,
      plan: 'Plan sintético',
      responsableId: gerenteId,
      fechaRevision: addDays(hoy, 90),
    };
    const d = datos(
      await a('registrar_dependencia_critica', {
        tipo: 'sistema',
        nombre: 'Sistema sintético',
        ...plan,
      }),
    );
    datos(
      await a('actualizar_dependencia_critica', {
        dependenciaId: d.id,
        version: 1,
        ...plan,
        criticidad: 4,
      }),
    );

    // Informe con todo dentro, íntegro.
    const trimestre = Math.ceil(Number(hoy.slice(5, 7)) / 3);
    const informe = datos(
      await g('emitir_informe_riesgos', {
        ejercicio: Number(hoy.slice(0, 4)),
        trimestre,
      }),
    );
    expect(
      datos(await l('informe_riesgos', { informeId: informe.id })),
    ).toMatchObject({
      integro: true,
      datos: {
        resumen: {
          abiertos: 10,
          sinEvaluar: 9,
          impactoMaterializadoCentimos: '99999999999999',
        },
      },
    });
    expect(
      datos<{ informes: object[] }>(await l('informes_riesgos')).informes,
    ).toHaveLength(1);

    // También el jefe de obra puede ser responsable; él no ve la lista.
    expect(
      datos<{ responsables: object[] }>(await l('responsables_riesgos'))
        .responsables,
    ).toHaveLength(4);
    expect(await jefe('responsables_riesgos')).toMatchObject(
      problema(403, 'PERMISSION_DENIED'),
    );

    // Lecturas del lector y las mismas cifras en el copiloto.
    const fecha = hoy;
    for (const [name, args, esperado] of [
      ['ficha_riesgo', { riesgoId: r.id, fecha }, { residual: 10, version: 2 }],
      ['alertas_riesgos', { fecha }, { riesgosSinEvaluar: 9 }],
      ['controles_internos', { fecha }, { fecha }],
      ['seguros_empresa', { fecha }, { polizas: [{ numero: 'POLMCP72' }] }],
      ['seguros_obra', { obraId: obra.id, fecha }, { cubierta: true }],
      ['continuidad_negocio', {}, { dependencias: [{ criticidad: 4 }] }],
      ['informe_riesgos', { informeId: informe.id }, { integro: true }],
    ] as const) {
      const porMcp = datos(await l(name, args));
      expect(porMcp).toMatchObject(esperado);
      expect(await preguntar(gerente, name, args)).toEqual(porMcp);
    }
    expect(
      datos(await l('pruebas_control', { controlId: c.id })),
    ).toMatchObject({ version: 2, pruebas: [{ resultado: 'eficaz' }] });
    expect(await preguntar(gerente, 'mapa_riesgos')).toEqual(
      datos(await l('mapa_riesgos')),
    );
    expect(await preguntar(gerente, 'informe_riesgos')).toMatchObject({
      informes: [{ id: informe.id }],
    });
    for (const [n, i, campo] of [
      ['ficha_riesgo', {}, 'riesgoId'],
      ['seguros_obra', { obraId: '../seguros' }, 'obraId'],
      ['informe_riesgos', { informeId: '../x' }, 'informeId'],
    ] as const)
      expect(await preguntar(admin, n, i)).toEqual({
        error: `${campo} debe ser un UUID`,
      });
    await expect(preguntar(jefeToken, 'seguros_empresa')).rejects.toThrow(
      'PERMISSION_DENIED',
    );

    // Bajas: dirección, con versión.
    datos(await g('dar_baja_control', { controlId: c.id, version: 2, motivo }));
    expect(
      datos(await g('cerrar_riesgo', { riesgoId: r.id, version: 2, motivo })),
    ).toMatchObject({ estado: 'cerrado' });
    datos(
      await a('dar_baja_cobertura_seguro', {
        coberturaId: cobertura.id,
        version: 1,
        motivo,
      }),
    );
    datos(
      await g('quitar_seguro_obra', {
        obraId: obra.id,
        requisitoId: q.id,
        version: 1,
        motivo,
      }),
    );
    datos(
      await g('dar_baja_dependencia_critica', {
        dependenciaId: d.id,
        version: 2,
        motivo,
      }),
    );

    // Otra empresa no ve nada.
    const ajena = await crearEmpresa('Empresa ajena sintética 72');
    const email = `ajeno72-${randomUUID()}@prueba.invalid`,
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
    expect(await b('ficha_riesgo', { riesgoId: r.id })).toMatchObject(
      problema(404, 'RISK_NOT_FOUND'),
    );
    expect(await b('pruebas_control', { controlId: c.id })).toMatchObject(
      problema(404, 'CONTROL_NOT_FOUND'),
    );
    expect(await b('informe_riesgos', { informeId: informe.id })).toMatchObject(
      problema(404, 'RISK_REPORT_NOT_FOUND'),
    );
    expect((await b('seguros_obra', { obraId: obra.id })).isError).toBe(true);
    expect(datos(await b('mapa_riesgos'))).toMatchObject({ riesgos: [] });
    expect(datos(await b('seguros_empresa'))).toMatchObject({ polizas: [] });
  }, 120_000);
});
