import { describe, expect, it } from 'vitest';
import {
  aplicarEscenario,
  disponibleCreditoEn,
  escenariosLiquidez,
  flujosVencimientoCredito,
  parametrosEscenarios,
  parseCamt053,
  parsePain002,
  parsearXml,
  planEstadoRemesa,
  textoXml,
  validarConfiguracionLiquidez,
  type LineaCreditoEntrada,
} from './banca-electronica';
import { parseBankStatement } from './bank-reconciliation';
import type { FlujoLiquidez } from './banca';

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
  ref: string,
  extra = '',
  sts = '<Sts><Cd>BOOK</Cd></Sts>',
) => `
      <Ntry>
        <NtryRef>${ref}</NtryRef>
        <Amt Ccy="EUR">${importe}</Amt>
        <CdtDbtInd>${ind}</CdtDbtInd>
        ${sts}
        <BookgDt><Dt>${fecha}</Dt></BookgDt>
        <ValDt><Dt>${fecha}</Dt></ValDt>
        <AcctSvcrRef>${ref}</AcctSvcrRef>
        ${extra}
      </Ntry>`;

const camt = (entradas: string, apertura = '1000.00', cierre = '1890.00') =>
  `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>CAMT-0001</MsgId><CreDtTm>2026-11-30T20:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>EXT-2026-11-30</Id>
      <Acct><Id><IBAN>ES91 2100 0418 4502 0005 1332</IBAN></Id><Ccy>EUR</Ccy></Acct>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${apertura}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-29</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${cierre}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>
      ${entradas}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

const tx = (ustrd: string, e2e: string, deudor: string) => `
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>${e2e}</EndToEndId></Refs>
          <RltdPties><Dbtr><Nm>${deudor}</Nm></Dbtr></RltdPties>
          <RmtInf><Ustrd>${ustrd}</Ustrd></RmtInf>
        </TxDtls></NtryDtls>`;

describe('Fase 15: lector XML', () => {
  it('quita prefijos, decodifica entidades y CDATA, y lee atributos', () => {
    const doc = parsearXml(
      String.fromCharCode(0xfeff) +
        '<?xml version="1.0"?><a:Doc xmlns:a="x"><a:B c="1&amp;2">Tom &amp; Jerry &#233;</a:B><C><![CDATA[<raw>]]></C></a:Doc>',
    );
    expect(doc.nombre).toBe('Doc');
    expect(doc.hijos[0].atributos.c).toBe('1&2');
    expect(textoXml(doc, 'B')).toBe('Tom & Jerry é');
    expect(textoXml(doc, 'C')).toBe('<raw>');
  });

  it('rechaza DOCTYPE (XXE), etiquetas cruzadas y documentos sin cerrar', () => {
    expect(
      codigo(() =>
        parsearXml(
          '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>',
        ),
      ),
    ).toBe('BANK_XML_INVALID');
    expect(codigo(() => parsearXml('<a><b></a></b>'))).toBe('BANK_XML_INVALID');
    expect(codigo(() => parsearXml('<a><b></b>'))).toBe('BANK_XML_INVALID');
  });
});

describe('Fase 15: camt.053', () => {
  const xml = camt(
    ntry(
      '1210.00',
      'CRDT',
      '2026-11-30',
      'BANKREF-1',
      tx('Factura FV-1', 'E2E-1', 'Promotora Sol SA'),
    ) +
      ntry('320.00', 'DBIT', '2026-11-30', 'BANKREF-2') +
      ntry('99.00', 'DBIT', '2026-11-30', 'BANKREF-3', '', '<Sts>PDNG</Sts>'),
  );

  it('importa solo lo contabilizado, con signo, referencia y concepto únicos', () => {
    const r = parseCamt053(xml);
    expect(r.mensajeId).toBe('CAMT-0001');
    const [e] = r.extractos;
    expect(e).toMatchObject({
      id: 'EXT-2026-11-30',
      iban: 'ES9121000418450200051332',
      saldoApertura: 1000,
      saldoCierre: 1890,
      fechaCierre: '2026-11-30',
      omitidos: 1,
    });
    expect(e.movimientos).toEqual([
      {
        transactionDate: '2026-11-30',
        valueDate: '2026-11-30',
        amount: 1210,
        concept: 'Factura FV-1 · Promotora Sol SA · E2E E2E-1 · Ref BANKREF-1',
        balanceAfter: null,
        bankReference: 'BANKREF-1',
        endToEndId: 'E2E-1',
      },
      expect.objectContaining({
        amount: -320,
        bankReference: 'BANKREF-2',
        concept: 'Movimiento · Ref BANKREF-2',
      }),
    ]);
    // Determinista: mismo fichero, mismo resultado.
    expect(parseCamt053(xml)).toEqual(r);
    // Integrado en el parser genérico de extractos.
    expect(parseBankStatement('camt053', xml)).toHaveLength(2);
  });

  it('rechaza descuadres de saldo, otras monedas e importes mal formados', () => {
    expect(
      codigo(() =>
        parseCamt053(
          camt(ntry('10.00', 'CRDT', '2026-11-30', 'R'), '0.00', '10.01'),
        ),
      ),
    ).toBe('BANK_STATEMENT_BALANCE_MISMATCH');
    expect(
      codigo(() =>
        parseCamt053(
          camt(
            ntry('10.00', 'CRDT', '2026-11-30', 'R'),
            '0.00',
            '10.00',
          ).replace('<Amt Ccy="EUR">10.00</Amt>', '<Amt Ccy="USD">10.00</Amt>'),
        ),
      ),
    ).toBe('BANK_STATEMENT_CURRENCY_UNSUPPORTED');
    expect(
      codigo(() =>
        parseCamt053(camt(ntry('1,5', 'CRDT', '2026-11-30', 'R'), '0', '0')),
      ),
    ).toBe('BANK_STATEMENT_INVALID');
    expect(codigo(() => parseCamt053('<Document><Otro/></Document>'))).toBe(
      'BANK_STATEMENT_INVALID',
    );
  });
});

const pain002 = (
  txs: string,
  grp = '',
  orgnl = 'REM-2026-0001',
) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.002.001.03">
  <CstmrPmtStsRpt>
    <GrpHdr><MsgId>STS-1</MsgId><CreDtTm>2026-11-28T09:00:00</CreDtTm></GrpHdr>
    <OrgnlGrpInfAndSts>
      <OrgnlMsgId>${orgnl}</OrgnlMsgId>
      <OrgnlMsgNmId>pain.008.001.02</OrgnlMsgNmId>
      ${grp}
    </OrgnlGrpInfAndSts>
    <OrgnlPmtInfAndSts>
      <OrgnlPmtInfId>REM-2026-0001</OrgnlPmtInfId>
      ${txs}
    </OrgnlPmtInfAndSts>
  </CstmrPmtStsRpt>
</Document>`;

