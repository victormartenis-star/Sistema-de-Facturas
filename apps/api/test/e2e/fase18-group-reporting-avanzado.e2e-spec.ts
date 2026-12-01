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
 * Fase 18 (Group Reporting avanzado): casación intragrupo documento a
 * documento con diferencias explicadas, eliminaciones aplicadas sin
 * duplicar al re-ejecutar, primera consolidación a valor razonable con fondo
 * de comercio amortizado y deteriorado, estados NOFCAC deterministas,
 * concurrencia, idempotencia, RFC 7807 y cadena de auditoría.
 */
describe('Fase 18: Group Reporting avanzado (integración)', () => {
  let app: INestApplication;
  let companyB: string;
  const NIF_A = 'B00000000';
  const NIF_B = 'B99999999';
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
        name: 'Filial Fase 18 SL',
        taxId: 'B-99.999.999',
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
    emailA = `f18-a-${Date.now()}@test.dintel.es`;
    tokenA = (await registerUser(app, { email: emailA, password: PASSWORD }))
      .accessToken;
    const db = getDb();
    const [ua] = await db.select().from(users).where(eq(users.email, emailA));
    const emailB = `f18-b-${Date.now()}@test.dintel.es`;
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

  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };
  const auditoria = async (entityType: string, entityId: string) =>
    (
      await A()
        .get(`/audit?entityType=${entityType}&entityId=${entityId}&limit=200`)
        .expect(200)
    ).body as { action: string; newData: Record<string, unknown> | null }[];
  const integra = async () =>
    (await A().get('/audit/verify-integrity').expect(200)).body.integra;

  let clienteFilial: string | null = null;
  async function ventaA(numero: string, base: number) {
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
  }

  let proveedorMatriz: string | null = null;
  async function compraB(numero: string, base: number) {
    proveedorMatriz ??= (
      await createContact(app, tokenB, {
        kind: 'proveedor',
        legalName: `Proveedor ${u()}`,
        taxId: NIF_A,
      })
    ).id;
    const proveedor = { id: proveedorMatriz };
    const obra = await createProject(app, tokenB, { code: `OB-${u()}` });
    const pedido = await B()
      .post('/purchase-orders')
      .send({
        projectId: obra.id,
        contactId: proveedor.id,
        orderDate: '2026-03-01',
        description: 'Servicios intragrupo',
        amount: base,
      })
      .expect(201);
    const alb = await B()
      .post('/delivery-notes')
      .send({
        contactId: proveedor.id,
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
        contactId: proveedor.id,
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
  }

  /** B autoriza a A; A crea el grupo e integra a B con los parámetros dados. */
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
        ajusteValorRazonable: number | null;
        vidaUtilFondoComercioMeses: number | null;
      }[];
    };
  }

  it('casación documento a documento y eliminaciones aplicadas sin duplicar al re-ejecutar', async () => {
    await ventaA('FV-1', 1000);
    await ventaA('FV-2', 500);
    await compraB('fv 1', 1000);
    await compraB('FV-2', 480);
    await compraB('FV-9', 50);
    const g = await grupo();

    const cas = await A()
      .get(`/holding/grupos/${g.id}/intercompania/casacion?${PERIODO}`)
      .expect(200);
    expect(cas.body.conDiferencias).toBe(true);
    expect(cas.body.pares).toHaveLength(1);
    const par = cas.body.pares[0];
    expect(par).toMatchObject({
      comprador: companyB,
      ventas: 1500,
      compras: 1530,
      diferencia: -30,
      porClase: {
        casada: { partidas: 1, importe: 0 },
        diferencia_importe: { partidas: 1, importe: 20 },
        diferencia_periodo: { partidas: 0, importe: 0 },
        solo_vendedor: { partidas: 0, importe: 0 },
        solo_comprador: { partidas: 1, importe: -50 },
      },
    });
    expect(par.partidas.map((p: { numero: string }) => p.numero)).toEqual([
      'FV1',
      'FV2',
      'FV9',
    ]);

    const antes = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(antes.body.eliminacionesAplicadas).toBe(0);

    // Aplicar con Idempotency-Key: crea operaciones y saldos; el reintento
    // con la misma clave devuelve la misma respuesta.
    const clave = crypto.randomUUID();
    const ap = await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', clave)
      .send({ desde: '2026-01-01', hasta: '2026-12-31' })
      .expect(200);
    expect(ap.body).toMatchObject({
      creadas: 2,
      sustituidas: 0,
      sinCambios: 0,
      anuladas: 0,
    });
    const ops = ap.body.eliminaciones.find(
      (e: { tipo: string }) => e.tipo === 'operaciones',
    );
    expect(ops).toMatchObject({
      importe: 1530,
      diferencia: 30,
      estado: 'aplicada',
      version: 1,
    });
    const replay = await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', clave)
      .send({ desde: '2026-01-01', hasta: '2026-12-31' })
      .expect(200);
    expect(replay.body).toEqual(ap.body);
    // Re-ejecutar sin cambios: nada nuevo.
    const otra = await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-12-31' })
      .expect(200);
    expect(otra.body).toMatchObject({
      creadas: 0,
      sustituidas: 0,
      sinCambios: 2,
      anuladas: 0,
    });
    const tras = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(tras.body.eliminacionesAplicadas).toBe(2);
    expect(tras.body.eliminacionesAutomaticas).toBe(
      antes.body.eliminacionesAutomaticas,
    );
    expect(tras.body.totales).toEqual(antes.body.totales);

    // Cambian los datos: se sustituyen, sin duplicados.
    await ventaA('FV-3', 100);
    const sust = await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-12-31' })
      .expect(200);
    expect(sust.body).toMatchObject({
      creadas: 0,
      sustituidas: 2,
      sinCambios: 0,
    });
    const lista = await A()
      .get(`/holding/grupos/${g.id}/intercompania/eliminaciones?${PERIODO}`)
      .expect(200);
    const aplicadas = lista.body.filter(
      (e: { estado: string }) => e.estado === 'aplicada',
    );
    expect(aplicadas).toHaveLength(2);
    expect(lista.body).toHaveLength(4);
    expect(
      aplicadas.find((e: { tipo: string }) => e.tipo === 'operaciones').importe,
    ).toBe(1600);

    // Anular: If-Match viejo → 409 VERSION_CONFLICT; bueno → anulada; otra vez → 409.
    const e = aplicadas[0];
    const vieja = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/eliminaciones/${e.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', `"${e.version + 3}"`)
      .send({ motivo: 'Revisión' });
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const anulada = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/eliminaciones/${e.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', `"${e.version}"`)
      .send({ motivo: 'Revisión' })
      .expect(200);
    expect(anulada.body).toMatchObject({
      estado: 'anulada',
      motivoAnulacion: 'Revisión',
      version: e.version + 1,
    });
    const otraVez = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/eliminaciones/${e.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ motivo: 'Revisión' });
    expect(otraVez.status).toBe(409);
    expect(otraVez.body.errorCode).toBe('INTERCOMPANY_ELIMINATION_CANCELLED');
    rfc7807(otraVez);
    const nada = await A()
      .post(
        `/holding/grupos/${g.id}/intercompania/eliminaciones/${crypto.randomUUID()}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ motivo: 'Revisión' });
    expect(nada.status).toBe(404);
    expect(nada.body.errorCode).toBe('INTERCOMPANY_ELIMINATION_NOT_FOUND');

    // Permisos: el lector sin permiso de consolidación de B no ve sus
    // documentos (403 semántico) y, por rol, no aplica eliminaciones.
    const lector = await createUserWithRole(app, tokenA, 'lector');
    const L = authed(app, lector.accessToken);
    const sinPermiso = await L.get(
      `/holding/grupos/${g.id}/intercompania/casacion?${PERIODO}`,
    );
    expect(sinPermiso.status).toBe(403);
    expect(sinPermiso.body.errorCode).toBe('HOLDING_COMPANY_ACCESS_DENIED');
    rfc7807(sinPermiso);
    const prohibido = await L.post(
      `/holding/grupos/${g.id}/intercompania/eliminaciones`,
    )
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(prohibido.status).toBe(403);
    // La filial no ve el grupo de la matriz.
    expect(
      (
        await B().get(
          `/holding/grupos/${g.id}/intercompania/casacion?${PERIODO}`,
        )
      ).status,
    ).toBe(404);

    // Auditoría: alta y anulación con antes/después; cadena íntegra.
    const traza = await auditoria('intercompany_elimination', e.id);
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(traza.find((t) => t.action === 'update')?.newData).toMatchObject({
      status: 'anulada',
      motivo: 'Revisión',
    });
    expect(await integra()).toBe(true);
  });

  it('primera consolidación a valor razonable, fondo de comercio amortizado y deterioro', async () => {
    const g = await grupo({
      participacionPct: 80,
      fechaAdquisicion: '2026-01-01',
      costeInversion: 900,
      patrimonioAdquisicion: 1000,
      ajusteValorRazonable: 100,
      vidaUtilFondoComercioMeses: 120,
    });
    const m = g.miembros.find((x) => x.companyId === companyB)!;
    expect(m).toMatchObject({
      ajusteValorRazonable: 100,
      vidaUtilFondoComercioMeses: 120,
    });

    const fc = await A()
      .get(`/holding/grupos/${g.id}/fondo-comercio?${PERIODO}`)
      .expect(200);
    expect(fc.body.sociedades).toHaveLength(1);
    expect(fc.body.sociedades[0]).toMatchObject({
      companyId: companyB,
      patrimonioValorRazonable: 1100,
      fondoComercio: 20,
      diferenciaNegativa: 0,
      sociosExternosAdquisicion: 220,
      vidaUtilMeses: 120,
      finVidaUtil: '2036-01-01',
      amortizacionAnterior: 0,
      amortizacionPeriodo: 2,
      valorNetoCierre: 18,
    });

    // Deterioro: por encima del valor neto, 422; válido con Idempotency-Key.
    const excede = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 50,
        motivo: 'Test de deterioro',
      });
    expect(excede.status).toBe(422);
    expect(excede.body.errorCode).toBe('GOODWILL_IMPAIRMENT_EXCEEDS');
    rfc7807(excede);
    const clave = crypto.randomUUID();
    const det = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', clave)
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 5,
        motivo: 'Test de deterioro',
      })
      .expect(201);
    expect(det.body).toMatchObject({
      importe: 5,
      estado: 'vigente',
      version: 1,
    });
    const replay = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', clave)
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 5,
        motivo: 'Test de deterioro',
      })
      .expect(201);
    expect(replay.body.id).toBe(det.body.id);
    expect(
      (
        await A()
          .get(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
          .expect(200)
      ).body,
    ).toHaveLength(1);

    const conDet = await A()
      .get(`/holding/grupos/${g.id}/fondo-comercio?${PERIODO}`)
      .expect(200);
    expect(conDet.body.sociedades[0]).toMatchObject({ deterioroPeriodo: 5 });
    expect(conDet.body.totales.valorNetoCierre).toBeLessThan(15);
    const estados = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    expect(estados.body.deterioroFondoComercio).toBe(5);
    expect(estados.body.totales.descuadreBalance).toBe(0);

    // Sin fondo de comercio (la matriz) no se deteriora.
    const sinFc = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: g.miembros.find((x) => x.companyId !== companyB)!.companyId,
        fecha: '2026-06-30',
        importe: 1,
        motivo: 'Matriz',
      });
    expect(sinFc.status).toBe(422);
    expect(sinFc.body.errorCode).toBe('GOODWILL_NOT_APPLICABLE');

    // Anular: sin If-Match vale (versión opcional); con versión vieja, conflicto.
    const vieja = await A()
      .post(
        `/holding/grupos/${g.id}/fondo-comercio/deterioros/${det.body.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"7"')
      .send({ motivo: 'Revisado' });
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const an = await A()
      .post(
        `/holding/grupos/${g.id}/fondo-comercio/deterioros/${det.body.id}/anular`,
      )
      .set('Idempotency-Key', crypto.randomUUID())
      .set('If-Match', '"1"')
      .send({ motivo: 'Revisado' })
      .expect(200);
    expect(an.body).toMatchObject({ estado: 'anulado', version: 2 });
    const sinDet = await A()
      .get(`/holding/grupos/${g.id}/fondo-comercio?${PERIODO}`)
      .expect(200);
    expect(sinDet.body.sociedades[0]).toMatchObject({
      deterioroPeriodo: 0,
      valorNetoCierre: 18,
    });
    const traza = await auditoria('goodwill_impairment', det.body.id);
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(await integra()).toBe(true);
  });

  it('estados NOFCAC deterministas, exportación con huella y periodo cerrado', async () => {
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
    await B().post('/contabilidad/cuentas/inicializar').expect(200);
    const asiento = (
      c: ReturnType<typeof A>,
      fecha: string,
      lineas: { cuenta: string; debe?: number; haber?: number }[],
    ) =>
      c
        .post('/contabilidad/asientos')
        .send({ fecha, concepto: 'Asiento de prueba', lineas })
        .expect(201);
    await asiento(A(), '2026-01-01', [
      { cuenta: '5720', debe: 5000 },
      { cuenta: '1000', haber: 5000 },
    ]);
    await asiento(A(), '2026-01-02', [
      { cuenta: '2403', debe: 900 },
      { cuenta: '5720', haber: 900 },
    ]);
    await asiento(B(), '2026-01-01', [
      { cuenta: '5720', debe: 1000 },
      { cuenta: '1000', haber: 1000 },
    ]);
    const g = await grupo({
      participacionPct: 80,
      fechaAdquisicion: '2026-01-01',
      costeInversion: 900,
      patrimonioAdquisicion: 1000,
      ajusteValorRazonable: 100,
      vidaUtilFondoComercioMeses: 120,
    });

    const n = await A()
      .get(`/holding/grupos/${g.id}/nofcac?${PERIODO}`)
      .expect(200);
    const de = (ls: { clave: string; importe: number }[], k: string) =>
      ls.find((l) => l.clave === k)?.importe;
    expect(n.body.cuadraBalance).toBe(true);
    expect(n.body.cuadraPyg).toBe(true);
    expect(n.body.sinClasificar).toEqual([]);
    expect(de(n.body.activo, 'A.I.1')).toBe(18);
    expect(de(n.body.activo, 'A.II')).toBe(100);
    expect(de(n.body.activo, 'A.IV.2')).toBe(0);
    expect(de(n.body.activo, 'B.VII')).toBe(5100);
    expect(de(n.body.patrimonioNetoPasivo, 'PN.A1.I')).toBe(5000);
    expect(de(n.body.pyg, 'P.8')).toBe(-2);
    expect(n.body.totales).toMatchObject({
      activo: n.body.totales.patrimonioNetoPasivo,
      resultadoConsolidado: -2,
      resultadoDominante: -2,
      resultadoSociosExternos: 0,
    });

    // Exportación determinista: mismos bytes y misma huella.
    const csv1 = await A()
      .get(`/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=csv`)
      .expect(200);
    const csv2 = await A()
      .get(`/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=csv`)
      .expect(200);
    expect(csv1.headers['content-type']).toContain('text/csv');
    expect(csv1.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv1.text).toBe(csv2.text);
    expect(csv1.headers['x-content-sha256']).toBe(
      csv2.headers['x-content-sha256'],
    );
    expect(csv1.text).toContain(
      'balance_activo;A.I.1;1. Fondo de comercio de consolidación;;18,00',
    );
    const json = await A()
      .get(`/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=json`)
      .expect(200);
    expect(JSON.parse(json.text).marco).toBe('NOFCAC RD 1159/2010');
    const malo = await A().get(
      `/holding/grupos/${g.id}/nofcac/exportar?${PERIODO}&formato=xml`,
    );
    expect(malo.status).toBe(400);
    rfc7807(malo);

    // Cierre: los estados NOFCAC salen del snapshot; no se aplican eliminaciones.
    await A()
      .post(`/holding/grupos/${g.id}/cierres`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-12-31', forzar: true })
      .expect(201);
    const cerrado = await A()
      .get(`/holding/grupos/${g.id}/nofcac?${PERIODO}`)
      .expect(200);
    expect(cerrado.body.cerrado).toBe(true);
    expect(cerrado.body.activo).toEqual(n.body.activo);
    const bloqueado = await A()
      .post(`/holding/grupos/${g.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.errorCode).toBe('CONSOLIDATION_PERIOD_CLOSED');
    rfc7807(bloqueado);
    const detCerrado = await A()
      .post(`/holding/grupos/${g.id}/fondo-comercio/deterioros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        fecha: '2026-06-30',
        importe: 1,
        motivo: 'Fuera de plazo',
      });
    expect(detCerrado.status).toBe(409);
    expect(detCerrado.body.errorCode).toBe('CONSOLIDATION_PERIOD_CLOSED');
    const exp = await auditoria('consolidated_statements', g.id);
    // Dos CSV y un JSON; los CSV con la misma huella.
    const exportaciones = exp.filter(
      (t) => t.action === 'export',
    ) as unknown as {
      meta: { formato: string; sha256: string };
    }[];
    expect(exportaciones).toHaveLength(3);
    expect(
      new Set(
        exportaciones
          .filter((t) => t.meta.formato === 'csv')
          .map((t) => t.meta.sha256),
      ).size,
    ).toBe(1);
    expect(await integra()).toBe(true);
  });
});
