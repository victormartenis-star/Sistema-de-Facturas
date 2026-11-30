import { INestApplication } from '@nestjs/common';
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
 * Fase 13, Compras avanzadas:
 *  - Hoja de entrada de servicios (SES): registro por el jefe de obra,
 *    aceptación/rechazo por administración con segregación, facturación
 *    limitada a lo aceptado y líneas de servicio directas intactas.
 *  - Anulación trazable de recepciones: reversión de almacén con lotes,
 *    contra-asiento con período cerrado, bloqueo si ya está facturada o el
 *    material se movió, estado del pedido recalculado y comprometido exacto.
 */
describe('Compras avanzadas: hojas de servicio y anulación de recepciones (integración)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    token = (await registerUser(app)).accessToken;
  });

  const api = () => authed(app, token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const comprometido = async (projectId: string) =>
    (await api().get(`/projects/${projectId}/margenes`).expect(200)).body.obra
      .comprometidoDesglose.pedidos as number;

  it('SES: conformidad segregada, factura limitada a lo aceptado y servicio directo intacto', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Subcontratas S SL',
    });
    const po = (
      await api()
        .post('/compras/pedidos')
        .set('Idempotency-Key', `po-${u()}`)
        .send({
          projectId: obra.id,
          contactId: prov.id,
          fecha: '2026-11-02',
          descripcion: 'Servicios de obra',
          lineas: [
            {
              tipo: 'servicio',
              descripcion: 'Topografía (horas)',
              unidad: 'h',
              cantidad: 10,
              precioUnitario: 100,
              exigeConformidad: true,
            },
            {
              tipo: 'servicio',
              descripcion: 'Bombeo directo',
              cantidad: 1,
              precioUnitario: 500,
            },
            {
              tipo: 'subcontrata',
              descripcion: 'Impermeabilización',
              cantidad: 1,
              precioUnitario: 2000,
              exigeConformidad: true,
            },
          ],
        })
        .expect(201)
    ).body;
    const [lTopo, lBombeo, lImper] = po.lineas;
    expect(lTopo).toMatchObject({
      exigeConformidad: true,
      exigeRecepcion: true,
      conformidadPendiente: '0',
    });
    expect(lBombeo).toMatchObject({
      exigeConformidad: false,
      exigeRecepcion: false,
    });
    // Material con conformidad: regla pura → 422.
    const mal = await api()
      .post('/compras/pedidos')
      .send({
        projectId: obra.id,
        contactId: prov.id,
        fecha: '2026-11-02',
        descripcion: 'x',
        lineas: [
          {
            tipo: 'material',
            descripcion: 'x',
            cantidad: 1,
            precioUnitario: 1,
            exigeConformidad: true,
          },
        ],
      });
    expect(mal.status).toBe(422);
    expect(mal.body.errorCode).toBe('P2P_LINE_INVALID');

    const comprometidoInicial = await comprometido(obra.id);
    expect(comprometidoInicial).toBe(3500);

    // El jefe de obra registra; la línea con conformidad no admite recepción.
    const jefe = await createObraUser(app, token, [obra.id]);
    const jefeApi = () => authed(app, jefe.tokens.accessToken);
    const recep = await jefeApi()
      .post(`/compras/pedidos/${po.id}/recepciones`)
      .send({
        fecha: '2026-11-05',
        albaranNumero: `ALB-${u()}`,
        lineas: [{ lineaId: lTopo.id, cantidad: 1 }],
      });
    expect(recep.status).toBe(422);
    expect(recep.body.errorCode).toBe('P2P_LINE_REQUIRES_SERVICE_ENTRY');
    expect(recep.headers['content-type']).toContain('application/problem+json');
    expect(recep.headers['x-request-id']).toEqual(expect.any(String));

    const claveSes = `ses-${u()}`;
    const ses = (
      await jefeApi()
        .post(`/compras/pedidos/${po.id}/hojas-servicio`)
        .set('Idempotency-Key', claveSes)
        .send({
          fecha: '2026-11-10',
          periodoDesde: '2026-11-02',
          periodoHasta: '2026-11-09',
          descripcion: 'Primera semana',
          lineas: [
            { lineaId: lTopo.id, cantidad: 4 },
            { lineaId: lImper.id, cantidad: 0.5 },
          ],
        })
        .expect(201)
    ).body;
    expect(ses).toMatchObject({
      estado: 'pendiente',
      importe: 1400,
      pedidoId: po.id,
      registradaPor: jefe.id,
    });
    expect(ses.numero).toMatch(/-HES-001$/);
    // Reintento con la misma clave: misma respuesta, sin hoja duplicada.
    const replay = await jefeApi()
      .post(`/compras/pedidos/${po.id}/hojas-servicio`)
      .set('Idempotency-Key', claveSes)
      .send({
        fecha: '2026-11-10',
        periodoDesde: '2026-11-02',
        periodoHasta: '2026-11-09',
        descripcion: 'Primera semana',
        lineas: [
          { lineaId: lTopo.id, cantidad: 4 },
          { lineaId: lImper.id, cantidad: 0.5 },
        ],
      })
      .expect(201);
    expect(replay.body.id).toBe(ses.id);

    // Reglas: línea directa, exceso sobre pedido (aceptado + pendiente).
    const directa = await jefeApi()
      .post(`/compras/pedidos/${po.id}/hojas-servicio`)
      .send({
        fecha: '2026-11-10',
        lineas: [{ lineaId: lBombeo.id, cantidad: 1 }],
      });
    expect(directa.body.errorCode).toBe('P2P_LINE_NOT_SERVICE_ENTRY');
    const exceso = await jefeApi()
      .post(`/compras/pedidos/${po.id}/hojas-servicio`)
      .send({
        fecha: '2026-11-10',
        lineas: [{ lineaId: lTopo.id, cantidad: 7 }],
      });
    expect(exceso.status).toBe(422);
    expect(exceso.body.errorCode).toBe('P2P_SES_EXCEEDS_ORDER');
    const futura = await jefeApi()
      .post(`/compras/pedidos/${po.id}/hojas-servicio`)
      .send({
        fecha: '2099-01-01',
        lineas: [{ lineaId: lTopo.id, cantidad: 1 }],
      });
    expect(futura.body.errorCode).toBe('P2P_SES_INVALID');

    // Sin conformidad, la factura de lo pendiente no se aprueba.
    const fTopo = (
      await api()
        .post(`/compras/pedidos/${po.id}/factura`)
        .set('Idempotency-Key', `f-${u()}`)
        .send({
          invoiceNumber: `FT-${u()}`,
          issueDate: '2026-11-12',
          lineas: [{ lineaId: lTopo.id, cantidad: 4, precioUnitario: 100 }],
        })
        .expect(201)
    ).body;
    expect(fTopo.cuadre.lineas[0].motivos[0].codigo).toBe(
      'P2P_MATCH_NOT_RECEIVED',
    );
    const bloqueada = await api().post(`/invoices/${fTopo.factura.id}/aprobar`);
    expect(bloqueada.status).toBe(409);
    expect(bloqueada.body.errorCode).toBe('P2P_MATCH_BLOCKED');

    // La línea de servicio directa sigue facturándose contra el pedido.
    const fBombeo = (
      await api()
        .post(`/compras/pedidos/${po.id}/factura`)
        .send({
          invoiceNumber: `FB-${u()}`,
          issueDate: '2026-11-12',
          lineas: [{ lineaId: lBombeo.id, cantidad: 1, precioUnitario: 500 }],
        })
        .expect(201)
    ).body;
    expect(fBombeo.cuadre.bloqueada).toBe(false);
    await api().post(`/invoices/${fBombeo.factura.id}/aprobar`).expect(201);

    // Aceptar: el jefe no tiene rol; quien registra no acepta (SoD).
    await jefeApi()
      .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
      .expect(403);
    const propia = (
      await api()
        .post(`/compras/pedidos/${po.id}/hojas-servicio`)
        .send({
          fecha: '2026-11-11',
          lineas: [{ lineaId: lTopo.id, cantidad: 1 }],
        })
        .expect(201)
    ).body;
    const sod = await api()
      .post(`/compras/hojas-servicio/${propia.id}/aceptar`)
      .set('If-Match', `"${propia.version}"`);
    expect(sod.status).toBe(403);
    expect(sod.body.errorCode).toBe('P2P_SES_SOD_SELF_ACCEPTANCE');

    const gerente = await createUserWithRole(app, token, 'gerente');
    const gerApi = () => authed(app, gerente.accessToken);
    const vieja = await gerApi()
      .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
      .set('If-Match', `"${ses.version + 5}"`);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const claveAcept = `acc-${u()}`;
    const aceptada = (
      await gerApi()
        .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
        .set('If-Match', `"${ses.version}"`)
        .set('Idempotency-Key', claveAcept)
        .expect(200)
    ).body;
    expect(aceptada).toMatchObject({ estado: 'aceptada', version: 2 });
    expect(aceptada.aceptadaEn).toEqual(expect.any(String));
    const repAcept = await gerApi()
      .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
      .set('If-Match', `"${ses.version}"`)
      .set('Idempotency-Key', claveAcept)
      .expect(200);
    expect(repAcept.body.version).toBe(2);
    const otraVez = await gerApi().post(
      `/compras/hojas-servicio/${ses.id}/aceptar`,
    );
    expect(otraVez.status).toBe(409);
    expect(otraVez.body.errorCode).toBe('P2P_SES_NOT_PENDING');

    // Rechazo con motivo de la hoja propia del admin (el gerente sí puede).
    const sinMotivo = await gerApi()
      .post(`/compras/hojas-servicio/${propia.id}/rechazar`)
      .send({});
    expect(sinMotivo.status).toBe(400);
    const rech = (
      await gerApi()
        .post(`/compras/hojas-servicio/${propia.id}/rechazar`)
        .set('If-Match', `"${propia.version}"`)
        .send({ motivo: 'Horas no justificadas' })
        .expect(200)
    ).body;
    expect(rech).toMatchObject({
      estado: 'rechazada',
      motivoRechazo: 'Horas no justificadas',
    });

    // Lo aceptado cuenta como recibido; lo rechazado, no.
    const tras = (await api().get(`/compras/pedidos/${po.id}`).expect(200))
      .body;
    expect(tras.lineas[0]).toMatchObject({
      recibida: '4.000',
      conformidadPendiente: '0',
      pendienteFacturar: '4.000',
    });
    expect(tras.lineas[2]).toMatchObject({ recibida: '0.500' });
    expect(tras.hojasServicio.map((h: { estado: string }) => h.estado)).toEqual(
      expect.arrayContaining(['aceptada', 'rechazada']),
    );

    // Ahora la factura de 4 h cuadra y se aprueba; 1 h más se bloquea.
    await api().post(`/invoices/${fTopo.factura.id}/aprobar`).expect(201);
    const fMas = (
      await api()
        .post(`/compras/pedidos/${po.id}/factura`)
        .send({
          invoiceNumber: `FM-${u()}`,
          issueDate: '2026-11-12',
          lineas: [{ lineaId: lTopo.id, cantidad: 1, precioUnitario: 100 }],
        })
        .expect(201)
    ).body;
    expect(fMas.cuadre.lineas[0].motivos[0].codigo).toBe(
      'P2P_MATCH_QUANTITY_VARIANCE',
    );

    // Comprometido sin duplicar: 3500 − 500 (bombeo) − 400 (4 h) = 2600.
    expect(await comprometido(obra.id)).toBe(2600);

    // Acceso por obra: otro jefe no ve las hojas ni la hoja concreta.
    const ajeno = await createObraUser(app, token, []);
    const ajenoApi = () => authed(app, ajeno.tokens.accessToken);
    expect(
      (await ajenoApi().get('/compras/hojas-servicio').expect(200)).body,
    ).toEqual([]);
    const oculta = await ajenoApi().get(`/compras/hojas-servicio/${ses.id}`);
    expect(oculta.status).toBe(404);
    expect(oculta.body.errorCode).toBe('P2P_SES_NOT_FOUND');
    const noCrea = await ajenoApi()
      .post(`/compras/pedidos/${po.id}/hojas-servicio`)
      .send({
        fecha: '2026-11-10',
        lineas: [{ lineaId: lTopo.id, cantidad: 1 }],
      });
    expect(noCrea.status).toBe(404);
    expect(
      (
        await api()
          .get(`/compras/hojas-servicio?pedidoId=${po.id}&estado=aceptada`)
          .expect(200)
      ).body.map((h: { id: string }) => h.id),
    ).toEqual([ses.id]);

    // Auditoría: alta, aceptación y rechazo con before/after; cadena íntegra.
    const audit = await api()
      .get('/audit?entityType=service_entry_sheet')
      .expect(200);
    const items = (audit.body.items ?? audit.body) as {
      action: string;
      oldData: { status?: string } | null;
      newData: { status?: string } | null;
    }[];
    expect(items.filter((i) => i.action === 'create')).toHaveLength(2);
    expect(
      items.some(
        (i) =>
          i.action === 'update' &&
          i.oldData?.status === 'pendiente' &&
          i.newData?.status === 'aceptada',
      ),
    ).toBe(true);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('solicitud → pedido marcando servicios con conformidad (SES)', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Servicios C SL',
    });
    const sc = (
      await api()
        .post('/compras/solicitudes')
        .send({
          projectId: obra.id,
          titulo: 'Control de calidad',
          enviar: true,
          lineas: [
            {
              tipo: 'servicio',
              descripcion: 'Ensayos',
              cantidad: 5,
              precioEstimado: 80,
            },
            {
              tipo: 'gasto',
              descripcion: 'Tasas',
              cantidad: 1,
              precioEstimado: 50,
            },
          ],
        })
        .expect(201)
    ).body;
    const gerente = await createUserWithRole(app, token, 'gerente');
    const ap = (
      await authed(app, gerente.accessToken)
        .post(`/compras/solicitudes/${sc.id}/aprobar`)
        .set('If-Match', `"${sc.version}"`)
        .expect(200)
    ).body;
    const [lEnsayos, lTasas] = sc.lineas;
    const malo = await api()
      .post(`/compras/solicitudes/${sc.id}/pedido`)
      .send({
        contactId: prov.id,
        fecha: '2026-11-20',
        conformidad: [lTasas.id],
      });
    expect(malo.status).toBe(422);
    expect(malo.body.errorCode).toBe('P2P_LINE_INVALID');
    const po = (
      await api()
        .post(`/compras/solicitudes/${sc.id}/pedido`)
        .set('If-Match', `"${ap.version}"`)
        .send({
          contactId: prov.id,
          fecha: '2026-11-20',
          conformidad: [lEnsayos.id],
        })
        .expect(201)
    ).body;
    expect(po.lineas[0]).toMatchObject({
      exigeConformidad: true,
      exigeRecepcion: true,
    });
    expect(po.lineas[1]).toMatchObject({
      exigeConformidad: false,
      exigeRecepcion: false,
    });
  });

  it('anulación de recepción: reversión con lotes, período cerrado, facturada bloqueada y comprometido exacto', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Materiales M SL',
    });
    const cem = (
      await api()
        .post('/almacen/articulos')
        .send({
          codigo: 'CEM',
          nombre: 'Cemento',
          unidad: 'saco',
          seguimiento: 'lote',
        })
        .expect(201)
    ).body;
    const are = (
      await api()
        .post('/almacen/articulos')
        .send({ codigo: 'ARE', nombre: 'Arena', unidad: 't' })
        .expect(201)
    ).body;
    const almacen = (
      await api()
        .post('/almacen/almacenes')
        .send({ codigo: 'CEN', nombre: 'Central', tipo: 'central' })
        .expect(201)
    ).body;
    const po = (
      await api()
        .post('/compras/pedidos')
        .send({
          projectId: obra.id,
          contactId: prov.id,
          fecha: '2026-10-01',
          descripcion: 'Material',
          lineas: [
            {
              tipo: 'material',
              articuloId: cem.id,
              descripcion: 'Cemento',
              unidad: 'saco',
              cantidad: 100,
              precioUnitario: 6,
            },
            {
              tipo: 'material',
              articuloId: are.id,
              descripcion: 'Arena',
              unidad: 't',
              cantidad: 10,
              precioUnitario: 20,
            },
          ],
        })
        .expect(201)
    ).body;
    const [lCem, lAre] = po.lineas;
    const albR1 = `R1-${u()}`;
    await api()
      .post(`/compras/pedidos/${po.id}/recepciones`)
      .set('Idempotency-Key', `gr-${u()}`)
      .send({
        fecha: '2026-10-15',
        albaranNumero: albR1,
        almacenId: almacen.id,
        lineas: [
          {
            lineaId: lCem.id,
            cantidad: 40,
            lotes: [{ codigo: 'L1', cantidad: 40 }],
          },
          { lineaId: lAre.id, cantidad: 10 },
        ],
      })
      .expect(201);
    const conR2 = (
      await api()
        .post(`/compras/pedidos/${po.id}/recepciones`)
        .send({
          fecha: '2026-11-03',
          albaranNumero: `R2-${u()}`,
          almacenId: almacen.id,
          lineas: [
            {
              lineaId: lCem.id,
              cantidad: 60,
              lotes: [{ codigo: 'L2', cantidad: 60 }],
            },
          ],
        })
        .expect(201)
    ).body;
    expect(conR2.estado).toBe('servido');
    const [r1, r2] = conR2.recepciones;
    expect(r1).toMatchObject({
      estado: 'registrada',
      facturada: false,
      version: 1,
    });

    // 50 sacos facturados: anular R2 dejaría 40 recibidos < 50 facturados.
    const f = (
      await api()
        .post(`/compras/pedidos/${po.id}/factura`)
        .send({
          invoiceNumber: `F-${u()}`,
          issueDate: '2026-11-04',
          lineas: [{ lineaId: lCem.id, cantidad: 50, precioUnitario: 6 }],
        })
        .expect(201)
    ).body;
    await api().post(`/invoices/${f.factura.id}/aprobar`).expect(201);
    const comprometidoAntes = await comprometido(obra.id);
    expect(comprometidoAntes).toBe(500); // 800 − 300 facturado
    const facturada = await api()
      .post(`/compras/recepciones/${r2.id}/anular`)
      .send({ motivo: 'Albarán erróneo' });
    expect(facturada.status).toBe(409);
    expect(facturada.body.errorCode).toBe('P2P_RECEIPT_INVOICED');

    // Permisos: el jefe de obra no anula; validación del motivo.
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .post(`/compras/recepciones/${r1.id}/anular`)
      .send({ motivo: 'Albarán duplicado' })
      .expect(403);
    const sinMotivo = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .send({ motivo: 'x' });
    expect(sinMotivo.status).toBe(400);
    const vieja = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .set('If-Match', '"7"')
      .send({ motivo: 'Albarán duplicado' });
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Período de octubre cerrado: la anulación con fecha de octubre no pasa.
    await api().post('/contabilidad/periodos/2026/10/cerrar').expect(200);
    const cerrado = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .send({ motivo: 'Albarán duplicado', fecha: '2026-10-20' });
    expect(cerrado.status).toBe(409);
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    const anteriorARecepcion = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .send({ motivo: 'Albarán duplicado', fecha: '2026-10-01' });
    expect(anteriorARecepcion.body.errorCode).toBe('P2P_RECEIPT_INVALID');
    // Nada a medias: la recepción sigue vigente.
    expect(
      (await api().get(`/compras/pedidos/${po.id}`).expect(200)).body
        .recepciones[0].estado,
    ).toBe('registrada');

    // Anulación a hoy (período abierto), idempotente.
    const clave = `anu-${u()}`;
    const anulado = (
      await api()
        .post(`/compras/recepciones/${r1.id}/anular`)
        .set('If-Match', `"${r1.version}"`)
        .set('Idempotency-Key', clave)
        .send({ motivo: 'Albarán duplicado' })
        .expect(200)
    ).body;
    const r1b = anulado.recepciones.find((r: { id: string }) => r.id === r1.id);
    expect(r1b).toMatchObject({
      estado: 'anulada',
      motivoAnulacion: 'Albarán duplicado',
      version: 2,
    });
    expect(r1b.anuladaEn).toEqual(expect.any(String));
    expect(anulado.estado).toBe('servido_parcial');
    expect(anulado.lineas[0]).toMatchObject({
      recibida: '60.000',
      facturada: '50.000',
    });
    expect(anulado.lineas[1]).toMatchObject({ recibida: '0.000' });
    const rep = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .set('If-Match', `"${r1.version}"`)
      .set('Idempotency-Key', clave)
      .send({ motivo: 'Albarán duplicado' })
      .expect(200);
    expect(rep.body.estado).toBe('servido_parcial');
    const otraVez = await api()
      .post(`/compras/recepciones/${r1.id}/anular`)
      .send({ motivo: 'Albarán duplicado' });
    expect(otraVez.status).toBe(409);
    expect(otraVez.body.errorCode).toBe('P2P_RECEIPT_ALREADY_CANCELLED');

    // Almacén revertido al valor exacto de entrada, por los mismos lotes.
    const exCem = (
      await api().get(`/almacen/existencias?articuloId=${cem.id}`).expect(200)
    ).body;
    expect(exCem[0]).toMatchObject({ cantidad: 60, pmp: 6 });
    const exAre = (
      await api().get(`/almacen/existencias?articuloId=${are.id}`).expect(200)
    ).body;
    expect(exAre[0]?.cantidad ?? 0).toBe(0);
    const lotes = (
      await api().get(`/almacen/lotes?articuloId=${cem.id}`).expect(200)
    ).body as { codigo: string; cantidad: number }[];
    const porCodigo = Object.fromEntries(lotes.map((l) => [l.codigo, l]));
    expect(porCodigo.L2.cantidad).toBe(60);
    expect(porCodigo.L1?.cantidad ?? 0).toBe(0);
    const movs = (
      await api().get(`/almacen/movimientos?articuloId=${are.id}`).expect(200)
    ).body;
    const lista = (movs.items ?? movs) as {
      tipo: string;
      cantidad: number;
      valor: number;
    }[];
    expect(lista.find((m) => m.tipo === 'regularizacion')).toMatchObject({
      cantidad: -10,
      valor: -200,
    });

    // Comprometido intacto (no estaba facturado) y albarán reutilizable.
    expect(await comprometido(obra.id)).toBe(comprometidoAntes);
    const r3 = (
      await api()
        .post(`/compras/pedidos/${po.id}/recepciones`)
        .send({
          fecha: todayIso(),
          albaranNumero: albR1,
          almacenId: almacen.id,
          lineas: [{ lineaId: lAre.id, cantidad: 10 }],
        })
        .expect(201)
    ).body.recepciones.find(
      (r: { albaranNumero: string; estado: string }) =>
        r.albaranNumero === albR1 && r.estado === 'registrada',
    );
    // Material ya consumido en obra: la entrada no se puede revertir.
    await api()
      .post('/almacen/consumos')
      .send({
        almacenId: almacen.id,
        projectId: obra.id,
        fecha: todayIso(),
        lineas: [{ articuloId: are.id, cantidad: 5 }],
      })
      .expect(201);
    const consumida = await api()
      .post(`/compras/recepciones/${r3.id}/anular`)
      .send({ motivo: 'Arena devuelta' });
    expect(consumida.status).toBe(409);
    expect(consumida.body.errorCode).toBe('P2P_RECEIPT_STOCK_CONSUMED');

    // Acceso por obra: una recepción de obra ajena es 404 para quien no la ve.
    const ajeno = await createObraUser(app, token, []);
    await authed(app, ajeno.tokens.accessToken)
      .get(`/compras/pedidos/${po.id}`)
      .expect(404);

    // Auditoría de la anulación (before/after) y cadena íntegra.
    const audit = await api()
      .get('/audit?entityType=goods_receipt')
      .expect(200);
    const items = (audit.body.items ?? audit.body) as {
      action: string;
      oldData: { status?: string } | null;
      newData: { status?: string; cancellationReason?: string } | null;
    }[];
    expect(
      items.find(
        (i) => i.action === 'update' && i.newData?.status === 'anulada',
      ),
    ).toMatchObject({
      oldData: { status: 'registrada' },
      newData: { cancellationReason: 'Albarán duplicado' },
    });
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