const txSts = (e2e: string, sts: string, rsn = '') =>
  `<TxInfAndSts><OrgnlEndToEndId>${e2e}</OrgnlEndToEndId><TxSts>${sts}</TxSts>${
    rsn ? `<StsRsnInf><Rsn><Cd>${rsn}</Cd></Rsn></StsRsnInf>` : ''
  }</TxInfAndSts>`;

describe('Fase 15: pain.002', () => {
  const partidas = [
    { id: 'p1', endToEndId: 'REM-2026-0001-0001', estado: 'incluida' },
    { id: 'p2', endToEndId: 'REM-2026-0001-0002', estado: 'incluida' },
    { id: 'p3', endToEndId: 'REM-2026-0001-0003', estado: 'devuelta' },
  ];

  it('lee el estado por partida con su motivo y decide qué devolver', () => {
    const inf = parsePain002(
      pain002(
        txSts('REM-2026-0001-0001', 'ACSC') +
          txSts('REM-2026-0001-0002', 'RJCT', 'AM04') +
          txSts('REM-2026-0001-0003', 'RJCT', 'MD06'),
        '<GrpSts>PART</GrpSts>',
      ),
    );
    expect(inf).toMatchObject({
      mensajeId: 'STS-1',
      fecha: '2026-11-28',
      mensajeOriginalId: 'REM-2026-0001',
      estadoGrupo: 'PART',
    });
    expect(inf.partidas[1]).toEqual({
      endToEndId: 'REM-2026-0001-0002',
      estado: 'RJCT',
      motivo: 'AM04 Fondos insuficientes',
    });
    const { lineas } = planEstadoRemesa({
      numeroRemesa: 'REM-2026-0001',
      informe: inf,
      partidas,
    });
    expect(lineas.map((l) => [l.partidaId, l.accion])).toEqual([
      ['p1', 'aceptar'],
      ['p2', 'rechazar'],
      ['p3', 'sin_cambios'],
    ]);
    expect(lineas[2].aviso).toBe('La partida ya estaba devuelta');
  });

  it('un rechazo de grupo sin detalle se aplica a todas las partidas vivas', () => {
    const inf = parsePain002(
      pain002(
        '',
        '<GrpSts>RJCT</GrpSts><StsRsnInf><Rsn><Cd>FF01</Cd></Rsn></StsRsnInf>',
      ),
    );
    const { lineas } = planEstadoRemesa({
      numeroRemesa: 'REM-2026-0001',
      informe: inf,
      partidas: partidas.slice(0, 2),
    });
    expect(lineas.map((l) => l.accion)).toEqual(['rechazar', 'rechazar']);
    expect(lineas[0].motivo).toBe('FF01 Formato del fichero no válido');
  });

  it('rechaza informes de otra remesa, partidas ajenas y estados contradictorios', () => {
    const otra = parsePain002(pain002(txSts('X', 'ACCP'), '', 'REM-2026-0099'));
    expect(
      codigo(() =>
        planEstadoRemesa({
          numeroRemesa: 'REM-2026-0001',
          informe: otra,
          partidas,
        }),
      ),
    ).toBe('SEPA_STATUS_REPORT_MISMATCH');
    const ajena = parsePain002(pain002(txSts('NO-ES-MIA', 'RJCT')));
    expect(
      codigo(() =>
        planEstadoRemesa({
          numeroRemesa: 'REM-2026-0001',
          informe: ajena,
          partidas,
        }),
      ),
    ).toBe('SEPA_STATUS_REPORT_UNKNOWN_ITEM');
    expect(
      codigo(() =>
        parsePain002(
          pain002(
            txSts('REM-2026-0001-0001', 'ACCP') +
              txSts('REM-2026-0001-0001', 'RJCT'),
          ),
        ),
      ),
    ).toBe('SEPA_STATUS_REPORT_INVALID');
    expect(
      codigo(() => parsePain002(pain002(txSts('REM-2026-0001-0001', 'XXXX')))),
    ).toBe('SEPA_STATUS_REPORT_INVALID');
  });
});

