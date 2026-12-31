import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  companies,
  getDb,
  intercompanyTransitAdjustments,
  users,
} from '@erp/db';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Opción 3 · Fase 40 (Bloque A): tránsitos intragrupo en divisa. La matriz
 * (EUR) vende a una filial en USD. La casación del par se hace en moneda de
 * presentación con los tipos de cierre del grupo: el cobro en tránsito se
 * mide en la moneda del vendedor y el resto entre facturas casadas es
 * diferencia de cambio (7680/6680), que la eliminación de saldos ya no manda
 * a 5550. Tipo de cierre exigido (422 FX_RATE_MISSING), idempotencia, huella
 * que cambia con el tipo, If-Match, permisos, aislamiento, CHECK de BD,
 * RFC 7807 y auditoría.
 */
describe('Fase 40: tránsitos intragrupo en divisa (integración)', () => {
  let app: INestApplication;
  let companyB: string;
  const NIF_A = 'B00000000';
  const NIF_B = 'B77777777';
  const PASSWORD = 'Test1234!';
  let tokenA: string;
  let emailA: string;
  let tokenB: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    const [b] = await getDb()
      .insert(companies)
      .values({
        name: 'Filial USD Fase 40 Inc',
        taxId: 'B-77.777.777',
        functionalCurrency: 'USD',
        createdAt: new Date('2000-01-01T00:00:00Z'),
      })
      .returning();
    companyB = b.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    clienteFilial = null;
    proveedorMatriz = null;
    await resetTestDb();
    emailA = `f40-a-${Date.now()}@test.dintel.es`;
    tokenA = (await registerUser(app, { email: emailA, password: PASSWORD }))
      .accessToken;
    const db = getDb();
    const [ua] = await db.select().from(users).where(eq(users.email, emailA));
    const emailB = `f40-b-${Date.now()}@test.dintel.es`;
    await db.insert(users).values({
      companyId: companyB,
      email: emailB,
      passwordHash: ua.passwordHash,
      fullName: 'Admin Filial USD',
      role: 'admin',
    });
    tokenB = (await loginUser(app, emailB, PASSWORD)).accessToken;
  });

  const A = () => authed(app, tokenA);
  const B = () => authed(app, tokenB);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const PERIODO = 'desde=2026-01-01&hasta=2026-12-31';
  const CUERPO = { desde: '2026-01-01', hasta: '2026-12-31' };
  type Cliente = ReturnType<typeof A>;

  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };
  const codigo = (r: { body: { errorCode?: string; code?: string } }) =>
    r.body.errorCode ?? r.body.code;

  let clienteFilial: string | null = null;
  async function ventaA(numero: string, base: number): Promise<string> {
    clienteFilial ??= (
      await createContact(app, tokenA, {
        kind: 'cliente',
        legalName: `Filial USD ${u()}`,
        taxId: NIF_B,
      })
    ).id;
    const f = await A()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: clienteFilial,
        invoiceNumber: numero,
        issueDate: '2026-03-10',
        dueDate: '2026-04-10',
        lines: [{ description: 'Servicios', baseAmount: base, vatPct: 21 }],
      })
      .expect(201);
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    return f.body.id as string;
  }

  let proveedorMatriz: string | null = null;
  /** Compra de la filial en su moneda (USD). */
  async function compraB(numero: string, base: number): Promise<string> {
    proveedorMatriz ??= (
      await createContact(app, tokenB, {
        kind: 'proveedor',
        legalName: `Matriz ${u()}`,
        taxId: NIF_A,
      })
    ).id;
    const obra = await createProject(app, tokenB, { code: `OB-${u()}` });
    const pedido = await B()
      .post('/purchase-orders')
      .send({
        projectId: obra.id,
        contactId: proveedorMatriz,
        orderDate: '2026-03-01',
        description: 'Servicios intragrupo',
        amount: base,
      })
      .expect(201);
    const alb = await B()
      .post('/delivery-notes')
      .send({
        contactId: proveedorMatriz,
        orderId: pedido.body.id,
        noteNumber: `ALB-${u()}`,
        noteDate: '2026-03-05',
        amount: base,
      })
      .expect(201);
    await B().post(`/delivery-notes/${alb.body.id}/validar`).expect(201);
    const f = await B()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: proveedorMatriz,
        invoiceNumber: numero,
        issueDate: '2026-03-12',
        deliveryNoteIds: [alb.body.id],
        lines: [
          {
            description: 'Servicios',
            baseAmount: base,
            vatPct: 21,
            projectId: obra.id,
          },
        ],
      })
      .expect(201);
    await B().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    return f.body.id as string;
  }

  async function liquidar(
    c: Cliente,
    facturaId: string,
    direccion: 'cobro' | 'pago',
    importe: number,
    fecha: string,
  ) {
    const venc = (
      await c.get(`/treasury/milestones?direction=${direccion}`).expect(200)
    ).body.find((m: { invoiceId: string }) => m.invoiceId === facturaId);
    await c
      .post(`/treasury/milestones/${venc.id}/liquidaciones`)
      .send({ importe, fecha })
      .expect(201);
  }

  async function grupo(): Promise<string> {
    await B().post('/holding/permisos').send({ email: emailA }).expect(201);
    const g = await A()
      .post('/holding/grupos')
      .send({ nombre: `Grupo FX ${u()}` })
      .expect(201);
    await A()
      .post(`/holding/grupos/${g.body.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        participacionPct: 100,
        fechaAlta: '2026-01-01',
      })
      .expect(201);
    return g.body.id as string;
  }

  async function tipo(
    g: string,
    t: 'cierre' | 'medio' | 'historico',
    tasa: number,
  ): Promise<{ id: string; version: number }> {
    const fechas =
      t === 'medio'
        ? { desde: '2026-01-01', hasta: '2026-12-31' }
        : { desde: t === 'cierre' ? '2026-12-31' : '2026-01-01' };
    const r = await A()
      .post(`/holding/grupos/${g}/tipos-cambio`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ moneda: 'USD', tipo: t, tasa, ...fechas })
      .expect(201);
    return r.body as { id: string; version: number };
  }

  /** Cobro de FX-1 en tránsito (EUR) y FX-2 pendiente con diferencia de cambio. */
  async function escenario() {
    await ventaA('FX-1', 1000); // 1.210,00 EUR
    await ventaA('FX-2', 500); // 605,00 EUR
    const c1 = await compraB('fx 1', 1100); // 1.331,00 USD
    await compraB('FX-2', 550); // 665,50 USD
    await liquidar(B(), c1, 'pago', 1331, '2026-11-30');
    return grupo();
  }

  it('casa en moneda de presentación: tránsito en EUR, diferencia de cambio a 7680 y eliminación sin 5550', async () => {
    const g = await escenario();

    // Sin tipo de cierre: la casación lo marca y aplicar lo exige (422).
    const sinTipo = await A()
      .get(`/holding/grupos/${g}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    expect(sinTipo.body.pares[0]).toMatchObject({
      monedaVendedor: 'EUR',
      monedaComprador: 'USD',
      monedasDistintas: true,
      faltaTipoCierre: true,
      divisa: null,
      propuesta: null,
    });
    const falta = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO);
    expect(falta.status).toBe(422);
    expect(codigo(falta)).toBe('FX_RATE_MISSING');
    rfc7807(falta);

    const cierre = await tipo(g, 'cierre', 0.92);
    await tipo(g, 'medio', 0.95);
    await tipo(g, 'historico', 0.9);

    const cas = await A()
      .get(`/holding/grupos/${g}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    const par = cas.body.pares[0];
    expect(par).toMatchObject({
      faltaTipoCierre: false,
      divisa: {
        monedaPresentacion: 'EUR',
        cobrarNativoCentimos: '181500',
        pagarNativoCentimos: '66550',
        cobrarCentimos: '181500',
        pagarCentimos: '61226',
        diferenciaCentimos: '120274',
        cobroEnTransitoCentimos: '121000',
        pagoEnTransitoCentimos: '0',
        cobroEnTransitoPresentacionCentimos: '121000',
        noExplicadoCentimos: '0',
        diferenciaCambioCentimos: '-726',
      },
      propuesta: { cobroEnTransito: 1210, pagoEnTransito: 0 },
      aplicado: null,
    });
    expect(
      par.divisa.partidas.map((x: { clase: string; numero: string }) => [
        x.numero,
        x.clase,
      ]),
    ).toEqual([
      ['FX1', 'cobro_en_transito'],
      ['FX2', 'diferencia_cambio'],
    ]);
    expect(par.propuesta.lineas).toEqual([
      { cuenta: '5790', debe: 1210, haber: 0 },
      { cuenta: '4300', debe: 0, haber: 1210 },
      { cuenta: '4000', debe: 7.26, haber: 0 },
      { cuenta: '7680', debe: 0, haber: 7.26 },
    ]);

    // Aplicar: crea el ajuste en divisa; la repetición con la misma clave
    // devuelve lo mismo y con otra clave no cambia nada.
    const clave = crypto.randomUUID();
    const ap = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', clave)
      .send(CUERPO)
      .expect(200);
    expect(ap.body).toMatchObject({ creados: 1, sustituidos: 0 });
    const ajuste = ap.body.ajustes[0];
    expect(ajuste).toMatchObject({
      moneda: 'EUR',
      cobroEnTransito: 1210,
      pagoEnTransito: 0,
      estado: 'aplicado',
      version: 1,
      divisa: {
        monedaVendedor: 'EUR',
        monedaComprador: 'USD',
        monedaPresentacion: 'EUR',
        tasaVendedor: '1.00000000',
        tasaComprador: '0.92000000',
        cobroEnTransitoCentimos: '121000',
        pagoEnTransitoCentimos: '0',
        diferenciaCambioCentimos: '-726',
      },
    });
    expect(
      ajuste.partidas.map((x: { clase: string }) => x.clase).sort(),
    ).toEqual(['cobro_en_transito', 'diferencia_cambio']);
    const replay = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', clave)
      .send(CUERPO)
      .expect(200);
    expect(replay.body).toEqual(ap.body);
    const reutilizada = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', clave)
      .send({ ...CUERPO, desde: '2026-02-01' });
    expect(reutilizada.status).toBe(409);
    expect(codigo(reutilizada)).toBe('IDEMPOTENCY_KEY_REUSED');
    const otraVez = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO)
      .expect(200);
    expect(otraVez.body).toMatchObject({ creados: 0, sinCambios: 1 });

    // Consolidado: el tránsito sale de los saldos y la diferencia de cambio
    // no pasa por 5550 (saldos 605/605, sin descuadre).
    const estados = await A()
      .get(`/holding/grupos/${g}/estados?${PERIODO}`)
      .expect(200);
    expect(estados.body.ajustesTransitoAplicados).toBe(1);
    expect(estados.body.conciliacionIntragrupo[0]).toMatchObject({
      cobrar: 605,
      pagar: 605,
      diferenciaSaldos: 0,
    });
    // Las operaciones (ventas en EUR, compras en USD al tipo medio) siguen
    // con su diferencia de cambio: fuera del alcance de los tránsitos.
    expect(
      estados.body.conciliacionIntragrupo[0].diferenciaOperaciones,
    ).not.toBe(0);
    expect(estados.body.totales.descuadreBalance).toBe(0);
    const despues = await A()
      .get(`/holding/grupos/${g}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    expect(despues.body.pares[0]).toMatchObject({ aplicadoDesfasado: false });

    // Nuevo tipo de cierre: el ajuste queda desfasado y se sustituye.
    await A()
      .patch(`/holding/grupos/${g}/tipos-cambio/${cierre.id}`)
      .set('If-Match', `"${cierre.version}"`)
      .send({ tasa: 0.93 })
      .expect(200);
    const desfasada = await A()
      .get(`/holding/grupos/${g}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    expect(desfasada.body.pares[0]).toMatchObject({
      aplicadoDesfasado: true,
      divisa: { pagarCentimos: '61892', diferenciaCambioCentimos: '-1392' },
    });
    const sust = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO)
      .expect(200);
    expect(sust.body).toMatchObject({ creados: 0, sustituidos: 1 });
    expect(sust.body.ajustes[0].divisa.tasaComprador).toBe('0.93000000');
  });

  it('seguridad: permisos, aislamiento, If-Match, CHECK de divisa y auditoría', async () => {
    const g = await escenario();
    await tipo(g, 'cierre', 0.92);
    await tipo(g, 'medio', 0.95);
    await tipo(g, 'historico', 0.9);

    const lector = await createUserWithRole(app, tokenA, 'lector');
    const prohibido = await authed(app, lector.accessToken)
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO);
    expect(prohibido.status).toBe(403);
    rfc7807(prohibido);

    const ap = await A()
      .post(`/holding/grupos/${g}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO)
      .expect(200);
    const ajuste = ap.body.ajustes[0] as { id: string };

    // La filial no ve el grupo de la matriz (404, no 403).
    const ajeno = await B().get(
      `/holding/grupos/${g}/intercompania/casacion-saldos?${PERIODO}`,
    );
    expect(ajeno.status).toBe(404);
    rfc7807(ajeno);

    // If-Match: vieja → 409; mal formada → 400; correcta → anulado.
    const ruta = `/holding/grupos/${g}/intercompania/ajustes-transito/${ajuste.id}/anular`;
    const vieja = await A()
      .post(ruta)
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"7"')
      .send({ motivo: 'Revisado' });
    expect(vieja.status).toBe(409);
    expect(codigo(vieja)).toBe('VERSION_CONFLICT');
    const mala = await A()
      .post(ruta)
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"0"')
      .send({ motivo: 'Revisado' });
    expect(mala.status).toBe(400);
    rfc7807(mala);
    await A()
      .post(ruta)
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"1"')
      .send({ motivo: 'Revisado' })
      .expect(200);
    const sinAjuste = await A()
      .get(`/holding/grupos/${g}/estados?${PERIODO}`)
      .expect(200);
    // Sin ajuste vuelve el tránsito y la diferencia a los saldos.
    expect(sinAjuste.body.conciliacionIntragrupo[0]).toMatchObject({
      cobrar: 1815,
      pagar: 612.26,
      diferenciaSaldos: 1202.74,
    });

    // CHECK de BD: divisa a medias o con la misma moneda → rechazo.
    const [fila] = await getDb()
      .select()
      .from(intercompanyTransitAdjustments)
      .where(eq(intercompanyTransitAdjustments.id, ajuste.id));
    const { id: _id, createdAt: _c, updatedAt: _u, ...base } = fila;
    void _id;
    void _c;
    void _u;
    await expect(
      getDb()
        .insert(intercompanyTransitAdjustments)
        .values({ ...base, buyerCurrency: 'EUR' }),
    ).rejects.toThrow();
    await expect(
      getDb()
        .insert(intercompanyTransitAdjustments)
        .values({ ...base, sellerClosingRate: null }),
    ).rejects.toThrow();

    const traza = (
      await A()
        .get(
          `/audit?entityType=intercompany_transit_adjustment&entityId=${ajuste.id}&limit=200`,
        )
        .expect(200)
    ).body as { action: string }[];
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });
});
