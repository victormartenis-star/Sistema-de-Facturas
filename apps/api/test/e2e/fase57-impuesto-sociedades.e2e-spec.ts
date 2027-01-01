import type { INestApplication } from '@nestjs/common';
import { addDays, hoyMadrid } from '@erp/shared';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  corporateTaxReturns,
  getDb,
  ledgerAccounts,
  users,
} from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
}
const motivo = 'Motivo sintético de prueba';
// Parámetros y cifras sintéticos.
const base = {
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
  norma: 'Norma sintética de prueba',
};
type Op = { token?: string; version?: number; clave?: string };

describe('Fase 57 · Impuesto sobre Sociedades', () => {
  let app: INestApplication;
  let admin: string, gerente: string, companyId: string;

  const escribir = (
    metodo: 'post' | 'put' | 'patch',
    url: string,
    d: object,
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](`/fiscal/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/fiscal/${url}`);
  const parametros = (d: object = {}, op: Op = {}, ejercicio = 2025) =>
    escribir('put', `parametros/${ejercicio}`, { ...base, ...d }, op);
  async function asiento(
    fecha: string,
    ...lineas: [cuenta: string, debe: number, haber: number][]
  ) {
    await authed(app, admin)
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
  }
  const marcar = (codigo: string, tratamientoFiscal: string) =>
    getDb()
      .update(ledgerAccounts)
      .set({ tratamientoFiscal })
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.code, codigo),
        ),
      );
  async function ajuste(d: object) {
    const a = await escribir('post', 'ajustes', {
      fecha: '2025-12-31',
      motivo,
      referencia: 'Documento sintético',
      ...d,
    }).expect(201);
    return a.body as { id: string; version: number };
  }
  const aprobar = (a: { id: string; version: number }, op: Op = {}) =>
    escribir(
      'patch',
      `ajustes/${a.id}`,
      { estado: 'aprobada' },
      { token: gerente, version: a.version, ...op },
    );
  const modelo200 = async (ejercicio = 2025, q = '') =>
    (await leer(`${ejercicio}/modelo-200${q}`).expect(200)).body;
  async function cerrar200(
    ejercicio = 2025,
    decisiones: Record<string, string> = {},
    op: Op = {},
  ) {
    const q = new URLSearchParams(decisiones).toString();
    const { huella } = await modelo200(ejercicio, q && `?${q}`);
    return escribir(
      'post',
      `${ejercicio}/modelo-200/cerrar`,
      { huella, ...decisiones },
      op,
    );
  }
  const periodo202 = async (p: number, ejercicio = 2025) =>
    (await leer(`${ejercicio}/pagos-fraccionados`).expect(200)).body.periodos[
      p - 1
    ];
  async function fraccionado(p: number, fecha: string) {
    const url = `2025/pagos-fraccionados/${p}P`;
    const { huella } = await periodo202(p);
    await escribir('post', `${url}/cerrar`, { huella }).expect(201);
    await escribir(
      'post',
      `${url}/presentado`,
      { justificante: 'JUST-SINTETICO', fecha },
      { token: gerente, version: 1 },
    ).expect(201);
    return escribir(
      'post',
      `${url}/pago`,
      { fecha, cuenta: '5720' },
      { version: 2 },
    );
  }
  async function lineasAsiento(id: string) {
    const r = await getDb()
      .execute(sql`select a.code, (l.debit-l.credit)::text as neto
      from journal_entry_lines l join ledger_accounts a on a.id=l.account_id
      where l.entry_id=${id} order by l.line_no`);
    return Object.fromEntries(
      (r.rows as { code: string; neto: string }[]).map((x) => [x.code, x.neto]),
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect((r) => expect([200, 201]).toContain(r.status));
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('parámetros: crea, exige versión, idempotencia, roles y ámbito de empresa', async () => {
    problema(await leer('parametros/2025'), 404, 'TAX_PARAMETERS_NOT_FOUND');
    problema(await leer('2025/modelo-200'), 422, 'TAX_PARAMETERS_REQUIRED');
    problema(
      await authed(app, admin).put('/fiscal/parametros/2025').send(base),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const clave = randomUUID();
    const p = await parametros({}, { clave });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ version: 1, tramos: base.tramos });
    expect((await parametros({}, { clave })).body).toEqual(p.body);
    problema(
      await parametros({ binLimiteBps: 1 }, { clave }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await parametros(), 428, 'PRECONDITION_REQUIRED');
    problema(await parametros({}, { version: 0 }), 400, 'IF_MATCH_INVALID');
    problema(await parametros({}, { version: 9 }), 409, 'VERSION_CONFLICT');
    problema(
      await parametros({ tramos: [] }, { version: 1 }),
      400,
      'VALIDATION_ERROR',
    );
    const b = await parametros({ tipoDiferidoBps: 2400 }, { version: 1 });
    expect(b.body).toMatchObject({ version: 2, tipoDiferidoBps: 2400 });

    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    await leer('parametros/2025', lector).expect(200);
    await leer('2025/conciliacion', lector).expect(200);
    expect((await parametros({}, { token: lector, version: 2 })).status).toBe(
      403,
    );
    const obra = await createProject(app, admin);
    const { tokens } = await createObraUser(app, admin, [obra.id]);
    expect((await leer('parametros/2025', tokens.accessToken)).status).toBe(
      403,
    );
    const eventos = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityType, 'tax_parameters'));
    expect(eventos.map((e) => e.action)).toEqual(['create', 'update']);
  });

  it('del resultado al pago: 202, 200, asiento, cierre del ejercicio', async () => {
    await parametros({
      cuotaReferencia1PCentimos: '1000000',
      cuotaReferenciaRestoCentimos: '2000000',
    }).expect(200);
    await marcar('6781', 'no_deducible');
    await asiento('2025-02-10', ['5720', 100_000, 0], ['7050', 0, 100_000]);
    await asiento('2025-02-11', ['6781', 2_000, 0], ['5720', 0, 2_000]);
    await asiento('2025-06-30', ['4730', 500, 0], ['5720', 0, 500]);

    // Provisión mensual: la sanción vuelve a la base.
    const marzo = (await leer('2025/conciliacion?mes=3').expect(200)).body;
    expect(marzo).toMatchObject({
      liquidacion: {
        resultadoAntesImpuestosCentimos: '9800000',
        permanentesCentimos: '200000',
        baseImponibleCentimos: '10000000',
        cuotaIntegraCentimos: '2150000',
      },
      devengo: { provisionCentimos: '2150000', contabilizadoCentimos: '0' },
    });
    // El cierre mensual de la Fase 56 usa el mismo cálculo.
    const devengos = await authed(app, admin)
      .get('/cierre-mensual/2025/3/devengos')
      .expect(200);
    expect(
      devengos.body.pendiente.lineas.find(
        (l: { concepto: string }) => l.concepto === 'impuesto',
      ),
    ).toMatchObject({ importeCentimos: '2150000' });
    await asiento('2025-03-31', ['6300', 1_000, 0], ['4752', 0, 1_000]);

    // Pagos fraccionados en orden, con segregación y dentro del ejercicio.
    const segundo = await periodo202(2);
    problema(
      await escribir('post', '2025/pagos-fraccionados/2P/cerrar', {
        huella: segundo.huella,
      }),
      409,
      'TAX_PERIOD_NOT_CLOSED',
    );
    expect((await fraccionado(1, '2025-04-20')).body).toMatchObject({
      estado: 'presentado',
      importeCentimos: '180000',
      version: 3,
    });
    await fraccionado(2, '2025-10-20').then((r) => expect(r.status).toBe(201));
    const url3 = '2025/pagos-fraccionados/3P';
    const { huella: h3 } = await periodo202(3);
    await escribir('post', `${url3}/cerrar`, { huella: h3 }).expect(201);
    problema(await cerrar200(), 422, 'TAX_DRAFT_INVALID');
    const presentacion = { justificante: 'JUST', fecha: '2025-12-20' };
    problema(
      await escribir('post', `${url3}/presentado`, presentacion, {
        version: 1,
      }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(
        'post',
        `${url3}/pago`,
        { fecha: '2025-12-20', cuenta: '5720' },
        { version: 1 },
      ),
      409,
      'TAX_RETURN_NOT_FILED',
    );
    await escribir('post', `${url3}/presentado`, presentacion, {
      token: gerente,
      version: 1,
    }).expect(201);
    problema(
      await escribir(
        'post',
        `${url3}/pago`,
        { fecha: '2026-01-10', cuenta: '5720' },
        { version: 2 },
      ),
      422,
      'TAX_ENTRY_DATE_INVALID',
    );
    const pago3 = await escribir(
      'post',
      `${url3}/pago`,
      { fecha: '2025-12-20', cuenta: '5720' },
      { version: 2 },
    ).expect(201);
    expect(await lineasAsiento(pago3.body.asientoPagoId)).toEqual({
      '4730': '3600.00',
      '5720': '-3600.00',
    });

    // Con parámetros, el ejercicio no se cierra sin liquidar el impuesto.
    const cerrarAnio = () =>
      authed(app, admin).post('/contabilidad/ejercicios/2025/cerrar');
    problema(await cerrarAnio(), 409, 'CORPORATE_TAX_NOT_SETTLED');

    const previo = await modelo200();
    expect(previo).toMatchObject({
      declaracion: null,
      borrador: {
        avisos: [],
        liquidacion: {
          cuotaLiquidaCentimos: '2150000',
          retencionesCentimos: '50000',
          fraccionadosCentimos: '900000',
          cuotaDiferencialCentimos: '1200000',
          tipoEfectivo: { contableBps: '2194', cajaBps: '2194' },
        },
      },
    });
    problema(
      await escribir('post', '2025/modelo-200/cerrar', {
        huella: 'a'.repeat(64),
      }),
      409,
      'TAX_DRAFT_STALE',
    );
    problema(
      await escribir('post', `${hoyMadrid().slice(0, 4)}/modelo-200/cerrar`, {
        huella: 'a'.repeat(64),
      }),
      422,
      'TAX_PERIOD_NOT_ENDED',
    );
    const clave = randomUUID();
    const cierre = { huella: previo.huella };
    const c = await escribir('post', '2025/modelo-200/cerrar', cierre, {
      clave,
    });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({
      estado: 'revisado',
      version: 1,
      importeCentimos: '1200000',
    });
    expect(
      (await escribir('post', '2025/modelo-200/cerrar', cierre, { clave }))
        .body,
    ).toEqual(c.body);
    expect(await lineasAsiento(c.body.asientoId)).toEqual({
      '6300': '20500.00',
      '4730': '-9500.00',
      '4752': '-11000.00',
    });
    problema(
      await escribir('post', '2025/modelo-200/cerrar', cierre),
      409,
      'TAX_RETURN_ALREADY_CLOSED',
    );
    problema(
      await parametros({}, { version: 1 }),
      409,
      'TAX_PARAMETERS_IN_USE',
    );
    problema(
      await escribir('post', 'ajustes', {
        fecha: '2025-05-01',
        clase: 'permanente',
        importeCentimos: '100',
        motivo,
        referencia: 'Documento',
      }),
      409,
      'TAX_PERIOD_CLOSED',
    );
    // El asiento propio no cambia el borrador: misma huella, contenido íntegro.
    const tras = await modelo200();
    expect(tras).toMatchObject({
      huella: previo.huella,
      declaracion: { desfasada: false },
    });
    const [fila] = await getDb()
      .select()
      .from(corporateTaxReturns)
      .where(eq(corporateTaxReturns.id, c.body.id));
    expect(
      createHash('sha256').update(fila.content, 'utf8').digest('hex'),
    ).toBe(c.body.huella);
    // Diciembre queda devengado: no se vuelve a estimar el impuesto.
    const diciembre = await authed(app, admin)
      .get('/cierre-mensual/2025/12/devengos')
      .expect(200);
    expect(
      diciembre.body.pendiente.lineas.filter(
        (l: { concepto: string }) => l.concepto === 'impuesto',
      ),
    ).toEqual([]);

    // Un apunte posterior lo deja desfasado: ni se presenta ni se cierra el año.
    await asiento('2025-12-31', ['6291', 100, 0], ['5720', 0, 100]);
    expect((await modelo200()).declaracion.desfasada).toBe(true);
    problema(await cerrarAnio(), 409, 'CORPORATE_TAX_STALE');
    const envio = { justificante: 'JUST-200', fecha: '2026-07-20' };
    const presentar = (version: number, token = gerente) =>
      escribir('post', '2025/modelo-200/presentado', envio, { token, version });
    problema(await presentar(1), 409, 'TAX_DRAFT_STALE');
    const reabrir = (version: number) =>
      escribir('post', '2025/modelo-200/reabrir', { motivo }, { version });
    problema(
      await escribir('post', '2025/modelo-200/reabrir', { motivo }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(await reabrir(7), 409, 'VERSION_CONFLICT');
    expect((await reabrir(1)).body).toMatchObject({
      estado: 'anulado',
      version: 2,
    });
    const otra = await cerrar200();
    expect(otra.body).toMatchObject({
      importeCentimos: '1197800',
      estado: 'revisado',
    });

    problema(await presentar(1, admin), 403, 'SOD_CONFLICT');
    await presentar(1).expect(201);
    problema(await presentar(2), 409, 'TAX_RETURN_ALREADY_FILED');
    problema(await reabrir(2), 409, 'TAX_RETURN_ALREADY_FILED');
    // La base tampoco deja tocar un modelo presentado.
    await expect(
      getDb()
        .update(corporateTaxReturns)
        .set({ dueCents: 1n })
        .where(eq(corporateTaxReturns.id, otra.body.id)),
    ).rejects.toThrow();

    const cerrado = await cerrarAnio();
    expect(cerrado.status).toBe(200);
    // 97.900,00 − 21.478,00 de impuesto.
    expect(cerrado.body.resultado).toBe(76_422);
    const pago = await escribir(
      'post',
      '2025/modelo-200/pago',
      { fecha: '2026-07-20', cuenta: '5720' },
      { version: 2 },
    ).expect(201);
    expect(await lineasAsiento(pago.body.asientoPagoId)).toEqual({
      '4752': '11978.00',
      '5720': '-11978.00',
    });
    problema(
      await escribir(
        'post',
        '2025/modelo-200/pago',
        { fecha: '2026-07-21', cuenta: '5720' },
        { version: 3 },
      ),
      409,
      'TAX_RETURN_ALREADY_PAID',
    );
    const integridad = await authed(app, admin)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('ajustes, reservas y saldos pasan de un ejercicio al siguiente y vuelven al reabrir', async () => {
    await parametros({}, {}, 2024).expect(200);
    await parametros().expect(200);
    await asiento('2024-05-10', ['5720', 100_000, 0], ['7050', 0, 100_000]);
    await asiento('2025-05-10', ['5720', 50_000, 0], ['7050', 0, 50_000]);
    const bin = await escribir('post', 'reservas', {
      clase: 'base_negativa',
      ejercicioOrigen: 2022,
      importeCentimos: '1000000',
      diferidoCentimos: '250000',
      descripcion: 'Base negativa inicial sintética',
    }).expect(201);

    const a = await ajuste({
      fecha: '2024-12-31',
      clase: 'temporaria',
      importeCentimos: '400000',
    });
    problema(await cerrar200(2024), 422, 'TAX_DRAFT_INVALID');
    problema(await aprobar(a, { token: admin }), 403, 'SOD_CONFLICT');
    problema(await aprobar(a, { version: 5 }), 409, 'VERSION_CONFLICT');
    expect((await aprobar(a)).body).toMatchObject({ estado: 'aprobada' });
    problema(await aprobar({ ...a, version: 2 }), 409, 'INVALID_TRANSITION');

    // Base previa 10.400.000; BIN 1.000.000; nivelación 900.000 ≤ 940.000.
    const decisiones = { nivelacionCentimos: '900000' };
    problema(
      await cerrar200(2024, { nivelacionCentimos: '940001' }),
      422,
      'TAX_DRAFT_INVALID',
    );
    problema(await cerrar200(2025), 409, 'TAX_PERIOD_NOT_CLOSED');
    const c = await cerrar200(2024, decisiones);
    expect(c.status).toBe(201);
    // 8.500.000: 1.050.000 + 22 % de 3.500.000.
    expect(await lineasAsiento(c.body.asientoId)).toEqual({
      '6300': '18200.00',
      '6301': '3750.00',
      '4740': '1000.00',
      '4790': '-2250.00',
      '4745': '-2500.00',
      '4752': '-18200.00',
    });
    const reservas = async () => (await leer('reservas').expect(200)).body;
    const r = await reservas();
    expect(r.reversionNivelacion).toEqual([
      { ejercicio: 2029, importeCentimos: '900000' },
    ]);
    const de = (clase: string) =>
      r.saldos.find((s: { clase: string }) => s.clase === clase);
    expect(de('base_negativa')).toMatchObject({
      pendienteCentimos: '0',
      diferidoPendienteCentimos: '0',
    });
    problema(
      await escribir(
        'patch',
        `reservas/${bin.body.id}`,
        { motivo },
        { version: 1 },
      ),
      409,
      'TAX_PERIOD_CLOSED',
    );
    const temporaria = de('temporaria_deducible');
    problema(
      await escribir(
        'patch',
        `reservas/${temporaria.id}`,
        { motivo },
        { version: 1 },
      ),
      409,
      'TAX_RESERVE_FROM_RETURN',
    );

    // Reversión en 2025: con signo contrario y sin pasar de lo pendiente.
    const reversion = { clase: 'temporaria', saldoId: temporaria.id };
    for (const importeCentimos of ['400000', '-400001'])
      problema(
        await escribir('post', 'ajustes', {
          ...reversion,
          fecha: '2025-12-31',
          importeCentimos,
          motivo,
          referencia: 'Documento',
        }),
        422,
        'TAX_REVERSAL_INVALID',
      );
    const v = await ajuste({ ...reversion, importeCentimos: '-400000' });
    await aprobar(v).expect(200);
    const segunda = await ajuste({ ...reversion, importeCentimos: '-400000' })
      .then(() => 'creada')
      .catch(() => 'rechazada');
    expect(segunda).toBe('rechazada');

    const c25 = await cerrar200(2025);
    expect(c25.status).toBe(201);
    expect(await lineasAsiento(c25.body.asientoId)).toEqual({
      '6300': '9660.00',
      '6301': '1000.00',
      '4740': '-1000.00',
      '4752': '-9660.00',
    });
    const reabrir = (ejercicio: number) =>
      escribir(
        'post',
        `${ejercicio}/modelo-200/reabrir`,
        { motivo },
        { version: 1 },
      );
    problema(await reabrir(2024), 409, 'TAX_LATER_PERIOD_CLOSED');
    await reabrir(2025).expect(201);
    problema(await reabrir(2024), 409, 'TAX_RESERVE_IN_USE');
    await escribir(
      'patch',
      `ajustes/${v.id}`,
      { estado: 'anulada', motivo },
      { version: 2 },
    ).expect(200);
    await reabrir(2024).expect(201);
    const fin = await reservas();
    expect(fin.saldos).toHaveLength(1);
    expect(fin.saldos[0]).toMatchObject({
      clase: 'base_negativa',
      pendienteCentimos: '1000000',
      diferidoPendienteCentimos: '250000',
    });
    expect(
      (
        await escribir(
          'patch',
          `reservas/${bin.body.id}`,
          { motivo },
          { version: 1 },
        )
      ).body,
    ).toMatchObject({ estado: 'anulada', version: 2 });
  });

  it('202 por la base del ejercicio, insuficiencia y simulador', async () => {
    await parametros({
      cifraNegociosAnteriorCentimos: '1000000000',
    }).expect(200);
    await asiento('2025-02-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    const uno = await periodo202(1);
    // 17 % de 1.000.000 frente al mínimo del 23 %.
    expect(uno.borrador).toMatchObject({
      modalidad: 'base',
      baseCentimos: '1000000',
      minimoCentimos: '230000',
      importeCentimos: '230000',
    });
    expect((await fraccionado(1, '2025-04-20')).status).toBe(201);
    await asiento('2025-03-31', ['5720', 1_000, 0], ['7050', 0, 1_000]);
    expect((await periodo202(1)).insuficienteCentimos).toBe('23000');
    expect((await periodo202(2)).borrador).toMatchObject({
      retencionesCentimos: '0',
      anteriores: [{ periodo: '1P', importeCentimos: '230000' }],
      importeCentimos: '23000',
    });

    const simular = (d: object, token = admin) =>
      authed(app, token)
        .post('/fiscal/simulador')
        .send({ ejercicio: 2025, ...d });
    const s = await simular({
      resultadoAntesImpuestosCentimos: '10000000',
      incrementoFondosPropiosCentimos: '4000000',
    }).expect(200);
    // 800.000 de reducción al 22 %.
    expect(s.body).toMatchObject({
      ahorroCuotaCentimos: '176000',
      simulacion: { baseImponibleCentimos: '9200000' },
    });
    expect((await simular({ otro: 1 })).status).toBe(400);
    expect(await getDb().select().from(corporateTaxReturns)).toHaveLength(1);
  });

  it('un devengo posterior al cierre deja desfasado el 200', async () => {
    await parametros().expect(200);
    await asiento('2025-02-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    expect((await cerrar200()).status).toBe(201);
    // No cambia la cuota, pero sí lo que debía llevar el asiento anual.
    await asiento('2025-12-31', ['6300', 100, 0], ['4752', 0, 100]);
    const b = await modelo200();
    expect(b.declaracion.desfasada).toBe(true);
    expect(b.huella).toBe(b.declaracion.huella);
    expect(b.borrador.contabilidad.devengadoCentimos).toBe('0');
    expect(b.asiento).toContainEqual({
      cuenta: '6300',
      importeCentimos: '200000',
    });
    problema(
      await escribir(
        'post',
        '2025/modelo-200/presentado',
        { justificante: 'JUST', fecha: '2026-07-20' },
        { token: gerente, version: 1 },
      ),
      409,
      'TAX_DRAFT_STALE',
    );
  });

  it('un 202 solo se apoya en modelos presentados', async () => {
    await parametros({}, {}, 2024).expect(200);
    await parametros({ cuotaReferencia1PCentimos: '1000000' }).expect(200);
    await asiento('2024-05-10', ['5720', 100_000, 0], ['7050', 0, 100_000]);
    expect((await cerrar200(2024)).status).toBe(201);
    expect((await periodo202(2)).borrador.avisos).toEqual([
      'FALTA_CUOTA_REFERENCIA',
    ]);
    const presentar = (url: string, fecha: string) =>
      escribir(
        'post',
        `${url}/presentado`,
        { justificante: 'JUST', fecha },
        { token: gerente, version: 1 },
      );
    await presentar('2024/modelo-200', '2025-07-20').expect(201);
    // 18 % de 2.150.000.
    expect((await periodo202(2)).borrador).toMatchObject({
      avisos: [],
      importeCentimos: '387000',
    });
    for (const p of [1, 2]) {
      const { huella } = await periodo202(p);
      await escribir('post', `2025/pagos-fraccionados/${p}P/cerrar`, {
        huella,
      }).expect(201);
    }
    const url = '2025/pagos-fraccionados';
    problema(
      await presentar(`${url}/2P`, '2025-10-20'),
      409,
      'TAX_PERIOD_NOT_FILED',
    );
    await presentar(`${url}/1P`, '2025-04-20').expect(201);
    await presentar(`${url}/2P`, '2025-10-20').expect(201);
  });

  it('estado y alertas; un modelo cerrado enseña lo que se congeló', async () => {
    const estado = async (q = '') =>
      (await leer(`2025/sociedades${q}`).expect(200)).body as {
        modelos: Record<string, unknown>[];
        alertas: { codigo: string; referencias: string[] }[];
      };
    const codigos = async (q = '') =>
      (await estado(q)).alertas.map((a) => a.codigo);
    expect(await estado()).toMatchObject({
      modelos: [],
      alertas: [{ codigo: 'sin_parametros' }],
    });
    for (const q of ['?diasAviso=61', '?otra=1'])
      expect((await leer(`2025/sociedades${q}`)).status).toBe(400);

    const enDias = (n: number) => addDays(hoyMadrid(), n);
    await parametros({
      fraccionadoOpcionBase: true,
      calendario: [
        { modelo: '202', periodo: '1P', limite: '2025-04-20' },
        { modelo: '200', periodo: '2025', limite: enDias(30) },
      ],
    }).expect(200);
    await asiento('2025-02-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    await ajuste({ clase: 'permanente', importeCentimos: '100' });
    expect(await codigos()).toEqual([
      'plazo_vencido',
      'ajustes_sin_decidir',
      'sin_fecha_limite',
    ]);
    expect(await codigos('?diasAviso=40')).toContain('vencimiento_proximo');

    const antes = await periodo202(1);
    await escribir('post', '2025/pagos-fraccionados/1P/cerrar', {
      huella: antes.huella,
    }).expect(201);
    await asiento('2025-03-01', ['5720', 1_000, 0], ['7050', 0, 1_000]);
    const despues = await periodo202(1);
    expect(despues).toMatchObject({
      huella: antes.huella,
      borrador: antes.borrador,
      insuficienteCentimos: '17000',
      declaracion: { desfasada: true },
    });
    const e = await estado();
    expect(e.modelos[0]).toMatchObject({
      modelo: '202',
      periodo: '1P',
      estado: 'revisado',
      importeCentimos: '170000',
      desfasado: true,
      insuficienteCentimos: '17000',
    });
    expect(e.alertas.map((a) => a.codigo)).toEqual(
      expect.arrayContaining([
        'desfasado',
        'fraccionado_insuficiente',
        'pendiente_presentar',
      ]),
    );
  });

  it('dos cierres simultáneos dejan un solo 200', async () => {
    await parametros().expect(200);
    await asiento('2025-02-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    const { huella } = await modelo200();
    const r = await Promise.all(
      [1, 2].map(() => escribir('post', '2025/modelo-200/cerrar', { huella })),
    );
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await getDb().select().from(corporateTaxReturns)).toHaveLength(1);
  });

  it('otra empresa no ve ni toca nada', async () => {
    await parametros().expect(200);
    await asiento('2025-02-10', ['5720', 10_000, 0], ['7050', 0, 10_000]);
    const a = await ajuste({ clase: 'permanente', importeCentimos: '100' });
    const otra = await crearEmpresa('Empresa ajena sintética');
    const id = randomUUID();
    const email = `ajeno-${id}@example.test`;
    await getDb().insert(users).values({
      id,
      companyId: otra,
      email,
      fullName: 'Usuario ajeno',
      role: 'admin',
      passwordHash: 'fixture',
    });
    const iat = Math.trunc(Date.now() / 1000);
    const token = signJwt(
      { sub: id, companyId: otra, email, role: 'admin', iat, exp: iat + 3600 },
      TEST_JWT_SECRET,
    );
    problema(
      await leer('parametros/2025', token),
      404,
      'TAX_PARAMETERS_NOT_FOUND',
    );
    problema(await aprobar(a, { token }), 404, 'TAX_ADJUSTMENT_NOT_FOUND');
    await parametros({}, { token }).expect(200);
    const ajeno = (await leer('2025/modelo-200', token).expect(200)).body;
    expect(ajeno.borrador.liquidacion).toMatchObject({
      resultadoAntesImpuestosCentimos: '0',
      ajustes: [],
    });
    expect((await leer('ajustes?ejercicio=2025', token)).body.ajustes).toEqual(
      [],
    );
  });
});
