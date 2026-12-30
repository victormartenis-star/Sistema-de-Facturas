import type { INestApplication } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  contacts,
  getDb,
  invoices,
  journalEntries,
  journalEntryLines,
  paymentMilestones,
  users,
} from '@erp/db';
import {
  addDays,
  calcularFacturaB2b,
  facturaB2bDtoSchema,
  toCents,
  hoyMadrid,
  transporteDtoSchema,
  type FacturaB2bDto,
  type TransporteDto,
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

describe('Fase 37 · facturación B2B y transporte fiscal', () => {
  let app: INestApplication;
  let admin: string;
  let lector: string;
  let obraToken: string;
  let clienteId: string;
  let transportistaId: string;
  let sinNifId: string;
  let obraA: string;
  let obraB: string;
  let serieFb: string;
  let serieRb: string;
  const hoy = hoyMadrid();
  const anio = hoy.slice(0, 4);
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);

  const linea = (
    obraId: string,
    cantidad: string,
    precio: string,
    tipoIvaBp = 2100,
  ) => ({
    descripcion: 'Suministro y montaje',
    cantidadMilesimas: cantidad,
    precioDiezmilesimas: precio,
    tipoIvaBp,
    projectId: obraId,
  });

  async function borrador(extra: Record<string, unknown> = {}) {
    const r = await api()
      .post('/facturacion-b2b/facturas')
      .send({
        serieId: serieFb,
        contactId: clienteId,
        fechaEmision: hoy,
        fechaVencimiento: addDays(hoy, 30),
        lineas: [linea(obraA, '1000', '10000000')],
        ...extra,
      })
      .expect(201);
    return facturaB2bDtoSchema.parse(r.body);
  }

  const emitir = (f: { id: string; version: number }, token = admin) =>
    api(token)
      .post(`/facturacion-b2b/facturas/${f.id}/emitir`)
      .set('If-Match', `"${f.version}"`)
      .set('Idempotency-Key', `f37-${u()}`);

  async function emitida(extra: Record<string, unknown> = {}) {
    const r = await emitir(await borrador(extra)).expect(200);
    return facturaB2bDtoSchema.parse(r.body);
  }

  async function transporte(
    obraId = obraA,
    token = admin,
  ): Promise<TransporteDto> {
    const r = await altaTransporte(obraId, token);
    expect(r.status).toBe(201);
    return transporteDtoSchema.parse(r.body);
  }

  function altaTransporte(obraId: string, token: string) {
    return api(token)
      .post('/facturacion-b2b/transportes')
      .send({
        projectId: obraId,
        cargadorNombre: 'Áridos del Sur SL',
        cargadorNif: 'B-12345674',
        transportistaId,
        consignatarioId: clienteId,
        matricula: '1234 bcd',
        origenDireccion: 'Cantera El Pino',
        origenCp: '41001',
        destinoDireccion: 'Obra Fase 37',
        destinoCp: '28001',
        fechaCarga: hoy,
        lineas: [
          {
            descripcion: 'Grava 20/40',
            cantidadMilesimas: '20000',
            unidad: 't',
            pesoGramos: '20000000',
            valorCentimos: '45000',
          },
          {
            descripcion: 'Arena lavada',
            cantidadMilesimas: '5500',
            unidad: 't',
            pesoGramos: '5500000',
            valorCentimos: '12005',
          },
        ],
      });
  }

  const transitar = (
    t: { id: string; version: number },
    accion: string,
    body: object = {},
    token = admin,
  ) =>
    api(token)
      .post(`/facturacion-b2b/transportes/${t.id}/${accion}`)
      .set('If-Match', String(t.version))
      .send(body);

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    clienteId = (
      await createContact(app, admin, {
        kind: 'cliente',
        legalName: 'Promotora F37 SA',
        taxId: '12345678Z',
      })
    ).id;
    transportistaId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Transportes F37 SL',
        taxId: 'B12345674',
      })
    ).id;
    sinNifId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Camiones sin NIF',
      })
    ).id;
    obraA = (await createProject(app, admin)).id;
    obraB = (await createProject(app, admin)).id;
    obraToken = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    serieFb = (
      await api()
        .post('/facturacion-b2b/series')
        .send({ codigo: 'FB', nombre: 'Facturas B2B', prefijo: 'FB' })
        .expect(201)
    ).body.id;
    serieRb = (
      await api()
        .post('/facturacion-b2b/series')
        .send({
          codigo: 'RB',
          nombre: 'Rectificativas B2B',
          prefijo: 'RB',
          rectificativa: true,
        })
        .expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  let factura1: FacturaB2bDto;

  it('(a) calcula en BigInt, emite sin huecos, materializa la venta y la contabiliza', async () => {
    problema(
      await api()
        .post('/facturacion-b2b/series')
        .send({ codigo: 'FB', nombre: 'Duplicada', prefijo: 'FX' }),
      'B2B_SERIES_DUPLICATE',
      409,
    );
    const lineas = [
      linea(obraA, '1000', '10000050'), // 1.000,0050 € → 1.000,01 €
      linea(obraA, '3500', '123456', 1000), // 3,5 × 12,3456 = 43,2096 → 43,21 €
      linea(obraA, '1000', '9999', 400),
    ];
    const b = await borrador({ lineas, retencionBp: 500 });
    const esperado = calcularFacturaB2b({
      lineas,
      isp: false,
      retencionBp: 500,
    });
    expect(b).toMatchObject({
      estado: 'borrador',
      numero: null,
      version: 1,
      baseCentimos: esperado.base.toString(),
      ivaCentimos: esperado.iva.toString(),
      retencionCentimos: esperado.retencion.toString(),
      totalCentimos: esperado.total.toString(),
      liquidoCentimos: esperado.liquido.toString(),
    });
    expect(b.baseCentimos).toBe('104422');
    expect(b.lineas.map((l) => l.baseCentimos)).toEqual([
      '100001',
      '4321',
      '100',
    ]);

    const ruta = `/facturacion-b2b/facturas/${b.id}/emitir`;
    problema(await api().post(ruta), 'PRECONDITION_REQUIRED', 428);
    problema(
      await api().post(ruta).set('If-Match', 'abc'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await api().post(ruta).set('If-Match', '"2"'),
      'VERSION_CONFLICT',
      412,
    );

    const clave = `f37-${u()}`;
    const r1 = await api()
      .post(ruta)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', clave)
      .expect(200);
    factura1 = facturaB2bDtoSchema.parse(r1.body);
    expect(factura1).toMatchObject({
      estado: 'emitida',
      numero: `FB-${anio}-000001`,
      version: 2,
    });
    const repetida = await api()
      .post(ruta)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', clave)
      .expect(200);
    expect(repetida.body).toEqual(r1.body);
    problema(
      await api()
        .post(ruta)
        .set('If-Match', '"2"')
        .set('Idempotency-Key', clave),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await api().post(ruta).set('If-Match', '"2"'),
      'B2B_INVOICE_NOT_DRAFT',
      409,
    );

    // Venta aprobada con importes idénticos al céntimo, asiento y vencimientos.
    const [inv] = await getDb()
      .select()
      .from(invoices)
      .where(eq(invoices.id, factura1.invoiceId!));
    expect(inv).toMatchObject({
      kind: 'venta',
      status: 'aprobada',
      invoiceNumber: factura1.numero,
    });
    expect(toCents(inv.baseAmount)).toBe(esperado.base);
    expect(toCents(inv.vatAmount)).toBe(esperado.iva);
    expect(toCents(inv.totalAmount)).toBe(esperado.total);
    expect(toCents(inv.retentionAmount)).toBe(esperado.retencion);
    const [asiento] = await getDb()
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.source, 'factura_venta'),
          eq(journalEntries.sourceId, inv.id),
        ),
      );
    expect(asiento).toBeDefined();
    const [sumas] = await getDb()
      .select({
        debe: sql<string>`sum(${journalEntryLines.debit})`,
        haber: sql<string>`sum(${journalEntryLines.credit})`,
      })
      .from(journalEntryLines)
      .where(eq(journalEntryLines.entryId, asiento.id));
    expect(toCents(sumas.debe)).toBe(toCents(sumas.haber));
    expect(toCents(sumas.debe)).toBe(esperado.total);
    const vencimientos = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, inv.id));
    expect(vencimientos.reduce((s, v) => s + toCents(v.amount), 0n)).toBe(
      esperado.total,
    );

    // ISP: IVA repercutido a cero y autorrepercusión informada; número 2.
    const isp = await emitida({
      isp: true,
      lineas: [linea(obraA, '1000', '2500500')],
    });
    expect(isp).toMatchObject({
      numero: `FB-${anio}-000002`,
      ivaCentimos: '0',
      ivaAutorrepercutidoCentimos: '5251',
      totalCentimos: '25005',
    });
    const [invIsp] = await getDb()
      .select({ vat: invoices.vatAmount, isp: invoices.isp })
      .from(invoices)
      .where(eq(invoices.id, isp.invoiceId!));
    expect(invIsp).toEqual({ vat: '0.00', isp: true });

    problema(
      await api()
        .post('/facturacion-b2b/facturas')
        .send({
          serieId: serieFb,
          contactId: clienteId,
          fechaEmision: hoy,
          lineas: [
            {
              ...linea(obraA, '1000', '1'),
              projectId: null,
              costCenterId: randomUUID(),
            },
          ],
        }),
      'COST_CENTER_INVOICE_KIND_INVALID',
      422,
    );
    problema(
      await api()
        .post('/facturacion-b2b/facturas')
        .send({
          serieId: serieRb,
          contactId: clienteId,
          fechaEmision: hoy,
          lineas: [linea(obraA, '1000', '1')],
        }),
      'B2B_SERIES_KIND_INVALID',
      422,
    );
    problema(
      await api()
        .post('/facturacion-b2b/facturas')
        .send({
          serieId: serieFb,
          contactId: clienteId,
          fechaEmision: hoy,
          lineas: [{ ...linea(obraA, '1000', '1'), precioDiezmilesimas: 10.5 }],
        }),
      'VALIDATION_ERROR',
      400,
    );
  });

  it('(b) rectifica por diferencias y en total con serie propia y efectos contables', async () => {
    const ruta = (f: FacturaB2bDto) =>
      `/facturacion-b2b/facturas/${f.id}/rectificar`;
    const cuerpo = (extra: Record<string, unknown>) => ({
      serieId: serieRb,
      fechaEmision: hoy,
      motivo: 'Error en el precio unitario',
      motivoRectificacion: 'R1',
      codigoFacturae: '80',
      ...extra,
    });
    problema(
      await api()
        .post(ruta(factura1))
        .set('If-Match', '2')
        .send(cuerpo({ clase: 'total', codigoFacturae: '85' })),
      'VALIDATION_ERROR',
      400,
    );
    problema(
      await api()
        .post(ruta(factura1))
        .set('If-Match', '2')
        .send(
          cuerpo({
            clase: 'diferencias',
            lineas: [linea(obraA, '-1000', '20000000')],
          }),
        ),
      'B2B_RECTIFICATION_EXCEEDS',
      422,
    );
    const dif = facturaB2bDtoSchema.parse(
      (
        await api()
          .post(ruta(factura1))
          .set('If-Match', '2')
          .send(
            cuerpo({
              clase: 'diferencias',
              lineas: [linea(obraA, '-1000', '1000000')],
            }),
          )
          .expect(201)
      ).body,
    );
    expect(dif).toMatchObject({
      estado: 'borrador',
      rectificaId: factura1.id,
      claseRectificacion: 'diferencias',
      baseCentimos: '-10000',
    });
    const difEmitida = facturaB2bDtoSchema.parse(
      (await emitir(dif).expect(200)).body,
    );
    expect(difEmitida.numero).toBe(`RB-${anio}-000001`);
    const [invDif] = await getDb()
      .select()
      .from(invoices)
      .where(eq(invoices.id, difEmitida.invoiceId!));
    expect(invDif).toMatchObject({
      rectifiesInvoiceId: factura1.invoiceId,
      rectificationKind: 'diferencias',
      rectificationType: 'I',
      rectificationMotive: 'R1',
      status: 'aprobada',
    });
    expect(toCents(invDif.baseAmount)).toBe(-10000n);
    problema(
      await api()
        .post(ruta(factura1))
        .set('If-Match', '2')
        .send(cuerpo({ clase: 'total' })),
      'B2B_HAS_DIFFERENCE_RECTIFICATIONS',
      409,
    );
    problema(
      await api()
        .post(ruta(difEmitida))
        .set('If-Match', String(difEmitida.version))
        .send(cuerpo({ clase: 'total' })),
      'B2B_INVOICE_NOT_RECTIFIABLE',
      409,
    );

    // Total: la original pasa a rectificada y no admite más rectificativas.
    const original = await emitida({
      lineas: [linea(obraA, '2000', '1234567')],
    });
    const total = facturaB2bDtoSchema.parse(
      (
        await api()
          .post(ruta(original))
          .set('If-Match', String(original.version))
          .send(cuerpo({ clase: 'total' }))
          .expect(201)
      ).body,
    );
    expect(total.baseCentimos).toBe(`-${original.baseCentimos}`);
    expect(total.lineas[0].cantidadMilesimas).toBe('-2000');
    const totalEmitida = facturaB2bDtoSchema.parse(
      (await emitir(total).expect(200)).body,
    );
    const [orig] = await getDb()
      .select({ status: invoices.status })
      .from(invoices)
      .where(eq(invoices.id, original.invoiceId!));
    expect(orig.status).toBe('rectificada');
    const asientos = await getDb()
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.sourceId, totalEmitida.invoiceId!));
    expect(asientos).toHaveLength(1);
    problema(
      await api()
        .post(ruta(original))
        .set('If-Match', String(original.version))
        .send(
          cuerpo({ clase: 'diferencias', lineas: [linea(obraA, '-1', '1')] }),
        ),
      'B2B_ALREADY_RECTIFIED_TOTAL',
      409,
    );

    // Un borrador se anula; una emitida no.
    const b = await borrador();
    const anulada = await api()
      .post(`/facturacion-b2b/facturas/${b.id}/anular`)
      .set('If-Match', '1')
      .expect(200);
    expect(anulada.body).toMatchObject({ estado: 'anulada', version: 2 });
    problema(
      await api()
        .post(`/facturacion-b2b/facturas/${factura1.id}/anular`)
        .set('If-Match', '2'),
      'B2B_INVOICE_NOT_DRAFT',
      409,
    );
  });

  it('(c) registra, expide, entrega y factura el transporte fiscal de la obra', async () => {
    const sinNif = await api()
      .post('/facturacion-b2b/transportes')
      .send({
        projectId: obraA,
        cargadorNombre: 'Áridos',
        cargadorNif: 'B12345674',
        transportistaId: sinNifId,
        consignatarioId: clienteId,
        matricula: '1234BCD',
        origenDireccion: 'A',
        origenCp: '41001',
        destinoDireccion: 'B',
        destinoCp: '28001',
        fechaCarga: hoy,
        lineas: [
          {
            descripcion: 'Grava',
            cantidadMilesimas: '1',
            unidad: 't',
            pesoGramos: '1',
            valorCentimos: '0',
          },
        ],
      });
    problema(sinNif, 'TRANSPORT_CARRIER_TAX_ID_INVALID', 422);

    // El jefe de obra opera en su obra; en otra obra, 404 sin revelar nada.
    const t = await transporte(obraA, obraToken);
    expect(t).toMatchObject({
      estado: 'borrador',
      estadoFiscal: 'sin_factura',
      numero: null,
      matricula: '1234BCD',
      cargadorNif: 'B12345674',
      transportistaNif: 'B12345674',
      pesoTotalGramos: '25500000',
      valorMercanciaCentimos: '57005',
    });
    problema(await altaTransporte(obraB, obraToken), 'PROJECT_NOT_FOUND', 404);
    const ajeno = await transporte(obraB);
    problema(
      await api(obraToken).get(`/facturacion-b2b/transportes/${ajeno.id}`),
      'TRANSPORT_NOT_FOUND',
      404,
    );
    const visibles = await api(obraToken)
      .get('/facturacion-b2b/transportes')
      .expect(200);
    expect((visibles.body as TransporteDto[]).map((x) => x.id)).toEqual([t.id]);

    const expedido = transporteDtoSchema.parse(
      (await transitar(t, 'expedir', {}, obraToken).expect(200)).body,
    );
    expect(expedido).toMatchObject({
      estado: 'expedido',
      numero: `CP-${anio}-000001`,
    });
    problema(
      await transitar(
        expedido,
        'entregar',
        { fechaEntrega: addDays(hoy, -1) },
        obraToken,
      ),
      'TRANSPORT_DELIVERY_BEFORE_LOAD',
      422,
    );
    const entregado = transporteDtoSchema.parse(
      (
        await transitar(
          expedido,
          'entregar',
          { fechaEntrega: hoy },
          obraToken,
        ).expect(200)
      ).body,
    );
    expect(entregado).toMatchObject({ estado: 'entregado', fechaEntrega: hoy });

    // Vincular es financiero: el rol obra no puede.
    expect(
      (
        await transitar(
          entregado,
          'vincular-factura',
          { facturaB2bId: factura1.id },
          obraToken,
        )
      ).status,
    ).toBe(403);
    const pendiente = await borrador();
    problema(
      await transitar(entregado, 'vincular-factura', {
        facturaB2bId: pendiente.id,
      }),
      'B2B_INVOICE_NOT_ISSUED',
      409,
    );
    const facturado = transporteDtoSchema.parse(
      (
        await transitar(entregado, 'vincular-factura', {
          facturaB2bId: factura1.id,
        }).expect(200)
      ).body,
    );
    expect(facturado).toMatchObject({
      estadoFiscal: 'facturado',
      facturaB2bId: factura1.id,
    });
    problema(
      await transitar(facturado, 'anular', { motivo: 'Ya no procede' }),
      'TRANSPORT_INVALID_TRANSITION',
      409,
    );

    // La factura 1 es de la obra A: el transporte de la obra B no cuadra.
    const ajenoExpedido = transporteDtoSchema.parse(
      (await transitar(ajeno, 'expedir').expect(200)).body,
    );
    expect(ajenoExpedido.numero).toBe(`CP-${anio}-000002`);
    problema(
      await transitar(ajenoExpedido, 'vincular-factura', {
        facturaB2bId: factura1.id,
      }),
      'TRANSPORT_INVOICE_MISMATCH',
      422,
    );
    const otraFactura = await emitida({
      lineas: [linea(obraB, '1000', '10000')],
    });
    const vinculado = transporteDtoSchema.parse(
      (
        await transitar(ajenoExpedido, 'vincular-factura', {
          facturaB2bId: otraFactura.id,
        }).expect(200)
      ).body,
    );
    problema(
      await transitar(vinculado, 'anular', { motivo: 'Error de carga' }),
      'TRANSPORT_ALREADY_INVOICED',
      409,
    );

    const borradorT = await transporte();
    problema(
      await transitar(borradorT, 'vincular-factura', {
        facturaB2bId: otraFactura.id,
      }),
      'TRANSPORT_NOT_SHIPPED',
      409,
    );
    const anulado = transporteDtoSchema.parse(
      (
        await transitar(borradorT, 'anular', {
          motivo: 'Pedido cancelado',
        }).expect(200)
      ).body,
    );
    expect(anulado).toMatchObject({
      estado: 'anulado',
      motivoAnulacion: 'Pedido cancelado',
    });
    problema(
      await transitar(anulado, 'expedir'),
      'TRANSPORT_INVALID_TRANSITION',
      409,
    );
  });

  it('(d) serializa la concurrencia, audita, respeta roles y aísla empresas', async () => {
    // Dos emisiones simultáneas con la misma versión: una gana y la otra 412.
    const b = await borrador();
    const [r1, r2] = await Promise.all([emitir(b), emitir(b)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 412]);
    const ganadora = facturaB2bDtoSchema.parse(
      (r1.status === 200 ? r1 : r2).body,
    );
    const numeros = (
      (await api().get('/facturacion-b2b/facturas').expect(200))
        .body as FacturaB2bDto[]
    )
      .filter((f) => f.serieId === serieFb && f.numero)
      .map((f) => Number(f.numero!.slice(-6)))
      .sort((x, y) => x - y);
    expect(numeros).toEqual(numeros.map((_, i) => i + 1));
    expect(numeros).toContain(Number(ganadora.numero!.slice(-6)));

    // Auditoría before/after en la misma transacción.
    const auditoria = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'b2b_invoice'),
          eq(auditLog.entityId, factura1.id),
        ),
      );
    const emision = auditoria.find(
      (a) => (a.meta as { accion?: string })?.accion === 'emitir',
    );
    expect(emision?.oldData).toMatchObject({ status: 'borrador', version: 1 });
    expect(emision?.newData).toMatchObject({
      status: 'emitida',
      number: factura1.numero,
      invoiceId: factura1.invoiceId,
      version: 2,
    });
    const transportes = await getDb()
      .select({ meta: auditLog.meta })
      .from(auditLog)
      .where(eq(auditLog.entityType, 'fiscal_transport'));
    expect(
      transportes.map((a) => (a.meta as { accion?: string })?.accion),
    ).toEqual(
      expect.arrayContaining(['expedir', 'entregar', 'vincular', 'anular']),
    );
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);

    // Roles: lector lee pero no muta; obra no ve facturas.
    await api(lector)
      .get(`/facturacion-b2b/facturas/${factura1.id}`)
      .expect(200);
    problema(
      await api(lector).post('/facturacion-b2b/facturas').send({}),
      'READ_ONLY_PROFILE',
      403,
    );
    expect((await api(obraToken).get('/facturacion-b2b/facturas')).status).toBe(
      403,
    );

    // Otra empresa: 404 sin filtrar recursos ajenos.
    const otraEmpresa = randomUUID();
    await getDb().insert(companies).values({
      id: otraEmpresa,
      name: 'F37 · Otra',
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
        fullName: 'Fase 37',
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
      await api(intruso).get(`/facturacion-b2b/facturas/${factura1.id}`),
      'B2B_INVOICE_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso)
        .post(`/facturacion-b2b/facturas/${b.id}/emitir`)
        .set('If-Match', '1'),
      'B2B_INVOICE_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso)
        .post('/facturacion-b2b/facturas')
        .send({
          serieId: serieFb,
          contactId: clienteId,
          fechaEmision: hoy,
          lineas: [linea(obraA, '1000', '1')],
        }),
      'B2B_SERIES_NOT_FOUND',
      404,
    );
    const [tA] = (await api().get('/facturacion-b2b/transportes').expect(200))
      .body as TransporteDto[];
    problema(
      await api(intruso).get(`/facturacion-b2b/transportes/${tA.id}`),
      'TRANSPORT_NOT_FOUND',
      404,
    );
    expect(
      (await api(intruso).get('/facturacion-b2b/facturas').expect(200)).body,
    ).toEqual([]);
    expect(
      (await api(intruso).get('/facturacion-b2b/transportes').expect(200)).body,
    ).toEqual([]);
    const [cliente] = await getDb()
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, clienteId));
    expect(cliente.companyId).not.toBe(otraEmpresa);
  });
});
