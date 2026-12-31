import { describe, expect, it } from 'vitest';
import { ErrorBanca, generarSepaXml } from './banca';
import {
  conciliarMovimientosObra,
  cuentaNorma43CoincideIban,
  parseNorma43Exacto,
  previsionTesoreriaObra,
  repartirPorObra,
  validarVencimientosRemesaObra,
  verificarPain001,
} from './tesoreria-obra';

const OBRA = '11111111-1111-4111-8111-111111111111';
const OTRA = '22222222-2222-4222-8222-222222222222';
const IBAN_A = 'ES9121000418450200051332';
const IBAN_B = 'ES7921000813610123456789';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ErrorBanca).code;
  }
  return null;
};

/** Construye un fichero Norma 43 de 80 posiciones por registro. */
function norma43(p: {
  saldoInicial: bigint;
  movimientos: {
    fecha: string;
    importe: bigint;
    documento?: string;
    ref1?: string;
    concepto?: string;
  }[];
  saldoFinal?: bigint;
  totalDebe?: bigint;
}): string {
  const aammdd = (iso: string) => iso.slice(2).replaceAll('-', '');
  const imp = (c: bigint) => (c < 0n ? -c : c).toString().padStart(14, '0');
  const dh = (c: bigint) => (c < 0n ? '1' : '2');
  const id = `21000418${'0200051332'}`;
  const lineas = [
    `11${id}${aammdd('2026-12-01')}${aammdd('2026-12-31')}${dh(p.saldoInicial)}${imp(p.saldoInicial)}9783${'DINTEL OBRAS'.padEnd(26)}   `,
  ];
  let debe = 0n;
  let haber = 0n;
  let nd = 0;
  let nh = 0;
  for (const m of p.movimientos) {
    if (m.importe < 0n) {
      debe -= m.importe;
      nd++;
    } else {
      haber += m.importe;
      nh++;
    }
    lineas.push(
      `22    0418${aammdd(m.fecha)}${aammdd(m.fecha)}99001${dh(m.importe)}${imp(m.importe)}${(m.documento ?? '').padEnd(10)}${(m.ref1 ?? '').padEnd(12)}${''.padEnd(16)}`,
    );
    if (m.concepto)
      lineas.push(`2301${m.concepto.padEnd(38).slice(0, 38)}${''.padEnd(38)}`);
  }
  const final = p.saldoFinal ?? p.saldoInicial + haber - debe;
  lineas.push(
    `33${id}${String(nd).padStart(5, '0')}${imp(p.totalDebe ?? debe)}${String(nh).padStart(5, '0')}${imp(haber)}${dh(final)}${imp(final)}978    `,
  );
  lineas.push(`88${'9'.repeat(18)}${String(lineas.length).padStart(6, '0')}`);
  return lineas.map((l) => l.padEnd(80)).join('\r\n');
}

describe('reparto por obra', () => {
  it('reparte al céntimo por resto mayor y conserva el signo', () => {
    const r = repartirPorObra(100n, [
      { obraId: OBRA, baseCentimos: 1n },
      { obraId: OTRA, baseCentimos: 2n },
    ]);
    expect(r.get(OBRA)! + r.get(OTRA)!).toBe(100n);
    expect([r.get(OBRA), r.get(OTRA)]).toEqual([33n, 67n]);
    const n = repartirPorObra(-1n, [
      { obraId: OBRA, baseCentimos: 0n },
      { obraId: OTRA, baseCentimos: 0n },
    ]);
    expect([n.get(OBRA), n.get(OTRA)]).toEqual([-1n, 0n]);
  });
});

