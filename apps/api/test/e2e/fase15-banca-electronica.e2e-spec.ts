import { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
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
 * Fase 15: extractos camt.053 (importación, deduplicación por fichero y por
 * apunte, cuenta y cuadre), informes de estado pain.002 (rechazos que
 * devuelven partidas y revierten su contabilidad, atomicidad, idempotencia y
 * versión) y liquidez con supuestos configurables, pólizas de crédito y
 * escenarios.
 */
describe('Fase 15: banca electrónica y liquidez (integración)', () => {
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

  const hoy = hoyMadrid();
  const enDias = (n: number) =>
    new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000)
      .toISOString()
      .slice(0, 10);
  const IBAN_EMPRESA = 'ES9121000418450200051332';
  const IBAN_OTRA = 'ES6000491500051234567892';
  const IBAN_TERCERO = 'ES7921000813610123456789';
  const api = () => authed(app, token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const saldo = async (cuenta: string) => {
    const res = await api().get(`/contabilidad/mayor/${cuenta}`);
    if (res.status === 404) return 0;
    expect(res.status).toBe(200);
    return res.body.saldoFinal as number;
  };
  const vencimiento = async (invoiceId: string) => {
    const lista = (await api().get('/treasury/milestones').expect(200))
      .body as { id: string; invoiceId: string; kind: string }[];
    const id = lista.find(
      (m) => m.invoiceId === invoiceId && m.kind === 'ordinario',
    )!.id;
    return (await api().get(`/treasury/milestones/${id}`).expect(200)).body as {
      id: string;
      pendingAmount: number;
    };
  };
  const cuentaBanco = async (iban = IBAN_EMPRESA) =>
    (
      await api()
        .post('/treasury/cuentas')
        .send({ name: `Banco ${u()}`, iban, bic: 'caixesbbxxx' })
        .expect(201)
    ).body as { id: string };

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

  const ntry = (
    importe: string,
    ind: 'CRDT' | 'DBIT',
    ref: string,
    texto: string,
    sts = 'BOOK',
  ) => `<Ntry><Amt Ccy="EUR">${importe}</Amt><CdtDbtInd>${ind}</CdtDbtInd><Sts>${sts}</Sts>
      <BookgDt><Dt>${hoy}</Dt></BookgDt><ValDt><Dt>${hoy}</Dt></ValDt><AcctSvcrRef>${ref}</AcctSvcrRef>
      <NtryDtls><TxDtls><RmtInf><Ustrd>${texto}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
  const camt = (
    msg: string,
    entradas: string,
    apertura: string,
    cierre: string,
    iban = IBAN_EMPRESA,
  ) => `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>
  <GrpHdr><MsgId>${msg}</MsgId><CreDtTm>${hoy}T20:00:00</CreDtTm></GrpHdr>
  <Stmt><Id>${msg}-1</Id><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>EUR</Ccy></Acct>
    <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${apertura}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${hoy}</Dt></Dt></Bal>
    <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${cierre}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${hoy}</Dt></Dt></Bal>
    ${entradas}
  </Stmt></BkToCstmrStmt></Document>`;

  it('camt.053: importación, deduplicación por fichero y por apunte, cuenta, cuadre y permisos', async () => {
    const cuenta = await cuentaBanco();
    const importar = (xml: string, clave = `camt-${u()}`, id = cuenta.id) =>
      api()
        .post('/bank-reconciliation/importar-camt053')
        .set('Idempotency-Key', clave)
        .send({ bankAccountId: id, xml });
    const xml1 = camt(
      'CAMT-1',
      ntry('1210.00', 'CRDT', 'BR-1', 'Factura FV-1') +
        ntry('320.50', 'DBIT', 'BR-2', 'Recibo luz') +
        ntry('99.00', 'DBIT', 'BR-3', 'Pendiente', 'PDNG'),
      '1000.00',
      '1889.50',
    );
    const clave = `camt-${u()}`;
    const r1 = (await importar(xml1, clave).expect(201)).body;
    expect(r1).toMatchObject({
      duplicado: false,
      mensajeId: 'CAMT-1',
      extractos: 1,
      total: 2,
      imported: 2,
      duplicates: 0,
      omitidos: 1,
      saldoCierre: 1889.5,
    });
    // Misma Idempotency-Key: misma respuesta.
    expect((await importar(xml1, clave).expect(201)).body.statementId).toBe(
      r1.statementId,
    );
    // Mismo fichero con otra clave: huella ya importada, nada nuevo.
    const r2 = (await importar(xml1).expect(201)).body;
    expect(r2).toMatchObject({
      duplicado: true,
      statementId: r1.statementId,
      imported: 0,
    });
    // Otro fichero que repite el apunte BR-1 (por referencia) y trae uno nuevo.
    const xml2 = camt(
      'CAMT-2',
      ntry('1210.00', 'CRDT', 'BR-1', 'Factura FV-1 (reenvío)') +
        ntry('15.00', 'DBIT', 'BR-4', 'Comisión'),
      '1889.50',
      '3084.50',
    );
    const r3 = (await importar(xml2).expect(201)).body;
    expect(r3).toMatchObject({ duplicado: false, imported: 1, duplicates: 1 });
    const movs = (
      await api()
        .get(`/bank-reconciliation/transacciones?bankAccountId=${cuenta.id}`)
        .expect(200)
    ).body as { amount: number; bankReference: string; concept: string }[];
    expect(movs.map((m) => m.bankReference).sort()).toEqual([
      'BR-1',
      'BR-2',
      'BR-4',
    ]);
    expect(movs.find((m) => m.bankReference === 'BR-2')).toMatchObject({
      amount: -320.5,
      concept: 'Recibo luz · Ref BR-2',
    });

    // Rechazos con código: otra cuenta, descuadre, XML no válido.
    const otra = await importar(
      camt('CAMT-3', ntry('1.00', 'CRDT', 'X', 'x'), '0.00', '1.00', IBAN_OTRA),
    );
    expect(otra.status).toBe(422);
    expect(otra.headers['content-type']).toContain('application/problem+json');
    expect(otra.headers['x-request-id']).toBeDefined();
    expect(otra.body.errorCode).toBe('BANK_STATEMENT_ACCOUNT_MISMATCH');
    const descuadre = await importar(
      camt('CAMT-4', ntry('1.00', 'CRDT', 'Y', 'y'), '0.00', '2.00'),
    );
    expect(descuadre.body.errorCode).toBe('BANK_STATEMENT_BALANCE_MISMATCH');
    const roto = await importar('<Document><BkToCstmrStmt></Document>xxxxxxxx');
    expect(roto.body.errorCode).toBe('BANK_XML_INVALID');
    // Ninguno de los rechazados dejó movimientos.
    expect(
      (
        await api()
          .get(`/bank-reconciliation/transacciones?bankAccountId=${cuenta.id}`)
          .expect(200)
      ).body,
    ).toHaveLength(3);

    // También por el import multipart con format=camt053.
    const cuenta2 = await cuentaBanco();
    const multi = (
      await api()
        .post('/bank-reconciliation/importar')
        .field('bankAccountId', cuenta2.id)
        .field('format', 'camt053')
        .attach('file', Buffer.from(xml1), {
          filename: 'extracto.xml',
          contentType: 'application/xml',
        })
        .expect(201)
    ).body;
    expect(multi).toMatchObject({ total: 2, imported: 2, duplicates: 0 });

    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post('/bank-reconciliation/importar-camt053')
      .send({ bankAccountId: cuenta.id, xml: xml1 })
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('pain.002: rechazos devueltos con reversión, aceptadas anotadas, atomicidad, idempotencia y versión', async () => {
    const obra = await createProject(app, token);
    const cuenta = await cuentaBanco();
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Hormigones Turia SL',
      iban: IBAN_TERCERO,
    });
    const f1 = await compra(obra.id, prov.id, 1000);
    const f2 = await compra(obra.id, prov.id, 500);
    const f3 = await compra(obra.id, prov.id, 100);
    const v = [
      await vencimiento(f1),
      await vencimiento(f2),
      await vencimiento(f3),
    ];
    const r = (
      await api()
        .post('/tesoreria/remesas')
        .send({
          bankAccountId: cuenta.id,
          tipo: 'transferencia',
          fechaEjecucion: hoy,
          vencimientoIds: v.map((x) => x.id),
        })
        .expect(201)
    ).body;
    const gen = (
      await api()
        .post(`/tesoreria/remesas/${r.id}/generar`)
        .set('If-Match', `"${r.version}"`)
        .expect(200)
    ).body;
    const pain = (txs: string, orgnl = r.numero, msg = `STS-${u()}`) =>
      `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.002.001.03"><CstmrPmtStsRpt>
      <GrpHdr><MsgId>${msg.slice(0, 35)}</MsgId><CreDtTm>${hoy}T09:00:00</CreDtTm></GrpHdr>
      <OrgnlGrpInfAndSts><OrgnlMsgId>${orgnl}</OrgnlMsgId><OrgnlMsgNmId>pain.001.001.03</OrgnlMsgNmId></OrgnlGrpInfAndSts>
      <OrgnlPmtInfAndSts><OrgnlPmtInfId>${r.numero}</OrgnlPmtInfId>${txs}</OrgnlPmtInfAndSts>
      </CstmrPmtStsRpt></Document>`;
    // Partida de cada vencimiento (la remesa las ordena por vencimiento e id).
    const partida = (i: number) =>
      gen.partidas.find(
        (p: { vencimientoId: string }) => p.vencimientoId === v[i].id,
      ) as { endToEndId: string; vencimientoId: string };
    const tx = (i: number, sts: string, rsn = '') =>
      `<TxInfAndSts><OrgnlEndToEndId>${partida(i).endToEndId}</OrgnlEndToEndId><TxSts>${sts}</TxSts>${
        rsn ? `<StsRsnInf><Rsn><Cd>${rsn}</Cd></Rsn></StsRsnInf>` : ''
      }</TxInfAndSts>`;
    const estado = (xml: string, version?: number, clave = `st-${u()}`) => {
      const req = api()
        .post(`/tesoreria/remesas/${r.id}/estado-banco`)
        .set('Idempotency-Key', clave);
      if (version !== undefined) req.set('If-Match', `"${version}"`);
      return req.send({ xml });
    };

    // Antes de remitir no se procesa.
    const pronto = await estado(pain(tx(0, 'ACCP')));
    expect(pronto.status).toBe(409);
    expect(pronto.body.errorCode).toBe('SEPA_STATUS_REPORT_NOT_APPLICABLE');

    const rem = (
      await api()
        .post(`/tesoreria/remesas/${r.id}/remitir`)
        .set('If-Match', `"${gen.version}"`)
        .send({ fecha: hoy })
        .expect(200)
    ).body;
    const banco0 = await saldo('5720');

    // Otra remesa y partidas ajenas: todo o nada.
    expect((await estado(pain(tx(0, 'ACCP'), 'REM-OTRA'))).body.errorCode).toBe(
      'SEPA_STATUS_REPORT_MISMATCH',
    );
    const ajena = await estado(
      pain(
        tx(1, 'RJCT', 'AM04') +
          '<TxInfAndSts><OrgnlEndToEndId>NO-ES-MIA</OrgnlEndToEndId><TxSts>RJCT</TxSts></TxInfAndSts>',
      ),
    );
    expect(ajena.status).toBe(422);
    expect(ajena.body.errorCode).toBe('SEPA_STATUS_REPORT_UNKNOWN_ITEM');
    expect((await vencimiento(f2)).pendingAmount).toBe(0);
    // Versión obsoleta.
    const vieja = await estado(pain(tx(0, 'ACCP')), r.version);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Informe: 1 liquidada, 2 rechazada (AM04), 3 pendiente.
    const xml = pain(tx(0, 'ACSC') + tx(1, 'RJCT', 'AM04') + tx(2, 'PDNG'));
    const clave = `st-${u()}`;
    const res = (await estado(xml, rem.version, clave).expect(200)).body;
    expect(res.duplicado).toBe(false);
    expect(res.informe).toMatchObject({
      mensajeOriginalId: r.numero,
      fecha: hoy,
      aceptadas: 1,
      rechazadas: 1,
      pendientes: 1,
      devueltas: 1,
    });
    expect(res.informe.huella).toMatch(/^[0-9a-f]{64}$/);
    // La rechazada vuelve a estar viva y su pago se revierte en el banco.
    expect((await vencimiento(f2)).pendingAmount).toBe(v[1].pendingAmount);
    expect((await vencimiento(f1)).pendingAmount).toBe(0);
    expect(await saldo('5720')).toBeCloseTo(banco0 + v[1].pendingAmount, 2);
    const det = (await api().get(`/tesoreria/remesas/${r.id}`).expect(200))
      .body;
    expect(det.estado).toBe('remitida');
    const de = (i: number) =>
      det.partidas.find(
        (p: { vencimientoId: string }) => p.vencimientoId === v[i].id,
      );
    expect(de(0)).toMatchObject({ estado: 'incluida', estadoBanco: 'ACSC' });
    expect(de(1)).toMatchObject({
      estado: 'devuelta',
      estadoBanco: 'RJCT',
      motivoEstadoBanco: 'AM04 Fondos insuficientes',
      devueltaEl: hoy,
    });
    expect(de(2)).toMatchObject({ estado: 'incluida', estadoBanco: 'PDNG' });

    // Reintento (misma clave) y mismo fichero con otra clave: sin cambios.
    expect(
      (await estado(xml, rem.version, clave).expect(200)).body.informe.id,
    ).toBe(res.informe.id);
    const dup = (await estado(xml).expect(200)).body;
    expect(dup).toMatchObject({
      duplicado: true,
      informe: { id: res.informe.id },
    });
    expect(await saldo('5720')).toBeCloseTo(banco0 + v[1].pendingAmount, 2);

    // Segundo informe: rechazo de las que quedan. Con el período cerrado se
    // rechaza entero (la reversión iría a un mes cerrado) y no deja nada.
    const segundo = pain(tx(0, 'RJCT', 'AC04') + tx(2, 'RJCT', 'MD06'));
    const [anio, mes] = hoy.split('-').map(Number);
    await api()
      .post(`/contabilidad/periodos/${anio}/${mes}/cerrar`)
      .expect(200);
    const cerrado = await estado(segundo);
    expect(cerrado.status).toBe(409);
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect((await vencimiento(f1)).pendingAmount).toBe(0);
    expect(
      (await api().get(`/tesoreria/remesas/${r.id}/informes`).expect(200)).body,
    ).toHaveLength(1);
    // Contrato seguro de reapertura (If-Match y gerente distinto de quien cerró).
    expect(
      (
        await reabrirPeriodo(
          app,
          token,
          anio,
          mes,
          'Prueba de informe pain.002',
        )
      ).status,
    ).toBe(200);
    await estado(segundo).expect(200);
    const fin = (await api().get(`/tesoreria/remesas/${r.id}`).expect(200))
      .body;
    expect(fin.estado).toBe('devuelta');
    expect(await saldo('5720')).toBeCloseTo(banco0 + r.total, 2);
    const informes = (
      await api().get(`/tesoreria/remesas/${r.id}/informes`).expect(200)
    ).body;
    expect(informes).toHaveLength(2);

    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .get(`/tesoreria/remesas/${r.id}/informes`)
      .expect(200);
    await authed(app, lector.accessToken)
      .post(`/tesoreria/remesas/${r.id}/estado-banco`)
      .send({ xml })
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('liquidez: supuestos configurables, pólizas de crédito, escenarios, concurrencia y permisos', async () => {
    const obra = await createProject(app, token);
    const cuenta = await cuentaBanco();
    const cfg0 = (
      await api().get('/tesoreria/liquidez/configuracion').expect(200)
    ).body;
    expect(cfg0).toMatchObject({
      horizontes: '7,30,60,90',
      plazoCobroDias: 60,
      version: 0,
    });
    const datos = {
      horizontes: '120, 7,30',
      plazoCobroDias: 90,
      plazoPagoDias: 45,
      pesimistaCobrosPct: 70,
      pesimistaRetrasoDias: 30,
      optimistaComprasPct: 90,
    };
    const cfg1 = (
      await api()
        .put('/tesoreria/liquidez/configuracion')
        .send(datos)
        .expect(200)
    ).body;
    expect(cfg1).toMatchObject({ horizontes: '7,30,120', version: 1 });
    const malo = await api()
      .put('/tesoreria/liquidez/configuracion')
      .set('If-Match', '"1"')
      .send({ ...datos, horizontes: '0,500' });
    expect(malo.body.errorCode).toBe('LIQ_HORIZON_INVALID');
    const cfg2 = (
      await api()
        .put('/tesoreria/liquidez/configuracion')
        .set('If-Match', '"1"')
        .send({ ...datos, plazoPagoDias: 30 })
        .expect(200)
    ).body;
    expect(cfg2.version).toBe(2);
    const vieja = await api()
      .put('/tesoreria/liquidez/configuracion')
      .set('If-Match', '"1"')
      .send(datos);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Póliza: 50.000 de límite, 20.000 dispuestos, vence en 20 días.
    const clave = `pol-${u()}`;
    const poliza = {
      entidad: 'Banco Sabadell',
      referencia: `POL-${u()}`.slice(0, 40),
      bankAccountId: cuenta.id,
      limite: 50_000,
      dispuesto: 20_000,
      inicio: '2026-01-01',
      vencimiento: enDias(20),
      tipoInteresPct: 4.25,
    };
    const p = (
      await api()
        .post('/tesoreria/polizas')
        .set('Idempotency-Key', clave)
        .send(poliza)
        .expect(201)
    ).body;
    expect(p).toMatchObject({ disponible: 30_000, activa: true, version: 1 });
    expect(
      (
        await api()
          .post('/tesoreria/polizas')
          .set('Idempotency-Key', clave)
          .send(poliza)
          .expect(201)
      ).body.id,
    ).toBe(p.id);
    const repetida = await api().post('/tesoreria/polizas').send(poliza);
    expect(repetida.status).toBe(409);
    expect(repetida.body.errorCode).toBe('CREDIT_LINE_DUPLICATE');
    const excede = await api()
      .post('/tesoreria/polizas')
      .send({ ...poliza, referencia: `X-${u()}`, dispuesto: 60_000 });
    expect(excede.status).toBe(400);

    const liq = (await api().get('/tesoreria/liquidez').expect(200)).body;
    expect(liq.supuestos).toMatchObject({
      horizontes: [7, 30, 120],
      plazoCobroDias: 90,
      plazoPagoDias: 30,
      origen: 'configuracion',
    });
    expect(liq.horizontes.map((h: { dias: number }) => h.dias)).toEqual([
      7, 30, 120,
    ]);
    expect(liq.credito).toMatchObject({
      limiteTotal: 50_000,
      dispuestoTotal: 20_000,
      disponibleHoy: 30_000,
    });
    const h30 = liq.horizontes[1];
    expect(h30.porCategoria.polizas.salidas).toBe(20_000);
    expect(
      liq.escenarios.map((e: { escenario: string }) => e.escenario),
    ).toEqual(['optimista', 'base', 'pesimista']);
    const base7 = liq.escenarios[1].horizontes[0];
    expect(base7.creditoDisponible).toBe(30_000);
    expect(base7.liquidezMinima).toBeCloseTo(base7.saldoMinimo + 30_000, 2);
    expect(liq.escenarios[2].parametros).toEqual({
      cobrosPct: 70,
      retrasoCobrosDias: 30,
      comprasPct: 100,
    });
    // Con parámetros en la consulta, mandan ellos.
    const q = (
      await api()
        .get('/tesoreria/liquidez?horizontes=14&plazoCobroDias=10')
        .expect(200)
    ).body;
    expect(q.supuestos).toMatchObject({
      horizontes: [14],
      plazoCobroDias: 10,
      origen: 'consulta',
    });

    // Modificar: If-Match obligatorio; amortizar y cancelar.
    const sinVersion = await api()
      .patch(`/tesoreria/polizas/${p.id}`)
      .send({ dispuesto: 0 });
    expect(sinVersion.status).toBe(428);
    const conDispuesto = await api()
      .patch(`/tesoreria/polizas/${p.id}`)
      .set('If-Match', `"${p.version}"`)
      .send({ cancelar: { fecha: hoy, motivo: 'Fin de la póliza' } });
    expect(conDispuesto.status).toBe(409);
    expect(conDispuesto.body.errorCode).toBe('CREDIT_LINE_DRAWN');
    const amortizada = (
      await api()
        .patch(`/tesoreria/polizas/${p.id}`)
        .set('If-Match', `"${p.version}"`)
        .send({ dispuesto: 0 })
        .expect(200)
    ).body;
    expect(amortizada).toMatchObject({ disponible: 50_000, version: 2 });
    const cancelada = (
      await api()
        .patch(`/tesoreria/polizas/${p.id}`)
        .set('If-Match', `"${amortizada.version}"`)
        .send({ cancelar: { fecha: hoy, motivo: 'Fin de la póliza' } })
        .expect(200)
    ).body;
    expect(cancelada).toMatchObject({ activa: false, disponible: 0 });
    const otraVez = await api()
      .patch(`/tesoreria/polizas/${p.id}`)
      .set('If-Match', `"${cancelada.version}"`)
      .send({ dispuesto: 1 });
    expect(otraVez.body.errorCode).toBe('CREDIT_LINE_CANCELLED');
    expect(
      (await api().get('/tesoreria/liquidez').expect(200)).body.credito
        .disponibleHoy,
    ).toBe(0);

    // Permisos: el lector lee pero no configura; el jefe de obra ve su obra sin pólizas.
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken).get('/tesoreria/polizas').expect(200);
    await authed(app, lector.accessToken)
      .put('/tesoreria/liquidez/configuracion')
      .set('If-Match', '"2"')
      .send(datos)
      .expect(403);
    const jefe = await createObraUser(app, token, [obra.id]);
    const deObra = (
      await authed(app, jefe.tokens.accessToken)
        .get(`/tesoreria/liquidez?projectId=${obra.id}`)
        .expect(200)
    ).body;
    expect(deObra.credito.lineas).toEqual([]);
    expect(deObra.escenarios).toHaveLength(3);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});
