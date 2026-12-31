import { ConflictException, type INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  bankAccounts,
  bankTransactions,
  checks,
  companies,
  deliveryNotes,
  earlyPaymentOffers,
  getDb,
  idempotencyKeys,
  invoiceLines,
  invoiceLineCostCenterSplits,
  invoices,
  journalEntries,
  ledgerAccounts,
  ledgerBalancesMonthly,
  liquidityScenarios,
  paymentMilestones,
  paymentSettlements,
  paymentTermsAgreed,
  supplierPaymentHolds,
  users,
} from '@erp/db';
import { AuditService } from '../../src/audit/audit.service';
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

function problema(r: Response, status: number, errorCode: string) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ status, errorCode });
}
const raiz = '/analisis-financiero';
const ratios = raiz + '/ratios',
  periodos = raiz + '/periodos-medios',
  ciclo = raiz + '/ciclo-caja',
  mora = raiz + '/morosidad';
const pactos = raiz + '/pactos',
  escenarios = raiz + '/escenarios',
  ofertas = '/pronto-pago/ofertas',
  simular = '/pronto-pago/simular';
const fecha = '2026-03-31';
const condiciones = {
  fechaPago: '2026-01-30',
  descuentoBps: 200,
  costeFinanciacionBps: 500,
};
const escenario = {
  fecha,
  nombre: 'Escenario sintético',
  pmpObjetivoDias: 60,
  retrasoPmcDias: 15,
  liberarRetenciones: true,
};