describe('previsión de tesorería por obra', () => {
  it('cruza cobros, pagos y retenciones por semana con el acumulado exacto', () => {
    const p = previsionTesoreriaObra({
      obraId: OBRA,
      desde: '2026-12-07',
      hasta: '2026-12-20',
      flujos: [
        {
          fecha: '2026-12-01',
          importeCentimos: 5_000n,
          clase: 'pago_proveedor',
        },
        { fecha: '2026-12-08', importeCentimos: 1_000_001n, clase: 'cobro' },
        {
          fecha: '2026-12-10',
          importeCentimos: 300_000n,
          clase: 'pago_subcontrata',
        },
        {
          fecha: '2026-12-15',
          importeCentimos: 50_000n,
          clase: 'retencion_cobrar',
        },
        {
          fecha: '2026-12-16',
          importeCentimos: 15_000n,
          clase: 'retencion_pagar',
        },
        { fecha: '2027-01-15', importeCentimos: 9n, clase: 'cobro' },
      ],
    });
    expect(p.periodos).toHaveLength(2);
    expect(p.atrasadoNetoCentimos).toBe('-5000');
    expect(p.periodos[0]).toMatchObject({
      inicio: '2026-12-07',
      fin: '2026-12-13',
      netoCentimos: '695001',
      acumuladoCentimos: '695001',
    });
    expect(p.periodos[1]).toMatchObject({
      fin: '2026-12-20',
      netoCentimos: '35000',
      acumuladoCentimos: '730001',
    });
    expect(p.netoCentimos).toBe('730001');
    expect(
      codigo(() =>
        previsionTesoreriaObra({
          obraId: OBRA,
          desde: '2026-12-20',
          hasta: '2026-12-07',
          flujos: [],
        }),
      ),
    ).toBe('TREASURY_RANGE_INVALID');
  });
});

describe('remesa de obra', () => {
  const v = {
    id: OBRA,
    obras: [OBRA],
    direccion: 'pago' as const,
    estado: 'previsto',
    facturaAprobada: true,
    pendienteCentimos: 12_345n,
    enRemesaViva: false,
  };
  it('bloquea doble remesado, obra ajena y vencimientos no remesables', () => {
    expect(validarVencimientosRemesaObra(OBRA, [v, { ...v, id: OTRA }])).toBe(
      24_690n,
    );
    expect(
      codigo(() =>
        validarVencimientosRemesaObra(OBRA, [{ ...v, enRemesaViva: true }]),
      ),
    ).toBe('SEPA_DUE_IN_REMITTANCE');
    expect(
      codigo(() =>
        validarVencimientosRemesaObra(OBRA, [{ ...v, obras: [OBRA, OTRA] }]),
      ),
    ).toBe('TREASURY_DUE_OTHER_PROJECT');
    expect(
      codigo(() =>
        validarVencimientosRemesaObra(OBRA, [{ ...v, direccion: 'cobro' }]),
      ),
    ).toBe('SEPA_DUE_INVALID');
  });

  it('verifica el pain.001 generado y detecta un CtrlSum alterado', () => {
    const xml = generarSepaXml(
      {
        tipo: 'transferencia',
        mensajeId: 'REM-2026-0001',
        creadoEl: '2026-12-08T10:00:00.000Z',
        fechaEjecucion: '2026-12-10',
        ordenante: { nombre: 'Dintel', nif: 'B12345678', iban: IBAN_A },
        partidas: [
          {
            endToEndId: 'REM-2026-0001-1',
            importe: '0.10',
            nombre: 'Proveedor',
            iban: IBAN_B,
            concepto: 'Factura 1',
          },
          {
            endToEndId: 'REM-2026-0001-2',
            importe: '0.20',
            nombre: 'Subcontrata',
            iban: IBAN_B,
            bic: 'CAIXESBBXXX',
            concepto: 'Factura 2',
          },
        ],
      },
      '2026-12-08',
    );
    expect(verificarPain001(xml)).toEqual({
      mensajeId: 'REM-2026-0001',
      numeroOperaciones: 2,
      ctrlSumCentimos: 30n,
      ibanOrdenante: IBAN_A,
    });
    expect(
      codigo(() =>
        verificarPain001(xml.replace(/<CtrlSum>0.30</, '<CtrlSum>0.31<')),
      ),
    ).toBe('SEPA_CTRLSUM_MISMATCH');
    expect(
      codigo(() => verificarPain001(xml.replace('pain.001.001.03', 'x'))),
    ).toBe('SEPA_XML_INVALID');
  });
});