describe('Fase 15: liquidez con pólizas y escenarios', () => {
  const poliza: LineaCreditoEntrada = {
    id: 'l1',
    limite: '50000.00',
    dispuesto: '20000.00',
    inicio: '2026-01-01',
    vencimiento: '2026-12-15',
    activa: true,
  };

  it('disponible por día hasta el vencimiento y devolución de lo dispuesto', () => {
    expect(disponibleCreditoEn([poliza], '2026-12-01')).toBe(3_000_000n);
    expect(disponibleCreditoEn([poliza], '2026-12-15')).toBe(0n);
    expect(
      disponibleCreditoEn([{ ...poliza, activa: false }], '2026-12-01'),
    ).toBe(0n);
    expect(
      flujosVencimientoCredito([poliza], '2026-12-01', '2026-12-31'),
    ).toEqual([
      { fecha: '2026-12-15', importe: '-20000.00', categoria: 'polizas' },
    ]);
    expect(
      flujosVencimientoCredito([poliza], '2026-12-16', '2026-12-31'),
    ).toEqual([]);
  });

  const flujos: FlujoLiquidez[] = [
    { fecha: '2026-12-05', importe: '10000.00', categoria: 'cobros' },
    { fecha: '2026-12-10', importe: '-40000.00', categoria: 'pagos' },
    { fecha: '2026-12-20', importe: '-5000.00', categoria: 'compras' },
  ];

  it('aplica el escenario sin mutar los flujos (cobro reducido y retrasado, compras parciales)', () => {
    const copia = JSON.parse(JSON.stringify(flujos));
    const p = aplicarEscenario(flujos, {
      cobrosPct: 80,
      retrasoCobrosDias: 30,
      comprasPct: 90,
    });
    expect(flujos).toEqual(copia);
    expect(p).toEqual([
      { fecha: '2027-01-04', importe: '8000.00', categoria: 'cobros' },
      { fecha: '2026-12-10', importe: '-40000.00', categoria: 'pagos' },
      { fecha: '2026-12-20', importe: '-4500.00', categoria: 'compras' },
    ]);
  });

  it('tres escenarios: tensión cubierta con crédito en el base, sin cubrir en el pesimista', () => {
    const r = escenariosLiquidez({
      desde: '2026-12-01',
      horizontes: [30],
      saldoInicial: '5000.00',
      flujos: [
        ...flujos,
        ...flujosVencimientoCredito([poliza], '2026-12-01', '2026-12-31'),
      ],
      lineasCredito: [poliza],
      parametros: parametrosEscenarios({
        pesimistaCobrosPct: 50,
        pesimistaRetrasoDias: 45,
        optimistaComprasPct: 0,
      }),
    });
    expect(r.map((e) => e.escenario)).toEqual([
      'optimista',
      'base',
      'pesimista',
    ]);
    const base = r[1].horizontes[0];
    // 5.000 + 10.000 − 40.000 = −25.000 el día 10 (+30.000 de crédito → 5.000);
    // el 15 vence la póliza (−20.000 y sin disponible): −45.000; el 20, las
    // compras (−5.000): −50.000 sin crédito que lo cubra.
    expect(base).toMatchObject({
      saldoMinimo: -50000,
      tension: true,
      creditoDisponible: 0,
      liquidezMinima: -50000,
      tensionConCredito: true,
    });
    const optimista = r[0].horizontes[0];
    expect(optimista.saldoFinal).toBe(-45000);
    const pesimista = r[2].horizontes[0];
    expect(pesimista.porCategoria.cobros.entradas).toBe(0);
    // Con la póliza viva todo el horizonte, el crédito cubre la tensión.
    const larga = escenariosLiquidez({
      desde: '2026-12-01',
      horizontes: [7, 30],
      saldoInicial: '5000.00',
      flujos,
      lineasCredito: [{ ...poliza, vencimiento: '2027-12-31' }],
      parametros: parametrosEscenarios({
        pesimistaCobrosPct: 100,
        pesimistaRetrasoDias: 0,
        optimistaComprasPct: 100,
      }),
    })[1].horizontes[1];
    expect(larga).toMatchObject({
      saldoMinimo: -30000,
      liquidezMinima: 0,
      cubiertaConCredito: true,
      tensionConCredito: false,
      creditoDisponible: 30000,
    });
  });

  it('valida y normaliza la configuración de horizontes', () => {
    expect(
      validarConfiguracionLiquidez({
        horizontes: '180, 7,30',
        plazoCobroDias: 90,
        plazoPagoDias: 45,
        pesimistaCobrosPct: 75,
        pesimistaRetrasoDias: 30,
        optimistaComprasPct: 90,
      }).horizontes,
    ).toBe('7,30,180');
    expect(
      codigo(() =>
        validarConfiguracionLiquidez({
          horizontes: '0,400',
          plazoCobroDias: 90,
          plazoPagoDias: 45,
          pesimistaCobrosPct: 75,
          pesimistaRetrasoDias: 30,
          optimistaComprasPct: 90,
        }),
      ),
    ).toBe('LIQ_HORIZON_INVALID');
  });
});
