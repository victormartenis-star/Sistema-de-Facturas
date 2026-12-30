import type { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  contacts,
  documents,
  getDb,
  invoiceTaxData,
  invoices,
  taxRegimes,
  trabajadores,
  users,
} from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
}
const motivo = 'Motivo sintético de prueba';
const ANIO = Number(hoyMadrid().slice(0, 4));
const hoy = hoyMadrid();

// Límites, plazos y cifras sintéticos: ninguno es un valor legal.
const comun = {
  comparador: 'mayor',
  consecuencia: 'Consecuencia sintética',
  norma: 'Norma sintética de prueba',
};
const auditoria = {
  ...comun,
  limites: [
    { magnitud: 'activo', valor: '10000000' },
    { magnitud: 'cifra_negocios', valor: '5000000' },
    { magnitud: 'plantilla_media', valor: '5000' },
  ],
  minimoLimites: 2,
  ejerciciosConsecutivos: 2,
  mide: 'propio',
  rige: 'superado',
};
const volumen = {
  ...comun,
  limites: [{ magnitud: 'volumen_operaciones', valor: '500000' }],
  minimoLimites: 1,
  mide: 'anterior',
  rige: 'superado',
};
const regla = (tipo: string, meses: number, desde = 'cierre') => ({
  tipo,
  meses,
  desde,
  norma: 'Norma sintética de prueba',
});
const CALENDARIO = [
  regla('formulacion', 3),
  regla('legalizacion_libros', 4),
  regla('aprobacion', 6),
  regla('deposito', 1, 'aprobacion'),
];
type Op = { token?: string; version?: number; clave?: string };
interface Obligacion {
  id: string;
  tipo: string;
  vencimiento: string;
  version: number;
}

