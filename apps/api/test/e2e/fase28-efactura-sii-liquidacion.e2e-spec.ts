import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { getDb, invoices, registrosFiscales } from '@erp/db';
import { huellaRegistroAlta, toCents } from '@erp/shared';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  ifMatch,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 28 — e-factura Facturae (validación previa, generación idempotente,
 * envío y acuse con If-Match), registro fiscal VeriFactu/SII con huella
 * encadenada (remisión, respuesta, reintento y subsanación) y liquidación
 * automática de vencimientos sin duplicados, con auditoría antes/después.
 */
describe('Fase 28 (integración) — e-factura, SII/VeriFactu y liquidación automática', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  type Api = () => ReturnType<typeof authed>;
  const dia = (n: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const HOY = dia(0);

  async function inicio() {
    const admin = await registerUser(app);
    const api: Api = () => authed(app, admin.accessToken);
    const cliente = await createContact(app, admin.accessToken, {
      kind: 'cliente',
      taxId: 'Q2826000H',
    });
    return { admin, api, cliente };
  }

  async function venta(
    api: Api,
    contactId: string,
    o: {
      base?: number;
      dueDate?: string;
      issueDate?: string;
      projectId?: string;
    } = {},
  ): Promise<{ id: string; version: number }> {
    const r = await api()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId,
        invoiceNumber: `V-${randomUUID().slice(0, 8)}`,
        issueDate: o.issueDate ?? dia(-2),
        ...(o.dueDate ? { dueDate: o.dueDate } : {}),
        lines: [
          {
            description: 'Certificación de obra',
            baseAmount: o.base ?? 1000,
            vatPct: 21,
            ...(o.projectId ? { projectId: o.projectId } : {}),
          },
        ],
      })
      .expect(201);
    await api().post(`/invoices/${r.body.id}/aprobar`).expect(201);
    const f = await api().get(`/invoices/${r.body.id}`).expect(200);
    return { id: r.body.id, version: f.body.version };
  }

  const auditoria = async (api: Api, tipo: string, id: string) => {
    const b = (
      await api().get(`/audit?entityType=${tipo}&entityId=${id}`).expect(200)
    ).body;
    return (b.items ?? b) as {
      action: string;
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
  };

  it('e-factura: validación previa, generación idempotente y determinista, envío/acuse con If-Match y nueva emisión tras el rechazo', async () => {
    const { admin, api, cliente } = await inicio();
    const obra = await createProject(app, admin.accessToken);
    const f = await venta(api, cliente.id, { projectId: obra.id });

    const v = (
      await api().get(`/invoices/${f.id}/efactura/validacion`).expect(200)
    ).body;
    expect(v).toMatchObject({ invoiceId: f.id, valida: true, errores: [] });
    expect(v.avisos.map((a: { codigo: string }) => a.codigo)).toContain(
      'EFACTURA_SIN_FIRMA',
    );
    expect(v.calculado).toEqual({
      base: 1000,
      cuota: 210,
      total: 1210,
      retencion: 0,
    });

    // NIF del cliente sin dígito de control válido → 422 con el detalle.
    const malo = await createContact(app, admin.accessToken, {
      kind: 'cliente',
      taxId: 'B12345678',
    });
    const fMala = await venta(api, malo.id);
    const r422 = await api().post(`/invoices/${fMala.id}/efactura`).expect(422);
    expect(r422.headers['content-type']).toContain('application/problem+json');
    expect(r422.body.errorCode).toBe('EFACTURA_NO_VALIDA');
    expect(r422.body.errores.map((e: { codigo: string }) => e.codigo)).toEqual([
      'EFACTURA_NIF_RECEPTOR_INVALIDO',
    ]);

    const clave = randomUUID();
    const gen = await api()
      .post(`/invoices/${f.id}/efactura`)
      .set('Idempotency-Key', clave)
      .expect(201);
    expect(gen.body).toMatchObject({
      invoiceId: f.id,
      estado: 'generada',
      numeroEmision: 1,
      formato: 'facturae_3_2_2',
      firmada: false,
      version: 1,
    });
    expect(gen.body.xmlSha256).toMatch(/^[0-9a-f]{64}$/);
    const replay = await api()
      .post(`/invoices/${f.id}/efactura`)
      .set('Idempotency-Key', clave)
      .expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(gen.body.id);
    const otra = await api().post(`/invoices/${f.id}/efactura`).expect(201);
    expect(otra.body).toMatchObject({ id: gen.body.id, reutilizada: true });

    const xml = await api().get(`/efacturas/${gen.body.id}/xml`).expect(200);
    expect(xml.text).toContain('<?xml');
    const sha = createHash('sha256').update(xml.text, 'utf8').digest('hex');
    expect(sha).toBe(gen.body.xmlSha256);
    expect(xml.headers['x-content-sha256']).toBe(sha);

    // Concurrencia optimista: versión antigua → 409; actual → 200.
    const envio = { canal: 'face', referencia: 'FACE-2026-000123' };
    const c409 = await api()
      .post(`/efacturas/${gen.body.id}/envio`)
      .set('If-Match', ifMatch(7))
      .send(envio)
      .expect(409);
    expect(c409.body.errorCode).toBe('VERSION_CONFLICT');
    const enviada = await api()
      .post(`/efacturas/${gen.body.id}/envio`)
      .set('If-Match', ifMatch(1))
      .set('Idempotency-Key', randomUUID())
      .send(envio)
      .expect(200);
    expect(enviada.body).toMatchObject({
      estado: 'enviada',
      canal: 'face',
      referenciaEnvio: 'FACE-2026-000123',
      version: 2,
    });
    const noAnulable = await api()
      .post(`/efacturas/${gen.body.id}/anular`)
      .send({ motivo: 'Ya no procede' })
      .expect(409);
    expect(noAnulable.body.errorCode).toBe('EFACTURA_TRANSICION_INVALIDA');
    await api()
      .post(`/efacturas/${gen.body.id}/acuse`)
      .send({ resultado: 'rechazada' })
      .expect(400);
    const rechazada = await api()
      .post(`/efacturas/${gen.body.id}/acuse`)
      .set('If-Match', ifMatch(2))
      .send({ resultado: 'rechazada', motivo: 'Órgano gestor incorrecto' })
      .expect(200);
    expect(rechazada.body).toMatchObject({ estado: 'rechazada', version: 3 });

    // Tras el rechazo se emite otra (numeración de emisiones correlativa).
    const segunda = await api().post(`/invoices/${f.id}/efactura`).expect(201);
    expect(segunda.body).toMatchObject({
      numeroEmision: 2,
      estado: 'generada',
    });
    expect(segunda.body.reutilizada).toBeUndefined();

    const traza = await auditoria(api, 'efactura', gen.body.id);
    expect(
      traza.some(
        (t) =>
          t.oldData?.estado === 'generada' && t.newData?.estado === 'enviada',
      ),
    ).toBe(true);
    expect(
      traza.some(
        (t) =>
          t.oldData?.estado === 'enviada' && t.newData?.estado === 'rechazada',
      ),
    ).toBe(true);

    // La factura no cambia de estado por emitir su e-factura.
    expect((await api().get(`/invoices/${f.id}`).expect(200)).body.status).toBe(
      'aprobada',
    );

    // Visibilidad y permisos: el rol obra de otra obra no la ve ni la emite.
    const otraObra = await createProject(app, admin.accessToken);
    const obraUser = await createObraUser(app, admin.accessToken, [
      otraObra.id,
    ]);
    const ob = () => authed(app, obraUser.tokens.accessToken);
    expect((await ob().get('/efacturas').expect(200)).body).toEqual([]);
    await ob().post(`/invoices/${f.id}/efactura`).expect(403);
    await ob().get(`/efacturas/${gen.body.id}`).expect(404);
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('VeriFactu/SII: huella encadenada por orden de registro, remisión con reintento idempotente, respuesta, subsanación y verificación de la cadena', async () => {
    const { api, cliente } = await inicio();
    const f1 = await venta(api, cliente.id, { issueDate: dia(-1) });
    const f2 = await venta(api, cliente.id, { issueDate: dia(-5) });
    const f3 = await venta(api, cliente.id, { base: 333.33 });

    const reg = async (invoiceId: string, sistema = 'verifactu') =>
      (
        await api()
          .post('/registros-fiscales')
          .send({ invoiceId, sistema })
          .expect(201)
      ).body;
    const r1 = await reg(f1.id);
    const r2 = await reg(f2.id);
    const r3 = await reg(f3.id);
    expect([r1.secuencia, r2.secuencia, r3.secuencia]).toEqual([1, 2, 3]);
    expect(r1.huellaAnterior).toBe('');
    expect(r2.huellaAnterior).toBe(r1.huella);
    expect(r3.huellaAnterior).toBe(r2.huella);
    expect(r3.huella).toMatch(/^[0-9A-F]{64}$/);
    expect(r3).toMatchObject({
      estado: 'pendiente',
      libro: 'emitidas',
      tipoFactura: 'F1',
      nifEmisor: 'B00000000',
      nifContraparte: 'Q2826000H',
      base: 333.33,
      cuota: 70,
      importeTotal: 403.33,
    });
    // La huella es reproducible con la función pura compartida.
    expect(
      huellaRegistroAlta(
        {
          nifEmisor: r3.nifEmisor,
          numSerie: r3.invoiceNumber,
          fechaExpedicion: r3.fechaExpedicion,
          tipoFactura: 'F1',
          cuotaTotalCentimos: toCents(r3.cuota),
          importeTotalCentimos: toCents(r3.importeTotal),
          fechaHoraHuso: r3.fechaHoraHuso,
        },
        r2.huella,
      ),
    ).toBe(r3.huella);

    const dup = await api()
      .post('/registros-fiscales')
      .send({ invoiceId: f1.id, sistema: 'verifactu' })
      .expect(409);
    expect(dup.body).toMatchObject({
      errorCode: 'REGISTRO_FISCAL_DUPLICADO',
      registroId: r1.id,
    });
    const borrador = await api()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `B-${randomUUID().slice(0, 6)}`,
        issueDate: dia(-1),
        lines: [{ description: 'x', baseAmount: 10, vatPct: 21 }],
      })
      .expect(201);
    const noEmitida = await api()
      .post('/registros-fiscales')
      .send({ invoiceId: borrador.body.id, sistema: 'verifactu' })
      .expect(409);
    expect(noEmitida.body.errorCode).toBe('REGISTRO_FISCAL_FACTURA_NO_EMITIDA');

    // SII: mismo libro sin huella, numeración propia.
    const s1 = await reg(f1.id, 'sii');
    expect(s1).toMatchObject({ sistema: 'sii', secuencia: 1, huella: null });

    // Ciclo de remisión con reintento idempotente.
    const sinRemitir = await api()
      .post(`/registros-fiscales/${r3.id}/respuesta`)
      .send({ resultado: 'aceptado' })
      .expect(409);
    expect(sinRemitir.body.errorCode).toBe(
      'REGISTRO_FISCAL_TRANSICION_INVALIDA',
    );
    const rem = await api()
      .post(`/registros-fiscales/${r3.id}/remitir`)
      .set('If-Match', ifMatch(1))
      .expect(200);
    expect(rem.body).toMatchObject({
      estado: 'remitido',
      intentos: 1,
      version: 2,
    });
    await api().post(`/registros-fiscales/${r3.id}/remitir`).expect(409);
    await api()
      .post(`/registros-fiscales/${r3.id}/respuesta`)
      .send({ resultado: 'error_envio' })
      .expect(400);
    await api()
      .post(`/registros-fiscales/${r3.id}/respuesta`)
      .send({ resultado: 'error_envio', descripcion: 'Timeout AEAT' })
      .expect(200);
    const claveReintento = randomUUID();
    const re1 = await api()
      .post(`/registros-fiscales/${r3.id}/remitir`)
      .set('Idempotency-Key', claveReintento)
      .expect(200);
    const re2 = await api()
      .post(`/registros-fiscales/${r3.id}/remitir`)
      .set('Idempotency-Key', claveReintento)
      .expect(200);
    expect(re2.headers['idempotent-replayed']).toBe('true');
    expect(re1.body.intentos).toBe(2);
    expect(
      (await api().get(`/registros-fiscales/${r3.id}`).expect(200)).body
        .intentos,
    ).toBe(2);
    await api()
      .post(`/registros-fiscales/${r3.id}/respuesta`)
      .send({
        resultado: 'rechazado',
        codigo: '1100',
        descripcion: 'Valor del campo NIF incorrecto',
      })
      .expect(200);

    // Subsanación: nuevo eslabón al final; el original queda subsanado.
    const facturaAntes = (await api().get(`/invoices/${f3.id}`).expect(200))
      .body;
    const sub = await api()
      .post(`/registros-fiscales/${r3.id}/subsanar`)
      .expect(201);
    expect(sub.body).toMatchObject({
      tipoRegistro: 'subsanacion',
      subsanaId: r3.id,
      secuencia: 4,
      huellaAnterior: r3.huella,
      estado: 'pendiente',
    });
    expect(
      (await api().get(`/registros-fiscales/${r3.id}`).expect(200)).body.estado,
    ).toBe('subsanado');
    // Registrar no muta la factura (ni su versión ni su estado).
    const facturaDespues = (await api().get(`/invoices/${f3.id}`).expect(200))
      .body;
    expect(facturaDespues.version).toBe(facturaAntes.version);
    expect(facturaDespues.status).toBe('aprobada');

    const ok = (await api().get('/registros-fiscales/verificar').expect(200))
      .body;
    expect(ok).toMatchObject({ integra: true, registros: 4, rotoEn: null });
    expect(ok.ultimaHuella).toBe(sub.body.huella);

    const traza = await auditoria(api, 'registro_fiscal', r3.id);
    expect(
      traza.some(
        (t) =>
          t.oldData?.estado === 'rechazado' &&
          t.newData?.estado === 'subsanado',
      ),
    ).toBe(true);

    // Manipulación directa en base de datos: la verificación la detecta.
    await getDb()
      .update(registrosFiscales)
      .set({ base: '1.00', importeTotal: '211.00' })
      .where(eq(registrosFiscales.id, r2.id));
    const rota = (await api().get('/registros-fiscales/verificar').expect(200))
      .body;
    expect(rota).toMatchObject({
      integra: false,
      rotoEn: { id: r2.id, secuencia: 2, motivo: 'HUELLA' },
    });
    const [inv] = await getDb()
      .select({ status: invoices.status })
      .from(invoices)
      .where(eq(invoices.id, f2.id));
    expect(inv!.status).toBe('aprobada');
  });

  it('liquidación automática: regla, simulación, ejecución idempotente sin duplicados, período cerrado, If-Match y auditoría', async () => {
    const { admin, api, cliente } = await inicio();
    const cuenta = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: 'Cuenta operativa', iban: 'ES9121000418450200051332' })
        .expect(201)
    ).body;
    const a = await venta(api, cliente.id, { base: 100, dueDate: dia(-1) });
    const b = await venta(api, cliente.id, { base: 200, dueDate: dia(3) });
    await venta(api, cliente.id, { base: 300, dueDate: dia(10) });
    const d = await venta(api, cliente.id, { base: 10_000, dueDate: dia(1) });

    const adm = await createUserWithRole(
      app,
      admin.accessToken,
      'administracion',
    );
    const ad = () => authed(app, adm.accessToken);
    const regla = {
      nombre: 'Cobros a 5 días',
      direccion: 'cobro',
      bankAccountId: cuenta.id,
      horizonteDias: 5,
      importeMaximo: 5000,
    };
    await ad()
      .post('/treasury/liquidacion-automatica/reglas')
      .send(regla)
      .expect(403);
    const r = (
      await api()
        .post('/treasury/liquidacion-automatica/reglas')
        .set('Idempotency-Key', randomUUID())
        .send(regla)
        .expect(201)
    ).body;
    expect(r).toMatchObject({ version: 1, activa: true, importeMaximo: 5000 });
    const dupl = await api()
      .post('/treasury/liquidacion-automatica/reglas')
      .send(regla)
      .expect(409);
    expect(dupl.body.errorCode).toBe('LIQ_AUTO_REGLA_DUPLICADA');

    const sim = (
      await ad()
        .get(
          `/treasury/liquidacion-automatica/reglas/${r.id}/simulacion?fecha=${HOY}`,
        )
        .expect(200)
    ).body;
    const idA = (
      await api().get(`/treasury/milestones?direction=cobro`).expect(200)
    ).body as { id: string; invoiceId: string; amount: number }[];
    const vA = idA.find((m) => m.invoiceId === a.id)!;
    const vB = idA.find((m) => m.invoiceId === b.id)!;
    const vD = idA.find((m) => m.invoiceId === d.id)!;
    expect(
      sim.seleccionados.map((s: { milestoneId: string }) => s.milestoneId),
    ).toEqual([vA.id, vB.id]);
    expect(sim.total).toBe(363);
    expect(sim.omitidos).toEqual([
      expect.objectContaining({
        milestoneId: vD.id,
        codigo: 'IMPORTE_SUPERA_MAXIMO',
      }),
    ]);
    // Tres días antes, las facturas (emitidas hace dos) aún no existían.
    const previa = await ad()
      .get(
        `/treasury/liquidacion-automatica/reglas/${r.id}/simulacion?fecha=${dia(-3)}`,
      )
      .expect(200);
    expect(previa.body.seleccionados).toEqual([]);
    expect(previa.body.omitidos).toEqual([]);
    const futura = await ad()
      .get(
        `/treasury/liquidacion-automatica/reglas/${r.id}/simulacion?fecha=${dia(1)}`,
      )
      .expect(422);
    expect(futura.body.errorCode).toBe('LIQ_AUTO_FECHA_FUTURA');

    const clave = randomUUID();
    const ej = await ad()
      .post(`/treasury/liquidacion-automatica/reglas/${r.id}/ejecutar`)
      .set('Idempotency-Key', clave)
      .send({ fecha: HOY })
      .expect(201);
    expect(ej.body).toMatchObject({
      estado: 'con_omisiones',
      liquidadas: 2,
      omitidas: 1,
      importeTotal: 363,
    });
    const replay = await ad()
      .post(`/treasury/liquidacion-automatica/reglas/${r.id}/ejecutar`)
      .set('Idempotency-Key', clave)
      .send({ fecha: HOY })
      .expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(ej.body.id);
    const otraVez = await ad()
      .post(`/treasury/liquidacion-automatica/reglas/${r.id}/ejecutar`)
      .send({ fecha: HOY })
      .expect(409);
    expect(otraVez.body).toMatchObject({
      errorCode: 'LIQ_AUTO_YA_EJECUTADA',
      ejecucionId: ej.body.id,
    });

    // Cada vencimiento, una sola liquidación; las facturas quedan cobradas.
    for (const v of [vA, vB]) {
      const det = (await api().get(`/treasury/milestones/${v.id}`).expect(200))
        .body;
      expect(det.status).toBe('pagado');
      expect(det.settlements).toHaveLength(1);
      expect(det.settlements[0].reference).toBe(
        `LIQ-AUTO ${ej.body.id.slice(0, 8)}`,
      );
    }
    expect((await api().get(`/invoices/${a.id}`).expect(200)).body.status).toBe(
      'pagada',
    );
    const detD = (await api().get(`/treasury/milestones/${vD.id}`).expect(200))
      .body;
    expect(detD.settlements).toHaveLength(0);

    // If-Match en la regla: obligatorio, versión antigua 409, actual 200.
    const url = `/treasury/liquidacion-automatica/reglas/${r.id}`;
    await api().patch(url).send({ activa: false }).expect(428);
    await api()
      .patch(url)
      .set('If-Match', ifMatch(9))
      .send({ activa: false })
      .expect(409);
    const off = await api()
      .patch(url)
      .set('If-Match', ifMatch(1))
      .send({ activa: false })
      .expect(200);
    expect(off.body).toMatchObject({ activa: false, version: 2 });
    const inactiva = await ad()
      .post(`${url}/ejecutar`)
      .send({ fecha: dia(-1) })
      .expect(409);
    expect(inactiva.body.errorCode).toBe('LIQ_AUTO_REGLA_INACTIVA');

    // Período cerrado: no se reserva la ejecución ni se liquida nada.
    const cerrada = new Date();
    cerrada.setUTCDate(1);
    cerrada.setUTCMonth(cerrada.getUTCMonth() - 2);
    const fechaCerrada = cerrada.toISOString().slice(0, 10);
    await api()
      .post(
        `/contabilidad/periodos/${cerrada.getUTCFullYear()}/${cerrada.getUTCMonth() + 1}/cerrar`,
      )
      .expect(200);
    const r2 = (
      await api()
        .post('/treasury/liquidacion-automatica/reglas')
        .send({ ...regla, nombre: 'Cobros sin límite', importeMaximo: null })
        .expect(201)
    ).body;
    const closed = await ad()
      .post(`/treasury/liquidacion-automatica/reglas/${r2.id}/ejecutar`)
      .send({ fecha: fechaCerrada })
      .expect(409);
    expect(closed.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect(
      (
        await ad()
          .get(`/treasury/liquidacion-automatica/ejecuciones?reglaId=${r2.id}`)
          .expect(200)
      ).body,
    ).toEqual([]);

    const traza = await auditoria(
      api,
      'ejecucion_liquidacion_auto',
      ej.body.id,
    );
    expect(
      traza.some(
        (t) =>
          t.oldData?.estado === 'en_curso' &&
          t.newData?.estado === 'con_omisiones',
      ),
    ).toBe(true);
    const trazaRegla = await auditoria(api, 'regla_liquidacion_auto', r.id);
    expect(
      trazaRegla.some(
        (t) => t.oldData?.activa === true && t.newData?.activa === false,
      ),
    ).toBe(true);
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('concurrencia: dos ejecuciones simultáneas liquidan una vez y dos registros simultáneos encadenan sin huecos; el rol obra no accede', async () => {
    const { admin, api, cliente } = await inicio();
    const cuenta = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: 'Cuenta 2' })
        .expect(201)
    ).body;
    const f = await venta(api, cliente.id, { base: 50, dueDate: dia(-3) });
    const r = (
      await api()
        .post('/treasury/liquidacion-automatica/reglas')
        .send({ nombre: 'Todo', direccion: 'cobro', bankAccountId: cuenta.id })
        .expect(201)
    ).body;
    const ejecutar = () =>
      api()
        .post(`/treasury/liquidacion-automatica/reglas/${r.id}/ejecutar`)
        .send({ fecha: HOY });
    const [x, y] = await Promise.all([ejecutar(), ejecutar()]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const venc = (
      await api().get('/treasury/milestones?direction=cobro').expect(200)
    ).body as { id: string; invoiceId: string }[];
    const m = venc.find((v) => v.invoiceId === f.id)!;
    const det = (await api().get(`/treasury/milestones/${m.id}`).expect(200))
      .body;
    expect(det.settlements).toHaveLength(1);

    const g1 = await venta(api, cliente.id);
    const g2 = await venta(api, cliente.id);
    const [p, q] = await Promise.all([
      api()
        .post('/registros-fiscales')
        .send({ invoiceId: g1.id, sistema: 'verifactu' }),
      api()
        .post('/registros-fiscales')
        .send({ invoiceId: g2.id, sistema: 'verifactu' }),
    ]);
    expect([p.status, q.status]).toEqual([201, 201]);
    expect([p.body.secuencia, q.body.secuencia].sort()).toEqual([1, 2]);
    expect(
      (await api().get('/registros-fiscales/verificar').expect(200)).body
        .integra,
    ).toBe(true);

    const obra = await createProject(app, admin.accessToken);
    const obraUser = await createObraUser(app, admin.accessToken, [obra.id]);
    const ob = () => authed(app, obraUser.tokens.accessToken);
    await ob().get('/treasury/liquidacion-automatica/reglas').expect(403);
    await ob().get('/registros-fiscales/verificar').expect(403);
    expect((await ob().get('/registros-fiscales').expect(200)).body).toEqual(
      [],
    );
    await ob()
      .post('/registros-fiscales')
      .send({ invoiceId: g1.id, sistema: 'sii' })
      .expect(403);
  });
});
