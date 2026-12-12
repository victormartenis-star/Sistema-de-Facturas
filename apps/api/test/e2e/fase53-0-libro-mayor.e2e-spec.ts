import type { INestApplication } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  getDb,
  journalEntries,
  ledgerAccounts,
  projects,
  users,
} from '@erp/db';
import { serializarLibro, type UserRole } from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  authed,
  createObraUser,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

/**
 * Opción 4 · Tramo 53.0 (Bloque A) — Blindaje del libro mayor y libros
 * oficiales: numeración correlativa (apertura = 1 con continuidad, sin huecos
 * con concurrencia, trigger en BD), saldos mensuales precalculados en
 * céntimos y su verificación por reconstrucción, los tres huecos de
 * integridad cerrados en BD (empresa, líneas en asiento confirmado, doble
 * reversión), libros oficiales con hash, ediciones, Idempotency-Key, If-Match,
 * RBAC, RFC 7807, audit_log y aislamiento entre empresas.
 */

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

/** Mensaje y causa de un error de drizzle/pg (la causa lleva el SQLSTATE). */
async function rechazoBd(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as {
      code?: string;
      message?: string;
      cause?: { code?: string; message?: string };
    };
    return `${err.cause?.code ?? err.code ?? ''} ${err.cause?.message ?? err.message ?? ''}`;
  }
  throw new Error('Se esperaba un rechazo de la base de datos');
}

