import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  companies,
  corporateGroupMembers,
  documents,
  getDb,
  invoices,
  journalEntries,
  relatedPartyInterests,
  userCompanyGrants,
  users,
} from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import {
  conClientePg,
  crearEmpresa,
  errorDe,
  limpiarEmpresasExtra,
} from './audit-test-utils';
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

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
}

// Cifras sintéticas en un ejercicio ya terminado.
const EJ = 2024;
const motivo = 'Motivo sintético de prueba';
type Op = { token?: string; version?: number; clave?: string };
type Fila = { id: string; version: number };

describe('Fase 60 · Operaciones vinculadas y socio único', () => {
  let app: INestApplication;
  let admin: string, gerente: string, administracion: string;
  let companyId: string;

  const escribir = (
    metodo: 'post' | 'put' | 'patch',
    url: string,
    d: object,
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](`/vinculadas/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const crear = async (url: string, d: object, op: Op = {}) =>
    (await escribir('post', url, d, op).expect(201)).body as Fila;
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/vinculadas/${url}`);
  const resumen = async () =>
    (await leer(`resumen?ejercicio=${EJ}`).expect(200)).body;
  const operaciones = async (q = '') =>
    (await leer(`operaciones?ejercicio=${EJ}${q}`).expect(200)).body
      .operaciones as Record<string, unknown>[];

  const asiento = async (
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    (
      await authed(app, admin)
        .post('/contabilidad/asientos')
        .send({ fecha, concepto: 'Asiento sintético', lineas })
        .expect(201)
    ).body as { id: string };
  async function plan(token = admin) {
    await authed(app, token)
      .post('/contabilidad/cuentas/inicializar')
      .expect(200);
    for (const [codigo, tipo] of [
      ['5510', 'activo'],
      ['5523', 'activo'],
      ['6620', 'gasto'],
      ['7620', 'ingreso'],
    ])
      await authed(app, token)
        .post('/contabilidad/cuentas')
        .send({ codigo, nombre: `Cuenta ${codigo}`, tipo })
        .expect(201);
  }
  async function documento(empresa = companyId) {
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [d] = await getDb()
      .insert(documents)
      .values({
        companyId: empresa,
        storageKey: `prueba/${fileSha256}`,
        fileName: 'soporte.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    return d;
  }
  async function parte(tipo = 'socio_unico', d: object = {}) {
    const contacto = await createContact(app, admin, {
      legalName: `Parte sintética ${randomUUID().slice(0, 8)}`,
    });
    return crear('partes', {
      contactoId: contacto.id,
      tipo,
      motivo,
      desde: '2020-01-01',
      ...d,
    }) as Promise<Fila & { contactoId: string }>;
  }
  async function factura(
    contactId: string,
    kind: 'venta' | 'compra',
    base: string,
    d: Partial<typeof invoices.$inferInsert> = {},
  ) {
    const [f] = await getDb()
      .insert(invoices)
      .values({
        companyId,
        kind,
        contactId,
        invoiceNumber: `F-${randomUUID().slice(0, 8)}`,
        issueDate: `${EJ}-05-10`,
        dueDate: `${EJ}-06-10`,
        baseAmount: base,
        vatAmount: '0',
        totalAmount: base,
        status: 'aprobada',
        ...d,
      })
      .returning();
    return f;
  }
  /** Cuenta corriente 5510 con 10.000 € que el socio presta el 1 de enero. */
  async function cuentaCorriente() {
    await plan();
    const p = await parte();
    const cuenta = await crear('cuentas', { parteId: p.id, cuenta: '5510' });
    const prestamo = await asiento(`${EJ}-01-01`, [
      { cuenta: '5720', debe: 10_000 },
      { cuenta: '5510', haber: 10_000 },
    ]);
    return { p, cuenta, prestamo };
  }
  const propuesta = (cuentaVinculadaId: string, d: object = {}) => ({
    cuentaVinculadaId,
    desde: `${EJ}-01-01`,
    hasta: `${EJ}-12-31`,
    tipoPb: 500,
    fundamento: 'Tipo de referencia sintético',
    retencionPb: 1_900,
    cuentaGasto: '6620',
    ...d,
  });
  const expediente = async (parteId: string, tipo = 'prestamo') => ({
    ejercicio: EJ,
    parteId,
    tipo,
    metodo: 'precio_libre_comparable',
    comparables: [
      { descripcion: 'Comparable', fuente: 'Fuente', valor: '5 %' },
    ],
    conclusion: 'El precio está en rango de mercado',
    documentoId: (await documento()).id,
  });
  const limite = (d: object = {}) => ({
    ejercicio: EJ,
    finalidad: 'informacion',
    ambito: 'persona',
    limiteCentimos: '100000',
    baseLegal: 'Norma sintética',
    ...d,
  });

  async function otraEmpresa() {
    const ajena = await crearEmpresa('Empresa ajena sintética');
    return { ajena, ...(await usuarioDe(ajena)) };
  }
  async function usuarioDe(empresa: string) {
    const [u] = await getDb()
      .insert(users)
      .values({
        companyId: empresa,
        email: `ajeno-${randomUUID()}@example.test`,
        fullName: 'Usuario ajeno',
        role: 'admin',
        passwordHash: 'x',
      })
      .returning();
    const iat = Math.trunc(Date.now() / 1000);
    const token = signJwt(
      {
        sub: u.id,
        companyId: empresa,
        email: u.email,
        role: 'admin',
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    return { token, email: u.email };
  }

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  /* ───────────────────────────── partes y roles ───────────────────────────── */

  it('marca partes por roles, con idempotencia, versión y auditoría', async () => {
    const contacto = await createContact(app, admin);
    const d = {
      contactoId: contacto.id,
      tipo: 'socio_unico',
      motivo,
      desde: '2020-01-01',
    };
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const obra = (
      await createObraUser(app, admin, [(await createProject(app, admin)).id])
    ).tokens.accessToken;
    problema(
      await escribir('post', 'partes', d, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    expect((await escribir('post', 'partes', d, { token: obra })).status).toBe(
      403,
    );
    expect((await leer('partes', obra)).status).toBe(403);
    await leer('partes', lector).expect(200);
    problema(
      await authed(app, admin).post('/vinculadas/partes').send(d),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );

    const clave = randomUUID();
    const p = await crear('partes', d, { clave, token: administracion });
    expect(await crear('partes', d, { clave, token: administracion })).toEqual(
      p,
    );
    problema(
      await escribir(
        'post',
        'partes',
        { ...d, motivo: 'Otro motivo' },
        { clave, token: administracion },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await escribir('post', 'partes', d), 409, 'RELATED_PARTY_OVERLAP');
    const otro = await createContact(app, admin);
    problema(
      await escribir('post', 'partes', { ...d, contactoId: otro.id }),
      409,
      'SOLE_SHAREHOLDER_EXISTS',
    );

    const fin = { hasta: '2023-12-31', motivo };
    problema(
      await escribir('patch', `partes/${p.id}`, fin),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir('patch', `partes/${p.id}`, fin, { version: 9 }),
      409,
      'VERSION_CONFLICT',
    );
    const cerrada = await escribir('patch', `partes/${p.id}`, fin, {
      version: p.version,
    }).expect(200);
    expect(cerrada.body).toMatchObject({ hasta: '2023-12-31', version: 2 });
    problema(
      await escribir('patch', `partes/${p.id}`, fin, { version: 2 }),
      409,
      'RELATED_PARTY_CLOSED',
    );
    // Ya no lo es: el nuevo socio empieza al día siguiente.
    await crear('partes', { ...d, contactoId: otro.id, desde: '2024-01-01' });

    const rastro = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'related_party'),
          eq(auditLog.entityId, p.id),
        ),
      );
    expect(rastro.map((r) => r.action).sort()).toEqual(['create', 'update']);
  });

  it('dos altas a la vez del mismo tercero dejan una sola', async () => {
    const contacto = await createContact(app, admin);
    const d = {
      contactoId: contacto.id,
      tipo: 'administrador',
      motivo,
      desde: '2020-01-01',
    };
    const r = await Promise.all([
      escribir('post', 'partes', d),
      escribir('post', 'partes', d),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  });

  /* ───────────────────────────── operaciones ───────────────────────────── */

  it('lee facturas y cuentas marcadas, y resume por persona y tipo', async () => {
    const { p, cuenta } = await cuentaCorriente();
    await factura(p.contactoId, 'venta', '1000.10');
    await factura(p.contactoId, 'venta', '-100.05', { status: 'rectificada' });
    const compra = await factura(p.contactoId, 'compra', '200');
    await factura(p.contactoId, 'compra', '999', { status: 'borrador' });
    await factura(p.contactoId, 'compra', '999', { issueDate: '2023-12-31' });
    await factura((await createContact(app, admin)).id, 'venta', '999');
    // Pagar una factura con la cuenta corriente no es otra operación.
    const liquidacion = await asiento(`${EJ}-07-01`, [
      { cuenta: '4000', debe: 50 },
      { cuenta: '5510', haber: 50 },
    ]);
    await crear('operaciones', {
      parteId: p.id,
      fecha: `${EJ}-09-01`,
      tipo: 'cesion_personal',
      sentido: 'pago',
      importeCentimos: '30000',
      descripcion: 'Cesión sintética',
    });

    expect(
      (await operaciones('&tipo=excluida')).map((o) => o.origenId),
    ).toEqual([liquidacion.id]);
    const r = await resumen();
    expect(r.partes).toHaveLength(1);
    expect(r.partes[0]).toMatchObject({
      id: p.id,
      totalCentimos: '1140005',
      operaciones: [
        {
          tipo: 'servicios',
          ingresosCentimos: '90005',
          pagosCentimos: '20000',
          operaciones: 3,
        },
        { tipo: 'cesion_personal', pagosCentimos: '30000' },
        { tipo: 'prestamo', ingresosCentimos: '1000000' },
      ],
    });
    expect(r.saldos).toEqual([
      {
        cuenta: '5510',
        nombre: 'Cuenta 5510',
        parteId: p.id,
        saldoCentimos: '-1005000',
      },
    ]);

    // Corregir el tipo pide la versión la segunda vez.
    const clase = {
      origen: 'factura',
      origenId: compra.id,
      tipo: 'bienes',
      motivo,
    };
    const c = await escribir('put', 'operaciones/clasificacion', clase).expect(
      200,
    );
    expect((await operaciones('&tipo=bienes')).map((o) => o.origenId)).toEqual([
      compra.id,
    ]);
    const excluir = { ...clase, tipo: 'excluida' };
    problema(
      await escribir('put', 'operaciones/clasificacion', excluir),
      428,
      'PRECONDITION_REQUIRED',
    );
    await escribir('put', 'operaciones/clasificacion', excluir, {
      version: c.body.version,
    }).expect(200);
    expect((await resumen()).partes[0].totalCentimos).toBe('1120005');
    problema(
      await escribir('put', 'operaciones/clasificacion', {
        ...clase,
        origenId: randomUUID(),
      }),
      404,
      'RELATED_OPERATION_NOT_FOUND',
    );

    // Páginas y retirada de la cuenta.
    const pagina = await leer(
      `operaciones?ejercicio=${EJ}&limite=2&desplazamiento=1`,
    ).expect(200);
    expect(pagina.body.total).toBe(6);
    expect(pagina.body.operaciones).toHaveLength(2);
    await escribir('patch', `cuentas/${cuenta.id}`, { motivo }, { version: 1 });
    const sin = await resumen();
    expect(sin.saldos[0].parteId).toBeNull();
    expect(sin.avisos).toContainEqual(
      expect.objectContaining({ codigo: 'cuenta_sin_parte', cuenta: '5510' }),
    );
  });

  it('una operación a mano se anula una vez y no se puede alterar', async () => {
    const p = await parte('administrador');
    const d = {
      parteId: p.id,
      fecha: `${EJ}-03-01`,
      tipo: 'dividendos',
      sentido: 'pago',
      importeCentimos: '500',
      descripcion: 'Dividendo sintético',
    };
    problema(
      await escribir('post', 'operaciones', { ...d, fecha: '2019-12-31' }),
      422,
      'RELATED_PARTY_NOT_IN_FORCE',
    );
    for (const malo of [
      { importeCentimos: '0' },
      { importeCentimos: 5.5 },
      { tipo: 'excluida' },
      { extra: 1 },
    ])
      expect(
        (await escribir('post', 'operaciones', { ...d, ...malo })).status,
      ).toBe(400);
    const o = await crear('operaciones', d);
    await conClientePg(async (c) => {
      for (const sql of [
        'update related_party_operations set amount_cents = 1 where id = $1',
        'delete from related_party_operations where id = $1',
      ])
        expect(await errorDe(c, sql, [o.id])).toMatchObject({
          code: '23001',
          constraint: 'vinculadas_inmutable',
        });
    });
    const r = await Promise.all([
      escribir('patch', `operaciones/${o.id}`, { motivo }, { version: 1 }),
      escribir('patch', `operaciones/${o.id}`, { motivo }, { version: 1 }),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await operaciones()).toEqual([]);
  });

  /* ───────────────────────────── límites y avisos ───────────────────────────── */

  it('avisa del umbral, del saldo sin documentar y del expediente que falta', async () => {
    const { p } = await cuentaCorriente();
    expect((await resumen()).avisos[0]).toEqual({ codigo: 'sin_limites' });
    const l = await escribir('put', 'limites', limite()).expect(200);
    await escribir(
      'put',
      'limites',
      limite({ finalidad: 'documentacion', ambito: 'persona_tipo' }),
    ).expect(200);
    const codigos = async () =>
      (
        (await leer(`alertas?ejercicio=${EJ}`).expect(200)).body.alertas as {
          codigo: string;
        }[]
      ).map((a) => a.codigo);
    expect(await codigos()).toEqual([
      'umbral_documentacion',
      'umbral_informacion',
      'saldo_sin_documentar',
    ]);
    problema(
      await escribir('put', 'limites', limite()),
      428,
      'PRECONDITION_REQUIRED',
    );
    await escribir('put', 'limites', limite({ limiteCentimos: '1000000' }), {
      version: l.body.version,
    }).expect(200);
    // Alcanzar justo el límite no lo supera.
    expect(await codigos()).not.toContain('umbral_informacion');

    // El expediente lo aprueba otra persona, y entonces calla los avisos.
    const d = await expediente(p.id);
    const e = await crear('expedientes', d);
    const aprobar = { estado: 'aprobado' };
    problema(
      await escribir('patch', `expedientes/${e.id}`, aprobar, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    expect(
      (
        await escribir('patch', `expedientes/${e.id}`, aprobar, {
          version: 1,
          token: administracion,
        })
      ).status,
    ).toBe(403);
    expect(await codigos()).toContain('saldo_sin_documentar');
    await escribir('patch', `expedientes/${e.id}`, aprobar, {
      version: 1,
      token: gerente,
    }).expect(200);
    expect(await codigos()).toEqual([]);

    // Uno nuevo sustituye al aprobado.
    const nuevo = await crear('expedientes', d);
    await escribir('patch', `expedientes/${nuevo.id}`, aprobar, {
      version: 1,
      token: gerente,
    }).expect(200);
    const lista = (await leer(`expedientes?ejercicio=${EJ}`).expect(200)).body
      .expedientes as { id: string; estado: string }[];
    expect(lista.map((x) => [x.id, x.estado])).toEqual([
      [e.id, 'sustituido'],
      [nuevo.id, 'aprobado'],
    ]);
    const ajeno = await documento(await crearEmpresa('Ajena'));
    problema(
      await escribir('post', 'expedientes', { ...d, documentoId: ajeno.id }),
      422,
      'EVIDENCE_DOCUMENT_INVALID',
    );
  });

  /* ───────────────────────────── libro del socio único ───────────────────────────── */

  it('un contrato inscrito después del corte sigue pendiente a esa fecha', async () => {
    const socio = await parte();
    const c = await crear('libro-contratos', {
      parteId: socio.id,
      fecha: `${EJ - 1}-12-20`,
      objeto: 'Préstamo sintético',
      condiciones: 'Condiciones sintéticas',
      documentoId: (await documento()).id,
    });
    await escribir(
      'patch',
      `libro-contratos/${c.id}`,
      { estado: 'inscrito', fecha: `${EJ}-02-01` },
      { version: 1 },
    ).expect(200);
    const en = async (ejercicio: number) => {
      const r = (await leer(`resumen?ejercicio=${ejercicio}`).expect(200)).body;
      return [
        r.contratosInscritos,
        r.avisos.some(
          (a: { codigo: string }) => a.codigo === 'contrato_sin_inscribir',
        ),
      ];
    };
    expect(await en(EJ - 1)).toEqual([0, true]);
    expect(await en(EJ)).toEqual([1, false]);
  });

  it('el libro registro numera por orden de inscripción', async () => {
    const socio = await parte();
    const d = async (fecha: string) => ({
      parteId: socio.id,
      fecha,
      objeto: 'Préstamo sintético',
      condiciones: 'Condiciones sintéticas',
      documentoId: (await documento()).id,
    });
    const a = await crear('libro-contratos', await d(`${EJ}-01-10`));
    const b = await crear('libro-contratos', await d(`${EJ}-01-05`));
    const admon = await parte('administrador');
    problema(
      await escribir('post', 'libro-contratos', {
        ...(await d(`${EJ}-01-10`)),
        parteId: admon.id,
      }),
      422,
      'NOT_SOLE_SHAREHOLDER',
    );
    expect(
      (await resumen()).avisos.filter(
        (x: { codigo: string }) => x.codigo === 'contrato_sin_inscribir',
      ),
    ).toHaveLength(2);

    const inscribir = (id: string, fecha: string) =>
      escribir(
        'patch',
        `libro-contratos/${id}`,
        { estado: 'inscrito', fecha },
        { version: 1 },
      );
    const r = await inscribir(a.id, `${EJ}-02-01`).expect(200);
    expect(r.body).toMatchObject({ numero: 1, estado: 'inscrito' });
    problema(await inscribir(b.id, `${EJ}-01-31`), 422, 'RELATED_DATE_INVALID');
    expect((await inscribir(b.id, `${EJ}-02-01`).expect(200)).body.numero).toBe(
      2,
    );
    await conClientePg(async (c) => {
      for (const set of ['book_number = 7', "terms = 'Otras condiciones'"])
        expect(
          await errorDe(
            c,
            `update sole_shareholder_contracts set ${set} where id = $1`,
            [a.id],
          ),
        ).toMatchObject({ constraint: 'vinculadas_inmutable' });
    });
    const anulado = await escribir(
      'patch',
      `libro-contratos/${b.id}`,
      { estado: 'anulado', motivo },
      { version: 2 },
    ).expect(200);
    expect(anulado.body).toMatchObject({ numero: 2, estado: 'anulado' });

    // Las decisiones del socio vienen del calendario societario.
    await authed(app, admin)
      .post(`/cumplimiento/calendario/${EJ}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        obligaciones: [
          {
            tipo: 'decision_socio_unico',
            descripcion: 'Decisión sintética',
            meses: 6,
            desde: 'cierre',
            norma: 'Norma sintética',
          },
        ],
      })
      .expect(201);
    const libro = (await leer('libro-contratos').expect(200)).body;
    expect(libro.contratos.map((c: { numero: number }) => c.numero)).toEqual([
      1, 2,
    ]);
    expect(libro.decisiones).toMatchObject([
      { ejercicio: EJ, descripcion: 'Decisión sintética', estado: 'pendiente' },
    ]);
  });

  /* ───────────────────────────── intereses ───────────────────────────── */

  it('propone, contabiliza con otra persona y anula los intereses', async () => {
    const { p, cuenta } = await cuentaCorriente();
    problema(
      await escribir(
        'post',
        'intereses',
        propuesta(cuenta.id, { cuentaGasto: undefined }),
      ),
      422,
      'INTEREST_ACCOUNT_REQUIRED',
    );
    const i = (
      await escribir('post', 'intereses', propuesta(cuenta.id)).expect(201)
    ).body;
    // 10.000 € × 5 % × 366/365 = 501,37; retención del 19 % = 95,26.
    expect(i).toMatchObject({
      enContraCentimos: '50137',
      aFavorCentimos: '0',
      retencionCentimos: '9526',
      estado: 'propuesto',
      apuntes: [
        { cuenta: '6620', debeCentimos: '50137', haberCentimos: '0' },
        { cuenta: '4751', debeCentimos: '0', haberCentimos: '9526' },
        { cuenta: '5510', debeCentimos: '0', haberCentimos: '40611' },
      ],
    });
    problema(
      await escribir(
        'post',
        'intereses',
        propuesta(cuenta.id, { desde: `${EJ}-12-31` }),
      ),
      409,
      'INTEREST_PERIOD_OVERLAP',
    );
    problema(
      await escribir(
        'patch',
        `cuentas/${cuenta.id}`,
        { motivo },
        { version: 1 },
      ),
      409,
      'RELATED_ACCOUNT_IN_USE',
    );
    const contabilizar = { estado: 'contabilizado' };
    problema(
      await escribir('patch', `intereses/${i.id}`, contabilizar, {
        version: 1,
      }),
      403,
      'SOD_CONFLICT',
    );
    const r = await Promise.all(
      [0, 1].map(() =>
        escribir('patch', `intereses/${i.id}`, contabilizar, {
          version: 1,
          token: gerente,
        }),
      ),
    );
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    const asientos = await getDb()
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.source, 'interes_vinculado'));
    expect(asientos).toMatchObject([
      { entryDate: `${EJ}-12-31`, sourceId: i.id, totalAmount: '501.37' },
    ]);
    // La operación es el bruto, no el neto que llega a la cuenta.
    expect(await operaciones('&tipo=intereses')).toMatchObject([
      { parteId: p.id, sentido: 'pago', importeCentimos: '50137' },
    ]);
    await escribir(
      'patch',
      `intereses/${i.id}`,
      { estado: 'anulado', motivo },
      { version: 2, token: gerente },
    ).expect(200);
    expect(await operaciones('&tipo=intereses')).toEqual([]);
    // Anulados, el periodo queda libre.
    await crear('intereses', propuesta(cuenta.id));
  });

  const anularEnDiario = (id: string, fecha: string, token = admin) =>
    authed(app, token)
      .post(`/contabilidad/asientos/${id}/anular`)
      .send({ motivo, fecha });

  it('el asiento de unos intereses no se anula desde el libro diario', async () => {
    const { cuenta } = await cuentaCorriente();
    const i = await crear('intereses', propuesta(cuenta.id));
    const r = await escribir(
      'patch',
      `intereses/${i.id}`,
      { estado: 'contabilizado' },
      { version: 1, token: gerente },
    ).expect(200);
    problema(
      await anularEnDiario(r.body.asientoId, `${EJ}-12-31`, administracion),
      409,
      'RELATED_INTEREST_REVERSE_FROM_SOURCE',
    );
    await escribir(
      'patch',
      `intereses/${i.id}`,
      { estado: 'anulado', motivo },
      { version: 2, token: gerente },
    ).expect(200);
  });

  it('los intereses a favor y en contra no se compensan', async () => {
    const { cuenta } = await cuentaCorriente();
    // Desde el 2 de julio el saldo pasa a ser igual y a nuestro favor.
    await asiento(`${EJ}-07-02`, [
      { cuenta: '5510', debe: 20_000 },
      { cuenta: '5720', haber: 20_000 },
    ]);
    const i = (
      await escribir(
        'post',
        'intereses',
        propuesta(cuenta.id, { cuentaIngreso: '7620', retencionPb: 0 }),
      ).expect(201)
    ).body;
    // 183 días de cada lado: el neto en la cuenta es cero.
    expect(i).toMatchObject({
      enContraCentimos: '25068',
      aFavorCentimos: '25068',
    });
    await escribir(
      'patch',
      `intereses/${i.id}`,
      { estado: 'contabilizado' },
      { version: 1, token: gerente },
    ).expect(200);
    const ops = await operaciones('&tipo=intereses');
    expect(ops.map((o) => [o.sentido, o.importeCentimos]).sort()).toEqual([
      ['ingreso', '25068'],
      ['pago', '25068'],
    ]);
  });

  it('un asiento con dos partes reparte su interés entre ellas', async () => {
    const { p } = await cuentaCorriente();
    const otra = await parte('administrador');
    await crear('cuentas', { parteId: otra.id, cuenta: '5523' });
    await asiento(`${EJ}-04-01`, [
      { cuenta: '6620', debe: 300 },
      { cuenta: '5510', haber: 100 },
      { cuenta: '5523', haber: 200 },
    ]);
    // La diferencia de cambio del mismo asiento no es un interés.
    await asiento(`${EJ}-04-02`, [
      { cuenta: '6620', debe: 7 },
      { cuenta: '7680', haber: 2 },
      { cuenta: '5510', haber: 5 },
    ]);
    const todas = await operaciones('&tipo=intereses');
    expect(todas.filter((o) => o.fecha === `${EJ}-04-02`)).toMatchObject([
      { sentido: 'pago', importeCentimos: '700' },
    ]);
    const ops = todas.filter((o) => o.fecha === `${EJ}-04-01`);
    expect(new Map(ops.map((o) => [o.parteId, o.importeCentimos]))).toEqual(
      new Map([
        [p.id, '10000'],
        [otra.id, '20000'],
      ]),
    );
  });

  it('lo anulado cuenta en el saldo hasta el día de su contraasiento', async () => {
    const { cuenta, prestamo } = await cuentaCorriente();
    await anularEnDiario(prestamo.id, `${EJ}-03-01`).expect(201);
    expect((await resumen()).saldos).toMatchObject([
      { cuenta: '5510', saldoCentimos: '0' },
    ]);
    // 10.000 € × 5 % × 60/365: enero y febrero.
    const i = (
      await escribir('post', 'intereses', propuesta(cuenta.id)).expect(201)
    ).body;
    expect(i).toMatchObject({
      enContraCentimos: '8219',
      saldoFinalCentimos: '0',
    });
    // Anulado al año siguiente, el cierre de este no cambia.
    const otro = await asiento(`${EJ}-06-01`, [
      { cuenta: '5720', debe: 70 },
      { cuenta: '5510', haber: 70 },
    ]);
    await anularEnDiario(otro.id, `${EJ + 1}-02-01`).expect(201);
    expect((await resumen()).saldos).toMatchObject([
      { cuenta: '5510', saldoCentimos: '-7000' },
    ]);
  });

  it('los límites suman todas las vinculaciones de una persona', async () => {
    const a = await parte('administrador');
    await escribir(
      'patch',
      `partes/${a.id}`,
      { hasta: `${EJ}-06-30`, motivo },
      { version: a.version },
    ).expect(200);
    const b = await crear('partes', {
      contactoId: a.contactoId,
      tipo: 'socio_unico',
      motivo,
      desde: `${EJ}-07-01`,
    });
    await factura(a.contactoId, 'venta', '600');
    await factura(a.contactoId, 'venta', '600', {
      issueDate: `${EJ}-08-10`,
    });
    await escribir('put', 'limites', limite()).expect(200);
    const r = await resumen();
    // El detalle sigue separado por vinculación; el límite, no.
    expect(r.partes).toHaveLength(2);
    expect(r.superaciones).toMatchObject([
      { parteId: b.id, tipo: null, importeCentimos: '120000' },
    ]);
  });

  it('no contabiliza un cálculo que ya no coincide con el mayor', async () => {
    const { cuenta } = await cuentaCorriente();
    const i = await crear('intereses', propuesta(cuenta.id));
    await asiento(`${EJ}-06-30`, [
      { cuenta: '5510', debe: 4_000 },
      { cuenta: '5720', haber: 4_000 },
    ]);
    problema(
      await escribir(
        'patch',
        `intereses/${i.id}`,
        { estado: 'contabilizado' },
        { version: 1, token: gerente },
      ),
      409,
      'INTEREST_STALE',
    );
    const [fila] = await getDb()
      .select()
      .from(relatedPartyInterests)
      .where(eq(relatedPartyInterests.id, i.id));
    expect(fila).toMatchObject({ status: 'propuesto', journalEntryId: null });
    await escribir(
      'patch',
      `intereses/${i.id}`,
      { estado: 'rechazado', motivo },
      { version: 1, token: gerente },
    ).expect(200);
  });

  it('no contabiliza intereses de después de dejar de ser parte vinculada', async () => {
    const { p, cuenta } = await cuentaCorriente();
    const i = await crear('intereses', propuesta(cuenta.id));
    await escribir(
      'patch',
      `partes/${p.id}`,
      { hasta: `${EJ}-06-30`, motivo },
      { version: p.version },
    ).expect(200);
    problema(
      await escribir(
        'patch',
        `intereses/${i.id}`,
        { estado: 'contabilizado' },
        { version: 1, token: gerente },
      ),
      422,
      'RELATED_PARTY_NOT_IN_FORCE',
    );
    expect(
      await getDb()
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.source, 'interes_vinculado')),
    ).toEqual([]);
  });

  it('el cierre y la apertura no cambian el saldo ni los intereses', async () => {
    const { cuenta } = await cuentaCorriente();
    await authed(app, admin)
      .post(`/contabilidad/ejercicios/${EJ}/cerrar`)
      .expect(200);
    expect((await resumen()).saldos[0].saldoCentimos).toBe('-1000000');
    const r = await escribir(
      'post',
      'intereses',
      propuesta(cuenta.id, {
        desde: `${EJ + 1}-01-01`,
        hasta: `${EJ + 1}-12-31`,
      }),
    ).expect(201);
    expect(r.body).toMatchObject({
      saldoInicialCentimos: '-1000000',
      saldoFinalCentimos: '-1000000',
      enContraCentimos: '50000',
    });
  });

  /* ───────────────────────────── enlaces y aislamiento ───────────────────────────── */

  it('alimenta el umbral de la Fase 63 y la nota de la memoria', async () => {
    const magnitud = async () =>
      (
        await authed(app, admin)
          .get(`/cumplimiento/umbrales?ejercicio=${EJ}`)
          .expect(200)
      ).body;
    const nota = async () =>
      (
        await authed(app, admin).get(`/cuentas-anuales/${EJ}`).expect(200)
      ).body.borrador.notas.find(
        (n: { codigo: string }) => n.codigo === 'operaciones_vinculadas',
      ).datos;
    await authed(app, admin)
      .post(`/cuentas-anuales/${EJ}`)
      .set('Idempotency-Key', randomUUID())
      .send({ modelo: 'normal', motivo })
      .expect(201);
    expect(await nota()).toBeNull();
    expect(JSON.stringify(await magnitud())).not.toContain('"1000000"');
    const { p } = await cuentaCorriente();
    expect(await nota()).toMatchObject({
      operaciones: [{ tipo: 'prestamo', ingresosCentimos: '1000000' }],
      saldos: [{ cuenta: '5510', saldoCentimos: '-1000000' }],
      contratosSocioUnico: 0,
    });
    expect(p.id).toBeTruthy();
    expect(JSON.stringify(await magnitud())).toContain('"1000000"');
  });

  it('el resumen cuadra con las eliminaciones de consolidación', async () => {
    const filial = await crearEmpresa('Filial sintética');
    const b = await usuarioDe(filial);
    const [yo] = await getDb()
      .select({ nif: companies.taxId })
      .from(companies)
      .where(eq(companies.id, companyId));
    const [ella] = await getDb()
      .select({ nif: companies.taxId })
      .from(companies)
      .where(eq(companies.id, filial));
    const [yoUsuario] = await getDb()
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'admin')));
    await authed(app, b.token)
      .post('/holding/permisos')
      .send({ email: yoUsuario.email })
      .expect(201);
    const g = await authed(app, admin)
      .post('/holding/grupos')
      .send({ nombre: 'Grupo sintético' })
      .expect(201);
    await authed(app, admin)
      .post(`/holding/grupos/${g.body.id}/miembros`)
      .set('Idempotency-Key', randomUUID())
      .send({
        companyId: filial,
        participacionPct: 100,
        fechaAlta: `${EJ}-01-01`,
      })
      .expect(201);

    const cliente = await createContact(app, admin, { taxId: ella.nif });
    const proveedor = await createContact(app, b.token, {
      kind: 'proveedor',
      taxId: yo.nif,
    });
    await factura(cliente.id, 'venta', '1500.25');
    await factura(proveedor.id, 'compra', '1500.25', { companyId: filial });
    const cuadre = async () =>
      (await leer(`cuadre?ejercicio=${EJ}&grupoId=${g.body.id}`).expect(200))
        .body;
    // Sin marcar a la otra sociedad, la consolidación elimina y aquí falta.
    expect(await cuadre()).toMatchObject({
      cuadra: false,
      pares: [
        {
          vendedorId: companyId,
          compradorId: filial,
          diferenciaVentasCentimos: '150025',
          diferenciaComprasCentimos: '150025',
        },
      ],
    });
    const d = { tipo: 'sociedad_grupo', motivo, desde: '2020-01-01' };
    await crear('partes', { ...d, contactoId: cliente.id });
    await crear(
      'partes',
      { ...d, contactoId: proveedor.id },
      { token: b.token },
    );
    await authed(app, admin)
      .post(`/holding/grupos/${g.body.id}/intercompania/eliminaciones`)
      .set('Idempotency-Key', randomUUID())
      .send({ desde: `${EJ}-01-01`, hasta: `${EJ}-12-31` })
      .expect(200);
    const r = await cuadre();
    expect(r).toMatchObject({
      cuadra: true,
      pares: [
        {
          eliminacion: {
            ventasCentimos: '150025',
            comprasCentimos: '150025',
            aplicadaCentimos: '150025',
          },
          vinculadas: { ventasCentimos: '150025', comprasCentimos: '150025' },
        },
      ],
    });
    expect((await resumen()).partes[0].totalCentimos).toBe('150025');
    // Sale del grupo y vuelve en el mismo año: sus facturas cuentan una vez.
    const db = getDb();
    const miembro = eq(corporateGroupMembers.memberCompanyId, filial);
    const [alta] = await db
      .update(corporateGroupMembers)
      .set({ endDate: `${EJ}-03-31` })
      .where(miembro)
      .returning();
    await db.insert(corporateGroupMembers).values({
      ...alta,
      id: randomUUID(),
      startDate: `${EJ}-09-01`,
      endDate: null,
    });
    const doble = await cuadre();
    expect(doble.sociedades).toHaveLength(2);
    expect(doble.pares).toEqual(r.pares);
    // Cada importe dice su moneda.
    await db
      .update(companies)
      .set({ functionalCurrency: 'USD' })
      .where(eq(companies.id, filial));
    expect(await cuadre()).toMatchObject({
      moneda: 'EUR',
      sociedades: expect.arrayContaining([
        expect.objectContaining({ id: filial, moneda: 'USD' }),
      ]),
    });
    // Puesta en equivalencia no se elimina: tampoco se compara.
    await db
      .update(corporateGroupMembers)
      .set({ method: 'puesta_equivalencia' })
      .where(miembro);
    expect(await cuadre()).toMatchObject({
      sociedades: [{ id: companyId }],
      pares: [{ eliminacion: { ventasCentimos: '0', comprasCentimos: '0' } }],
    });
    // Fuera del perímetro y sin permiso, su eliminación aplicada no se ve.
    await db
      .update(corporateGroupMembers)
      .set({ startDate: '2023-01-01', endDate: '2023-12-31' })
      .where(miembro);
    await db
      .update(userCompanyGrants)
      .set({ revokedAt: new Date() })
      .where(eq(userCompanyGrants.companyId, filial));
    problema(
      await leer(`cuadre?ejercicio=${EJ}&grupoId=${g.body.id}`),
      403,
      'HOLDING_COMPANY_ACCESS_DENIED',
    );
    // El grupo es de la dominante: la filial no lo ve.
    expect(
      (await leer(`cuadre?ejercicio=${EJ}&grupoId=${g.body.id}`, b.token))
        .status,
    ).toBe(404);
  });

  it('otra empresa no ve ni toca nada', async () => {
    const { p, cuenta, prestamo } = await cuentaCorriente();
    const i = await crear('intereses', propuesta(cuenta.id));
    const e = await crear('expedientes', await expediente(p.id));
    const { token } = await otraEmpresa();
    const ajeno = { token, version: 1 };
    expect((await leer('partes', token).expect(200)).body).toEqual({
      partes: [],
      cuentas: [],
    });
    expect(
      (await leer(`resumen?ejercicio=${EJ}`, token).expect(200)).body,
    ).toMatchObject({ partes: [], saldos: [], avisos: [] });
    for (const [metodo, url, d] of [
      ['patch', `partes/${p.id}`, { hasta: `${EJ}-12-31`, motivo }],
      ['patch', `cuentas/${cuenta.id}`, { motivo }],
      ['patch', `intereses/${i.id}`, { estado: 'contabilizado' }],
      ['patch', `expedientes/${e.id}`, { estado: 'aprobado' }],
      ['post', 'cuentas', { parteId: p.id, cuenta: '5510' }],
      ['post', 'intereses', propuesta(cuenta.id)],
      [
        'put',
        'operaciones/clasificacion',
        { origen: 'apunte', origenId: prestamo.id, tipo: 'otras', motivo },
      ],
    ] as const)
      expect([url, (await escribir(metodo, url, d, ajeno)).status]).toEqual([
        url,
        404,
      ]);
    expect((await resumen()).partes[0].totalCentimos).toBe('1000000');
  });
});
