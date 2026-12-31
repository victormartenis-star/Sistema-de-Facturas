import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  accrualParameters,
  auditLog,
  companies,
  ebitdaAdjustments,
  getDb,
  invoices,
  journalEntries,
  ledgerAccounts,
  monthlyAccruals,
  users,
} from '@erp/db';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { signJwt } from '../../src/auth/jwt';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, status: number, errorCode: string) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ status, errorCode });
}
const raiz = '/analisis-financiero';
const ajustes = `${raiz}/ajustes-ebitda`;
const devengos = '/cierre-mensual/2026/3/devengos';
const motivo = 'Motivo sintético de prueba';

describe('Fase 56 · resultado recurrente y devengo del cierre', () => {
  let app: INestApplication;
  let admin: string, gerente: string, companyId: string;

  const escribir = (
    metodo: 'post' | 'put' | 'patch',
    url: string,
    d: object,
    op: { token?: string; version?: number; clave?: string } = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](url)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, q: object = {}, token = admin) =>
    authed(app, token).get(url).query(q);
  const ebitda = async (mes = 3) =>
    (await leer(`${raiz}/ebitda`, { ejercicio: 2026, mes }).expect(200)).body;

  async function asiento(
    fecha: string,
    ...lineas: [cuenta: string, debe: number, haber: number][]
  ) {
    const r = await authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: lineas.map(([cuenta, debe, haber]) => ({
          cuenta,
          debe,
          haber,
        })),
      })
      .expect(201);
    return r.body as {
      id: string;
      version: number;
      lineas: { id: string; cuenta: string }[];
    };
  }
  /** Apunte de una cuenta dentro de un asiento. */
  async function apunte(asientoId: string, cuenta: string) {
    const r = await getDb().execute(sql`select l.id from journal_entry_lines l
      join ledger_accounts a on a.id = l.account_id
      where l.entry_id = ${asientoId} and a.code = ${cuenta}`);
    return (r.rows[0] as { id: string }).id;
  }
  const parametros = (
    d: object = {},
    op: { token?: string; version?: number; clave?: string } = {},
  ) =>
    escribir(
      'put',
      '/cierre-mensual/parametros-devengo/2026',
      {
        tipoImpuestoBps: 2500,
        pagasAnualCentimos: '1200000',
        norma: 'Norma y convenio sintéticos',
        ...d,
      },
      op,
    );
  const tarea = async (codigo: string, mes = 3) =>
    (await leer(`/cierre/2026/${mes}`).expect(200)).body.tareas.find(
      (t: { codigo: string }) => t.codigo === codigo,
    );

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect((r) => expect([200, 201]).toContain(r.status));
  });
  afterAll(async () => {
    await app.close();
  });

  it('EBITDA recurrente: cuentas marcadas, ajuste trazable, SoD, versión y reversión', async () => {
    await asiento('2026-03-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    await asiento('2026-03-11', ['6710', 500, 0], ['5720', 0, 500]);
    const gasto = await asiento(
      '2026-03-12',
      ['6250', 2_000, 0],
      ['5720', 0, 2_000],
    );
    expect((await ebitda()).delMes).toMatchObject({
      ebitdaCentimos: '750000',
      cuentasNoRecurrentesCentimos: '50000',
      ebitdaRecurrenteCentimos: '800000',
      calidad: { cajaGeneradaCentimos: '750000' },
    });

    const apunteId = await apunte(gasto.id, '6250');
    const d = {
      apunteId,
      importeCentimos: '150000',
      motivo,
      referencia: 'Expediente sintético',
    };
    problema(
      await authed(app, admin).post(ajustes).send(d),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    problema(
      await escribir('post', ajustes, { ...d, importeCentimos: '200001' }),
      422,
      'EBITDA_ADJUSTMENT_INVALID',
    );
    for (const cuenta of ['5720'])
      problema(
        await escribir('post', ajustes, {
          ...d,
          apunteId: await apunte(gasto.id, cuenta),
        }),
        422,
        'EBITDA_ADJUSTMENT_INVALID',
      );
    const clave = randomUUID();
    const a = await escribir('post', ajustes, d, { clave }).expect(201);
    expect(a.body).toMatchObject({
      estado: 'propuesta',
      version: 1,
      cuenta: '6250',
      efectoCentimos: '150000',
    });
    const repetida = await escribir('post', ajustes, d, { clave });
    expect(repetida.body).toEqual(a.body);
    problema(
      await escribir(
        'post',
        ajustes,
        { ...d, importeCentimos: '1' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir('post', ajustes, d),
      409,
      'EBITDA_ADJUSTMENT_EXISTS',
    );
    // Una propuesta no cambia el informe y deja pendiente el checklist.
    expect((await ebitda()).delMes.ajustesCentimos).toBe('0');
    expect((await tarea('no_recurrentes')).automatico.estado).toBe('pendiente');

    const url = `${ajustes}/${a.body.id}`;
    const ok = { estado: 'aprobada' };
    problema(
      await escribir('patch', url, ok, { token: gerente }),
      428,
      'PRECONDITION_REQUIRED',
    );
    expect(
      (
        await authed(app, gerente)
          .patch(url)
          .set('Idempotency-Key', randomUUID())
          .set('If-Match', 'x')
          .send(ok)
      ).status,
    ).toBe(400);
    problema(
      await escribir('patch', url, ok, { token: gerente, version: 9 }),
      409,
      'VERSION_CONFLICT',
    );
    problema(
      await escribir('patch', url, ok, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    await escribir('patch', url, ok, { token: gerente, version: 1 }).expect(
      200,
    );
    expect((await ebitda()).delMes).toMatchObject({
      ajustesCentimos: '150000',
      ebitdaRecurrenteCentimos: '950000',
    });

    problema(
      await escribir('patch', url, { estado: 'revertida' }, { version: 2 }),
      400,
      'VALIDATION_ERROR',
    );
    const r = await escribir(
      'patch',
      url,
      { estado: 'revertida', motivo },
      { version: 2 },
    ).expect(200);
    expect(r.body).toMatchObject({ estado: 'revertida', version: 3 });
    expect((await ebitda()).delMes.ebitdaRecurrenteCentimos).toBe('800000');
    const eventos = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, a.body.id));
    expect(eventos).toHaveLength(3);
  });

  it('la anulación del asiento compensa el ajuste en el mes del contra-asiento', async () => {
    const g = await asiento('2026-02-10', ['6250', 100, 0], ['5720', 0, 100]);
    const a = await escribir('post', ajustes, {
      apunteId: await apunte(g.id, '6250'),
      importeCentimos: '10000',
      motivo,
      referencia: 'Expediente',
    }).expect(201);
    await escribir(
      'patch',
      `${ajustes}/${a.body.id}`,
      { estado: 'aprobada' },
      { token: gerente, version: 1 },
    ).expect(200);
    await authed(app, admin)
      .post(`/contabilidad/asientos/${g.id}/anular`)
      .set('If-Match', `"${g.version}"`)
      .send({ motivo, fecha: '2026-03-05' })
      .expect((r) => expect([200, 201]).toContain(r.status));
    expect((await ebitda(2)).delMes.ebitdaRecurrenteCentimos).toBe('0');
    const marzo = await ebitda(3);
    expect(marzo.delMes).toMatchObject({
      ebitdaCentimos: '10000',
      ajustesCentimos: '-10000',
      ebitdaRecurrenteCentimos: '0',
    });
    expect(marzo.acumulado.ebitdaRecurrenteCentimos).toBe('0');
  });

  it('un mes cerrado no admite ajustes ni devengos', async () => {
    const g = await asiento('2026-03-10', ['6250', 100, 0], ['5720', 0, 100]);
    const apunteId = await apunte(g.id, '6250');
    await authed(app, admin)
      .post('/contabilidad/periodos/2026/3/cerrar')
      .expect(200);
    problema(
      await escribir('post', ajustes, {
        apunteId,
        importeCentimos: '1',
        motivo,
        referencia: 'Expediente',
      }),
      409,
      'CLOSE_PERIOD_CLOSED',
    );
    problema(await escribir('post', devengos, {}), 409, 'CLOSE_PERIOD_CLOSED');
    for (const url of ['metricas', 'parametros-devengo'])
      expect((await leer(`/cierre-mensual/${url}/99999`)).status).toBe(400);
    expect((await leer('/cierre-mensual/2026/13/devengos')).status).toBe(422);
    expect(
      (await leer('/cierre-mensual/metricas/2026').expect(200)).body.meses[2],
    ).toMatchObject({ mes: 3, estado: 'cerrado', reaperturas: 0 });
  });

  it('umbral: cobertura parcial hasta clasificar los costes', async () => {
    await asiento('2026-03-10', ['5720', 1_000, 0], ['7050', 0, 1_000]);
    await asiento('2026-03-11', ['6000', 400, 0], ['5720', 0, 400]);
    await asiento('2026-03-12', ['6250', 300, 0], ['5720', 0, 300]);
    const q = { ejercicio: 2026, mes: 3 };
    expect((await leer(`${raiz}/umbral`, q).expect(200)).body).toMatchObject({
      cobertura: 'parcial',
      umbralCentimos: null,
    });
    for (const [codigo, naturalezaCoste] of [
      ['6000', 'variable'],
      ['6250', 'fijo'],
    ] as const)
      await getDb()
        .update(ledgerAccounts)
        .set({ naturalezaCoste })
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.code, codigo),
          ),
        );
    expect((await leer(`${raiz}/umbral`, q).expect(200)).body).toMatchObject({
      cobertura: 'completa',
      umbralCentimos: '50000',
      margenSeguridadBps: '5000',
    });
  });

  it('devengo completo: amortización, seguro, pagas e impuesto, con SoD y sin duplicar', async () => {
    // Prima contabilizada desde su factura de compra.
    const proveedor = await createContact(app, admin, {
      kind: 'proveedor',
      legalName: 'Aseguradora sintética',
    });
    const f = await authed(app, admin)
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: proveedor.id,
        invoiceNumber: 'S-1',
        issueDate: '2026-03-01',
        dueDate: '2026-04-01',
        lines: [{ description: 'Prima', baseAmount: 365, vatPct: 0 }],
      })
      .expect(201);
    // La aprobación de compras exige albaranes: aquí solo importa el asiento.
    await getDb()
      .update(invoices)
      .set({ status: 'aprobada' })
      .where(eq(invoices.id, f.body.id));
    await authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);
    const [gasto] = (
      await getDb().execute(sql`select a.code from journal_entries e
        join journal_entry_lines l on l.entry_id = e.id
        join ledger_accounts a on a.id = l.account_id
        where e.source_id = ${f.body.id} and a.code like '6%'`)
    ).rows as { code: string }[];
    const poliza = {
      facturaId: f.body.id,
      numero: 'POL-1',
      descripcion: 'Responsabilidad civil',
      cuentaGasto: gasto.code,
      primaCentimos: '36500',
      desde: '2026-03-01',
      hasta: '2027-02-28',
    };
    problema(
      await escribir('post', '/cierre-mensual/polizas-seguro', {
        ...poliza,
        primaCentimos: '36501',
      }),
      422,
      'INSURANCE_PREMIUM_NOT_POSTED',
    );
    const p = await escribir(
      'post',
      '/cierre-mensual/polizas-seguro',
      poliza,
    ).expect(201);
    await authed(app, admin)
      .post('/activos')
      .send({
        codigo: 'AF-1',
        nombre: 'Activo sintético',
        categoria: 'utillaje',
        fechaAdquisicion: '2026-03-01',
        fechaInicio: '2026-03-01',
        coste: 1200,
        vidaUtilMeses: 12,
      })
      .expect(201);
    await asiento('2026-03-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);

    // Sin parámetros el impuesto no se puede estimar.
    const antes = await ebitda();
    expect(antes.devengo).toMatchObject({
      estado: 'resultado_no_devengado',
      faltanParametros: ['impuesto'],
      resultadoAjustadoEstimadoCentimos: null,
    });
    await parametros().expect(200);
    problema(
      await parametros({ tipoImpuestoBps: 1 }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await parametros({ tipoImpuestoBps: 1 }, { version: 7 }),
      409,
      'VERSION_CONFLICT',
    );
    // 10.000,00 − 365,00 − 100,00 amortización + 334,00 seguro − 3.000,00
    // pagas de enero a marzo = 6.869,00 antes de impuestos; 25 % = 1.717,25.
    const estimado = (await ebitda()).devengo.resultadoAjustadoEstimadoCentimos;
    expect(estimado).toBe('515175');
    for (const t of ['amortizacion', 'devengo_seguros', 'impuesto_devengado'])
      expect((await tarea(t)).automatico.estado).toBe('pendiente');

    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const clave = randomUUID();
    const prep = await escribir('post', devengos, {}, { token: adm, clave });
    expect(prep.status).toBe(201);
    expect(prep.body.amortizacion).toMatchObject({ cuotas: 1, omitidos: [] });
    expect(
      prep.body.documento.lineas.map(
        (l: { concepto: string; importeCentimos: string }) => [
          l.concepto,
          l.importeCentimos,
        ],
      ),
    ).toEqual([
      ['seguros', '33400'],
      ['pagas_extra', '300000'],
      ['impuesto', '171725'],
    ]);
    const repetida = await escribir(
      'post',
      devengos,
      {},
      { token: adm, clave },
    );
    expect(repetida.body).toEqual(prep.body);

    const url = `/cierre-mensual/devengos/${prep.body.documento.id}`;
    const ok = { estado: 'aprobada' };
    // La persona que fijó los parámetros no aprueba su efecto.
    problema(
      await escribir('patch', url, ok, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    expect(
      (await escribir('patch', url, ok, { token: adm, version: 1 })).status,
    ).toBe(403);

    // Un asiento posterior deja el borrador obsoleto.
    await asiento('2026-03-20', ['5720', 100, 0], ['7050', 0, 100]);
    problema(
      await escribir('patch', url, ok, { token: gerente, version: 1 }),
      409,
      'MONTHLY_ACCRUAL_STALE',
    );
    const prep2 = await escribir('post', devengos, {}, { token: adm }).expect(
      201,
    );
    expect(prep2.body.amortizacion.cuotas).toBe(0);
    const aprobado = await escribir(
      'patch',
      `/cierre-mensual/devengos/${prep2.body.documento.id}`,
      ok,
      { token: gerente, version: 1 },
    ).expect(200);
    expect(aprobado.body).toMatchObject({ estado: 'aprobada', version: 2 });
    for (const l of aprobado.body.lineas) {
      expect(l.asientoId).toBeTruthy();
      expect(Boolean(l.asientoReversionId)).toBe(l.concepto === 'seguros');
    }
    const asientos = await getDb()
      .select({ o: journalEntries.source, f: journalEntries.entryDate })
      .from(journalEntries)
      .where(
        sql`${journalEntries.source} in ('periodificacion', 'impuesto_devengado')`,
      );
    expect(asientos).toHaveLength(3);
    expect(asientos.every((x) => x.f === '2026-03-31')).toBe(true);

    const despues = await ebitda();
    expect(despues.devengo).toMatchObject({
      estado: 'devengado',
      pendientes: [],
      resultadoAjustadoEstimadoCentimos: despues.acumulado.resultadoCentimos,
    });
    for (const t of [
      'amortizacion',
      'devengo_seguros',
      'devengo_pagas_extra',
      'impuesto_devengado',
    ])
      expect((await tarea(t)).automatico.estado).toBe('ok');
    const nada = await escribir('post', devengos, {}, { token: adm }).expect(
      201,
    );
    expect(nada.body.documento).toBeNull();

    // Abril parte de la reversión del día 1: la prima restante vuelve a diferirse.
    const abril = await leer('/cierre-mensual/2026/4/devengos').expect(200);
    expect(abril.body.pendiente.lineas[0]).toMatchObject({
      concepto: 'seguros',
      importeCentimos: '30400',
    });

    // Una anulación posterior no reescribe marzo: reaparece desde abril.
    const paga = aprobado.body.lineas.find(
      (l: { concepto: string }) => l.concepto === 'pagas_extra',
    );
    const [prima] = await getDb()
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.sourceId, f.body.id));
    for (const id of [paga.asientoId, prima.id])
      await authed(app, admin)
        .post(`/contabilidad/asientos/${id}/anular`)
        .set('If-Match', '"1"')
        .send({ motivo, fecha: '2026-04-10' })
        .expect((r) => expect([200, 201]).toContain(r.status));
    expect((await leer(devengos).expect(200)).body.pendiente.lineas).toEqual(
      [],
    );
    const abril2 = await leer('/cierre-mensual/2026/4/devengos').expect(200);
    expect(abril2.body.pendiente.lineas[0]).toMatchObject({
      concepto: 'pagas_extra',
      importeCentimos: '400000',
    });

    // Anular la póliza regulariza lo periodificado en el mes.
    await escribir(
      'patch',
      `/cierre-mensual/polizas-seguro/${p.body.id}`,
      { estado: 'anulada', motivo },
      { version: 1 },
    ).expect(200);
    const corr = await leer(devengos).expect(200);
    expect(corr.body.pendiente.lineas[0].importeCentimos).toBe('-33400');
  });

  it('dos preparaciones simultáneas dejan un solo borrador vivo', async () => {
    await parametros().expect(200);
    const rs = await Promise.all([
      escribir('post', devengos, {}),
      escribir('post', devengos, {}),
    ]);
    expect(rs.map((r) => r.status)).toEqual([201, 201]);
    const filas = await getDb().select().from(monthlyAccruals);
    expect(filas.filter((f) => f.status === 'borrador')).toHaveLength(1);
    expect(filas.filter((f) => f.status === 'anulada')).toHaveLength(1);
  });

  it('permisos por rol, usuario de obra y aislamiento entre empresas', async () => {
    const obra = await createProject(app, admin);
    const u = await createObraUser(app, admin, [obra.id]);
    const q = { ejercicio: 2026, mes: 3 };
    expect((await leer(`${raiz}/ebitda`, q, u.tokens.accessToken)).status).toBe(
      403,
    );
    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    await leer(`${raiz}/ebitda`, q, adm).expect(200);
    expect(
      (
        await escribir(
          'patch',
          `${ajustes}/${randomUUID()}`,
          { estado: 'aprobada' },
          { token: adm, version: 1 },
        )
      ).status,
    ).toBe(403);
    expect((await leer(`${raiz}/ebitda`, { ...q, obra: obra.id })).status).toBe(
      400,
    );

    // Datos de otra sociedad: ni se leen ni se modifican.
    const g = await asiento('2026-03-10', ['6250', 100, 0], ['5720', 0, 100]);
    const a = await escribir('post', ajustes, {
      apunteId: await apunte(g.id, '6250'),
      importeCentimos: '100',
      motivo,
      referencia: 'Expediente',
    }).expect(201);
    const db = getDb();
    const otra = randomUUID();
    const ajenoId = randomUUID();
    const email = `ajena-${ajenoId}@example.test`;
    await db
      .insert(companies)
      .values({ id: otra, name: 'Otra sociedad', taxId: otra });
    await db.insert(users).values({
      id: ajenoId,
      companyId: otra,
      email,
      fullName: 'Persona ajena',
      role: 'admin',
      passwordHash: 'fixture',
    });
    const iat = Math.trunc(Date.now() / 1000);
    const ajeno = signJwt(
      {
        sub: ajenoId,
        companyId: otra,
        email,
        role: 'admin',
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    expect(
      (await leer(ajustes, { ejercicio: 2026 }, ajeno).expect(200)).body
        .ajustes,
    ).toEqual([]);
    problema(
      await escribir(
        'patch',
        `${ajustes}/${a.body.id}`,
        { estado: 'rechazada', motivo },
        { token: ajeno, version: 1 },
      ),
      404,
      'EBITDA_ADJUSTMENT_NOT_FOUND',
    );
    const [fila] = await db
      .select()
      .from(ebitdaAdjustments)
      .where(eq(ebitdaAdjustments.id, a.body.id));
    expect(fila.status).toBe('propuesta');
    expect(await db.select().from(accrualParameters)).toEqual([]);
  });
});
