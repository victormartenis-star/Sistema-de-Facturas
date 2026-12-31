import type { INestApplication } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  budgetChapterSnapshots,
  budgetControlSnapshots,
  certificacionesSubcontrata,
  certifications,
  companies,
  contacts,
  contratosSubcontrata,
  deliveryNotes,
  getDb,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  proveedores,
  purchaseOrders,
  users,
} from '@erp/db';
import {
  cierreCopaDtoSchema,
  complementariaDtoSchema,
  copaDtoSchema,
  desgloseCapitulosDtoSchema,
  evaluacionControlObraDtoSchema,
  propuestaComplementariaDtoSchema,
  hoyMadrid,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createPhase,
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

function mesMas(hoy: string, n: number) {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return { ejercicio: Math.floor(total / 12), mes: (total % 12) + 1 };
}

describe('Opción 2 · Tramo 3 · CO-PA, capítulos y periodificación complementaria', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let otro: string;
  let empresaId: string;
  let obraA: string;
  let obraB: string;
  let certSubId: string;
  let complementariaId: string;
  const hoy = hoyMadrid();
  const m0 = mesMas(hoy, 0);
  const m1 = mesMas(hoy, 1);
  const m2 = mesMas(hoy, 2);
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);
  const rutaMes = (p: { ejercicio: number; mes: number }) =>
    `/cierre-mensual/${p.ejercicio}/${p.mes}`;
  const crear = (
    token: string,
    p: { ejercicio: number; mes: number },
    body: object,
    clave?: string,
  ) => {
    const r = api(token).post(`${rutaMes(p)}/complementaria`);
    if (clave) r.set('Idempotency-Key', clave);
    return r.send(body);
  };
  const accion = (
    token: string,
    id: string,
    nombre: 'aprobar' | 'anular',
    ifMatch?: string,
    body: object = {},
  ) => {
    const r = api(token).post(
      `/cierre-mensual/complementarias/${id}/${nombre}`,
    );
    if (ifMatch !== undefined) r.set('If-Match', ifMatch);
    return r.send(body);
  };

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Tramo 3 · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otra,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Tramo 3',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: ajeno,
        companyId: otra,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    obraA = (await createProject(app, admin)).id;
    obraB = (await createProject(app, admin)).id;
    obraUser = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    otro = await intruso();
    const proveedor = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: `Estructuras ${u()}`,
      })
    ).id;
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, proveedor));

    // Presupuesto activo: 01 = 6.000 € (fase F1) y 02 = 4.000 € (fase F2).
    const f1 = (await createPhase(app, admin, obraA)).id;
    const f2 = (await createPhase(app, admin, obraA)).id;
    const b = await createBudget(app, admin, obraA);
    await addBudgetItem(app, admin, b.id, {
      code: '01.01',
      unitPrice: 60,
      quantity: 100,
      phaseId: f1,
    });
    await addBudgetItem(app, admin, b.id, {
      code: '02.01',
      unitPrice: 40,
      quantity: 100,
      phaseId: f2,
    });
    await activateBudget(app, admin, b.id);

    // Comprometido: pedido emitido de 3.000 € en la fase F1.
    await getDb()
      .insert(purchaseOrders)
      .values({
        companyId: empresaId,
        projectId: obraA,
        contactId: proveedor,
        phaseId: f1,
        seq: 1,
        orderNumber: `PED-${u()}`,
        orderDate: hoy,
        description: 'Hormigón',
        amount: '3000.00',
        status: 'emitido',
      });
    // Coste real: compra aprobada de 5.000 € en la fase F2.
    const f = (
      await api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: proveedor,
          invoiceNumber: `FC-${u()}`,
          issueDate: hoy,
          dueDate: hoy,
          lines: [
            {
              description: 'Ferralla',
              baseAmount: 5000,
              vatPct: 21,
              projectId: obraA,
              phaseId: f2,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await getDb()
      .insert(deliveryNotes)
      .values({
        companyId: empresaId,
        contactId: proveedor,
        projectId: obraA,
        noteNumber: `ALB-${u()}`,
        noteDate: hoy,
        amount: '5000.00',
        status: 'validado',
        invoiceId: f.id,
      });
    await api().post(`/invoices/${f.id}/aprobar`).expect(201);

    // Subcontrata: contrato de 1.000 € con 450 € ejecutados y certificación
    // aprobada de 450 € sin factura (servicio devengado sin albarán).
    const [prov] = await getDb()
      .insert(proveedores)
      .values({
        companyId: empresaId,
        razonSocial: `Subcontratas ${u()}`,
        cifNif: `B${u()}`,
      })
      .returning({ id: proveedores.id });
    const [contrato] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId: empresaId,
        proveedorId: prov.id,
        proyectoId: obraA,
        numeroContrato: `SUB-${u()}`,
        fechaInicio: hoy,
        fechaFinPrevista: hoy,
        importeTotal: '1000.00',
        importeEjecutado: '450.00',
        status: 'activo',
      })
      .returning({ id: contratosSubcontrata.id });
    const [cert] = await getDb()
      .insert(certificacionesSubcontrata)
      .values({
        companyId: empresaId,
        contratoId: contrato.id,
        numero: 1,
        fecha: hoy,
        periodoDesde: hoy,
        periodoHasta: hoy,
        importeOrigen: '450.00',
        importeAnterior: '0.00',
        importePeriodo: '450.00',
        retencionPct: '0.00',
        retencionImporte: '0.00',
        importeLiquido: '450.00',
        status: 'aprobada',
        aprobadaAt: new Date(),
      })
      .returning({ id: certificacionesSubcontrata.id });
    certSubId = cert.id;

    // Certificado a origen: certificación de venta de 2.000 €.
    await getDb().insert(certifications).values({
      companyId: empresaId,
      projectId: obraA,
      seq: 1,
      certDate: hoy,
      status: 'borrador',
      cumulativeAmount: '2000.00',
      periodAmount: '2000.00',
      cumulativePct: '20.00',
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) desglose por capítulo en vivo: reparto por fase y cuadre con el control', async () => {
    const d = desgloseCapitulosDtoSchema.parse(
      (
        await api()
          .get(`/control-presupuestario/obras/${obraA}/capitulos`)
          .expect(200)
      ).body,
    );
    expect(d.capitulos).toEqual([
      expect.objectContaining({
        capitulo: '01',
        vigenteCentimos: '600000',
        comprometidoCentimos: '300000',
        costeRealCentimos: '0',
        desviacionCentimos: '-300000',
        desviacionBps: '-5000',
        nivel: 'ok',
      }),
      expect.objectContaining({
        capitulo: '02',
        vigenteCentimos: '400000',
        costeRealCentimos: '500000',
        desviacionCentimos: '100000',
        desviacionBps: '2500',
        consumoBps: '12500',
        nivel: 'critico',
      }),
      expect.objectContaining({
        capitulo: null,
        vigenteCentimos: '0',
        comprometidoCentimos: '55000',
        nivel: 'sin_presupuesto',
      }),
    ]);
    const control = (
      await api().get(`/control-presupuestario/obras/${obraA}`).expect(200)
    ).body;
    expect(d.totales).toMatchObject({
      vigenteCentimos: control.vigenteCentimos,
      comprometidoCentimos: control.comprometidoCentimos,
      costeRealCentimos: control.costeRealCentimos,
      totalCentimos: '855000',
      consumoBps: control.consumoBps,
    });
    expect(control.totalCentimos).toBe('855000');
    problema(
      await api(obraUser).get(
        `/control-presupuestario/obras/${obraB}/capitulos`,
      ),
      'PROJECT_NOT_FOUND',
      404,
    );
    problema(
      await api(otro).get(`/control-presupuestario/obras/${obraA}/capitulos`),
      'PROJECT_NOT_FOUND',
      404,
    );
  });

  it('(b) complementaria: propuesta, validaciones, idempotencia, If-Match, SoD y asiento con reversión el día 1', async () => {
    const prop = propuestaComplementariaDtoSchema.parse(
      (
        await api()
          .get(`${rutaMes(m0)}/complementaria/propuesta`)
          .expect(200)
      ).body,
    );
    expect(prop.obras).toEqual([
      expect.objectContaining({
        projectId: obraA,
        vigenteCentimos: '1000000',
        certificadoOrigenCentimos: '200000',
      }),
    ]);
    expect(prop.servicios).toEqual([
      expect.objectContaining({
        certificacionSubcontrataId: certSubId,
        importeCentimos: '45000',
      }),
    ]);
    const prod = (ejecutadoOrigenCentimos: string, projectId = obraA) => ({
      produccion: [{ projectId, capitulo: '01', ejecutadoOrigenCentimos }],
    });
    problema(
      await crear(administracion, m0, prod('200000')),
      'COMPLEMENTARY_PRODUCTION_NOT_POSITIVE',
      422,
    );
    problema(
      await crear(administracion, m0, prod('1000001')),
      'COMPLEMENTARY_PRODUCTION_EXCEEDS_BUDGET',
      422,
    );
    problema(
      await crear(administracion, m0, prod('350000', randomUUID())),
      'PROJECT_NOT_FOUND',
      404,
    );
    problema(await crear(lector, m0, prod('350000')), 'READ_ONLY_PROFILE', 403);
    problema(
      await crear(obraUser, m0, prod('350000')),
      'PERMISSION_DENIED',
      403,
    );

    const k = `comp-${u()}`;
    const r1 = await crear(administracion, m0, prod('350000'), k).expect(201);
    const c = complementariaDtoSchema.parse(r1.body);
    expect(c).toMatchObject({
      estado: 'borrador',
      produccionCentimos: '150000',
      serviciosCentimos: '45000',
      totalCentimos: '195000',
      version: 1,
    });
    expect(c.lineas.map((l) => [l.tipo, l.importeCentimos, l.cuenta])).toEqual([
      ['produccion', '150000', '7050'],
      ['servicio', '45000', '6070'],
    ]);
    expect(
      (await crear(administracion, m0, prod('350000'), k).expect(201)).body,
    ).toEqual(r1.body);
    problema(
      await crear(administracion, m0, prod('360000'), k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(
      await crear(administracion, m0, prod('360000')),
      'COMPLEMENTARY_EXISTS',
      409,
    );

    problema(
      await accion(administracion, c.id, 'aprobar', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await accion(gerente, c.id, 'aprobar'),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await accion(gerente, c.id, 'aprobar', '"x"'),
      'IF_MATCH_INVALID',
      400,
    );
    problema(
      await accion(gerente, c.id, 'aprobar', '"9"'),
      'VERSION_CONFLICT',
      412,
    );
    const ok = complementariaDtoSchema.parse(
      (await accion(gerente, c.id, 'aprobar', '"1"').expect(200)).body,
    );
    expect(ok).toMatchObject({ estado: 'aprobada', version: 2 });
    problema(
      await accion(admin, c.id, 'aprobar', '"2"'),
      'COMPLEMENTARY_NOT_DRAFT',
      409,
    );
    complementariaId = c.id;

    // Asiento a fin de mes y contra-asiento el día 1 del mes siguiente.
    const asientos = await getDb()
      .select()
      .from(journalEntries)
      .where(
        inArray(journalEntries.id, [ok.asientoId!, ok.asientoReversionId!]),
      );
    const original = asientos.find((a) => a.id === ok.asientoId)!;
    const reversion = asientos.find((a) => a.id === ok.asientoReversionId)!;
    expect(original).toMatchObject({
      entryDate: prop.fechaCorte,
      source: 'periodificacion',
      sourceId: c.id,
    });
    expect(reversion).toMatchObject({
      entryDate: prop.fechaReversion,
      reversesId: original.id,
    });
    expect(prop.fechaReversion.slice(8)).toBe('01');
    const lineas = await getDb()
      .select({
        cuenta: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        projectId: journalEntryLines.projectId,
      })
      .from(journalEntryLines)
      .innerJoin(
        ledgerAccounts,
        eq(ledgerAccounts.id, journalEntryLines.accountId),
      )
      .where(eq(journalEntryLines.entryId, original.id))
      .orderBy(asc(journalEntryLines.lineNo));
    expect(lineas).toEqual([
      { cuenta: '4309', debe: '1500.00', haber: '0.00', projectId: obraA },
      { cuenta: '7050', debe: '0.00', haber: '1500.00', projectId: obraA },
      { cuenta: '6070', debe: '450.00', haber: '0.00', projectId: obraA },
      { cuenta: '4009', debe: '0.00', haber: '450.00', projectId: obraA },
    ]);
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'complementary_accrual'),
          eq(auditLog.entityId, c.id),
          eq(auditLog.action, 'update'),
        ),
      );
    expect(aud).toMatchObject({
      oldData: { estado: 'borrador', version: 1 },
      newData: { estado: 'aprobada', version: 2, asientoId: original.id },
    });
  });

  it('(c) la foto mensual guarda el desglose por capítulo con los servicios devengados', async () => {
    const ev = evaluacionControlObraDtoSchema.parse(
      (
        await api(administracion)
          .post(`/control-presupuestario/obras/${obraA}/evaluar`)
          .send(m0)
          .expect(201)
      ).body,
    );
    expect(ev.foto).toMatchObject({
      comprometidoCentimos: '355000',
      costeRealCentimos: '500000',
      periodificadoCentimos: '45000',
      totalCentimos: '900000',
    });
    const filas = await getDb()
      .select()
      .from(budgetChapterSnapshots)
      .where(eq(budgetChapterSnapshots.snapshotId, ev.foto.id));
    expect(filas).toHaveLength(3);
    expect(filas.reduce((s, f) => s + f.totalCents, 0n)).toBe(900_000n);
    expect(filas.find((f) => f.chapter === null)).toMatchObject({
      committedCents: 55_000n,
      accruedCents: 45_000n,
    });
    const [foto] = await getDb()
      .select({ total: budgetControlSnapshots.totalCents })
      .from(budgetControlSnapshots)
      .where(eq(budgetControlSnapshots.id, ev.foto.id));
    expect(foto.total).toBe(900_000n);
    const d = desgloseCapitulosDtoSchema.parse(
      (
        await api(lector)
          .get(
            `/control-presupuestario/obras/${obraA}/capitulos?ejercicio=${m0.ejercicio}&mes=${m0.mes}`,
          )
          .expect(200)
      ).body,
    );
    expect(d.totales.totalCentimos).toBe('900000');
  });

  it('(d) CO-PA ejecutivo: consolidado, cierre inmutable, idempotencia y visibilidad', async () => {
    const q = `?ejercicio=${m0.ejercicio}&mes=${m0.mes}`;
    const copa = copaDtoSchema.parse(
      (await api().get(`/control-presupuestario/copa${q}`).expect(200)).body,
    );
    expect(copa.obras.find((o) => o.projectId === obraA)).toMatchObject({
      vigenteCentimos: '1000000',
      certificadoCentimos: '200000',
      produccionNoCertificadaCentimos: '150000',
      ingresosCentimos: '350000',
      costeRealCentimos: '500000',
      periodificadoCentimos: '45000',
      costesCentimos: '545000',
      margenCentimos: '-195000',
      margenBps: '-5571',
      margenCajaCentimos: '0',
      desviacionCentimos: '-455000',
      desviacionBps: '-4550',
    });
    expect(copa.obras.find((o) => o.projectId === obraB)).toMatchObject({
      margenBps: null,
      desviacionBps: null,
    });
    expect(copa.totales).toMatchObject({
      ingresosCentimos: '350000',
      margenCentimos: '-195000',
    });
    const vista = copaDtoSchema.parse(
      (await api(obraUser).get(`/control-presupuestario/copa${q}`).expect(200))
        .body,
    );
    expect(vista.obras.map((o) => o.projectId)).toEqual([obraA]);
    const ajena = copaDtoSchema.parse(
      (await api(otro).get(`/control-presupuestario/copa${q}`).expect(200))
        .body,
    );
    expect(ajena.obras).toEqual([]);
    expect(
      (await api().get('/control-presupuestario/copa?ejercicio=2026')).status,
    ).toBe(400);

    const cerrar = (token: string, body: object, clave?: string) => {
      const r = api(token).post('/control-presupuestario/copa/cierres');
      if (clave) r.set('Idempotency-Key', clave);
      return r.send(body);
    };
    problema(await cerrar(lector, m0), 'READ_ONLY_PROFILE', 403);
    problema(await cerrar(obraUser, m0), 'PERMISSION_DENIED', 403);
    const k = `copa-${u()}`;
    const r1 = await cerrar(administracion, m0, k).expect(201);
    const cierre = cierreCopaDtoSchema.parse(r1.body);
    expect(cierre.cierres).toHaveLength(2);
    expect(cierre.cierres.find((c) => c.projectId === obraA)).toMatchObject({
      margenCentimos: '-195000',
      ingresosCentimos: '350000',
    });
    expect((await cerrar(administracion, m0, k).expect(201)).body).toEqual(
      r1.body,
    );
    problema(
      await cerrar(administracion, m1, k),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(await cerrar(administracion, m0), 'COPA_CLOSE_EXISTS', 409);
    const leidos = cierreCopaDtoSchema.parse(
      (
        await api(obraUser)
          .get(`/control-presupuestario/copa/cierres${q}`)
          .expect(200)
      ).body,
    );
    expect(leidos.cierres.map((c) => c.projectId)).toEqual([obraA]);
    const trazas = await getDb()
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(eq(auditLog.entityType, 'copa_executive_close'));
    expect(trazas).toHaveLength(2);
  });

  it('(e) SoD, anulación, obsolescencia y aislamiento multiempresa', async () => {
    // El gerente prepara la del mes siguiente (solo servicios) y no la aprueba.
    const c1 = complementariaDtoSchema.parse(
      (await crear(gerente, m1, {}).expect(201)).body,
    );
    expect(c1).toMatchObject({
      produccionCentimos: '0',
      serviciosCentimos: '45000',
    });
    problema(
      await accion(gerente, c1.id, 'aprobar', '"1"'),
      'SOD_CONFLICT',
      403,
    );
    expect(
      (await accion(administracion, c1.id, 'anular', '"1"', { motivo: 'x' }))
        .status,
    ).toBe(400);
    const anulada = complementariaDtoSchema.parse(
      (
        await accion(administracion, c1.id, 'anular', '"1"', {
          motivo: 'Preparada por error',
        }).expect(200)
      ).body,
    );
    expect(anulada).toMatchObject({
      estado: 'anulada',
      version: 2,
      motivoAnulacion: 'Preparada por error',
    });
    problema(
      await accion(admin, c1.id, 'aprobar', '"2"'),
      'COMPLEMENTARY_NOT_DRAFT',
      409,
    );

    // Obsoleta: la certificación de subcontrata deja de estar devengada.
    const c2 = complementariaDtoSchema.parse(
      (await crear(administracion, m2, {}).expect(201)).body,
    );
    // Recalcular: quien recalcula pasa a ser el preparador (SoD).
    const recalc = (token: string, id: string, ifMatch?: string) => {
      const r = api(token).post(
        `/cierre-mensual/complementarias/${id}/recalcular`,
      );
      if (ifMatch !== undefined) r.set('If-Match', ifMatch);
      return r.send({});
    };
    problema(await recalc(gerente, c2.id), 'PRECONDITION_REQUIRED', 428);
    problema(await recalc(lector, c2.id, '"1"'), 'READ_ONLY_PROFILE', 403);
    const r2 = complementariaDtoSchema.parse(
      (await recalc(gerente, c2.id, '"1"').expect(200)).body,
    );
    expect(r2).toMatchObject({ version: 2, serviciosCentimos: '45000' });
    problema(
      await accion(gerente, c2.id, 'aprobar', '"2"'),
      'SOD_CONFLICT',
      403,
    );
    await getDb()
      .update(certificacionesSubcontrata)
      .set({
        status: 'anulada',
        anuladaAt: new Date(),
        motivoAnulacion: 'Prueba',
      })
      .where(eq(certificacionesSubcontrata.id, certSubId));
    problema(
      await accion(admin, c2.id, 'aprobar', '"2"'),
      'COMPLEMENTARY_STALE',
      409,
    );
    problema(await recalc(admin, c2.id, '"2"'), 'COMPLEMENTARY_EMPTY', 422);
    problema(await crear(administracion, m1, {}), 'COMPLEMENTARY_EMPTY', 422);

    // Otra empresa: 404 sin filtrar la existencia ni cambiar nada.
    problema(
      await api(otro).get(
        `/cierre-mensual/complementarias/${complementariaId}`,
      ),
      'COMPLEMENTARY_NOT_FOUND',
      404,
    );
    problema(
      await accion(otro, c2.id, 'anular', '"1"', { motivo: 'Intento ajeno' }),
      'COMPLEMENTARY_NOT_FOUND',
      404,
    );
    const lista = await api(otro)
      .get(`${rutaMes(m0)}/complementarias`)
      .expect(200);
    expect(lista.body).toEqual([]);
    problema(
      await api(obraUser).get(
        `/cierre-mensual/complementarias/${complementariaId}`,
      ),
      'PERMISSION_DENIED',
      403,
    );
    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
