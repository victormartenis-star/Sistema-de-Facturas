import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  budgetItems,
  budgets,
  contratosSubcontrata,
  getDb,
  impairmentFiles,
  proveedores,
  stockArticles,
  stockLots,
} from '@erp/db';
import type { Response } from 'supertest';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  enInstante,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * A las 00:30 de Madrid el día UTC aún es el anterior. «Hoy» es el día de
 * Madrid en todos los módulos: se admite la fecha de hoy y se rechaza la de
 * mañana.
 */
const MADRUGADA = '2031-01-14T23:30:00Z';
const AYER = '2031-01-14';
const HOY = '2031-01-15';
const MANANA = '2031-01-16';

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
}

describe('Día operativo de Madrid de madrugada', () => {
  let app: INestApplication;
  let companyId: string;
  let email: string;
  let admin: string;
  let usuarioId: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetTestDb();
    const a = await registerUser(app);
    admin = a.accessToken;
    email = a.user.email;
    usuarioId = a.user.id;
  });

  const enviar = (token: string, url: string, d: object) =>
    authed(app, token).post(url).set('Idempotency-Key', randomUUID()).send(d);
  /** Envía lo mismo con la fecha de mañana y con la de hoy, a las 00:30. */
  const mananaYHoy = (url: string, cuerpo: (fecha: string) => object) =>
    enInstante(app, MADRUGADA, email, async (t) => [
      await enviar(t, url, cuerpo(MANANA)),
      await enviar(t, url, cuerpo(HOY)),
    ]);
  const proveedor = () =>
    createContact(app, admin, { kind: 'proveedor', legalName: 'Proveedor' });

  it('compras: recepción de un pedido', async () => {
    const obra = await createProject(app, admin);
    const po = (
      await authed(app, admin)
        .post('/compras/pedidos')
        .send({
          projectId: obra.id,
          contactId: (await proveedor()).id,
          fecha: '2026-11-02',
          descripcion: 'Material',
          lineas: [
            {
              tipo: 'material',
              descripcion: 'Arena',
              cantidad: 10,
              precioUnitario: 5,
            },
          ],
        })
        .expect(201)
    ).body;
    const [manana, hoy] = await mananaYHoy(
      `/compras/pedidos/${po.id}/recepciones`,
      (fecha) => ({
        fecha,
        albaranNumero: 'ALB-MADRID',
        lineas: [{ lineaId: po.lineas[0].id, cantidad: 1 }],
      }),
    );
    problema(manana, 422, 'P2P_RECEIPT_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('subcontratas: acopio', async () => {
    const obra = await createProject(app, admin);
    const [p] = await getDb()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata',
        cifNif: 'B46000001',
        tipo: 'subcontrata',
        contactId: (await proveedor()).id,
      })
      .returning();
    const [contrato] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: p.id,
        proyectoId: obra.id,
        status: 'activo',
        numeroContrato: 'MAD-01',
        fechaInicio: '2030-09-01',
        fechaFinPrevista: '2031-12-31',
        importeTotal: '10000.00',
      })
      .returning();
    const [presupuesto] = await getDb()
      .insert(budgets)
      .values({
        companyId,
        projectId: obra.id,
        name: 'Presupuesto',
        status: 'activo',
      })
      .returning();
    const [partida] = await getDb()
      .insert(budgetItems)
      .values({
        budgetId: presupuesto.id,
        code: '01',
        name: 'Partida',
        unit: 'm2',
        quantity: '10.0000',
        unitPrice: '20.0000',
        totalAmount: '200.00',
      })
      .returning();
    const [manana, hoy] = await mananaYHoy(
      `/subcontratas/contratos/${contrato.id}/acopios`,
      (fecha) => ({
        fecha,
        importe: '100.00',
        referencia: 'Acopio de madrugada',
        budgetItemId: partida.id,
      }),
    );
    problema(manana, 422, 'SUB_STOCK_DATE_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('EAM: aviso de una orden de trabajo', async () => {
    const equipo = (
      await authed(app, admin)
        .post('/equipos')
        .send({ nombre: 'Grúa' })
        .expect(201)
    ).body;
    const [manana, hoy] = await mananaYHoy('/eam/ordenes', (fechaAviso) => ({
      equipoId: equipo.id,
      tipo: 'correctiva',
      descripcion: 'Fuga hidráulica',
      fechaAviso,
    }));
    problema(manana, 422, 'EAM_WO_DATES_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('aprobaciones: una delegación que acabó ayer ya no se admite', async () => {
    const delegado = await createUserWithRole(app, admin, 'gerente');
    const [ayer, hoy] = await enInstante(app, MADRUGADA, email, async (t) => {
      const delegar = (hasta: string) =>
        authed(app, t).post('/grc/delegaciones').send({
          delegadoId: delegado.user.id,
          desde: '2031-01-10',
          hasta,
          motivo: 'Vacaciones',
        });
      return [await delegar(AYER), await delegar(HOY)];
    });
    problema(ayer, 422, 'APPROVAL_DELEGATION_INVALID');
    expect(hoy.status).toBe(201);
  });

  it('e-factura: la emitida hoy no es futura', async () => {
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const factura = async (issueDate: string) =>
      (
        await authed(app, admin)
          .post('/invoices')
          .send({
            kind: 'venta',
            contactId: cliente.id,
            invoiceNumber: `MAD-${issueDate}`,
            issueDate,
            dueDate: '2031-03-01',
            lines: [{ description: 'Obra', baseAmount: 100, vatPct: 21 }],
          })
          .expect(201)
      ).body.id as string;
    const ids = [await factura(MANANA), await factura(HOY)];
    const [manana, hoy] = await enInstante(app, MADRUGADA, email, async (t) => [
      await authed(app, t).get(`/invoices/${ids[0]}/efactura/validacion`),
      await authed(app, t).get(`/invoices/${ids[1]}/efactura/validacion`),
    ]);
    expect([manana.status, hoy.status]).toEqual([200, 200]);
    const codigos = (r: Response) =>
      r.body.errores.map((e: { codigo: string }) => e.codigo);
    expect(codigos(manana)).toContain('EFACTURA_FECHA_INVALIDA');
    expect(codigos(hoy)).not.toContain('EFACTURA_FECHA_INVALIDA');
  });

  it('fases 66, 70 y 72: evaluación, reclamaciones y materialización', async () => {
    const prov = await proveedor();
    const evaluacion = await mananaYHoy(
      `/compras/proveedores/${prov.id}/evaluaciones`,
      (fecha) => ({
        fecha,
        calidad: 5,
        plazo: 5,
        prl: 5,
        incidencias: 5,
        postventa: 5,
      }),
    );
    problema(evaluacion[0], 422, 'VALIDATION_ERROR');
    expect(evaluacion[1].status).toBe(201);

    const reclamaciones = await mananaYHoy(
      '/cobros/reclamaciones/ejecutar',
      (fecha) => ({ fecha, tipoDemoraPb: 1000 }),
    );
    expect(reclamaciones[0].status).toBe(422);
    expect(reclamaciones[1].status).toBe(201);

    const gerente = await createUserWithRole(app, admin, 'gerente');
    const riesgo = await enviar(admin, '/riesgos', {
      codigo: 'X-1',
      ambito: 'empresa',
      categoria: 'operativo',
      titulo: 'Riesgo sintético',
      descripcion: 'Descripción sintética',
      responsableId: gerente.user.id,
    }).expect(201);
    const materializacion = await mananaYHoy(
      `/riesgos/${riesgo.body.id}/materializaciones`,
      (fecha) => ({ fecha, impactoCentimos: '100', descripcion: 'Suceso' }),
    );
    expect(materializacion[0].status).toBe(422);
    expect(materializacion[1].status).toBe(201);
  });

  it('conciliación de cierre: corte de hoy', async () => {
    const [manana, hoy] = await enInstante(app, MADRUGADA, email, async (t) => [
      await authed(app, t).get(`/contabilidad/conciliacion?fecha=${MANANA}`),
      await authed(app, t).get(`/contabilidad/conciliacion?fecha=${HOY}`),
    ]);
    problema(manana, 422, 'CLOSE_RECONCILIATION_DATE_INVALID');
    expect(hoy.status).toBe(200);
  });

  const leer = (t: string, url: string) => authed(app, t).get(url);

  it('tesorería, cartera, pólizas, analítica y exportaciones: por defecto, hoy', async () => {
    const r = await enInstante(app, MADRUGADA, email, async (t) => ({
      liquidez: (await leer(t, '/tesoreria/liquidez')).body.desde,
      cruzados: (await leer(t, '/treasury/vencimientos-cruzados')).body.from,
      cashflow: (await leer(t, '/treasury/cashflow')).body.from,
      iliquidez: (await leer(t, '/treasury/iliquidez')).body.from,
      antiguedad: (await leer(t, '/cartera/antiguedad?tipo=clientes')).body
        .fecha,
      polizas: (
        await leer(t, '/devengo-intereses-polizas/prevision?hasta=2031-03-31')
      ).body.desde,
      exportacion: (await leer(t, '/exports/obras?format=json')).headers[
        'content-disposition'
      ],
    }));
    expect(r).toEqual({
      liquidez: HOY,
      cruzados: HOY,
      cashflow: HOY,
      iliquidez: HOY,
      antiguedad: HOY,
      polizas: HOY,
      exportacion: expect.stringContaining('20310115'),
    });
  });

  it('panel: lo que vence hoy no está vencido y lo de ayer sí', async () => {
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    for (const dueDate of [AYER, HOY]) {
      const f = await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cliente.id,
          invoiceNumber: `PAN-${dueDate}`,
          issueDate: '2030-12-15',
          dueDate,
          lines: [{ description: 'Obra', baseAmount: 100, vatPct: 0 }],
        })
        .expect(201);
      await authed(app, admin)
        .post(`/invoices/${f.body.id}/aprobar`)
        .expect(201);
    }
    const r = await enInstante(app, MADRUGADA, email, (t) =>
      leer(t, '/dashboard/resumen'),
    );
    expect(r.body.tesoreria).toMatchObject({
      pendienteCobro: 200,
      vencidoCobro: 100,
    });
  });

  it('avales: días hasta el vencimiento, tasa nueva y anulación', async () => {
    const aval = (
      await authed(app, admin)
        .post('/avales')
        .send({
          referencia: 'AV-MAD',
          tipo: 'garantia_definitiva',
          direccion: 'emitido',
          entidad: 'Banco de Pruebas',
          importe: 1000,
          fechaEmision: '2031-01-02',
          fechaVencimiento: HOY,
        })
        .expect(201)
    ).body;
    const [lista, detalle, anulado] = await enInstante(
      app,
      MADRUGADA,
      email,
      async (t) => [
        await leer(t, '/avales'),
        await leer(t, `/avales/${aval.id}`),
        await authed(app, t)
          .post(`/avales/${aval.id}/anular`)
          .set('If-Match', `"${aval.version}"`)
          .send({ motivo: 'Emitido por error' }),
      ],
    );
    expect(lista.body[0].diasHastaVencimiento).toBe(0);
    expect(detalle.body.diasHastaVencimiento).toBe(0);
    expect(
      anulado.body.movimientos.find(
        (m: { tipo: string }) => m.tipo === 'anulacion',
      ).fecha,
    ).toBe(HOY);
  });

  it('cumplimiento, permisos y PRL: lo que caducó ayer está caducado', async () => {
    const obra = await createProject(app, admin);
    const prov = await proveedor();
    await authed(app, admin)
      .post(`/contacts/${prov.id}/cumplimiento/documentos`)
      .send({ docType: 'certificado_aeat', expiresAt: AYER })
      .expect(201);
    const permiso = (
      await authed(app, admin)
        .post('/permisos')
        .send({
          projectId: obra.id,
          tipo: 'licencia_obra',
          organismoPublico: 'Ayuntamiento',
          fechaSolicitud: '2030-01-10',
          fechaResolucion: '2030-02-10',
          fechaVencimiento: AYER,
          status: 'concedido',
        })
        .expect(201)
    ).body;
    const incidencia = (
      await authed(app, admin)
        .post('/incidencias-prl')
        .send({
          projectId: obra.id,
          fecha: '2031-01-10',
          puntoInspeccion: 'Andamio',
          descripcion: 'Falta un rodapié',
          fechaLimiteSubsanacion: AYER,
        })
        .expect(201)
    ).body;
    const [p] = await getDb()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata',
        cifNif: 'B46000001',
        tipo: 'subcontrata',
      })
      .returning();
    const r = await enInstante(app, MADRUGADA, email, async (t) => ({
      cumplimiento: (await leer(t, `/contacts/${prov.id}/cumplimiento`)).body,
      permiso: (await leer(t, `/permisos/${permiso.id}`)).body,
      vencida: (await leer(t, `/incidencias-prl/${incidencia.id}`)).body,
      documento: (
        await enviar(t, `/proveedores/${p.id}/documentos-prl`, {
          docType: 'seguro_rc',
          numeroExpediente: 'RC-1',
          fechaEmision: '2030-01-01',
          fechaVencimiento: AYER,
        })
      ).body,
      cerrada: (
        await authed(app, t)
          .patch(`/incidencias-prl/${incidencia.id}`)
          .set('If-Match', `"${incidencia.version}"`)
          .send({ estado: 'cerrada' })
      ).body,
    }));
    expect(r.cumplimiento.docs[0]).toMatchObject({
      status: 'vencido',
      daysToExpiry: -1,
    });
    expect(r.permiso).toMatchObject({ alertLevel: 'vencido' });
    expect(r.vencida).toMatchObject({ fueraDePlazo: true });
    expect(r.documento.status).toBe('vencido');
    expect(r.cerrada.fechaCierre).toBe(HOY);
  });

  it('laboral, inmobiliario e inversores: el hecho lleva la fecha de hoy', async () => {
    const obra = await createProject(app, admin);
    const comprador = await createContact(app, admin, { kind: 'cliente' });
    const post = async (url: string, d: object) =>
      (await authed(app, admin).post(url).send(d).expect(201)).body;
    const unidad = await post('/real-estate/units', {
      projectId: obra.id,
      code: '1A',
      salePrice: 1000,
    });
    const reserva = await post('/real-estate/reservations', {
      unitId: unidad.id,
      buyerContactId: comprador.id,
      reservationDate: '2031-01-02',
      agreedPrice: 1000,
    });
    const cobro = await post(`/real-estate/reservations/${reserva.id}/cobros`, {
      concept: 'Señal',
      dueDate: HOY,
      amount: 100,
    });
    const aviso = await post('/real-estate/postventa', {
      unitId: unidad.id,
      reportedByContactId: comprador.id,
      category: 'fontaneria',
      description: 'Goteo',
      reportedAt: '2031-01-10',
      warrantyDeadline: AYER,
    });
    const cuenta = await post('/investment-accounts', {
      name: 'Promoción',
      committedAmount: 1000,
      startDate: '2030-01-01',
    });
    const r = await enInstante(app, MADRUGADA, email, async (t) => {
      await enviar(t, `/real-estate/cobros/${cobro.id}/cobrar`, {}).expect(204);
      return {
        cobros: (
          await leer(t, `/real-estate/reservations/${reserva.id}/cobros`)
        ).body,
        postventa: (await leer(t, '/real-estate/postventa')).body,
        cerrado: (
          await authed(app, t)
            .patch(`/real-estate/postventa/${aviso.id}/estado`)
            .send({ status: 'cerrada' })
        ).body,
        inversion: (await leer(t, `/investment-accounts/${cuenta.id}/informe`))
          .body,
        laboral: (await leer(t, `/laboral/obras/${obra.id}/estado`)).body,
      };
    });
    expect(r.cobros[0].paidAt).toBe(HOY);
    expect(r.postventa[0].warrantyExpired).toBe(true);
    expect(r.cerrado.resolvedAt).toBe(HOY);
    expect(r.inversion.asOfDate).toBe(HOY);
    expect(r.laboral.fecha).toBe(HOY);
  });

  it('fases 59, 67 y lotes: el día de un instante y las caducidades', async () => {
    const obra = await createProject(app, admin);
    const enMadrugada = new Date(MADRUGADA);
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const factura = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cliente.id,
          invoiceNumber: 'MOR-1',
          issueDate: '2030-01-10',
          dueDate: '2030-02-10',
          lines: [
            {
              description: 'Obra',
              baseAmount: 100,
              vatPct: 0,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await authed(app, admin)
      .post(`/invoices/${factura.id}/aprobar`)
      .expect(201);
    await authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);
    const gerente = await createUserWithRole(app, admin, 'gerente');
    await getDb().insert(impairmentFiles).values({
      companyId,
      createdBy: usuarioId,
      reference: 'DET-MAD',
      kind: 'credito',
      account: '4900',
      historical: true,
      invoiceId: factura.id,
      contactId: cliente.id,
      accrualDate: '2030-12-31',
      reason: 'Sintético',
      bookValueCents: 10_000n,
      recoverableCents: 0n,
      amountCents: 10_000n,
      status: 'aprobado',
      reviewedBy: gerente.user.id,
      reviewedAt: enMadrugada,
    });
    const [articulo] = await getDb()
      .insert(stockArticles)
      .values({ companyId, code: 'ART-1', name: 'Cemento', unit: 'kg' })
      .returning();
    await getDb().insert(stockLots).values({
      companyId,
      articleId: articulo.id,
      kind: 'lote',
      code: 'L-1',
      createdAt: enMadrugada,
    });
    await enviar(admin, '/clasificacion-contratista', {
      grupo: 'C',
      subgrupo: 1,
      categoria: 1,
      fechaResolucion: '2029-01-01',
      caducidad: AYER,
    }).expect(201);
    const dudoso = await enInstante(app, '2031-01-20T10:00:00Z', email, (t) =>
      leer(t, '/dudoso-cobro'),
    );
    expect(dudoso.body).toMatchObject({ items: [{ diasSinGestion: 5 }] });
    const lotes = await leer(admin, '/almacen/lotes');
    expect(lotes.body[0].alta).toBe(HOY);
    const clasificacion = await enInstante(app, MADRUGADA, email, (t) =>
      leer(t, '/clasificacion-contratista'),
    );
    expect(clasificacion.body[0].estado).toBe('caducada');
  });

  it('cierre mensual, costes y fases 56, 65, 68 y 69: el mes nuevo ya ha empezado', async () => {
    const obra = await createProject(app, admin);
    const plan = await enviar(admin, '/plan-financiero', {
      codigo: 'P-MAD',
      nombre: 'Presupuesto sintético',
      tipo: 'presupuesto',
      inicio: '2031-01',
      meses: 12,
      palancas: {
        ventas: Array.from({ length: 12 }, () => '100'),
        costeVentasPb: 0,
        personalMensualCentimos: '0',
        estructuraMensualCentimos: '0',
        amortizacionMensualCentimos: '0',
        pmcDias: 30,
        pmpDias: 30,
        tipoInteresPb: 0,
        amortizacionDeudaMensualCentimos: '0',
        cajaMinimaCentimos: '0',
      },
    });
    expect(plan.status).toBe(201);
    const r = await enInstante(
      app,
      '2031-01-31T23:30:00Z',
      email,
      async (t) => {
        // Con resultado y sin parámetros, enero tiene devengos pendientes.
        await enviar(t, '/contabilidad/asientos', {
          fecha: '2031-01-10',
          concepto: 'Ingreso sintético',
          lineas: [
            { cuenta: '5720', debe: 100 },
            { cuenta: '7050', haber: 100 },
          ],
        }).expect(201);
        return {
          cierre: await leer(t, '/cierre/2031/2'),
          evm: await leer(t, `/projects/${obra.id}/evm?periodo=2031-02`),
          cuadro: await leer(t, '/analitica-ejecutiva/cuadro'),
          estimacion: await enviar(
            t,
            `/projects/${obra.id}/estimacion-cierre`,
            {
              costeEstimado: 100,
              motivo: 'Estimación sintética',
            },
          ),
          fase65: await leer(t, '/obras/economia/cartera?periodo=2031-02'),
          alertas: await leer(
            t,
            '/cierre-mensual/alertas?ejercicio=2031&mes=1',
          ),
          comercial: await leer(t, '/comercial/indicadores'),
          reestimar: await enviar(
            t,
            `/plan-financiero/${plan.body.id}/reestimar`,
            {
              cierre: '2031-01',
            },
          ),
        };
      },
    );
    expect(JSON.stringify(r.cierre.body)).toContain(
      'Auxiliares y mayor cuadran a 2031-02-01',
    );
    expect(r.evm.status).toBe(200);
    expect(r.cuadro.body.periodoCorte).toBe('2031-02');
    expect(r.estimacion.body.vigente.fecha).toBe('2031-02-01');
    expect(r.fase65.status).toBe(200);
    expect(
      r.alertas.body.alertas.map((a: { codigo: string }) => a.codigo),
    ).toContain('sin_devengar');
    expect(r.comercial.body.prevision.meses[0].periodo).toBe('2031-02');
    problema(r.reestimar, 409, 'FINANCIAL_PLAN_MONTH_NOT_CLOSED');
  });

  it('fase 56: los días laborables del cierre cuentan hasta el día de Madrid', async () => {
    const dias = await enInstante(
      app,
      '2031-02-03T23:30:00Z',
      email,
      async (t) => {
        await enviar(t, '/contabilidad/periodos/2031/1/cerrar', {}).expect(200);
        return leer(t, '/cierre-mensual/metricas/2031');
      },
    );
    expect(dias.body.meses[0].diasLaborables).toBe(2);
  });

  it('al empezar el mes y el año, el período en curso es el de Madrid', async () => {
    const indicadores = await enInstante(
      app,
      '2031-01-31T23:30:00Z',
      email,
      async (t) => [
        await authed(app, t).get('/compras/indicadores?periodo=2031-03'),
        await authed(app, t).get('/compras/indicadores?periodo=2031-02'),
      ],
    );
    problema(indicadores[0], 400, 'PROCUREMENT_PERIOD_IN_FUTURE');
    expect(indicadores[1].status).toBe(200);

    const cuentas = await enInstante(
      app,
      '2031-12-31T23:30:00Z',
      email,
      async (t) => [
        await authed(app, t).get('/cuentas-anuales/2033'),
        await authed(app, t).get('/cuentas-anuales/2032'),
        await authed(app, t).get('/bancos/pool'),
      ],
    );
    problema(cuentas[0], 422, 'ANNUAL_YEAR_NOT_STARTED');
    expect(cuentas[1].status).toBe(200);
    expect(cuentas[2].body).toMatchObject({ fecha: '2032-01-01' });
  });
});
