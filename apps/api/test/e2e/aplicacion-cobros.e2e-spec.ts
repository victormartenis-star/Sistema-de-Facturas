import type { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  bankTransactions,
  companies,
  getDb,
  invoices,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  paymentMilestones,
  thirdPartyAdvances,
  users,
} from '@erp/db';
import {
  addDays,
  cobroRecibidoDtoSchema,
  facturaB2bDtoSchema,
  propuestaAplicacionDtoSchema,
  hoyMadrid,
  toCents,
  type CobroRecibidoDto,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  authed,
  createContact,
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

/** DNI válido y único (los contactos son únicos por NIF). */
function dni(): string {
  const n =
    Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 7), 16) % 1e8;
  return `${String(n).padStart(8, '0')}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
}

describe('Opción 1 · aplicación de cobros a vencimientos y facturas por obra', () => {
  let app: INestApplication;
  let admin: string;
  let lector: string;
  let obraToken: string;
  let companyId: string;
  let obraA: string;
  let obraB: string;
  let serie: string;
  let cuenta: string;
  const hoy = hoyMadrid();
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);

  async function cliente(): Promise<string> {
    return (
      await createContact(app, admin, {
        kind: 'cliente',
        legalName: `Cliente cobros ${u()}`,
        taxId: dni(),
      })
    ).id as string;
  }

  /** Factura B2B emitida (venta aprobada con un vencimiento) de 1 × precio + 21 %. */
  async function factura(
    contactId: string,
    precioDiezmilesimas: string,
    dias: number,
    obraId = obraA,
  ) {
    const b = await api()
      .post('/facturacion-b2b/facturas')
      .send({
        serieId: serie,
        contactId,
        fechaEmision: hoy,
        fechaVencimiento: addDays(hoy, dias),
        lineas: [
          {
            descripcion: 'Certificación de obra',
            cantidadMilesimas: '1000',
            precioDiezmilesimas,
            tipoIvaBp: 2100,
            projectId: obraId,
          },
        ],
      })
      .expect(201);
    const e = facturaB2bDtoSchema.parse(
      (
        await api()
          .post(`/facturacion-b2b/facturas/${b.body.id}/emitir`)
          .set('If-Match', String(b.body.version))
          .expect(200)
      ).body,
    );
    const [m] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, e.invoiceId!));
    return { invoiceId: e.invoiceId!, numero: e.numero!, vencimiento: m.id };
  }

  const vencimiento = async (id: string) => {
    const [m] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.id, id));
    return m;
  };

  function alta(body: Record<string, unknown>, token = admin, clave?: string) {
    const r = api(token).post('/aplicacion-cobros');
    if (clave) r.set('Idempotency-Key', clave);
    return r.send({ bankAccountId: cuenta, fecha: hoy, ...body });
  }

  async function borrador(body: Record<string, unknown>) {
    const r = await alta(body);
    expect(r.status).toBe(201);
    return cobroRecibidoDtoSchema.parse(r.body);
  }

  const accion = (
    c: { id: string; version: number },
    nombre: 'aplicar' | 'revertir' | 'anular',
    body: object = {},
    token = admin,
  ) =>
    api(token)
      .post(`/aplicacion-cobros/${c.id}/${nombre}`)
      .set('If-Match', `"${c.version}"`)
      .send(body);

  async function aplicado(c: CobroRecibidoDto) {
    const r = await accion(c, 'aplicar');
    expect(r.status).toBe(200);
    return cobroRecibidoDtoSchema.parse(r.body);
  }

  /** Líneas del asiento vivo de un origen: [{codigo, debe, haber}] en céntimos. */
  async function asiento(source: string, sourceId: string) {
    return getDb()
      .select({
        estado: journalEntries.status,
        codigo: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
      })
      .from(journalEntries)
      .innerJoin(
        journalEntryLines,
        eq(journalEntryLines.entryId, journalEntries.id),
      )
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(
        and(
          eq(journalEntries.source, source as never),
          eq(journalEntries.sourceId, sourceId),
        ),
      );
  }

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    obraA = (await createProject(app, admin)).id;
    obraB = (await createProject(app, admin)).id;
    obraToken = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    serie = (
      await api()
        .post('/facturacion-b2b/series')
        .send({ codigo: 'FC', nombre: 'Facturas cobros', prefijo: 'FC' })
        .expect(201)
    ).body.id;
    cuenta = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: 'Cuenta cobros' })
        .expect(201)
    ).body.id;
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    companyId = me.c;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) propone, aplica en BigInt parcial, total y con diferencia, y contabiliza', async () => {
    const c = await cliente();
    const f1 = await factura(c, '1000000', 30); // 100 € + 21 % = 12100
    const f2 = await factura(c, '2500000', 10); // 250 € + 21 % = 30250

    // Propuesta determinista: por antigüedad, o primero la factura citada.
    const p1 = propuestaAplicacionDtoSchema.parse(
      (
        await api()
          .get('/aplicacion-cobros/propuesta')
          .query({ contactId: c, importeCentimos: '40000' })
          .expect(200)
      ).body,
    );
    expect(p1.lineas.map((l) => [l.vencimientoId, l.importeCentimos])).toEqual([
      [f2.vencimiento, '30250'],
      [f1.vencimiento, '9750'],
    ]);
    expect(p1).toMatchObject({
      aplicadoCentimos: '40000',
      remanenteCentimos: '0',
    });
    const p2 = propuestaAplicacionDtoSchema.parse(
      (
        await api()
          .get('/aplicacion-cobros/propuesta')
          .query({
            contactId: c,
            importeCentimos: '50000',
            referencias: f1.numero,
          })
          .expect(200)
      ).body,
    );
    expect(p2.lineas.map((l) => l.importeCentimos)).toEqual(['12100', '30250']);
    expect(p2.remanenteCentimos).toBe('7650');

    // Cobro de 400,00 €: F1 total (120,00 + 1,00 de diferencia), F2 parcial 250,00, remanente 30,00.
    const b = await borrador({
      contactId: c,
      projectId: obraA,
      importeCentimos: '40000',
      referencia: 'TRF 400',
      asignaciones: [
        {
          vencimientoId: f1.vencimiento,
          importeCentimos: '12000',
          diferenciaCentimos: '100',
        },
        { vencimientoId: f2.vencimiento, importeCentimos: '25000' },
      ],
    });
    expect(b).toMatchObject({
      estado: 'borrador',
      aplicadoCentimos: '37000',
      diferenciaCentimos: '100',
      remanenteCentimos: '3000',
      version: 1,
    });
    expect(b.asignaciones.map((a) => a.pendienteRestanteCentimos)).toEqual([
      '0',
      '5250',
    ]);
    // El borrador no toca los vencimientos.
    expect(toCents((await vencimiento(f1.vencimiento)).settledAmount)).toBe(0n);

    const a = await aplicado(b);
    expect(a).toMatchObject({ estado: 'aplicado', version: 2 });
    expect(a.anticipoId).toBeTruthy();
    expect(a.asignaciones.map((x) => x.pendienteCentimos)).toEqual([
      '0',
      '5250',
    ]);

    const m1 = await vencimiento(f1.vencimiento);
    const m2 = await vencimiento(f2.vencimiento);
    expect([toCents(m1.settledAmount), m1.status]).toEqual([12100n, 'pagado']);
    expect(toCents(m2.settledAmount)).toBe(25000n);
    expect(m2.status).not.toBe('pagado');
    const [inv1] = await getDb()
      .select({ s: invoices.status })
      .from(invoices)
      .where(eq(invoices.id, f1.invoiceId));
    expect(inv1.s).toBe('pagada');

    // Ledger: cobro 5720 a 4300, diferencia 6260 a 4300, remanente 5720 a 4380.
    const cobro1 = await asiento('cobro', a.asignaciones[0].liquidacionId!);
    expect(cobro1).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigo: '5720', debe: '120.00' }),
        expect.objectContaining({ codigo: '4300', haber: '120.00' }),
      ]),
    );
    const dif = await asiento(
      'cobro',
      a.asignaciones[0].liquidacionDiferenciaId!,
    );
    expect(dif).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigo: '6260', debe: '1.00' }),
        expect.objectContaining({ codigo: '4300', haber: '1.00' }),
      ]),
    );
    const ant = await asiento('anticipo', a.anticipoId!);
    expect(ant).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigo: '5720', debe: '30.00' }),
        expect.objectContaining({ codigo: '4380', haber: '30.00' }),
      ]),
    );
    const [anticipo] = await getDb()
      .select()
      .from(thirdPartyAdvances)
      .where(eq(thirdPartyAdvances.id, a.anticipoId!));
    expect([anticipo.amount, anticipo.projectId, anticipo.status]).toEqual([
      '30.00',
      obraA,
      'vigente',
    ]);
    // Las liquidaciones del cobro no se anulan desde tesorería.
    problema(
      await api()
        .post(
          `/treasury/liquidaciones/${a.asignaciones[1].liquidacionId}/anular`,
        )
        .send({ motivo: 'Intento directo' }),
      'AR_AP_CLEARING_SETTLEMENT_LOCKED',
      409,
    );
  });

  it('(b) valida pendientes, tolerancias y obra, y revierte con contra-asientos', async () => {
    const c = await cliente();
    const f = await factura(c, '1000000', 15); // 12100
    const otra = await factura(c, '1000000', 20, obraB);
    const ajeno = await factura(await cliente(), '1000000', 20);
    const linea = (vencimientoId: string, importe: string, dif = '0') => ({
      vencimientoId,
      importeCentimos: importe,
      diferenciaCentimos: dif,
    });
    const casos: [Record<string, unknown>, string, number][] = [
      [
        {
          importeCentimos: '20000',
          asignaciones: [linea(f.vencimiento, '12101')],
        },
        'CASH_APP_LINE_EXCEEDS_DUE',
        422,
      ],
      [
        {
          importeCentimos: '10000',
          asignaciones: [linea(f.vencimiento, '10001')],
        },
        'CASH_APP_EXCEEDS_RECEIPT',
        422,
      ],
      [
        {
          importeCentimos: '20000',
          asignaciones: [linea(f.vencimiento, '11900', '122')],
        },
        'CASH_APP_DIFFERENCE_EXCEEDS_TOLERANCE',
        422,
      ],
      [
        {
          importeCentimos: '20000',
          asignaciones: [linea(ajeno.vencimiento, '100')],
        },
        'CASH_APP_DUE_OTHER_CONTACT',
        422,
      ],
      [
        {
          importeCentimos: '20000',
          projectId: obraA,
          asignaciones: [linea(otra.vencimiento, '100')],
        },
        'CASH_APP_DUE_OTHER_PROJECT',
        409,
      ],
      [
        {
          importeCentimos: '20000',
          asignaciones: [linea(randomUUID(), '100')],
        },
        'DUE_NOT_FOUND',
        404,
      ],
      [
        { importeCentimos: '20000', fecha: addDays(hoy, 1) },
        'CASH_APP_DATE_IN_FUTURE',
        422,
      ],
      [{ importeCentimos: '200.00' }, 'VALIDATION_ERROR', 400],
    ];
    for (const [body, codigo, status] of casos) {
      problema(await alta({ contactId: c, ...body }), codigo, status);
    }

    // Dos borradores sobre el mismo vencimiento: el segundo choca al aplicar.
    const b1 = await borrador({
      contactId: c,
      importeCentimos: '12100',
      asignaciones: [linea(f.vencimiento, '12100')],
    });
    const b2 = await borrador({
      contactId: c,
      importeCentimos: '5000',
      asignaciones: [linea(f.vencimiento, '5000')],
    });
    const a1 = await aplicado(b1);
    problema(await accion(b2, 'aplicar'), 'CASH_APP_DUE_SETTLED', 409);

    // Reversión: liquidaciones anuladas, pendiente restaurado y contra-asientos.
    problema(
      await accion(a1, 'revertir', { motivo: 'x' }),
      'VALIDATION_ERROR',
      400,
    );
    const r = await accion(a1, 'revertir', {
      motivo: 'Devolución del cliente',
    });
    expect(r.status).toBe(200);
    const rev = cobroRecibidoDtoSchema.parse(r.body);
    expect(rev).toMatchObject({
      estado: 'revertido',
      motivoReversion: 'Devolución del cliente',
      version: 3,
    });
    const m = await vencimiento(f.vencimiento);
    expect(toCents(m.settledAmount)).toBe(0n);
    const lineas = await asiento('cobro', a1.asignaciones[0].liquidacionId!);
    expect(lineas.every((l) => l.estado === 'anulado')).toBe(true);
    problema(
      await accion(rev, 'revertir', { motivo: 'Otra vez' }),
      'CASH_APP_NOT_APPLIED',
      409,
    );

    // Tras revertir, el segundo borrador ya puede aplicarse (parcial).
    const a2 = await aplicado(b2);
    expect(a2.asignaciones[0].pendienteCentimos).toBe('7100');

    // Remanente con anticipo ya aplicado: no se revierte.
    const b3 = await borrador({ contactId: c, importeCentimos: '1000' });
    const a3 = await aplicado(b3);
    await getDb()
      .update(thirdPartyAdvances)
      .set({ appliedAmount: '1.00' })
      .where(eq(thirdPartyAdvances.id, a3.anticipoId!));
    problema(
      await accion(a3, 'revertir', { motivo: 'Cobro duplicado' }),
      'CASH_APP_ADVANCE_APPLIED',
      409,
    );
    await getDb()
      .update(thirdPartyAdvances)
      .set({ appliedAmount: '0' })
      .where(eq(thirdPartyAdvances.id, a3.anticipoId!));
    const r3 = cobroRecibidoDtoSchema.parse(
      (await accion(a3, 'revertir', { motivo: 'Cobro duplicado' }).expect(200))
        .body,
    );
    expect(r3.estado).toBe('revertido');
    const [ant] = await getDb()
      .select({ s: thirdPartyAdvances.status })
      .from(thirdPartyAdvances)
      .where(eq(thirdPartyAdvances.id, a3.anticipoId!));
    expect(ant.s).toBe('anulado');
  });

  it('(c) exige If-Match, serializa la concurrencia y es idempotente', async () => {
    const c = await cliente();
    const f = await factura(c, '1000000', 30);
    const body = {
      contactId: c,
      importeCentimos: '6000',
      asignaciones: [{ vencimientoId: f.vencimiento, importeCentimos: '6000' }],
    };
    // Alta idempotente: misma clave y cuerpo → misma respuesta; otro cuerpo → 409.
    const clave = `cash-${u()}`;
    const r1 = await alta(body, admin, clave).expect(201);
    const r2 = await alta(body, admin, clave).expect(201);
    expect(r2.body.id).toBe(r1.body.id);
    problema(
      await alta({ ...body, importeCentimos: '6001' }, admin, clave),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    const b = cobroRecibidoDtoSchema.parse(r1.body);

    const ruta = `/aplicacion-cobros/${b.id}/aplicar`;
    problema(await api().post(ruta), 'PRECONDITION_REQUIRED', 428);
    problema(
      await api().post(ruta).set('If-Match', '0'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api().post(ruta).set('If-Match', '1.5'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api().post(ruta).set('If-Match', '7'),
      'VERSION_CONFLICT',
      412,
    );

    // Dos aplicaciones simultáneas con la misma versión: una gana y la otra 412.
    const [x, y] = await Promise.all([
      accion(b, 'aplicar'),
      accion(b, 'aplicar'),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 412]);
    expect(toCents((await vencimiento(f.vencimiento)).settledAmount)).toBe(
      6000n,
    );

    // Acción idempotente: repetir con la misma clave devuelve lo mismo sin duplicar.
    const b2 = await borrador({
      contactId: c,
      importeCentimos: '100',
      asignaciones: [{ vencimientoId: f.vencimiento, importeCentimos: '100' }],
    });
    const k = `cash-${u()}`;
    const p1 = await accion(b2, 'aplicar')
      .set('Idempotency-Key', k)
      .expect(200);
    const p2 = await accion(b2, 'aplicar')
      .set('Idempotency-Key', k)
      .expect(200);
    expect(p2.body).toEqual(p1.body);
    expect(toCents((await vencimiento(f.vencimiento)).settledAmount)).toBe(
      6100n,
    );

    // Anular solo borradores; un anulado no se aplica.
    const b3 = await borrador({ contactId: c, importeCentimos: '100' });
    const an = cobroRecibidoDtoSchema.parse(
      (await accion(b3, 'anular').expect(200)).body,
    );
    expect(an.estado).toBe('anulado');
    problema(await accion(an, 'aplicar'), 'CASH_APP_NOT_DRAFT', 409);
    problema(
      await accion(cobroRecibidoDtoSchema.parse(p1.body), 'anular'),
      'CASH_APP_NOT_DRAFT',
      409,
    );

    // Movimiento bancario: importe exacto de la misma cuenta y uno vivo por movimiento.
    const [mov] = await getDb()
      .insert(bankTransactions)
      .values({
        companyId,
        bankAccountId: cuenta,
        transactionDate: hoy,
        amount: '25.00',
        concept: `Abono ${u()}`,
      })
      .returning();
    problema(
      await alta({
        contactId: c,
        importeCentimos: '2600',
        bankTransactionId: mov.id,
      }),
      'CASH_APP_BANK_TX_MISMATCH',
      422,
    );
    await borrador({
      contactId: c,
      importeCentimos: '2500',
      bankTransactionId: mov.id,
    });
    problema(
      await alta({
        contactId: c,
        importeCentimos: '2500',
        bankTransactionId: mov.id,
      }),
      'CASH_APP_BANK_TX_IN_USE',
      409,
    );
  });

  it('(d) audita en la misma transacción, respeta roles y aísla empresas y obras', async () => {
    const c = await cliente();
    const f = await factura(c, '1000000', 30, obraB);
    const b = await borrador({
      contactId: c,
      importeCentimos: '500',
      asignaciones: [{ vencimientoId: f.vencimiento, importeCentimos: '500' }],
    });
    const a = await aplicado(b);

    const auditoria = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'cash_receipt'),
          eq(auditLog.entityId, a.id),
        ),
      );
    const acciones = auditoria.map(
      (x) => (x.meta as { accion?: string })?.accion,
    );
    expect(acciones).toEqual(expect.arrayContaining(['crear', 'aplicar']));
    const ap = auditoria.find(
      (x) => (x.meta as { accion?: string })?.accion === 'aplicar',
    );
    expect(ap?.oldData).toMatchObject({ estado: 'borrador', version: 1 });
    expect(ap?.newData).toMatchObject({ estado: 'aplicado', version: 2 });
    const liquidaciones = await getDb()
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'payment_settlement'),
          inArray(auditLog.entityId, [a.asignaciones[0].liquidacionId!]),
        ),
      );
    expect(liquidaciones).toHaveLength(1);
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);

    // Roles: lector lee pero no muta; el rol obra no entra.
    await api(lector).get(`/aplicacion-cobros/${a.id}`).expect(200);
    problema(
      await alta({ contactId: c, importeCentimos: '1' }, lector),
      'READ_ONLY_PROFILE',
      403,
    );
    problema(
      await accion(a, 'revertir', { motivo: 'Sin permiso' }, lector),
      'READ_ONLY_PROFILE',
      403,
    );
    expect((await api(obraToken).get('/aplicacion-cobros')).status).toBe(403);

    // Otra empresa: 404 sin filtrar recursos ajenos.
    const otraEmpresa = randomUUID();
    await getDb().insert(companies).values({
      id: otraEmpresa,
      name: 'Cobros · Otra',
      taxId: otraEmpresa,
      createdByCompanyId: otraEmpresa,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otraEmpresa,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Cobros',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    const intruso = signJwt(
      {
        sub: ajeno,
        companyId: otraEmpresa,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    problema(
      await api(intruso).get(`/aplicacion-cobros/${a.id}`),
      'CASH_APP_NOT_FOUND',
      404,
    );
    problema(
      await accion(a, 'revertir', { motivo: 'Intrusión' }, intruso),
      'CASH_APP_NOT_FOUND',
      404,
    );
    expect(
      (await api(intruso).get('/aplicacion-cobros').expect(200)).body,
    ).toEqual([]);
    problema(
      await alta(
        {
          contactId: c,
          importeCentimos: '100',
          asignaciones: [
            { vencimientoId: f.vencimiento, importeCentimos: '100' },
          ],
        },
        intruso,
      ),
      'CONTACT_NOT_FOUND',
      404,
    );
  });
  it('(e) concilia el abono Norma 43 al aplicar y lo libera al revertir', async () => {
    const c = await cliente();
    const f = await factura(c, '1000000', 30);
    const movimiento = async (importe: string) =>
      (
        await getDb()
          .insert(bankTransactions)
          .values({
            companyId,
            bankAccountId: cuenta,
            transactionDate: hoy,
            amount: importe,
            concept: `N43 ${u()}`,
          })
          .returning()
      )[0];
    const leer = async (id: string) =>
      (
        await getDb()
          .select()
          .from(bankTransactions)
          .where(eq(bankTransactions.id, id))
      )[0];

    const mov = await movimiento('70.00');
    const b = await borrador({
      contactId: c,
      importeCentimos: '7000',
      bankTransactionId: mov.id,
      asignaciones: [{ vencimientoId: f.vencimiento, importeCentimos: '7000' }],
    });
    expect((await leer(mov.id)).reconciliationKind).toBeNull();
    const a = await aplicado(b);
    const conciliado = await leer(mov.id);
    expect(conciliado.reconciliationKind).toBe('cobro_aplicado');
    expect(conciliado.reconciledAt).not.toBeNull();
    expect(conciliado.version).toBe(mov.version + 1);

    // La conciliación manual no lo toca: se deshace revirtiendo el cobro.
    problema(
      await api()
        .post(`/bank-reconciliation/transacciones/${mov.id}/desconciliacion`)
        .set('If-Match', String(conciliado.version))
        .send({}),
      'BANK_RECON_CASH_RECEIPT_LOCKED',
      409,
    );
    problema(
      await api()
        .post(`/bank-reconciliation/transacciones/${mov.id}/conciliacion`)
        .send({ tipo: 'cobro_aplicado', id: a.id }),
      'VALIDATION_ERROR',
      400,
    );
    await accion(a, 'revertir', { motivo: 'Abono mal identificado' }).expect(
      200,
    );
    const libre = await leer(mov.id);
    expect([libre.reconciliationKind, libre.reconciledAt]).toEqual([
      null,
      null,
    ]);
    // Tras revertir, el movimiento admite otro cobro.
    await borrador({
      contactId: c,
      importeCentimos: '7000',
      bankTransactionId: mov.id,
    });

    // Si alguien concilia el abono entre el alta y la aplicación: 409.
    const mov2 = await movimiento('10.00');
    const b2 = await borrador({
      contactId: c,
      importeCentimos: '1000',
      bankTransactionId: mov2.id,
    });
    await getDb()
      .update(bankTransactions)
      .set({ reconciliationKind: 'comision', reconciledAt: new Date() })
      .where(eq(bankTransactions.id, mov2.id));
    problema(await accion(b2, 'aplicar'), 'CASH_APP_BANK_TX_IN_USE', 409);
  });
});
