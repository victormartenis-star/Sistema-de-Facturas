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
 * Fase 19 (Controlling analítico avanzado): centro de coste en facturas de
 * compra hasta el asiento y la analítica sin duplicar coste, reimputación
 * con storno y nuevo asiento (If-Match, idempotencia, periodo cerrado),
 * ciclos de reparto multi-segmento en cascada con reversión por la máquina
 * de estados, y presupuesto por centro frente a real con desviación.
 */
describe('Fase 19: controlling analítico avanzado (integración)', () => {
  let app: INestApplication;
  let token: string;
  let p1: string;
  let p2: string;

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
      await registerUser(app, { email: `f19-${Date.now()}@test.dintel.es` })
    ).accessToken;
    await A().post('/contabilidad/cuentas/inicializar').expect(200);
    p1 = (await createProject(app, token, { code: 'OB-1' })).id;
    p2 = (await createProject(app, token, { code: 'OB-2' })).id;
  });

  const A = () => authed(app, token);
  const clave = () => crypto.randomUUID();
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const ANIO = { desde: '2026-01-01', hasta: '2026-12-31' };
  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };

  async function centro(body: Record<string, unknown>) {
    const r = await A()
      .post('/control-analitico/centros')
      .set('Idempotency-Key', clave())
      .send(body)
      .expect(201);
    return r.body as { id: string; version: number };
  }

  const saldo = async (id: string, p = ANIO) => {
    const r = await A()
      .get(
        `/control-analitico/centros/saldos?desde=${p.desde}&hasta=${p.hasta}`,
      )
      .expect(200);
    return r.body.find((s: { centroId: string }) => s.centroId === id) as {
      primario: number;
      recibido: number;
      repartido: number;
      saldo: number;
    };
  };

  async function gasto(
    fecha: string,
    cuenta: string,
    importe: number,
    extra: Record<string, unknown> = {},
  ) {
    await A()
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: `Gasto ${cuenta}`,
        lineas: [
          { cuenta, debe: importe, ...extra },
          { cuenta: '5720', haber: importe },
        ],
      })
      .expect(201);
  }

  /** Compra aprobada: pedido, albarán validado y factura con sus líneas. */
  async function compra(lines: Record<string, unknown>[], base: number) {
    const proveedor = await createContact(app, token, {
      kind: 'proveedor',
      legalName: `Proveedor ${u()}`,
      taxId: `B${String(Date.now()).slice(-8)}`,
    });
    const pedido = await A()
      .post('/purchase-orders')
      .send({
        projectId: p1,
        contactId: proveedor.id,
        orderDate: '2026-03-01',
        description: 'Gastos generales',
        amount: base,
      })
      .expect(201);
    const alb = await A()
      .post('/delivery-notes')
      .send({
        contactId: proveedor.id,
        orderId: pedido.body.id,
        noteNumber: `ALB-${u()}`,
        noteDate: '2026-03-05',
        amount: base,
      })
      .expect(201);
    await A().post(`/delivery-notes/${alb.body.id}/validar`).expect(201);
    const f = await A()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: proveedor.id,
        invoiceNumber: `FC-${u()}`,
        issueDate: '2026-03-12',
        deliveryNoteIds: [alb.body.id],
        lines,
      });
    return { f, proveedorId: proveedor.id };
  }

  it('centro de coste en la compra: asiento, analítica sin duplicar y reimputación con storno', async () => {
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['60'],
    });
    const inf = await centro({ codigo: 'INF', nombre: 'Informática' });
    const parque = await centro({ codigo: 'PARQUE', nombre: 'Parque' });

    // Validación: obra y centro a la vez y centro en una venta, 422.
    const ambos = await compra(
      [
        {
          description: 'Mal',
          baseAmount: 100,
          vatPct: 21,
          projectId: p1,
          costCenterId: inf.id,
        },
      ],
      100,
    );
    expect(ambos.f.status).toBe(422);
    expect(ambos.f.body.errorCode).toBe('COST_CENTER_PROJECT_CONFLICT');
    rfc7807(ambos.f);
    const cliente = await createContact(app, token, {
      kind: 'cliente',
      legalName: `Cliente ${u()}`,
      taxId: 'B11111111',
    });
    const venta = await A()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `FV-${u()}`,
        issueDate: '2026-03-12',
        lines: [
          {
            description: 'Venta',
            baseAmount: 10,
            vatPct: 21,
            costCenterId: inf.id,
          },
        ],
      });
    expect(venta.status).toBe(422);
    expect(venta.body.errorCode).toBe('COST_CENTER_INVOICE_KIND_INVALID');

    const { f } = await compra(
      [
        {
          description: 'Licencias',
          baseAmount: 1000,
          vatPct: 21,
          costCenterId: inf.id,
        },
        {
          description: 'Material obra',
          baseAmount: 500,
          vatPct: 21,
          projectId: p1,
        },
        { description: 'Varios', baseAmount: 200, vatPct: 21 },
      ],
      1700,
    );
    expect(f.status).toBe(201);
    const licencias = f.body.lines.find(
      (l: { description: string }) => l.description === 'Licencias',
    );
    expect(licencias).toMatchObject({
      costCenterId: inf.id,
      costCenterCode: 'INF',
    });
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    await A().post('/contabilidad/interfaz/contabilizar').expect(200);

    // El centro explícito gana a la cuenta asignada: ADM solo recibe 200.
    expect(await saldo(inf.id)).toMatchObject({ primario: 1000 });
    expect(await saldo(adm.id)).toMatchObject({ primario: 200 });

    // Reimputación: If-Match exigible, idempotente, storno + nuevo asiento.
    const factura = (await A().get(`/invoices/${f.body.id}`).expect(200)).body;
    const cuerpo = {
      lineas: [{ lineaId: licencias.id, costCenterId: parque.id }],
      motivo: 'Las licencias son del parque',
    };
    await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .send(cuerpo)
      .expect(428);
    const vieja = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version + 4}"`)
      .send(cuerpo);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const conObra = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .send({
        lineas: [
          {
            lineaId: f.body.lines.find(
              (l: { projectId: string | null }) => l.projectId,
            ).id,
            costCenterId: parque.id,
          },
        ],
        motivo: 'Mal',
      });
    expect(conObra.status).toBe(422);
    expect(conObra.body.errorCode).toBe('COST_CENTER_PROJECT_CONFLICT');
    const k = clave();
    const r = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(200);
    expect(r.body).toMatchObject({
      version: factura.version + 1,
      traslados: [{ desde: inf.id, hacia: parque.id, importe: 1000 }],
      asientoId: expect.any(String),
      asientoAnuladoId: expect.any(String),
    });
    const replay = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(200);
    expect(replay.body).toEqual(r.body);
    expect(await saldo(inf.id)).toMatchObject({ primario: 0 });
    expect(await saldo(parque.id)).toMatchObject({ primario: 1000 });
    expect(await saldo(adm.id)).toMatchObject({ primario: 200 });
    // La interfaz no vuelve a contabilizar nada (un solo asiento vivo).
    const interfaz = await A()
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);
    expect(interfaz.body.contabilizados).toBe(0);

    // Periodo cerrado: no se reimputa.
    await A().post('/contabilidad/periodos/2026/3/cerrar').expect(200);
    const cerrado = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${r.body.version}"`)
      .send({
        lineas: [{ lineaId: licencias.id, costCenterId: inf.id }],
        motivo: 'Vuelta',
      });
    expect(cerrado.status).toBe(409);
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    rfc7807(cerrado);
    expect(await saldo(parque.id)).toMatchObject({ primario: 1000 });

    // Auditoría con antes/después y cadena íntegra.
    const traza = (
      await A()
        .get(`/audit?entityType=invoice&entityId=${f.body.id}&limit=50`)
        .expect(200)
    ).body as {
      action: string;
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
    const cambio = traza.find((t) => t.newData && 'traslados' in t.newData);
    expect(cambio?.oldData).toMatchObject({
      lineas: [{ lineaId: licencias.id, costCenterId: inf.id }],
    });
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('ciclo multi-segmento en cascada, ejecución y reversión', async () => {
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['62'],
    });
    const parque = await centro({ codigo: 'PARQUE', nombre: 'Parque' });
    await gasto('2026-03-10', '6220', 1000);
    await gasto('2026-03-12', '6400', 300, { costCenterId: parque.id });

    const c = await A()
      .post('/control-analitico/ciclos')
      .set('Idempotency-Key', clave())
      .send({
        codigo: 'CASCADA',
        nombre: 'Administración → parque → obras',
        tipo: 'distribucion',
        criterio: 'porcentaje',
        emisores: [adm.id],
        receptores: [
          { costCenterId: parque.id, pesoPct: 50 },
          { projectId: p1, pesoPct: 50 },
        ],
      })
      .expect(201);
    const segmento2 = {
      nombre: 'Parque a obras',
      criterio: 'porcentaje',
      emisores: [parque.id],
      receptores: [
        { projectId: p1, pesoPct: 25 },
        { projectId: p2, pesoPct: 75 },
      ],
    };
    // Sin retorno: el segmento 2 no puede repartir al emisor del 1.
    const retorno = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${c.body.version}"`)
      .send({
        segmentos: [
          {
            ...segmento2,
            receptores: [{ costCenterId: adm.id, pesoPct: 100 }],
          },
        ],
      });
    expect(retorno.status).toBe(422);
    expect(retorno.body.errorCode).toBe('ALLOCATION_SEGMENT_INVALID');
    rfc7807(retorno);
    await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .send({ segmentos: [segmento2] })
      .expect(428);
    const conSeg = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${c.body.version}"`)
      .set('Idempotency-Key', clave())
      .send({ segmentos: [segmento2] })
      .expect(200);
    expect(conSeg.body.version).toBe(c.body.version + 1);
    expect(conSeg.body.segmentos).toHaveLength(1);
    expect(conSeg.body.segmentos[0]).toMatchObject({
      seq: 2,
      criterio: 'porcentaje',
    });

    const sim = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/simular`)
      .send(ANIO)
      .expect(200);
    expect(sim.body.porSegmento).toEqual([
      { seq: 1, total: 1000, sinSaldo: false },
      { seq: 2, total: 800, sinSaldo: false },
    ]);
    expect(sim.body.imputadoObras).toBe(1300);
    const recibe = (k: string) =>
      sim.body.porReceptor.find((x: { clave: string }) => x.clave === k)
        .importe;
    expect(recibe(`obra:${p1}`)).toBe(700);
    expect(recibe(`obra:${p2}`)).toBe(600);

    const run = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/ejecutar`)
      .set('Idempotency-Key', clave())
      .send(ANIO)
      .expect(201);
    expect(await saldo(adm.id)).toMatchObject({ repartido: 1000, saldo: 0 });
    expect(await saldo(parque.id)).toMatchObject({
      primario: 300,
      recibido: 500,
      repartido: 800,
      saldo: 0,
    });
    const detalle = await A()
      .get(`/control-analitico/ejecuciones/${run.body.id}`)
      .expect(200);
    expect(
      [
        ...new Set(
          detalle.body.lineas.map((l: { segmento: number }) => l.segmento),
        ),
      ].sort(),
    ).toEqual([1, 2]);
    const coste = await A()
      .get('/control-analitico/coste-obras?hasta=2026-12-31')
      .expect(200);
    const ind = (id: string) =>
      coste.body.find((x: { projectId: string }) => x.projectId === id)
        .indirectos;
    expect(ind(p1)).toBe(700);
    expect(ind(p2)).toBe(600);

    // Reversión (máquina de estados): todo vuelve a su origen.
    const rev = await A()
      .post(`/control-analitico/ejecuciones/${run.body.id}/revertir`)
      .set('If-Match', `"${run.body.version}"`)
      .send({ motivo: 'Pesos provisionales' })
      .expect(200);
    expect(rev.body).toMatchObject({ estado: 'revertido', version: 2 });
    expect(await saldo(adm.id)).toMatchObject({ saldo: 1000 });
    expect(await saldo(parque.id)).toMatchObject({ saldo: 300, recibido: 0 });

    // Lista vacía: el ciclo vuelve a ser simple.
    const simple = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${conSeg.body.version}"`)
      .send({ segmentos: [] })
      .expect(200);
    expect(simple.body.segmentos).toBeUndefined();
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('presupuesto por centro: anual y mensual, real, desviación y concurrencia', async () => {
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['62'],
    });
    await gasto('2026-03-10', '6220', 1000);
    const anual = await A()
      .post('/control-analitico/presupuestos')
      .set('Idempotency-Key', clave())
      .send({ centroId: adm.id, ejercicio: 2026, mes: 0, importe: 12000 })
      .expect(201);
    expect(anual.body).toMatchObject({ mes: 0, importe: 12000, version: 1 });
    const dup = await A()
      .post('/control-analitico/presupuestos')
      .send({ centroId: adm.id, ejercicio: 2026, mes: 0, importe: 1 });
    expect(dup.status).toBe(409);
    expect(dup.body.errorCode).toBe('COST_CENTER_BUDGET_DUPLICATE');
    rfc7807(dup);
    const marzo = await A()
      .post('/control-analitico/presupuestos')
      .set('Idempotency-Key', clave())
      .send({ centroId: adm.id, ejercicio: 2026, mes: 3, importe: 500 })
      .expect(201);

    const ctrl = await A()
      .get('/control-analitico/presupuestos/control?ejercicio=2026&mesHasta=3')
      .expect(200);
    const fila = ctrl.body.centros.find(
      (x: { centroId: string }) => x.centroId === adm.id,
    );
    // 11.500 en 11 meses: 1.045,46 los cinco primeros libres; marzo 500.
    expect(fila.meses).toEqual([
      { mes: 1, presupuesto: 1045.46, real: 0, desviacion: -1045.46 },
      { mes: 2, presupuesto: 1045.46, real: 0, desviacion: -1045.46 },
      { mes: 3, presupuesto: 500, real: 1000, desviacion: 500 },
    ]);
    expect(fila).toMatchObject({
      presupuestoAnual: 12000,
      presupuesto: 2590.92,
      real: 1000,
      desviacion: -1590.92,
      consumoPct: 38.6,
      estado: 'dentro',
    });

    // Concurrencia: If-Match exigible y versión obsoleta.
    await A()
      .patch(`/control-analitico/presupuestos/${marzo.body.id}`)
      .send({ importe: 800 })
      .expect(428);
    const ok = await A()
      .patch(`/control-analitico/presupuestos/${marzo.body.id}`)
      .set('If-Match', '"1"')
      .send({ importe: 800 })
      .expect(200);
    expect(ok.body).toMatchObject({ importe: 800, version: 2 });
    const obsoleta = await A()
      .patch(`/control-analitico/presupuestos/${marzo.body.id}`)
      .set('If-Match', '"1"')
      .send({ importe: 900 });
    expect(obsoleta.status).toBe(409);
    expect(obsoleta.body.errorCode).toBe('VERSION_CONFLICT');

    // El lector consulta pero no presupuesta.
    const lector = await createUserWithRole(app, token, 'lector');
    const L = authed(app, lector.accessToken);
    await L.get(
      '/control-analitico/presupuestos/control?ejercicio=2026',
    ).expect(200);
    const prohibido = await L.post('/control-analitico/presupuestos').send({
      centroId: adm.id,
      ejercicio: 2026,
      mes: 4,
      importe: 1,
    });
    expect(prohibido.status).toBe(403);

    const traza = (
      await A()
        .get(`/audit?entityType=cost_center_budget&entityId=${marzo.body.id}`)
        .expect(200)
    ).body as { action: string; oldData: Record<string, unknown> | null }[];
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(traza.find((t) => t.action === 'update')?.oldData).toMatchObject({
      importe: '500.00',
    });
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });
});
