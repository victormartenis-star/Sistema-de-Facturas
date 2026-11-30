import { INestApplication } from '@nestjs/common';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 12: EFE por el método directo cuadrado con 57x y con el indirecto,
 * retenciones de garantía como partidas abiertas con su estado (liberación
 * por hito del Project System) sin doble cómputo, y conciliación auxiliar ↔
 * mayor por tercero y factura con lo «sin documento» separado.
 */
describe('Fase 12: EFE directo, retenciones en cartera y conciliación por factura (integración)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    token = (
      await registerUser(app, { email: `f12-${Date.now()}@test.dintel.es` })
    ).accessToken;
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
  });

  const A = () => authed(app, token);
  const u = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const interfaz = () =>
    A().post('/contabilidad/interfaz/contabilizar').expect(200);

  async function venta(
    obraId: string,
    clienteId: string,
    base: number,
    issueDate: string,
    retencion?: { pct: number; libera: string },
  ) {
    const f = await A()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: clienteId,
        invoiceNumber: `FV-${u()}`,
        issueDate,
        dueDate: '2026-12-31',
        ...(retencion
          ? {
              retentionPct: retencion.pct,
              retentionReleaseDate: retencion.libera,
            }
          : {}),
        lines: [
          {
            description: 'Certificación',
            baseAmount: base,
            vatPct: 21,
            projectId: obraId,
          },
        ],
      })
      .expect(201);
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    return f.body as { id: string; invoiceNumber: string };
  }

  type Partida = {
    id: string;
    invoiceId: string;
    kind: 'ordinario' | 'retencion';
    pendiente: number;
  };

  it('retenciones como partidas abiertas, conciliación por factura y EFE directo cuadrados', async () => {
    const obra = await createProject(app, token);
    const cliente = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Promotora Doce SA',
      taxId: 'A11112222',
    });
    const f1 = await venta(obra.id, cliente.id, 1000, '2026-03-01', {
      pct: 5,
      libera: '2027-06-30',
    });
    const f2 = await venta(obra.id, cliente.id, 500, '2026-03-05');
    await interfaz();

    const partidas = (
      await A()
        .get('/cartera/partidas?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body.partidas as Partida[];
    const ord1 = partidas.find(
      (p) => p.invoiceId === f1.id && p.kind === 'ordinario',
    )!;
    const ret1 = partidas.find(
      (p) => p.invoiceId === f1.id && p.kind === 'retencion',
    )!;
    const ord2 = partidas.find((p) => p.invoiceId === f2.id)!;
    expect(ret1.pendiente).toBeGreaterThan(0);

    // Cobro parcial de F1 y anticipo del cliente aplicado a F2.
    await A()
      .post(`/treasury/milestones/${ord1.id}/liquidaciones`)
      .send({ importe: 600, fecha: '2026-03-15' })
      .expect(201);
    const claveAnticipo = `ant-${u()}`;
    const anticipo = await A()
      .post('/cartera/anticipos')
      .set('Idempotency-Key', claveAnticipo)
      .send({
        tipo: 'clientes',
        contactId: cliente.id,
        importe: 100,
        fecha: '2026-03-20',
      })
      .expect(201);
    const replay = await A()
      .post('/cartera/anticipos')
      .set('Idempotency-Key', claveAnticipo)
      .send({
        tipo: 'clientes',
        contactId: cliente.id,
        importe: 100,
        fecha: '2026-03-20',
      })
      .expect(201);
    expect(replay.body.id).toBe(anticipo.body.id);
    await A()
      .post(`/cartera/anticipos/${anticipo.body.id}/aplicar`)
      .set('Idempotency-Key', `apl-${u()}`)
      .send({
        fecha: '2026-03-21',
        imputaciones: [{ vencimientoId: ord2.id, importe: 100 }],
      })
      .expect(200);
    // Liberación de la retención de F1 por hito.
    await A()
      .post(`/project-system/obras/${obra.id}/liberaciones`)
      .set('Idempotency-Key', `lib-${u()}`)
      .send({
        tipo: 'hito',
        fecha: '2026-04-01',
        vencimientoIds: [ret1.id],
        motivo: 'Recepción provisional de la obra',
      })
      .expect(201);
    // Tesorería sin tercero: gasto bancario y préstamo recibido.
    await A()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-04-10',
        concepto: 'Comisión bancaria',
        lineas: [
          { cuenta: '6260', debe: 10 },
          { cuenta: '5720', haber: 10 },
        ],
      })
      .expect(201);
    await A()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-04-15',
        concepto: 'Préstamo recibido',
        lineas: [
          { cuenta: '5720', debe: 1000 },
          { cuenta: '1700', haber: 1000 },
        ],
      })
      .expect(201);
    await interfaz();

    /* ── Retenciones como partidas abiertas ── */
    const antes = (
      await A()
        .get('/cartera/retenciones?tipo=clientes&fecha=2026-03-31')
        .expect(200)
    ).body;
    expect(antes.retenciones).toEqual([
      expect.objectContaining({
        id: ret1.id,
        estado: 'en_garantia',
        exigible: false,
      }),
    ]);
    const ret = (
      await A()
        .get('/cartera/retenciones?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    expect(ret.cuenta).toBe('4301');
    expect(ret.retenciones).toEqual([
      expect.objectContaining({
        id: ret1.id,
        invoiceId: f1.id,
        projectId: obra.id,
        estado: 'liberada',
        exigible: true,
        vencimiento: '2026-04-01',
        vencimientoOriginal: '2027-06-30',
        pendiente: ret1.pendiente,
        liberacion: expect.objectContaining({
          tipo: 'hito',
          fecha: '2026-04-01',
        }),
      }),
    ]);
    expect(ret).toMatchObject({
      total: ret1.pendiente,
      exigible: ret1.pendiente,
      noExigible: 0,
    });
    // Sin doble cómputo: es el mismo pendiente de retención de las partidas.
    const tras = (
      await A()
        .get('/cartera/partidas?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    const retPartidas = (tras.partidas as Partida[])
      .filter((p) => p.kind === 'retencion')
      .reduce((s, p) => s + Math.round(p.pendiente * 100), 0);
    expect(Math.round(ret.total * 100)).toBe(retPartidas);
    const ag = (
      await A()
        .get('/cartera/antiguedad?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    expect(Math.round(ag.totales.total * 100)).toBe(
      Math.round(tras.total * 100),
    );

    /* ── Conciliación por factura ── */
    const docs = (
      await A()
        .get('/cartera/conciliacion/documentos?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    expect(docs).toMatchObject({ cuadra: true, documentosDescuadrados: 0 });
    const t = docs.terceros.find(
      (x: { contactId: string | null }) => x.contactId === cliente.id,
    );
    const d1 = t.documentos.find(
      (d: { invoiceId: string }) => d.invoiceId === f1.id,
    );
    const d2 = t.documentos.find(
      (d: { invoiceId: string }) => d.invoiceId === f2.id,
    );
    expect(d1).toMatchObject({
      importe: 1210,
      cobradoPagado: 600,
      pendienteRetencion: ret1.pendiente,
      pendiente: 610,
      mayor: 610,
      cuadra: true,
    });
    expect(d2).toMatchObject({
      importe: 605,
      anticiposAplicados: 100,
      pendiente: 505,
      mayor: 505,
      cuadra: true,
    });
    expect(t).toMatchObject({ sinDocumento: 0, auxiliar: 1115, mayor: 1115 });
    // Coherente con la conciliación por tercero.
    const porTercero = (
      await A()
        .get('/cartera/conciliacion?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    expect(porTercero.cuadra).toBe(true);

    // Un apunte manual en 4300 sin documento: se separa y descuadra.
    await A()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-05-01',
        concepto: 'Ajuste manual a clientes',
        lineas: [
          { cuenta: '4300', debe: 25.5 },
          { cuenta: '7780', haber: 25.5 },
        ],
      })
      .expect(201);
    const conAjuste = (
      await A()
        .get('/cartera/conciliacion/documentos?tipo=clientes&fecha=2026-11-30')
        .expect(200)
    ).body;
    expect(conAjuste.cuadra).toBe(false);
    expect(conAjuste.documentosDescuadrados).toBe(0);
    expect(conAjuste.totales.diferencia).toBe(25.5);
    expect(
      conAjuste.terceros.find(
        (x: { sinDocumento: number }) => x.sinDocumento === 25.5,
      ),
    ).toBeDefined();

    /* ── EFE por el método directo ── */
    const efe = (
      await A().get('/contabilidad/ejercicios/2026/efe-directo').expect(200)
    ).body;
    expect(efe).toMatchObject({
      variacionEfectivo: 1690,
      cuadraConIndirecto: true,
      metodoDirecto: {
        cuadra: true,
        total: 1690,
        explotacion: { cobrosClientes: 700, pagosProveedores: -10 },
        financiacion: { cobros: 1000, total: 1000 },
      },
    });
    const csv = await A()
      .get('/contabilidad/ejercicios/2026/cuentas-anuales/exportar?formato=csv')
      .expect(200);
    expect(csv.text).toContain('directo_explotacion');
    expect(csv.headers['x-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
    const csv2 = await A()
      .get('/contabilidad/ejercicios/2026/cuentas-anuales/exportar?formato=csv')
      .expect(200);
    expect(csv2.headers['x-content-sha256']).toBe(
      csv.headers['x-content-sha256'],
    );

    // Permisos: el lector consulta; el rol obra no accede a la cartera.
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .get('/cartera/retenciones?tipo=clientes')
      .expect(200);
    const obraUser = await createUserWithRole(app, token, 'obra');
    await authed(app, obraUser.accessToken)
      .get('/cartera/conciliacion/documentos?tipo=clientes')
      .expect(403);
    const mal = await A().get('/cartera/retenciones?tipo=otros');
    expect(mal.status).toBe(400);
    expect(mal.headers['content-type']).toContain('application/problem+json');

    const integ = await A().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
