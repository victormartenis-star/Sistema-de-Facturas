import type { INestApplication } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  bankTransactions,
  companies,
  fiscalPeriods,
  getDb,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  users,
} from '@erp/db';
import {
  propuestaRevaloracionDtoSchema,
  revaloracionDtoSchema,
  tipoCierreDtoSchema,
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

describe('Opción 3 · Tramo 1 · Revaloración de saldos en divisa al cierre', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let otro: string;
  let empresaId: string;
  let usd: string;
  let gbp: string;
  let revId: string;
  const hoy = hoyMadrid();
  const m0 = mesMas(hoy, 0);
  const m1 = mesMas(hoy, 1);
  const m2 = mesMas(hoy, 2);
  const api = (token = admin) => authed(app, token);
  const periodo = (p: { ejercicio: number; mes: number }) =>
    `/revaloracion-divisas/periodos/${p.ejercicio}/${p.mes}`;
  const fijarTipo = (
    token: string,
    p: { ejercicio: number; mes: number },
    moneda: string,
    body: object,
    ifMatch?: string,
    clave?: string,
  ) => {
    const r = api(token).put(`${periodo(p)}/tipos/${moneda}`);
    if (ifMatch !== undefined) r.set('If-Match', ifMatch);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const crear = (
    token: string,
    p: { ejercicio: number; mes: number },
    clave?: string,
  ) => {
    const r = api(token).post(`${periodo(p)}/revaloraciones`);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send({});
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
      `/revaloracion-divisas/revaloraciones/${id}/${nombre}`,
    );
    if (ifMatch !== undefined) r.set('If-Match', ifMatch);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const movimiento = (
    cuenta: string,
    fecha: string,
    moneda: string,
    original: string,
    tipo: string,
    eur: string,
  ) =>
    getDb()
      .insert(bankTransactions)
      .values({
        companyId: empresaId,
        bankAccountId: cuenta,
        transactionDate: fecha,
        amount: eur,
        currency: moneda,
        originalAmount: original,
        exchangeRate: tipo,
        concept: `Movimiento ${moneda} ${randomUUID().slice(0, 6)}`,
      });

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Fase 38 · Otra',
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
        fullName: 'Fase 38',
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
    const cuenta = async (name: string, currency?: string) =>
      (
        await api()
          .post('/treasury/cuentas')
          .send(currency ? { name, currency } : { name })
          .expect(201)
      ).body.id as string;
    usd = await cuenta('Cuenta USD', 'USD');
    gbp = await cuenta('Cuenta GBP', 'GBP');
    const eur = await cuenta('Cuenta EUR');
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    empresaId = me.c;
    // USD: +1.100,00 (1.000,00 €) y −110,01 (−100,01 €) → 989,99 USD / 899,99 €.
    await movimiento(usd, hoy, 'USD', '1100.00', '1.100000', '1000.00');
    await movimiento(usd, hoy, 'USD', '-110.01', '1.100000', '-100.01');
    // GBP: +850,00 (1.000,00 €). Euros: no se revaloran.
    await movimiento(gbp, hoy, 'GBP', '850.00', '0.850000', '1000.00');
    await getDb().insert(bankTransactions).values({
      companyId: empresaId,
      bankAccountId: eur,
      transactionDate: hoy,
      amount: '700.00',
      concept: 'Euros',
    });
    // Posterior al corte de m0: +500,00 USD (450,00 €), solo cuenta en m1.
    await movimiento(usd, dia1(m1), 'USD', '500.00', '1.111111', '450.00');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) tipos de cierre: roles, validación, If-Match condicional e idempotencia', async () => {
    problema(
      await fijarTipo(lector, m0, 'USD', { tipo: '1.05' }),
      'READ_ONLY_PROFILE',
      403,
    );
    problema(
      await fijarTipo(obraUser, m0, 'USD', { tipo: '1.05' }),
      'PERMISSION_DENIED',
      403,
    );
    expect((await fijarTipo(admin, m0, 'EUR', { tipo: '1' })).status).toBe(400);
    expect((await fijarTipo(admin, m0, 'usd', { tipo: '1' })).status).toBe(400);
    expect((await fijarTipo(admin, m0, 'USD', { tipo: '0.000' })).status).toBe(
      400,
    );
    expect(
      (await fijarTipo(admin, m0, 'USD', { tipo: '1.1234567' })).status,
    ).toBe(400);
    // Alta con If-Match de algo que no existe: 412 con versión actual 0.
    const r412 = await fijarTipo(admin, m0, 'USD', { tipo: '1.05' }, '"1"');
    problema(r412, 'VERSION_CONFLICT', 412);
    expect(r412.body.versionActual).toBe(0);

    const k = randomUUID();
    const alta = await fijarTipo(
      administracion,
      m0,
      'USD',
      { tipo: '1.05', fuente: 'BCE' },
      undefined,
      k,
    ).expect(200);
    const t1 = tipoCierreDtoSchema.parse(alta.body);
    expect(t1).toMatchObject({ moneda: 'USD', tipo: '1.050000', version: 1 });
    expect(
      (
        await fijarTipo(
          administracion,
          m0,
          'USD',
          { tipo: '1.05', fuente: 'BCE' },
          undefined,
          k,
        ).expect(200)
      ).body,
    ).toEqual(alta.body);
    problema(
      await fijarTipo(
        administracion,
        m0,
        'USD',
        { tipo: '1.06' },
        undefined,
        k,
      ),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    // Corrección: exige If-Match entero positivo y vigente.
    problema(
      await fijarTipo(admin, m0, 'USD', { tipo: '1.07' }),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await fijarTipo(admin, m0, 'USD', { tipo: '1.07' }, '"abc"'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await fijarTipo(admin, m0, 'USD', { tipo: '1.07' }, '"0"'),
      'IF_MATCH_INVALID',
      400,
    );
    const r9 = await fijarTipo(admin, m0, 'USD', { tipo: '1.07' }, '"9"');
    problema(r9, 'VERSION_CONFLICT', 412);
    expect(r9.body.versionActual).toBe(1);
    const t2 = tipoCierreDtoSchema.parse(
      (await fijarTipo(admin, m0, 'USD', { tipo: '1.05' }, '"1"').expect(200))
        .body,
    );
    expect(t2).toMatchObject({ tipo: '1.050000', fuente: null, version: 2 });

    const leidos = (
      await api(lector)
        .get(`${periodo(m0)}/tipos`)
        .expect(200)
    ).body;
    expect(leidos).toEqual([t2]);
    const trazas = await getDb()
      .select({ accion: auditLog.action, antes: auditLog.oldData })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'fx_closing_rate'),
          eq(auditLog.entityId, t1.id),
        ),
      )
      .orderBy(asc(auditLog.sequenceNumber));
    expect(trazas.map((t) => t.accion)).toEqual(['create', 'update']);
    expect(trazas[1].antes).toMatchObject({ tipo: '1.050000', version: 1 });
  });

  it('(b) propuesta BigInt: saldo y contravalor al corte, moneda sin tipo y alta bloqueada', async () => {
    problema(
      await api(obraUser).get(`${periodo(m0)}/propuesta`),
      'PERMISSION_DENIED',
      403,
    );
    const sin = propuestaRevaloracionDtoSchema.parse(
      (
        await api(lector)
          .get(`${periodo(m0)}/propuesta`)
          .expect(200)
      ).body,
    );
    expect(sin.monedasSinTipo).toEqual(['GBP']);
    // USD 98.999 ÷ 1,05 = 94.284,76 → 94.285; − 89.999 = +4.286 céntimos.
    expect(sin.lineas.map((l) => [l.moneda, l.diferenciaCentimos])).toEqual([
      ['USD', '4286'],
    ]);
    problema(await crear(administracion, m0), 'FX_RATE_MISSING', 422);

    await fijarTipo(admin, m0, 'GBP', { tipo: '0.90' }).expect(200);
    const p = propuestaRevaloracionDtoSchema.parse(
      (
        await api()
          .get(`${periodo(m0)}/propuesta`)
          .expect(200)
      ).body,
    );
    expect(p.fechaCorte.slice(0, 7)).toBe(dia1(m0).slice(0, 7));
    expect(p.fechaReversion).toBe(dia1(m1));
    expect(
      p.lineas.map((l) => [
        l.posicion,
        l.bankAccountId,
        l.saldoDivisaCentimos,
        l.contravalorHistoricoCentimos,
        l.tipo,
        l.contravalorCierreCentimos,
        l.diferenciaCentimos,
        l.cuenta,
      ]),
    ).toEqual([
      // GBP 85.000 ÷ 0,90 = 94.444,44 → 94.444; − 100.000 = −5.556.
      [1, gbp, '85000', '100000', '0.900000', '94444', '-5556', '6680'],
      [2, usd, '98999', '89999', '1.050000', '94285', '4286', '7680'],
    ]);
    expect(p).toMatchObject({
      gananciasCentimos: '4286',
      perdidasCentimos: '5556',
      netoCentimos: '-1270',
      cuentasSinDiferencia: 0,
      monedasSinTipo: [],
    });
  });

  it('(c) preparar, SoD, If-Match, obsolescencia y aprobación con asiento y reversión el día 1', async () => {
    const k = randomUUID();
    const r1 = await crear(administracion, m0, k).expect(201);
    const c = revaloracionDtoSchema.parse(r1.body);
    revId = c.id;
    expect(c).toMatchObject({
      estado: 'borrador',
      netoCentimos: '-1270',
      version: 1,
      asientoId: null,
    });
    expect((await crear(administracion, m0, k).expect(201)).body).toEqual(
      r1.body,
    );
    problema(await crear(gerente, m0), 'FX_REVALUATION_EXISTS', 409);
    problema(
      await accion(administracion, c.id, 'aprobar', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await accion(lector, c.id, 'recalcular', '"1"'),
      'READ_ONLY_PROFILE',
      403,
    );
    // El gerente recalcula y pasa a ser preparador: no puede aprobar.
    const rc = revaloracionDtoSchema.parse(
      (await accion(gerente, c.id, 'recalcular', '"1"').expect(200)).body,
    );
    expect(rc).toMatchObject({ version: 2, netoCentimos: '-1270' });
    problema(
      await accion(gerente, c.id, 'aprobar', '"2"'),
      'SOD_CONFLICT',
      403,
    );
    problema(
      await accion(admin, c.id, 'aprobar'),
      'PRECONDITION_REQUIRED',
      428,
    );
    const r412 = await accion(admin, c.id, 'aprobar', '"1"');
    problema(r412, 'VERSION_CONFLICT', 412);
    expect(r412.body.versionActual).toBe(2);
    // Cambia el tipo USD tras el borrador: aprobar es obsoleto.
    const tUsd = (
      await api()
        .get(`${periodo(m0)}/tipos`)
        .expect(200)
    ).body.find((t: { moneda: string }) => t.moneda === 'USD');
    await fijarTipo(
      admin,
      m0,
      'USD',
      { tipo: '1.04' },
      `"${tUsd.version}"`,
    ).expect(200);
    problema(
      await accion(admin, c.id, 'aprobar', '"2"'),
      'FX_REVALUATION_STALE',
      409,
    );
    // El admin recalcula (98.999 ÷ 1,04 = 95.191,35 → +5.192) y el gerente aprueba.
    const rc2 = revaloracionDtoSchema.parse(
      (await accion(admin, c.id, 'recalcular', '"2"').expect(200)).body,
    );
    expect(rc2).toMatchObject({
      version: 3,
      gananciasCentimos: '5192',
      perdidasCentimos: '5556',
      netoCentimos: '-364',
    });
    const ka = randomUUID();
    const ap = await accion(gerente, c.id, 'aprobar', '"3"', {}, ka).expect(
      200,
    );
    const a = revaloracionDtoSchema.parse(ap.body);
    expect(a).toMatchObject({ estado: 'aprobada', version: 4 });
    expect(
      (await accion(gerente, c.id, 'aprobar', '"3"', {}, ka).expect(200)).body,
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
      source: 'revaloracion_divisa',
      sourceId: c.id,
      companyId: empresaId,
    });
    expect(reversion).toMatchObject({
      entryDate: dia1(m1),
      reversesId: original.id,
    });
    const lineas = await getDb()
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
      .where(eq(journalEntryLines.entryId, original.id))
      .orderBy(asc(journalEntryLines.lineNo));
    expect(lineas).toEqual([
      { cuenta: '6680', debe: '55.56', haber: '0.00' },
      { cuenta: '5720', debe: '0.00', haber: '55.56' },
      { cuenta: '5720', debe: '51.92', haber: '0.00' },
      { cuenta: '7680', debe: '0.00', haber: '51.92' },
    ]);
    const invertidas = await getDb()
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
      .where(eq(journalEntryLines.entryId, reversion.id))
      .orderBy(asc(journalEntryLines.lineNo));
    expect(invertidas).toEqual(
      lineas.map((l) => ({ cuenta: l.cuenta, debe: l.haber, haber: l.debe })),
    );
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'fx_revaluation'),
          eq(auditLog.entityId, c.id),
          eq(auditLog.action, 'update'),
        ),
      )
      .orderBy(asc(auditLog.sequenceNumber))
      .offset(2);
    expect(aud).toMatchObject({
      oldData: { estado: 'borrador', version: 3 },
      newData: { estado: 'aprobada', version: 4, asientoId: original.id },
    });
    // Aprobada: el tipo queda bloqueado y no se anula.
    problema(
      await fijarTipo(admin, m0, 'GBP', { tipo: '0.91' }, '"1"'),
      'FX_RATE_LOCKED',
      409,
    );
    problema(
      await accion(admin, c.id, 'anular', '"4"', { motivo: 'No procede' }),
      'FX_REVALUATION_NOT_DRAFT',
      409,
    );
  });

  it('(d) anulación con motivo, periodo cerrado, mes no válido y aislamiento multiempresa', async () => {
    // m1 incluye el movimiento posterior: USD 148.999 / 134.999 €.
    problema(await crear(gerente, m1), 'FX_RATE_MISSING', 422);
    await fijarTipo(admin, m1, 'USD', { tipo: '1.10' }).expect(200);
    await fijarTipo(admin, m1, 'GBP', { tipo: '0.85' }).expect(200);
    const c = revaloracionDtoSchema.parse(
      (await crear(gerente, m1).expect(201)).body,
    );
    // 148.999 ÷ 1,10 = 135.453,64 → 135.454; − 134.999 = +455. GBP sin diferencia.
    expect(c.lineas.map((l) => [l.moneda, l.diferenciaCentimos])).toEqual([
      ['USD', '455'],
    ]);
    expect((await accion(admin, c.id, 'anular', '"1"', {})).status).toBe(400);
    problema(
      await accion(lector, c.id, 'anular', '"1"', { motivo: 'Tipo erróneo' }),
      'READ_ONLY_PROFILE',
      403,
    );
    const an = revaloracionDtoSchema.parse(
      (
        await accion(admin, c.id, 'anular', '"1"', {
          motivo: 'Tipo erróneo',
        }).expect(200)
      ).body,
    );
    expect(an).toMatchObject({
      estado: 'anulada',
      motivoAnulacion: 'Tipo erróneo',
      version: 2,
    });
    problema(
      await accion(admin, c.id, 'recalcular', '"2"'),
      'FX_REVALUATION_NOT_DRAFT',
      409,
    );
    // Anulada no cuenta como viva: se puede volver a preparar.
    await crear(administracion, m1).expect(201);
    const lista = (
      await api(lector)
        .get(`${periodo(m1)}/revaloraciones`)
        .expect(200)
    ).body as { estado: string }[];
    expect(lista.map((x) => x.estado).sort()).toEqual(['anulada', 'borrador']);

    // Periodo cerrado: ni tipos ni revaloraciones.
    await getDb().insert(fiscalPeriods).values({
      companyId: empresaId,
      year: m2.ejercicio,
      month: m2.mes,
      status: 'cerrado',
    });
    problema(
      await fijarTipo(admin, m2, 'USD', { tipo: '1.1' }),
      'CLOSE_PERIOD_CLOSED',
      409,
    );
    problema(await crear(admin, m2), 'CLOSE_PERIOD_CLOSED', 409);
    expect(
      (
        await api().get(
          `/revaloracion-divisas/periodos/${m0.ejercicio}/13/propuesta`,
        )
      ).status,
    ).toBe(422);

    // Otra empresa: no ve ni toca nada de esta; sin cuentas en divisa → vacía.
    problema(
      await api(otro).get(`/revaloracion-divisas/revaloraciones/${revId}`),
      'FX_REVALUATION_NOT_FOUND',
      404,
    );
    problema(
      await accion(otro, revId, 'anular', '"4"', { motivo: 'Intrusión' }),
      'FX_REVALUATION_NOT_FOUND',
      404,
    );
    expect(
      (
        await api(otro)
          .get(`${periodo(m0)}/tipos`)
          .expect(200)
      ).body,
    ).toEqual([]);
    expect(
      (
        await api(otro)
          .get(`${periodo(m0)}/revaloraciones`)
          .expect(200)
      ).body,
    ).toEqual([]);
    problema(await crear(otro, m0), 'FX_REVALUATION_EMPTY', 422);
    const [mia] = await getDb()
      .select({ status: journalEntries.status })
      .from(journalEntries)
      .where(eq(journalEntries.sourceId, revId));
    expect(mia).toBeDefined();

    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
