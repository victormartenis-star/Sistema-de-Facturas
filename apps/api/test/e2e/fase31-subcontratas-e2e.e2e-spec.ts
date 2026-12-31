import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  budgetItems,
  budgets,
  changeOrders,
  changeOrderLineas,
  contratosSubcontrata,
  getDb,
  journalEntries,
  projects,
  proveedores,
} from '@erp/db';
import { eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import { crearEmpresa } from './audit-test-utils';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  ifMatch,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

function problema(r: Response, status: number, errorCode: string) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({
    status,
    errorCode,
    correlationId: r.headers['x-request-id'],
  });
}

describe('Fase 31 — mediciones, acopios y cierre de subcontrata', () => {
  let app: INestApplication;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetTestDb();
  });

  async function escenario() {
    const admin = await registerUser(app);
    const token = admin.accessToken;
    const api = () => authed(app, token);
    const obra = await createProject(app, token);
    const contacto = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Subcontrata de prueba',
    });
    const [proveedor] = await getDb()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata',
        cifNif: 'B46000001',
        tipo: 'subcontrata',
        contactId: contacto.id,
      })
      .returning();
    const [contrato] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: proveedor.id,
        proyectoId: obra.id,
        status: 'activo',
        numeroContrato: 'F31-01',
        fechaInicio: '2026-09-01',
        fechaFinPrevista: '2027-03-31',
        importeTotal: '10000.00',
        retencionGarantiaPct: '5.00',
      })
      .returning();
    const [presupuesto] = await getDb()
      .insert(budgets)
      .values({
        companyId,
        projectId: obra.id,
        name: 'Presupuesto de ejecución',
        status: 'activo',
      })
      .returning();
    const [partida] = await getDb()
      .insert(budgetItems)
      .values({
        budgetId: presupuesto.id,
        code: '01.01.01',
        name: 'Partida base',
        unit: 'm2',
        quantity: '10.0000',
        unitPrice: '20.0000',
        totalAmount: '200.00',
      })
      .returning();
    const ruta = '/subcontratas/contratos/' + contrato.id;
    return { token, api, obra, contacto, contrato, ruta, partida };
  }

  async function cambio(
    projectId: string,
    seq: number,
    tipo: 'contradictorio' | 'modificado',
    precio: string,
    aprobado = true,
  ) {
    const [orden] = await getDb()
      .insert(changeOrders)
      .values({
        companyId,
        projectId,
        seq,
        numero: 'F31-' + seq,
        tipo,
        estado: aprobado ? 'aprobado' : 'borrador',
        titulo: 'Cambio ' + seq,
        descripcion: 'Cambio de unidades de obra',
        importeEstimado: precio,
        importeAprobado: aprobado ? precio : null,
      })
      .returning();
    const [linea] = await getDb()
      .insert(changeOrderLineas)
      .values({
        changeOrderId: orden.id,
        descripcion: 'Unidad adicional',
        unidad: 'ud',
        cantidad: '1.0000',
        precioUnitario: precio,
        importe: precio,
      })
      .returning();
    return linea.id;
  }

  async function otroContrato(e: Awaited<ReturnType<typeof escenario>>) {
    const [otro] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: e.contrato.proveedorId,
        proyectoId: e.obra.id,
        status: 'activo',
        numeroContrato: 'F31-02',
        fechaInicio: '2026-09-01',
        fechaFinPrevista: '2027-03-31',
        importeTotal: '10000.00',
      })
      .returning();
    return '/subcontratas/contratos/' + otro.id;
  }

  const octubre = {
    fecha: '2026-10-28',
    periodoDesde: '2026-10-01',
    periodoHasta: '2026-10-28',
  };
  const noviembre = {
    fecha: '2026-11-25',
    periodoDesde: '2026-11-01',
    periodoHasta: '2026-11-25',
  };
  const certRuta = (id: string) => '/subcontratas/certificaciones/' + id;

  it('reconoce un acopio, lo amortiza, contabiliza, sustituye la retención y revierte sin duplicar coste', async () => {
    const e = await escenario();
    const asentar = (id: string, version: number, body: object) =>
      e
        .api()
        .post(certRuta(id) + '/factura-compra')
        .set('If-Match', ifMatch(version))
        .set('Idempotency-Key', randomUUID())
        .send(body);
    const importeWip = async (periodo: string, costeReal: number) => {
      const r = await e
        .api()
        .get('/wip/propuesta')
        .query({ periodo, projectId: e.obra.id })
        .expect(200);
      expect(r.body[0]).toMatchObject({ costeReal });
    };

    const alta = await e
      .api()
      .post(e.ruta + '/acopios')
      .set('Idempotency-Key', randomUUID())
      .send({
        fecha: '2026-10-12',
        importe: '100.00',
        referencia: 'Acopio confirmado',
        budgetItemId: e.partida.id,
      })
      .expect(201);

    const primero = await e
      .api()
      .post(e.ruta + '/mediciones')
      .send({ ...octubre, altasAcopio: [alta.body.id] })
      .expect(201);
    expect(primero.body).toMatchObject({ base: '100.00', obra: '0.00' });
    const c1 = primero.body.certificacion;
    const a1 = await e
      .api()
      .post(certRuta(c1.id) + '/aprobar')
      .set('If-Match', ifMatch(c1.version))
      .expect(201);
    await asentar(c1.id, a1.body.version, {
      invoiceNumber: 'F31-100',
      issueDate: '2026-10-29',
    }).expect(201);
    await importeWip('2026-10', 0);

    const extra = await cambio(e.obra.id, 1, 'contradictorio', '40.00');
    const reformado = await cambio(e.obra.id, 2, 'modificado', '30.00');
    const medida = {
      ...noviembre,
      lineas: [
        { origen: 'presupuesto', origenId: e.partida.id, cantidadOrigen: '10' },
        { origen: 'cambio', origenId: extra, cantidadOrigen: '1' },
        { origen: 'cambio', origenId: reformado, cantidadOrigen: '1' },
      ],
      amortizaciones: [
        {
          acopioId: alta.body.id,
          regla: { tipo: 'proporcion', puntosBase: 2500 },
        },
      ],
    };
    const borrador = await e
      .api()
      .post(e.ruta + '/mediciones')
      .send(medida)
      .expect(201);
    expect(borrador.body).toMatchObject({
      obra: '270.00',
      amortizacion: '67.50',
      base: '202.50',
    });
    expect(
      borrador.body.lineas.map((l: { clase: string }) => l.clase).sort(),
    ).toEqual(['contradictorio', 'modificado', 'presupuesto']);
    const c2 = borrador.body.certificacion;
    problema(
      await e.api().post(certRuta(c2.id) + '/aprobar'),
      428,
      'PRECONDITION_REQUIRED',
    );
    const a2 = await e
      .api()
      .post(certRuta(c2.id) + '/aprobar')
      .set('If-Match', ifMatch(c2.version))
      .expect(201);
    await importeWip('2026-11', 270);
    const aval = await e
      .api()
      .post('/avales')
      .send({
        referencia: 'AV-F31',
        tipo: 'retencion_garantia',
        direccion: 'recibido',
        entidad: 'Banco F31',
        importe: 100,
        fechaEmision: '2026-11-01',
        projectId: e.obra.id,
        contactId: e.contacto.id,
      })
      .expect(201);

    const factura = await asentar(c2.id, a2.body.version, {
      invoiceNumber: 'AF-F31-101',
      issueDate: '2026-11-26',
      aval: {
        avalId: aval.body.id,
        motivo: 'Garantía bancaria de la certificación',
      },
      autofactura: {
        acuerdo: 'Acuerdo documental F31',
        fechaAcuerdo: '2026-09-01',
        aceptacion: 'Aceptación proveedor F31',
        remisionCopia: 'Acuse proveedor F31',
      },
    }).expect(201);
    expect(factura.body.facturaCompra).toMatchObject({
      baseAmount: 202.5,
      retentionAmount: 10.13,
    });
    const cierre = await e
      .api()
      .get(certRuta(c2.id) + '/medicion')
      .expect(200);
    expect(cierre.body).toMatchObject({
      facturaId: factura.body.facturaCompra.id,
      asientoId: expect.any(String),
      liberacionId: expect.any(String),
      autofactura: { acuerdo: 'Acuerdo documental F31' },
    });
    const libro = await e
      .api()
      .get('/contabilidad/asientos/' + cierre.body.asientoId)
      .expect(200);
    expect(libro.body.lineas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuenta: '6070',
          debe: 270,
          projectId: e.obra.id,
        }),
        expect.objectContaining({ cuenta: '4070', haber: 67.5 }),
        expect.objectContaining({ cuenta: '4001', haber: 10.13 }),
      ]),
    );
    await importeWip('2026-11', 270);
    const conciliacion = await e
      .api()
      .get('/contabilidad/conciliacion')
      .query({ fecha: '2026-11-30' })
      .expect(200);
    expect(conciliacion.body.partidas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          clave: 'anticipos_proveedores',
          auxiliar: 32.5,
          mayor: 32.5,
        }),
      ]),
    );
    expect(
      (
        await e
          .api()
          .get(e.ruta + '/acopios')
          .expect(200)
      ).body[0],
    ).toMatchObject({ pendiente: '32.50', amortizado: '67.50' });

    const revertir = () =>
      e
        .api()
        .post(certRuta(c2.id) + '/anular')
        .set('If-Match', ifMatch(factura.body.version))
        .send({ motivo: 'Reversión comprobada F31' });
    problema(await revertir(), 409, 'SUB_MEASUREMENT_RETENTION_RELEASE_ACTIVE');
    await e
      .api()
      .post(
        '/project-system/liberaciones/' + cierre.body.liberacionId + '/anular',
      )
      .set('If-Match', ifMatch(1))
      .send({ motivo: 'Revertir garantía F31' })
      .expect(200);
    await revertir().expect(201);
    const [anulado] = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.id, cierre.body.asientoId));
    expect(anulado.reversedById).toBeTruthy();
    expect(
      (
        await e
          .api()
          .get(e.ruta + '/acopios')
          .expect(200)
      ).body[0],
    ).toMatchObject({ pendiente: '100.00', amortizado: '0.00' });
    await importeWip('2026-11', 0);
    const log = await e
      .api()
      .get('/audit')
      .query({ entityType: 'acopio_subcontrata', entityId: alta.body.id })
      .expect(200);
    expect(log.body[0]).toMatchObject({
      oldData: { amortizado: '67.50' },
      newData: { amortizado: '0.00' },
    });
    expect(
      (await e.api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('rechaza excesos y cambios sin aprobar, y serializa reintentos y versiones', async () => {
    const e = await escenario();
    const pendiente = await cambio(
      e.obra.id,
      1,
      'contradictorio',
      '12.00',
      false,
    );
    const medir = (
      origen: string,
      origenId: string,
      cantidadOrigen: string,
      clave = randomUUID(),
    ) =>
      e
        .api()
        .post(e.ruta + '/mediciones')
        .set('Idempotency-Key', clave)
        .send({ ...octubre, lineas: [{ origen, origenId, cantidadOrigen }] });
    problema(
      await medir('presupuesto', e.partida.id, '11'),
      422,
      'SUB_MEASUREMENT_EXCESS',
    );
    problema(
      await medir('cambio', pendiente, '1'),
      422,
      'SUB_MEASUREMENT_SOURCE_INVALID',
    );

    const clave = randomUUID();
    const res = await Promise.all([
      medir('presupuesto', e.partida.id, '5', clave),
      medir('presupuesto', e.partida.id, '5', clave),
    ]);
    const c = res.find((r) => r.status === 201)!.body.certificacion;
    expect(
      res.filter((r) => r.status === 201 && !r.headers['idempotent-replayed']),
    ).toHaveLength(1);
    expect(
      (await medir('presupuesto', e.partida.id, '5', clave).expect(201))
        .headers['idempotent-replayed'],
    ).toBe('true');
    const aprobar = () =>
      e
        .api()
        .post(certRuta(c.id) + '/aprobar')
        .set('If-Match', ifMatch(c.version));
    const cambios = await Promise.all([aprobar(), aprobar()]);
    expect(cambios.map((r) => r.status).sort()).toEqual([201, 409]);
    problema(
      cambios.find((r) => r.status === 409)!,
      409,
      'VERSION_CONFLICT',
    );
  });

  it('limita el consumo del presupuesto entre contratos y acota la contención', async () => {
    const e = await escenario();
    const otraRuta = await otroContrato(e);
    const medir = (ruta: string, periodo = octubre) =>
      e
        .api()
        .post(ruta + '/mediciones')
        .send({
          ...periodo,
          lineas: [
            {
              origen: 'presupuesto',
              origenId: e.partida.id,
              cantidadOrigen: '6',
            },
          ],
        });
    const contencion = await getDb().transaction(async (tx) => {
      await tx
        .select({ id: contratosSubcontrata.id })
        .from(contratosSubcontrata)
        .where(eq(contratosSubcontrata.id, e.contrato.id))
        .for('update');
      return medir(e.ruta);
    });
    problema(contencion, 503, 'DB_TRANSACTION_BUSY');
    expect(contencion.headers['retry-after']).toBe('1');
    const primero = (await medir(e.ruta).expect(201)).body.certificacion;
    const segundo = (await medir(otraRuta, noviembre).expect(201)).body
      .certificacion;
    const aprobar = (c: { id: string; version: number }) =>
      e
        .api()
        .post(certRuta(c.id) + '/aprobar')
        .set('If-Match', ifMatch(c.version));
    const respuestas = await Promise.all([aprobar(primero), aprobar(segundo)]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 422]);
    problema(
      respuestas.find((r) => r.status === 422)!,
      422,
      'SUB_MEASUREMENT_EXCESS',
    );
  });

  it('aplica el límite vigente de un cambio aprobado al consumo de todos los contratos', async () => {
    const e = await escenario();
    const otraRuta = await otroContrato(e);
    const origenId = await cambio(e.obra.id, 1, 'modificado', '100.00');
    const medir = async (ruta: string, cantidadOrigen: string) => {
      const { body } = await e
        .api()
        .post(ruta + '/mediciones')
        .send({
          ...octubre,
          lineas: [{ origen: 'cambio', origenId, cantidadOrigen }],
        })
        .expect(201);
      return body.certificacion;
    };
    const aprobar = (c: { id: string; version: number }) =>
      e
        .api()
        .post(certRuta(c.id) + '/aprobar')
        .set('If-Match', ifMatch(c.version));

    await aprobar(await medir(e.ruta, '0.4000')).expect(201);
    const segundo = await medir(otraRuta, '0.5000');
    await getDb()
      .update(changeOrderLineas)
      .set({ cantidad: '0.7500', importe: '75.00' })
      .where(eq(changeOrderLineas.id, origenId));

    problema(await aprobar(segundo), 422, 'SUB_MEASUREMENT_EXCESS');
    const detalle = await e.api().get(certRuta(segundo.id)).expect(200);
    expect(detalle.body).toMatchObject({
      status: 'borrador',
      version: segundo.version,
    });
  });

  it('respeta el perímetro de obras y sociedades al medir y registrar acopios', async () => {
    const e = await escenario();
    const visible = await createProject(app, e.token);
    const rolObra = await createObraUser(app, e.token, [visible.id]);
    const apiObra = () => authed(app, rolObra.tokens.accessToken);
    problema(
      await apiObra()
        .post(e.ruta + '/acopios')
        .send({
          fecha: '2026-10-12',
          importe: '12.00',
          referencia: 'Acopio no accesible',
        }),
      404,
      'SUBCONTRACT_NOT_FOUND',
    );

    const ajena = await crearEmpresa('Sociedad de contraste F31');
    const [obra] = await getDb()
      .insert(projects)
      .values({ companyId: ajena, code: 'EXT-F31', name: 'Obra ajena' })
      .returning();
    const [p] = await getDb()
      .insert(proveedores)
      .values({
        companyId: ajena,
        razonSocial: 'Proveedor ajeno',
        cifNif: 'B46000002',
        tipo: 'subcontrata',
      })
      .returning();
    const [c] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId: ajena,
        proveedorId: p.id,
        proyectoId: obra.id,
        numeroContrato: 'EXT-F31',
        fechaInicio: '2026-09-01',
        fechaFinPrevista: '2027-03-31',
        importeTotal: '1000.00',
      })
      .returning();
    problema(
      await e.api().get('/subcontratas/contratos/' + c.id + '/acopios'),
      404,
      'SUBCONTRACT_NOT_FOUND',
    );
  });
});
