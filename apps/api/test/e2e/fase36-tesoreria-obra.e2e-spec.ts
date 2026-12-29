import type { INestApplication } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  bankTransactions,
  companies,
  contacts,
  deliveryNotes,
  getDb,
  paymentMilestones,
  users,
} from '@erp/db';
import {
  addDays,
  conciliacionNorma43DtoSchema,
  previsionTesoreriaObraDtoSchema,
  remesaObraDtoSchema,
  repartirPorObra,
  toCents,
  hoyMadrid,
  verificarPain001,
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
  enInstante,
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

const IBAN_EMPRESA = 'ES9121000418450200051332';
const IBAN_OTRO = 'ES7921000813610123456789';

/** Extracto Norma 43 de la cuenta 2100-0418-0200051332 (80 posiciones). */
function norma43(
  movimientos: { fecha: string; importe: bigint; concepto: string }[],
  ajustes: { cuenta?: string; totalDebe?: bigint } = {},
): string {
  const aammdd = (iso: string) => iso.slice(2).replaceAll('-', '');
  const imp = (c: bigint) => (c < 0n ? -c : c).toString().padStart(14, '0');
  const dh = (c: bigint) => (c < 0n ? '1' : '2');
  const id = ajustes.cuenta ?? '210004180200051332';
  const hoy = hoyMadrid();
  const saldoInicial = 50_000_000n;
  const lineas = [
    `11${id}${aammdd(addDays(hoy, -1))}${aammdd(hoy)}2${imp(saldoInicial)}9783${'DINTEL'.padEnd(26)}   `,
  ];
  let debe = 0n;
  let haber = 0n;
  let nd = 0;
  let nh = 0;
  movimientos.forEach((m, i) => {
    if (m.importe < 0n) {
      debe -= m.importe;
      nd++;
    } else {
      haber += m.importe;
      nh++;
    }
    lineas.push(
      `22    0418${aammdd(m.fecha)}${aammdd(m.fecha)}99001${dh(m.importe)}${imp(m.importe)}${String(i + 1).padStart(10, '0')}${''.padEnd(28)}`,
    );
    lineas.push(`2301${m.concepto.padEnd(38).slice(0, 38)}${''.padEnd(38)}`);
  });
  const final = saldoInicial + haber - debe;
  lineas.push(
    `33${id}${String(nd).padStart(5, '0')}${imp(ajustes.totalDebe ?? debe)}${String(nh).padStart(5, '0')}${imp(haber)}${dh(final)}${imp(final)}978    `,
  );
  lineas.push(`88${'9'.repeat(18)}${String(lineas.length).padStart(6, '0')}`);
  return lineas.map((l) => l.padEnd(80)).join('\r\n');
}

describe('Fase 36 · tesorería por obra, remesas pain.001 y conciliación Norma 43', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let lector: string;
  let cuentaId: string;
  let proveedorId: string;
  let empresaId: string;
  let clienteId: string;
  let obraA: string;
  let obraB: string;
  let obraC: string;
  const hoy = hoyMadrid();
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);

  /** Factura aprobada con una línea por obra; devuelve id, número y vencimientos. */
  async function factura(
    kind: 'compra' | 'venta',
    lineas: { obraId: string; base: number }[],
    extra: Record<string, unknown> = {},
  ) {
    const numero = `F36-${kind}-${u()}`;
    const f = (
      await api()
        .post('/invoices')
        .send({
          kind,
          contactId: kind === 'compra' ? proveedorId : clienteId,
          invoiceNumber: numero,
          issueDate: addDays(hoy, -10),
          dueDate: addDays(hoy, 3),
          lines: lineas.map((l) => ({
            description: 'Obra',
            baseAmount: l.base,
            vatPct: 21,
            projectId: l.obraId,
          })),
          ...extra,
        })
        .expect(201)
    ).body as { id: string };
    if (kind === 'compra') {
      // Albarán validado del proveedor por la base: requisito de aprobación.
      await getDb()
        .insert(deliveryNotes)
        .values({
          companyId: empresaId,
          contactId: proveedorId,
          projectId: lineas[0].obraId,
          noteNumber: `ALB-${u()}`,
          noteDate: addDays(hoy, -12),
          amount: (
            lineas.reduce((s, l) => s + Math.round(l.base * 100), 0) / 100
          ).toFixed(2),
          status: 'validado',
          invoiceId: f.id,
        });
    }
    await api().post(`/invoices/${f.id}/aprobar`).expect(201);
    const vencimientos = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.invoiceId, f.id))
      .orderBy(asc(paymentMilestones.kind));
    return {
      id: f.id,
      numero,
      ordinario: vencimientos.find((v) => v.kind === 'ordinario')!,
      retencion: vencimientos.find((v) => v.kind === 'retencion'),
    };
  }
  const pendiente = (v: { amount: string; settledAmount: string }) => {
    const p = toCents(v.amount) - toCents(v.settledAmount);
    return p < 0n ? -p : p;
  };

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    cuentaId = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: `Banco ${u()}`, iban: IBAN_EMPRESA, bic: 'CAIXESBBXXX' })
        .expect(201)
    ).body.id;
    proveedorId = (
      await createContact(app, admin, {
        kind: 'proveedor',
        legalName: 'Estructuras F36 SL',
        iban: IBAN_OTRO,
      })
    ).id;
    [{ empresaId }] = await getDb()
      .select({ empresaId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.id, proveedorId));
    clienteId = (
      await createContact(app, admin, {
        kind: 'cliente',
        legalName: 'Promotora F36 SA',
      })
    ).id;
    obraA = (await createProject(app, admin)).id;
    obraB = (await createProject(app, admin)).id;
    obraC = (await createProject(app, admin)).id;
  });

  afterAll(async () => {
    await app?.close();
  });

  let remesa: { id: string; numero: string; total: bigint; obra: string };
  let ventaC: Awaited<ReturnType<typeof factura>>;
  let compraC: Awaited<ReturnType<typeof factura>>;

  it('(a) emite el pain.001 de una obra con CtrlSum exacto, segregación y sin doble remesado', async () => {
    const f1 = await factura('compra', [{ obraId: obraA, base: 1000.01 }]);
    const f2 = await factura('compra', [{ obraId: obraA, base: 33.33 }]);
    const mixta = await factura('compra', [
      { obraId: obraA, base: 10 },
      { obraId: obraB, base: 20 },
    ]);
    const cuerpo = (ids: string[]) => ({
      bankAccountId: cuentaId,
      fechaEjecucion: hoy,
      vencimientoIds: ids,
    });
    problema(
      await api()
        .post(`/tesoreria/obras/${obraA}/remesas`)
        .send(cuerpo([f1.ordinario.id, mixta.ordinario.id])),
      'TREASURY_DUE_OTHER_PROJECT',
      409,
    );
    const clave = `f36-${u()}`;
    const crear = (token = admin, ids = [f1.ordinario.id, f2.ordinario.id]) =>
      api(token)
        .post(`/tesoreria/obras/${obraA}/remesas`)
        .set('Idempotency-Key', clave)
        .send(cuerpo(ids));
    const creada = await crear().expect(201);
    const r = remesaObraDtoSchema.parse(creada.body);
    const total = pendiente(f1.ordinario) + pendiente(f2.ordinario);
    expect(r).toMatchObject({
      obraId: obraA,
      estado: 'borrador',
      version: 1,
      aprobada: false,
      totalCentimos: total.toString(),
      numeroOperaciones: 2,
    });
    expect((await crear().expect(201)).body).toEqual(creada.body);
    problema(
      await crear(admin, [f1.ordinario.id]),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );
    problema(await crear(gerente), 'IDEMPOTENCY_KEY_REUSED', 409);
    problema(
      await api()
        .post(`/tesoreria/obras/${obraA}/remesas`)
        .send(cuerpo([f1.ordinario.id])),
      'SEPA_DUE_IN_REMITTANCE',
      409,
    );

    const aprobar = (token: string, ifMatch?: string) => {
      const req = api(token).post(`/tesoreria/remesas-obra/${r.id}/aprobar`);
      return ifMatch === undefined ? req : req.set('If-Match', ifMatch);
    };
    const emitir = (token: string, ifMatch: string) =>
      api(token)
        .post(`/tesoreria/remesas-obra/${r.id}/emitir`)
        .set('If-Match', ifMatch);
    problema(
      await emitir(gerente, '1'),
      'TREASURY_REMITTANCE_NOT_APPROVED',
      409,
    );
    problema(await aprobar(gerente), 'PRECONDITION_REQUIRED', 428);
    problema(await aprobar(gerente, '0'), 'IF_MATCH_INVALID', 400);
    problema(await aprobar(gerente, '"9"'), 'VERSION_CONFLICT', 412);
    problema(await aprobar(admin, '1'), 'SOD_CONFLICT', 403);
    expect((await aprobar(lector, '1')).status).toBe(403);
    const aprobada = remesaObraDtoSchema.parse(
      (await aprobar(gerente, '"1"').expect(200)).body,
    );
    expect(aprobada).toMatchObject({
      version: 2,
      aprobada: true,
      ibanOrdenante: IBAN_EMPRESA,
    });
    problema(await emitir(gerente, '1'), 'VERSION_CONFLICT', 412);
    const emitida = remesaObraDtoSchema.parse(
      (await emitir(gerente, '2').expect(200)).body,
    );
    expect(emitida).toMatchObject({ estado: 'generada', version: 3 });
    const xml = (await api().get(`/tesoreria/remesas/${r.id}/xml`).expect(200))
      .text;
    expect(verificarPain001(xml)).toMatchObject({
      mensajeId: r.numero,
      numeroOperaciones: 2,
      ctrlSumCentimos: total,
      ibanOrdenante: IBAN_EMPRESA,
    });

    const auditoria = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'sepa_remittance'),
          eq(auditLog.entityId, r.id),
        ),
      );
    const metas = auditoria.map((a) => (a.meta as { accion?: string })?.accion);
    expect(metas).toEqual(expect.arrayContaining(['aprobar', 'emitir']));
    const aprobacion = auditoria.find(
      (a) => (a.meta as { accion?: string })?.accion === 'aprobar',
    )!;
    expect(aprobacion.oldData).toMatchObject({ approvedBy: null, version: 1 });
    expect(aprobacion.newData).toMatchObject({ version: 2 });

    const lista = (
      await api(lector).get(`/tesoreria/obras/${obraA}/remesas`).expect(200)
    ).body as { id: string; version: number }[];
    expect(lista.map((x) => [x.id, x.version])).toEqual([[r.id, 3]]);

    remesa = { id: r.id, numero: r.numero, total, obra: obraA };
  });

  it('(b) calcula el cash-flow por obra cruzando certificaciones, compras y retenciones', async () => {
    ventaC = await factura('venta', [{ obraId: obraC, base: 2000 }], {
      retentionPct: 5,
      retentionReleaseDate: addDays(hoy, 20),
    });
    compraC = await factura('compra', [{ obraId: obraC, base: 432.1 }]);
    const mixta = await factura('compra', [
      { obraId: obraC, base: 300 },
      { obraId: obraB, base: 100 },
    ]);
    const cuotaMixta = repartirPorObra(pendiente(mixta.ordinario), [
      { obraId: obraC, baseCentimos: 30_000n },
      { obraId: obraB, baseCentimos: 10_000n },
    ]).get(obraC)!;
    const url = `/tesoreria/obras/${obraC}/prevision?desde=${hoy}&hasta=${addDays(hoy, 27)}`;
    const p = previsionTesoreriaObraDtoSchema.parse(
      (await api(lector).get(url).expect(200)).body,
    );
    const cobros = pendiente(ventaC.ordinario);
    const retencion = pendiente(ventaC.retencion!);
    const pagos = pendiente(compraC.ordinario) + cuotaMixta;
    expect(p).toMatchObject({
      obraId: obraC,
      cobrosCentimos: cobros.toString(),
      retencionesCobrarCentimos: retencion.toString(),
      pagosProveedoresCentimos: pagos.toString(),
      pagosSubcontratasCentimos: '0',
      netoCentimos: (cobros + retencion - pagos).toString(),
    });
    expect(p.periodos).toHaveLength(4);
    expect(p.periodos[3].acumuladoCentimos).toBe(p.netoCentimos);
    expect(p.periodos[2].retencionesCobrarCentimos).toBe(retencion.toString());

    problema(
      await api().get(
        `/tesoreria/obras/${obraC}/prevision?desde=${hoy}&hasta=${addDays(hoy, 400)}`,
      ),
      'VALIDATION_ERROR',
      400,
    );
    const obraUsuario = await createObraUser(app, admin, [obraB]);
    const token = obraUsuario.tokens.accessToken;
    problema(await api(token).get(url), 'PROJECT_NOT_FOUND', 404);
    await api(token)
      .get(`/tesoreria/obras/${obraB}/prevision?desde=${hoy}&hasta=${hoy}`)
      .expect(200);
  });

  it('(c) concilia Norma 43 al céntimo contra la remesa y los vencimientos y detecta diferencias', async () => {
    const r = remesaObraDtoSchema.parse(
      (await api().get(`/tesoreria/remesas-obra/${remesa.id}`).expect(200))
        .body,
    );
    await api()
      .post(`/tesoreria/remesas/${remesa.id}/remitir`)
      .set('If-Match', `"${r.version}"`)
      .send({ fecha: hoy })
      .expect(200);
    const movimientos = [
      {
        fecha: hoy,
        importe: -remesa.total,
        concepto: `TRANSF ${remesa.numero}`,
      },
      {
        fecha: hoy,
        importe: pendiente(ventaC.ordinario),
        concepto: `COBRO ${ventaC.numero}`,
      },
      {
        fecha: hoy,
        importe: -(pendiente(compraC.ordinario) + 1n),
        concepto: `PAGO ${compraC.numero}`,
      },
      { fecha: hoy, importe: -777n, concepto: 'COMISION SIN DOCUMENTO' },
    ];
    const importar = (contenido: string, clave = `n43-${u()}`) =>
      api()
        .post('/tesoreria/extractos-norma43')
        .set('Idempotency-Key', clave)
        .send({ bankAccountId: cuentaId, contenido });
    problema(
      await importar(norma43(movimientos, { totalDebe: 1n })),
      'N43_INVALID',
      422,
    );
    problema(
      await importar(norma43(movimientos, { cuenta: '210008130123456789' })),
      'N43_ACCOUNT_MISMATCH',
      422,
    );
    const texto = norma43(movimientos);
    const extracto = (await importar(texto).expect(201)).body;
    expect(extracto).toMatchObject({
      version: 1,
      movimientos: 4,
      importados: 4,
      apuntesDebe: 3,
      apuntesHaber: 1,
    });
    problema(await importar(texto), 'BANK_STATEMENT_DUPLICATE', 409);

    const conciliar = (ifMatch?: string, clave = `con-${u()}`) => {
      const req = api()
        .post(`/tesoreria/extractos-norma43/${extracto.id}/conciliar`)
        .set('Idempotency-Key', clave);
      return ifMatch === undefined ? req : req.set('If-Match', ifMatch);
    };
    problema(await conciliar(), 'PRECONDITION_REQUIRED', 428);
    problema(await conciliar('2'), 'VERSION_CONFLICT', 412);
    expect(
      (
        await api(lector)
          .post(`/tesoreria/extractos-norma43/${extracto.id}/conciliar`)
          .set('If-Match', '1')
      ).status,
    ).toBe(403);
    const clave = `con-${u()}`;
    const res = conciliacionNorma43DtoSchema.parse(
      (await conciliar('1', clave).expect(200)).body,
    );
    expect(res.version).toBe(2);
    expect(res.resumen).toEqual({
      exactas: 2,
      conDiferencia: 1,
      ambiguas: 0,
      sinCandidato: 1,
      conciliadoCentimos: (
        pendiente(ventaC.ordinario) - remesa.total
      ).toString(),
      diferenciaCentimos: '-1',
    });
    const porImporte = (c: bigint) =>
      res.lineas.find((l) => l.importeCentimos === c.toString())!;
    expect(porImporte(-remesa.total)).toMatchObject({
      estado: 'exacta',
      tipo: 'remesa',
      documentoId: remesa.id,
      obraId: obraA,
      aplicada: true,
    });
    expect(porImporte(pendiente(ventaC.ordinario))).toMatchObject({
      estado: 'exacta',
      tipo: 'vencimiento',
      documentoId: ventaC.ordinario.id,
      obraId: obraC,
      aplicada: true,
    });
    expect(porImporte(-(pendiente(compraC.ordinario) + 1n))).toMatchObject({
      estado: 'diferencia',
      documentoId: compraC.ordinario.id,
      diferenciaCentimos: '-1',
      aplicada: false,
    });
    expect((await conciliar('1', clave).expect(200)).body).toEqual(
      JSON.parse(JSON.stringify(res)),
    );

    const [cobrado] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.id, ventaC.ordinario.id));
    expect(cobrado.status).toBe('pagado');
    const [compraViva] = await getDb()
      .select()
      .from(paymentMilestones)
      .where(eq(paymentMilestones.id, compraC.ordinario.id));
    expect(compraViva.status).toBe('previsto');
    const enlazados = await getDb()
      .select()
      .from(bankTransactions)
      .where(eq(bankTransactions.statementId, extracto.id));
    expect(
      enlazados
        .filter((m) => m.reconciliationKind)
        .map((m) => [m.reconciliationKind, m.projectId])
        .sort(),
    ).toEqual([
      ['remesa', obraA],
      ['vencimiento', obraC],
    ]);
    const auditados = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityType, 'bank_transaction'));
    expect(
      auditados.filter(
        (a) => (a.meta as { extractoId?: string })?.extractoId === extracto.id,
      ),
    ).toHaveLength(2);

    const segunda = conciliacionNorma43DtoSchema.parse(
      (await conciliar('2').expect(200)).body,
    );
    expect(
      segunda.lineas.filter((l) => l.estado === 'ya_conciliado'),
    ).toHaveLength(2);
    expect(segunda.resumen.conciliadoCentimos).toBe('0');
  });

  it('a las 00:30 de Madrid ya no admite ejecutar el día anterior, aún hoy en UTC', async () => {
    const f = await factura('compra', [{ obraId: obraB, base: 12.34 }]);
    const g = await createUserWithRole(app, admin, 'gerente');
    const [ayer, mismoDia] = await enInstante(
      app,
      '2031-01-14T23:30:00Z',
      g.user.email,
      async (t) => {
        const crear = (fechaEjecucion: string) =>
          api(t)
            .post(`/tesoreria/obras/${obraB}/remesas`)
            .send({
              bankAccountId: cuentaId,
              fechaEjecucion,
              vencimientoIds: [f.ordinario.id],
            });
        return [await crear('2031-01-14'), await crear('2031-01-15')];
      },
    );
    problema(ayer, 'SEPA_DATE_INVALID', 422);
    expect(mismoDia.status).toBe(201);
  });

  it('(d) serializa aprobaciones concurrentes y aísla empresa, obra y rol', async () => {
    const f = await factura('compra', [{ obraId: obraB, base: 12.34 }]);
    const r = remesaObraDtoSchema.parse(
      (
        await api()
          .post(`/tesoreria/obras/${obraB}/remesas`)
          .send({
            bankAccountId: cuentaId,
            fechaEjecucion: hoy,
            vencimientoIds: [f.ordinario.id],
          })
          .expect(201)
      ).body,
    );
    const carrera = await Promise.all(
      [0, 1].map(() =>
        api(gerente)
          .post(`/tesoreria/remesas-obra/${r.id}/aprobar`)
          .set('If-Match', '1'),
      ),
    );
    expect(carrera.map((x) => x.status).sort()).toEqual([200, 412]);
    problema(
      carrera.find((x) => x.status === 412)!,
      'VERSION_CONFLICT',
      412,
    );

    problema(
      await api(lector)
        .post(`/tesoreria/obras/${obraB}/remesas`)
        .send({
          bankAccountId: cuentaId,
          fechaEjecucion: hoy,
          vencimientoIds: [f.ordinario.id],
        }),
      'READ_ONLY_PROFILE',
      403,
    );

    const otraEmpresa = randomUUID();
    await getDb().insert(companies).values({
      id: otraEmpresa,
      name: 'F36 · Otra',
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
        fullName: 'Fase 36',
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
      await api(intruso).get(`/tesoreria/remesas-obra/${r.id}`),
      'SEPA_REMITTANCE_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso).get(`/tesoreria/obras/${obraB}/remesas`),
      'PROJECT_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso)
        .post(`/tesoreria/remesas-obra/${r.id}/emitir`)
        .set('If-Match', '2'),
      'SEPA_REMITTANCE_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso).get(
        `/tesoreria/obras/${obraB}/prevision?desde=${hoy}&hasta=${hoy}`,
      ),
      'PROJECT_NOT_FOUND',
      404,
    );
  });
});
