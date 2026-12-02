import { describe, expect, it } from 'vitest';
import { parseCamt053 } from './banca-electronica';
import { planContableBase } from './contabilidad';
import {
  asientoDiferenciaCambio,
  asientoMovimientoPoliza,
  claveMovimientoBanco,
  contravalorEur,
  detectarTipoCamt,
  dispuestoTras,
  importarCamtIsoSchema,
  liquidacionInteresesPoliza,
  marcarImpresionTalonesSchema,
  movimientoPolizaSchema,
  parseCamtIso,
  parsearTiposCambio,
  planConciliacionAutomatica,
  planDiferenciaCambio,
  puntuarCandidatoAuto,
  reglaConciliacionCreateSchema,
  valorarPosicionDivisas,
  type CandidatoAutoEntrada,
  type ReglaConciliacionEntrada,
} from './fase25';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return null;
};

const ntry = (
  importe: string,
  ind: 'CRDT' | 'DBIT',
  fecha: string,
  ref: string | null,
  opciones: { ccy?: string; sts?: string; extra?: string; valor?: string } = {},
) => `
      <Ntry>
        ${ref ? `<NtryRef>${ref}</NtryRef>` : ''}
        <Amt Ccy="${opciones.ccy ?? 'EUR'}">${importe}</Amt>
        <CdtDbtInd>${ind}</CdtDbtInd>
        <Sts><Cd>${opciones.sts ?? 'BOOK'}</Cd></Sts>
        <BookgDt><Dt>${fecha}</Dt></BookgDt>
        <ValDt><Dt>${opciones.valor ?? fecha}</Dt></ValDt>
        ${ref ? `<AcctSvcrRef>${ref}</AcctSvcrRef>` : ''}
        ${opciones.extra ?? ''}
      </Ntry>`;

const detalle = (ustrd: string, nombre: string, nif: string) => `
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
          <RltdPties><Dbtr><Nm>${nombre}</Nm><Id><OrgId><Othr><Id>${nif}</Id></Othr></OrgId></Id></Dbtr></RltdPties>
          <RmtInf><Ustrd>${ustrd}</Ustrd></RmtInf>
        </TxDtls></NtryDtls>`;

const camt052 = (
  entradas: string,
  ccy = 'EUR',
  apertura = '1000.00',
  itbd = '1500.00',
) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02">
  <BkToCstmrAcctRpt>
    <GrpHdr><MsgId>INTRA-0001</MsgId></GrpHdr>
    <Rpt>
      <Id>RPT-1</Id>
      <Acct><Id><IBAN>ES91 2100 0418 4502 0005 1332</IBAN></Id><Ccy>${ccy}</Ccy></Acct>
      <Bal><Tp><CdOrPrtry><Cd>PRCD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${apertura}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>ITBD</Cd></CdOrPrtry></Tp><Amt Ccy="${ccy}">${itbd}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal>
      ${entradas}
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>`;

const camt054 = (entradas: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02">
  <BkToCstmrDbtCdtNtfctn>
    <GrpHdr><MsgId>NTF-0001</MsgId></GrpHdr>
    <Ntfctn>
      <Id>NTF-1</Id>
      <Acct><Id><IBAN>ES9121000418450200051332</IBAN></Id></Acct>
      ${entradas}
    </Ntfctn>
  </BkToCstmrDbtCdtNtfctn>
</Document>`;

