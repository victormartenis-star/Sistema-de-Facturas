import { INestApplication } from '@nestjs/common';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  reabrirPeriodo,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 14: liberación y sustitución **parcial** de retenciones (división del
 * vencimiento, reflejo en cartera sin duplicar, anulación que lo reúne) y
 * talones **multi-vencimiento** con soporte determinista de impresión /
 * remesa (5729 → 5720 al compensar).
 */
describe('Fase 14: retenciones parciales y talones multi-vencimiento (integración)', () => {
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
  const saldo = async (cuenta: string) =>
    (await api().get(`/contabilidad/mayor/${cuenta}`).expect(200)).body
      .saldoFinal as number;
  const vencimientoDe = async (invoiceId: string, kind: string) =>
    (
      (await api().get('/treasury/milestones').expect(200)).body as {
        id: string;
        invoiceId: string;
        kind: string;
      }[]
    ).find((m) => m.invoiceId === invoiceId && m.kind === kind)!.id;
  const pendiente = async (id: string) =>
    (await api().get(`/treasury/milestones/${id}`).expect(200)).body
      .pendingAmount as number;

  async function compra(obraId: string, proveedorId: string, base: number) {
    const po = (
      await api()
        .post('/compras/pedidos')
        .send({
          projectId: obraId,
          contactId: proveedorId,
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
      await api()
        .post(`/compras/pedidos/${po.id}/factura`)
        .send({
          invoiceNumber: `FC-${u()}`,
          issueDate: '2026-11-03',
          lineas: [
            { lineaId: po.lineas[0].id, cantidad: 1, precioUnitario: base },
          ],
        })
        .expect(201)
    ).body;
    await api().post(`/invoices/${f.factura.id}/aprobar`).expect(201);
    return f.factura.id as string;
  }

  /** Obra con retención de subcontrata (1.250) y del cliente (50). */
  async function obraConRetenciones() {
    const obra = await createProject(app, token);
    const nif = `B${String(Date.now()).slice(-8)}`;
    const contacto = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Estructuras del Turia SL',
      taxId: nif,
    });
    const prov = (
      await api()
        .post('/proveedores')
        .send({
          razonSocial: 'Estructuras del Turia SL',
          cifNif: nif,
          tipo: 'subcontrata',
          contactId: contacto.id,
        })
        .expect(201)
    ).body;
    const contrato = (
      await api()
        .post(`/proveedores/${prov.id}/contratos`)
        .send({
          proveedorId: prov.id,
          proyectoId: obra.id,
          numeroContrato: `SUB-${u()}`,
          fechaInicio: '2026-09-01',
          fechaFinPrevista: '2027-03-31',
          importeTotal: 100_000,
          retencionGarantiaPct: 5,
        })
        .expect(201)
    ).body;
    await api()
      .patch(`/proveedores/contratos/${contrato.id}`)
      .send({ status: 'activo' })
      .expect(200);
    const cert = (
      await api()
        .post(`/subcontratas/contratos/${contrato.id}/certificaciones`)
        .send({
          fecha: '2026-10-28',
          periodoDesde: '2026-10-01',
          periodoHasta: '2026-10-28',
          importeOrigen: 25_000,
        })
        .expect(201)
    ).body;
    const ap = (
      await api()
        .post(`/subcontratas/certificaciones/${cert.id}/aprobar`)
        .expect(201)
    ).body;
    await api()
      .post(`/subcontratas/certificaciones/${cert.id}/factura-compra`)
      .set('If-Match', `"${ap.version}"`)
      .send({ invoiceNumber: `ETU-${u()}`, issueDate: '2026-10-31' })
      .expect(201);
    const cli = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Promotora Sol SA',
    });
    const fv = (
      await api()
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
    await api().post(`/invoices/${fv.id}/aprobar`).expect(201);
    const ret = (
      await api()
        .get(`/project-system/obras/${obra.id}/retenciones`)
        .expect(200)
    ).body;
    const rPago = ret.retenciones.find(
      (r: { lado: string }) => r.lado === 'pago',
    );
    const rCobro = ret.retenciones.find(
      (r: { lado: string }) => r.lado === 'cobro',
    );
    return { obra, contacto, rPago, rCobro };
  }

  it('sustitución y liberación parcial: divide el vencimiento, cartera sin duplicar, deshacer reúne', async () => {
    const { obra, contacto, rPago, rCobro } = await obraConRetenciones();
    expect(rPago.pendiente).toBe(1250);
    const aval = (
      await api()
        .post('/avales')
        .send({
          referencia: `AV-${u()}`,
          tipo: 'retencion_garantia',
          direccion: 'recibido',
          entidad: 'Banco Sub',
          importe: 600,
          fechaEmision: '2026-11-01',
          projectId: obra.id,
          contactId: contacto.id,
        })
        .expect(201)
    ).body;
    const liberar = (body: Record<string, unknown>, clave = `lib-${u()}`) =>
      api()
        .post(`/project-system/obras/${obra.id}/liberaciones`)
        .set('Idempotency-Key', clave)
        .send({ motivo: 'Sustitución parcial por aval', ...body });

    // El importe parcial no supera el pendiente.
    const excede = await liberar({
      tipo: 'aval',
      fecha: '2026-11-25',
      vencimientoIds: [rPago.vencimientoId],
      importes: [{ vencimientoId: rPago.vencimientoId, importe: 1250.01 }],
      avalId: aval.id,
    });
    expect(excede.status).toBe(422);
    expect(excede.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(excede.body.errorCode).toBe('PS_RELEASE_EXCEEDS_PENDING');
    // Un importe de un vencimiento no elegido: validación.
    const ajeno = await liberar({
      tipo: 'aval',
      fecha: '2026-11-25',
      vencimientoIds: [rPago.vencimientoId],
      importes: [{ vencimientoId: rCobro.vencimientoId, importe: 10 }],
      avalId: aval.id,
    });
    expect(ajeno.status).toBe(400);

    // Sustitución parcial de 500 (el aval cubre 600). Idempotente.
    const clave = `lib-${u()}`;
    const cuerpo = {
      tipo: 'aval',
      fecha: '2026-11-25',
      vencimientoIds: [rPago.vencimientoId],
      importes: [{ vencimientoId: rPago.vencimientoId, importe: 500 }],
      avalId: aval.id,
    };
    const lib = (await liberar(cuerpo, clave).expect(201)).body;
    const repetida = (await liberar(cuerpo, clave).expect(201)).body;
    expect(repetida.id).toBe(lib.id);
    expect(lib).toMatchObject({
      tipo: 'aval',
      importe: 500,
      parcial: true,
      estado: 'vigente',
    });
    expect(lib.lineas).toHaveLength(1);
    expect(lib.lineas[0]).toMatchObject({
      importe: 500,
      parcial: true,
      vencimientoOrigenId: rPago.vencimientoId,
      vencimientoAnterior: rPago.vencimiento,
    });
    const separado = lib.lineas[0].vencimientoId as string;
    expect(separado).not.toBe(rPago.vencimientoId);

    const ret1 = (
      await api()
        .get(`/project-system/obras/${obra.id}/retenciones?fecha=2026-11-26`)
        .expect(200)
    ).body;
    // Lo retenido no cambia: 750 + 500 = 1.250, sin duplicidades.
    expect(ret1.resumen.pago).toMatchObject({
      retenido: 1250,
      pendiente: 1250,
      liberable: 500,
      sustituidoAval: 500,
      enGarantia: 750,
    });
    const pagos = ret1.retenciones.filter(
      (r: { lado: string }) => r.lado === 'pago',
    );
    expect(pagos).toHaveLength(2);
    expect(
      pagos.find(
        (r: { vencimientoId: string }) =>
          r.vencimientoId === rPago.vencimientoId,
      ),
    ).toMatchObject({
      importe: 750,
      pendiente: 750,
      vencimiento: rPago.vencimiento,
      liberacion: null,
      vencimientoOrigenId: null,
    });
    expect(
      pagos.find(
        (r: { vencimientoId: string }) => r.vencimientoId === separado,
      ),
    ).toMatchObject({
      importe: 500,
      vencimiento: '2026-11-25',
      vencimientoOriginal: rPago.vencimiento,
      vencimientoOrigenId: rPago.vencimientoId,
      liberacion: { tipo: 'aval', avalId: aval.id },
    });
    // Cartera (4001): mismas cifras, por estado.
    const cartera = (
      await api()
        .get('/cartera/retenciones?tipo=proveedores&fecha=2026-11-26')
        .expect(200)
    ).body;
    expect(cartera.total).toBe(1250);
    expect(cartera.porEstado).toMatchObject({
      sustituida_aval: 500,
      en_garantia: 750,
    });

    // El aval solo cubre 100 más; la siguiente sustitución de 200 no cabe.
    const corto = await liberar({
      tipo: 'aval',
      fecha: '2026-11-25',
      vencimientoIds: [rPago.vencimientoId],
      importes: [{ vencimientoId: rPago.vencimientoId, importe: 200 }],
      avalId: aval.id,
    });
    expect(corto.body.errorCode).toBe('PS_GUARANTEE_INSUFFICIENT');
    // El aval no baja de lo que sustituye (500).
    const reduce = await api()
      .post(`/avales/${aval.id}/liberar`)
      .send({ fecha: '2026-11-26', importe: 200, motivo: 'Reducción' });
    expect(reduce.body.errorCode).toBe('PS_GUARANTEE_SUBSTITUTING');

    // Deshacer: versión obsoleta → conflicto; con la buena, se reúne.
    const vieja = await api()
      .post(`/project-system/liberaciones/${lib.id}/anular`)
      .set('If-Match', `"${lib.version + 7}"`)
      .send({ motivo: 'Error' });
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const deshecha = (
      await api()
        .post(`/project-system/liberaciones/${lib.id}/anular`)
        .set('If-Match', `"${lib.version}"`)
        .send({ motivo: 'Aval rechazado' })
        .expect(200)
    ).body;
    expect(deshecha.estado).toBe('anulado');
    expect(await pendiente(rPago.vencimientoId)).toBe(1250);
    expect(await pendiente(separado)).toBe(0);
    const ret2 = (
      await api()
        .get(`/project-system/obras/${obra.id}/retenciones?fecha=2026-11-26`)
        .expect(200)
    ).body;
    expect(
      ret2.retenciones.filter((r: { lado: string }) => r.lado === 'pago'),
    ).toHaveLength(1);
    expect(ret2.resumen.pago).toMatchObject({
      retenido: 1250,
      sustituidoAval: 0,
      enGarantia: 1250,
    });

    // Liberación parcial por hito de lo que retiene el cliente; pagada la
    // parte liberada, ya no se deshace.
    const hito = (
      await liberar({
        tipo: 'hito',
        fecha: '2026-11-26',
        vencimientoIds: [rCobro.vencimientoId],
        importes: [{ vencimientoId: rCobro.vencimientoId, importe: 20 }],
        motivo: 'Recepción parcial (fase 1)',
      }).expect(201)
    ).body;
    const parteCobro = hito.lineas[0].vencimientoId as string;
    expect(await pendiente(rCobro.vencimientoId)).toBe(30);
    expect(await pendiente(parteCobro)).toBe(20);
    const carteraCli = (
      await api()
        .get('/cartera/retenciones?tipo=clientes&fecha=2026-11-26')
        .expect(200)
    ).body;
    expect(carteraCli.total).toBe(50);
    expect(carteraCli.porEstado).toMatchObject({
      liberada: 20,
      en_garantia: 30,
    });
    await api()
      .post(`/treasury/milestones/${parteCobro}/liquidaciones`)
      .send({ importe: 20, fecha: '2026-11-27' })
      .expect(201);
    const tarde = await api()
      .post(`/project-system/liberaciones/${hito.id}/anular`)
      .set('If-Match', `"${hito.version}"`)
      .send({ motivo: 'Error' });
    expect(tarde.status).toBe(409);
    expect(tarde.body.errorCode).toBe('PS_RELEASE_SETTLED');
    // El resto sigue retenido y puede liberarse después.
    const resto = (
      await liberar({
        tipo: 'hito',
        fecha: '2026-11-27',
        vencimientoIds: [rCobro.vencimientoId],
        motivo: 'Recepción definitiva',
      }).expect(201)
    ).body;
    expect(resto).toMatchObject({ importe: 30, parcial: false });

    // Período cerrado: la liberación se rechaza.
    await api().post('/contabilidad/periodos/2026/10/cerrar').expect(200);
    const cerrado = await liberar({
      tipo: 'hito',
      fecha: '2026-10-30',
      vencimientoIds: [rPago.vencimientoId],
      importes: [{ vencimientoId: rPago.vencimientoId, importe: 10 }],
    });
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect(await pendiente(rPago.vencimientoId)).toBe(1250);

    // Permisos y acceso por obra.
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .post(`/project-system/obras/${obra.id}/liberaciones`)
      .send(cuerpo)
      .expect(403);
    const ajenoObra = await createObraUser(app, token, []);
    await authed(app, ajenoObra.tokens.accessToken)
      .get(`/project-system/obras/${obra.id}/retenciones`)
      .expect(404);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('talón multi-vencimiento: atómico, cuadre exacto, soporte determinista y 5729 → 5720', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Ferralla Norte SL',
    });
    const otro = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Áridos del Sur SL',
    });
    const cuenta = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: 'Banco Talones', iban: 'ES9121000418450200051332' })
        .expect(201)
    ).body;
    const tal = (
      await api()
        .post('/tesoreria/talonarios')
        .send({
          bankAccountId: cuenta.id,
          prefijo: 'TAL',
          primero: 1,
          ultimo: 10,
        })
        .expect(201)
    ).body;
    const v1 = await vencimientoDe(
      await compra(obra.id, prov.id, 1000),
      'ordinario',
    );
    const v2 = await vencimientoDe(
      await compra(obra.id, prov.id, 100),
      'ordinario',
    );
    const v3 = await vencimientoDe(
      await compra(obra.id, otro.id, 100),
      'ordinario',
    );
    const emitir = (
      vencimientos: { vencimientoId: string; importe: number }[],
      importe: number,
      fechaEmision = '2026-11-20',
      clave = `t-${u()}`,
    ) =>
      api().post('/tesoreria/talones').set('Idempotency-Key', clave).send({
        direccion: 'emitido',
        vencimientos,
        importe,
        fechaEmision,
        talonarioId: tal.id,
        concepto: 'Pago facturas noviembre',
      });

    const mixto = await emitir(
      [
        { vencimientoId: v1, importe: 1210 },
        { vencimientoId: v3, importe: 121 },
      ],
      1331,
    );
    expect(mixto.body.errorCode).toBe('CHECK_DUE_MIXED_CONTACT');
    const descuadre = await emitir(
      [
        { vencimientoId: v1, importe: 1210 },
        { vencimientoId: v2, importe: 100 },
      ],
      1311,
    );
    expect(descuadre.status).toBe(422);
    expect(descuadre.body.errorCode).toBe('CHECK_ALLOCATION_MISMATCH');
    const excede = await emitir(
      [
        { vencimientoId: v1, importe: 1210.01 },
        { vencimientoId: v2, importe: 100 },
      ],
      1310.01,
    );
    expect(excede.body.errorCode).toBe('CHECK_DUE_EXCEEDS_OUTSTANDING');
    // Ningún rechazo ha consumido números ni liquidado nada.
    expect(
      (await api().get('/tesoreria/talonarios').expect(200)).body[0].siguiente,
    ).toBe(1);
    expect(await pendiente(v1)).toBe(1210);

    // Período cerrado: atómico, no deja nada.
    await api().post('/contabilidad/periodos/2026/11/cerrar').expect(200);
    const cerrado = await emitir(
      [
        { vencimientoId: v1, importe: 1210 },
        { vencimientoId: v2, importe: 100 },
      ],
      1310,
      '2026-11-30',
    );
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect(await pendiente(v1)).toBe(1210);
    expect(await pendiente(v2)).toBe(121);
    expect((await api().get('/tesoreria/talones').expect(200)).body).toEqual(
      [],
    );

    expect((await reabrirPeriodo(app, token, 2026, 11)).status).toBe(200);

    // Talón de 1.310: liquida entero v1 y 100 de v2. Idempotente.
    const clave = `t-${u()}`;
    const lineas = [
      { vencimientoId: v2, importe: 100 },
      { vencimientoId: v1, importe: 1210 },
    ];
    const t = (await emitir(lineas, 1310, '2026-11-20', clave).expect(201))
      .body;
    const otra = (await emitir(lineas, 1310, '2026-11-20', clave).expect(201))
      .body;
    expect(otra.id).toBe(t.id);
    expect(t).toMatchObject({
      numero: 'TAL0000001',
      importe: 1310,
      estado: 'emitido',
      contactName: 'Ferralla Norte SL',
    });
    // Principal: el de vencimiento más temprano (mismo día: el de menor id).
    expect(t.vencimientoId).toBe([v1, v2].sort()[0]);
    expect(t.vencimientos).toHaveLength(2);
    expect(
      t.vencimientos.map((v: { vencimientoId: string; importe: number }) => [
        v.vencimientoId,
        v.importe,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [v1, 1210],
        [v2, 100],
      ]),
    );
    expect(await pendiente(v1)).toBe(0);
    expect(await pendiente(v2)).toBe(21);
    expect(await saldo('5729')).toBe(-1310);

    // Soporte de impresión: determinista (misma huella) y cuadrado.
    const soporte = (
      await api().get(`/tesoreria/soporte-talones?ids=${t.id}`).expect(200)
    ).body;
    const soporte2 = (
      await api().get(`/tesoreria/soporte-talones?ids=${t.id}`).expect(200)
    ).body;
    expect(soporte2).toEqual(soporte);
    expect(soporte).toMatchObject({
      formato: 'DINTEL-TALONES-1',
      bankAccountId: cuenta.id,
      cuenta: { nombre: 'Banco Talones' },
      numeroTalones: 1,
      importeTotal: 1310,
      importeTotalTexto: '1.310,00',
    });
    expect(soporte.huella).toMatch(/^[0-9a-f]{64}$/);
    expect(soporte.talones[0]).toMatchObject({
      numero: 'TAL0000001',
      beneficiario: 'Ferralla Norte SL',
      importeLetras: 'MIL TRESCIENTOS DIEZ EUROS',
      concepto: 'Pago facturas noviembre',
    });
    expect(soporte.talones[0].vencimientos).toHaveLength(2);
    expect(soporte.csv).toContain('TAL0000001;2026-11-20;');
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .get(`/tesoreria/soporte-talones?ids=${t.id}`)
      .expect(200);
    await authed(app, lector.accessToken)
      .post('/tesoreria/talones')
      .send({
        direccion: 'emitido',
        vencimientos: [{ vencimientoId: v2, importe: 21 }],
        importe: 21,
        fechaEmision: '2026-11-21',
        talonarioId: tal.id,
      })
      .expect(403);
    const malIds = await api().get('/tesoreria/soporte-talones?ids=xx');
    expect(malIds.status).toBe(400);

    // Compensación del talón: 5729 → 5720 por el total.
    const cob = (
      await api()
        .post(`/tesoreria/talones/${t.id}/acciones`)
        .set('If-Match', `"${t.version}"`)
        .send({ accion: 'cobrar', fecha: '2026-11-25' })
        .expect(200)
    ).body;
    expect(cob.estado).toBe('cobrado');
    expect(await saldo('5729')).toBe(0);
    expect(await saldo('5720')).toBe(-1310);
    const yaCobrado = await api().get(`/tesoreria/soporte-talones?ids=${t.id}`);
    expect(yaCobrado.status).toBe(422);
    expect(yaCobrado.body.errorCode).toBe('CHECK_PRINT_INVALID');

    // Segundo talón multi (resto de v2) y anulación: todo vuelve a vivo.
    const v4 = await vencimientoDe(
      await compra(obra.id, prov.id, 50),
      'ordinario',
    );
    const t2 = (
      await emitir(
        [
          { vencimientoId: v2, importe: 21 },
          { vencimientoId: v4, importe: 60.5 },
        ],
        81.5,
        '2026-11-21',
      ).expect(201)
    ).body;
    expect(await pendiente(v2)).toBe(0);
    expect(await pendiente(v4)).toBe(0);
    expect(await saldo('5729')).toBe(-81.5);
    const an = (
      await api()
        .post(`/tesoreria/talones/${t2.id}/acciones`)
        .set('If-Match', `"${t2.version}"`)
        .send({
          accion: 'anular',
          fecha: '2026-11-22',
          motivo: 'Error de importe',
        })
        .expect(200)
    ).body;
    expect(an.estado).toBe('anulado');
    expect(
      an.vencimientos.every(
        (v: { estadoLiquidacion: string }) => v.estadoLiquidacion === 'anulada',
      ),
    ).toBe(true);
    expect(await pendiente(v2)).toBe(21);
    expect(await pendiente(v4)).toBe(60.5);
    expect(await saldo('5729')).toBe(0);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});
