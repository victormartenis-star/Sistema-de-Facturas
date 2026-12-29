import { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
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

/**
 * Fase 17 (GRC extendido): alta de pedidos auditada con su creador y
 * segregación creador–aprobador según la política; aprobación multinivel con
 * notificaciones dirigidas en remesas SEPA de transferencias (puerta al
 * remitir) y en propuestas de liberación de retenciones (puerta al ejecutar).
 */
describe('Fase 17: SoD en pedidos y aprobación multinivel de remesas y retenciones (integración)', () => {
  let app: INestApplication;
  type Persona = { token: string; id: string };
  let A: Persona; // admin (registro)
  let G1: Persona; // gerente
  let D1: Persona; // administración: crea
  let D2: Persona; // administración: decide nivel 1

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  const persona = (t: {
    accessToken: string;
    user: { id: string };
  }): Persona => ({ token: t.accessToken, id: t.user.id });

  beforeEach(async () => {
    await resetTestDb();
    A = persona(await registerUser(app));
    G1 = persona(await createUserWithRole(app, A.token, 'gerente'));
    D1 = persona(await createUserWithRole(app, A.token, 'administracion'));
    D2 = persona(await createUserWithRole(app, A.token, 'administracion'));
  });

  const como = (p: Persona) => authed(app, p.token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const hoy = hoyMadrid();
  const avisos = async (p: Persona) =>
    (
      (await como(p).get('/alerts/notifications').expect(200)).body as {
        type: string;
        title: string;
      }[]
    ).filter((n) => n.type === 'aprobacion');
  const auditoria = async (entityType: string, entityId: string) =>
    (
      await como(A)
        .get(`/audit?entityType=${entityType}&entityId=${entityId}&limit=200`)
        .expect(200)
    ).body as {
      action: string;
      userId: string | null;
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
  const integra = async () =>
    (await como(A).get('/audit/verify-integrity').expect(200)).body.integra;
  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };

  it('pedido: alta auditada con creador, SoD creador–aprobador bloqueante y aviso dirigido sin el creador', async () => {
    const obra = await createProject(app, A.token, { code: `OB-${u()}` });
    const prov = await createContact(app, A.token, {
      kind: 'proveedor',
      legalName: `Áridos ${u()} SL`,
    });
    const po = (
      await como(D1)
        .post('/purchase-orders')
        .send({
          projectId: obra.id,
          contactId: prov.id,
          orderDate: '2026-11-01',
          description: 'Zahorra',
          amount: 5000,
        })
        .expect(201)
    ).body;

    // El alta queda en la cadena con su creador.
    const alta = (await auditoria('purchase_order', po.id)).find(
      (e) => e.action === 'create',
    );
    expect(alta).toMatchObject({ userId: D1.id });
    expect(alta!.newData).toMatchObject({ orderNumber: po.orderNumber });

    await como(A)
      .post('/aprobaciones/reglas')
      .set('Idempotency-Key', `r-${u()}`)
      .send({
        nombre: 'Pedidos',
        operacion: 'pedido_compra',
        importeMinimo: 1000,
        rolRequerido: 'administracion',
      })
      .expect(201);
    await como(A)
      .put('/grc/sod/politicas/creador_aprueba')
      .send({ modo: 'bloquear' })
      .expect(200);

    // Solicita D2: el aviso va a quien puede decidir, sin el creador (bloqueado) ni D2.
    const s = (
      await como(D2)
        .post('/aprobaciones/solicitudes')
        .set('Idempotency-Key', `s-${u()}`)
        .send({ operacion: 'pedido_compra', entidadId: po.id })
        .expect(201)
    ).body;
    const titulo = `Aprobación pendiente (nivel 1/1): ${po.orderNumber}`;
    expect((await avisos(G1)).map((n) => n.title)).toContain(titulo);
    expect((await avisos(D1)).map((n) => n.title)).not.toContain(titulo);
    expect((await avisos(D2)).map((n) => n.title)).not.toContain(titulo);

    // El creador ve el bloqueo y no puede decidir.
    const vista = (
      await como(D1)
        .get(`/aprobaciones/solicitudes?entidadId=${po.id}`)
        .expect(200)
    ).body[0];
    expect(vista).toMatchObject({ puedoDecidir: false });
    expect(vista.avisoSod).toContain('Bloqueado');
    const bloqueo = await como(D1)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .set('If-Match', `"${s.version}"`)
      .send({ justificacionSod: 'Soy la única persona disponible' });
    expect(bloqueo.status).toBe(403);
    expect(bloqueo.body.errorCode).toBe('SOD_CONFLICT');
    expect(bloqueo.body.conflictos).toEqual([
      { conflicto: 'creador_aprueba', modo: 'bloquear' },
    ]);
    rfc7807(bloqueo);
    expect(
      (await auditoria('sod_event', po.id)).some(
        (e) => e.newData?.resultado === 'bloqueado',
      ),
    ).toBe(true);

    // Política «auditar» (flujo legítimo): decide G1 sin conflicto.
    const ok = (
      await como(G1)
        .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
        .set('If-Match', `"${s.version}"`)
        .send({ comentario: 'Conforme' })
        .expect(200)
    ).body;
    expect(ok.estado).toBe('aprobada');

    // Modificar el importe queda auditado antes/después e invalida la aprobación.
    await como(D1)
      .patch(`/purchase-orders/${po.id}`)
      .set('If-Match', `"${po.version}"`)
      .send({ amount: 7000 })
      .expect(200);
    const cambio = (await auditoria('purchase_order', po.id)).find(
      (e) => e.action === 'update' && e.newData?.cambios,
    );
    expect(cambio!.newData!.cambios).toEqual([
      { campo: 'amount', antes: '5000.00', despues: '7000.00' },
    ]);
    const estado = (
      await como(D1)
        .get(`/aprobaciones/estado?operacion=pedido_compra&entidadId=${po.id}`)
        .expect(200)
    ).body;
    expect(estado.solicitud.estado).toBe('invalidada');
    expect(await integra()).toBe(true);
  });

  it('remesa de transferencias: solicitud automática al generar, dos niveles, puerta al remitir y anulación que invalida', async () => {
    const IBAN_EMPRESA = 'ES9121000418450200051332';
    const IBAN_TERCERO = 'ES7921000813610123456789';
    const obra = await createProject(app, A.token);
    const prov = await createContact(app, A.token, {
      kind: 'proveedor',
      legalName: 'Hormigones del Sur SL',
      iban: IBAN_TERCERO,
    });
    const cuenta = (
      await como(A)
        .post('/treasury/cuentas')
        .send({ name: `Banco ${u()}`, iban: IBAN_EMPRESA, bic: 'caixesbbxxx' })
        .expect(201)
    ).body;
    const compra = async (base: number) => {
      const p = (
        await como(A)
          .post('/compras/pedidos')
          .send({
            projectId: obra.id,
            contactId: prov.id,
            fecha: '2026-11-02',
            descripcion: 'Servicio',
            lineas: [
              {
                tipo: 'servicio',
                descripcion: 'Servicio',
                cantidad: 1,
                precioUnitario: base,
              },
            ],
          })
          .expect(201)
      ).body;
      const f = (
        await como(A)
          .post(`/compras/pedidos/${p.id}/factura`)
          .send({
            invoiceNumber: `FC-${u()}`,
            issueDate: '2026-11-03',
            lineas: [
              { lineaId: p.lineas[0].id, cantidad: 1, precioUnitario: base },
            ],
          })
          .expect(201)
      ).body;
      await como(A).post(`/invoices/${f.factura.id}/aprobar`).expect(201);
      const lista = (await como(A).get('/treasury/milestones').expect(200))
        .body as { id: string; invoiceId: string; kind: string }[];
      return lista.find(
        (m) => m.invoiceId === f.factura.id && m.kind === 'ordinario',
      )!.id;
    };
    const v1 = await compra(1000);
    const v2 = await compra(800);

    await como(A)
      .post('/aprobaciones/reglas')
      .set('Idempotency-Key', `r-${u()}`)
      .send({
        nombre: 'Remesas de pagos',
        operacion: 'remesa_sepa',
        importeMinimo: 500,
        rolRequerido: 'gerente',
        niveles: [
          { importeMinimo: 0, rolRequerido: 'administracion' },
          { importeMinimo: 1000, rolRequerido: 'gerente' },
        ],
      })
      .expect(201);

    const remesa = async (vencimientoId: string) => {
      const r = (
        await como(D1)
          .post('/tesoreria/remesas')
          .set('Idempotency-Key', `rem-${u()}`)
          .send({
            tipo: 'transferencia',
            bankAccountId: cuenta.id,
            fechaEjecucion: hoy,
            vencimientoIds: [vencimientoId],
          })
          .expect(201)
      ).body;
      return (
        await como(D1)
          .post(`/tesoreria/remesas/${r.id}/generar`)
          .set('Idempotency-Key', `gen-${u()}`)
          .set('If-Match', `"${r.version}"`)
          .expect(200)
      ).body as { id: string; numero: string; total: number; version: number };
    };
    const gen = await remesa(v1);
    expect(gen.total).toBe(1210);

    // La solicitud se abrió sola (la pidió quien generó), con dos niveles.
    const estado = (
      await como(D1)
        .get(`/aprobaciones/estado?operacion=remesa_sepa&entidadId=${gen.id}`)
        .expect(200)
    ).body;
    expect(estado.solicitud).toMatchObject({
      estado: 'pendiente',
      solicitadaPor: D1.id,
      nivelActual: 1,
      totalNiveles: 2,
      importe: 1210,
    });
    const s = estado.solicitud;
    const titulo1 = `Aprobación pendiente (nivel 1/2): ${gen.numero}`;
    expect((await avisos(D2)).map((n) => n.title)).toContain(titulo1);
    expect((await avisos(D1)).map((n) => n.title)).not.toContain(titulo1);

    // Puerta al remitir: pendiente.
    const pendiente = await como(D1)
      .post(`/tesoreria/remesas/${gen.id}/remitir`)
      .set('Idempotency-Key', `remi-${u()}`)
      .set('If-Match', `"${gen.version}"`)
      .send({ fecha: hoy });
    expect(pendiente.status).toBe(409);
    expect(pendiente.body.errorCode).toBe('APPROVAL_PENDING');
    rfc7807(pendiente);
    expect(
      (await auditoria('approval_gate', gen.id)).some(
        (e) => e.newData?.errorCode === 'APPROVAL_PENDING',
      ),
    ).toBe(true);

    // Quien solicitó no decide; D2 firma el nivel 1 y G1 el 2.
    const propia = await como(D1)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .send({});
    expect(propia.status).toBe(403);
    expect(propia.body.errorCode).toBe('SELF_APPROVAL_FORBIDDEN');
    const n1 = (
      await como(D2)
        .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
        .set('If-Match', `"${s.version}"`)
        .send({})
        .expect(200)
    ).body;
    expect(n1).toMatchObject({ estado: 'pendiente', nivelActual: 2 });
    expect((await avisos(G1)).map((n) => n.title)).toContain(
      `Aprobación pendiente (nivel 2/2): ${gen.numero}`,
    );
    const otraVez = await como(D2)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .send({});
    expect(otraVez.status).toBe(403);
    const fin = (
      await como(G1)
        .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
        .set('If-Match', `"${n1.version}"`)
        .send({ comentario: 'Pagar' })
        .expect(200)
    ).body;
    expect(fin.estado).toBe('aprobada');
    expect((await avisos(D1)).map((n) => n.title)).toContain(
      `Aprobación aprobada: ${gen.numero}`,
    );

    // Aprobada: se remite (idempotente con la misma clave).
    const clave = `remi-${u()}`;
    const remitida = (
      await como(D1)
        .post(`/tesoreria/remesas/${gen.id}/remitir`)
        .set('Idempotency-Key', clave)
        .set('If-Match', `"${gen.version}"`)
        .send({ fecha: hoy })
        .expect(200)
    ).body;
    expect(remitida.estado).toBe('remitida');
    const repetida = await como(D1)
      .post(`/tesoreria/remesas/${gen.id}/remitir`)
      .set('Idempotency-Key', clave)
      .set('If-Match', `"${gen.version}"`)
      .send({ fecha: hoy })
      .expect(200);
    expect(repetida.body.version).toBe(remitida.version);

    // Otra remesa bajo umbral de dos niveles (968 €): un nivel; anularla invalida su solicitud.
    const gen2 = await remesa(v2);
    const s2 = (
      await como(D1)
        .get(`/aprobaciones/estado?operacion=remesa_sepa&entidadId=${gen2.id}`)
        .expect(200)
    ).body.solicitud;
    expect(s2).toMatchObject({ estado: 'pendiente', totalNiveles: 1 });
    await como(D1)
      .post(`/tesoreria/remesas/${gen2.id}/anular`)
      .set('Idempotency-Key', `an-${u()}`)
      .set('If-Match', `"${gen2.version}"`)
      .send({ motivo: 'Proveedor cambia de banco' })
      .expect(200);
    const tras = (
      await como(D1)
        .get(`/aprobaciones/solicitudes?entidadId=${gen2.id}`)
        .expect(200)
    ).body[0];
    expect(tras.estado).toBe('invalidada');
    expect(tras.motivoDecision).toContain('Remesa anulada');

    // Un usuario de obra no ve las solicitudes de remesas (son de empresa).
    const jefe = await createObraUser(app, A.token, [obra.id]);
    const deObra = (
      await authed(app, jefe.tokens.accessToken)
        .get('/aprobaciones/solicitudes')
        .expect(200)
    ).body as { operacion: string }[];
    expect(deObra.some((x) => x.operacion === 'remesa_sepa')).toBe(false);
    expect(await integra()).toBe(true);
  });

  it('liberación de retenciones: sobre umbral se propone, se aprueba y se ejecuta; anulación, caducidad y acceso por obra', async () => {
    const obra = await createProject(app, A.token);
    const otra = await createProject(app, A.token);
    const cli = await createContact(app, A.token, {
      kind: 'cliente',
      legalName: 'Promotora Levante SA',
    });
    const fv = (
      await como(A)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cli.id,
          invoiceNumber: `FV-${u()}`,
          issueDate: '2026-11-02',
          dueDate: '2026-12-02',
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Certificación',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await como(A).post(`/invoices/${fv.id}/aprobar`).expect(201);
    const ret = (
      await como(A)
        .get(`/project-system/obras/${obra.id}/retenciones`)
        .expect(200)
    ).body.retenciones.find((r: { lado: string }) => r.lado === 'cobro');
    expect(ret.pendiente).toBe(50);

    await como(A)
      .post('/aprobaciones/reglas')
      .set('Idempotency-Key', `r-${u()}`)
      .send({
        nombre: 'Liberaciones',
        operacion: 'liberacion_retencion',
        importeMinimo: 10,
        rolRequerido: 'gerente',
      })
      .expect(201);
    const cuerpo = {
      tipo: 'hito',
      fecha: hoy,
      vencimientoIds: [ret.vencimientoId],
      motivo: 'Recepción provisional de la obra',
    };

    // Directa: alcanza el umbral → debe proponerse.
    const directa = await como(D1)
      .post(`/project-system/obras/${obra.id}/liberaciones`)
      .set('Idempotency-Key', `lib-${u()}`)
      .send(cuerpo);
    expect(directa.status).toBe(409);
    expect(directa.body.errorCode).toBe('PS_RELEASE_APPROVAL_REQUIRED');
    rfc7807(directa);

    const proponer = (clave = `p-${u()}`) =>
      como(D1)
        .post(`/project-system/obras/${obra.id}/liberaciones/propuestas`)
        .set('Idempotency-Key', clave)
        .send(cuerpo);
    const p1 = (await proponer().expect(201)).body;
    expect(p1).toMatchObject({
      estado: 'pendiente',
      importe: 50,
      lado: 'cobro',
      creadaPor: D1.id,
      liberacionId: null,
    });
    // Una segunda propuesta sobre la misma retención se rechaza.
    const doble = await proponer();
    expect(doble.status).toBe(409);
    expect(doble.body.errorCode).toBe('PS_RETENTION_ALREADY_RELEASED');
    // Anular la propuesta invalida su solicitud viva.
    await como(D1)
      .post(`/project-system/liberaciones/propuestas/${p1.id}/anular`)
      .set('Idempotency-Key', `an-${u()}`)
      .set('If-Match', `"${p1.version}"`)
      .send({ motivo: 'Falta el acta' })
      .expect(200);
    expect(
      (
        await como(A)
          .get(`/aprobaciones/solicitudes?entidadId=${p1.id}`)
          .expect(200)
      ).body[0].estado,
    ).toBe('invalidada');

    const clave = `p-${u()}`;
    const p2 = (await proponer(clave).expect(201)).body;
    expect((await proponer(clave).expect(201)).body.id).toBe(p2.id);
    const s = (
      await como(A)
        .get(
          `/aprobaciones/estado?operacion=liberacion_retencion&entidadId=${p2.id}`,
        )
        .expect(200)
    ).body.solicitud;
    expect(s).toMatchObject({ estado: 'pendiente', solicitadaPor: D1.id });
    expect((await avisos(G1)).map((n) => n.title)).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          `Aprobación pendiente (nivel 1/1): ${obra.code}`,
        ),
      ]),
    );
    expect(
      (await avisos(D1)).some((n) => n.title.includes('Aprobación pendiente')),
    ).toBe(false);

    // Acceso por obra: el jefe de otra obra no la ve; el de esta lee pero no ejecuta.
    const ajeno = await createObraUser(app, A.token, [otra.id]);
    await authed(app, ajeno.tokens.accessToken)
      .get(`/project-system/obras/${obra.id}/liberaciones/propuestas`)
      .expect(404);
    const jefe = await createObraUser(app, A.token, [obra.id]);
    const lista = (
      await authed(app, jefe.tokens.accessToken)
        .get(`/project-system/obras/${obra.id}/liberaciones/propuestas`)
        .expect(200)
    ).body;
    expect(lista.map((x: { id: string }) => x.id)).toContain(p2.id);
    await authed(app, jefe.tokens.accessToken)
      .post(`/project-system/liberaciones/propuestas/${p2.id}/ejecutar`)
      .set('Idempotency-Key', `ej-${u()}`)
      .expect(403);

    // Sin aprobar: la puerta lo impide.
    const sinAprobar = await como(D1)
      .post(`/project-system/liberaciones/propuestas/${p2.id}/ejecutar`)
      .set('Idempotency-Key', `ej-${u()}`)
      .set('If-Match', `"${p2.version}"`);
    expect(sinAprobar.status).toBe(409);
    expect(sinAprobar.body.errorCode).toBe('APPROVAL_PENDING');
    const propia = await como(D1)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .send({});
    // D1 (administración) ni siquiera tiene el nivel: el rol se comprueba antes que la SoD.
    expect(propia.status).toBe(403);
    expect(propia.body.errorCode).toBe('APPROVAL_ROLE_INSUFFICIENT');
    await como(G1)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .set('If-Match', `"${s.version}"`)
      .send({ comentario: 'Acta firmada' })
      .expect(200);

    // Concurrencia: versión vieja rechazada; la buena ejecuta.
    const vieja = await como(D1)
      .post(`/project-system/liberaciones/propuestas/${p2.id}/ejecutar`)
      .set('Idempotency-Key', `ej-${u()}`)
      .set('If-Match', `"${p2.version + 5}"`);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const hecha = (
      await como(D1)
        .post(`/project-system/liberaciones/propuestas/${p2.id}/ejecutar`)
        .set('Idempotency-Key', `ej-${u()}`)
        .set('If-Match', `"${p2.version}"`)
        .expect(200)
    ).body;
    expect(hecha).toMatchObject({
      estado: 'ejecutada',
      liberacionId: expect.any(String),
      version: p2.version + 1,
    });
    const otraVez = await como(D1)
      .post(`/project-system/liberaciones/propuestas/${p2.id}/ejecutar`)
      .set('Idempotency-Key', `ej-${u()}`);
    expect(otraVez.status).toBe(409);
    expect(otraVez.body.errorCode).toBe('PS_PROPOSAL_NOT_PENDING');

    // La retención queda liberada a hoy por la liberación creada.
    const tras = (
      await como(A)
        .get(`/project-system/obras/${obra.id}/retenciones`)
        .expect(200)
    ).body.retenciones.find(
      (r: { vencimientoId: string }) => r.vencimientoId === ret.vencimientoId,
    );
    expect(tras.vencimiento).toBe(hoy);
    expect(tras.liberacion).toMatchObject({
      id: hecha.liberacionId,
      tipo: 'hito',
    });

    // Auditoría: alta y ejecución de la propuesta con antes/después.
    const traza = await auditoria('retention_release_proposal', p2.id);
    expect(traza.find((e) => e.action === 'create')).toMatchObject({
      userId: D1.id,
    });
    expect(traza.find((e) => e.newData?.status === 'ejecutada')).toMatchObject({
      oldData: { status: 'pendiente', releaseId: null },
      newData: { releaseId: hecha.liberacionId },
    });
    expect(await integra()).toBe(true);
  });

  it('propuesta caducada: si el importe cambia tras aprobarse no se ejecuta', async () => {
    const obra = await createProject(app, A.token);
    const cli = await createContact(app, A.token, {
      kind: 'cliente',
      legalName: 'Inversiones Turia SA',
    });
    const fv = (
      await como(A)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cli.id,
          invoiceNumber: `FV-${u()}`,
          issueDate: '2026-11-02',
          dueDate: '2026-12-02',
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Certificación',
              baseAmount: 2000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await como(A).post(`/invoices/${fv.id}/aprobar`).expect(201);
    const ret = (
      await como(A)
        .get(`/project-system/obras/${obra.id}/retenciones`)
        .expect(200)
    ).body.retenciones.find((r: { lado: string }) => r.lado === 'cobro');
    await como(A)
      .post('/aprobaciones/reglas')
      .set('Idempotency-Key', `r-${u()}`)
      .send({
        nombre: 'Liberaciones',
        operacion: 'liberacion_retencion',
        importeMinimo: 10,
        rolRequerido: 'gerente',
      })
      .expect(201);
    const p = (
      await como(D1)
        .post(`/project-system/obras/${obra.id}/liberaciones/propuestas`)
        .set('Idempotency-Key', `p-${u()}`)
        .send({
          tipo: 'hito',
          fecha: hoy,
          vencimientoIds: [ret.vencimientoId],
          motivo: 'Recepción provisional',
        })
        .expect(201)
    ).body;
    expect(p.importe).toBe(100);
    const s = (
      await como(A)
        .get(`/aprobaciones/solicitudes?entidadId=${p.id}`)
        .expect(200)
    ).body[0];
    await como(G1)
      .post(`/aprobaciones/solicitudes/${s.id}/aprobar`)
      .send({})
      .expect(200);
    // Se cobra parte de la retención: el plan de hoy ya no es lo aprobado.
    await como(A)
      .post(`/treasury/milestones/${ret.vencimientoId}/liquidaciones`)
      .send({ importe: 30, fecha: hoy })
      .expect(201);
    const caducada = await como(D1)
      .post(`/project-system/liberaciones/propuestas/${p.id}/ejecutar`)
      .set('Idempotency-Key', `ej-${u()}`)
      .set('If-Match', `"${p.version}"`);
    expect(caducada.status).toBe(409);
    expect(caducada.body.errorCode).toBe('PS_PROPOSAL_STALE');
    expect(caducada.body).toMatchObject({ aprobado: 100, actual: 70 });
    rfc7807(caducada);
  });
});
