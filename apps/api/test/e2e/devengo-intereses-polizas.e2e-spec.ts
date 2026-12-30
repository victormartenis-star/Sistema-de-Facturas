import type { INestApplication } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  fiscalPeriods,
  getDb,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  users,
} from '@erp/db';
import {
  daysBetween,
  devengoInteresesDtoSchema,
  previsionInteresesDtoSchema,
  propuestaDevengoInteresesDtoSchema,
  hoyMadrid,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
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

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

function mesMas(hoy: string, n: number) {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return { ejercicio: Math.floor(total / 12), mes: (total % 12) + 1 };
}
const dia1 = (p: { ejercicio: number; mes: number }) =>
  `${p.ejercicio}-${String(p.mes).padStart(2, '0')}-01`;
const sumarDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Cuota half-up: números (céntimos·día) × tipo (milésimas) / (base × 100.000). */
const cuota = (numeros: bigint, milesimas: bigint, base: bigint) => {
  const den = base * 100_000n;
  return (numeros * milesimas * 2n + den) / (2n * den);
};

describe('Opción 3 · Fase 38.1 · Devengo de intereses de pólizas al cierre', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let otro: string;
  let empresaId: string;
  let polA: { id: string; version: number };
  let devId: string;
  const hoy = hoyMadrid();
  const pm = mesMas(hoy, -1);
  const m0 = mesMas(hoy, 0);
  const m1 = mesMas(hoy, 1);
  const m2 = mesMas(hoy, 2);
  /** Días del mes anterior (el que se cierra en las pruebas). */
  const D = daysBetween(dia1(pm), dia1(m0));
  const api = (token = admin) => authed(app, token);
  const periodo = (p: { ejercicio: number; mes: number }) =>
    `/devengo-intereses-polizas/periodos/${p.ejercicio}/${p.mes}`;
  const crear = (
    token: string,
    p: { ejercicio: number; mes: number },
    body: object = {},
    clave?: string,
  ) => {
    const r = api(token).post(`${periodo(p)}/devengos`);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const accion = (
    token: string,
    id: string,
    nombre: 'aprobar' | 'anular' | 'recalcular',
    ifMatch?: string,
    body: object = {},
    clave?: string,
  ) => {
    const r = api(token).post(
      `/devengo-intereses-polizas/devengos/${id}/${nombre}`,
    );
    if (ifMatch !== undefined) r.set('If-Match', ifMatch);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const poliza = async (body: Record<string, unknown>) =>
    (
      await api()
        .post('/tesoreria/polizas')
        .set('Idempotency-Key', randomUUID())
        .send({
          entidad: 'Banco Uno',
          limite: 100000,
          vencimiento: sumarDias(dia1(pm), 800),
          inicio: dia1(pm),
          ...body,
        })
        .expect(201)
    ).body as { id: string; version: number };

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Fase 38.1 · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otra,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Fase 38.1',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: ajeno,
        companyId: otra,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const obra = (await createProject(app, admin)).id;
    obraUser = (await createObraUser(app, admin, [obra])).tokens.accessToken;
    otro = await intruso();
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    empresaId = me.c;
    // A: 36.000,00 € dispuestos al 3,6 % → 3,60 € al día (base 360).
    polA = await poliza({
      referencia: 'POL-A',
      dispuesto: 36000,
      tipoInteresPct: 3.6,
    });
    // B: sin tipo pactado. C: sin dispuesto. D: empieza después del corte.
    await poliza({ referencia: 'POL-B', dispuesto: 1000 });
    await poliza({ referencia: 'POL-C', tipoInteresPct: 5 });
    await poliza({
      referencia: 'POL-D',
      dispuesto: 5000,
      tipoInteresPct: 4,
      inicio: dia1(m0),
      vencimiento: sumarDias(dia1(m0), 60),
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) propuesta y previsión en BigInt, base 360/365, roles y validación', async () => {
    const p = propuestaDevengoInteresesDtoSchema.parse(
      (
        await api(lector)
          .get(`${periodo(pm)}/propuesta`)
          .expect(200)
      ).body,
    );
    expect(p).toMatchObject({
      fechaCorte: sumarDias(dia1(m0), -1),
      fechaReversion: dia1(m0),
      base: 360,
      totalCentimos: String(360 * D),
      polizasSinTipo: ['POL-B'],
      polizasSinIntereses: 1,
      avisos: [],
    });
    expect(p.lineas).toEqual([
      {
        posicion: 1,
        creditLineId: polA.id,
        referencia: 'POL-A',
        entidad: 'Banco Uno',
        desde: dia1(pm),
        hasta: dia1(m0),
        dias: D,
        numeros: String(3_600_000 * D),
        tipo: '3.600',
        importeCentimos: String(360 * D),
        cuenta: '6623',
        contrapartida: '5270',
        // Fase 39: póliza mensual (por defecto) → liquida a fin de mes.
        liquidacionPrevista: sumarDias(dia1(m0), -1),
      },
    ]);
    const p365 = propuestaDevengoInteresesDtoSchema.parse(
      (
        await api()
          .get(`${periodo(pm)}/propuesta?base=365`)
          .expect(200)
      ).body,
    );
    expect(p365.totalCentimos).toBe(
      cuota(3_600_000n * BigInt(D), 3600n, 365n).toString(),
    );
    expect((await api().get(`${periodo(pm)}/propuesta?base=300`)).status).toBe(
      400,
    );
    expect((await api().get(`${periodo(pm)}/propuesta?x=1`)).status).toBe(400);
    expect(
      (
        await api().get(
          `/devengo-intereses-polizas/periodos/${pm.ejercicio}/13/propuesta`,
        )
      ).status,
    ).toBe(422);
    problema(
      await api(obraUser).get(`${periodo(pm)}/propuesta`),
      'PERMISSION_DENIED',
      403,
    );

    // Previsión de dos meses: solo A (B sin tipo, C sin dispuesto) y D hasta su vencimiento.
    const hasta = dia1(m2);
    const pv = previsionInteresesDtoSchema.parse(
      (
        await api(lector)
          .get(
            `/devengo-intereses-polizas/prevision?desde=${dia1(m0)}&hasta=${hasta}`,
          )
          .expect(200)
      ).body,
    );
    const d0 = daysBetween(dia1(m0), dia1(m1));
    const d1 = daysBetween(dia1(m1), dia1(m2));
    const finD = sumarDias(dia1(m0), 61);
    const tramosD = [
      [dia1(m0), finD < dia1(m1) ? finD : dia1(m1)],
      ...(finD > dia1(m1) ? [[dia1(m1), finD < hasta ? finD : hasta]] : []),
    ];
    const esperadosD = tramosD.map(([a, b]) =>
      cuota(500_000n * BigInt(daysBetween(a, b)), 4000n, 360n),
    );
    expect(
      pv.tramos.map((t) => [t.referencia, t.desde, t.hasta, t.importeCentimos]),
    ).toEqual([
      ['POL-A', dia1(m0), dia1(m1), String(360 * d0)],
      ['POL-A', dia1(m1), dia1(m2), String(360 * d1)],
      ...tramosD.map(([a, b], i) => ['POL-D', a, b, esperadosD[i].toString()]),
    ]);
    expect(pv.totalCentimos).toBe(
      (
        BigInt(360 * (d0 + d1)) + esperadosD.reduce((s, x) => s + x, 0n)
      ).toString(),
    );
    expect(
      (await api().get('/devengo-intereses-polizas/prevision')).status,
    ).toBe(400);
    expect(
      (
        await api().get(
          `/devengo-intereses-polizas/prevision?desde=${hasta}&hasta=${dia1(m0)}`,
        )
      ).status,
    ).toBe(422);
  });

  it('(b) preparar: roles, contrato estricto, idempotencia y uno vivo por mes', async () => {
    problema(await crear(obraUser, pm), 'PERMISSION_DENIED', 403);
    problema(await crear(lector, pm), 'READ_ONLY_PROFILE', 403);
    expect((await crear(gerente, pm, { extra: 1 })).status).toBe(400);
    expect((await crear(gerente, pm, { base: 300 })).status).toBe(400);
    const k = randomUUID();
    const r = await crear(gerente, pm, {}, k).expect(201);
    const c = devengoInteresesDtoSchema.parse(r.body);
    devId = c.id;
    expect(c).toMatchObject({
      estado: 'borrador',
      base: 360,
      totalCentimos: String(360 * D),
      version: 1,
      asientoId: null,
    });
    expect((await crear(gerente, pm, {}, k).expect(201)).body).toEqual(r.body);
    problema(
      await crear(gerente, pm, { base: 365 }, k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(await crear(admin, pm), 'CREDIT_ACCRUAL_EXISTS', 409);
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'credit_interest_accrual'),
          eq(auditLog.entityId, c.id),
        ),
      );
    expect(aud).toMatchObject({
      action: 'create',
      oldData: null,
      newData: { estado: 'borrador', totalCentimos: String(360 * D) },
    });
  });

  it('(c) If-Match, SoD, obsolescencia por liquidación y aprobación con asiento y reversión el día 1', async () => {
    problema(
      await accion(admin, devId, 'aprobar'),
      'PRECONDITION_REQUIRED',
      428,
    );
    expect((await accion(admin, devId, 'aprobar', '"abc"')).status).toBe(400);
    const r412 = await accion(admin, devId, 'aprobar', '"9"');
    problema(r412, 'VERSION_CONFLICT', 412);
    expect(r412.body.versionActual).toBe(1);
    problema(
      await accion(gerente, devId, 'aprobar', '"1"'),
      'SOD_CONFLICT',
      403,
    );
    problema(
      await accion(administracion, devId, 'aprobar', '"1"'),
      'PERMISSION_DENIED',
      403,
    );

    // El banco liquida los 10 primeros días: el borrador queda obsoleto.
    await api()
      .post(`/tesoreria/polizas/${polA.id}/movimientos`)
      .set('If-Match', `"${polA.version}"`)
      .set('Idempotency-Key', randomUUID())
      .send({
        tipo: 'intereses',
        fecha: sumarDias(dia1(pm), 9),
        periodoDesde: dia1(pm),
        periodoHasta: sumarDias(dia1(pm), 10),
      })
      .expect(201);
    problema(
      await accion(admin, devId, 'aprobar', '"1"'),
      'CREDIT_ACCRUAL_STALE',
      409,
    );
    const rec = devengoInteresesDtoSchema.parse(
      (await accion(administracion, devId, 'recalcular', '"1"').expect(200))
        .body,
    );
    const importe = String(360 * (D - 10));
    expect(rec).toMatchObject({ version: 2, totalCentimos: importe });
    expect(rec.lineas[0]).toMatchObject({
      desde: sumarDias(dia1(pm), 10),
      hasta: dia1(m0),
      dias: D - 10,
    });
    problema(
      await accion(administracion, devId, 'aprobar', '"2"'),
      'PERMISSION_DENIED',
      403,
    );

    const ka = randomUUID();
    const ap = await accion(gerente, devId, 'aprobar', '"2"', {}, ka).expect(
      200,
    );
    const a = devengoInteresesDtoSchema.parse(ap.body);
    expect(a).toMatchObject({ estado: 'aprobado', version: 3 });
    expect(
      (await accion(gerente, devId, 'aprobar', '"2"', {}, ka).expect(200)).body,
    ).toEqual(ap.body);

    const [original] = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, a.asientoId!));
    const [reversion] = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, a.asientoReversionId!));
    expect(original).toMatchObject({
      entryDate: a.fechaCorte,
      source: 'devengo_intereses_poliza',
      sourceId: devId,
      companyId: empresaId,
    });
    expect(reversion).toMatchObject({
      entryDate: dia1(m0),
      reversesId: original.id,
    });
    const lineasDe = (entryId: string) =>
      getDb()
        .select({
          cuenta: ledgerAccounts.code,
          debe: journalEntryLines.debit,
          haber: journalEntryLines.credit,
        })
        .from(journalEntryLines)
        .innerJoin(
          ledgerAccounts,
          eq(ledgerAccounts.id, journalEntryLines.accountId),
        )
        .where(eq(journalEntryLines.entryId, entryId))
        .orderBy(asc(journalEntryLines.lineNo));
    const euros = `${Math.floor((360 * (D - 10)) / 100)}.${String((360 * (D - 10)) % 100).padStart(2, '0')}`;
    const lineas = await lineasDe(original.id);
    expect(lineas).toEqual([
      { cuenta: '6623', debe: euros, haber: '0.00' },
      { cuenta: '5270', debe: '0.00', haber: euros },
    ]);
    expect(await lineasDe(reversion.id)).toEqual(
      lineas.map((l) => ({ cuenta: l.cuenta, debe: l.haber, haber: l.debe })),
    );
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'credit_interest_accrual'),
          eq(auditLog.entityId, devId),
          eq(auditLog.action, 'update'),
        ),
      )
      .orderBy(asc(auditLog.sequenceNumber))
      .offset(1);
    expect(aud).toMatchObject({
      oldData: { estado: 'borrador', version: 2 },
      newData: { estado: 'aprobado', version: 3, asientoId: original.id },
    });
    problema(
      await accion(admin, devId, 'anular', '"3"', { motivo: 'No procede' }),
      'CREDIT_ACCRUAL_NOT_DRAFT',
      409,
    );
    problema(await crear(admin, pm), 'CREDIT_ACCRUAL_EXISTS', 409);
  });

  it('(d) anulación con motivo, periodo cerrado y aislamiento multiempresa', async () => {
    const c = devengoInteresesDtoSchema.parse(
      (await crear(administracion, m0).expect(201)).body,
    );
    expect((await accion(admin, c.id, 'anular', '"1"', {})).status).toBe(400);
    problema(
      await accion(lector, c.id, 'anular', '"1"', { motivo: 'Tipo erróneo' }),
      'READ_ONLY_PROFILE',
      403,
    );
    const an = devengoInteresesDtoSchema.parse(
      (
        await accion(admin, c.id, 'anular', '"1"', {
          motivo: 'Tipo erróneo',
        }).expect(200)
      ).body,
    );
    expect(an).toMatchObject({
      estado: 'anulado',
      motivoAnulacion: 'Tipo erróneo',
      version: 2,
    });
    problema(
      await accion(admin, c.id, 'recalcular', '"2"'),
      'CREDIT_ACCRUAL_NOT_DRAFT',
      409,
    );
    await crear(administracion, m0).expect(201);
    const lista = (
      await api(lector)
        .get(`${periodo(m0)}/devengos`)
        .expect(200)
    ).body as { estado: string }[];
    expect(lista.map((x) => x.estado).sort()).toEqual(['anulado', 'borrador']);

    await getDb().insert(fiscalPeriods).values({
      companyId: empresaId,
      year: m2.ejercicio,
      month: m2.mes,
      status: 'cerrado',
    });
    problema(await crear(admin, m2), 'CLOSE_PERIOD_CLOSED', 409);

    problema(
      await api(otro).get(`/devengo-intereses-polizas/devengos/${devId}`),
      'CREDIT_ACCRUAL_NOT_FOUND',
      404,
    );
    problema(
      await accion(otro, devId, 'anular', '"3"', { motivo: 'Intrusión' }),
      'CREDIT_ACCRUAL_NOT_FOUND',
      404,
    );
    expect(
      (
        await api(otro)
          .get(`${periodo(pm)}/devengos`)
          .expect(200)
      ).body,
    ).toEqual([]);
    expect(
      (
        await api(otro)
          .get(`${periodo(pm)}/propuesta`)
          .expect(200)
      ).body,
    ).toMatchObject({ lineas: [], totalCentimos: '0', polizasSinTipo: [] });
    problema(await crear(otro, pm), 'CREDIT_ACCRUAL_EMPTY', 422);
    const [mio] = await getDb()
      .select({ status: journalEntries.status })
      .from(journalEntries)
      .where(eq(journalEntries.sourceId, devId));
    expect(mio).toBeDefined();

    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
