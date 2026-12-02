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
 * Fase 24 (Controlling analítico avanzado): reparto multi-centro de la línea
 * de factura hasta el asiento y la analítica sin duplicar coste, con
 * reimputación (If-Match, idempotencia, periodo cerrado, auditoría);
 * propagación del centro de la línea de pedido a la factura; ciclos de
 * reparto recíprocos convergentes con reversión por la máquina de estados;
 * y presupuesto por centro y clase de coste frente a real.
 */
describe('Fase 24: controlling analítico avanzado (integración)', () => {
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
      await registerUser(app, { email: `f24-${Date.now()}@test.dintel.es` })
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

  async function gasto(fecha: string, cuenta: string, importe: number) {
    await A()
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: `Gasto ${cuenta}`,
        lineas: [
          { cuenta, debe: importe },
          { cuenta: '5720', haber: importe },
        ],
      })
      .expect(201);
  }

  async function proveedor() {
    return createContact(app, token, {
      kind: 'proveedor',
      legalName: `Proveedor ${u()}`,
      taxId: `B${String(Date.now()).slice(-8)}`,
    });
  }

  /** Compra con pedido, albarán validado y factura con sus líneas. */
  async function compra(lines: Record<string, unknown>[], base: number) {
    const prov = await proveedor();
    const pedido = await A()
      .post('/purchase-orders')
      .send({
        projectId: p1,
        contactId: prov.id,
        orderDate: '2026-03-01',
        description: 'Gastos generales',
        amount: base,
      })
      .expect(201);
    const alb = await A()
      .post('/delivery-notes')
      .send({
        contactId: prov.id,
        orderId: pedido.body.id,
        noteNumber: `ALB-${u()}`,
        noteDate: '2026-03-05',
        amount: base,
      })
      .expect(201);
    await A().post(`/delivery-notes/${alb.body.id}/validar`).expect(201);
    return A()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: prov.id,
        invoiceNumber: `FC-${u()}`,
        issueDate: '2026-03-12',
        deliveryNoteIds: [alb.body.id],
        lines,
      });
  }

  it('reparto multi-centro en la factura: asiento, analítica sin duplicar y reimputación', async () => {
    const inf = await centro({ codigo: 'INF', nombre: 'Informática' });
    const parque = await centro({ codigo: 'PARQUE', nombre: 'Parque' });
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['60'],
    });

    // Validaciones (RFC 7807): obra + reparto, descuadre y venta.
    const conObra = await compra(
      [
        {
          description: 'Mal',
          baseAmount: 100,
          vatPct: 21,
          projectId: p1,
          reparto: [
            { costCenterId: inf.id, pct: 50 },
            { costCenterId: parque.id, pct: 50 },
          ],
        },
      ],
      100,
    );
    expect(conObra.status).toBe(422);
    expect(conObra.body.errorCode).toBe('COST_CENTER_PROJECT_CONFLICT');
    rfc7807(conObra);
    const descuadre = await compra(
      [
        {
          description: 'Mal',
          baseAmount: 100,
          vatPct: 21,
          reparto: [
            { costCenterId: inf.id, importe: 60 },
            { costCenterId: parque.id, importe: 39.99 },
          ],
        },
      ],
      100,
    );
    expect(descuadre.status).toBe(422);
    expect(descuadre.body.errorCode).toBe('COST_CENTER_SPLIT_UNBALANCED');
    rfc7807(descuadre);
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
            reparto: [
              { costCenterId: inf.id, pct: 50 },
              { costCenterId: parque.id, pct: 50 },
            ],
          },
        ],
      });
    expect(venta.status).toBe(422);
    expect(venta.body.errorCode).toBe('COST_CENTER_INVOICE_KIND_INVALID');

    const f = await compra(
      [
        {
          description: 'Licencias',
          baseAmount: 1000,
          vatPct: 21,
          reparto: [
            { costCenterId: inf.id, pct: 60 },
            { costCenterId: parque.id, pct: 40 },
          ],
        },
        {
          description: 'Material obra',
          baseAmount: 500,
          vatPct: 21,
          projectId: p1,
        },
      ],
      1500,
    );
    expect(f.status).toBe(201);
    const licencias = f.body.lines.find(
      (l: { description: string }) => l.description === 'Licencias',
    );
    expect(licencias.costCenterId).toBeUndefined();
    expect(licencias.reparto).toEqual([
      { costCenterId: inf.id, costCenterCode: 'INF', importe: 600, pct: 60 },
      {
        costCenterId: parque.id,
        costCenterCode: 'PARQUE',
        importe: 400,
        pct: 40,
      },
    ]);
    const obra = f.body.lines.find((l: { projectId: string }) => l.projectId);
    expect(obra.reparto).toBeUndefined();
    await A().post(`/invoices/${f.body.id}/aprobar`).expect(201);
    await A().post('/contabilidad/interfaz/contabilizar').expect(200);

    // Cada fracción a su centro; la cuenta asignada (ADM, 60) no recibe nada.
    expect(await saldo(inf.id)).toMatchObject({ primario: 600 });
    expect(await saldo(parque.id)).toMatchObject({ primario: 400 });
    expect(await saldo(adm.id)).toMatchObject({ primario: 0 });

    // Reimputación a otro reparto: If-Match exigible e idempotente.
    const factura = (await A().get(`/invoices/${f.body.id}`).expect(200)).body;
    const cuerpo = {
      lineas: [
        {
          lineaId: licencias.id,
          reparto: [
            { costCenterId: inf.id, importe: 500 },
            { costCenterId: adm.id, importe: 500 },
          ],
        },
      ],
      motivo: 'Nuevo criterio de licencias',
    };
    await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .send(cuerpo)
      .expect(428);
    const ambos = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .send({
        lineas: [{ ...cuerpo.lineas[0], costCenterId: inf.id }],
        motivo: 'Mal',
      });
    expect(ambos.status).toBe(400);
    rfc7807(ambos);
    const k = clave();
    const r = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(200);
    expect(r.body.version).toBe(factura.version + 1);
    expect(r.body.asientoId).toEqual(expect.any(String));
    expect(r.body.asientoAnuladoId).toEqual(expect.any(String));
    expect(r.body.cambios[0]).toMatchObject({
      lineaId: licencias.id,
      repartoAntes: [
        { costCenterId: inf.id, importe: 600 },
        { costCenterId: parque.id, importe: 400 },
      ],
    });
    expect(r.body.traslados).toEqual(
      expect.arrayContaining([
        { desde: inf.id, hacia: adm.id, importe: 100 },
        { desde: parque.id, hacia: adm.id, importe: 400 },
      ]),
    );
    expect(r.body.traslados).toHaveLength(2);
    const replay = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${factura.version}"`)
      .set('Idempotency-Key', k)
      .send(cuerpo)
      .expect(200);
    expect(replay.body).toEqual(r.body);
    expect(await saldo(inf.id)).toMatchObject({ primario: 500 });
    expect(await saldo(adm.id)).toMatchObject({ primario: 500 });
    expect(await saldo(parque.id)).toMatchObject({ primario: 0 });
    // Un solo asiento vivo: la interfaz no vuelve a contabilizar.
    const interfaz = await A()
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);
    expect(interfaz.body.contabilizados).toBe(0);

    // Vuelta a centro único: la línea pierde el reparto.
    const unico = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${r.body.version}"`)
      .send({
        lineas: [{ lineaId: licencias.id, costCenterId: parque.id }],
        motivo: 'Todo al parque',
      })
      .expect(200);
    expect(unico.body.cambios[0]).toMatchObject({ despues: parque.id });
    const leida = (await A().get(`/invoices/${f.body.id}`).expect(200)).body;
    const lic2 = leida.lines.find((l: { id: string }) => l.id === licencias.id);
    expect(lic2).toMatchObject({ costCenterId: parque.id });
    expect(lic2.reparto).toBeUndefined();
    expect(await saldo(parque.id)).toMatchObject({ primario: 1000 });
    expect(await saldo(inf.id)).toMatchObject({ primario: 0 });

    // Periodo cerrado: no se reimputa.
    await A().post('/contabilidad/periodos/2026/3/cerrar').expect(200);
    const cerrado = await A()
      .post(`/invoices/${f.body.id}/imputacion-centros`)
      .set('If-Match', `"${unico.body.version}"`)
      .send(cuerpo);
    expect(cerrado.status).toBe(409);
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    rfc7807(cerrado);

    // Auditoría con antes/después del reparto y cadena íntegra.
    const traza = (
      await A()
        .get(`/audit?entityType=invoice&entityId=${f.body.id}&limit=50`)
        .expect(200)
    ).body as {
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
    const cambio = traza.find(
      (t) => t.newData && JSON.stringify(t.newData).includes('"reparto"'),
    );
    expect(cambio?.newData).toMatchObject({
      motivo: 'Nuevo criterio de licencias',
    });
    expect(cambio?.oldData).toMatchObject({
      lineas: [{ lineaId: licencias.id, costCenterId: null }],
    });
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('propaga el centro de la línea de pedido sin obra a la factura', async () => {
    const inf = await centro({ codigo: 'INF', nombre: 'Informática' });
    const parque = await centro({ codigo: 'PARQUE', nombre: 'Parque' });
    const prov = await proveedor();
    const noExiste = await A()
      .post('/compras/pedidos')
      .send({
        projectId: p1,
        contactId: prov.id,
        fecha: '2026-11-20',
        descripcion: 'Mal',
        lineas: [
          {
            tipo: 'servicio',
            descripcion: 'x',
            cantidad: 1,
            precioUnitario: 1,
            costCenterId: crypto.randomUUID(),
          },
        ],
      });
    expect(noExiste.status).toBe(404);
    expect(noExiste.body.errorCode).toBe('COST_CENTER_NOT_FOUND');
    rfc7807(noExiste);

    const po = (
      await A()
        .post('/compras/pedidos')
        .set('Idempotency-Key', clave())
        .send({
          projectId: p1,
          contactId: prov.id,
          fecha: '2026-11-20',
          descripcion: 'Servicios mixtos',
          lineas: [
            {
              tipo: 'servicio',
              descripcion: 'Software oficina',
              cantidad: 1,
              precioUnitario: 300,
              costCenterId: inf.id,
            },
            {
              tipo: 'servicio',
              descripcion: 'Grúa',
              cantidad: 1,
              precioUnitario: 200,
            },
          ],
        })
        .expect(201)
    ).body;
    expect(po.lineas[0].costCenterId).toBe(inf.id);
    expect(po.lineas[0].phaseId).toBeNull();
    expect(po.lineas[1].costCenterId).toBeUndefined();

    const f = (
      await A()
        .post(`/compras/pedidos/${po.id}/factura`)
        .send({
          invoiceNumber: `FP-${u()}`,
          issueDate: '2026-11-25',
          lineas: [
            { lineaId: po.lineas[0].id, cantidad: 1, precioUnitario: 300 },
            { lineaId: po.lineas[1].id, cantidad: 1, precioUnitario: 200 },
          ],
        })
        .expect(201)
    ).body;
    const [software, grua] = f.factura.lines;
    expect(software).toMatchObject({ projectId: null, costCenterId: inf.id });
    expect(grua).toMatchObject({ projectId: p1 });
    expect(grua.costCenterId).toBeUndefined();

    // Alta directa: sin obra ni centro hereda; lo explícito manda.
    const directa = await A()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: prov.id,
        invoiceNumber: `FD-${u()}`,
        issueDate: '2026-11-26',
        lines: [
          {
            description: 'Software (hereda)',
            baseAmount: 300,
            vatPct: 21,
            purchaseOrderLineId: po.lineas[0].id,
            quantity: 1,
            unitPrice: 300,
          },
          {
            description: 'Software (explícito)',
            baseAmount: 300,
            vatPct: 21,
            purchaseOrderLineId: po.lineas[0].id,
            quantity: 1,
            unitPrice: 300,
            costCenterId: parque.id,
          },
        ],
      })
      .expect(201);
    expect(
      directa.body.lines.map((l: { costCenterId?: string }) => l.costCenterId),
    ).toEqual([inf.id, parque.id]);
  });

  it('ciclo recíproco Informática ↔ Administración: converge, ejecuta y revierte', async () => {
    const inf = await centro({
      codigo: 'INF',
      nombre: 'Informática',
      cuentas: ['626'],
    });
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['622'],
    });
    await gasto('2026-03-10', '6260', 10000);
    await gasto('2026-03-11', '6220', 5000);

    const c = await A()
      .post('/control-analitico/ciclos')
      .set('Idempotency-Key', clave())
      .send({
        codigo: 'RECIP',
        nombre: 'Informática a Administración y obra',
        tipo: 'distribucion',
        criterio: 'porcentaje',
        emisores: [inf.id],
        receptores: [
          { costCenterId: adm.id, pesoPct: 20 },
          { projectId: p1, pesoPct: 80 },
        ],
      })
      .expect(201);
    const segmento = {
      nombre: 'Administración a Informática y obra',
      criterio: 'porcentaje',
      emisores: [adm.id],
      receptores: [
        { costCenterId: inf.id, pesoPct: 10 },
        { projectId: p2, pesoPct: 90 },
      ],
    };
    // Sin el modo recíproco, el retorno sigue prohibido.
    const sinModo = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${c.body.version}"`)
      .send({ segmentos: [segmento] });
    expect(sinModo.status).toBe(422);
    expect(sinModo.body.errorCode).toBe('ALLOCATION_SEGMENT_INVALID');
    rfc7807(sinModo);
    const def = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${c.body.version}"`)
      .set('Idempotency-Key', clave())
      .send({ segmentos: [segmento], reciproco: true, maxIteraciones: 100 })
      .expect(200);
    expect(def.body).toMatchObject({
      reciproco: true,
      maxIteraciones: 100,
      version: c.body.version + 1,
    });

    const sim = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/simular`)
      .send(ANIO)
      .expect(200);
    expect(sim.body.reciproco.iteraciones).toBeGreaterThan(1);
    expect(sim.body.reciproco.iteraciones).toBeLessThanOrEqual(100);
    expect(sim.body.reciproco.costePrimario).toBe(15000);
    expect(sim.body.imputadoObras).toBe(15000);
    const recibe = (k: string) =>
      sim.body.porReceptor.find((x: { clave: string }) => x.clave === k)
        .importe as number;
    // Ecuaciones simultáneas: INF = 10000 + 0,1·ADM; ADM = 5000 + 0,2·INF.
    expect(Math.abs(recibe(`obra:${p1}`) - 8571.43)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(recibe(`obra:${p2}`) - 6428.57)).toBeLessThanOrEqual(0.02);
    expect(
      Math.round((recibe(`obra:${p1}`) + recibe(`obra:${p2}`)) * 100),
    ).toBe(1_500_000);

    const k = clave();
    const run = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/ejecutar`)
      .set('Idempotency-Key', k)
      .send(ANIO)
      .expect(201);
    expect(run.body.iteraciones).toBe(sim.body.reciproco.iteraciones);
    const replay = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/ejecutar`)
      .set('Idempotency-Key', k)
      .send(ANIO)
      .expect(201);
    expect(replay.body.id).toBe(run.body.id);
    // Los centros recíprocos quedan a cero; el primario no se duplica.
    const sInf = await saldo(inf.id);
    const sAdm = await saldo(adm.id);
    expect(sInf).toMatchObject({ primario: 10000, saldo: 0 });
    expect(sAdm).toMatchObject({ primario: 5000, saldo: 0 });
    expect(sInf.recibido).toBeGreaterThan(0);
    const coste = await A()
      .get('/control-analitico/coste-obras?hasta=2026-12-31')
      .expect(200);
    const ind = (id: string) =>
      coste.body.find((x: { projectId: string }) => x.projectId === id)
        .indirectos as number;
    expect(Math.round((ind(p1) + ind(p2)) * 100)).toBe(1_500_000);

    // Reversión por la máquina de estados (estado-unico): todo vuelve.
    await A()
      .post(`/control-analitico/ejecuciones/${run.body.id}/revertir`)
      .send({ motivo: 'Pesos provisionales' })
      .expect(428);
    const rev = await A()
      .post(`/control-analitico/ejecuciones/${run.body.id}/revertir`)
      .set('If-Match', `"${run.body.version}"`)
      .send({ motivo: 'Pesos provisionales' })
      .expect(200);
    expect(rev.body).toMatchObject({ estado: 'revertido', version: 2 });
    expect(await saldo(inf.id)).toMatchObject({ saldo: 10000, recibido: 0 });
    expect(await saldo(adm.id)).toMatchObject({ saldo: 5000, recibido: 0 });
    const otra = await A()
      .post(`/control-analitico/ejecuciones/${run.body.id}/revertir`)
      .set('If-Match', '"2"')
      .send({ motivo: 'Otra vez' });
    expect(otra.status).toBe(409);
    expect(otra.body.errorCode).toBe('ALLOCATION_RUN_REVERSED');
    rfc7807(otra);

    // Redefinir sin `reciproco` devuelve el ciclo al modo en cascada.
    const cascada = await A()
      .post(`/control-analitico/ciclos/${c.body.id}/segmentos`)
      .set('If-Match', `"${def.body.version}"`)
      .send({ segmentos: [] })
      .expect(200);
    expect(cascada.body.reciproco).toBeUndefined();
    const traza = (
      await A()
        .get(`/audit?entityType=allocation_cycle&entityId=${c.body.id}`)
        .expect(200)
    ).body as { newData: Record<string, unknown> | null }[];
    expect(traza.some((t) => t.newData?.reciproco === true)).toBe(true);
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('presupuesto por centro y clase de coste: real, semáforo y concurrencia', async () => {
    const adm = await centro({
      codigo: 'ADM',
      nombre: 'Administración',
      cuentas: ['62'],
    });
    await gasto('2026-03-10', '6210', 300);
    await gasto('2026-03-10', '6260', 1000);
    await A()
      .post('/control-analitico/presupuestos')
      .set('Idempotency-Key', clave())
      .send({ centroId: adm.id, ejercicio: 2026, mes: 0, importe: 12000 })
      .expect(201);
    const c621 = await A()
      .post('/control-analitico/presupuestos-clase')
      .set('Idempotency-Key', clave())
      .send({
        centroId: adm.id,
        clase: '621',
        ejercicio: 2026,
        mes: 0,
        importe: 1200,
      })
      .expect(201);
    expect(c621.body).toMatchObject({
      clase: '621',
      importe: 1200,
      version: 1,
    });
    await A()
      .post('/control-analitico/presupuestos-clase')
      .set('Idempotency-Key', clave())
      .send({
        centroId: adm.id,
        clase: '62',
        ejercicio: 2026,
        mes: 0,
        importe: 6000,
      })
      .expect(201);
    const dup = await A().post('/control-analitico/presupuestos-clase').send({
      centroId: adm.id,
      clase: '621',
      ejercicio: 2026,
      mes: 0,
      importe: 1,
    });
    expect(dup.status).toBe(409);
    expect(dup.body.errorCode).toBe('COST_CENTER_CLASS_BUDGET_DUPLICATE');
    rfc7807(dup);
    const malaClase = await A()
      .post('/control-analitico/presupuestos-clase')
      .send({
        centroId: adm.id,
        clase: '700',
        ejercicio: 2026,
        mes: 0,
        importe: 1,
      });
    expect(malaClase.status).toBe(400);
    rfc7807(malaClase);

    const ctrl = await A()
      .get(
        '/control-analitico/presupuestos-clase/control?ejercicio=2026&mesHasta=3',
      )
      .expect(200);
    const fila = ctrl.body.centros.find(
      (x: { centroId: string }) => x.centroId === adm.id,
    );
    expect(fila.clases).toEqual([
      expect.objectContaining({
        clase: '62',
        presupuesto: 1500,
        real: 1000,
        estado: 'dentro',
        cuentas: ['6260'],
      }),
      expect.objectContaining({
        clase: '621',
        presupuesto: 300,
        real: 300,
        estado: 'alerta',
        cuentas: ['6210'],
      }),
    ]);
    expect(fila).toMatchObject({
      presupuestoCentro: 3000,
      diferenciaConCentro: 1200,
      sinClase: { real: 0, cuentas: [] },
    });
    // El presupuesto general del centro (Fase 19) no cambia.
    const general = await A()
      .get('/control-analitico/presupuestos/control?ejercicio=2026&mesHasta=3')
      .expect(200);
    expect(
      general.body.centros.find(
        (x: { centroId: string }) => x.centroId === adm.id,
      ),
    ).toMatchObject({ presupuesto: 3000, real: 1300 });

    // Concurrencia: If-Match exigible y versión obsoleta.
    await A()
      .patch(`/control-analitico/presupuestos-clase/${c621.body.id}`)
      .send({ importe: 2400 })
      .expect(428);
    const ok = await A()
      .patch(`/control-analitico/presupuestos-clase/${c621.body.id}`)
      .set('If-Match', '"1"')
      .send({ importe: 2400 })
      .expect(200);
    expect(ok.body).toMatchObject({ importe: 2400, version: 2 });
    const obsoleta = await A()
      .patch(`/control-analitico/presupuestos-clase/${c621.body.id}`)
      .set('If-Match', '"1"')
      .send({ importe: 1 });
    expect(obsoleta.status).toBe(409);
    expect(obsoleta.body.errorCode).toBe('VERSION_CONFLICT');

    // El lector consulta pero no presupuesta.
    const lector = await createUserWithRole(app, token, 'lector');
    const L = authed(app, lector.accessToken);
    await L.get(
      '/control-analitico/presupuestos-clase/control?ejercicio=2026',
    ).expect(200);
    const prohibido = await L.post(
      '/control-analitico/presupuestos-clase',
    ).send({
      centroId: adm.id,
      clase: '62',
      ejercicio: 2026,
      mes: 4,
      importe: 1,
    });
    expect(prohibido.status).toBe(403);

    const traza = (
      await A()
        .get(
          `/audit?entityType=cost_center_class_budget&entityId=${c621.body.id}`,
        )
        .expect(200)
    ).body as { action: string; oldData: Record<string, unknown> | null }[];
    expect(traza.map((t) => t.action).sort()).toEqual(['create', 'update']);
    expect(traza.find((t) => t.action === 'update')?.oldData).toMatchObject({
      importe: '1200.00',
    });
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });
});
