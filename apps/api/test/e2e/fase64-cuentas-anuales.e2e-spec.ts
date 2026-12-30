import type { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  actasRecepcion,
  auditLog,
  bankAccounts,
  bankStatements,
  documents,
  getDb,
  trabajadores,
  users,
} from '@erp/db';
import { CODIGOS_NOTA } from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import { extraer } from '../../src/fase64/extractos';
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
  enInstante,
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

describe('Fase 64 · Cuentas anuales y auditoría externa', () => {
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
      [metodo](url)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) => authed(app, token).get(url);
  const cuentas = (accion: string, d: object, op: Op = {}) =>
    escribir('post', `/cuentas-anuales/${EJ}${accion}`, d, op);
  const auditoria = (
    metodo: 'post' | 'patch',
    url: string,
    d: object,
    op: Op = {},
  ) => escribir(metodo, `/auditoria-externa/${url}`, d, op);
  const situacion = async (token = admin) =>
    (await leer(`/cuentas-anuales/${EJ}`, token).expect(200)).body;

  const asiento = (
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: 'Asiento sintético', lineas })
      .expect(201);

  async function libro() {
    await asiento(`${EJ}-01-10`, [
      { cuenta: '5720', debe: 10_000 },
      { cuenta: '1000', haber: 10_000 },
    ]);
    await asiento(`${EJ}-06-30`, [
      { cuenta: '5720', debe: 12_100.07 },
      { cuenta: '7050', haber: 10_000.07 },
      { cuenta: '4770', haber: 2_100 },
    ]);
    await asiento(`${EJ}-07-15`, [
      { cuenta: '6210', debe: 1_200.5 },
      { cuenta: '5720', haber: 1_200.5 },
    ]);
  }
  const cerrar = async () =>
    (
      await authed(app, admin)
        .post(`/contabilidad/ejercicios/${EJ}/cerrar`)
        .expect(200)
    ).body as { version: number };
  const revertir = (version: number) =>
    authed(app, admin)
      .post(`/contabilidad/ejercicios/${EJ}/revertir`)
      .set('If-Match', `"${version}"`)
      .send({ motivo });

  async function documento(empresa = companyId) {
    const fileSha256 = createHash('sha256').update(randomUUID()).digest('hex');
    const [d] = await getDb()
      .insert(documents)
      .values({
        companyId: empresa,
        storageKey: `documents/${empresa}/${fileSha256}`,
        fileName: 'acta.pdf',
        mimeType: 'application/pdf',
        fileSize: 1,
        fileSha256,
      })
      .returning();
    return d;
  }

  /** Solicitud de firma de esa edición, firmada por su administrador. */
  async function firma(entityId: string, completar = true) {
    const r = await escribir('post', '/e-signature/requests', {
      entityTipo: 'cuentas_anuales',
      entityId,
      titulo: 'Cuentas anuales sintéticas',
      firmantes: [{ nombre: 'Administrador sintético' }],
    }).expect(201);
    if (completar)
      await authed(app, admin)
        .post(
          `/e-signature/requests/${r.body.id}/firmantes/${r.body.firmantes[0].id}/firmar`,
        )
        .send({ firmaData: 'ZmlybWE=' })
        .expect((x) => expect([200, 201]).toContain(x.status));
    return r.body.id as string;
  }

  async function rellenarNotas() {
    const { borrador } = await situacion();
    for (const n of borrador.notas as {
      codigo: string;
      texto: string;
      version: number;
    }[])
      if (!n.texto)
        await escribir(
          'put',
          `/cuentas-anuales/${EJ}/notas/${n.codigo}`,
          { texto: `Texto sintético de ${n.codigo}` },
          { version: n.version },
        ).expect(200);
    return (await situacion()).borrador as { id: string; version: number };
  }
  async function formuladas() {
    await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const b = await rellenarNotas();
    return (
      await cuentas(
        '/formular',
        { fecha: `${EJ + 1}-03-31` },
        { version: b.version },
      ).expect(201)
    ).body as { id: string; version: number; huella: string };
  }
  async function aprobadas() {
    const f = await formuladas();
    return (
      await cuentas(
        '/aprobar',
        {
          fecha: `${EJ + 1}-06-30`,
          documentoId: (await documento()).id,
          firmaId: await firma(f.id),
        },
        { version: f.version, token: gerente },
      ).expect(201)
    ).body as { id: string; version: number; huella: string };
  }

  async function auditor(ejercicios: number[] = []) {
    const t = await createUserWithRole(app, admin, 'auditor');
    const accesos = [];
    for (const ejercicio of ejercicios)
      accesos.push(
        (
          await auditoria('post', 'accesos', {
            usuarioId: t.user.id,
            ejercicio,
            hasta: '2099-12-31',
          }).expect(201)
        ).body as { id: string; version: number },
      );
    return { token: t.accessToken, id: t.user.id, accesos };
  }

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
    const token = signJwt(
      {
        sub: u.id,
        companyId: ajena,
        email: u.email,
        role: 'admin',
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
    return { ajena, token };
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

  /* ───────────────────────────── cuentas anuales ───────────────────────────── */

  it('abre el borrador con el modelo motivado, idempotente y por roles', async () => {
    await libro();
    problema(
      await cuentas('', { modelo: 'normal' }),
      422,
      'ANNUAL_MODEL_REASON_REQUIRED',
    );
    const d = { modelo: 'normal', motivo };
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const obra = await createObraUser(app, admin, [
      (await createProject(app, admin)).id,
    ]);
    problema(await cuentas('', d, { token: lector }), 403, 'READ_ONLY_PROFILE');
    problema(
      await cuentas('', d, { token: obra.tokens.accessToken }),
      403,
      'PERMISSION_DENIED',
    );
    problema(
      await leer(`/cuentas-anuales/${EJ}`, obra.tokens.accessToken),
      403,
      'PERMISSION_DENIED',
    );

    const clave = randomUUID();
    const a = await cuentas('', d, { clave }).expect(201);
    expect((await cuentas('', d, { clave }).expect(201)).body).toEqual(a.body);
    problema(
      await cuentas('', { ...d, modelo: 'abreviado' }, { clave }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await cuentas('', d), 409, 'ANNUAL_DRAFT_EXISTS');

    const s = await situacion();
    expect(s).toMatchObject({ modeloPropuesto: null, formulada: null });
    expect(s.borrador.notas.map((n: { codigo: string }) => n.codigo)).toEqual(
      CODIGOS_NOTA,
    );
    expect(s.borrador.impedimentos).toEqual([
      { codigo: 'ejercicio_abierto' },
      {
        codigo: 'notas_vacias',
        notas: expect.arrayContaining(['inmovilizado', 'informe_gestion']),
      },
    ]);
    problema(
      await leer('/cuentas-anuales/2099'),
      422,
      'ANNUAL_YEAR_NOT_STARTED',
    );
  });

  it('los umbrales legales impiden el modelo abreviado', async () => {
    await libro();
    const limites = (valor: string) => ({
      limites: [{ magnitud: 'cifra_negocios', valor }],
      minimoLimites: 1,
      ejerciciosConsecutivos: 1,
      mide: 'propio',
      comparador: 'mayor',
      rige: 'no_superado',
      consecuencia: 'Modelo abreviado',
      norma: 'Norma sintética',
    });
    const url = `/cumplimiento/umbrales/${EJ}/cuentas_abreviadas`;
    const u = await escribir('put', url, limites('100')).expect(200);
    problema(
      await cuentas('', { modelo: 'abreviado', motivo }),
      422,
      'ANNUAL_MODEL_NOT_ALLOWED',
    );
    expect((await situacion()).modeloPropuesto).toBe('normal');
    await escribir('put', url, limites('99999999'), {
      version: u.body.version,
    }).expect(200);
    expect((await situacion()).modeloPropuesto).toBe('abreviado');
    // Coincide con lo propuesto: no hace falta motivo.
    const b = await cuentas('', { modelo: 'abreviado' }).expect(201);
    // Los umbrales cambian con el borrador abierto: al formular se comprueban.
    await escribir('put', url, limites('100'), {
      version: u.body.version + 1,
    }).expect(200);
    problema(
      await cuentas(
        '/formular',
        { fecha: `${EJ + 1}-03-31` },
        { version: b.body.version },
      ),
      422,
      'ANNUAL_MODEL_NOT_ALLOWED',
    );
  });

  it('notas: versión propia, y editar una invalida la versión del borrador', async () => {
    await libro();
    const c = (await cuentas('', { modelo: 'normal', motivo }).expect(201))
      .body;
    const url = `/cuentas-anuales/${EJ}/notas/existencias`;
    const d = { texto: 'La sociedad no tiene existencias.' };
    problema(await escribir('put', url, d), 428, 'PRECONDITION_REQUIRED');
    problema(
      await escribir('put', url, d, { version: 7 }),
      409,
      'VERSION_CONFLICT',
    );
    const n = await escribir('put', url, d, { version: 1 }).expect(200);
    expect(n.body).toMatchObject({
      version: 2,
      versionCuentas: c.version + 1,
      ...d,
    });
    problema(
      await cuentas(
        '/formular',
        { fecha: `${EJ + 1}-03-31` },
        { version: c.version },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const [log] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'annual_note'),
          eq(auditLog.entityId, n.body.id),
        ),
      );
    expect(log).toMatchObject({
      action: 'update',
      oldData: { texto: '', version: 1 },
      newData: { texto: d.texto, version: 2 },
    });
  });

  it('formular exige cierre y notas; congela las cifras y su huella', async () => {
    await libro();
    const [t] = await getDb()
      .insert(trabajadores)
      .values([
        {
          companyId,
          nombre: 'Persona sintética A',
          fechaAlta: `${EJ}-01-01`,
          sexo: 'M',
        },
        {
          companyId,
          nombre: 'Persona sintética B',
          fechaAlta: `${EJ}-01-01`,
          sexo: 'H',
        },
      ])
      .returning();
    await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const antes = await rellenarNotas();
    const d = { fecha: `${EJ + 1}-03-31` };
    const abierto = await cuentas('/formular', d, { version: antes.version });
    problema(abierto, 409, 'ANNUAL_ACCOUNTS_NOT_READY');
    expect(abierto.body.detail).toContain('ejercicio_abierto');
    await cerrar();
    problema(
      await cuentas('/formular', d, {
        version: antes.version,
        token: administracion,
      }),
      403,
      'PERMISSION_DENIED',
    );
    problema(
      await cuentas(
        '/formular',
        { fecha: `${EJ}-12-30` },
        { version: antes.version },
      ),
      422,
      'ANNUAL_DATE_INVALID',
    );
    const f = await cuentas('/formular', d, {
      version: antes.version,
    }).expect(201);
    expect(f.body).toMatchObject({ estado: 'formulada', edicion: 1 });

    const s = await situacion();
    expect(s.borrador).toBeNull();
    expect(s.formulada).toMatchObject({ integra: true, vigente: true });
    const { estados, notas } = s.formulada.contenido;
    expect(estados.pyg.resultado).toBe(8_799.57);
    expect(estados.balance).toMatchObject({ cuadra: true });
    const datos = Object.fromEntries(
      notas.map((n: { codigo: string; datos: unknown }) => [n.codigo, n.datos]),
    );
    expect(datos.arrendamientos).toEqual({ gastoCentimos: '120050' });
    expect(datos.situacion_fiscal).toMatchObject({
      resultadoCentimos: '879957',
      gastoImpuestoCentimos: '0',
      tipoEfectivoBps: '0',
    });
    expect(datos.plantilla).toMatchObject({
      totalCentesimas: '200',
      categorias: [{ hombresCentesimas: '100', mujeresCentesimas: '100' }],
    });

    // Un cambio posterior no toca lo formulado.
    await getDb()
      .update(trabajadores)
      .set({ sexo: 'H' })
      .where(eq(trabajadores.id, t.id));
    expect((await situacion()).formulada.contenido).toEqual(
      s.formulada.contenido,
    );
    // La huella está en la cadena de auditoría, y la cadena verifica.
    const logs = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'annual_account'),
          eq(auditLog.entityId, f.body.id),
        ),
      );
    expect(
      logs.some(
        (l) => (l.newData as { huella?: string }).huella === f.body.huella,
      ),
    ).toBe(true);
    const cadena = await leer('/audit/verify-integrity').expect(200);
    expect(JSON.stringify(cadena.body)).not.toMatch(
      /"(valida|valid|ok)":false/,
    );
  });

  it('lo formulado es inmutable también en la base de datos', async () => {
    await libro();
    await cerrar();
    const f = await formuladas();
    await conClientePg(async (c) => {
      for (const set of [
        `content = '{}'`,
        `content_hash = repeat('0', 64)`,
        `model = 'abreviado'`,
        `formulated_date = '2025-01-02'`,
      ])
        expect(
          await errorDe(c, `update annual_accounts set ${set} where id = $1`, [
            f.id,
          ]),
        ).toMatchObject({ code: '23001' });
      // Volver a borrador lo impide el CHECK del estado.
      expect(
        await errorDe(
          c,
          `update annual_accounts set status = 'borrador' where id = $1`,
          [f.id],
        ),
      ).toMatchObject({ code: '23514' });
      for (const q of [
        'delete from annual_accounts where id = $1',
        `update annual_notes set body = 'x' where account_id = $1`,
        'delete from annual_notes where account_id = $1',
      ])
        expect(await errorDe(c, q, [f.id])).toMatchObject({ code: '23001' });
    });
    problema(
      await escribir(
        'put',
        `/cuentas-anuales/${EJ}/notas/existencias`,
        { texto: 'Cambio tardío' },
        { version: 2 },
      ),
      404,
      'ANNUAL_DRAFT_NOT_FOUND',
    );
  });

  it('aprueba otra persona, con firma de esa edición y documento; y se deposita', async () => {
    await libro();
    const cierre = await cerrar();
    const f = await formuladas();
    const doc = await documento();
    const d = {
      fecha: `${EJ + 1}-06-30`,
      documentoId: doc.id,
      firmaId: await firma(f.id, false),
    };
    problema(
      await cuentas('/aprobar', d, { version: f.version }),
      403,
      'SOD_CONFLICT',
    );
    const op = { version: f.version, token: gerente };
    problema(
      await cuentas('/aprobar', d, op),
      409,
      'ANNUAL_SIGNATURE_REQUIRED',
    );
    problema(
      await cuentas(
        '/aprobar',
        { ...d, firmaId: await firma(randomUUID()) },
        op,
      ),
      409,
      'ANNUAL_SIGNATURE_REQUIRED',
    );
    const buena = { ...d, firmaId: await firma(f.id) };
    const { ajena } = await otraEmpresa();
    problema(
      await cuentas(
        '/aprobar',
        { ...buena, documentoId: (await documento(ajena)).id },
        op,
      ),
      422,
      'EVIDENCE_DOCUMENT_INVALID',
    );
    problema(
      await leer(`/cuentas-anuales/${EJ}/deposito`),
      409,
      'ANNUAL_ACCOUNTS_NOT_APPROVED',
    );
    const a = await cuentas('/aprobar', buena, op).expect(201);
    expect(a.body).toMatchObject({
      estado: 'aprobada',
      huella: f.huella,
      aprobacion: { documentoHash: doc.fileSha256 },
    });

    // Aprobadas: ni se reabre el ejercicio ni se abre otra edición.
    problema(await revertir(cierre.version), 409, 'ANNUAL_ACCOUNTS_APPROVED');
    problema(
      await cuentas('', { modelo: 'normal', motivo }),
      409,
      'ANNUAL_ACCOUNTS_APPROVED',
    );

    const p = (await leer(`/cuentas-anuales/${EJ}/deposito`).expect(200)).body;
    expect(p.formatoOficial).toBe(false);
    expect(p.archivos).toHaveLength(4);
    for (const x of p.archivos as { contenido: string; sha256: string }[])
      expect(createHash('sha256').update(x.contenido).digest('hex')).toBe(
        x.sha256,
      );
    expect(p.archivos[3].contenido).toContain(f.huella);
    expect(
      (await leer(`/cuentas-anuales/${EJ}/deposito`).expect(200)).body.huella,
    ).toBe(p.huella);

    const deposito = {
      fecha: `${EJ + 1}-07-15`,
      documentoId: (await documento()).id,
      referencia: 'Entrada sintética 1',
    };
    problema(
      await cuentas(
        '/depositar',
        { ...deposito, fecha: `${EJ + 1}-06-01` },
        { version: a.body.version },
      ),
      422,
      'ANNUAL_DATE_INVALID',
    );
    const z = await cuentas('/depositar', deposito, {
      version: a.body.version,
      token: administracion,
    }).expect(201);
    expect(z.body.estado).toBe('depositada');
    problema(
      await cuentas('/depositar', deposito, { version: z.body.version }),
      409,
      'ANNUAL_ACCOUNTS_STATUS',
    );
  });

  it('no vale una firma pedida antes de formular', async () => {
    await libro();
    await cerrar();
    await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const b = await rellenarNotas();
    const firmaId = await firma(b.id);
    const f = await cuentas(
      '/formular',
      { fecha: `${EJ + 1}-03-31` },
      { version: b.version },
    ).expect(201);
    problema(
      await cuentas(
        '/aprobar',
        {
          fecha: `${EJ + 1}-06-30`,
          documentoId: (await documento()).id,
          firmaId,
        },
        { version: f.body.version, token: gerente },
      ),
      409,
      'ANNUAL_SIGNATURE_REQUIRED',
    );
  });

  it('reabrir el ejercicio obliga a formular otra edición, que sustituye a la anterior', async () => {
    await libro();
    const cierre = await cerrar();
    const f = await formuladas();
    await revertir(cierre.version).expect(200);
    await asiento(`${EJ}-12-31`, [
      { cuenta: '6210', debe: 100 },
      { cuenta: '5720', haber: 100 },
    ]);
    await cerrar();
    expect((await situacion()).formulada.vigente).toBe(false);
    problema(
      await cuentas(
        '/aprobar',
        {
          fecha: `${EJ + 1}-06-30`,
          documentoId: (await documento()).id,
          firmaId: await firma(f.id),
        },
        { version: f.version, token: gerente },
      ),
      409,
      'ANNUAL_ACCOUNTS_STALE',
    );
    const b = await cuentas('', { modelo: 'normal', motivo }).expect(201);
    // Los textos vienen de la edición anterior: se puede formular ya.
    const g = await cuentas(
      '/formular',
      { fecha: `${EJ + 1}-04-30` },
      { version: b.body.version },
    ).expect(201);
    expect(g.body).toMatchObject({ edicion: 2, estado: 'formulada' });
    expect(g.body.huella).not.toBe(f.huella);
    const s = await situacion();
    expect(
      s.ediciones.map((e: { edicion: number; estado: string }) => e.estado),
    ).toEqual(['sustituida', 'formulada']);
    expect(s.formulada.contenido.estados.pyg.resultado).toBe(8_699.57);
  });

  it('dos formulaciones a la vez: gana una', async () => {
    await libro();
    await cerrar();
    await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const b = await rellenarNotas();
    const r = await Promise.all(
      [admin, gerente].map((token) =>
        cuentas(
          '/formular',
          { fecha: `${EJ + 1}-03-31` },
          { version: b.version, token },
        ),
      ),
    );
    expect(r.filter((x) => x.status === 201)).toHaveLength(1);
    expect((await situacion()).ediciones).toHaveLength(1);
  });

  it('descartar el borrador pide motivo y permite abrir otro', async () => {
    await libro();
    const c = await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const r = await cuentas(
      '/descartar',
      { motivo },
      { version: c.body.version },
    ).expect(201);
    expect(r.body).toMatchObject({ estado: 'descartada', motivo });
    const otra = await cuentas('', { modelo: 'normal', motivo }).expect(201);
    expect(otra.body.edicion).toBe(2);
    // Quien seguía en el borrador descartado no pisa ni descarta el nuevo.
    problema(
      await escribir(
        'put',
        `/cuentas-anuales/${EJ}/notas/existencias`,
        { texto: 'Texto del borrador descartado' },
        { version: 1 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    problema(
      await cuentas('/descartar', { motivo }, { version: c.body.version }),
      409,
      'VERSION_CONFLICT',
    );
  });

  it('checklist de transición: dice qué falta para el corte', async () => {
    await libro();
    const url = `/cuentas-anuales/${EJ + 1}/transicion`;
    const antes = (await leer(url).expect(200)).body;
    expect(antes.listo).toBe(false);
    await cerrar();
    const r = (await leer(url).expect(200)).body;
    const de = Object.fromEntries(
      r.puntos.map((p: { codigo: string; cumple: boolean }) => [
        p.codigo,
        p.cumple,
      ]),
    );
    expect(de).toMatchObject({
      ejercicio_anterior_cerrado: true,
      apertura_contabilizada: true,
      numeracion_correlativa: true,
      paralelo_ultimo_trimestre: false,
    });
    expect(r.listo).toBe(false);
  });

  /* ───────────────────────────── auditoría externa ───────────────────────────── */

  it('lista PBC: se entrega desde el ERP con huella, se devuelve y se acepta', async () => {
    await libro();
    const pedir = async (tipo: string) =>
      (
        await auditoria('post', 'solicitudes', {
          ejercicio: EJ,
          tipo,
          descripcion: `Solicitud de ${tipo}`,
          vencimiento: `${EJ + 1}-04-30`,
        }).expect(201)
      ).body as { id: string; version: number };
    for (const tipo of [
      'auxiliares',
      'conciliaciones_bancarias',
      'inmovilizado',
      'antiguedad_saldos',
      'actas_recepcion',
    ]) {
      const s = await pedir(tipo);
      await auditoria(
        'post',
        `solicitudes/${s.id}/entregar`,
        {},
        { version: s.version },
      ).expect(201);
    }
    // Las actas son las del ejercicio pedido, no las anteriores.
    const obra = await createProject(app, admin);
    await getDb()
      .insert(actasRecepcion)
      .values(
        [`${EJ - 1}-12-31`, `${EJ}-01-01`].map((fecha) => ({
          companyId,
          projectId: obra.id,
          tipo: 'provisional' as const,
          fecha,
        })),
      );
    const actas = await pedir('actas_recepcion');
    await auditoria(
      'post',
      `solicitudes/${actas.id}/entregar`,
      {},
      { version: actas.version },
    ).expect(201);
    expect(
      (
        await leer(`/auditoria-externa/solicitudes/${actas.id}/entrega`).expect(
          200,
        )
      ).body.contenido.datos,
    ).toMatchObject([{ fecha: `${EJ}-01-01` }]);
    const s = await pedir('sumas_saldos');
    problema(
      await leer(`/auditoria-externa/solicitudes/${s.id}/entrega`),
      409,
      'AUDIT_REQUEST_NOT_DELIVERED',
    );
    const e = await auditoria(
      'post',
      `solicitudes/${s.id}/entregar`,
      {},
      { version: 1 },
    ).expect(201);
    const x = (
      await leer(`/auditoria-externa/solicitudes/${s.id}/entrega`).expect(200)
    ).body;
    expect(x.integra).toBe(true);
    const filas = x.contenido.datos as {
      cuenta: string;
      saldoCentimos: string;
    }[];
    expect(filas.find((f) => f.cuenta === '5720')?.saldoCentimos).toBe(
      '2089957',
    );
    expect(filas.reduce((t, f) => t + BigInt(f.saldoCentimos), 0n)).toBe(0n);

    problema(
      await auditoria(
        'patch',
        `solicitudes/${s.id}`,
        { estado: 'anulada', motivo },
        { version: e.body.version },
      ),
      409,
      'INVALID_TRANSITION',
    );
    const dev = await auditoria(
      'patch',
      `solicitudes/${s.id}`,
      { estado: 'devuelta', motivo },
      { version: e.body.version },
    ).expect(200);
    const doc = await documento();
    const otra = await auditoria(
      'post',
      `solicitudes/${s.id}/entregar`,
      { documentoId: doc.id },
      { version: dev.body.version },
    ).expect(201);
    expect(otra.body.entrega.huella).toBe(doc.fileSha256);
    const fin = await auditoria(
      'patch',
      `solicitudes/${s.id}`,
      { estado: 'aceptada' },
      { version: otra.body.version },
    ).expect(200);
    expect(fin.body.estado).toBe('aceptada');

    const libre = await pedir('otro');
    problema(
      await auditoria(
        'post',
        `solicitudes/${libre.id}/entregar`,
        {},
        { version: 1 },
      ),
      422,
      'AUDIT_DOCUMENT_REQUIRED',
    );
    const is = await pedir('calculo_impuesto');
    problema(
      await auditoria(
        'post',
        `solicitudes/${is.id}/entregar`,
        {},
        { version: 1 },
      ),
      409,
      'AUDIT_EXTRACT_UNAVAILABLE',
    );
  });

  it('muestra reproducible sobre los asientos del ejercicio', async () => {
    await libro();
    const url = `/auditoria-externa/muestra?ejercicio=${EJ}&poblacion=asientos&tamano=2&semilla=s1`;
    const a = (await leer(url).expect(200)).body;
    expect(a).toMatchObject({ totalPoblacion: 3 });
    expect(a.elementos).toHaveLength(2);
    expect((await leer(url).expect(200)).body).toEqual(a);
    await asiento(`${EJ}-08-01`, [
      { cuenta: '6210', debe: 1 },
      { cuenta: '5720', haber: 1 },
    ]);
    expect((await leer(url).expect(200)).body.huellaPoblacion).not.toBe(
      a.huellaPoblacion,
    );
    expect(
      (
        await leer(
          `/auditoria-externa/muestra?ejercicio=${EJ}&poblacion=asientos&tamano=0&semilla=s`,
        )
      ).status,
    ).toBe(400);
  });

  it('circularización: el saldo sale del mayor y la diferencia se explica al céntimo', async () => {
    const obra = await createProject(app, admin);
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const factura = await authed(app, admin)
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `F-${randomUUID().slice(0, 8)}`,
        issueDate: `${EJ}-05-10`,
        dueDate: `${EJ}-06-10`,
        lines: [
          {
            description: 'Certificación sintética',
            baseAmount: 1000,
            vatPct: 21,
            projectId: obra.id,
          },
        ],
      })
      .expect(201);
    await authed(app, admin)
      .post(`/invoices/${factura.body.id}/aprobar`)
      .expect(201);
    await authed(app, admin)
      .post('/contabilidad/interfaz/contabilizar')
      .expect(200);

    const alta = { ejercicio: EJ, tipo: 'cliente', terceroId: cliente.id };
    problema(
      await auditoria('post', 'confirmaciones', { ...alta, tipo: 'proveedor' }),
      422,
      'CONFIRMATION_CONTACT_INVALID',
    );
    const c = await auditoria('post', 'confirmaciones', alta).expect(201);
    expect(c.body).toMatchObject({
      librosCentimos: '121000',
      estado: 'preparada',
    });
    problema(
      await auditoria('post', 'confirmaciones', alta),
      409,
      'CONFIRMATION_EXISTS',
    );
    const url = `confirmaciones/${c.body.id}`;
    const doc = await documento();
    const responder = {
      accion: 'responder',
      fecha: `${EJ + 1}-02-10`,
      documentoId: doc.id,
      confirmadoCentimos: '120000',
    };
    problema(
      await auditoria('patch', url, responder, { version: 1 }),
      409,
      'INVALID_TRANSITION',
    );
    const env = await auditoria(
      'patch',
      url,
      { accion: 'enviar', fecha: `${EJ + 1}-02-01` },
      { version: 1 },
    ).expect(200);
    problema(
      await auditoria(
        'patch',
        url,
        { ...responder, fecha: `${EJ + 1}-01-31` },
        { version: env.body.version },
      ),
      422,
      'CONFIRMATION_DATE_INVALID',
    );
    const r = await auditoria('patch', url, responder, {
      version: env.body.version,
    }).expect(200);
    expect(r.body).toMatchObject({
      estado: 'con_diferencia',
      documentoHash: doc.fileSha256,
      diferencia: { diferenciaCentimos: '-1000' },
    });
    const partida = (importeCentimos: string) => ({
      accion: 'conciliar',
      partidas: [{ concepto: 'Abono en camino', importeCentimos }],
    });
    problema(
      await auditoria('patch', url, partida('-999'), {
        version: r.body.version,
      }),
      422,
      'CONFIRMATION_NOT_RECONCILED',
    );
    const k = await auditoria('patch', url, partida('-1000'), {
      version: r.body.version,
    }).expect(200);
    expect(k.body.estado).toBe('conciliada');
    const lista = (
      await leer(`/auditoria-externa/confirmaciones?ejercicio=${EJ}`).expect(
        200,
      )
    ).body.confirmaciones;
    expect(lista[0].carta).toContain('1210.00');
  });

  it('banco: sin extracto que dé el saldo no se inventa uno', async () => {
    const [banco] = await getDb()
      .insert(bankAccounts)
      .values({ companyId, name: 'Banco sintético' })
      .returning();
    const alta = { ejercicio: EJ, tipo: 'banco', cuentaBancariaId: banco.id };
    problema(
      await auditoria('post', 'confirmaciones', alta),
      409,
      'CONFIRMATION_BALANCE_UNAVAILABLE',
    );
    await getDb()
      .insert(bankStatements)
      .values({
        companyId,
        bankAccountId: banco.id,
        format: 'norma43',
        fileHash: 'a'.repeat(64),
        fromDate: `${EJ}-12-01`,
        toDate: `${EJ}-12-31`,
        closingBalance: '50.05',
        lineCount: 0,
        importedCount: 0,
      });
    const c = await auditoria('post', 'confirmaciones', alta).expect(201);
    expect(c.body.librosCentimos).toBe('5005');
  });

  it('sumas y saldos no pasa del día del corte', async () => {
    await libro();
    const banco = async (corte: string) =>
      (
        (await getDb().transaction((tx) =>
          extraer(
            tx,
            { companyId, moneda: 'EUR', restringido: false },
            'sumas_saldos',
            EJ,
            corte,
          ),
        )) as { cuenta: string; debeCentimos: string; saldoCentimos: string }[]
      ).find((f) => f.cuenta === '5720');
    expect(await banco(`${EJ}-06-29`)).toMatchObject({
      debeCentimos: '1000000',
      saldoCentimos: '1000000',
    });
    expect(await banco(`${EJ}-06-30`)).toMatchObject({
      saldoCentimos: '2210007',
    });
    expect(await banco(`${EJ}-12-31`)).toMatchObject({
      saldoCentimos: '2089957',
    });
  });

  it('ajustes: los acepta otra persona, se contabilizan con su origen y se anulan', async () => {
    await libro();
    const d = {
      ejercicio: EJ,
      tipo: 'ajuste',
      descripcion: 'Gasto no registrado',
      referencia: 'AJ-1',
      lineas: [
        { cuenta: '6210', debeCentimos: '12345', haberCentimos: '0' },
        { cuenta: '4100', debeCentimos: '0', haberCentimos: '12345' },
      ],
    };
    problema(
      await auditoria('post', 'ajustes', { ...d, tipo: 'reclasificacion' }),
      422,
      'AUDIT_ADJUSTMENT_INVALID',
    );
    const a = await auditoria('post', 'ajustes', d).expect(201);
    expect(a.body.efectoResultadoCentimos).toBe('-12345');
    const decidir = (estado: string, version: number, token = gerente) =>
      auditoria(
        'patch',
        `ajustes/${a.body.id}`,
        { estado, motivo },
        { version, token },
      );
    problema(await decidir('aceptado', 1, admin), 403, 'SOD_CONFLICT');
    problema(
      await decidir('aceptado', 1, administracion),
      403,
      'PERMISSION_DENIED',
    );
    problema(await decidir('contabilizado', 1), 409, 'INVALID_TRANSITION');
    const ok = await decidir('aceptado', 1).expect(200);

    // Con el ejercicio cerrado no entra; nada queda a medias.
    const cierre = await cerrar();
    problema(
      await decidir('contabilizado', ok.body.version),
      409,
      'FISCAL_YEAR_CLOSED',
    );
    await revertir(cierre.version).expect(200);
    const p = await decidir('contabilizado', ok.body.version).expect(200);
    const e = (
      await leer(`/contabilidad/asientos/${p.body.asientoId}`).expect(200)
    ).body;
    expect(e).toMatchObject({
      fecha: `${EJ}-12-31`,
      origen: 'ajuste_auditoria',
    });
    problema(
      await authed(app, administracion)
        .post(`/contabilidad/asientos/${p.body.asientoId}/anular`)
        .send({ motivo }),
      409,
      'AUDIT_ADJUSTMENT_REVERSE_FROM_SOURCE',
    );
    const n = await decidir('anulado', p.body.version).expect(200);
    expect(n.body.estado).toBe('anulado');
    expect(
      (await leer(`/contabilidad/asientos/${p.body.asientoId}`).expect(200))
        .body.estado,
    ).toBe('anulado');
  });

  /* ───────────────────────────── aislamiento ───────────────────────────── */

  it('el auditor solo lee, solo aquí y solo sus ejercicios', async () => {
    await libro();
    await cerrar();
    await aprobadas();
    const s = await auditoria('post', 'solicitudes', {
      ejercicio: EJ,
      tipo: 'sumas_saldos',
      descripcion: 'Sumas y saldos',
      vencimiento: `${EJ + 1}-04-30`,
    }).expect(201);
    await auditoria(
      'post',
      `solicitudes/${s.body.id}/entregar`,
      {},
      { version: 1 },
    ).expect(201);
    const rutas = [
      `/cuentas-anuales/${EJ}`,
      `/cuentas-anuales/${EJ}/deposito`,
      `/auditoria-externa/solicitudes?ejercicio=${EJ}`,
      `/auditoria-externa/solicitudes/${s.body.id}/entrega`,
      `/auditoria-externa/confirmaciones?ejercicio=${EJ}`,
      `/auditoria-externa/ajustes?ejercicio=${EJ}`,
      `/auditoria-externa/muestra?ejercicio=${EJ}&poblacion=asientos&tamano=1&semilla=a`,
    ];
    const sin = await auditor([EJ - 1]);
    for (const url of rutas)
      problema(await leer(url, sin.token), 403, 'AUDIT_YEAR_FORBIDDEN');
    expect(
      (await leer('/auditoria-externa/ejercicios', sin.token).expect(200)).body
        .ejercicios,
    ).toEqual([{ ejercicio: EJ - 1, hasta: '2099-12-31' }]);

    const con = await auditor([EJ]);
    for (const url of rutas) await leer(url, con.token).expect(200);
    // Con @Roles o sin él, el resto del ERP le está cerrado.
    for (const url of [
      '/projects',
      '/contacts',
      '/invoices',
      '/trabajadores',
      '/e-signature/requests',
      '/contabilidad/asientos',
      '/auditoria-externa/accesos',
      `/cuentas-anuales/${EJ}/transicion`,
    ])
      problema(await leer(url, con.token), 403, 'PERMISSION_DENIED');
    expect(
      (
        await auditoria(
          'patch',
          `solicitudes/${s.body.id}`,
          { estado: 'aceptada' },
          { version: 2, token: con.token },
        )
      ).status,
    ).toBe(403);

    const [a] = con.accesos;
    await auditoria(
      'post',
      `accesos/${a.id}/revocar`,
      { motivo },
      { version: a.version },
    ).expect(201);
    problema(await leer(rutas[0], con.token), 403, 'AUDIT_YEAR_FORBIDDEN');
  });

  it('el acceso del auditor caduca a medianoche de Madrid, no de UTC', async () => {
    const con = await createUserWithRole(app, admin, 'auditor');
    // Enero: Madrid es UTC+1.
    await auditoria('post', 'accesos', {
      usuarioId: con.user.id,
      ejercicio: EJ,
      hasta: '2031-01-15',
    }).expect(201);
    const consultar = (instante: string) =>
      enInstante(app, instante, con.user.email, async (t) => ({
        lectura: await leer(
          `/auditoria-externa/solicitudes?ejercicio=${EJ}`,
          t,
        ),
        lista: (await leer('/auditoria-externa/ejercicios', t).expect(200)).body
          .ejercicios as unknown[],
      }));
    const antes = await consultar('2031-01-15T22:59:00Z');
    expect(antes.lectura.status).toBe(200);
    expect(antes.lista).toHaveLength(1);
    // 00:01 del 16 en Madrid; en UTC todavía es día 15.
    const despues = await consultar('2031-01-15T23:01:00Z');
    problema(despues.lectura, 403, 'AUDIT_YEAR_FORBIDDEN');
    expect(despues.lista).toEqual([]);
    const direccion = await createUserWithRole(app, admin, 'gerente');
    const alta = await enInstante(
      app,
      '2031-01-15T23:01:00Z',
      direccion.user.email,
      async (token) =>
        await auditoria(
          'post',
          'accesos',
          { usuarioId: con.user.id, ejercicio: EJ - 1, hasta: '2031-01-15' },
          { token },
        ),
    );
    problema(alta, 422, 'AUDIT_ACCESS_DATE_INVALID');
  });

  it('el auditor abre sesión y descarga solo los documentos de sus ejercicios', async () => {
    const pdf = Buffer.from(`%PDF-1.4\n% Sintético ${randomUUID()}\n%%EOF`);
    const doc = (
      await authed(app, admin)
        .post('/documents')
        .attach('file', pdf, 'acta añadida.pdf')
        .expect(201)
    ).body as { id: string };
    const pedir = async (tipo: string, d: object) => {
      const s = await auditoria('post', 'solicitudes', {
        ejercicio: EJ,
        tipo,
        descripcion: 'Petición sintética',
        vencimiento: `${EJ + 1}-04-30`,
      }).expect(201);
      const url = `solicitudes/${s.body.id}/entregar`;
      await auditoria('post', url, d, { version: 1 }).expect(201);
      return `/auditoria-externa/solicitudes/${s.body.id}/documento`;
    };
    const url = await pedir('otro', { documentoId: doc.id });
    const extracto = await pedir('sumas_saldos', {});

    const con = await auditor([EJ]);
    expect((await leer('/auth/me', con.token).expect(200)).body).toMatchObject({
      id: con.id,
      role: 'auditor',
    });
    const r = await leer(url, con.token).buffer(true).expect(200);
    expect(Buffer.compare(r.body as Buffer, pdf)).toBe(0);
    expect(r.headers['content-disposition']).toBe(
      "attachment; filename*=UTF-8''acta%20a%C3%B1adida.pdf",
    );
    problema(await leer(extracto, con.token), 404, 'AUDIT_DOCUMENT_NOT_FOUND');
    problema(
      await leer(`/documents/${doc.id}/file`, con.token),
      403,
      'PERMISSION_DENIED',
    );
    const sin = await auditor([EJ - 1]);
    problema(await leer(url, sin.token), 403, 'AUDIT_YEAR_FORBIDDEN');
    problema(
      await leer(url, (await otraEmpresa()).token),
      404,
      'AUDIT_REQUEST_NOT_FOUND',
    );
  });

  it('el auditor no ve el borrador, y el acceso exige ese rol y fecha futura', async () => {
    await libro();
    await cuentas('', { modelo: 'normal', motivo }).expect(201);
    const x = await auditor([EJ]);
    problema(
      await leer(`/cuentas-anuales/${EJ}`, x.token),
      404,
      'ANNUAL_ACCOUNTS_NOT_FOUND',
    );
    const d = { usuarioId: x.id, ejercicio: EJ, hasta: '2099-12-31' };
    problema(await auditoria('post', 'accesos', d), 409, 'AUDIT_ACCESS_EXISTS');
    problema(
      await auditoria('post', 'accesos', { ...d, hasta: '2020-01-01' }),
      422,
      'AUDIT_ACCESS_DATE_INVALID',
    );
    const lector = await createUserWithRole(app, admin, 'lector');
    problema(
      await auditoria('post', 'accesos', { ...d, usuarioId: lector.user.id }),
      422,
      'AUDIT_ACCESS_ROLE_INVALID',
    );
  });

  it('otra empresa no ve ni toca nada', async () => {
    await libro();
    await cerrar();
    const f = await formuladas();
    const s = await auditoria('post', 'solicitudes', {
      ejercicio: EJ,
      tipo: 'otro',
      descripcion: 'Contratos',
      vencimiento: `${EJ + 1}-04-30`,
    }).expect(201);
    const cliente = await createContact(app, admin, { kind: 'cliente' });
    const { token } = await otraEmpresa();
    const s2 = await situacion(token);
    expect(s2).toMatchObject({ ediciones: [], formulada: null });
    const op = { token, version: f.version };
    problema(
      await cuentas(
        '/aprobar',
        {
          fecha: `${EJ + 1}-06-30`,
          documentoId: randomUUID(),
          firmaId: randomUUID(),
        },
        op,
      ),
      404,
      'ANNUAL_ACCOUNTS_NOT_FOUND',
    );
    problema(
      await auditoria(
        'post',
        `solicitudes/${s.body.id}/entregar`,
        {},
        { token, version: 1 },
      ),
      404,
      'AUDIT_REQUEST_NOT_FOUND',
    );
    problema(
      await auditoria(
        'post',
        'confirmaciones',
        { ejercicio: EJ, tipo: 'cliente', terceroId: cliente.id },
        { token },
      ),
      404,
      'CONTACT_NOT_FOUND',
    );
    expect((await situacion()).formulada.huella).toBe(f.huella);
  });
});