describe('Fase 25: camt.052 / camt.054', () => {
  it('detecta el tipo por la raíz y rechaza otros documentos', () => {
    expect(detectarTipoCamt(camt052(''))).toBe('camt052');
    expect(detectarTipoCamt(camt054(''))).toBe('camt054');
    expect(codigo(() => detectarTipoCamt('<Document><Otro/></Document>'))).toBe(
      'BANK_STATEMENT_INVALID',
    );
  });

  it('camt.052 intradía: solo BOOK, cuadre PRCD + apuntes = ITBD, NIF y fecha valor', () => {
    const r = parseCamtIso(
      camt052(
        ntry('600.00', 'CRDT', '2026-12-01', 'B1', {
          valor: '2026-12-02',
          extra: detalle('FRA-2026-0007', 'Promotora Sur SL', 'B-12.345.678'),
        }) +
          ntry('100.00', 'DBIT', '2026-12-01', 'B2') +
          ntry('999.00', 'CRDT', '2026-12-01', 'B3', { sts: 'PDNG' }),
      ),
    );
    expect(r.tipo).toBe('camt052');
    const [b] = r.bloques;
    expect(b.moneda).toBe('EUR');
    expect(b.iban).toBe('ES9121000418450200051332');
    expect(b.saldoApertura).toBe('1000.00');
    expect(b.saldoCierre).toBe('1500.00');
    expect(b.omitidos).toBe(1);
    expect(b.movimientos).toHaveLength(2);
    expect(b.movimientos[0]).toMatchObject({
      importe: '600.00',
      valueDate: '2026-12-02',
      nifContraparte: 'B12345678',
      contraparte: 'Promotora Sur SL',
      clave: 'ref:B1',
    });
    expect(b.movimientos[1].importe).toBe('-100.00');
  });

  it('no cuadra → BANK_STATEMENT_BALANCE_MISMATCH', () => {
    expect(
      codigo(() =>
        parseCamtIso(camt052(ntry('600.00', 'CRDT', '2026-12-01', 'B1'))),
      ),
    ).toBe('BANK_STATEMENT_BALANCE_MISMATCH');
  });

  it('el mismo apunte en camt.052 y camt.053 tiene el mismo concepto y clave', () => {
    const e = ntry('500.00', 'CRDT', '2026-12-01', 'REF-77');
    const intradia = parseCamtIso(camt052(e, 'EUR', '1000.00', '1500.00'))
      .bloques[0].movimientos[0];
    const cierre = parseCamt053(
      `<Document><BkToCstmrStmt><GrpHdr><MsgId>X</MsgId></GrpHdr><Stmt><Id>S</Id>${e}</Stmt></BkToCstmrStmt></Document>`,
    ).extractos[0].movimientos[0];
    expect(intradia.concept).toBe(cierre.concept);
    expect(intradia.clave).toBe(
      claveMovimientoBanco({
        transactionDate: cierre.transactionDate,
        importe: cierre.amount,
        concept: cierre.concept,
        bankReference: cierre.bankReference,
      }),
    );
  });

  it('camt.054 sin saldos; los repetidos en el fichero se descartan', () => {
    const e = ntry('250.00', 'CRDT', '2026-12-01', null, {
      extra: detalle('Transferencia', 'Cliente', 'A11111111'),
    });
    const r = parseCamtIso(camt054(e + e));
    expect(r.tipo).toBe('camt054');
    expect(r.duplicadosEnFichero).toBe(1);
    expect(r.bloques[0].movimientos).toHaveLength(1);
    expect(r.bloques[0].movimientos[0].clave).toMatch(/^2026-12-01\|250.00\|/);
    expect(codigo(() => parseCamtIso(camt054(e), { tipo: 'camt052' }))).toBe(
      'BANK_STATEMENT_INVALID',
    );
  });

  it('divisa: cuenta en USD; un apunte en otra moneda → BANK_STATEMENT_CURRENCY_MISMATCH', () => {
    const ok = parseCamtIso(
      camt052(
        ntry('500.00', 'CRDT', '2026-12-01', 'U1', { ccy: 'USD' }),
        'USD',
      ),
    );
    expect(ok.bloques[0].moneda).toBe('USD');
    expect(
      codigo(() =>
        parseCamtIso(
          camt052(
            ntry('500.00', 'CRDT', '2026-12-01', 'U1', { ccy: 'GBP' }),
            'USD',
          ),
        ),
      ),
    ).toBe('BANK_STATEMENT_CURRENCY_MISMATCH');
  });
});