describe('Opción 4 · Tramo 53.0: blindaje del libro mayor y libros oficiales', () => {
  let app: INestApplication;
  let admin: string;
  let companyId: string;
  const api = (token = admin) => authed(app, token);
  const clave = () => randomUUID();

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
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    companyId = me.c;
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
  });

  async function asiento(fecha: string, importe = 100, cuenta = '6210') {
    const r = await api()
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: `T53 ${fecha}`,
        lineas: [
          { cuenta, debe: importe },
          { cuenta: '5720', haber: importe },
        ],
      });
    expect(r.status).toBe(201);
    return r.body as { id: string; numero: number; version: number };
  }

  async function cuentaId(
    codigo: string,
    empresa = companyId,
  ): Promise<string> {
    const [c] = await getDb()
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, empresa),
          eq(ledgerAccounts.code, codigo),
        ),
      );
    return c.id;
  }

  async function otraEmpresa(): Promise<{ id: string; token: string }> {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'T53 · Otra',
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
        fullName: 'T53',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    const token = signJwt(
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
    return { id: otra, token };
  }

  it('numera sin huecos con concurrencia y el trigger rechaza un número fuera de serie', async () => {
    const primero = await asiento('2026-02-01');
    expect(primero.numero).toBe(1);
    const resultados = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        asiento(`2026-02-${String(i + 2).padStart(2, '0')}`),
      ),
    );
    expect(resultados.map((r) => r.numero).sort((a, b) => a - b)).toEqual([
      2, 3, 4, 5, 6, 7,
    ]);

    const corr = await api()
      .get('/contabilidad/correlatividad?ejercicio=2026')
      .expect(200);
    expect(corr.body).toMatchObject({
      correlativa: true,
      asientos: 7,
      primero: 1,
      ultimo: 7,
      totalHuecos: 0,
      aperturaReservada: false,
    });

    // Un INSERT directo con un número que deja hueco lo rechaza la base.
    const motivo = await rechazoBd(
      getDb().transaction(async (tx) => {
        await tx.execute(sql`
          insert into journal_entries (company_id, number, fiscal_year, entry_date, description, source, total_amount)
          values (${companyId}, 9, 2026, '2026-02-20', 'hueco', 'manual', 0)`);
      }),
    );
    expect(motivo).toMatch(/23514|correlativa/);
  });

  it('con continuidad reserva el 1 a la apertura, que lo toma aunque llegue después', async () => {
    await asiento('2025-11-03');
    const enero = await asiento('2026-01-10');
    expect(enero.numero).toBe(2);
    let corr = await api()
      .get('/contabilidad/correlatividad?ejercicio=2026')
      .expect(200);
    expect(corr.body).toMatchObject({
      aperturaReservada: true,
      aperturaPendiente: true,
      correlativa: true,
      totalHuecos: 0,
    });

    // La apertura (como la genera el cierre) entra con el 1 en su transacción.
    const c572 = await cuentaId('5720');
    const c100 = await cuentaId('1000').catch(() => cuentaId('1290'));
    await getDb().transaction(async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into journal_entries (company_id, number, fiscal_year, entry_date, description, source, source_id, total_amount)
        values (${companyId}, 1, 2026, '2026-01-01', 'Apertura 2026', 'apertura_ejercicio', ${randomUUID()}, 50)
        returning id`);
      await tx.execute(sql`
        insert into journal_entry_lines (company_id, entry_id, line_no, account_id, debit, credit)
        values (${companyId}, ${rows[0].id}, 1, ${c572}, 50, 0),
               (${companyId}, ${rows[0].id}, 2, ${c100}, 0, 50)`);
    });
    corr = await api()
      .get('/contabilidad/correlatividad?ejercicio=2026')
      .expect(200);
    expect(corr.body).toMatchObject({
      correlativa: true,
      aperturaPendiente: false,
      primero: 1,
      ultimo: 2,
    });
    expect((await asiento('2026-01-11')).numero).toBe(3);
  });

  it('mantiene los saldos mensuales en céntimos, también al anular, y los verifica por reconstrucción', async () => {
    await asiento('2026-02-05', 123.45);
    const marzo = await asiento('2026-03-07', 10.01);
    await api()
      .post(`/contabilidad/asientos/${marzo.id}/anular`)
      .set('If-Match', `"${marzo.version}"`)
      .send({ motivo: 'Importe erróneo' })
      .expect(201);

    const saldos = await api()
      .get('/contabilidad/saldos?ejercicio=2026')
      .expect(200);
    const fila = (mes: number, cuenta: string) =>
      (
        saldos.body as {
          mes: number;
          cuenta: string;
          debeCentimos: string;
          haberCentimos: string;
          lineas: number;
        }[]
      ).find((s) => s.mes === mes && s.cuenta === cuenta);
    expect(fila(2, '6210')).toMatchObject({
      debeCentimos: '12345',
      haberCentimos: '0',
      lineas: 1,
    });
    // El contra-asiento suma sus importes opuestos en el mismo período.
    expect(fila(3, '6210')).toMatchObject({
      debeCentimos: '1001',
      haberCentimos: '1001',
      lineas: 2,
    });
    const soloMarzo = await api()
      .get('/contabilidad/saldos?ejercicio=2026&mes=3')
      .expect(200);
    expect((soloMarzo.body as unknown[]).length).toBe(2);

    // Anulación con fecha posterior: el contra-asiento va al mes de SU fecha
    // (como en el diario; no toca un mes que puede estar cerrado).
    const mayo = await asiento('2026-05-04', 0.77);
    await api()
      .post(`/contabilidad/asientos/${mayo.id}/anular`)
      .set('If-Match', `"${mayo.version}"`)
      .send({ motivo: 'Anulación en junio', fecha: '2026-06-02' })
      .expect(201);
    const tras = await api()
      .get('/contabilidad/saldos?ejercicio=2026&mes=6')
      .expect(200);
    expect(tras.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          mes: 6,
          cuenta: '6210',
          debeCentimos: '0',
          haberCentimos: '77',
          lineas: 1,
        }),
      ]),
    );

    const ok = await api()
      .post('/contabilidad/saldos/verificar')
      .send({ ejercicio: 2026 })
      .expect(200);
    expect(ok.body).toMatchObject({ cuadra: true, diferencias: [] });

    // Saldos alterados a mano: la verificación lo detecta y el libro no se genera.
    await getDb().execute(sql`
      update ledger_balances_monthly set debit_cents = debit_cents + 1
       where company_id = ${companyId} and fiscal_year = 2026 and month = 2
         and account_id = ${await cuentaId('6210')}`);
    const mal = await api()
      .post('/contabilidad/saldos/verificar')
      .send({ ejercicio: 2026 })
      .expect(200);
    expect(mal.body.cuadra).toBe(false);
    expect(mal.body.diferencias).toHaveLength(1);
    expect(mal.body.diferencias[0]).toMatchObject({
      mes: 2,
      debeMaterializado: '12346',
      debeReconstruido: '12345',
    });
    problema(
      await api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2026, libro: 'diario' }),
      'LEDGER_BALANCES_MISMATCH',
      409,
    );

    const auditoria = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityType, 'ledger_balance_check'),
        ),
      );
    expect(auditoria[0].n).toBe(2);
  });

  it('cierra en BD los tres huecos de integridad del mayor', async () => {
    const a = await asiento('2026-04-01');
    const c6210 = await cuentaId('6210');

    // 1) Línea añadida a un asiento ya confirmado (otra transacción) → rechazo.
    const tarde = await rechazoBd(
      getDb().execute(sql`
        insert into journal_entry_lines (company_id, entry_id, line_no, account_id, debit, credit)
        values (${companyId}, ${a.id}, 3, ${c6210}, 1, 0)`),
    );
    expect(tarde).toMatch(/23001|no admite líneas nuevas/);

    // 2) Coherencia de empresa: línea de otra empresa sobre este asiento y
    //    obra de otra empresa en un asiento propio → rechazo.
    const otra = await otraEmpresa();
    const ajena = await rechazoBd(
      getDb().transaction(async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          select coalesce(max(number), 0)::int + 1 as n from journal_entries
           where company_id = ${companyId} and fiscal_year = 2026`);
        const ins = await tx.execute<{ id: string }>(sql`
          insert into journal_entries (company_id, number, fiscal_year, entry_date, description, source, total_amount)
          values (${companyId}, ${rows[0].n}, 2026, '2026-04-02', 'línea ajena', 'manual', 1) returning id`);
        await tx.execute(sql`
          insert into journal_entry_lines (company_id, entry_id, line_no, account_id, debit, credit)
          values (${otra.id}, ${ins.rows[0].id}, 1, ${c6210}, 1, 0)`);
      }),
    );
    expect(ajena).toMatch(/23503/);
    const [obraAjena] = await getDb()
      .insert(projects)
      .values({
        companyId: otra.id,
        code: `T53-${randomUUID().slice(0, 6)}`,
        name: 'Obra ajena',
      })
      .returning({ id: projects.id });
    const c5720 = await cuentaId('5720');
    const obra = await rechazoBd(
      getDb().transaction(async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          select coalesce(max(number), 0)::int + 1 as n from journal_entries
           where company_id = ${companyId} and fiscal_year = 2026`);
        const ins = await tx.execute<{ id: string }>(sql`
          insert into journal_entries (company_id, number, fiscal_year, entry_date, description, source, total_amount)
          values (${companyId}, ${rows[0].n}, 2026, '2026-04-02', 'obra ajena', 'manual', 1) returning id`);
        await tx.execute(sql`
          insert into journal_entry_lines (company_id, entry_id, line_no, account_id, debit, credit, project_id)
          values (${companyId}, ${ins.rows[0].id}, 1, ${c6210}, 1, 0, ${obraAjena.id}),
                 (${companyId}, ${ins.rows[0].id}, 2, ${c5720}, 0, 1, null)`);
      }),
    );
    expect(obra).toMatch(/23503|obra de la línea/);

    // 3) Doble reversión concurrente → una sola.
    const anular = () =>
      api()
        .post(`/contabilidad/asientos/${a.id}/anular`)
        .set('If-Match', `"${a.version}"`)
        .send({ motivo: 'Doble intento' });
    const [r1, r2] = await Promise.all([anular(), anular()]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const contras = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(journalEntries)
      .where(eq(journalEntries.reversesId, a.id));
    expect(contras[0].n).toBe(1);
    const segunda = await rechazoBd(
      getDb().transaction(async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(sql`
          select coalesce(max(number), 0)::int + 1 as n from journal_entries
           where company_id = ${companyId} and fiscal_year = 2026`);
        await tx.execute(sql`
          insert into journal_entries (company_id, number, fiscal_year, entry_date, description, source, reverses_id, total_amount)
          values (${companyId}, ${rows[0].n}, 2026, '2026-04-03', 'segunda reversión', 'anulacion', ${a.id}, 1)`);
      }),
    );
    expect(segunda).toMatch(/23505|journal_entries_reverses_unique/);
  });

  it('genera libros con hash y ediciones, idempotente, y controla su legalización', async () => {
    await asiento('2026-05-02', 200);
    await asiento('2026-05-03', 300);
    const k = clave();
    const gen = () =>
      api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', k)
        .send({ ejercicio: 2026, libro: 'diario' });
    const l1 = await gen();
    expect(l1.status).toBe(201);
    expect(l1.body).toMatchObject({
      libro: 'diario',
      edicion: 1,
      estado: 'generado',
      oficial: false,
      asientos: 2,
      primerNumero: 1,
      ultimoNumero: 2,
      totalDebeCentimos: '50000',
      totalHaberCentimos: '50000',
      version: 1,
    });
    expect(l1.body.hash).toMatch(/^[0-9a-f]{64}$/);
    const canon = serializarLibro('diario', 2026, [
      {
        numero: 1,
        fecha: '2026-05-02',
        concepto: 'T53 2026-05-02',
        origen: 'manual',
        apuntes: [
          {
            cuenta: '6210',
            debeCentimos: 20000n,
            haberCentimos: 0n,
            concepto: 'T53 2026-05-02',
          },
          {
            cuenta: '5720',
            debeCentimos: 0n,
            haberCentimos: 20000n,
            concepto: 'T53 2026-05-02',
          },
        ],
      },
      {
        numero: 2,
        fecha: '2026-05-03',
        concepto: 'T53 2026-05-03',
        origen: 'manual',
        apuntes: [
          {
            cuenta: '6210',
            debeCentimos: 30000n,
            haberCentimos: 0n,
            concepto: 'T53 2026-05-03',
          },
          {
            cuenta: '5720',
            debeCentimos: 0n,
            haberCentimos: 30000n,
            concepto: 'T53 2026-05-03',
          },
        ],
      },
    ]).contenido;
    expect(createHash('sha256').update(canon).digest('hex')).toBe(l1.body.hash);
    const txt = await api()
      .get(`/contabilidad/libros/${l1.body.id}/exportar?formato=txt`)
      .expect(200);
    expect(txt.headers['content-type']).toMatch(/^text\/plain/);
    expect(txt.text).toContain('LIBRO|diario|2026\n');
    expect(createHash('sha256').update(txt.text, 'utf8').digest('hex')).toBe(
      l1.body.hash,
    );
    expect(txt.headers['x-content-sha256']).toBe(l1.body.hash);
    const pdf = await api()
      .get(`/contabilidad/libros/${l1.body.id}/exportar?formato=pdf`)
      .expect(200);
    expect(pdf.headers['content-type']).toMatch(/^application\/pdf/);
    expect(pdf.headers['content-disposition']).toContain('DIARIO_001.PDF');
    expect((pdf.body as Buffer).subarray(0, 8).toString()).toBe('%PDF-1.4');
    const pdfTexto = (pdf.body as Buffer).toString('ascii');
    const inicioXref = Number(/startxref\n(\d+)/.exec(pdfTexto)?.[1]);
    expect(pdfTexto.slice(inicioXref, inicioXref + 4)).toBe('xref');
    expect(pdfTexto).toContain('/Type /Pages /Count 1');
    expect(
      createHash('sha256')
        .update(pdf.body as Buffer)
        .digest('hex'),
    ).toBe(pdf.headers['x-content-sha256']);
    expect(pdf.headers['x-book-sha256']).toBe(l1.body.hash);
    const rtf = await api()
      .get(`/contabilidad/libros/${l1.body.id}/exportar?formato=rtf`)
      .expect(200);
    expect(rtf.headers['content-type']).toMatch(/^application\/rtf/);
    expect(rtf.headers['content-disposition']).toContain('DIARIO_001.RTF');
    const rtfBody = rtf.text ?? (rtf.body as Buffer).toString('ascii');
    expect(rtfBody.startsWith('{\\rtf1')).toBe(true);
    expect(createHash('sha256').update(rtfBody, 'ascii').digest('hex')).toBe(
      rtf.headers['x-content-sha256'],
    );
    expect(rtf.headers['x-book-sha256']).toBe(l1.body.hash);
    const repetida = await gen();
    expect(repetida.body.id).toBe(l1.body.id);

    const integro = await api()
      .get(`/contabilidad/libros/${l1.body.id}/integridad`)
      .expect(200);
    expect(integro.body).toMatchObject({
      integro: true,
      hashActual: l1.body.hash,
    });

    // El mayor cambia: la edición deja de ser íntegra y otra la sustituye.
    await asiento('2026-05-04', 1);
    const cambiado = await api()
      .get(`/contabilidad/libros/${l1.body.id}/integridad`)
      .expect(200);
    expect(cambiado.body.integro).toBe(false);
    problema(
      await api().get(
        `/contabilidad/libros/${l1.body.id}/exportar?formato=txt`,
      ),
      'OFFICIAL_BOOK_STALE',
      409,
    );
    const l2 = await api()
      .post('/contabilidad/libros')
      .set('Idempotency-Key', clave())
      .send({ ejercicio: 2026, libro: 'diario' })
      .expect(201);
    expect(l2.body).toMatchObject({ edicion: 2, asientos: 3 });
    expect(l2.body.hash).not.toBe(l1.body.hash);
    expect(
      (await api().get(`/contabilidad/libros/${l1.body.id}`).expect(200)).body
        .estado,
    ).toBe('sustituido');

    const mayor = await api()
      .post('/contabilidad/libros')
      .set('Idempotency-Key', clave())
      .send({ ejercicio: 2026, libro: 'sumas_saldos' })
      .expect(201);
    expect(mayor.body.edicion).toBe(1);
    const lista = await api()
      .get('/contabilidad/libros?ejercicio=2026&libro=diario')
      .expect(200);
    expect((lista.body as { edicion: number }[]).map((l) => l.edicion)).toEqual(
      [2, 1],
    );

    problema(
      await api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2026, libro: 'inventarios_cuentas_anuales' }),
      'OFFICIAL_BOOK_UNSUPPORTED',
      422,
    );
    problema(
      await api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2026, libro: 'diario', oficial: true }),
      'FISCAL_YEAR_OPEN',
      409,
    );
    problema(
      await api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2027, libro: 'diario' }),
      'OFFICIAL_BOOK_EMPTY',
      422,
    );

    // Presentación: If-Match obligatorio y entero positivo; un libro en sombra no se presenta.
    const estado = (
      id: string,
      body: Record<string, unknown>,
      version?: string,
    ) => {
      const r = api()
        .post(`/contabilidad/libros/${id}/estado`)
        .set('Idempotency-Key', clave());
      return (version === undefined ? r : r.set('If-Match', version)).send(
        body,
      );
    };
    expect((await estado(l2.body.id, { estado: 'presentado' })).status).toBe(
      428,
    );
    expect(
      (await estado(l2.body.id, { estado: 'presentado' }, '"0"')).status,
    ).toBe(400);
    problema(
      await estado(l2.body.id, { estado: 'presentado' }, '"9"'),
      'VERSION_CONFLICT',
      412,
    );
    problema(
      await estado(l2.body.id, { estado: 'presentado' }, '"1"'),
      'OFFICIAL_BOOK_NOT_OFFICIAL',
      422,
    );

    const auditoria = await getDb()
      .select({ accion: auditLog.action, antes: auditLog.oldData })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityType, 'official_book'),
        ),
      );
    // 3 creaciones y 1 sustitución, con el estado anterior real.
    expect(auditoria.filter((x) => x.accion === 'create')).toHaveLength(3);
    const sustitucion = auditoria.filter((x) => x.accion === 'update');
    expect(sustitucion).toHaveLength(1);
    expect(sustitucion[0].antes).toMatchObject({ estado: 'generado' });
  });

  it('legaliza un libro oficial de un ejercicio cerrado y no presenta uno obsoleto', async () => {
    await asiento('2024-03-01', 100);
    const estado = (
      id: string,
      body: Record<string, unknown>,
      version: string,
    ) =>
      api()
        .post(`/contabilidad/libros/${id}/estado`)
        .set('Idempotency-Key', clave())
        .set('If-Match', version)
        .send(body);
    const generar = () =>
      api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2024, libro: 'diario', oficial: true });

    const c24 = await api()
      .post('/contabilidad/ejercicios/2024/cerrar')
      .expect(200);
    const l1 = await generar().expect(201);
    expect(l1.body).toMatchObject({ oficial: true, estado: 'generado' });

    // Cierre revertido después de generar: no se presenta (409).
    await api()
      .post('/contabilidad/ejercicios/2024/revertir')
      .set('If-Match', `"${c24.body.version}"`)
      .send({ motivo: 'Ajuste de auditoría' })
      .expect(200);
    problema(
      await estado(l1.body.id, { estado: 'presentado' }, '"1"'),
      'FISCAL_YEAR_OPEN',
      409,
    );

    // Vuelto a cerrar, el mayor ya no es el de la edición: obsoleta (409).
    await api().post('/contabilidad/ejercicios/2024/cerrar').expect(200);
    problema(
      await estado(l1.body.id, { estado: 'presentado' }, '"1"'),
      'OFFICIAL_BOOK_STALE',
      409,
    );

    const l2 = await generar().expect(201);
    expect(l2.body.edicion).toBe(2);
    const pres = await estado(
      l2.body.id,
      { estado: 'presentado', referenciaRegistro: 'ENT-1' },
      '"1"',
    );
    expect(pres.status).toBe(200);
    expect(pres.body).toMatchObject({
      estado: 'presentado',
      version: 2,
      referenciaRegistro: 'ENT-1',
    });
    problema(
      await estado(l2.body.id, { estado: 'legalizado' }, '"2"'),
      'OFFICIAL_BOOK_REGISTRY_REFERENCE_REQUIRED',
      422,
    );
    const leg = await estado(
      l2.body.id,
      { estado: 'legalizado', referenciaRegistro: 'LEG-1' },
      '"2"',
    );
    expect(leg.status).toBe(200);
    expect(leg.body).toMatchObject({ estado: 'legalizado', version: 3 });
    expect(leg.body.legalizadoEn).toBeTruthy();
    problema(
      await estado(l2.body.id, { estado: 'rechazado' }, '"3"'),
      'INVALID_TRANSITION',
      409,
    );
    problema(await generar(), 'OFFICIAL_BOOK_ALREADY_PRESENTED', 409);

    const auditoria = await getDb()
      .select({ accion: auditLog.action })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityType, 'official_book'),
        ),
      );
    // 2 ediciones; sustitución de la primera, presentación y legalización.
    expect(auditoria.filter((x) => x.accion === 'create')).toHaveLength(2);
    expect(auditoria.filter((x) => x.accion === 'update')).toHaveLength(3);
  });

  it('exporta más de un lote de apuntes sin alterar las huellas', async () => {
    const lineas = Array.from({ length: 500 }, (_, i) =>
      i < 250 ? { cuenta: '6210', debe: 1 } : { cuenta: '5720', haber: 1 },
    );
    await api()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-07-01',
        concepto: 'Lote grande anonimizado',
        lineas,
      })
      .expect(201);
    await asiento('2026-07-02', 1);
    for (const tipo of ['diario', 'mayor', 'sumas_saldos'] as const) {
      const libro = await api()
        .post('/contabilidad/libros')
        .set('Idempotency-Key', clave())
        .send({ ejercicio: 2026, libro: tipo })
        .expect(201);
      const fichero = await api()
        .get(`/contabilidad/libros/${libro.body.id}/exportar?formato=txt`)
        .expect(200);
      expect(createHash('sha256').update(fichero.text).digest('hex')).toBe(
        libro.body.hash,
      );
      expect(fichero.text).toContain('T|25100|25100');
      if (tipo === 'diario')
        expect(fichero.text).toContain('L|2|2|5720|0|100|');
    }
  });

  it('aplica RBAC y aislamiento por empresa', async () => {
    await asiento('2026-06-01');
    const libro = await api()
      .post('/contabilidad/libros')
      .set('Idempotency-Key', clave())
      .send({ ejercicio: 2026, libro: 'diario' })
      .expect(201);

    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    await api(lector).get('/contabilidad/saldos?ejercicio=2026').expect(200);
    await api(lector).get(`/contabilidad/libros/${libro.body.id}`).expect(200);
    await api(lector)
      .get(`/contabilidad/libros/${libro.body.id}/exportar?formato=txt`)
      .expect(200);
    expect(
      (
        await api(lector)
          .post('/contabilidad/libros')
          .set('Idempotency-Key', clave())
          .send({ ejercicio: 2026, libro: 'diario' })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(lector)
          .post('/contabilidad/saldos/verificar')
          .send({ ejercicio: 2026 })
      ).status,
    ).toBe(403);

    const obra = (await createObraUser(app, admin, [])).tokens.accessToken;
    expect((await api(obra).get('/contabilidad/libros')).status).toBe(403);
    expect(
      (
        await api(obra).get(
          `/contabilidad/libros/${libro.body.id}/exportar?formato=txt`,
        )
      ).status,
    ).toBe(403);
    expect(
      (await api(obra).get('/contabilidad/correlatividad?ejercicio=2026'))
        .status,
    ).toBe(403);

    problema(
      await api().get('/contabilidad/correlatividad?ejercicio=1999'),
      'VALIDATION_ERROR',
      400,
    );

    const otra = await otraEmpresa();
    problema(
      await api(otra.token).get(`/contabilidad/libros/${libro.body.id}`),
      'OFFICIAL_BOOK_NOT_FOUND',
      404,
    );
    problema(
      await api(otra.token).get(
        `/contabilidad/libros/${libro.body.id}/exportar?formato=txt`,
      ),
      'OFFICIAL_BOOK_NOT_FOUND',
      404,
    );
    expect(
      (await api(otra.token).get('/contabilidad/libros').expect(200)).body,
    ).toEqual([]);
    expect(
      (
        await api(otra.token)
          .get('/contabilidad/saldos?ejercicio=2026')
          .expect(200)
      ).body,
    ).toEqual([]);
    const corr = await api(otra.token)
      .get('/contabilidad/correlatividad?ejercicio=2026')
      .expect(200);
    expect(corr.body).toMatchObject({ asientos: 0, correlativa: true });
  });
});