describe('Norma 43 exacta', () => {
  const movimientos = [
    {
      fecha: '2026-12-10',
      importe: -30n,
      documento: '0000000001',
      ref1: 'REM20260001',
      concepto: 'TRANSFERENCIAS REM-2026-0001',
    },
    { fecha: '2026-12-11', importe: 123_456n, concepto: 'COBRO CERT 7' },
  ];

  it('lee saldos, totales y conceptos y casa la cuenta con el IBAN', () => {
    const [c] = parseNorma43Exacto(
      norma43({ saldoInicial: 1_000_000n, movimientos }),
    );
    expect(c).toMatchObject({
      saldoInicialCentimos: 1_000_000n,
      saldoFinalCentimos: 1_123_426n,
      totalDebeCentimos: 30n,
      totalHaberCentimos: 123_456n,
      apuntesDebe: 1,
      apuntesHaber: 1,
    });
    expect(c.movimientos[0]).toMatchObject({
      importeCentimos: -30n,
      fechaValor: '2026-12-10',
      documento: '0000000001',
      referencia1: 'REM20260001',
      concepto: 'TRANSFERENCIAS REM-2026-0001',
    });
    expect(cuentaNorma43CoincideIban(c, IBAN_A)).toBe(true);
    expect(cuentaNorma43CoincideIban(c, IBAN_B)).toBe(false);
  });

  it('rechaza totales, saldo final y número de registros descuadrados', () => {
    expect(
      codigo(() =>
        parseNorma43Exacto(
          norma43({ saldoInicial: 0n, movimientos, totalDebe: 31n }),
        ),
      ),
    ).toBe('N43_INVALID');
    expect(
      codigo(() =>
        parseNorma43Exacto(
          norma43({ saldoInicial: 0n, movimientos, saldoFinal: 1n }),
        ),
      ),
    ).toBe('N43_INVALID');
    const texto = norma43({ saldoInicial: 0n, movimientos });
    expect(
      codigo(() =>
        parseNorma43Exacto(texto.replace(/88(9{18})\d{6}/, '88$1000001')),
      ),
    ).toBe('N43_INVALID');
  });
});

describe('conciliación Norma 43 por obra', () => {
  const ids = [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  ];
  it('no enlaza un movimiento anterior a la emisión de la factura', () => {
    const estado = (fecha: string) =>
      conciliarMovimientosObra(
        [
          {
            id: 'm1',
            fecha,
            importeCentimos: 500n,
            texto: 'COBRO FRA-9',
            conciliado: false,
          },
        ],
        [
          {
            tipo: 'vencimiento',
            id: ids[0],
            importeCentimos: 500n,
            fecha: '2026-12-10',
            desde: '2026-12-10',
            referencias: ['FRA-9'],
            obraId: null,
          },
        ],
      )[0].estado;
    expect(estado('2026-12-09')).toBe('sin_candidato');
    expect(estado('2026-12-10')).toBe('exacta');
  });
  it('enlaza por referencia o importe y separa diferencias y ambigüedades', () => {
    const lineas = conciliarMovimientosObra(
      [
        {
          id: 'm1',
          fecha: '2026-12-10',
          importeCentimos: -30n,
          texto: 'REM-2026-0001',
          conciliado: false,
        },
        {
          id: 'm2',
          fecha: '2026-12-11',
          importeCentimos: 500n,
          texto: 'COBRO FRA-9',
          conciliado: false,
        },
        {
          id: 'm3',
          fecha: '2026-12-12',
          importeCentimos: -700n,
          texto: 'PAGO',
          conciliado: false,
        },
        {
          id: 'm4',
          fecha: '2026-12-12',
          importeCentimos: 1n,
          texto: 'X',
          conciliado: true,
        },
        {
          id: 'm5',
          fecha: '2026-12-13',
          importeCentimos: 999n,
          texto: 'NADA',
          conciliado: false,
        },
      ],
      [
        {
          tipo: 'remesa',
          id: ids[0],
          importeCentimos: -30n,
          fecha: '2026-12-10',
          referencias: ['REM-2026-0001'],
          obraId: OBRA,
        },
        {
          tipo: 'vencimiento',
          id: ids[1],
          importeCentimos: 499n,
          fecha: '2026-12-11',
          referencias: ['FRA-9'],
          obraId: OBRA,
        },
        {
          tipo: 'vencimiento',
          id: ids[2],
          importeCentimos: -700n,
          fecha: '2026-12-11',
          referencias: ['A-1'],
          obraId: OBRA,
        },
        {
          tipo: 'vencimiento',
          id: ids[3],
          importeCentimos: -700n,
          fecha: '2026-12-13',
          referencias: ['A-2'],
          obraId: OTRA,
        },
      ],
    );
    expect(
      lineas.map((l) => [l.movimientoId, l.estado, l.diferenciaCentimos]),
    ).toEqual([
      ['m1', 'exacta', 0n],
      ['m2', 'diferencia', 1n],
      ['m3', 'ambigua', 0n],
      ['m4', 'ya_conciliado', 0n],
      ['m5', 'sin_candidato', 0n],
    ]);
    expect(lineas[0]).toMatchObject({
      tipo: 'remesa',
      documentoId: ids[0],
      obraId: OBRA,
    });
    expect(lineas[2].candidatos).toEqual([ids[2], ids[3]]);
  });
});