describe('Fase 63 · Umbrales legales y calendario societario', () => {
  let app: INestApplication;
  let admin: string, gerente: string, companyId: string;
  let serie = 0;

  const escribir = (
    metodo: 'post' | 'put' | 'patch',
    url: string,
    d: object,
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](`/cumplimiento/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/cumplimiento/${url}`);
  const umbral = (
    codigo: string,
    d: object,
    ejercicio = ANIO - 1,
    op: Op = {},
  ) => escribir('put', `umbrales/${ejercicio}/${codigo}`, d, op);
  const situacion = async (ejercicio: number, token = admin) =>
    (await leer(`umbrales?ejercicio=${ejercicio}`, token).expect(200)).body;
  const de = async (codigo: string, ejercicio: number) =>
    (await situacion(ejercicio)).umbrales.find(
      (u: { codigo: string }) => u.codigo === codigo,
    );
  const magnitudes = async (ejercicio: number) =>
    (await situacion(ejercicio)).magnitudes.find(
      (m: { ejercicio: number }) => m.ejercicio === ejercicio,
    );
  const venta = (fecha: string, importe: number) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: [
          { cuenta: '5720', debe: importe },
          { cuenta: '7050', haber: importe },
        ],
      })
      .expect(201);
  async function documento(empresa = companyId) {
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [d] = await getDb()
      .insert(documents)
      .values({
        companyId: empresa,
        storageKey: `prueba/${fileSha256}`,
        fileName: 'acta.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    return d;
  }
  const generar = async (obligaciones: object[], ejercicio = ANIO - 1) => {
    const r = await escribir('post', `calendario/${ejercicio}`, {
      obligaciones,
    }).expect(201);
    const creadas = r.body.creadas as Obligacion[];
    return {
      omitidas: r.body.omitidas as object[],
      porTipo: Object.fromEntries(creadas.map((o) => [o.tipo, o])),
    };
  };
  const evidencia = (o: Obligacion, documentoId: string, d: object = {}) =>
    escribir(
      'post',
      `obligaciones/${o.id}/evidencia`,
      { documentoId, fecha: `${ANIO}-01-01`, referencia: 'Acta 1', ...d },
      { version: o.version },
    );
  const calendario = async (q: string) =>
    (await leer(`calendario?${q}`).expect(200)).body
      .obligaciones as (Obligacion & Record<string, unknown>)[];

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    await authed(app, admin)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'pymes' })
      .expect((r) => expect([200, 201]).toContain(r.status));
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  async function otraEmpresa() {
    const ajena = await crearEmpresa('Empresa ajena sintética');
    const [u] = await getDb()
      .insert(users)
      .values({
        companyId: ajena,
        email: `ajeno-${randomUUID()}@example.test`,
        fullName: 'Usuario ajeno',
        role: 'admin',
        passwordHash: 'x',
      })
      .returning();
    const iat = Math.trunc(Date.now() / 1000);
    return {
      ajena,
      usuario: u.id,
      token: signJwt(
        {
          sub: u.id,
          companyId: ajena,
          email: u.email,
          role: 'admin',
          iat,
          exp: iat + 3600,
        },
        TEST_JWT_SECRET,
      ),
    };
  }

  it('catálogo: crea, exige versión, idempotencia, roles y empresa', async () => {
    const clave = randomUUID();
    const p = await umbral('auditoria', auditoria, ANIO, { clave });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ version: 1, limites: auditoria.limites });
    expect(
      (await umbral('auditoria', auditoria, ANIO, { clave })).body,
    ).toEqual(p.body);
    const otro = { ...auditoria, minimoLimites: 1 };
    problema(
      await umbral('auditoria', otro, ANIO, { clave }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await umbral('auditoria', otro, ANIO),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await umbral('auditoria', otro, ANIO, { version: 0 }),
      400,
      'IF_MATCH_INVALID',
    );
    problema(
      await umbral('auditoria', otro, ANIO, { version: 9 }),
      409,
      'VERSION_CONFLICT',
    );
    problema(
      await umbral('auditoria', { ...auditoria, limites: [] }, ANIO, {
        version: 1,
      }),
      400,
      'VALIDATION_ERROR',
    );
    problema(await umbral('inventado', auditoria), 400, 'VALIDATION_ERROR');
    const b = await umbral('auditoria', otro, ANIO, { version: 1 });
    expect(b.body).toMatchObject({ version: 2, minimoLimites: 1 });

    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    expect((await situacion(ANIO, lector)).sinCatalogo).toHaveLength(8);
    expect(
      (await umbral('auditoria', otro, ANIO, { token: lector, version: 2 }))
        .status,
    ).toBe(403);
    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    for (const url of [
      `umbrales?ejercicio=${ANIO}`,
      `umbrales/catalogo?ejercicio=${ANIO}`,
      `evaluaciones?ejercicio=${ANIO}`,
      `calendario?anio=${ANIO}`,
    ])
      problema(await leer(url, jefe), 403, 'PERMISSION_DENIED');
    const { token } = await otraEmpresa();
    expect((await situacion(ANIO, token)).umbrales).toEqual([]);
  });

  it('auditoría: dos de tres durante dos ejercicios, con las cifras del ERP', async () => {
    await getDb()
      .insert(trabajadores)
      .values([
        { companyId, nombre: 'Propio', fechaAlta: `${ANIO - 4}-01-01` },
        { companyId, nombre: 'Sin fecha' },
        {
          companyId,
          nombre: 'Ajeno',
          tipo: 'subcontratado',
          fechaAlta: `${ANIO - 4}-01-01`,
        },
      ]);
    await venta(`${ANIO - 4}-06-30`, 40_000);
    await venta(`${ANIO - 3}-06-30`, 40_000);
    await venta(`${ANIO - 2}-06-30`, 60_000);
    await venta(`${ANIO - 1}-06-30`, 60_000);
    for (const a of [ANIO - 3, ANIO - 2, ANIO - 1])
      await umbral('auditoria', auditoria, a).expect(200);

    const antes = await de('auditoria', ANIO - 1);
    expect(antes).toMatchObject({
      ejercicioMedido: ANIO - 1,
      superado: true,
      anterior: false,
      cambia: true,
      vigente: true,
      limites: [
        { magnitud: 'activo', valor: '20000000', superado: true },
        { magnitud: 'cifra_negocios', valor: '6000000', superado: true },
        { magnitud: 'plantilla_media', valor: '100', superado: false },
      ],
    });
    // El primer año por encima todavía no obliga.
    expect(await de('auditoria', ANIO - 2)).toMatchObject({
      superado: false,
      cambia: false,
    });
    expect((await magnitudes(ANIO - 1)).trabajadoresSinFecha).toBe(1);

    // Cerrar un ejercicio no altera ni las ventas ni el activo.
    await authed(app, admin)
      .post(`/contabilidad/ejercicios/${ANIO - 4}/cerrar`)
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(await de('auditoria', ANIO - 1)).toEqual(antes);
  });

  it('la situación ganada hace años se conserva sin otra racha', async () => {
    // Dos años seguidos por encima obligan aunque después se alternen.
    const una = {
      ...auditoria,
      limites: [{ magnitud: 'cifra_negocios', valor: '1000000' }],
      minimoLimites: 1,
    };
    const base = ANIO - 14;
    for (const [i, importe] of [
      20_000, 20_000, 1, 20_000, 1, 20_000, 1, 20_000, 1,
    ].entries())
      await venta(`${base + i}-06-30`, importe);
    await umbral('pyg_abreviada', una, base + 8).expect(200);
    expect(await de('pyg_abreviada', base + 8)).toMatchObject({
      superado: true,
    });
  });

  it('gran empresa: cuenta las ventas con efecto y solo al pasar del límite', async () => {
    const [cliente] = await getDb()
      .insert(contacts)
      .values({ companyId, legalName: 'Cliente sintético', kind: 'cliente' })
      .returning();
    const factura = async (
      base: string,
      d: Partial<typeof invoices.$inferInsert> = {},
    ) => {
      const [f] = await getDb()
        .insert(invoices)
        .values({
          companyId,
          kind: 'venta',
          status: 'aprobada',
          contactId: cliente.id,
          invoiceNumber: `S-${++serie}`,
          issueDate: `${ANIO - 1}-05-10`,
          baseAmount: base,
          vatAmount: '0.00',
          totalAmount: base,
          ...d,
        })
        .returning();
      return f;
    };
    await umbral('gran_empresa_iva', volumen, ANIO).expect(200);
    await factura('5000.00');
    await factura('900.00', { status: 'borrador' });
    await factura('900.00', { kind: 'compra' });
    await factura('900.00', { issueDate: `${ANIO - 2}-12-31` });
    const noSujeta = await factura('900.00');
    const [usuario] = await getDb()
      .select()
      .from(users)
      .where(eq(users.companyId, companyId))
      .limit(1);
    await getDb().insert(invoiceTaxData).values({
      companyId,
      contactId: cliente.id,
      invoiceId: noSujeta.id,
      treatment: 'no_sujeto',
      createdBy: usuario.id,
      updatedBy: usuario.id,
    });
    expect(await de('gran_empresa_iva', ANIO)).toMatchObject({
      ejercicioMedido: ANIO - 1,
      superado: false,
      vigente: false,
      limites: [{ valor: '500000', limite: '500000' }],
      avisos: [],
    });
    await factura('0.01');
    // El mismo límite, distinto en el régimen de IVA confirmado.
    await getDb().insert(taxRegimes).values({
      companyId,
      year: ANIO,
      regime: 'pyme',
      sii: false,
      prorataBps: 10_000,
      largeCompanyThresholdCents: 600_000n,
      m347ThresholdCents: 1n,
      siiBusinessDays: 4,
      siiCapDay: 15,
      holidays: [],
      calendar: [],
      legalBasis: 'Norma sintética',
      createdBy: usuario.id,
      updatedBy: usuario.id,
    });
    expect(await de('gran_empresa_iva', ANIO)).toMatchObject({
      superado: true,
      cambia: true,
      vigente: true,
      avisos: ['DISTINTO_DE_PARAMETROS_FISCALES'],
    });
  });

  it('ejercicio en curso: lo acumulado ya superado es firme; el resto, previsión', async () => {
    const limite = (valor: string) => ({
      ...comun,
      limites: [{ magnitud: 'cifra_negocios', valor }],
      minimoLimites: 1,
      mide: 'anterior',
      rige: 'superado',
    });
    await venta(`${ANIO}-01-01`, 1_000);
    await umbral('fraccionado_base', limite('99999'), ANIO + 1).expect(200);
    await umbral(
      'reducida_dimension',
      { ...limite('100000'), rige: 'no_superado' },
      ANIO + 1,
    ).expect(200);
    await umbral(
      'factura_electronica',
      {
        ...comun,
        limites: [],
        minimoLimites: 0,
        mide: 'propio',
        rige: 'superado',
        fechaExigible: `${ANIO + 1}-07-01`,
      },
      ANIO + 1,
    ).expect(200);
    expect(await de('fraccionado_base', ANIO + 1)).toMatchObject({
      ejercicioMedido: ANIO,
      superado: true,
      previsto: true,
      fechaCruce: expect.stringMatching(`^${ANIO}-`),
    });
    // Sin año anterior no hay previsión: ni sí ni no.
    expect(await de('reducida_dimension', ANIO + 1)).toMatchObject({
      superado: null,
      previsto: null,
      vigente: null,
      limites: [{ valor: '100000', proyectado: null, fechaCruce: null }],
    });
    const porFecha = (ejercicio: number) =>
      umbral(
        'plantilla',
        {
          ...comun,
          limites: [],
          minimoLimites: 0,
          mide: 'propio',
          rige: 'superado',
          fechaExigible: `${ANIO + 1}-07-01`,
        },
        ejercicio,
      ).expect(200);
    await porFecha(ANIO + 2);
    expect(await de('plantilla', ANIO + 2)).toMatchObject({
      superado: null,
      previsto: true,
      anterior: true,
      cambia: false,
    });
    const avisos = await leer(`umbrales/alertas?ejercicio=${ANIO + 2}`);
    expect(
      avisos.body.alertas.map((a: { codigo: string }) => a.codigo),
    ).not.toContain('umbral_cruzado');
    expect(await de('factura_electronica', ANIO + 1)).toMatchObject({
      // Ejercicio sin empezar: solo hay previsión.
      superado: null,
      vigente: null,
      previsto: true,
      vigentePrevisto: true,
      anterior: false,
      cambia: true,
      fechaCruce: `${ANIO + 1}-07-01`,
    });
  });

  it('evaluación: otra persona aprueba las cifras, y lo declarado prevalece', async () => {
    await umbral('auditoria', auditoria).expect(200);
    await venta(`${ANIO - 1}-03-01`, 10_000);
    // Se mide con el año anterior: cuenta la regla del ejercicio siguiente.
    const cifra = (valor: string) => ({
      ...volumen,
      limites: [{ magnitud: 'cifra_negocios', valor }],
    });
    await umbral('fraccionado_base', cifra('1'), ANIO).expect(200);
    await umbral('fraccionado_base', cifra('999999999')).expect(200);
    const huella = async () => (await magnitudes(ANIO - 1)).huella as string;
    const proponer = (d: object, op: Op = {}) =>
      escribir(
        'post',
        'evaluaciones',
        { ejercicio: ANIO - 1, referencia: 'Cuentas sintéticas', ...d },
        op,
      );
    problema(
      await proponer({ ejercicio: ANIO, huella: 'a'.repeat(64) }),
      422,
      'THRESHOLD_YEAR_NOT_FINISHED',
    );
    problema(
      await proponer({ huella: 'a'.repeat(64) }),
      409,
      'THRESHOLD_FIGURES_STALE',
    );
    const declaradas = [
      { magnitud: 'activo', valor: '10000001' },
      { magnitud: 'plantilla_media', valor: '5001' },
    ];
    const e = await proponer({ huella: await huella(), declaradas }).expect(
      201,
    );
    expect(e.body).toMatchObject({
      estado: 'propuesta',
      resultados: expect.arrayContaining([
        { codigo: 'auditoria', supera: true },
        { codigo: 'fraccionado_base', supera: true },
      ]),
    });
    expect(
      e.body.cifras.find((c: { magnitud: string }) => c.magnitud === 'activo'),
    ).toEqual({
      magnitud: 'activo',
      calculado: '1000000',
      declarado: '10000001',
    });
    problema(
      await proponer({ huella: await huella() }),
      409,
      'THRESHOLD_EVALUATION_EXISTS',
    );
    // Sin aprobar no cuenta.
    expect((await magnitudes(ANIO - 1)).cifras.activo).toMatchObject({
      valor: '1000000',
      declarado: null,
    });
    const decidir = (id: string, d: object, op: Op) =>
      escribir('patch', `evaluaciones/${id}`, d, op);
    const aprobar = (id: string, op: Op) =>
      decidir(id, { estado: 'aprobada' }, op);
    problema(await aprobar(e.body.id, { version: 1 }), 403, 'SOD_CONFLICT');
    problema(
      await aprobar(e.body.id, { token: gerente }),
      428,
      'PRECONDITION_REQUIRED',
    );
    const { token: ajeno } = await otraEmpresa();
    problema(
      await aprobar(e.body.id, { token: ajeno, version: 1 }),
      404,
      'THRESHOLD_EVALUATION_NOT_FOUND',
    );

    // Cambia un límite entre la propuesta y la aprobación: tampoco vale.
    const { version } = (await de('fraccionado_base', ANIO)) as {
      version: number;
    };
    const limite = (valor: string, v: number) =>
      umbral('fraccionado_base', cifra(valor), ANIO, { version: v }).expect(
        200,
      );
    await limite('999999999', version);
    problema(
      await aprobar(e.body.id, { token: gerente, version: 1 }),
      409,
      'THRESHOLD_RESULTS_STALE',
    );
    await limite('1', version + 1);

    // Las cifras cambian antes de aprobar: hay que volver a proponer.
    await venta(`${ANIO - 1}-04-01`, 1);
    problema(
      await aprobar(e.body.id, { token: gerente, version: 1 }),
      409,
      'THRESHOLD_FIGURES_STALE',
    );
    await decidir(
      e.body.id,
      { estado: 'rechazada', motivo },
      { version: 1 },
    ).expect(200);
    const n = await proponer({ huella: await huella(), declaradas }).expect(
      201,
    );
    const dos = await Promise.all([
      aprobar(n.body.id, { token: gerente, version: 1 }),
      aprobar(n.body.id, { token: gerente, version: 1 }),
    ]);
    expect(dos.map((r) => r.status).sort()).toEqual([200, 409]);

    expect((await magnitudes(ANIO - 1)).cifras.activo).toMatchObject({
      valor: '10000001',
      calculado: '1000100',
    });
    expect((await de('auditoria', ANIO - 1)).ejercicios.at(-1)).toMatchObject({
      ejercicio: ANIO - 1,
      supera: true,
    });
    await venta(`${ANIO - 1}-05-01`, 1);
    expect((await magnitudes(ANIO - 1)).evaluacion).toMatchObject({
      estado: 'aprobada',
      desfasada: true,
    });
    await decidir(
      n.body.id,
      { estado: 'anulada', motivo },
      { version: 2 },
    ).expect(200);
    expect((await magnitudes(ANIO - 1)).cifras.activo.declarado).toBeNull();
    const historial = await leer(`evaluaciones?ejercicio=${ANIO - 1}`);
    expect(
      historial.body.evaluaciones.map((x: { estado: string }) => x.estado),
    ).toEqual(['rechazada', 'anulada']);
  });

  it('calendario: plazos, orden, evidencia y el depósito sigue a la aprobación', async () => {
    // Sin la formulación en el calendario, la aprobación no se cumple.
    const suelta = await generar([CALENDARIO[2]], ANIO - 3);
    problema(
      await evidencia(suelta.porTipo.aprobacion, (await documento()).id),
      409,
      'OBLIGATION_ORDER',
    );
    const { porTipo: o } = await generar(CALENDARIO);
    expect(
      Object.fromEntries(Object.entries(o).map(([t, x]) => [t, x.vencimiento])),
    ).toEqual({
      formulacion: `${ANIO}-03-31`,
      legalizacion_libros: `${ANIO}-04-30`,
      aprobacion: `${ANIO}-06-30`,
      deposito: `${ANIO}-07-30`,
    });
    problema(
      await escribir('post', `calendario/${ANIO - 1}`, {
        obligaciones: [CALENDARIO[0]],
      }),
      409,
      'OBLIGATION_ALREADY_EXISTS',
    );
    problema(
      await escribir('post', `calendario/${ANIO - 2}`, {
        obligaciones: [CALENDARIO[3]],
      }),
      422,
      'OBLIGATION_APPROVAL_REQUIRED',
    );
    const deposito = async () =>
      (await calendario(`ejercicio=${ANIO - 1}`)).find(
        (x) => x.tipo === 'deposito',
      )!;
    expect(await deposito()).toMatchObject({ estimado: true });

    const acta = await documento();
    const { ajena } = await otraEmpresa();
    problema(
      await evidencia(o.formulacion, (await documento(ajena)).id),
      422,
      'EVIDENCE_DOCUMENT_INVALID',
    );
    problema(await evidencia(o.aprobacion, acta.id), 409, 'OBLIGATION_ORDER');
    problema(
      await evidencia(o.formulacion, acta.id, { fecha: `${ANIO - 1}-12-31` }),
      422,
      'OBLIGATION_DATE_INVALID',
    );
    problema(
      await evidencia(o.formulacion, acta.id, { fecha: `${ANIO + 1}-01-01` }),
      422,
      'OBLIGATION_DATE_INVALID',
    );
    const dos = await Promise.all([
      evidencia(o.formulacion, acta.id),
      evidencia(o.formulacion, acta.id),
    ]);
    expect(dos.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(dos.find((r) => r.status === 201)!.body).toMatchObject({
      estado: 'cumplida',
      evidencia: { documentoId: acta.id, sha256: acta.fileSha256 },
    });
    await evidencia(o.aprobacion, acta.id).expect(201);
    // La fecha real de la aprobación manda sobre la estimada.
    const d = await deposito();
    expect(d).toMatchObject({
      vencimiento: `${ANIO}-02-01`,
      estimado: false,
      version: 2,
    });
    problema(await evidencia(o.deposito, acta.id), 409, 'VERSION_CONFLICT');
    await evidencia(d, acta.id, { fecha: hoy }).expect(201);

    const reabrir = (x: Obligacion, version: number) =>
      escribir('post', `obligaciones/${x.id}/reabrir`, { motivo }, { version });
    problema(await reabrir(o.aprobacion, 2), 409, 'OBLIGATION_ORDER');
    await reabrir(o.deposito, 3).expect(201);
    const abierta = await reabrir(o.aprobacion, 2).expect(201);
    expect(abierta.body).toMatchObject({
      estado: 'pendiente',
      evidencia: null,
      motivo,
    });
    expect(await deposito()).toMatchObject({
      vencimiento: `${ANIO}-07-30`,
      estimado: true,
    });
    const eventos = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityId, o.deposito.id),
        ),
      );
    // Alta, fecha por la aprobación, evidencia, reapertura y fecha de nuevo.
    expect(eventos).toHaveLength(5);
    const integridad = await authed(app, admin)
      .get('/audit/verify-integrity')
      .expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('auditor, responsable, fecha a mano, no aplica y ámbito de empresa', async () => {
    await umbral('auditoria', auditoria).expect(200);
    // Todo bajo límites dos años: no hay que nombrar auditor.
    for (const a of [ANIO - 2, ANIO - 1]) await venta(`${a}-02-01`, 100);
    const auditor = regla('nombramiento_auditor', 0);
    const socio = {
      ...regla('decision_socio_unico', 6),
      descripcion: 'Decisión sintética',
    };
    // Falta la plantilla, pero con dos límites sin superar ya no decide.
    const g = await generar([CALENDARIO[0], auditor, socio, socio]);
    expect(g.omitidas).toEqual([
      { tipo: 'nombramiento_auditor', motivo: 'SIN_OBLIGACION_DE_AUDITORIA' },
    ]);
    expect(await calendario(`anio=${ANIO}`)).toHaveLength(3);
    // Sin datos del ejercicio no se descarta.
    expect((await generar([auditor], ANIO + 2)).omitidas).toEqual([]);

    const o = g.porTipo.formulacion;
    const { token: ajeno, usuario } = await otraEmpresa();
    const editar = (d: object, op: Op) =>
      escribir('patch', `obligaciones/${o.id}`, d, op);
    problema(
      await editar({ responsableId: usuario }, { version: 1 }),
      422,
      'OBLIGATION_RESPONSIBLE_INVALID',
    );
    problema(
      await editar({ responsableId: null }, { version: 1, token: ajeno }),
      404,
      'OBLIGATION_NOT_FOUND',
    );
    const [propio] = await getDb()
      .select()
      .from(users)
      .where(eq(users.companyId, companyId))
      .limit(1);
    const cambiada = await editar(
      { responsableId: propio.id, vencimiento: `${ANIO}-03-01`, motivo },
      { version: 1 },
    ).expect(200);
    expect(cambiada.body).toMatchObject({
      vencimiento: `${ANIO}-03-01`,
      plazo: null,
      responsableId: propio.id,
      version: 2,
    });

    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const descartar = (token: string) =>
      escribir(
        'post',
        `obligaciones/${o.id}/no-aplica`,
        { motivo },
        { token, version: 2 },
      );
    expect((await descartar(adm)).status).toBe(403);
    expect((await descartar(gerente).expect(201)).body).toMatchObject({
      estado: 'no_aplica',
      motivo,
    });
    problema(
      await editar({ responsableId: null }, { version: 3 }),
      409,
      'OBLIGATION_NOT_PENDING',
    );
    expect(
      (await leer(`calendario?anio=${ANIO}`, ajeno).expect(200)).body
        .obligaciones,
    ).toEqual([]);
  });
});