describe('Fase 25: multidivisa', () => {
  it('contravalor en euros con tipo divisa por 1 EUR, half-up', () => {
    expect(contravalorEur('108.45', 'USD', '1.0845')).toBe(10_000n);
    expect(contravalorEur('100.00', 'USD', '1.0845')).toBe(9_221n);
    expect(contravalorEur('-100.00', 'USD', '1.0845')).toBe(-9_221n);
    expect(contravalorEur('12.34', 'EUR', null)).toBe(1_234n);
    expect(codigo(() => contravalorEur('1', 'USD', null))).toBe(
      'BANK_FX_RATE_REQUIRED',
    );
    expect(codigo(() => contravalorEur('1', 'USD', 0))).toBe(
      'BANK_FX_RATE_INVALID',
    );
  });

  it('diferencia de cambio: cobro con beneficio y pago con pérdida', () => {
    expect(
      planDiferenciaCambio({
        movimientoEur: '1030.00',
        signoEsperado: 1,
        objetivo: '1000.00',
      }),
    ).toEqual({ bruto: 100_000n, comision: 0n, diferencia: 3_000n });
    expect(
      planDiferenciaCambio({
        movimientoEur: '-1020.00',
        signoEsperado: -1,
        objetivo: '1000.00',
        comision: '5.00',
      }).diferencia,
    ).toBe(-1_500n);
    expect(
      codigo(() =>
        planDiferenciaCambio({
          movimientoEur: '1200.00',
          signoEsperado: 1,
          objetivo: '1000.00',
        }),
      ),
    ).toBe('BANK_FX_DIFFERENCE_EXCESSIVE');
    expect(
      codigo(() =>
        planDiferenciaCambio({
          movimientoEur: '-10',
          signoEsperado: 1,
          objetivo: '10',
        }),
      ),
    ).toBe('BANK_MOVEMENT_DIRECTION_MISMATCH');
  });

  it('asiento de la diferencia: + 5720 a 7680, − 6680 a 5720, 0 sin asiento', () => {
    expect(
      asientoDiferenciaCambio('30', 'x').map((l) => [
        l.cuenta,
        l.debe,
        l.haber,
      ]),
    ).toEqual([
      ['5720', '30.00', '0.00'],
      ['7680', '0.00', '30.00'],
    ]);
    expect(
      asientoDiferenciaCambio('-15', 'x').map((l) => [
        l.cuenta,
        l.debe,
        l.haber,
      ]),
    ).toEqual([
      ['6680', '15.00', '0.00'],
      ['5720', '0.00', '15.00'],
    ]);
    expect(asientoDiferenciaCambio(0, 'x')).toEqual([]);
  });

  it('valoración de saldos en divisa y tipos por texto', () => {
    const tipos = parsearTiposCambio('usd:1.10, GBP=0.85');
    expect(tipos).toEqual({ USD: '1.10', GBP: '0.85' });
    expect(codigo(() => parsearTiposCambio('USD-1'))).toBe(
      'BANK_FX_RATE_INVALID',
    );
    const v = valorarPosicionDivisas(
      [
        {
          bankAccountId: 'b',
          nombre: 'USD',
          moneda: 'USD',
          saldoDivisa: '1100',
          saldoEurHistorico: '1050',
        },
        {
          bankAccountId: 'c',
          nombre: 'CHF',
          moneda: 'CHF',
          saldoDivisa: '10',
          saldoEurHistorico: '9',
        },
      ],
      tipos,
    );
    expect(v.cuentas.find((c) => c.moneda === 'USD')).toMatchObject({
      saldoEurActual: 1000,
      diferenciaLatente: -50,
    });
    expect(v.monedasSinTipo).toEqual(['CHF']);
    expect(v.diferenciaLatenteTotal).toBe(-50);
  });
});

const regla = (
  r: Partial<ReglaConciliacionEntrada> = {},
): ReglaConciliacionEntrada => ({
  id: 'r1',
  nombre: 'Exacta',
  prioridad: 10,
  toleranciaImporte: 0,
  ventanaDias: 7,
  puntuacionMinima: 70,
  exigirReferencia: false,
  exigirTercero: false,
  tipos: ['vencimiento', 'liquidacion', 'remesa', 'devolucion', 'talon'],
  ...r,
});

const cand = (
  c: Partial<CandidatoAutoEntrada> & { id: string },
): CandidatoAutoEntrada => ({
  tipo: 'vencimiento',
  importe: '1210.00',
  signo: 1,
  fecha: '2026-12-01',
  referencias: ['FRA-0007'],
  tercero: 'Promotora Sur SL',
  descripcion: `Cobro ${c.id}`,
  ...c,
});

