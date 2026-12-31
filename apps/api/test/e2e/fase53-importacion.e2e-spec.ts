import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  fiscalPeriods,
  fiscalYearClosings,
  getDb,
  historicalImports,
  idempotencyKeys,
  journalEntries,
  ledgerAccounts,
  officialBooks,
  users,
} from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import {
  authed,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, codigo: string, estado: number) {
  expect(r.status).toBe(estado);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status: estado });
}

describe('Opción 4 · Fase 53: PGC e importación histórica', () => {
  let app: INestApplication;
  let admin: string;
  let confirmador: string;
  let companyId: string;
  const api = (token = admin) => authed(app, token);
  const clave = () => randomUUID();
  const filas = [
    { cuentaExterna: '62910001', debe: '1.01', haber: '0.00' },
    { cuentaExterna: '57200001', debe: '0.00', haber: '1.01' },
  ];
  const entrada = (dryRun: boolean, f = filas) => ({
    ejercicio: 2024,
    mes: 1,
    dryRun,
    filas: f,
  });

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    confirmador = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const [u] = await getDb()
      .select({ companyId: users.companyId })
      .from(users)
      .limit(1);
    companyId = u.companyId;
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await api()
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', clave())
      .send({ plantilla: 'normal' })
      .expect(200);
  });

  it('previsualiza, confirma con SoD y concilia los saldos en céntimos', async () => {
    const seco = await api()
      .post('/contabilidad/importaciones')
      .send(entrada(true))
      .expect(201);
    expect(seco.body).toMatchObject({
      dryRun: true,
      cuadra: true,
      destinos: { '62910001': '6291', '57200001': '5720' },
      pendientes: [],
      debeCentimos: '101',
    });
    expect(seco.body.diferencias).toEqual([
      { cuenta: '5720', diferenciaCentimos: '101' },
      { cuenta: '6291', diferenciaCentimos: '-101' },
    ]);
    expect(
      (await api().get('/contabilidad/importaciones').expect(200)).body,
    ).toEqual([]);
    const key = clave();
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', key)
      .send(entrada(false))
      .expect(201);
    expect(borrador.body).toMatchObject({ version: 1, dryRun: false });
    const repetida = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', key)
      .send(entrada(false))
      .expect(201);
    expect(repetida.body.id).toBe(borrador.body.id);
    const id = borrador.body.id as string;
    problema(
      await api()
        .post('/contabilidad/importaciones')
        .set('Idempotency-Key', key)
        .send({ ...entrada(false), mes: 2 }),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    const listado = await api().get('/contabilidad/importaciones').expect(200);
    expect(listado.body).toMatchObject([
      { id, propio: true, estado: 'borrador', version: 1 },
    ]);
    expect(listado.body[0]).not.toHaveProperty('filas');
    const detalle = await api(confirmador)
      .get(`/contabilidad/importaciones/${id}`)
      .expect(200);
    expect(detalle.body).toMatchObject({
      propio: false,
      debeCentimos: '101',
      haberCentimos: '101',
      hash: seco.body.hash,
      filas: [
        { ...filas[0], cuenta: '6291' },
        { ...filas[1], cuenta: '5720' },
      ],
    });
    problema(
      await api()
        .post(`/contabilidad/importaciones/${id}/confirmar`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({}),
      'SOD_CONFLICT',
      403,
    );
    problema(
      await api(confirmador)
        .post(`/contabilidad/importaciones/${id}/confirmar`)
        .set('Idempotency-Key', clave())
        .send({}),
      'PRECONDITION_REQUIRED',
      428,
    );
    const claveConfirmacion = clave();
    const revision = { huellaRevision: detalle.body.huellaRevision as string };
    const confirmada = await api(confirmador)
      .post(`/contabilidad/importaciones/${id}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', claveConfirmacion)
      .send(revision)
      .expect(200);
    expect(confirmada.body).toMatchObject({ estado: 'confirmado', version: 2 });
    const reintento = await api(confirmador)
      .post(`/contabilidad/importaciones/${id}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', claveConfirmacion)
      .send(revision)
      .expect(200);
    expect(reintento.body).toEqual(confirmada.body);
    const eventos = await getDb()
      .select({ data: auditLog.newData })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityId, id),
          eq(auditLog.action, 'update'),
        ),
      );
    expect(eventos).toMatchObject([
      {
        data: {
          ...revision,
          hash: seco.body.hash,
          asientoId: confirmada.body.asientoId,
        },
      },
    ]);
    const [asiento] = await getDb()
      .select({ number: journalEntries.number, source: journalEntries.source })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.id, confirmada.body.asientoId as string),
        ),
      );
    expect(asiento).toEqual({ number: 1, source: 'importacion_historica' });
    const concilia = await api()
      .get(`/contabilidad/importaciones/${id}/conciliacion`)
      .expect(200);
    expect(concilia.body.diferencias).toEqual([]);
    const desglose = await api()
      .get('/contabilidad/pgc/629?ejercicio=2024&mes=1')
      .expect(200);
    expect(desglose.body.cuentas).toHaveLength(9);
    expect(desglose.body.cuentas[0]).toMatchObject({
      codigo: '6291',
      debeCentimos: '101',
      saldoCentimos: '101',
    });
    expect(desglose.body).toMatchObject({
      grupo62DebeCentimos: '101',
      peso6299Bps: '0',
    });
    await api().get('/contabilidad/pgc/629?ejercicio=2024&mes=13').expect(400);
    const saldos = await api()
      .post('/contabilidad/saldos/verificar')
      .send({ ejercicio: 2024 })
      .expect(200);
    expect(saldos.body).toMatchObject({ cuadra: true, diferencias: [] });
    await getDb()
      .insert(officialBooks)
      .values({
        companyId,
        fiscalYear: 2024,
        book: 'diario',
        edition: 1,
        official: true,
        contentHash: '0'.repeat(64),
        entriesCount: 0,
        totalDebitCents: 0n,
        totalCreditCents: 0n,
      });
    const replay = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', key)
      .send(entrada(false))
      .expect(201);
    expect(replay.body.id).toBe(id);
  });

  it('rechaza descuadre y requiere mapeo explícito de la 629 cajón', async () => {
    const descuadre = entrada(false, [
      filas[0],
      { ...filas[1], haber: '1.00' },
    ]);
    problema(
      await api()
        .post('/contabilidad/importaciones')
        .set('Idempotency-Key', clave())
        .send(descuadre),
      'IMPORT_UNBALANCED',
      422,
    );
    const sinMapeo = entrada(false, [
      { ...filas[0], cuentaExterna: '62900001' },
      filas[1],
    ]);
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(sinMapeo)
      .expect(201);
    expect(borrador.body.pendientes).toEqual(['62900001']);
    const id = borrador.body.id as string;
    problema(
      await api(confirmador)
        .post(`/contabilidad/importaciones/${id}/confirmar`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({}),
      'IMPORT_MAPPING_INCOMPLETE',
      422,
    );
    await api()
      .post('/contabilidad/mapeos')
      .set('Idempotency-Key', clave())
      .send({ cuentaExterna: '62900001', cuentaInterna: '6299' })
      .expect(201);
    await api(confirmador)
      .post(`/contabilidad/importaciones/${id}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', clave())
      .send({})
      .expect(200);
  });

  it('evita aprobar destinos distintos de los revisados y conserva el mapeo contabilizado', async () => {
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(entrada(false))
      .expect(201);
    const ruta = `/contabilidad/importaciones/${borrador.body.id as string}`;
    const anterior = await api(confirmador).get(ruta).expect(200);
    const mapeo = await api()
      .post('/contabilidad/mapeos')
      .set('Idempotency-Key', clave())
      .send({ cuentaExterna: '62910001', cuentaInterna: '6299' })
      .expect(201);
    problema(
      await api(confirmador)
        .post(`${ruta}/confirmar`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({ huellaRevision: anterior.body.huellaRevision }),
      'IMPORT_MAPPING_CHANGED',
      409,
    );
    const actual = await api(confirmador).get(ruta).expect(200);
    expect(actual.body.filas[0].cuenta).toBe('6299');
    await api(confirmador)
      .post(`${ruta}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', clave())
      .send({ huellaRevision: actual.body.huellaRevision })
      .expect(200);
    await api()
      .put(`/contabilidad/mapeos/${mapeo.body.id as string}`)
      .set('Idempotency-Key', clave())
      .set('If-Match', '1')
      .send({ cuentaExterna: '62910001', cuentaInterna: '6292' })
      .expect(200);
    const final = await api().get(ruta).expect(200);
    expect(final.body.filas[0].cuenta).toBe('6299');
    expect((await api().get(`${ruta}/conciliacion`)).body.diferencias).toEqual(
      [],
    );
    const desglose = await api()
      .get('/contabilidad/pgc/629?ejercicio=2024&mes=1')
      .expect(200);
    expect(desglose.body.peso6299Bps).toBe('10000');
    expect(desglose.body.cuentas[8]).toMatchObject({
      codigo: '6299',
      requiereDesglose: true,
      saldoCentimos: '101',
    });
  });

  it('simula y contabiliza las 5.000 filas normalizadas y rechaza el exceso', async () => {
    const lote = Array.from({ length: 5000 }, (_, i) => filas[i % 2]);
    const previa = await api()
      .post('/contabilidad/importaciones')
      .send(entrada(true, lote))
      .expect(201);
    expect(previa.body).toMatchObject({
      debeCentimos: '252500',
      haberCentimos: '252500',
      cuadra: true,
    });
    await api()
      .post('/contabilidad/importaciones')
      .send(entrada(true, [...lote, filas[0]]))
      .expect(400);
    expect((await api().get('/contabilidad/importaciones')).body).toEqual([]);
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(entrada(false, lote))
      .expect(201);
    const ruta = `/contabilidad/importaciones/${borrador.body.id as string}`;
    const datos = await api(confirmador).get(ruta).expect(200);
    expect(datos.body.filas).toHaveLength(5000);
    await api(confirmador)
      .post(`${ruta}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', clave())
      .send({ huellaRevision: datos.body.huellaRevision })
      .expect(200);
    expect(
      (await api().get(`${ruta}/conciliacion`).expect(200)).body.diferencias,
    ).toEqual([]);
  }, 90000);

  it('serializa los reintentos, vincula la clave al actor durante 24 h y admite su renovación', async () => {
    const key = clave();
    const crear = (mes: number, token = admin) =>
      api(token)
        .post('/contabilidad/importaciones')
        .set('Idempotency-Key', key)
        .send({ ...entrada(false), mes });
    const [primero, repetido] = await Promise.all([
      crear(1).expect(201),
      crear(1).expect(201),
    ]);
    expect(primero.body).toEqual(repetido.body);
    const filtro = and(
      eq(idempotencyKeys.companyId, companyId),
      eq(idempotencyKeys.key, key),
    );
    const [reserva] = await getDb()
      .select()
      .from(idempotencyKeys)
      .where(filtro);
    expect(reserva.expiresAt.getTime() - reserva.createdAt.getTime()).toBe(
      86400000,
    );
    problema(await crear(1, confirmador), 'IDEMPOTENCY_KEY_REUSED', 409);
    problema(await crear(2), 'IDEMPOTENCY_KEY_REUSED', 409);
    await getDb()
      .update(idempotencyKeys)
      .set({ expiresAt: new Date(0) })
      .where(filtro);
    const nuevo = await crear(2).expect(201);
    expect(nuevo.body.id).not.toBe(primero.body.id);
    const ruta = `/contabilidad/importaciones/${primero.body.id as string}/confirmar`;
    const confirmar = () =>
      api(confirmador)
        .post(ruta)
        .set('Idempotency-Key', clave())
        .set('If-Match', '1')
        .send({});
    const respuestas = await Promise.all([confirmar(), confirmar()]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    problema(
      respuestas.find((r) => r.status === 409)!,
      'VERSION_CONFLICT',
      409,
    );
    const asientos = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.companyId, companyId));
    expect(asientos).toHaveLength(1);
  });

  it('devuelve 409 si dos mapeos acaban con el mismo código y revierte la reserva', async () => {
    const asociar = (cuentaExterna: string) =>
      api()
        .post('/contabilidad/mapeos')
        .set('Idempotency-Key', clave())
        .send({ cuentaExterna, cuentaInterna: '6299' })
        .expect(201);
    const inicial = await asociar('62900001');
    await asociar('62900002');
    const key = clave();
    const cambiar = (cuentaExterna: string) =>
      api()
        .put(`/contabilidad/mapeos/${inicial.body.id as string}`)
        .set('Idempotency-Key', key)
        .set('If-Match', '1')
        .send({ cuentaExterna, cuentaInterna: '6291' });
    problema(await cambiar('62900002'), 'ACCOUNT_MAPPING_EXISTS', 409);
    expect((await cambiar('62900003').expect(200)).body.version).toBe(2);
  });

  it('bloquea un mes cerrado incluso en simulación', async () => {
    await getDb()
      .insert(fiscalPeriods)
      .values({ companyId, year: 2024, month: 1, status: 'cerrado' });
    problema(
      await api().post('/contabilidad/importaciones').send(entrada(true)),
      'FISCAL_PERIOD_CLOSED',
      409,
    );
  });

  it('rechaza un total mayor que la precisión del asiento', async () => {
    const grandes = [
      { cuentaExterna: '62910001', debe: '999999999999.99', haber: '0.00' },
      { cuentaExterna: '62910002', debe: '1.00', haber: '0.00' },
      { cuentaExterna: '57200001', debe: '0.00', haber: '999999999999.99' },
      { cuentaExterna: '57200002', debe: '0.00', haber: '1.00' },
    ];
    problema(
      await api()
        .post('/contabilidad/importaciones')
        .send(entrada(true, grandes)),
      'IMPORT_AMOUNT_OVERFLOW',
      422,
    );
  });

  it('bloquea un periodo con apuntes operativos y protege versiones', async () => {
    await api()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2024-01-15',
        concepto: 'Fixture operativo',
        lineas: [
          { cuenta: '6210', debe: 1 },
          { cuenta: '5720', haber: 1 },
        ],
      })
      .expect(201);
    problema(
      await api().post('/contabilidad/importaciones').send(entrada(true)),
      'IMPORT_PERIOD_HAS_ENTRIES',
      409,
    );
    const [cuenta] = await getDb()
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.code, '6299'),
        ),
      );
    problema(
      await api()
        .patch(`/contabilidad/pgc/cuentas/${cuenta.id}`)
        .set('Idempotency-Key', clave())
        .send({ fechaEfecto: '2024-01-01', requiereDesglose: true }),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api()
        .patch(`/contabilidad/pgc/cuentas/${cuenta.id}`)
        .set('If-Match', '0')
        .set('Idempotency-Key', clave())
        .send({ fechaEfecto: '2024-01-01', requiereDesglose: true }),
      'IF_MATCH_INVALID',
      400,
    );
    await api()
      .patch(`/contabilidad/pgc/cuentas/${cuenta.id}`)
      .set('If-Match', '1')
      .set('Idempotency-Key', clave())
      .send({ fechaEfecto: '2024-01-01', umbralDesgloseCentimos: '101' })
      .expect(200);
    const historial = await api()
      .get(`/contabilidad/pgc/cuentas/${cuenta.id}/historial`)
      .expect(200);
    expect(historial.body).toMatchObject([
      {
        version: 2,
        fechaEfecto: '2024-01-01',
        cuenta: { code: '6299', umbralDesgloseCentimos: '101' },
      },
    ]);
    problema(
      await api()
        .patch(`/contabilidad/pgc/cuentas/${cuenta.id}`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({ fechaEfecto: '2024-01-02', umbralDesgloseCentimos: '102' }),
      'VERSION_CONFLICT',
      409,
    );
  });

  it('mantiene aislado el borrador frente a otro usuario sin permisos', async () => {
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(entrada(false))
      .expect(201);
    const [fila] = await getDb()
      .select()
      .from(historicalImports)
      .where(eq(historicalImports.id, borrador.body.id as string));
    expect(fila.companyId).toBe(companyId);
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    await api(lector).get('/contabilidad/pgc').expect(200);
    await api(lector)
      .get('/contabilidad/pgc/629?ejercicio=2024&mes=1')
      .expect(200);
    for (const ruta of [
      'mapeos',
      'importaciones',
      `importaciones/${fila.id}`,
      `importaciones/${fila.id}/conciliacion`,
    ])
      await api(lector).get(`/contabilidad/${ruta}`).expect(403);
    problema(
      await api(lector)
        .post(`/contabilidad/importaciones/${fila.id}/confirmar`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({}),
      'READ_ONLY_PROFILE',
      403,
    );
  });

  it('bloquea ejercicios cerrados', async () => {
    await getDb().insert(fiscalYearClosings).values({
      companyId,
      year: 2024,
      income: '0',
      expenses: '0',
      result: '0',
    });
    problema(
      await api().post('/contabilidad/importaciones').send(entrada(true)),
      'FISCAL_YEAR_CLOSED',
      409,
    );
  });

  it('bloquea libros oficiales vigentes', async () => {
    await getDb()
      .insert(officialBooks)
      .values({
        companyId,
        fiscalYear: 2024,
        book: 'diario',
        edition: 1,
        official: true,
        contentHash: '0'.repeat(64),
        entriesCount: 0,
        totalDebitCents: 0n,
        totalCreditCents: 0n,
      });
    problema(
      await api().post('/contabilidad/importaciones').send(entrada(true)),
      'OFFICIAL_BOOK_LOCKED',
      409,
    );
  });

  it('no expone importaciones ni mapeos a otra empresa', async () => {
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(entrada(false))
      .expect(201);
    const otra = randomUUID();
    const usuario = randomUUID();
    await getDb()
      .insert(companies)
      .values({ id: otra, name: 'Otra empresa de prueba', taxId: otra });
    await getDb()
      .insert(users)
      .values({
        id: usuario,
        companyId: otra,
        email: `${usuario}@prueba.invalid`,
        fullName: 'Otro admin',
        passwordHash: 'fixture',
        role: 'admin',
      });
    const iat = Math.floor(Date.now() / 1000);
    const token = signJwt(
      {
        sub: usuario,
        companyId: otra,
        role: 'admin',
        email: `${usuario}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    expect(
      (await api(token).get('/contabilidad/importaciones').expect(200)).body,
    ).toEqual([]);
    expect(
      (
        await api(token)
          .get('/contabilidad/pgc/629?ejercicio=2024&mes=1')
          .expect(200)
      ).body.cuentas,
    ).toEqual([]);
    problema(
      await api(token).get(
        `/contabilidad/importaciones/${borrador.body.id as string}`,
      ),
      'IMPORT_NOT_FOUND',
      404,
    );
    problema(
      await api(token).get(
        `/contabilidad/importaciones/${borrador.body.id as string}/conciliacion`,
      ),
      'IMPORT_NOT_FOUND',
      404,
    );
    problema(
      await api(token)
        .post(
          `/contabilidad/importaciones/${borrador.body.id as string}/confirmar`,
        )
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({}),
      'IMPORT_NOT_FOUND',
      404,
    );
    expect(
      await api(token)
        .get('/contabilidad/mapeos')
        .expect(200)
        .then((r) => r.body),
    ).toEqual([]);
  });

  it('detecta un borrador alterado antes de contabilizar', async () => {
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', clave())
      .send(entrada(false))
      .expect(201);
    const id = borrador.body.id as string;
    await getDb()
      .update(historicalImports)
      .set({ rows: [{ ...filas[0], debe: '2.01' }, filas[1]] })
      .where(
        and(
          eq(historicalImports.companyId, companyId),
          eq(historicalImports.id, id),
        ),
      );
    problema(
      await api(confirmador)
        .post(`/contabilidad/importaciones/${id}/confirmar`)
        .set('If-Match', '1')
        .set('Idempotency-Key', clave())
        .send({}),
      'IMPORT_HASH_MISMATCH',
      409,
    );
    const asientos = await getDb()
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.companyId, companyId));
    expect(asientos).toEqual([]);
  });

  it('mantiene una sola plantilla PGC por empresa', async () => {
    problema(
      await api()
        .post('/contabilidad/pgc/inicializar')
        .set('Idempotency-Key', clave())
        .send({ plantilla: 'pymes' }),
      'PGC_TEMPLATE_CONFLICT',
      409,
    );
  });
});
