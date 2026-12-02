import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { companies, getDb, users } from '@erp/db';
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
 * Fase 23 (Group Reporting completo): casación de saldos recíprocos con
 * partidas en tránsito explicadas al céntimo y ajustadas sin duplicar,
 * amortización de plusvalías y fondo de comercio implícito en la puesta en
 * equivalencia, y cuentas anuales NOFCAC completas (comparativa, ECPN, EFE,
 * memoria) con exportación determinista. Concurrencia (If-Match),
 * idempotencia, periodo cerrado, permisos, RFC 7807 y auditoría.
 */
describe('Fase 23: Group Reporting completo (integración)', () => {
  let app: INestApplication;
  let companyB: string;
  const NIF_A = 'B00000000';
  const NIF_B = 'B88888888';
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
        name: 'Filial Fase 23 SL',
        taxId: 'B-88.888.888',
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
    emailA = `f23-a-${Date.now()}@test.dintel.es`;
    tokenA = (await registerUser(app, { email: emailA, password: PASSWORD }))
      .accessToken;
    const db = getDb();
    const [ua] = await db.select().from(users).where(eq(users.email, emailA));
    const emailB = `f23-b-${Date.now()}@test.dintel.es`;
    await db.insert(users).values({
      companyId: companyB,
      email: emailB,
      passwordHash: ua.passwordHash,
      fullName: 'Admin Filial',
      role: 'admin',
    });
    tokenB = (await loginUser(app, emailB, PASSWORD)).accessToken;
  });

  const A = () => authed(app, tokenA);
  const B = () => authed(app, tokenB);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const PERIODO = 'desde=2026-01-01&hasta=2026-12-31';
  const CUERPO = { desde: '2026-01-01', hasta: '2026-12-31' };

  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };
  const auditoria = async (entityType: string, entityId: string) =>
    (
      await A()
        .get(`/audit?entityType=${entityType}&entityId=${entityId}&limit=200`)
        .expect(200)
    ).body as { action: string }[];
  const integra = async () =>
    (await A().get('/audit/verify-integrity').expect(200)).body.integra;
  type Cliente = ReturnType<typeof A>;
  const asiento = (
    c: Cliente,
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    c
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: 'Asiento de prueba', lineas })
      .expect(201);

  let clienteFilial: string | null = null;
  async function ventaA(numero: string, base: number): Promise<string> {
    clienteFilial ??= (
      await createContact(app, tokenA, {
        kind: 'cliente',
        legalName: `Filial ${u()}`,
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
  async function compraB(numero: string, base: number): Promise<string> {
    proveedorMatriz ??= (
      await createContact(app, tokenB, {
        kind: 'proveedor',
        legalName: `Proveedor ${u()}`,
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

  /** Liquida (cobra o paga) todo el vencimiento de una factura. */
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

  async function grupo(miembro: Record<string, unknown> = {}) {
    await B().post('/holding/permisos').send({ email: emailA }).expect(201);
    const g = await A()
      .post('/holding/grupos')
      .send({ nombre: `Grupo ${u()}` })
      .expect(201);
    const r = await A()
      .post(`/holding/grupos/${g.body.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        participacionPct: 100,
        fechaAlta: '2026-01-01',
        ...miembro,
      })
      .expect(201);
    return r.body as {
      id: string;
      miembros: {
        id: string;
        companyId: string;
        version: number;
        vidaUtilPlusvaliasMeses: number | null;
      }[];
    };
  }

  it('casación de saldos: tránsito explicado al céntimo y ajuste sin duplicar la eliminación', async () => {
    const f1 = await ventaA('FT-1', 1000);
    const f2 = await ventaA('FT-2', 500);
    await ventaA('FT-3', 200);
    const c1 = await compraB('ft 1', 1000);
    await compraB('FT-2', 500);
    await compraB('FT-3', 200);
    // B paga FT-1 y A aún no lo ha registrado: cobro en tránsito.
    await liquidar(B(), c1, 'pago', 1210, '2026-11-30');
    // A cobra FT-2 y B no ha registrado el pago: pago en tránsito.
    await liquidar(A(), f2, 'cobro', 605, '2026-11-28');
    expect(f1).toEqual(expect.any(String));
    const g = await grupo();

    const cas = await A()
      .get(`/holding/grupos/${g.id}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    expect(cas.body.pares).toHaveLength(1);
    const par = cas.body.pares[0];
    expect(par).toMatchObject({
      comprador: companyB,
      cobrar: 1452,
      pagar: 847,
      diferencia: 605,
      explicada: true,
      cobroEnTransito: 1210,
      pagoEnTransito: 605,
      monedasDistintas: false,
      aplicado: null,
      porClase: {
        casada: { partidas: 1, importe: 0 },
        cobro_en_transito: { partidas: 1, importe: 1210 },
        pago_en_transito: { partidas: 1, importe: -605 },
      },
    });
    expect(par.propuesta.lineas).toEqual([
      { cuenta: '5790', debe: 1210, haber: 0 },
      { cuenta: '4300', debe: 0, haber: 1210 },
      { cuenta: '4000', debe: 605, haber: 0 },
      { cuenta: '5790', debe: 0, haber: 605 },
    ]);

    // Eliminación de saldos aplicada ANTES del ajuste: queda desfasada.
    await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO)
      .expect(200);

    // Permisos: el lector no aplica (403 RFC 7807).
    const lector = await createUserWithRole(app, tokenA, 'lector');
    const prohibido = await authed(app, lector.accessToken)
      .post(`/holding/grupos/${g.id}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO);
    expect(prohibido.status).toBe(403);
    rfc7807(prohibido);

    const clave = crypto.randomUUID();
    const ap = await A()
      .post(`/holding/grupos/${g.id}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', clave)
      .send(CUERPO)
      .expect(200);
    expect(ap.body).toMatchObject({
      creados: 1,
      sustituidos: 0,
      sinCambios: 0,
      anulados: 0,
      eliminacionesSaldosAnuladas: 1,
    });
    const ajuste = ap.body.ajustes[0];
    expect(ajuste).toMatchObject({
      cobroEnTransito: 1210,
      pagoEnTransito: 605,
      moneda: 'EUR',
      estado: 'aplicado',
      version: 1,
    });
    expect(ajuste.partidas).toHaveLength(2);
    const replay = await A()
      .post(`/holding/grupos/${g.id}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', clave)
      .send(CUERPO)
      .expect(200);
    expect(replay.body).toEqual(ap.body);
    const otraVez = await A()
      .post(`/holding/grupos/${g.id}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO)
      .expect(200);
    expect(otraVez.body).toMatchObject({
      creados: 0,
      sinCambios: 1,
      eliminacionesSaldosAnuladas: 0,
    });
    expect(
      (
        await A()
          .get(
            `/holding/grupos/${g.id}/intercompania/ajustes-transito?${PERIODO}`,
          )
          .expect(200)
      ).body,
    ).toHaveLength(1);

    // Consolidado: los saldos a casar ya no incluyen el tránsito (242/242)
    // y la eliminación aplicada desfasada no vuelve a restar.
    const estados = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(estados.body.ajustesTransitoAplicados).toBe(1);
    expect(estados.body.totales.descuadreBalance).toBe(0);
    const conc = estados.body.conciliacionIntragrupo[0];
    expect(conc).toMatchObject({
      cobrar: 242,
      pagar: 242,
      diferenciaSaldos: 0,
    });
    const despues = await A()
      .get(`/holding/grupos/${g.id}/intercompania/casacion-saldos?${PERIODO}`)
      .expect(200);
    expect(despues.body.pares[0]).toMatchObject({ aplicadoDesfasado: false });
    expect(despues.body.pares[0].aplicado.id).toBe(ajuste.id);

    // Anular: versión vieja → 409; correcta → anulado; dos veces → 409.
    const vieja = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/ajustes-transito/${ajuste.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"9"')
      .send({ motivo: 'Revisado' });
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    rfc7807(vieja);
    const an = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/ajustes-transito/${ajuste.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"1"')
      .send({ motivo: 'Revisado' })
      .expect(200);
    expect(an.body).toMatchObject({ estado: 'anulado', version: 2 });
    const dos = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/ajustes-transito/${ajuste.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ motivo: 'Revisado' });
    expect(dos.status).toBe(409);
    expect(dos.body.errorCode).toBe('IC_TRANSIT_ADJUSTMENT_CANCELLED');
    const sinAjuste = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(sinAjuste.body.ajustesTransitoAplicados).toBe(0);
    expect(sinAjuste.body.conciliacionIntragrupo[0]).toMatchObject({
      cobrar: 1452,
      pagar: 847,
    });

    // Otro grupo/empresa: B no ve los ajustes del grupo de A.
    const ajeno = await B().get(
      `/holding/grupos/${g.id}/intercompania/ajustes-transito?${PERIODO}`,
    );
    expect(ajeno.status).toBe(404);

    const traza = await auditoria('intercompany_transit_adjustment', ajuste.id);
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(await integra()).toBe(true);
  });

  it('puesta en equivalencia: amortiza plusvalías y fondo de comercio implícito y admite deterioro', async () => {
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
    await B().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento(A(), '2026-01-01', [
      { cuenta: '2403', debe: 1000 },
      { cuenta: '5720', debe: 500 },
      { cuenta: '1000', haber: 1500 },
    ]);
    await asiento(B(), '2026-01-01', [
      { cuenta: '5720', debe: 1500 },
      { cuenta: '1000', haber: 1500 },
    ]);
    await asiento(B(), '2026-06-30', [
      { cuenta: '5720', debe: 300 },
      { cuenta: '7050', haber: 300 },
    ]);
    const g = await grupo({
      participacionPct: 40,
      metodo: 'puesta_equivalencia',
      fechaAdquisicion: '2026-01-01',
      costeInversion: 1000,
      patrimonioAdquisicion: 1500,
      ajusteValorRazonable: 500,
      vidaUtilFondoComercioMeses: 120,
    });
    const m = g.miembros.find((x) => x.companyId === companyB)!;
    expect(m.vidaUtilPlusvaliasMeses).toBeNull();

    // Vida útil de las plusvalías por PATCH con If-Match (versión positiva).
    const sinMatch = await A()
      .patch(`/holding/grupos/${g.id}/miembros/${m.id}`)
      .send({ vidaUtilPlusvaliasMeses: 120 });
    expect(sinMatch.status).toBe(428);
    const ed = await A()
      .patch(`/holding/grupos/${g.id}/miembros/${m.id}`)
      .set('If-Match', `"${m.version}"`)
      .send({ vidaUtilPlusvaliasMeses: 120 })
      .expect(200);
    expect(
      ed.body.miembros.find((x: { id: string }) => x.id === m.id),
    ).toMatchObject({ vidaUtilPlusvaliasMeses: 120, version: m.version + 1 });
    const malo = await A()
      .patch(`/holding/grupos/${g.id}/miembros/${m.id}`)
      .set('If-Match', `"${m.version + 1}"`)
      .send({ vidaUtilPlusvaliasMeses: 0 });
    expect(malo.status).toBe(400);
    rfc7807(malo);

    const pe = await A()
      .get(`/holding/grupos/${g.id}/puesta-equivalencia?${PERIODO}`)
      .expect(200);
    expect(pe.body.sociedades).toHaveLength(1);
    expect(pe.body.sociedades[0]).toMatchObject({
      companyId: companyB,
      plusvaliasAsignadas: 200,
      fondoComercioImplicito: 200,
      vidaUtilPlusvaliasMeses: 120,
      vidaUtilFondoComercioMeses: 120,
      amortizacionPlusvaliasPeriodo: 19.99,
      amortizacionFondoComercioPeriodo: 19.99,
      valorAntesAjustes: 1120,
      valorParticipacion: 1080.02,
      resultadoParticipacion: 120,
      resultadoAtribuido: 80.02,
    });
    const estados = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(estados.body.totales.descuadreBalance).toBe(0);
    expect(estados.body.resultadoAtribuidoDominante).toBe(80.02);

    // Deterioro del fondo de comercio implícito (antes: no aplicaba a la PE).
    const excede = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 500,
        motivo: 'Excesivo',
      });
    expect(excede.status).toBe(422);
    expect(excede.body.errorCode).toBe('GOODWILL_IMPAIRMENT_EXCEEDS');
    rfc7807(excede);
    await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 50,
        motivo: 'Test PE',
      })
      .expect(201);
    const conDet = await A()
      .get(`/holding/grupos/${g.id}/puesta-equivalencia?${PERIODO}`)
      .expect(200);
    const s = conDet.body.sociedades[0];
    expect(s.deterioroPeriodo).toBe(50);
    expect(s.deterioros).toHaveLength(1);
    // Tras el deterioro, el neto (150) se amortiza en la vida restante:
    // 120 − 19,99 (plusvalías) − 17,34 (fondo de comercio) − 50 = 32,67.
    expect(s.amortizacionFondoComercioPeriodo).toBe(17.34);
    expect(s.resultadoAtribuido).toBe(32.67);
    const n = await A()
      .get(`/holding/grupos/${g.id}/nofcac?${PERIODO}`)
      .expect(200);
    expect(
      n.body.pyg.find((l: { clave: string }) => l.clave === 'P.19D').importe,
    ).toBe(-50);
    expect(n.body.cuadraBalance).toBe(true);
    expect(n.body.cuadraPyg).toBe(true);
    expect(await integra()).toBe(true);
  });

  it('NOFCAC completo: comparativa, ECPN, EFE y memoria; exportación determinista y periodo cerrado', async () => {
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
    await B().post('/contabilidad/cuentas/inicializar').expect(200);
    await asiento(A(), '2025-01-01', [
      { cuenta: '5720', debe: 5000 },
      { cuenta: '1000', haber: 5000 },
    ]);
    await asiento(A(), '2025-06-01', [
      { cuenta: '5720', debe: 300 },
      { cuenta: '7050', haber: 300 },
    ]);
    await asiento(A(), '2026-03-01', [
      { cuenta: '2130', debe: 1000 },
      { cuenta: '5720', haber: 1000 },
    ]);
    await asiento(A(), '2026-05-01', [
      { cuenta: '5720', debe: 200 },
      { cuenta: '7050', haber: 200 },
    ]);
    await asiento(A(), '2026-07-01', [
      { cuenta: '5720', debe: 500 },
      { cuenta: '1000', haber: 500 },
    ]);
    const g = await grupo();

    const r = await A()
      .get(`/holding/grupos/${g.id}/nofcac/completo?${PERIODO}`)
      .expect(200);
    const de = (ls: { clave: string }[], k: string) =>
      ls.find((l) => l.clave === k) as
        { importe: number; importeAnterior: number | null } | undefined;
    expect(r.body.comparativa).toMatchObject({
      desde: '2025-01-01',
      hasta: '2025-12-31',
      origen: 'calculo',
    });
    expect(de(r.body.activo, 'B.VII')).toMatchObject({
      importe: 5000,
      importeAnterior: 5300,
    });
    expect(de(r.body.patrimonioNetoPasivo, 'PN.A1.I')).toMatchObject({
      importe: 5500,
      importeAnterior: 5000,
    });
    // ECPN: 5.300 → 6.000 (+200 resultado, +500 capital, distribución neutra).
    const fila = (k: string) =>
      r.body.ecpn.filas.find((f: { clave: string }) => f.clave === k);
    expect(fila('A').total).toBe(5300);
    expect(fila('I').total).toBe(200);
    expect(fila('II').importes.capital).toBe(500);
    expect(fila('III').total).toBe(0);
    expect(fila('B').total).toBe(6000);
    expect(r.body.ecpn.cuadra).toBe(true);
    // EFE: +200 explotación, −1.000 inversión, +500 financiación = −300.
    expect(r.body.efe).toMatchObject({
      explotacion: 200,
      inversion: -1000,
      financiacion: 500,
      aumentoNeto: -300,
      efectivoInicial: 5300,
      efectivoFinal: 5000,
      cuadra: true,
    });
    expect(r.body.memoria.perimetro).toHaveLength(2);
    expect(r.body.memoria.totales.ajustesTransitoAplicados).toBe(0);

    // Exportación completa determinista y la básica sin cambios de formato.
    const url = `/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=csv&alcance=completo`;
    const csv1 = await A().get(url).expect(200);
    const csv2 = await A().get(url).expect(200);
    expect(csv1.text).toBe(csv2.text);
    expect(csv1.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv1.headers['x-content-sha256']).toBe(
      csv2.headers['x-content-sha256'],
    );
    expect(csv1.headers['content-disposition']).toContain('nofcac-completo-');
    expect(csv1.text).toMatch(
      /balance_activo;B\.VII;[^;\r\n]*;;5000,00;5300,00/,
    );
    expect(csv1.text).toContain('ecpn;B;');
    expect(csv1.text).toContain('efe;E;');
    const basico = await A()
      .get(`/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=csv`)
      .expect(200);
    expect(basico.text).not.toContain('ecpn;');
    const json = await A()
      .get(
        `/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=json&alcance=completo`,
      )
      .expect(200);
    expect(JSON.parse(json.text)).toMatchObject({ alcance: 'completo' });
    const alcanceMalo = await A().get(
      `/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&alcance=total`,
    );
    expect(alcanceMalo.status).toBe(400);
    rfc7807(alcanceMalo);

    // Cierre: el completo sale del snapshot y no se aplican ajustes de tránsito.
    await A()
      .post(`/holding/grupos/${g.id}/cierres`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ ...CUERPO, forzar: true })
      .expect(201);
    const cerrado = await A()
      .get(`/holding/grupos/${g.id}/nofcac/completo?${PERIODO}`)
      .expect(200);
    expect(cerrado.body.cerrado).toBe(true);
    expect(cerrado.body.activo).toEqual(r.body.activo);
    const bloqueado = await A()
      .post(`/holding/grupos/${g.id}/intercompania/ajustes-transito`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(CUERPO);
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.errorCode).toBe('CONSOLIDATION_PERIOD_CLOSED');
    rfc7807(bloqueado);
    const exp = (await auditoria('consolidated_statements', g.id)).filter(
      (t) => t.action === 'export',
    ) as unknown as { meta: { alcance?: string } }[];
    expect(exp).toHaveLength(4);
    expect(exp.filter((t) => t.meta.alcance === 'completo')).toHaveLength(3);
    expect(await integra()).toBe(true);
  });
});