describe('Fase 25: conciliación automática por reglas', () => {
  it('puntúa importe, fecha valor, referencia y NIF', () => {
    const s = puntuarCandidatoAuto(
      {
        id: 'm',
        importe: '1210.00',
        fecha: '2026-11-25',
        fechaValor: '2026-12-01',
        concepto: 'TRANSFER FRA-0007',
        nifContraparte: 'B12345678',
      },
      cand({ id: 'v1', nif: 'B-12345678' }),
      regla(),
    )!;
    expect(s.puntuacion).toBe(100);
    expect(s.cuadra && s.referencia && s.tercero).toBe(true);
    expect(s.dias).toBe(0);
  });

  it('empareja único, aplica tolerancia como comisión y deja ambiguos asistidos', () => {
    const plan = planConciliacionAutomatica({
      movimientos: [
        {
          id: 'm1',
          importe: '1210.00',
          fecha: '2026-12-01',
          concepto: 'FRA-0007',
        },
        {
          id: 'm2',
          importe: '1205.00',
          fecha: '2026-12-02',
          concepto: 'FRA-0008',
        },
        {
          id: 'm3',
          importe: '500.00',
          fecha: '2026-12-01',
          concepto: 'ingreso',
        },
        { id: 'm4', importe: '-77.00', fecha: '2026-12-01', concepto: 'nada' },
      ],
      candidatos: [
        cand({ id: 'v1' }),
        cand({ id: 'v2', referencias: ['FRA-0008'], fecha: '2026-12-02' }),
        cand({ id: 'v3', importe: '500.00', referencias: ['X1'] }),
        cand({ id: 'v4', importe: '500.00', referencias: ['X2'] }),
      ],
      reglas: [
        regla(),
        regla({
          id: 'r2',
          nombre: 'Con comisión',
          prioridad: 20,
          toleranciaImporte: 10,
          exigirReferencia: true,
        }),
        regla({
          id: 'r3',
          nombre: 'Laxa',
          prioridad: 30,
          puntuacionMinima: 60,
        }),
      ],
    });
    expect(
      plan.emparejamientos.map((e) => [
        e.movimientoId,
        e.documentoId,
        e.reglaId,
        e.comision,
      ]),
    ).toEqual([
      ['m1', 'v1', 'r1', 0],
      ['m2', 'v2', 'r2', 5],
    ]);
    expect(plan.asistidos).toEqual([
      expect.objectContaining({ movimientoId: 'm3', motivo: 'ambiguo' }),
    ]);
    expect(plan.sinCandidato).toEqual(['m4']);
  });

  it('un documento que es el mejor de dos movimientos no se usa', () => {
    const plan = planConciliacionAutomatica({
      movimientos: [
        {
          id: 'a',
          importe: '1210.00',
          fecha: '2026-12-01',
          concepto: 'FRA-0007',
        },
        {
          id: 'b',
          importe: '1210.00',
          fecha: '2026-12-01',
          concepto: 'FRA-0007',
        },
      ],
      candidatos: [cand({ id: 'v1' })],
      reglas: [regla()],
    });
    expect(plan.emparejamientos).toEqual([]);
    expect(plan.asistidos.map((a) => a.motivo)).toEqual(['ambiguo', 'ambiguo']);
  });

  it('exigir referencia o tercero filtra; en divisa la diferencia es de cambio', () => {
    const base = {
      movimientos: [
        {
          id: 'm',
          importe: '1230.00',
          fecha: '2026-12-01',
          concepto: 'FRA-0007',
          moneda: 'USD',
        },
      ],
      candidatos: [cand({ id: 'v1' })],
    };
    const divisa = planConciliacionAutomatica({
      ...base,
      reglas: [regla({ puntuacionMinima: 60 })],
    });
    expect(divisa.emparejamientos[0]).toMatchObject({
      diferenciaCambio: 20,
      comision: 0,
    });
    const sinTercero = planConciliacionAutomatica({
      ...base,
      reglas: [regla({ puntuacionMinima: 60, exigirTercero: true })],
    });
    expect(sinTercero.emparejamientos).toEqual([]);
  });
});

