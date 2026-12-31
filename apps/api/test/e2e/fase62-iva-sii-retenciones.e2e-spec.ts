import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  getDb,
  invoiceLines,
  invoices,
  journalEntries,
  registrosFiscales,
  taxRegimes,
  taxReturns,
  users,
} from '@erp/db';
import { centsToNumeric, toCents } from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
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

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
}
const motivo = 'Motivo sintético de prueba';
const regimenBase = {
  regimen: 'pyme',
  sii: false,
  prorrataBps: 10_000,
  umbralGranEmpresaCentimos: '500000000',
  umbral347Centimos: '300000',
  siiDiasHabiles: 4,
  siiDiaTope: 15,
  norma: 'Norma sintética de prueba',
};
type Op = { token?: string; version?: number; clave?: string };

describe('Fase 62 · IVA, SII y retenciones', () => {
  let app: INestApplication;
  let admin: string, gerente: string, companyId: string;
  let cliente: string, proveedor: string;
  let serie = 0;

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
  const regimen = (d: object = {}, op: Op = {}, ejercicio = 2025) =>
    escribir('put', `regimen/${ejercicio}`, { ...regimenBase, ...d }, op);

  /** Factura sintética aprobada, insertada en BD (la compra exige albarán). */
  async function factura(
    kind: 'compra' | 'venta',
    issueDate: string,
    lineas: [base: string, tipo: string][],
    d: Partial<typeof invoices.$inferInsert> = {},
  ) {
    const base = lineas.reduce((s, [b]) => s + toCents(b), 0n);
    const iva = d.isp
      ? 0n
      : lineas.reduce((s, [b, t]) => s + (toCents(b) * BigInt(t)) / 100n, 0n);
    const [f] = await getDb()
      .insert(invoices)
      .values({
        companyId,
        kind,
        status: 'aprobada',
        contactId: kind === 'venta' ? cliente : proveedor,
        invoiceNumber: `S-${++serie}`,
        issueDate,
        baseAmount: centsToNumeric(base),
        vatAmount: centsToNumeric(iva),
        totalAmount: centsToNumeric(base + iva),
        ...d,
      })
      .returning();
    await getDb()
      .insert(invoiceLines)
      .values(
        lineas.map(([baseAmount, vatPct], i) => ({
          invoiceId: f.id,
          description: 'Línea sintética',
          baseAmount,
          vatPct,
          sortOrder: i,
        })),
      );
    return f;
  }
  const contabilizar = () =>
    authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
  const modelo = async (m: string, p: string, q = '') =>
    (await leer(`modelos/${m}/${p}${q}`).expect(200)).body;
  async function cerrar(m: string, p: string, d: object = {}, q = '') {
    const { huella } = await modelo(m, p, q);
    return escribir('post', `modelos/${m}/${p}/cerrar`, { huella, ...d });
  }
  const presentar = (m: string, p: string, version: number, op: Op = {}) =>
    escribir(
      'post',
      `modelos/${m}/${p}/presentado`,
      { justificante: 'JUST-SINTETICO', fecha: '2026-02-02' },
      { token: gerente, version, ...op },
    );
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
    cliente = (
      await createContact(app, admin, {
        legalName: 'Cliente sintético SL',
        taxId: 'B12345674',
      })
    ).id;
    proveedor = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Proveedor sintético SL',
        taxId: 'A58818501',
      })
    ).id;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('régimen: crea, exige versión, idempotencia, roles y ámbito de empresa', async () => {
    problema(await leer('regimen/2025'), 404, 'TAX_REGIME_NOT_FOUND');
    problema(await leer('modelos/303/2025-T1'), 422, 'TAX_REGIME_REQUIRED');
    problema(
      await authed(app, admin).put('/fiscal/regimen/2025').send(regimenBase),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const clave = randomUUID();
    const r = await regimen(
      { volumenAnteriorCentimos: '500000001' },
      { clave },
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      version: 1,
      periodicidadIva: 'trimestral',
      periodicidadRetenciones: 'trimestral',
      regimenPorVolumen: 'gran_empresa',
    });
    expect(
      (await regimen({ volumenAnteriorCentimos: '500000001' }, { clave })).body,
    ).toEqual(r.body);
    problema(await regimen({}, { clave }), 409, 'IDEMPOTENCY_KEY_REUSED');
    problema(await regimen(), 428, 'PRECONDITION_REQUIRED');
    problema(await regimen({}, { version: 9 }), 409, 'VERSION_CONFLICT');
    problema(
      await regimen({ norma: '' }, { version: 1 }),
      400,
      'VALIDATION_ERROR',
    );
    const b = await regimen({ sii: true }, { version: 1 });
    expect(b.body).toMatchObject({
      version: 2,
      periodicidadIva: 'mensual',
      periodicidadRetenciones: 'trimestral',
    });

    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    await leer('regimen/2025', lector).expect(200);
    expect((await regimen({}, { token: lector, version: 2 })).status).toBe(403);
    const obra = await createProject(app, admin);
    const { tokens } = await createObraUser(app, admin, [obra.id]);
    expect((await leer('regimen/2025', tokens.accessToken)).status).toBe(403);
    expect(
      await getDb()
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityType, 'tax_regime')),
    ).toHaveLength(2);
  });

  it('303: del libro al asiento, cuadra con el mayor, se presenta, se paga y encadena', async () => {
    await regimen({ compensacionInicialCentimos: '10000' }).expect(200);
    await factura('venta', '2025-01-15', [
      ['1000.00', '21'],
      ['1000.00', '10'],
      ['1000.00', '4'],
    ]);
    await factura('venta', '2025-02-10', [['5000.00', '21']], {
      isp: true,
      retentionPct: '5.00',
      retentionAmount: '250.00',
    });
    await factura('compra', '2025-03-01', [['500.00', '21']]);
    await factura('compra', '2025-03-02', [['2000.00', '21']], { isp: true });
    // Fuera: borrador, anulada y otro trimestre.
    await factura('venta', '2025-01-20', [['999.00', '21']], {
      status: 'borrador',
    });
    await factura('venta', '2025-01-21', [['999.00', '21']], {
      status: 'anulada',
    });
    await factura('venta', '2025-04-01', [['100.00', '21']]);

    const libros = (await leer('iva/libros?periodo=2025-T1').expect(200)).body;
    expect(libros.totales).toEqual({
      expedidas: {
        facturas: 2,
        baseCentimos: '800000',
        cuotaCentimos: '35000',
        autoliquidadaCentimos: '0',
      },
      recibidas: {
        facturas: 2,
        baseCentimos: '250000',
        cuotaCentimos: '10500',
        autoliquidadaCentimos: '42000',
      },
    });

    const antes = await modelo('303', '2025-T1');
    expect(antes.borrador).toMatchObject({
      avisos: [],
      datos: {
        devengado: { totalCentimos: '77000' },
        deducible: { totalCentimos: '52500' },
        resultadoPrevioCentimos: '24500',
        compensacion: { aplicadaCentimos: '10000', siguienteCentimos: '0' },
        resultado: { ingresarCentimos: '14500' },
        informativas: { ispEmitidas: '500000' },
      },
    });
    // No se empieza por el T2 dejando sin declarar facturas del T1.
    problema(await cerrar('303', '2025-T2'), 409, 'TAX_PERIOD_NOT_CLOSED');
    // Sin contabilizar, los libros no cuadran con 472 y 477.
    const url = 'modelos/303/2025-T1/cerrar';
    problema(
      await escribir('post', url, { huella: antes.huella }),
      409,
      'TAX_LEDGER_MISMATCH',
    );
    await contabilizar();
    problema(
      await escribir('post', url, { huella: 'a'.repeat(64) }),
      409,
      'TAX_DRAFT_STALE',
    );

    const clave = randomUUID();
    const c = await escribir('post', url, { huella: antes.huella }, { clave });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({
      estado: 'revisado',
      version: 1,
      importeCentimos: '14500',
      huella: antes.huella,
    });
    expect(
      (await escribir('post', url, { huella: antes.huella }, { clave })).body,
    ).toEqual(c.body);
    expect(await lineasAsiento(c.body.asientoLiquidacionId)).toEqual({
      '4770': '350.00',
      '4720': '-105.00',
      '4700': '-100.00',
      '4750': '-145.00',
    });
    problema(
      await escribir('post', url, { huella: antes.huella }),
      409,
      'TAX_RETURN_ALREADY_CLOSED',
    );
    // Contenido congelado y verificable.
    const congelada = (await leer(`declaraciones/${c.body.id}`).expect(200))
      .body;
    expect(
      createHash('sha256').update(congelada.contenido, 'utf8').digest('hex'),
    ).toBe(c.body.huella);

    problema(
      await escribir('post', 'modelos/303/2025-T1/presentado', {
        justificante: 'JUST',
        fecha: '2026-02-02',
      }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await presentar('303', '2025-T1', 1, { token: admin }),
      403,
      'SOD_CONFLICT',
    );
    problema(await presentar('303', '2025-T1', 7), 409, 'VERSION_CONFLICT');
    problema(
      await presentar('303', '2025-T2', 1),
      409,
      'TAX_PERIOD_NOT_CLOSED',
    );
    const f = await presentar('303', '2025-T1', 1);
    expect(f.body).toMatchObject({ estado: 'presentado', version: 2 });
    problema(
      await presentar('303', '2025-T1', 2),
      409,
      'TAX_RETURN_ALREADY_FILED',
    );
    problema(await cerrar('303', '2025-T1'), 409, 'TAX_RETURN_ALREADY_FILED');
    // Inmutable también por SQL directo.
    await expect(
      getDb()
        .update(taxReturns)
        .set({ receipt: 'OTRO' })
        .where(eq(taxReturns.id, c.body.id)),
    ).rejects.toThrow();

    const pago = { fecha: '2025-04-20', cuenta: '5720' };
    const pagada = await escribir('post', 'modelos/303/2025-T1/pago', pago, {
      version: 2,
    });
    expect(await lineasAsiento(pagada.body.asientoPagoId)).toEqual({
      '4750': '145.00',
      '5720': '-145.00',
    });
    problema(
      await escribir('post', 'modelos/303/2025-T1/pago', pago, { version: 3 }),
      409,
      'TAX_RETURN_ALREADY_PAID',
    );

    // Saldo inicial de 4700 sin asiento de apertura: es la única diferencia.
    const con = (await leer('conciliacion?periodo=2025-T1').expect(200)).body;
    expect(
      Object.fromEntries(
        con.filas.map((x: { cuenta: string; diferenciaCentimos: string }) => [
          x.cuenta,
          x.diferenciaCentimos,
        ]),
      ),
    ).toEqual({
      '472': '0',
      '477': '0',
      '4700': '-10000',
      '4750': '0',
      '4751': '0',
    });
    // El T3 no se cierra saltándose el T2.
    problema(await cerrar('303', '2025-T3'), 409, 'TAX_PERIOD_NOT_CLOSED');
    expect((await cerrar('303', '2025-T2')).body).toMatchObject({
      estado: 'revisado',
      importeCentimos: '2100',
    });
  });

  it('el 303 cerrado bloquea facturas y datos fiscales; reabrir y rectificar los liberan', async () => {
    await regimen().expect(200);
    const base = await factura('venta', '2025-01-15', [['1000.00', '21']]);
    await contabilizar();
    const c = await cerrar('303', '2025-T1');
    expect(c.status).toBe(201);

    const alta = (issueDate: string) =>
      authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cliente,
          invoiceNumber: `API-${++serie}`,
          issueDate,
          lines: [{ description: 'Línea', baseAmount: 100, vatPct: 21 }],
        })
        .expect(201);
    const aprobar = (id: string) =>
      authed(app, admin).post(`/invoices/${id}/aprobar`).send({});
    const tardia = (await alta('2025-03-20')).body.id as string;
    problema(await aprobar(tardia), 409, 'TAX_PERIOD_CLOSED');
    // El bloqueo está en la base de datos: ninguna vía lo evita.
    for (const cambio of [
      { status: 'anulada' as const },
      { issueDate: '2025-06-01' },
    ])
      await expect(
        getDb().update(invoices).set(cambio).where(eq(invoices.id, base.id)),
      ).rejects.toThrow();
    await getDb()
      .update(invoices)
      .set({ status: 'pagada' })
      .where(eq(invoices.id, base.id));
    problema(
      await escribir('put', `facturas/${base.id}`, {
        tratamiento: 'sujeto',
        fechaOperacion: '2025-05-01',
      }),
      409,
      'TAX_PERIOD_CLOSED',
    );
    // Una recibida de marzo registrada en abril entra en el T2.
    const compra = await factura('compra', '2025-03-28', [['300.00', '21']], {
      status: 'borrador',
    });
    const datos = { tratamiento: 'sujeto', fechaRegistro: '2025-04-03' };
    const g = await escribir('put', `facturas/${compra.id}`, datos);
    expect(g.body).toMatchObject({ fechaIva: '2025-04-03', version: 1 });
    problema(
      await escribir('put', `facturas/${compra.id}`, datos),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        'put',
        `facturas/${compra.id}`,
        { ...datos, tratamiento: 'isp' },
        { version: 1 },
      ),
      422,
      'TAX_TREATMENT_INVALID',
    );
    await getDb()
      .update(invoices)
      .set({ status: 'aprobada' })
      .where(eq(invoices.id, compra.id));

    // Reabrir un modelo solo revisado revierte su asiento.
    const reabrir = (version?: number) =>
      escribir('post', 'modelos/303/2025-T1/reabrir', { motivo }, { version });
    problema(await reabrir(), 428, 'PRECONDITION_REQUIRED');
    expect((await reabrir(1)).body).toMatchObject({
      estado: 'borrador',
      version: 2,
      asientoLiquidacionId: null,
      huella: null,
    });
    const [original] = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, c.body.asientoLiquidacionId));
    expect(original.status).toBe('anulado');
    await aprobar(tardia).expect((r) => expect(r.status).toBeLessThan(300));
    await contabilizar();
    // La recibida de marzo está en el mayor del T1 y se deduce en el T2.
    const explicado = { motivoDescuadre: 'Recibida registrada en abril' };
    const c2 = await cerrar('303', '2025-T1', explicado);
    expect(c2.body).toMatchObject({ version: 3, importeCentimos: '23100' });
    await presentar('303', '2025-T1', 3).expect(201);

    // Una presentada no se toca: nace la secuencia 2 y solo lleva diferencias.
    const r = await reabrir(4);
    expect(r.body).toMatchObject({
      secuencia: 2,
      rectificaId: c2.body.id,
      estado: 'borrador',
      version: 1,
    });
    problema(await cerrar('303', '2025-T2'), 409, 'TAX_PERIOD_NOT_CLOSED');
    await factura('venta', '2025-03-31', [['200.00', '21']]);
    await contabilizar();
    const c3 = await cerrar('303', '2025-T1', explicado);
    expect(c3.body).toMatchObject({ secuencia: 2, importeCentimos: '4200' });
    expect(await lineasAsiento(c3.body.asientoLiquidacionId)).toEqual({
      '4770': '42.00',
      '4750': '-42.00',
    });
    await presentar('303', '2025-T1', 2).expect(201);
    // La original sigue pendiente de pago: se paga primero y por lo suyo.
    const pago = { fecha: '2026-03-01', cuenta: '5720' };
    const url = 'modelos/303/2025-T1/pago';
    const p1 = await escribir('post', url, pago, { version: 4 });
    expect((await lineasAsiento(p1.body.asientoPagoId))['4750']).toBe('231.00');
    const p2 = await escribir('post', url, pago, { version: 3 });
    expect((await lineasAsiento(p2.body.asientoPagoId))['4750']).toBe('42.00');
  });

  it('cuatro trimestres suman el 390; devolución, 347 y cambio de régimen a mitad', async () => {
    const v1 = (await regimen().expect(200)).body.version as number;
    await factura('venta', '2025-02-01', [['2000.00', '21']]);
    await factura('compra', '2025-05-01', [['1500.00', '10']]);
    const original = await factura('venta', '2025-08-01', [['1000.00', '21']], {
      status: 'rectificada',
    });
    await factura('venta', '2025-11-01', [['-1000.00', '21']], {
      rectifiesInvoiceId: original.id,
      rectificationKind: 'total',
      rectificationReason: motivo,
      rectificationMotive: 'R4',
      rectificationType: 'S',
    });
    await factura('compra', '2025-12-01', [['3000.00', '21']], { isp: true });
    await contabilizar();

    // Un borrador calculado con otro régimen ya no se puede cerrar.
    const viejo = await modelo('303', '2025-T1');
    const v2 = (await regimen({ norma: 'Otra norma' }, { version: v1 })).body
      .version as number;
    problema(
      await escribir('post', 'modelos/303/2025-T1/cerrar', {
        huella: viejo.huella,
      }),
      409,
      'TAX_DRAFT_STALE',
    );
    problema(await cerrar('390', '2025'), 409, 'TAX_PERIOD_NOT_CLOSED');
    problema(await leer('modelos/303/2025-M01'), 422, 'TAX_PERIOD_INVALID');
    problema(
      await leer('modelos/303/2025-T1?devolucion=true'),
      422,
      'TAX_REFUND_NOT_ALLOWED',
    );
    for (const t of ['T1', 'T2', 'T3'])
      expect((await cerrar('303', `2025-${t}`)).status).toBe(201);
    const t4 = await cerrar(
      '303',
      '2025-T4',
      { devolucion: true },
      '?devolucion=true',
    );
    // −210 de la rectificativa; el T2 (−150) ya se compensó en el T3.
    expect(t4.body.importeCentimos).toBe('-21000');
    problema(
      await regimen({ norma: 'Otra norma', sii: true }, { version: v2 }),
      409,
      'TAX_REGIME_IN_USE',
    );
    const anual = await modelo('390', '2025');
    expect(anual.borrador).toMatchObject({
      avisos: [],
      datos: {
        devengado: {
          isp: { cuotaCentimos: '63000' },
          rectificaciones: { cuotaCentimos: '-21000' },
          totalCentimos: '105000',
        },
        deducible: { totalCentimos: '78000' },
        resultadoPrevioCentimos: '27000',
        ingresadoCentimos: '48000',
        devueltoCentimos: '21000',
        pendienteFinalCentimos: '0',
      },
    });
    expect((await cerrar('390', '2025')).status).toBe(201);
    const rev = await modelo('303', '2025-T4');
    problema(
      await escribir(
        'post',
        'modelos/303/2025-T4/reabrir',
        { motivo },
        { version: rev.declaraciones[0].version },
      ),
      409,
      'TAX_LATER_PERIOD_CLOSED',
    );
    const op = (await modelo('347', '2025')).borrador.datos.operaciones;
    expect(op).toMatchObject([
      {
        clave: 'A',
        terceroId: proveedor,
        nif: 'A58818501',
        totalCentimos: '465000',
        trimestresCentimos: ['0', '165000', '0', '300000'],
      },
    ]);
    expect(
      (await leer('conciliacion?periodo=2025-T4').expect(200)).body.cuadra,
    ).toBe(true);
  });

  it('rectificar un 303 que cambia el saldo a compensar exige rectificar los siguientes', async () => {
    await regimen().expect(200);
    await factura('compra', '2025-02-01', [['1000.00', '21']]);
    await factura('venta', '2025-05-01', [['3000.00', '21']]);
    await contabilizar();
    for (const t of ['T1', 'T2'])
      expect((await cerrar('303', `2025-${t}`)).status).toBe(201);
    await presentar('303', '2025-T1', 1).expect(201);
    await presentar('303', '2025-T2', 1).expect(201);
    const reabrir = (t: string, version: number) =>
      escribir(
        'post',
        `modelos/303/2025-${t}/reabrir`,
        { motivo },
        { version },
      ).expect(201);
    await reabrir('T1', 2);
    await factura('compra', '2025-03-01', [['500.00', '21']]);
    await contabilizar();
    problema(await cerrar('303', '2025-T1'), 409, 'TAX_LATER_PERIOD_CLOSED');
    await reabrir('T2', 2);
    expect((await cerrar('303', '2025-T1')).status).toBe(201);
    // El T2 aplica ahora 315 en vez de 210: 105 menos a ingresar.
    const t2 = await cerrar('303', '2025-T2');
    expect(t2.body.importeCentimos).toBe('-10500');
    expect(await lineasAsiento(t2.body.asientoLiquidacionId)).toEqual({
      '4700': '-105.00',
      '4750': '105.00',
    });
    expect(
      (await leer('conciliacion?periodo=2025-T2').expect(200)).body.cuadra,
    ).toBe(true);
  });

  it('retenciones: factura, nómina, 111, pago, 190 y bloqueo del periodo', async () => {
    await regimen().expect(200);
    const f = await factura('compra', '2025-02-05', [['1000.00', '21']]);
    const d = {
      modelo: '111',
      clave: 'profesional',
      fecha: '2025-02-05',
      facturaId: f.id,
      terceroId: proveedor,
      baseCentimos: '100000',
      retencionCentimos: '15000',
      referencia: 'Retención sintética',
    };
    problema(
      await escribir('post', 'retenciones', { ...d, terceroId: cliente }),
      422,
      'TAX_WITHHOLDING_INVALID',
    );
    problema(
      await escribir('post', 'retenciones', { ...d, baseCentimos: '100001' }),
      422,
      'TAX_WITHHOLDING_INVALID',
    );
    const r = await escribir('post', 'retenciones', d);
    expect(r.status).toBe(201);
    problema(
      await escribir('post', 'retenciones', d),
      409,
      'TAX_WITHHOLDING_EXISTS',
    );
    await escribir('post', 'retenciones', {
      modelo: '111',
      clave: 'trabajo',
      fecha: '2025-03-31',
      perceptores: 4,
      baseCentimos: '800000',
      retencionCentimos: '96000',
      referencia: 'Nóminas sintéticas',
    }).expect(201);
    expect((await modelo('111', '2025-T1')).borrador.datos).toMatchObject({
      grupos: [
        { clave: 'profesional', perceptores: 1, retencionCentimos: '15000' },
        { clave: 'trabajo', perceptores: 4, retencionCentimos: '96000' },
      ],
      ingresarCentimos: '111000',
    });
    // La 4751 se concilia con lo retenido, aunque nadie lo haya contabilizado.
    const fila = async () =>
      (await leer('conciliacion?periodo=2025-T1').expect(200)).body.filas.find(
        (x: { cuenta: string }) => x.cuenta === '4751',
      );
    expect((await fila()).diferenciaCentimos).toBe('111000');
    await authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha: '2025-03-31',
        concepto: 'Retenciones sintéticas',
        lineas: [
          { cuenta: '6400', debe: 1110, haber: 0 },
          { cuenta: '4751', debe: 0, haber: 1110 },
        ],
      })
      .expect(201);
    expect((await fila()).diferenciaCentimos).toBe('0');

    expect((await cerrar('111', '2025-T1')).body).toMatchObject({
      importeCentimos: '111000',
      asientoLiquidacionId: null,
    });
    problema(
      await escribir(
        'patch',
        `retenciones/${r.body.id}`,
        { motivo },
        { version: 1 },
      ),
      409,
      'TAX_PERIOD_CLOSED',
    );
    await presentar('111', '2025-T1', 1).expect(201);
    const p = await escribir(
      'post',
      'modelos/111/2025-T1/pago',
      { fecha: '2025-04-20', cuenta: '5720' },
      { version: 2 },
    );
    expect(await lineasAsiento(p.body.asientoPagoId)).toEqual({
      '4751': '1110.00',
      '5720': '-1110.00',
    });
    problema(await cerrar('190', '2025'), 409, 'TAX_PERIOD_NOT_CLOSED');
    for (const t of ['T2', 'T3', 'T4'])
      expect((await cerrar('111', `2025-${t}`)).status).toBe(201);
    const anual = await modelo('190', '2025');
    expect(anual.borrador).toMatchObject({
      avisos: ['nominas_sin_perceptor'],
      datos: {
        perceptores: [{ terceroId: proveedor, retencionCentimos: '15000' }],
        retencionCentimos: '111000',
        declaradoCentimos: '111000',
      },
    });
    expect((await cerrar('190', '2025')).status).toBe(201);
    // Con el 347 cerrado no se cambia qué facturas excluye.
    expect((await cerrar('347', '2025')).status).toBe(201);
    const otra = await factura('compra', '2025-06-05', [['9000.00', '21']]);
    problema(
      await escribir('post', 'retenciones', {
        ...d,
        facturaId: otra.id,
        fecha: '2026-01-10',
      }),
      409,
      'TAX_PERIOD_CLOSED',
    );
    await getDb()
      .update(invoices)
      .set({ status: 'anulada' })
      .where(eq(invoices.id, otra.id));
    // Con IRPF, la compra queda fuera del 347.
    expect((await modelo('347', '2025')).borrador.datos.operaciones).toEqual(
      [],
    );
  });

  it('SII: plazo, estados, cuadre y modelos que dejan de aplicarse', async () => {
    await regimen({
      sii: true,
      calendario: [
        { modelo: '303', periodo: '2025-M01', limite: '2025-02-28' },
      ],
    }).expect(200);
    const a = await factura('venta', '2025-01-10', [['1000.00', '21']]);
    const b = await factura('venta', '2025-01-13', [['500.00', '21']]);
    const registro = (
      f: typeof a,
      secuencia: number,
      remitidoAt: string,
      estado: string,
    ) =>
      getDb()
        .insert(registrosFiscales)
        .values({
          companyId,
          invoiceId: f.id,
          sistema: 'sii',
          libro: 'emitidas',
          tipoFactura: 'F1',
          secuencia,
          fechaHoraHuso: `${remitidoAt}+01:00`,
          nifEmisor: 'B12345674',
          fechaExpedicion: f.issueDate,
          base: f.baseAmount,
          cuota: f.vatAmount,
          importeTotal: f.totalAmount,
          estado,
          descripcionRespuesta: 'Respuesta sintética',
          remitidoAt: new Date(`${remitidoAt}+01:00`),
          respuestaAt: new Date(`${remitidoAt}+01:00`),
        });
    await registro(a, 1, '2025-01-16T10:00:00', 'aceptado');
    const sii = async () =>
      (await leer('sii/estado?periodo=2025-M01').expect(200)).body;
    let s = await sii();
    expect(s).toMatchObject({
      aplica: true,
      resumen: { aceptado: 1, sin_registrar: 1 },
      fueraDePlazo: 1,
      cuadre: {
        cuadra: false,
        emitidas: {
          libro: { cuotaCentimos: '31500' },
          sii: { cuotaCentimos: '21000' },
        },
      },
    });
    expect(s.facturas).toMatchObject([
      { limite: '2025-01-16', incidencia: null },
      { limite: '2025-01-17', incidencia: 'SII_DEADLINE_EXCEEDED' },
    ]);
    await registro(b, 2, '2025-01-20T10:00:00', 'rechazado');
    s = await sii();
    expect(s).toMatchObject({
      resumen: { aceptado: 1, rechazado: 1 },
      fueraDePlazo: 1,
      cuadre: { cuadra: false },
    });
    problema(await leer('modelos/390/2025'), 422, 'TAX_MODEL_NOT_APPLICABLE');
    problema(await leer('modelos/347/2025'), 422, 'TAX_MODEL_NOT_APPLICABLE');
    const cal = (await leer('calendario/2025').expect(200)).body.vencimientos;
    expect(cal).toHaveLength(12);
    expect(cal[0]).toMatchObject({
      modelo: '303',
      periodo: '2025-M01',
      estado: 'sin_preparar',
      vencido: true,
    });
    expect(cal[1].limite).toBeNull();
  });

  it('descuadre explicado, periodo abierto y errores que impiden cerrar', async () => {
    await regimen().expect(200);
    // Recibida en marzo, contabilizada en marzo y deducida en abril.
    const f = await factura('compra', '2025-03-28', [['100.00', '21']]);
    await escribir('put', `facturas/${f.id}`, {
      tratamiento: 'sujeto',
      fechaRegistro: '2025-04-03',
    }).expect(200);
    await contabilizar();
    const r = await cerrar('303', '2025-T1');
    problema(r, 409, 'TAX_LEDGER_MISMATCH');
    expect(r.body.filas[0]).toMatchObject({
      cuenta: '472',
      diferenciaCentimos: '2100',
    });
    expect(
      (await cerrar('303', '2025-T1', { motivoDescuadre: motivo })).body
        .motivoDescuadre,
    ).toBe(motivo);

    await regimen({}, {}, 2099).expect(200);
    problema(
      await escribir('post', 'modelos/303/2099-T1/cerrar', {
        huella: 'a'.repeat(64),
      }),
      422,
      'TAX_PERIOD_NOT_ENDED',
    );
    await factura('venta', '2025-05-01', [['100.00', '21']], {
      vatAmount: '20.00',
      totalAmount: '120.00',
    });
    problema(await cerrar('303', '2025-T2'), 422, 'TAX_BOOK_INCONSISTENT');
    expect((await leer('modelos/999/2025-T1')).status).toBe(400);
    expect((await leer('modelos/303/2025-T9')).status).toBe(400);
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    for (const accion of ['cerrar', 'presentado', 'reabrir', 'pago'])
      expect(
        (
          await escribir(
            'post',
            `modelos/303/2025-T1/${accion}`,
            {},
            { token: lector, version: 1 },
          )
        ).status,
      ).toBe(403);
  });

  it('un 349 cerrado antes que el 303 no se presenta con facturas cambiadas', async () => {
    await regimen().expect(200);
    const intra = async (fecha: string) => {
      const f = await factura('compra', fecha, [['1000.00', '21']], {
        isp: true,
      });
      await escribir('put', `facturas/${f.id}`, {
        tratamiento: 'intracomunitaria_bienes',
      }).expect(200);
      return f;
    };
    const f = await intra('2025-02-10');
    expect((await cerrar('349', '2025-T1')).status).toBe(201);
    // Sin plazo cargado también avisa de que falta presentarlo.
    const { alertas } = (await leer('alertas?ejercicio=2025').expect(200)).body;
    expect(
      alertas.find(
        (a: { codigo: string }) => a.codigo === 'pendiente_presentar',
      ).referencias,
    ).toEqual(['349 · 2025-T1']);
    problema(
      await escribir(
        'put',
        `facturas/${f.id}`,
        { tratamiento: 'isp' },
        { version: 1 },
      ),
      409,
      'TAX_PERIOD_CLOSED',
    );
    // Un alta nueva sí entra: el 303 sigue abierto.
    const nueva = await factura('compra', '2025-03-10', [['500.00', '21']], {
      isp: true,
    });
    await getDb().execute(sql`insert into invoice_tax_data
      (company_id, contact_id, invoice_id, treatment, created_by, updated_by)
      select company_id, contact_id, ${nueva.id}, treatment, created_by, updated_by
      from invoice_tax_data where invoice_id = ${f.id}`);
    problema(await presentar('349', '2025-T1', 1), 409, 'TAX_DRAFT_STALE');
    const r = await escribir(
      'post',
      'modelos/349/2025-T1/reabrir',
      { motivo },
      { version: 1 },
    );
    expect(r.body.estado).toBe('borrador');
    const c = await cerrar('349', '2025-T1');
    expect(c.status).toBe(201);
    // Cambiar solo los festivos no obliga a cerrarlo otra vez.
    await regimen({ festivos: ['2025-05-01'] }, { version: 1 }).expect(200);
    expect(
      (await presentar('349', '2025-T1', c.body.version)).body.estado,
    ).toBe('presentado');
  });

  it('avisa de una factura fechada antes del primer 303 del ERP', async () => {
    await regimen().expect(200);
    expect((await cerrar('303', '2025-T2')).status).toBe(201);
    expect((await modelo('303', '2025-T3')).borrador.avisos).toEqual([]);
    await factura('venta', '2025-02-10', [['100.00', '21']]);
    expect((await modelo('303', '2025-T3')).borrador.avisos).toEqual([
      'facturas_sin_declarar',
    ]);
  });

  it('un cierre simultáneo a un registro de factura no deja una factura fuera', async () => {
    await regimen().expect(200);
    await factura('venta', '2025-01-15', [['1000.00', '21']]);
    await contabilizar();
    const { huella } = await modelo('303', '2025-T1');
    let cierre: Response | undefined;
    await getDb().transaction(async (tx) => {
      await tx.insert(invoices).values({
        companyId,
        kind: 'venta',
        status: 'aprobada',
        contactId: cliente,
        invoiceNumber: 'CONC-1',
        issueDate: '2025-02-01',
        baseAmount: '1.00',
        vatAmount: '0.21',
        totalAmount: '1.21',
      });
      // Factura sin confirmar: el cierre no espera ni la ignora.
      cierre = await escribir('post', 'modelos/303/2025-T1/cerrar', { huella });
    });
    problema(cierre!, 409, 'TAX_PERIOD_BUSY');
    problema(
      await escribir('post', 'modelos/303/2025-T1/cerrar', { huella }),
      409,
      'TAX_DRAFT_STALE',
    );
    expect(
      await getDb()
        .select()
        .from(taxReturns)
        .where(
          and(
            eq(taxReturns.companyId, companyId),
            inArray(taxReturns.status, ['revisado', 'presentado']),
          ),
        ),
    ).toHaveLength(0);
  });

  it('aislamiento: otra empresa no ve ni toca nada', async () => {
    await regimen().expect(200);
    const f = await factura('venta', '2025-01-15', [['1000.00', '21']]);
    await contabilizar();
    const c = await cerrar('303', '2025-T1');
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
    problema(await leer('regimen/2025', token), 404, 'TAX_REGIME_NOT_FOUND');
    problema(await leer(`facturas/${f.id}`, token), 404, 'INVOICE_NOT_FOUND');
    problema(
      await leer(`declaraciones/${c.body.id}`, token),
      404,
      'TAX_RETURN_NOT_FOUND',
    );
    await regimen({}, { token }).expect(200);
    const ajeno = (await leer('modelos/303/2025-T1', token).expect(200)).body;
    expect(ajeno.declaraciones).toEqual([]);
    expect(ajeno.borrador.datos.devengado.totalCentimos).toBe('0');
    problema(
      await escribir(
        'post',
        'modelos/303/2025-T1/reabrir',
        { motivo },
        { token, version: 1 },
      ),
      409,
      'TAX_PERIOD_NOT_CLOSED',
    );
    expect(await getDb().select().from(taxRegimes)).toHaveLength(2);
  });
});
