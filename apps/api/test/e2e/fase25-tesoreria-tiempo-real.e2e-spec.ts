import { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 25: extractos intradía camt.052 y avisos camt.054 (deduplicación por
 * fichero y apunte, también frente al camt.053 posterior), cuentas en divisa
 * con contravalor y diferencias de cambio (668/768), conciliación automática
 * por reglas (tolerancia, ambigüedad, período cerrado, idempotencia), pólizas
 * de crédito contabilizadas (dispuesto, intereses, anulación) y marca de
 * impresión de talones sin tocar 5729 → 5720.
 */
describe('Fase 25: tesorería y banca en tiempo real (integración)', () => {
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
  const IBAN_EUR = 'ES9121000418450200051332';
  const IBAN_USD = 'ES6000491500051234567892';
  const api = () => authed(app, token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const clave = () => `k-${u()}`;
  const saldo = async (cuenta: string) => {
    const res = await api().get(`/contabilidad/mayor/${cuenta}`);
    if (res.status === 404) return 0;
    expect(res.status).toBe(200);
    return res.body.saldoFinal as number;
  };
  const integra = async () =>
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  const cuentaBanco = async (iban: string, currency?: string) =>
    (
      await api()
        .post('/treasury/cuentas')
        .send({ name: `Banco ${u()}`, iban, ...(currency && { currency }) })
        .expect(201)
    ).body as { id: string; currency: string };
  const vencimiento = async (invoiceId: string) => {
    const lista = (await api().get('/treasury/milestones').expect(200))
      .body as { id: string; invoiceId: string; kind: string }[];
    return lista.find(
      (m) => m.invoiceId === invoiceId && m.kind === 'ordinario',
    )!.id;
  };

  /** Factura de compra aprobada (base + 21 % IVA) con su número. */
  async function compra(obraId: string, proveedorId: string, base: number) {
    const numero = `FC${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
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
          invoiceNumber: numero,
          issueDate: '2026-11-03',
          lineas: [
            { lineaId: po.lineas[0].id, cantidad: 1, precioUnitario: base },
          ],
        })
        .expect(201)
    ).body;
    await api().post(`/invoices/${f.factura.id}/aprobar`).expect(201);
    return { id: f.factura.id as string, numero };
  }

  const ntry = (
    importe: string,
    ind: 'CRDT' | 'DBIT',
    ref: string | null,
    texto: string,
    o: { ccy?: string; fecha?: string; sts?: string; nif?: string } = {},
  ) => `<Ntry><Amt Ccy="${o.ccy ?? 'EUR'}">${importe}</Amt><CdtDbtInd>${ind}</CdtDbtInd><Sts><Cd>${o.sts ?? 'BOOK'}</Cd></Sts>
      <BookgDt><Dt>${o.fecha ?? hoy}</Dt></BookgDt><ValDt><Dt>${o.fecha ?? hoy}</Dt></ValDt>${ref ? `<AcctSvcrRef>${ref}</AcctSvcrRef>` : ''}
      <NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Proveedor</Nm>${o.nif ? `<Id><OrgId><Othr><Id>${o.nif}</Id></Othr></OrgId></Id>` : ''}</Cdtr></RltdPties><RmtInf><Ustrd>${texto}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
  const bal = (cd: string, ccy: string, importe: string, ind = 'CRDT') =>
    `<Bal><Tp><CdOrPrtry><Cd>${cd}</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${importe}</Amt><CdtDbtInd>${ind}</CdtDbtInd><Dt><Dt>${hoy}</Dt></Dt></Bal>`;
  const camt052 = (msg: string, iban: string, ccy: string, cuerpo: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02"><BkToCstmrAcctRpt>
      <GrpHdr><MsgId>${msg}</MsgId></GrpHdr><Rpt><Id>${msg}-R</Id><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>${ccy}</Ccy></Acct>${cuerpo}</Rpt></BkToCstmrAcctRpt></Document>`;
  const camt053 = (msg: string, iban: string, ccy: string, cuerpo: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt>
      <GrpHdr><MsgId>${msg}</MsgId></GrpHdr><Stmt><Id>${msg}-S</Id><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>${ccy}</Ccy></Acct>${cuerpo}</Stmt></BkToCstmrStmt></Document>`;
  const camt054 = (msg: string, iban: string, cuerpo: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02"><BkToCstmrDbtCdtNtfctn>
      <GrpHdr><MsgId>${msg}</MsgId></GrpHdr><Ntfctn><Id>${msg}-N</Id><Acct><Id><IBAN>${iban}</IBAN></Id></Acct>${cuerpo}</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
  const importar = (body: Record<string, unknown>, k = clave()) =>
    api()
      .post('/bank-reconciliation/importar-camt')
      .set('Idempotency-Key', k)
      .send(body);
  const movimientos = async (cuentaId: string) =>
    (
      await api()
        .get(`/bank-reconciliation/transacciones?bankAccountId=${cuentaId}`)
        .expect(200)
    ).body as {
      id: string;
      amount: number;
      bankReference: string | null;
      currency: string | null;
      originalAmount: number | null;
      exchangeRate: number | null;
      counterpartyTaxId: string | null;
      valueDate: string | null;
      reconciliationKind: string | null;
      fxDifferenceAmount: number;
      feeAmount: number;
      version: number;
    }[];

  it('camt.052/053 en divisa: contravalor, deduplicación, regla automática con diferencia de cambio y posición', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Steel Imports Corp',
      taxId: 'B12345674',
    });
    const f = await compra(obra.id, prov.id, 1000);
    const usd = await cuentaBanco(IBAN_USD, 'usd');
    expect(usd.currency).toBe('USD');

    // Intradía en USD: PRCD 5000 − 1342 (BOOK) = ITBD 3658; el PDNG no cuenta.
    const intradia = camt052(
      'INTRA-USD-1',
      IBAN_USD,
      'USD',
      bal('PRCD', 'USD', '5000.00') +
        bal('ITBD', 'USD', '3658.00') +
        ntry('1342.00', 'DBIT', 'USD-REF-1', `Pago ${f.numero}`, {
          ccy: 'USD',
          nif: 'B-12345674',
        }) +
        ntry('50.00', 'DBIT', 'USD-REF-P', 'Pendiente', {
          ccy: 'USD',
          sts: 'PDNG',
        }),
    );
    const sinTipo = await importar({ bankAccountId: usd.id, xml: intradia });
    expect(sinTipo.status).toBe(422);
    expect(sinTipo.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(sinTipo.headers['x-request-id']).toBeDefined();
    expect(sinTipo.body.errorCode).toBe('BANK_FX_RATE_REQUIRED');

    const k1 = clave();
    const r1 = (
      await importar(
        { bankAccountId: usd.id, xml: intradia, tipoCambio: 1.1 },
        k1,
      ).expect(201)
    ).body;
    expect(r1).toMatchObject({
      tipo: 'camt052',
      duplicado: false,
      moneda: 'USD',
      tipoCambio: 1.1,
      total: 1,
      imported: 1,
      omitidos: 1,
      saldoCierre: 3325.45,
    });
    // Misma clave: misma respuesta; mismo fichero con otra clave: huella repetida.
    expect(
      (
        await importar(
          { bankAccountId: usd.id, xml: intradia, tipoCambio: 1.1 },
          k1,
        ).expect(201)
      ).body.statementId,
    ).toBe(r1.statementId);
    expect(
      (
        await importar({
          bankAccountId: usd.id,
          xml: intradia,
          tipoCambio: 1.1,
        }).expect(201)
      ).body,
    ).toMatchObject({ duplicado: true, imported: 0 });

    // El extracto de cierre trae el mismo apunte (misma referencia) y uno nuevo.
    const cierre = camt053(
      'STMT-USD-1',
      IBAN_USD,
      'USD',
      bal('OPBD', 'USD', '5000.00') +
        bal('CLBD', 'USD', '3647.00') +
        ntry('1342.00', 'DBIT', 'USD-REF-1', `Pago ${f.numero}`, {
          ccy: 'USD',
        }) +
        ntry('11.00', 'DBIT', 'USD-REF-2', 'Wire fee', { ccy: 'USD' }),
    );
    const r2 = (
      await importar({
        bankAccountId: usd.id,
        xml: cierre,
        tipoCambio: 1.1,
      }).expect(201)
    ).body;
    expect(r2).toMatchObject({ tipo: 'camt053', imported: 1, duplicates: 1 });
    // El camt.053 clásico (solo euros) no admite una cuenta en divisa.
    const clasico = await api()
      .post('/bank-reconciliation/importar-camt053')
      .set('Idempotency-Key', clave())
      .send({ bankAccountId: usd.id, xml: cierre });
    expect(clasico.body.errorCode).toBe('BANK_STATEMENT_CURRENCY_MISMATCH');
    // Un fichero en otra moneda que la cuenta, rechazado.
    const eur = await importar({
      bankAccountId: usd.id,
      xml: camt054('NTF-EUR', IBAN_USD, ntry('1.00', 'CRDT', 'X', 'x')),
    });
    expect(eur.body.errorCode).toBe('BANK_STATEMENT_CURRENCY_MISMATCH');

    const movs = await movimientos(usd.id);
    expect(movs).toHaveLength(2);
    const pago = movs.find((m) => m.bankReference === 'USD-REF-1')!;
    expect(pago).toMatchObject({
      amount: -1220,
      currency: 'USD',
      originalAmount: -1342,
      exchangeRate: 1.1,
      counterpartyTaxId: 'B12345674',
      valueDate: hoy,
    });

    // Regla: referencia y NIF obligatorios. Sin reglas activas no se ejecuta.
    const vacia = await api()
      .post('/bank-reconciliation/automatica')
      .set('Idempotency-Key', clave())
      .send({ bankAccountId: usd.id });
    expect(vacia.status).toBe(422);
    expect(vacia.body.errorCode).toBe('BANK_RECON_NO_RULES');
    const regla = (
      await api()
        .post('/bank-reconciliation/reglas')
        .set('Idempotency-Key', clave())
        .send({
          nombre: 'Referencia y NIF',
          bankAccountId: usd.id,
          exigirReferencia: true,
          exigirTercero: true,
          puntuacionMinima: 60,
          ventanaDias: 90,
        })
        .expect(201)
    ).body;
    expect(regla).toMatchObject({ prioridad: 100, version: 1, activa: true });

    const simulado = (
      await api()
        .post('/bank-reconciliation/automatica')
        .set('Idempotency-Key', clave())
        .send({ bankAccountId: usd.id, simular: true })
        .expect(200)
    ).body;
    expect(simulado).toMatchObject({ simulado: true, conciliados: 0 });
    expect(simulado.resultados).toEqual([
      expect.objectContaining({
        movimientoId: pago.id,
        tipo: 'vencimiento',
        documentoId: await vencimiento(f.id),
        estado: 'simulado',
        diferenciaCambio: -10,
      }),
    ]);
    expect(simulado.sinCandidato).toEqual(
      expect.arrayContaining([
        movs.find((m) => m.bankReference === 'USD-REF-2')!.id,
      ]),
    );
    expect(await saldo('6680')).toBe(0);

    const kAuto = clave();
    const ejec = (
      await api()
        .post('/bank-reconciliation/automatica')
        .set('Idempotency-Key', kAuto)
        .send({ bankAccountId: usd.id })
        .expect(200)
    ).body;
    expect(ejec).toMatchObject({ simulado: false, conciliados: 1, errores: 0 });
    // Repetir la misma clave devuelve lo mismo sin volver a conciliar.
    expect(
      (
        await api()
          .post('/bank-reconciliation/automatica')
          .set('Idempotency-Key', kAuto)
          .send({ bankAccountId: usd.id })
          .expect(200)
      ).body.conciliados,
    ).toBe(1);
    const tras = (await movimientos(usd.id)).find((m) => m.id === pago.id)!;
    expect(tras).toMatchObject({
      reconciliationKind: 'vencimiento',
      fxDifferenceAmount: -10,
    });
    // Liquidación por 1.210 € (bruto) y 10 € de pérdida de cambio: 668 a 5720.
    expect(await saldo('6680')).toBe(10);
    const auditoria = (
      await api()
        .get(`/audit?entityType=bank_reconciliation_run&entityId=${usd.id}`)
        .expect(200)
    ).body;
    expect(JSON.stringify(auditoria)).toContain('"conciliados":1');

    // Posición en divisa: 1.353 USD de salida, histórico −1.230 €, a 1,2 → −1.127,50 €.
    const pos = (
      await api()
        .get('/bank-reconciliation/posicion-divisas?tipos=USD:1.2')
        .expect(200)
    ).body;
    expect(pos.cuentas).toEqual([
      expect.objectContaining({
        bankAccountId: usd.id,
        moneda: 'USD',
        saldoDivisa: -1353,
        saldoEurHistorico: -1230,
        saldoEurActual: -1127.5,
        diferenciaLatente: 102.5,
      }),
    ]);
    expect(
      (
        await api()
          .get('/bank-reconciliation/posicion-divisas?tipos=USD-1')
          .expect(422)
      ).body.errorCode,
    ).toBe('BANK_FX_RATE_INVALID');

    // Desconciliar revierte la diferencia de cambio (y la liquidación si se pide).
    await api()
      .post(`/bank-reconciliation/transacciones/${pago.id}/desconciliacion`)
      .set('Idempotency-Key', clave())
      .set('If-Match', `"${tras.version}"`)
      .send({ anularLiquidacion: true, motivo: 'Prueba de reversión' })
      .expect(200);
    expect(await saldo('6680')).toBe(0);

    // Permisos: el lector consulta pero no importa ni crea reglas.
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post('/bank-reconciliation/importar-camt')
      .send({ bankAccountId: usd.id, xml: intradia, tipoCambio: 1.1 })
      .expect(403);
    await authed(app, lector.accessToken)
      .post('/bank-reconciliation/reglas')
      .send({ nombre: 'No' })
      .expect(403);
    await integra();
  });

  it('conciliación automática en euros: comisión dentro de tolerancia, ambiguos asistidos, período cerrado y reglas con If-Match', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Hormigones Turia SL',
    });
    const f1 = await compra(obra.id, prov.id, 1000);
    await compra(obra.id, prov.id, 1000);
    await compra(obra.id, prov.id, 1000);
    const f4 = await compra(obra.id, prov.id, 1000);
    const cuenta = await cuentaBanco(IBAN_EUR);
    // Posterior a las facturas (2026-11-03) y en un mes que se cierra después.
    const antiguo = '2026-11-20';
    const r = (
      await importar({
        bankAccountId: cuenta.id,
        xml: camt054(
          'NTF-EUR-1',
          IBAN_EUR,
          ntry('1215.00', 'DBIT', 'E-1', `Transferencia ${f1.numero}`) +
            ntry('1210.00', 'DBIT', 'E-2', 'Pago proveedor A') +
            ntry('1210.00', 'DBIT', 'E-3', 'Pago proveedor B') +
            ntry('1210.00', 'DBIT', 'E-4', `Pago ${f4.numero}`, {
              fecha: antiguo,
            }),
        ),
      }).expect(201)
    ).body;
    expect(r).toMatchObject({
      tipo: 'camt054',
      imported: 4,
      saldoCierre: null,
    });
    const movs = await movimientos(cuenta.id);
    const id = (ref: string) => movs.find((m) => m.bankReference === ref)!.id;

    const regla = (
      await api()
        .post('/bank-reconciliation/reglas')
        .set('Idempotency-Key', clave())
        .send({
          nombre: 'Tolerancia 10 €',
          toleranciaImporte: 10,
          ventanaDias: 90,
          puntuacionMinima: 60,
        })
        .expect(201)
    ).body;
    const duplicada = await api()
      .post('/bank-reconciliation/reglas')
      .send({ nombre: 'Tolerancia 10 €' });
    expect(duplicada.status).toBe(409);
    expect(duplicada.body.errorCode).toBe('BANK_RECON_RULE_DUPLICATE');
    // PATCH exige If-Match; con versión vieja, VERSION_CONFLICT.
    await api()
      .patch(`/bank-reconciliation/reglas/${regla.id}`)
      .send({ prioridad: 5 })
      .expect(428);
    const v2 = (
      await api()
        .patch(`/bank-reconciliation/reglas/${regla.id}`)
        .set('If-Match', `"${regla.version}"`)
        .send({ prioridad: 5 })
        .expect(200)
    ).body;
    expect(v2).toMatchObject({ prioridad: 5, version: 2 });
    const viejo = await api()
      .patch(`/bank-reconciliation/reglas/${regla.id}`)
      .set('If-Match', `"${regla.version}"`)
      .send({ prioridad: 6 });
    expect(viejo.status).toBe(409);
    expect(viejo.body.errorCode).toBe('VERSION_CONFLICT');

    // El mes del apunte antiguo, cerrado: su conciliación falla y el resto sigue.
    const [anio, mes] = antiguo.split('-').map(Number);
    await api()
      .post(`/contabilidad/periodos/${anio}/${mes}/cerrar`)
      .expect(200);
    const banco0 = await saldo('6260');
    const ejec = (
      await api()
        .post('/bank-reconciliation/automatica')
        .set('Idempotency-Key', clave())
        .send({ bankAccountId: cuenta.id })
        .expect(200)
    ).body;
    expect(ejec).toMatchObject({ conciliados: 1, errores: 1, movimientos: 4 });
    expect(ejec.resultados).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          movimientoId: id('E-1'),
          estado: 'conciliado',
          comision: 5,
        }),
        expect.objectContaining({
          movimientoId: id('E-4'),
          estado: 'error',
          errorCode: 'FISCAL_PERIOD_CLOSED',
        }),
      ]),
    );
    expect(
      ejec.asistidos
        .map((a: { movimientoId: string }) => a.movimientoId)
        .sort(),
    ).toEqual([id('E-2'), id('E-3')].sort());
    expect(
      ejec.asistidos.every((a: { motivo: string }) => a.motivo === 'ambiguo'),
    ).toBe(true);
    expect((await saldo('6260')) - banco0).toBe(5);
    const despues = await movimientos(cuenta.id);
    expect(despues.find((m) => m.id === id('E-1'))).toMatchObject({
      reconciliationKind: 'vencimiento',
      feeAmount: 5,
    });
    expect(
      despues.find((m) => m.id === id('E-4'))!.reconciliationKind,
    ).toBeNull();

    // Validación RFC 7807 del cuerpo.
    const mal = await api()
      .post('/bank-reconciliation/reglas')
      .send({ nombre: 'Mala', puntuacionMinima: 5 });
    expect(mal.status).toBe(400);
    expect(mal.headers['content-type']).toContain('application/problem+json');
    await integra();
  });

  it('pólizas de crédito: disposición, amortización, intereses por tramos, anulación, límites y período cerrado', async () => {
    const poliza = (
      await api()
        .post('/tesoreria/polizas')
        .set('Idempotency-Key', clave())
        .send({
          entidad: 'Banco Ejemplo',
          referencia: `POL-${u()}`.slice(0, 40),
          limite: 50000,
          inicio: enDias(-60),
          vencimiento: enDias(300),
          tipoInteresPct: 3.6,
        })
        .expect(201)
    ).body;
    const mover = (
      body: Record<string, unknown>,
      version?: number,
      k = clave(),
    ) => {
      const req = api()
        .post(`/tesoreria/polizas/${poliza.id}/movimientos`)
        .set('Idempotency-Key', k);
      if (version !== undefined) req.set('If-Match', `"${version}"`);
      return req.send(body);
    };
    const d1 = (
      await mover(
        { tipo: 'disposicion', fecha: enDias(-30), importe: 10000 },
        poliza.version,
      ).expect(201)
    ).body;
    expect(d1.poliza).toMatchObject({
      dispuesto: 10000,
      disponible: 40000,
      version: 2,
    });
    expect(d1.movimiento).toMatchObject({
      tipo: 'disposicion',
      dispuestoTras: 10000,
      estado: 'vigente',
    });
    expect(d1.movimiento.asientoId).toBeTruthy();
    // If-Match viejo → VERSION_CONFLICT.
    const viejo = await mover(
      { tipo: 'disposicion', fecha: enDias(-15), importe: 1 },
      poliza.version,
    );
    expect(viejo.status).toBe(409);
    expect(viejo.body.errorCode).toBe('VERSION_CONFLICT');
    const d2 = (
      await mover(
        { tipo: 'disposicion', fecha: enDias(-15), importe: 20000 },
        2,
      ).expect(201)
    ).body;
    expect(d2.poliza.dispuesto).toBe(30000);
    expect(await saldo('5201')).toBe(30000);

    // Por encima del límite, fecha futura o anterior al inicio: rechazos con código.
    expect(
      (await mover({ tipo: 'disposicion', fecha: hoy, importe: 25000 })).body
        .errorCode,
    ).toBe('CREDIT_LINE_LIMIT_EXCEEDED');
    expect(
      (await mover({ tipo: 'amortizacion', fecha: hoy, importe: 40000 })).body
        .errorCode,
    ).toBe('CREDIT_LINE_REPAYMENT_EXCEEDED');
    expect(
      (await mover({ tipo: 'comision', fecha: enDias(2), importe: 5 })).body
        .errorCode,
    ).toBe('CREDIT_MOVEMENT_DATE_INVALID');
    expect(
      (await mover({ tipo: 'comision', fecha: enDias(-90), importe: 5 })).body
        .errorCode,
    ).toBe('CREDIT_MOVEMENT_DATE_INVALID');

    // Propuesta de intereses: (10.000 × 15 + 30.000 × 15) × 3,6 % / 360 = 60 €.
    const propuesta = (
      await api()
        .get(
          `/tesoreria/polizas/${poliza.id}/intereses?desde=${enDias(-30)}&hasta=${hoy}`,
        )
        .expect(200)
    ).body;
    expect(propuesta).toMatchObject({ intereses: 60, dias: 30, base: 360 });
    expect(propuesta.tramos).toHaveLength(2);
    const int = (
      await mover({
        tipo: 'intereses',
        fecha: hoy,
        periodoDesde: enDias(-30),
        periodoHasta: hoy,
      }).expect(201)
    ).body;
    expect(int.movimiento).toMatchObject({
      tipo: 'intereses',
      importe: 60,
      dispuestoTras: 30000,
    });
    expect(int.poliza.dispuesto).toBe(30000);
    expect(await saldo('6623')).toBe(60);
    const repetido = await mover({
      tipo: 'intereses',
      fecha: hoy,
      periodoDesde: enDias(-30),
      periodoHasta: hoy,
      importe: 60,
    });
    expect(repetido.status).toBe(409);
    expect(repetido.body.errorCode).toBe('CREDIT_INTEREST_ALREADY_SETTLED');

    const am = (
      await mover({ tipo: 'amortizacion', fecha: hoy, importe: 5000 }).expect(
        201,
      )
    ).body;
    expect(am.poliza.dispuesto).toBe(25000);
    expect(await saldo('5201')).toBe(25000);

    // Anular la amortización: contraasiento y dispuesto de vuelta a 30.000.
    const anular = (movId: string, version?: number) => {
      const req = api()
        .post(`/tesoreria/polizas/${poliza.id}/movimientos/${movId}/anular`)
        .set('Idempotency-Key', clave());
      if (version !== undefined) req.set('If-Match', `"${version}"`);
      return req.send({ motivo: 'Cargo duplicado' });
    };
    const an = (
      await anular(am.movimiento.id, am.movimiento.version).expect(200)
    ).body;
    expect(an.movimiento).toMatchObject({
      estado: 'anulado',
      motivoAnulacion: 'Cargo duplicado',
    });
    expect(an.poliza.dispuesto).toBe(30000);
    expect(await saldo('5201')).toBe(30000);
    const otraVez = await anular(am.movimiento.id);
    expect(otraVez.status).toBe(409);
    expect(otraVez.body.errorCode).toBe('CREDIT_MOVEMENT_CANCELLED');

    const lista = (
      await api().get(`/tesoreria/polizas/${poliza.id}/movimientos`).expect(200)
    ).body;
    expect(lista).toHaveLength(4);
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post(`/tesoreria/polizas/${poliza.id}/movimientos`)
      .send({ tipo: 'comision', fecha: hoy, importe: 1 })
      .expect(403);

    // Período cerrado: el movimiento no se registra ni cambia el dispuesto.
    const [anio, mes] = enDias(-15).split('-').map(Number);
    await api()
      .post(`/contabilidad/periodos/${anio}/${mes}/cerrar`)
      .expect(200);
    const cerrado = await mover({
      tipo: 'comision',
      fecha: enDias(-15),
      importe: 5,
    });
    expect(cerrado.status).toBe(409);
    expect(cerrado.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect(
      (
        await api()
          .get(`/tesoreria/polizas/${poliza.id}/movimientos`)
          .expect(200)
      ).body,
    ).toHaveLength(4);
    await integra();
  });

  it('talones: marca de impresión y soporte bancario sin tocar estado ni 5729 → 5720', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Ferralla Norte SL',
    });
    const cuenta = await cuentaBanco(IBAN_EUR);
    const tal = (
      await api()
        .post('/tesoreria/talonarios')
        .set('Idempotency-Key', clave())
        .send({
          bankAccountId: cuenta.id,
          prefijo: 'imp',
          primero: 1,
          ultimo: 10,
        })
        .expect(201)
    ).body;
    const f = await compra(obra.id, prov.id, 1000);
    const t = (
      await api()
        .post('/tesoreria/talones')
        .set('Idempotency-Key', clave())
        .send({
          direccion: 'emitido',
          vencimientoId: await vencimiento(f.id),
          importe: 1210,
          fechaEmision: hoy,
          talonarioId: tal.id,
        })
        .expect(201)
    ).body;
    expect(t).toMatchObject({
      estado: 'emitido',
      impresiones: 0,
      impresoEl: null,
    });
    const transito0 = await saldo('5729');
    const soporte = (
      await api().get(`/tesoreria/soporte-talones?ids=${t.id}`).expect(200)
    ).body;
    const marcar = (body: Record<string, unknown>) =>
      api()
        .post('/tesoreria/soporte-talones/marcar')
        .set('Idempotency-Key', clave())
        .send(body);
    const m1 = (
      await marcar({
        talones: [{ id: t.id, version: t.version }],
        referencia: 'LOTE-1',
      }).expect(200)
    ).body;
    expect(m1.huella).toBe(soporte.huella);
    expect(m1.talones[0]).toMatchObject({
      impresiones: 1,
      soporte: 'impresion',
      referencia: 'LOTE-1',
    });
    const leido = (await api().get(`/tesoreria/talones/${t.id}`).expect(200))
      .body;
    expect(leido).toMatchObject({
      estado: 'emitido',
      impresiones: 1,
      soporteImpresion: 'impresion',
    });
    expect(await saldo('5729')).toBe(transito0);

    const otra = await marcar({
      talones: [{ id: t.id, version: leido.version }],
    });
    expect(otra.status).toBe(409);
    expect(otra.body.errorCode).toBe('CHECK_ALREADY_PRINTED');
    const vieja = await marcar({
      talones: [{ id: t.id, version: t.version }],
      reimpresion: true,
      motivo: 'Atasco',
    });
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const sinMotivo = await marcar({
      talones: [{ id: t.id }],
      reimpresion: true,
    });
    expect(sinMotivo.status).toBe(400);
    const m2 = (
      await marcar({
        talones: [{ id: t.id, version: leido.version }],
        soporte: 'banco',
        reimpresion: true,
        motivo: 'Entrega al banco',
      }).expect(200)
    ).body;
    expect(m2.talones[0]).toMatchObject({ impresiones: 2, soporte: 'banco' });

    // El ciclo contable sigue igual: al compensarse, 5729 → 5720.
    const cobrado = (
      await api()
        .post(`/tesoreria/talones/${t.id}/acciones`)
        .set('Idempotency-Key', clave())
        .set('If-Match', `"${m2.talones[0].version}"`)
        .send({ accion: 'cobrar', fecha: hoy })
        .expect(200)
    ).body;
    expect(cobrado).toMatchObject({ estado: 'cobrado', impresiones: 2 });
    expect(await saldo('5729')).toBe(0);
    const yaCobrado = await marcar({
      talones: [{ id: t.id }],
      reimpresion: true,
      motivo: 'x x x',
    });
    expect(yaCobrado.status).toBe(422);
    expect(yaCobrado.body.errorCode).toBe('CHECK_PRINT_INVALID');
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post('/tesoreria/soporte-talones/marcar')
      .send({ talones: [{ id: t.id }] })
      .expect(403);
    await integra();
  });
});