describe('Fase 25: pólizas de crédito', () => {
  it('asientos de disposición, amortización, intereses y comisión', () => {
    const cuentas = (t: Parameters<typeof asientoMovimientoPoliza>[0]) =>
      asientoMovimientoPoliza(t, '100', 'x').map(
        (l) => `${l.cuenta}:${l.debe}/${l.haber}`,
      );
    expect(cuentas('disposicion')).toEqual([
      '5720:100.00/0.00',
      '5201:0.00/100.00',
    ]);
    expect(cuentas('amortizacion')).toEqual([
      '5201:100.00/0.00',
      '5720:0.00/100.00',
    ]);
    expect(cuentas('intereses')).toEqual([
      '6623:100.00/0.00',
      '5720:0.00/100.00',
    ]);
    expect(cuentas('comision')).toEqual([
      '6260:100.00/0.00',
      '5720:0.00/100.00',
    ]);
    const codigos = planContableBase().map((c) => c.codigo);
    expect(codigos).toEqual(
      expect.arrayContaining(['5201', '6623', '6680', '7680']),
    );
  });

  it('dispuesto: límite, reintegro y anulación', () => {
    expect(
      dispuestoTras({
        limite: 1000,
        dispuesto: 200,
        tipo: 'disposicion',
        importe: 300,
      }),
    ).toBe(50_000n);
    expect(
      codigo(() =>
        dispuestoTras({
          limite: 1000,
          dispuesto: 800,
          tipo: 'disposicion',
          importe: 300,
        }),
      ),
    ).toBe('CREDIT_LINE_LIMIT_EXCEEDED');
    expect(
      codigo(() =>
        dispuestoTras({
          limite: 1000,
          dispuesto: 100,
          tipo: 'amortizacion',
          importe: 300,
        }),
      ),
    ).toBe('CREDIT_LINE_REPAYMENT_EXCEEDED');
    expect(
      dispuestoTras({
        limite: 1000,
        dispuesto: 500,
        tipo: 'disposicion',
        importe: 300,
        anular: true,
      }),
    ).toBe(20_000n);
    expect(
      dispuestoTras({
        limite: 1000,
        dispuesto: 500,
        tipo: 'intereses',
        importe: 9,
      }),
    ).toBe(50_000n);
  });

  it('intereses por tramos sobre el dispuesto reconstruido (actual/360)', () => {
    const r = liquidacionInteresesPoliza({
      dispuestoActual: '30000.00',
      movimientos: [
        { fecha: '2026-11-01', tipo: 'disposicion', importe: '10000.00' },
        { fecha: '2026-11-16', tipo: 'disposicion', importe: '20000.00' },
      ],
      desde: '2026-11-01',
      hasta: '2026-12-01',
      tipoInteresPct: '3.600',
    });
    expect(r.tramos).toEqual([
      { desde: '2026-11-01', hasta: '2026-11-16', dias: 15, saldo: 10000 },
      { desde: '2026-11-16', hasta: '2026-12-01', dias: 15, saldo: 30000 },
    ]);
    // (10000·15 + 30000·15) · 3,6 % / 360 = 60,00
    expect(r.intereses).toBe(60);
    expect(r.aviso).toBeNull();
    expect(
      codigo(() =>
        liquidacionInteresesPoliza({
          dispuestoActual: 0,
          movimientos: [],
          desde: '2026-12-01',
          hasta: '2026-12-01',
          tipoInteresPct: 1,
        }),
      ),
    ).toBe('CREDIT_INTEREST_PERIOD_INVALID');
  });

  it('saldo reconstruido negativo no devenga y avisa', () => {
    const r = liquidacionInteresesPoliza({
      dispuestoActual: 0,
      movimientos: [
        { fecha: '2026-11-10', tipo: 'disposicion', importe: '100' },
      ],
      desde: '2026-11-01',
      hasta: '2026-11-11',
      tipoInteresPct: 5,
      base: 365,
    });
    expect(r.tramos[0].saldo).toBe(0);
    expect(r.aviso).not.toBeNull();
  });
});

describe('Fase 25: contratos', () => {
  it('importación, regla, movimiento de póliza e impresión de talones', () => {
    expect(
      importarCamtIsoSchema.safeParse({
        bankAccountId: crypto.randomUUID(),
        xml: 'x'.repeat(30),
        tipoCambio: 1.0845,
      }).success,
    ).toBe(true);
    expect(
      reglaConciliacionCreateSchema.parse({ nombre: 'Exacta' }),
    ).toMatchObject({
      prioridad: 100,
      toleranciaImporte: 0,
      ventanaDias: 7,
      puntuacionMinima: 75,
      tipos: ['vencimiento', 'liquidacion', 'remesa', 'devolucion', 'talon'],
    });
    expect(
      reglaConciliacionCreateSchema.safeParse({
        nombre: 'Mala',
        puntuacionMinima: 10,
      }).success,
    ).toBe(false);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'disposicion',
        fecha: '2026-12-01',
      }).success,
    ).toBe(false);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'intereses',
        fecha: '2026-12-01',
        periodoDesde: '2026-11-01',
        periodoHasta: '2026-12-01',
      }).success,
    ).toBe(true);
    expect(
      movimientoPolizaSchema.safeParse({
        tipo: 'comision',
        fecha: '2026-12-01',
        importe: 5,
        periodoDesde: '2026-11-01',
      }).success,
    ).toBe(false);
    const id = crypto.randomUUID();
    expect(
      marcarImpresionTalonesSchema.safeParse({
        talones: [{ id }],
        reimpresion: true,
      }).success,
    ).toBe(false);
    expect(
      marcarImpresionTalonesSchema.safeParse({ talones: [{ id }, { id }] })
        .success,
    ).toBe(false);
    expect(
      marcarImpresionTalonesSchema.parse({ talones: [{ id, version: 2 }] })
        .soporte,
    ).toBe('impresion');
  });
});