describe('Fase 55 · liquidez, plazos y pronto pago', () => {
  let app: INestApplication;
  let admin: string, companyId: string, terceroId: string;
  const api = (token = admin) => authed(app, token);
  const get = (url: string, q: Record<string, unknown> = {}, token = admin) =>
    api(token)
      .get(url)
      .query({ fecha, ...q });
  const crear = (
    url: string,
    d: object,
    key: string = randomUUID(),
    token = admin,
  ) => api(token).post(url).set('Idempotency-Key', key).send(d);
  const pactar = (dias: number, vigenteDesde = '2026-01-01') => ({
    terceroId,
    vigenteDesde,
    dias,
    referencia: 'Contrato sintético',
  });

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    terceroId = (
      await createContact(app, admin, {
        kind: 'ambos',
        legalName: 'Tercero sintético',
      })
    ).id;
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await app.close();
  });

  async function centro(codigo: string, obraId?: string) {
    const r = await crear('/control-analitico/centros', {
      codigo,
      nombre: 'Centro ' + codigo,
      obraId,
    }).expect(201);
    return r.body.id as string;
  }
  async function documento(
    op: {
      contacto?: string;
      venta?: boolean;
      isp?: boolean;
      garantia?: boolean;
      emision?: string;
      vence?: string;
      entrega?: string;
      pendiente?: boolean;
      lineas?: { base: string; obra?: string; centro?: string }[];
    } = {},
  ) {
    const contactId = op.contacto ?? terceroId;
    const db = getDb();
    const [f] = await db
      .insert(invoices)
      .values({
        companyId,
        kind: op.venta ? 'venta' : 'compra',
        status: op.pendiente ? 'borrador' : 'aprobada',
        contactId,
        invoiceNumber: randomUUID(),
        issueDate: op.emision ?? '2026-01-01',
        baseAmount: '100.00',
        isp: op.isp ?? false,
        vatAmount: op.isp ? '0' : '21.00',
        totalAmount: op.isp ? '100.00' : '121.00',
        retentionAmount: op.garantia ? '10.00' : '0',
        retentionPct: op.garantia ? '10' : '0',
      })
      .returning();
    await db.insert(invoiceLines).values(
      (op.lineas ?? [{ base: '100.00' }]).map((l, i) => ({
        invoiceId: f.id,
        description: 'Concepto sintético',
        baseAmount: l.base,
        projectId: l.obra,
        costCenterId: l.centro,
        sortOrder: i,
      })),
    );
    if (op.entrega)
      await db.insert(deliveryNotes).values({
        companyId,
        contactId,
        noteNumber: randomUUID(),
        noteDate: op.entrega,
        amount: '100.00',
        status: 'facturado',
        invoiceId: f.id,
      });
    const direction = op.venta ? 'cobro' : 'pago';
    const [v] = await db
      .insert(paymentMilestones)
      .values({
        companyId,
        invoiceId: f.id,
        direction,
        dueDate: op.vence ?? '2026-03-01',
        amount: op.garantia ? (op.isp ? '90' : '111') : f.totalAmount,
      })
      .returning();
    const [g] = op.garantia
      ? await db
          .insert(paymentMilestones)
          .values({
            companyId,
            invoiceId: f.id,
            direction,
            dueDate: '2026-06-01',
            kind: 'retencion',
            amount: '10',
          })
          .returning()
      : [];
    return { id: f.id, v: v.id, g: g?.id };
  }
  async function pago(
    v: string,
    amount: string,
    settledOn: string,
    anulada?: string,
  ) {
    await getDb()
      .insert(paymentSettlements)
      .values({
        companyId,
        milestoneId: v,
        amount,
        settledOn,
        status: anulada ? 'anulada' : 'vigente',
        reversedAt: anulada ? new Date(anulada + 'T10:00:00Z') : null,
        reversalReason: anulada ? 'Reversión sintética' : null,
      });
  }
  async function asiento(dia: string, lineas: object[]) {
    return api()
      .post('/contabilidad/asientos')
      .send({ fecha: dia, concepto: 'Apunte sintético', lineas })
      .expect(201);
  }
  async function otraEmpresa(functionalCurrency = 'EUR') {
    const otra = randomUUID(),
      id = randomUUID(),
      email = id + '@example.invalid';
    await getDb().insert(companies).values({
      id: otra,
      name: 'Empresa de contraste',
      taxId: otra,
      functionalCurrency,
    });
    await getDb().insert(users).values({
      id,
      companyId: otra,
      email,
      fullName: 'Otra persona',
      role: 'admin',
      passwordHash: 'fixture',
    });
    const iat = Math.trunc(Date.now() / 1000);
    return signJwt(
      { sub: id, companyId: otra, email, role: 'admin', iat, exp: iat + 3600 },
      TEST_JWT_SECRET,
    );
  }

  it('combina saldos de meses completos y apuntes al día del corte, sin movimientos posteriores', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento('2026-01-02', [
      { cuenta: '5720', debe: 100 },
      { cuenta: '5200', haber: 100 },
    ]);
    await asiento('2026-02-14', [
      { cuenta: '3000', debe: 20 },
      { cuenta: '1000', haber: 20 },
    ]);
    await asiento('2026-02-15', [
      { cuenta: '5720', debe: 5 },
      { cuenta: '1000', haber: 5 },
    ]);
    await asiento('2026-02-16', [
      { cuenta: '5720', debe: 90 },
      { cuenta: '1000', haber: 90 },
    ]);
    const r = await get(ratios, {
      ejercicio: 2026,
      fecha: '2026-02-15',
    }).expect(200);
    expect(r.body).toMatchObject({
      cobertura: 'completa',
      descuadreCentimos: '0',
      coberturaDoceMeses: 'sin_base',
      liquidez: {
        liquidezGeneralBps: '12500',
        pruebaAcidaBps: '10500',
        tesoreriaBps: '10500',
        fondoManiobraCentimos: '2500',
        alertaLiquidez: false,
      },
      solvencia: { deudaFinancieraBrutaCentimos: '10000', dfnEbitdaBps: null },
    });
    expect(
      (await get(ratios).expect(200)).body.liquidez.fondoManiobraCentimos,
    ).toBe('11500');
    expect(
      (await api().get(ratios).query({ ejercicio: '2025' }).expect(200)).body
        .cobertura,
    ).toBe('sin_datos');
  });

  it('suma saldos mensuales y céntimos del corte por encima de int8 sin truncar', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento('2026-03-15', [
      { cuenta: '5720', debe: 1 },
      { cuenta: '5200', haber: 1 },
    ]);
    const max = 9223372036854775807n;
    for (const code of ['5720', '5200']) {
      const [cuenta] = await getDb()
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.code, code),
          ),
        );
      await getDb()
        .insert(ledgerBalancesMonthly)
        .values(
          [1, 2].map((month) => ({
            companyId,
            fiscalYear: 2026,
            month,
            accountId: cuenta.id,
            linesCount: 1,
            debitCents: code === '5720' ? max : 0n,
            creditCents: code === '5200' ? max : 0n,
          })),
        );
    }
    const r = await get(ratios, { fecha: '2026-03-15' }).expect(200);
    expect(r.body).toMatchObject({
      masas: { efectivoCentimos: (max * 2n + 100n).toString() },
      liquidez: { liquidezGeneralBps: '10000', fondoManiobraCentimos: '0' },
      descuadreCentimos: '0',
    });
  });

  it('conserva apertura y descarta periodo 13 y sus contra-asientos', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento('2025-01-03', [
      { cuenta: '5720', debe: 50 },
      { cuenta: '1000', haber: 50 },
    ]);
    await asiento('2025-02-02', [
      { cuenta: '6210', debe: 10 },
      { cuenta: '5720', haber: 10 },
    ]);
    const foto = async () =>
      (await api().get(ratios).query({ ejercicio: 2025 }).expect(200)).body;
    const anterior = await foto();
    const cierre = await api()
      .post('/contabilidad/ejercicios/2025/cerrar')
      .expect(200);
    expect(await foto()).toEqual(anterior);
    expect((await get(ratios).expect(200)).body.masas.efectivoCentimos).toBe(
      '4000',
    );
    await api()
      .post('/contabilidad/ejercicios/2025/revertir')
      .set('If-Match', String(cierre.body.version))
      .send({ motivo: 'Revisión sintética' })
      .expect(200);
    expect(await foto()).toEqual(anterior);
  });

  it('reconstruye parciales al corte en neto de IVA, ISP y garantías sin abrir el diario', async () => {
    const f = await documento();
    await pago(f.v, '60.50', '2026-01-11', '2026-04-04');
    await pago(f.v, '60.50', '2026-02-10', '2026-03-31');
    await pago(f.v, '60.50', '2026-04-10');
    const isp = await documento({ isp: true });
    await pago(isp.v, '100', '2026-02-10');
    const venta = await documento({ venta: true, garantia: true });
    await pago(venta.v, '111', '2026-01-11');
    await pago(venta.g!, '10', '2026-03-12');
    await documento({ pendiente: true });
    await documento({ emision: '2026-04-01' });
    const r = await get(ciclo).expect(200);
    expect(r.body).toMatchObject({
      pmcDias: '16',
      pmpDias: '30',
      metodo: 'transaccional',
      transaccional: {
        cobertura: 'completa',
        pmcSinRetenciones: { dias: '10' },
        isp: { pmp: { dias: '40' } },
        pmp: { importeCentimos: '15000' },
        pendientes: { proveedoresCentimos: '5000' },
      },
      detalle: { total: 5 },
      saldos: { pmpDias: '23', comprasCentimos: '20000' },
      pmpIcac: { cobertura: 'parcial', alertaLegal: null, pmpDias: null },
    });
    const alt = await get(periodos, {
      metodo: 'saldos',
      pagina: 2,
      limite: 2,
    }).expect(200);
    expect(alt.body.pmpDias).toBe('23');
    expect(alt.body.detalle.datos).toEqual(r.body.detalle.datos.slice(2, 4));
    expect(await getDb().select().from(journalEntries)).toHaveLength(0);
  });

  it('reconstruye el talón al emitir, compensar y devolver, sin anticipar caja', async () => {
    const venta = await documento({ venta: true });
    const [banco] = await getDb()
      .insert(bankAccounts)
      .values({ companyId, name: 'Banco sintético' })
      .returning();
    const plazo = {
      companyId,
      bankAccountId: banco.id,
      milestoneId: venta.v,
      amount: '121.00',
    };
    const [talon] = await getDb()
      .insert(checks)
      .values({
        ...plazo,
        direction: 'recibido',
        number: 'S-1',
        contactId: terceroId,
        issueDate: '2026-01-03',
        clearedOn: '2026-01-31',
        voidedOn: '2026-02-05',
        status: 'devuelto',
        reason: 'Devolución sintética',
      })
      .returning();
    await getDb()
      .insert(paymentSettlements)
      .values({
        ...plazo,
        checkId: talon.id,
        paymentInstrument: 'talon',
        settledOn: '2026-01-03',
        // El registro de la devolución precede a su fecha efectiva en el banco.
        status: 'anulada',
        reversedAt: new Date('2026-02-02T10:00:00Z'),
        reversalReason: 'Devolución sintética',
      });
    for (const [corte, estado, dias, pendiente] of [
      ['2026-01-02', 'pendiente', null, '10000'],
      ['2026-01-30', 'en_transito', null, '0'],
      ['2026-01-31', 'pagada', '30', '0'],
      ['2026-02-04', 'pagada', '30', '0'],
      ['2026-02-05', 'pendiente', null, '10000'],
    ]) {
      const r = await get(periodos, { fecha: corte }).expect(200);
      expect(r.body).toMatchObject({
        pmcDias: dias,
        transaccional: { pendientes: { clientesCentimos: pendiente } },
        detalle: {
          total: 1,
          datos: [
            { estado, fecha: estado === 'pagada' ? '2026-01-31' : corte },
          ],
        },
      });
    }
  });

  it('usa el importe liquidado en la moneda funcional y nunca suma la divisa del extracto', async () => {
    const venta = await documento({ venta: true });
    const [banco] = await getDb()
      .insert(bankAccounts)
      .values({ companyId, name: 'Banco sintético USD', currency: 'USD' })
      .returning();
    const [movimiento] = await getDb()
      .insert(bankTransactions)
      .values({
        companyId,
        bankAccountId: banco.id,
        concept: 'Cobro sintético',
        transactionDate: '2026-01-11',
        amount: '60.50',
        currency: 'USD',
        originalAmount: '72.60',
        exchangeRate: '1.200000',
      })
      .returning();
    await getDb().insert(paymentSettlements).values({
      companyId,
      bankAccountId: banco.id,
      bankTransactionId: movimiento.id,
      amount: '60.50',
      settledOn: movimiento.transactionDate,
      milestoneId: venta.v,
    });
    const r = await get(periodos).expect(200);
    expect(r.body).toMatchObject({
      moneda: 'EUR',
      pmcDias: '10',
      transaccional: {
        pmc: { importeCentimos: '5000' },
        pendientes: { clientesCentimos: '5000' },
      },
      detalle: {
        datos: [{ importeCentimos: '6050' }, { importeCentimos: '6050' }],
      },
    });
  });

  it('separa día 60, día 61, plazo vigente y vencimiento, con fecha de entrega acreditada', async () => {
    await crear(pactos, pactar(30)).expect(201);
    await crear(pactos, pactar(60, '2026-02-01')).expect(201);
    const f = await documento({ entrega: '2026-01-01', vence: '2026-01-15' });
    await pago(f.v, '60.50', '2026-02-01');
    const t = await get(mora, { fecha: '2026-03-02' }).expect(200);
    expect(t.body.detalle.datos[0]).toMatchObject({
      facturaId: f.id,
      dias: '60',
      supera60: false,
      superaPacto: true,
      alertaLegal: false,
    });
    const despues = await get(mora, { fecha: '2026-03-03' }).expect(200);
    expect(despues.body).toMatchObject({
      tramos: { d31_60: '6050' },
      proveedores: [
        { facturasMas60: 1, alertaLegal: true, pendienteCentimos: '6050' },
      ],
      pmpIcac: {
        pmpDias: '46',
        cobertura: 'completa',
        pagadas: { dias: '31', importeCentimos: '6050' },
        pendientes: { dias: '61', importeCentimos: '6050' },
      },
    });
    const saldo = await get(mora).expect(200);
    expect(saldo.body.tramos.d61_90).toBe('6050');
    const nuevo = await documento({
      emision: '2026-02-01',
      vence: '2026-04-01',
    });
    const lectura = await get(mora).expect(200);
    expect(lectura.body.detalle.datos).toContainEqual(
      expect.objectContaining({
        facturaId: nuevo.id,
        superaPacto: false,
        alertaLegal: null,
      }),
    );
    expect(lectura.body.tramos.no_vencido).toBe('12100');
    expect(lectura.body.pmpIcac.cobertura).toBe('parcial');
  });

  it('limita por tercero, obra y centro, sin exponer las otras líneas de una factura mixta', async () => {
    const a = (await createProject(app, admin)).id,
      b = (await createProject(app, admin)).id;
    const ca = await centro('C-A', a),
      cb = await centro('C-B', b),
      general = await centro('GEN');
    const token = (await createObraUser(app, admin, [a])).tokens.accessToken;
    const mixto = await documento({
      lineas: [
        { base: '20', obra: a },
        { base: '70', obra: b },
        { base: '10', centro: general },
      ],
    });
    await pago(mixto.v, '60.50', '2026-01-21');
    const antes = await get(periodos, { obra: a }, token).expect(200);
    const moraAntes = await get(mora, { centro: ca }, token).expect(200);
    const cicloAntes = await get(ciclo, { obra: a }, token).expect(200);
    const otro = (await createContact(app, admin, { kind: 'proveedor' })).id;
    const ajena = await documento({
      contacto: otro,
      lineas: [{ base: '100', obra: b }],
    });
    await getDb().insert(deliveryNotes).values({
      companyId,
      invoiceId: mixto.id,
      projectId: b,
      contactId: terceroId,
      noteDate: '2025-11-01',
      noteNumber: randomUUID(),
      amount: '100.00',
      status: 'facturado',
    });
    const clave = randomUUID();
    const datos = { ...condiciones, vencimientoId: ajena.v };
    const oferta = await crear(ofertas, datos, clave).expect(201);
    const denegada = await crear(ofertas, datos, clave, token);
    problema(denegada, 403, 'PERMISSION_DENIED');
    const reuso = await crear(
      ofertas,
      { ...datos, vencimientoId: mixto.v },
      clave,
    );
    problema(reuso, 409, 'IDEMPOTENCY_KEY_REUSED');
    const otroAmbito = await crear(ofertas, datos, clave).query({ centro: ca });
    problema(otroAmbito, 400, 'VALIDATION_ERROR');
    for (const r of [denegada, reuso, otroAmbito]) {
      for (const id of [otro, ajena.id, oferta.body.id])
        expect(r.text).not.toContain(id);
    }
    const deObra = await get(periodos, { obra: a }, token).expect(200);
    expect(deObra.body).toEqual(antes.body);
    expect(deObra.body.detalle.datos).toMatchObject([
      { baseCentimos: '1000', importeCentimos: '1210', diasLegales: null },
      { baseCentimos: '1000', importeCentimos: '1210', diasLegales: null },
    ]);
    expect((await get(mora, { centro: ca }, token).expect(200)).body).toEqual(
      moraAntes.body,
    );
    expect(
      (
        await get(ciclo, { obra: a }, token)
          .set('Idempotency-Key', clave)
          .expect(200)
      ).body,
    ).toEqual(cicloAntes.body);
    expect(deObra.body.transaccional.pmp.importeCentimos).toBe('1000');
    expect(deObra.body.transaccional.pendientes.proveedoresCentimos).toBe(
      '1000',
    );
    expect(
      (await get(periodos, { centro: ca }, token).expect(200)).body,
    ).toEqual(deObra.body);
    expect(
      (await get(periodos, { centro: general }).expect(200)).body.saldos
        .comprasCentimos,
    ).toBe('1000');
    expect(
      (await get(mora, { obra: a }, token).expect(200)).body.proveedores,
    ).toMatchObject([{ pendienteCentimos: '1210' }]);
    expect(
      (await get(periodos, { obra: b, terceroId }).expect(200)).body.saldos
        .comprasCentimos,
    ).toBe('7000');
    expect(
      (await get(periodos, { terceroId: otro }).expect(200)).body.saldos
        .comprasCentimos,
    ).toBe('10000');
    problema(await get(mora, {}, token), 403, 'PERMISSION_DENIED');
    problema(await get(ciclo, { obra: b }, token), 404, 'PROJECT_NOT_FOUND');
    for (const id of [cb, general])
      problema(
        await get(periodos, { centro: id }, token),
        404,
        'COST_CENTER_NOT_FOUND',
      );
    problema(await get(ratios, { obra: a }, token), 403, 'PERMISSION_DENIED');
    problema(await api(token).get(ofertas), 403, 'PERMISSION_DENIED');
  });

  it('solo acredita la fecha legal de una factura completa con justificante de su ámbito', async () => {
    const a = (await createProject(app, admin)).id;
    const b = (await createProject(app, admin)).id;
    const ca = await centro('ALB', a);
    const token = (await createObraUser(app, admin, [a])).tokens.accessToken;
    const f = await documento({ lineas: [{ base: '100', obra: a }] });
    const justificar = (projectId: string, noteDate: string) =>
      getDb().insert(deliveryNotes).values({
        companyId,
        invoiceId: f.id,
        projectId,
        contactId: terceroId,
        noteDate,
        noteNumber: randomUUID(),
        amount: '100.00',
        status: 'facturado',
      });
    await justificar(b, '2025-11-01');
    const sinFecha = await get(mora, { centro: ca }, token).expect(200);
    expect(sinFecha.body).toMatchObject({
      detalle: { datos: [{ supera60: true, alertaLegal: null }] },
      pmpIcac: { cobertura: 'parcial', pmpDias: null, alertaLegal: null },
    });
    await justificar(a, '2026-01-30');
    const conFecha = await get(mora, { obra: a }, token).expect(200);
    expect(conFecha.body).toMatchObject({
      detalle: { datos: [{ supera60: true, alertaLegal: false }] },
      pmpIcac: { cobertura: 'completa', pmpDias: '60', alertaLegal: false },
    });
  });

  it('simula ACT/365 sin escribir, mantiene el lector en GET y rechaza importes no canónicos', async () => {
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const d = {
      ...condiciones,
      costeFinanciacionBps: 700,
      nominalCentimos: '100000',
      fechaVencimiento: '2026-03-01',
    };
    await get(periodos, {}, lector).expect(200);
    await api(lector).get(ofertas).expect(200);
    problema(await api(lector).post(simular).send(d), 403, 'READ_ONLY_PROFILE');
    const r = await api().post(simular).send(d).expect(200);
    expect(r.body).toMatchObject({
      diasAnticipo: '30',
      descuentoCentimos: '2000',
      netoCentimos: '98000',
      costeFinanciacionCentimos: '564',
      rentabilidadAnualBps: '2483',
      ahorroNetoCentimos: '1436',
      conviene: true,
    });
    for (const nominalCentimos of [100, '0', '1.00', '1e4', '1'])
      problema(
        await api()
          .post(simular)
          .send({ ...d, nominalCentimos }),
        400,
        'VALIDATION_ERROR',
      );
    expect(await getDb().select().from(earlyPaymentOffers)).toHaveLength(0);
    expect(await getDb().select().from(journalEntries)).toHaveLength(0);
    expect(await getDb().select().from(paymentSettlements)).toHaveLength(0);
    for (const ruta of [ofertas, pactos, escenarios])
      problema(
        await crear(ruta, {}, randomUUID(), lector),
        403,
        'READ_ONLY_PROFILE',
      );
    problema(
      await api(lector)
        .patch(ofertas + '/' + randomUUID())
        .send({ estado: 'aceptada' }),
      403,
      'READ_ONLY_PROFILE',
    );
  });
  it('versiona la oferta bajo SoD, deduplica petición y respuesta y no ejecuta pagos', async () => {
    const revisor = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const { v, id } = await documento();
    const d = { ...condiciones, vencimientoId: v };
    const key = randomUUID();
    problema(
      await api().post(ofertas).send(d),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const r = await crear(ofertas, d, key).expect(201);
    expect(r.body).toMatchObject({
      estado: 'propuesta',
      version: 1,
      terceroId,
      facturaId: id,
      nominalCentimos: '12100',
      simulacion: {
        descuentoCentimos: '242',
        netoCentimos: '11858',
        diasAnticipo: '30',
      },
    });
    expect((await crear(ofertas, d, key).expect(201)).body).toEqual(r.body);
    problema(
      await crear(ofertas, { ...d, descuentoBps: 300 }, key),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await crear(ofertas, d, key, revisor),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await crear(ofertas, d), 409, 'EARLY_PAYMENT_EXISTS');
    const url = ofertas + '/' + r.body.id;
    const decidir = (
      version?: string,
      k: string = randomUUID(),
      token = revisor,
      estado = 'aceptada',
    ) => {
      const req = api(token).patch(url).set('Idempotency-Key', k);
      if (version !== undefined) req.set('If-Match', version);
      return req.send({ estado });
    };
    problema(await decidir(), 428, 'PRECONDITION_REQUIRED');
    for (const version of ['0', '-1', '1.5', '*', 'W/"1"', '2147483648'])
      problema(await decidir(version), 400, 'IF_MATCH_INVALID');
    problema(await decidir('2'), 409, 'VERSION_CONFLICT');
    problema(await decidir('1', randomUUID(), admin), 403, 'SOD_CONFLICT');
    const decisionKey = randomUUID(),
      aprobada = await decidir('"1"', decisionKey).expect(200);
    expect(aprobada.body).toMatchObject({ estado: 'aceptada', version: 2 });
    expect((await decidir('1', decisionKey).expect(200)).body).toEqual(
      aprobada.body,
    );
    problema(await decidir('2', decisionKey), 409, 'IDEMPOTENCY_KEY_REUSED');
    problema(await decidir('1'), 409, 'VERSION_CONFLICT');
    problema(await decidir('2'), 409, 'EARLY_PAYMENT_STATE');
    expect(
      (
        await api()
          .get(ofertas)
          .query({ estado: 'aceptada', terceroId })
          .expect(200)
      ).body,
    ).toEqual([
      {
        ...aprobada.body,
        terceroNombre: 'Tercero sintético',
        facturaNumero: expect.any(String),
      },
    ]);
    const audit = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityId, r.body.id),
        ),
      )
      .orderBy(auditLog.sequenceNumber);
    expect(audit).toMatchObject([
      { action: 'create', newData: { estado: 'propuesta' } },
      {
        action: 'update',
        oldData: { version: 1 },
        newData: { version: 2, estado: 'aceptada' },
      },
    ]);
    const [idem] = await getDb()
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.companyId, companyId),
          eq(idempotencyKeys.key, key),
        ),
      );
    expect(idem.expiresAt.getTime() - idem.createdAt.getTime()).toBe(86400000);
    expect(await getDb().select().from(journalEntries)).toHaveLength(0);
    expect(await getDb().select().from(paymentSettlements)).toHaveLength(0);
    expect(
      (
        await getDb()
          .select()
          .from(paymentMilestones)
          .where(eq(paymentMilestones.id, v))
      )[0],
    ).toMatchObject({ version: 1, status: 'previsto', settledAmount: '0.00' });
  });

  it('solo una decisión gana en carrera y una oferta activa por vencimiento', async () => {
    const { v } = await documento();
    const d = { ...condiciones, vencimientoId: v };
    const resultados = await Promise.all([
      crear(ofertas, d),
      crear(ofertas, d),
    ]);
    expect(resultados.map((x) => x.status).sort()).toEqual([201, 409]);
    const id = resultados.find((x) => x.status === 201)!.body.id;
    const cambios = await Promise.all(
      ['anulada', 'rechazada'].map((estado) =>
        api()
          .patch(ofertas + '/' + id)
          .set('Idempotency-Key', randomUUID())
          .set('If-Match', '1')
          .send({ estado }),
      ),
    );
    expect(cambios.map((x) => x.status).sort()).toEqual([200, 409]);
    problema(
      cambios.find((x) => x.status === 409)!,
      409,
      'VERSION_CONFLICT',
    );
    await crear(ofertas, d).expect(201);
  });
  it('rechaza venta, garantía, proveedor bloqueado, vencimiento no anticipado o deuda cambiada', async () => {
    const oferta = (vencimientoId: string) =>
      crear(ofertas, { ...condiciones, vencimientoId });
    problema(
      await oferta((await documento({ venta: true })).v),
      409,
      'EARLY_PAYMENT_UNAVAILABLE',
    );
    problema(
      await oferta((await documento({ garantia: true })).g!),
      409,
      'EARLY_PAYMENT_UNAVAILABLE',
    );
    problema(
      await oferta((await documento({ vence: condiciones.fechaPago })).v),
      422,
      'EARLY_PAYMENT_INVALID',
    );
    const f = await documento();
    await getDb().insert(supplierPaymentHolds).values({
      companyId,
      contactId: terceroId,
      invoiceId: f.id,
      reasonKind: 'manual',
      reason: 'Bloqueo sintético',
    });
    problema(await oferta(f.v), 409, 'EARLY_PAYMENT_UNAVAILABLE');
    const nuevo = await documento();
    const r = await oferta(nuevo.v).expect(201);
    const revisor = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    await pago(nuevo.v, '1', '2026-01-03');
    await getDb()
      .update(paymentMilestones)
      .set({ settledAmount: '1.00', version: 2 })
      .where(
        and(
          eq(paymentMilestones.companyId, companyId),
          eq(paymentMilestones.id, nuevo.v),
        ),
      );
    problema(
      await api(revisor)
        .patch(ofertas + '/' + r.body.id)
        .set('If-Match', '1')
        .set('Idempotency-Key', randomUUID())
        .send({ estado: 'aceptada' }),
      409,
      'EARLY_PAYMENT_UNAVAILABLE',
    );
  });
  it('conserva pactos por fecha y persiste solo parámetros de escenario con auditoría y reintentos', async () => {
    const f = await documento();
    await pago(f.v, '60.50', '2026-02-10');
    const key = randomUUID();
    const [primero, segundo] = await Promise.all([
      crear(pactos, pactar(30), key),
      crear(pactos, pactar(30), key),
    ]);
    expect([primero.status, segundo.status]).toEqual([201, 201]);
    expect(primero.body).toEqual(segundo.body);
    problema(
      await crear(pactos, pactar(45), key),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await crear(pactos, pactar(45)), 409, 'PAYMENT_TERMS_EXISTS');
    await crear(pactos, pactar(60, '2026-05-01')).expect(201);
    expect((await get(pactos, { terceroId }).expect(200)).body).toEqual([
      primero.body,
    ]);
    const escenarioKey = randomUUID(),
      d = { ...escenario, terceroId };
    const r = await crear(escenarios, d, escenarioKey).expect(201);
    expect(r.body).toMatchObject({
      ...d,
      version: 1,
      cobertura: 'completa',
      simulacion: { impactoPmpCentimos: '2222', impactoCajaCentimos: '2222' },
    });
    expect((await crear(escenarios, d, escenarioKey).expect(201)).body).toEqual(
      r.body,
    );
    problema(
      await crear(escenarios, { ...d, pmpObjetivoDias: 30 }, escenarioKey),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    expect(
      (await get(escenarios, { terceroId }).expect(200)).body,
    ).toMatchObject([d]);
    const filas = await getDb().select().from(liquidityScenarios);
    expect(filas).toHaveLength(1);
    expect(filas[0]).not.toHaveProperty('impactoPmpCentimos');
    const sinDatos = await crear(escenarios, {
      ...escenario,
      fecha: '2025-12-31',
    }).expect(201);
    expect(sinDatos.body).toMatchObject({
      simulacion: null,
      cobertura: 'sin_datos',
    });
  });
  it('revierte oferta y reserva de idempotencia si falla la auditoría', async () => {
    const { v } = await documento();
    const d = { ...condiciones, vencimientoId: v },
      k = randomUUID();
    const auditoria = jest
      .spyOn(app.get(AuditService), 'registrar')
      .mockRejectedValueOnce(
        new ConflictException({
          code: 'AUDIT_TEST_ROLLBACK',
          message: 'Fallo sintético',
        }),
      );
    problema(await crear(ofertas, d, k), 409, 'AUDIT_TEST_ROLLBACK');
    auditoria.mockRestore();
    expect(await getDb().select().from(earlyPaymentOffers)).toHaveLength(0);
    expect(
      await getDb()
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.key, k)),
    ).toHaveLength(0);
    await crear(ofertas, d, k).expect(201);
  });

  it('aísla empresa en documentos, cuentas, pactos, ofertas, escenarios y filtros', async () => {
    const f = await documento();
    const clave = randomUUID();
    const o = await crear(
      ofertas,
      {
        ...condiciones,
        vencimientoId: f.v,
      },
      clave,
    ).expect(201);
    await crear(pactos, pactar(30)).expect(201);
    await crear(escenarios, escenario).expect(201);
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento('2026-01-03', [
      { cuenta: '5720', debe: 15 },
      { cuenta: '1000', haber: 15 },
    ]);
    const b = await otraEmpresa('USD');
    for (const ruta of [ofertas, pactos, escenarios])
      expect((await api(b).get(ruta).expect(200)).body).toEqual([]);
    expect((await get(periodos, {}, b).expect(200)).body.detalle.total).toBe(0);
    expect((await get(ratios, {}, b).expect(200)).body).toMatchObject({
      moneda: 'USD',
      cuentas: [],
    });
    await api(b).post('/contabilidad/cuentas/inicializar').expect(200);
    await api(b)
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-01-10',
        concepto: 'Apunte sintético USD',
        lineas: [
          { cuenta: '5720', debe: 30 },
          { cuenta: '1000', haber: 30 },
        ],
      })
      .expect(201);
    expect((await get(ratios, {}, b).expect(200)).body).toMatchObject({
      moneda: 'USD',
      masas: { efectivoCentimos: '3000' },
    });
    expect((await get(ratios).expect(200)).body).toMatchObject({
      moneda: 'EUR',
      masas: { efectivoCentimos: '1500' },
    });
    expect((await get(mora, {}, b).expect(200)).body.proveedores).toEqual([]);
    problema(await get(mora, { terceroId }, b), 404, 'CONTACT_NOT_FOUND');
    problema(
      await crear(pactos, pactar(30), randomUUID(), b),
      404,
      'CONTACT_NOT_FOUND',
    );
    problema(
      await crear(escenarios, { ...escenario, terceroId }, randomUUID(), b),
      404,
      'CONTACT_NOT_FOUND',
    );
    problema(
      await crear(ofertas, { ...condiciones, vencimientoId: f.v }, clave, b),
      404,
      'MILESTONE_NOT_FOUND',
    );
    problema(
      await api(b)
        .patch(ofertas + '/' + o.body.id)
        .set('If-Match', '1')
        .set('Idempotency-Key', randomUUID())
        .send({ estado: 'aceptada' }),
      404,
      'EARLY_PAYMENT_NOT_FOUND',
    );
    const a = (await createProject(app, admin)).id,
      c = await centro('C-X');
    problema(await get(ratios, { obra: a }, b), 404, 'PROJECT_NOT_FOUND');
    problema(await get(ratios, { centro: c }, b), 404, 'COST_CENTER_NOT_FOUND');
  });
  it('contrato de filtros y mutaciones estricto, sin reservas de idempotencia fallidas', async () => {
    for (const q of [
      { fecha: '2026-02-29' },
      { fecha, ejercicio: 2025 },
      { fecha, companyId },
      { fecha, centro: randomUUID(), obra: randomUUID() },
      { fecha, limite: '0' },
      { fecha, desde: '2026-04-01' },
      { fecha, metodo: 'proyeccion' },
    ]) {
      problema(await api().get(ciclo).query(q), 400, 'VALIDATION_ERROR');
    }
    problema(await api().get(ratios), 400, 'VALIDATION_ERROR');
    problema(await crear(pactos, pactar(61)), 400, 'VALIDATION_ERROR');
    problema(
      await crear(escenarios, { ...escenario, ventasNetasCentimos: '200' }),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await crear(ofertas, {
        ...condiciones,
        vencimientoId: randomUUID(),
        nominalCentimos: '200',
      }),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await api().post(pactos).send(pactar(30)),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    problema(
      await api().post(escenarios).send(escenario),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const cliente = (await createContact(app, admin)).id,
      key = randomUUID();
    problema(
      await crear(pactos, { ...pactar(10), terceroId: cliente }, key),
      422,
      'SUPPLIER_REQUIRED',
    );
    expect(
      await getDb()
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.key, key)),
    ).toHaveLength(0);
    expect(await getDb().select().from(paymentTermsAgreed)).toHaveLength(0);
  });

  it('el mayor analítico no atribuye la tesorería general a un centro o tercero', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    const obra = (await createProject(app, admin)).id,
      cc = await centro('ANAL', obra);
    await asiento('2026-03-05', [
      { cuenta: '6210', debe: 15, projectId: obra },
      { cuenta: '5720', haber: 15 },
    ]);
    await asiento('2026-03-15', [
      { cuenta: '6210', debe: 50, projectId: obra },
      { cuenta: '5720', haber: 50 },
    ]);
    const q = { fecha: '2026-03-10' };
    const r = await get(ratios, { ...q, obra }).expect(200);
    expect(r.body).toMatchObject({
      analitico: true,
      cobertura: 'parcial',
      liquidez: null,
      masas: { efectivoCentimos: '0' },
      cuentas: [{ codigo: '6210', netoDeudorCentimos: '1500' }],
    });
    expect((await get(ratios, { ...q, centro: cc }).expect(200)).body).toEqual(
      r.body,
    );
    expect(
      (await get(ratios, { ...q, terceroId }).expect(200)).body.cuentas,
    ).toEqual([]);
  });
  it('distribuye una línea con dos centros sin publicar una oferta indivisible como propia', async () => {
    const a = await centro('CCD'),
      b = await centro('CCE');
    const f = await documento();
    const [l] = await getDb()
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, f.id));
    await getDb()
      .insert(invoiceLineCostCenterSplits)
      .values([
        {
          companyId,
          invoiceLineId: l.id,
          costCenterId: a,
          amount: '35.00',
          sortOrder: 0,
        },
        {
          companyId,
          invoiceLineId: l.id,
          costCenterId: b,
          amount: '65.00',
          sortOrder: 1,
        },
      ]);
    await crear(ofertas, { ...condiciones, vencimientoId: f.v }).expect(201);
    const segunda = await documento({
      lineas: [{ base: '100.00', centro: a }],
    });
    await crear(ofertas, { ...condiciones, vencimientoId: segunda.v }).expect(
      201,
    );
    expect(
      (await get(periodos, { centro: a }).expect(200)).body.saldos
        .comprasCentimos,
    ).toBe('13500');
    expect(
      (await get(periodos, { centro: b }).expect(200)).body.saldos
        .comprasCentimos,
    ).toBe('6500');
    expect(
      (await api().get(ofertas).query({ centro: a }).expect(200)).body,
    ).toMatchObject([{ facturaId: segunda.id }]);
    expect(
      (await api().get(ofertas).query({ centro: b }).expect(200)).body,
    ).toEqual([]);
  });
  it('solo incluye operaciones reales del ejercicio y pondera pagos anteriores para el saldo de apertura', async () => {
    const anterior = await documento({
      emision: '2025-12-01',
      vence: '2026-01-01',
    });
    await pago(anterior.v, '60.50', '2025-12-31');
    await pago(anterior.v, '60.50', '2026-01-10');
    const r = await api()
      .get(periodos)
      .query({ fechaCorte: fecha, ejercicio: 2026 })
      .expect(200);
    expect(r.body).toMatchObject({
      pmpDias: '40',
      detalle: { total: 1 },
      transaccional: { pmp: { importeCentimos: '5000' } },
      saldos: { comprasCentimos: '0', pmpDias: null },
    });
    expect(
      (await get(periodos, { desde: '2026-02-01' }).expect(200)).body.pmpDias,
    ).toBeNull();
    const f = await documento({ venta: true });
    await getDb()
      .insert(paymentSettlements)
      .values([
        {
          companyId,
          milestoneId: f.v,
          source: 'aplicacion_cobro',
          amount: '60.50',
          settledOn: '2026-01-09',
          offsetAccount: '5720',
        },
        {
          companyId,
          milestoneId: f.v,
          source: 'aplicacion_cobro',
          amount: '60.50',
          settledOn: '2026-01-09',
          offsetAccount: '6590',
        },
      ]);
    const cobro = await get(periodos).expect(200);
    expect(cobro.body.transaccional.pmc).toMatchObject({
      dias: '8',
      importeCentimos: '5000',
    });
    expect(cobro.body.transaccional.pendientes.clientesCentimos).toBe('0');
  });
  it('permite reutilizar la clave únicamente una vez caducada y rechaza otro actor o ruta', async () => {
    const key = randomUUID();
    await crear(pactos, pactar(20), key).expect(201);
    problema(
      await crear(escenarios, escenario, key),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    await getDb()
      .update(idempotencyKeys)
      .set({ expiresAt: sql`now()-interval '1 second'` })
      .where(
        and(
          eq(idempotencyKeys.companyId, companyId),
          eq(idempotencyKeys.key, key),
        ),
      );
    await crear(escenarios, escenario, key).expect(201);
    expect(await getDb().select().from(liquidityScenarios)).toHaveLength(1);
  });

  it('no declara completo un balance con apertura pendiente ni un año sin doce meses acreditados', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento('2025-11-03', [
      { cuenta: '5720', debe: 15 },
      { cuenta: '1000', haber: 15 },
    ]);
    await asiento('2026-01-03', [
      { cuenta: '5720', debe: 20 },
      { cuenta: '5200', haber: 20 },
    ]);
    const r = await get(ratios).expect(200);
    expect(r.body).toMatchObject({
      aperturaPendiente: true,
      cobertura: 'parcial',
      liquidez: null,
      solvencia: null,
      coberturaDoceMeses: 'sin_base',
    });
    await api().post('/contabilidad/ejercicios/2025/cerrar').expect(200);
    expect((await get(ratios).expect(200)).body).toMatchObject({
      aperturaPendiente: false,
      cobertura: 'completa',
      liquidez: { fondoManiobraCentimos: '1500' },
    });
  });
  it('acredita doce meses reales solo con el último mes completo', async () => {
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    for (let mes = 1; mes <= 12; mes++)
      await asiento('2025-' + String(mes).padStart(2, '0') + '-05', [
        { cuenta: '5720', debe: 9 },
        { cuenta: '6623', debe: 1 },
        { cuenta: '7050', haber: 10 },
      ]);
    expect(
      (await get(ratios, { fecha: '2025-12-30' }).expect(200)).body.solvencia
        .coberturaInteresesBps,
    ).toBeNull();
    const r = await get(ratios, { fecha: '2025-12-31' }).expect(200);
    expect(r.body).toMatchObject({
      coberturaDoceMeses: 'completa',
      solvencia: { coberturaInteresesBps: '100000' },
    });
  });
});
