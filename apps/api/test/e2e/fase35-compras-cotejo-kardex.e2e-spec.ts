import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request, { type Response } from 'supertest';
import {
  auditLog,
  companies,
  contacts,
  getDb,
  goodsReceipts,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  purchaseReceiptMatches,
  users,
} from '@erp/db';
import {
  cotejoRecepcionesDtoSchema,
  recepcionObraDtoSchema,
  hoyMadrid,
  type UserRole,
} from '@erp/shared';
import { AuditIntegrityService } from '../../src/audit/audit-integrity.service';
import { signJwt } from '../../src/auth/jwt';
import { TestAppModule } from './test-app.module';
import { TEST_JWT_SECRET } from './test-db';

function problema(respuesta: Response, codigo: string, status: number) {
  expect(respuesta.headers['content-type']).toMatch(
    /^application\/problem\+json/,
  );
  expect(respuesta.headers['x-request-id']).toBeTruthy();
  expect(respuesta.body).toMatchObject({
    errorCode: codigo,
    status,
    correlationId: respuesta.headers['x-request-id'],
  });
}

async function empresa() {
  const id = randomUUID();
  await getDb().insert(companies).values({
    id,
    name: 'F35 · Recepciones',
    taxId: id,
    createdByCompanyId: id,
  });
  return id;
}

async function actor(companyId: string, role: UserRole) {
  const id = randomUUID();
  const email = `${id}@prueba.invalid`;
  await getDb().insert(users).values({
    id,
    companyId,
    email,
    fullName: 'Fase 35',
    passwordHash: 'fixture',
    role,
  });
  const iat = Math.floor(Date.now() / 1000);
  return signJwt(
    { sub: id, companyId, role, email, iat, exp: iat + 3600 },
    TEST_JWT_SECRET,
  );
}

describe('Compras · recepción en obra, kárdex y cotejo a tres bandas', () => {
  let app: INestApplication;
  let companyId: string;
  let admin: string;
  const fecha = hoyMadrid();
  const recibo = (id: string) => `/compras/pedidos/${id}/recepciones-obra`;
  const cotejo = (id: string) => `/invoices/${id}/cotejo-recepciones`;
  const aprobarCotejo = (id: string) =>
    `/invoices/${id}/aprobar-cotejo-recepciones`;
  const db = () => getDb();

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();
    app = modulo.createNestApplication({ logger: false });
    await app.init();
    companyId = await empresa();
    admin = await actor(companyId, 'admin');
  });

  afterAll(async () => {
    await app?.close();
  });

  function api(token = admin) {
    const http = request(app.getHttpServer());
    return {
      get: (ruta: string) => http.get(ruta).auth(token, { type: 'bearer' }),
      post: (ruta: string) => http.post(ruta).auth(token, { type: 'bearer' }),
    };
  }

  async function pedido(cantidad: string, precio: string, importe: string) {
    const [obra] = await db()
      .insert(projects)
      .values({
        companyId,
        code: randomUUID(),
        name: 'Obra con almacén',
      })
      .returning();
    const [contacto] = await db()
      .insert(contacts)
      .values({
        companyId,
        kind: 'proveedor',
        legalName: 'Materiales de obra',
      })
      .returning();
    const almacen = (
      await api()
        .post('/almacen/almacenes')
        .send({
          codigo: randomUUID().slice(0, 10),
          nombre: 'Almacén de obra',
          tipo: 'obra',
          projectId: obra.id,
        })
        .expect(201)
    ).body;
    const articulo = (
      await api()
        .post('/almacen/articulos')
        .send({
          codigo: randomUUID().slice(0, 10),
          nombre: 'Material',
          unidad: 'ud',
        })
        .expect(201)
    ).body;
    const [p] = await db()
      .insert(purchaseOrders)
      .values({
        companyId,
        projectId: obra.id,
        contactId: contacto.id,
        seq: 1,
        orderNumber: randomUUID(),
        orderDate: fecha,
        description: 'Material de obra',
        amount: importe,
      })
      .returning();
    const [l] = await db()
      .insert(purchaseOrderLines)
      .values({
        companyId,
        orderId: p.id,
        lineNo: 1,
        kind: 'material',
        articleId: articulo.id,
        description: 'Material',
        quantity: cantidad,
        unitPrice: precio,
        amount: importe,
      })
      .returning();
    return {
      p,
      l,
      obra,
      almacen,
      articulo,
      entrega: (cantidadRecibida: number) => ({
        fecha,
        almacenId: almacen.id,
        albaranNumero: randomUUID(),
        lineas: [{ lineaId: l.id, cantidad: cantidadRecibida }],
      }),
      factura: async (cantidadFacturada: number, precioUnitario: number) =>
        (
          await api()
            .post(`/compras/pedidos/${p.id}/factura`)
            .send({
              issueDate: fecha,
              invoiceNumber: randomUUID(),
              lineas: [
                {
                  lineaId: l.id,
                  cantidad: cantidadFacturada,
                  precioUnitario,
                  vatPct: 21,
                },
              ],
            })
            .expect(201)
        ).body.factura as { id: string; version: number },
    };
  }

  async function costeWip(obraId: string) {
    const { body } = await api()
      .get(`/wip/propuesta?periodo=${fecha.slice(0, 7)}&projectId=${obraId}`)
      .expect(200);
    return body[0].costeReal;
  }

  it('congela los céntimos de cada recepción y el saldo de kárdex al reintentar o cotejar', async () => {
    const o = await pedido('3', '0.0067', '0.02');
    let version = o.p.version;
    const saldos = [];
    for (let i = 0; i < 3; i++) {
      const body = o.entrega(1);
      const clave = randomUUID();
      const enviar = () =>
        api()
          .post(recibo(o.p.id))
          .set('If-Match', String(version))
          .set('Idempotency-Key', clave)
          .send(body);
      const r = recepcionObraDtoSchema.parse((await enviar().expect(201)).body);
      expect((await enviar().expect(201)).body).toEqual(r);
      version = r.versionPedido;
      saldos.push(r);
    }
    expect(saldos.map((r) => r.totalCentimos)).toEqual(['1', '0', '1']);
    expect(saldos.map((r) => r.lineas[0].saldoValorCentimos)).toEqual([
      '1',
      '1',
      '2',
    ]);
    expect(saldos.map((r) => r.lineas[0].saldoCantidadMilesimas)).toEqual([
      '1000',
      '2000',
      '3000',
    ]);
    expect(
      await db()
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.orderId, o.p.id)),
    ).toHaveLength(3);
    problema(
      await api()
        .post(`/compras/pedidos/${o.p.id}/recepciones`)
        .send(o.entrega(1)),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api()
        .post(`/delivery-notes/${saldos[0].albaranId}/devolver`)
        .send({ motivo: 'Revisión del albarán de obra' }),
      'P2P_RECEIPT_REQUIRES_CANCELLATION',
      409,
    );
    problema(
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: o.p.contactId,
          invoiceNumber: randomUUID(),
          issueDate: fecha,
          deliveryNoteIds: [saldos[0].albaranId],
          lines: [
            {
              description: 'Material',
              baseAmount: 0.01,
              vatPct: 21,
              projectId: o.obra.id,
            },
          ],
        }),
      'P2P_MATCH_REQUIRES_ORDER_LINES',
      409,
    );

    const f = await o.factura(3, 0.0067);
    const previsto = cotejoRecepcionesDtoSchema.parse(
      (await api().get(cotejo(f.id)).expect(200)).body,
    );
    expect(previsto).toMatchObject({ bloqueada: false, aplicado: false });
    expect(previsto.lineas[0]).toMatchObject({
      cantidadPedidaMilesimas: '3000',
      precioUnitarioPedido: '0.0067',
      sinRecepcionMilesimas: '0',
      valorStockCentimos: '2',
      diferenciaCentimos: '0',
    });
    problema(
      await api().post(`/invoices/${f.id}/aprobar`),
      'PRECONDITION_REQUIRED',
      428,
    );
    const clave = randomUUID();
    const aprobar = () =>
      api()
        .post(aprobarCotejo(f.id))
        .set('If-Match', String(f.version))
        .set('Idempotency-Key', clave);
    const definitivo = cotejoRecepcionesDtoSchema.parse(
      (await aprobar().expect(200)).body,
    );
    expect(definitivo).toMatchObject({
      aplicado: true,
      version: f.version + 1,
    });
    expect(definitivo.lineas[0].imputaciones).toHaveLength(3);
    expect((await aprobar().expect(200)).body).toEqual(definitivo);
    expect(await costeWip(o.obra.id)).toBe(0);

    const eventos = await db()
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.companyId, companyId), eq(auditLog.entityId, f.id)),
      );
    const evento = eventos.find(
      (a) => (a.meta as { accion?: string })?.accion === 'cotejo_recepciones',
    );
    expect(evento?.oldData).toMatchObject({ aplicado: false, lineas: [] });
    expect(evento?.newData).toMatchObject({
      aplicado: true,
      lineas: definitivo.lineas.map((l) => ({
        lineaFacturaId: l.lineaFacturaId,
        valorStockCentimos: '2',
      })),
    });
  });

  it('bloquea diferencias fuera de tolerancia y lleva a WIP la diferencia permitida y el consumo una vez', async () => {
    const o = await pedido('4', '10', '40');
    const excedida = await o.factura(5, 10);
    expect(await costeWip(o.obra.id)).toBe(0);
    const recibir = (version: number) =>
      api()
        .post(recibo(o.p.id))
        .set('If-Match', String(version))
        .send(o.entrega(2))
        .expect(201);
    const primera = recepcionObraDtoSchema.parse(
      (await recibir(o.p.version)).body,
    );
    await recibir(primera.versionPedido);
    const sobreprecio = await o.factura(2, 20);
    for (const f of [excedida, sobreprecio]) {
      const r = cotejoRecepcionesDtoSchema.parse(
        (await api().get(cotejo(f.id)).expect(200)).body,
      );
      expect(r).toMatchObject({ bloqueada: true, aplicado: false });
      if (f === excedida)
        expect(r.lineas[0].sinRecepcionMilesimas).toBe('1000');
      if (f === sobreprecio)
        expect(r.lineas[0].diferenciaCentimos).toBe('2000');
      problema(
        await api()
          .post(aprobarCotejo(f.id))
          .set('If-Match', String(f.version)),
        'P2P_MATCH_BLOCKED',
        409,
      );
    }
    expect(await costeWip(o.obra.id)).toBe(0);
    const f = await o.factura(2, 10.1);
    const r = cotejoRecepcionesDtoSchema.parse(
      (
        await api()
          .post(aprobarCotejo(f.id))
          .set('If-Match', String(f.version))
          .expect(200)
      ).body,
    );
    expect(r.lineas[0]).toMatchObject({
      diferenciaCentimos: '20',
      costeDirectoCentimos: '20',
    });
    expect(await costeWip(o.obra.id)).toBe(0.2);
    const listado = await api().get(`/compras/pedidos/${o.p.id}`).expect(200);
    expect(listado.body.recepciones).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: primera.id,
          facturada: true,
          valoracionExacta: true,
        }),
      ]),
    );
    problema(
      await api()
        .post(`/compras/recepciones/${primera.id}/anular`)
        .set('If-Match', String(primera.version))
        .send({ motivo: 'Revisión de la recepción' }),
      'P2P_RECEIPT_INVOICED',
      409,
    );
    await api()
      .post('/almacen/consumos')
      .send({
        almacenId: o.almacen.id,
        projectId: o.obra.id,
        fecha,
        lineas: [{ articuloId: o.articulo.id, cantidad: 2 }],
      })
      .expect(201);
    expect(await costeWip(o.obra.id)).toBe(20.2);
    const costes = (
      await api().get(`/projects/${o.obra.id}/cost-control`).expect(200)
    ).body;
    expect(costes).toMatchObject({
      acBreakdown: { facturasCompra: 0.2, almacen: 20 },
    });
  });

  it('serializa la recepción y el cotejo y protege el acceso por empresa, obra y actor', async () => {
    const o = await pedido('4', '10', '40');
    const entrega = o.entrega(3);
    const clave = randomUUID();
    const enviar = (body: typeof entrega, key: string, token = admin) =>
      api(token)
        .post(recibo(o.p.id))
        .set('If-Match', String(o.p.version))
        .set('Idempotency-Key', key)
        .send(body);
    problema(
      await api().post(recibo(o.p.id)).send(entrega),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api().post(recibo(o.p.id)).set('If-Match', '0').send(entrega),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await enviar(entrega, clave, await actor(await empresa(), 'admin')),
      'P2P_ORDER_NOT_FOUND',
      404,
    );
    const obraSinAcceso = await actor(companyId, 'obra');
    problema(
      await enviar(entrega, clave, obraSinAcceso),
      'PROJECT_NOT_FOUND',
      404,
    );
    const cliente = await actor(companyId, 'cliente');
    problema(await enviar(entrega, clave, cliente), 'PERMISSION_DENIED', 403);
    problema(
      await enviar({ ...entrega, fecha: '2026-02-30' }, clave),
      'VALIDATION_ERROR',
      400,
    );
    const candidatas = [
      { body: entrega, clave },
      { body: o.entrega(3), clave: randomUUID() },
    ];
    const carrera = await Promise.all(
      candidatas.map((c) => enviar(c.body, c.clave)),
    );
    expect(carrera.map((r) => r.status).sort()).toEqual([201, 412]);
    problema(
      carrera.find((r) => r.status === 412)!,
      'VERSION_CONFLICT',
      412,
    );
    const ganadora = carrera.find((r) => r.status === 201)!;
    const peticion = candidatas[carrera.indexOf(ganadora)];
    const otroActor = await actor(companyId, 'admin');
    problema(
      await enviar(peticion.body, peticion.clave, otroActor),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );

    const [a, b] = [await o.factura(2, 10), await o.factura(2, 10)];
    problema(
      await api(obraSinAcceso).post(aprobarCotejo(a.id)).set('If-Match', '1'),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await api().post(aprobarCotejo(a.id)),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api(obraSinAcceso).get(cotejo(a.id)),
      'INVOICE_NOT_FOUND',
      404,
    );
    const aprobaciones = await Promise.all(
      [a, b].map((f) =>
        api()
          .post(aprobarCotejo(f.id))
          .set('If-Match', String(f.version))
          .set('Idempotency-Key', randomUUID()),
      ),
    );
    expect(aprobaciones.map((r) => r.status).sort()).toEqual([200, 409]);
    problema(
      aprobaciones.find((r) => r.status === 409)!,
      'P2P_MATCH_BLOCKED',
      409,
    );
    const lineaRecepcion = recepcionObraDtoSchema.parse(ganadora.body).lineas[0]
      .id;
    const asignadas = await db()
      .select()
      .from(purchaseReceiptMatches)
      .where(eq(purchaseReceiptMatches.receiptLineId, lineaRecepcion));
    expect(asignadas.map((r) => r.quantityMilli)).toEqual([2000n]);
    const integridad = app.get(AuditIntegrityService);
    expect((await integridad.verificar(companyId)).integra).toBe(true);
  });
});
