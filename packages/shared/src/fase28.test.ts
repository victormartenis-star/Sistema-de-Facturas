import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  cadenaCanonicaAlta,
  efacturaAcuseSchema,
  fechaEjecucionInvalida,
  fechaHoraHuso,
  huellaRegistroAlta,
  nifValido,
  puedeTransitarEFactura,
  puedeTransitarRegistro,
  registroFiscalRespuestaSchema,
  reglaLiquidacionAutoCreateSchema,
  seleccionarVencimientosAuto,
  sha256Hex,
  tipoFacturaFiscal,
  validarEFactura,
  verificarCadenaFiscal,
  type DatosHuellaAlta,
  type EntradaValidacionEFactura,
  type RegistroCadena,
  type ReglaLiquidacionAuto,
  type VencimientoCandidato,
} from './fase28';

const nodeSha = (t: string) =>
  createHash('sha256').update(t, 'utf8').digest('hex');

describe('Fase 28 — NIF y SHA-256 puros', () => {
  it('valida DNI, NIE y CIF con su control', () => {
    expect(nifValido('12345678Z')).toBe(true);
    expect(nifValido('12345678A')).toBe(false);
    expect(nifValido('X1234567L')).toBe(true);
    expect(nifValido('B12345674')).toBe(true);
    expect(nifValido('B12345678')).toBe(false);
    expect(nifValido('Q2826000H')).toBe(true);
    expect(nifValido('Q28260008')).toBe(false);
    expect(nifValido('ES B-12345674')).toBe(true);
    expect(nifValido(null)).toBe(false);
  });

  it('SHA-256 idéntico a node:crypto (ASCII, UTF-8 y bloques múltiples)', () => {
    const casos = [
      '',
      'abc',
      'Construcción · Señal € 𝄞',
      'x'.repeat(55),
      'x'.repeat(56),
      'y'.repeat(64),
      'z'.repeat(1000),
      'roto \uD800 sustituto',
    ];
    for (const c of casos) expect(sha256Hex(c)).toBe(nodeSha(c));
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

const base: EntradaValidacionEFactura = {
  kind: 'venta',
  status: 'aprobada',
  invoiceNumber: 'F-2026-001',
  issueDate: '2026-11-30',
  hoy: '2026-12-03',
  emisor: { nif: 'B12345674', nombre: 'Constructora' },
  receptor: { nif: 'Q2826000H', nombre: 'Ayuntamiento' },
  lineas: [
    { descripcion: 'Obra 1', base: '1000.10', vatPct: 21 },
    { descripcion: 'Obra 2', base: '333.33', vatPct: 10 },
  ],
  isp: false,
  base: '1333.43',
  cuota: '243.35',
  total: '1576.78',
  retencionPct: 5,
  retencion: '66.67',
  rectificativa: null,
  firmaConfigurada: false,
  direccionEstructurada: false,
};

describe('Fase 28 — validación previa de la e-factura', () => {
  it('una factura cuadrada es válida (avisos de firma y dirección)', () => {
    const r = validarEFactura(base);
    expect(r.errores).toEqual([]);
    expect(r.valida).toBe(true);
    expect(r.avisos.map((a) => a.codigo)).toEqual([
      'EFACTURA_DIRECCION_RELLENO',
      'EFACTURA_SIN_FIRMA',
    ]);
    // 1000,10 × 21 % = 210,02 (210,021) y 333,33 × 10 % = 33,33.
    expect(r.calculado).toEqual({
      baseCentimos: 133343n,
      cuotaCentimos: 24335n,
      totalCentimos: 157678n,
      retencionCentimos: 6667n,
    });
  });

  it('detecta descuadres al céntimo, NIF, número, fecha, ISP y rectificativa', () => {
    const r = validarEFactura({
      ...base,
      kind: 'compra',
      status: 'borrador',
      invoiceNumber: 'X'.repeat(21),
      issueDate: '2026-12-04',
      emisor: { nif: 'B12345678', nombre: 'Constructora' },
      cuota: '243.36',
      total: '1576.79',
      retencion: '66.66',
      rectificativa: { reasonCode: null, tipo: 'I' },
    });
    expect(r.valida).toBe(false);
    expect(r.errores.map((e) => e.codigo)).toEqual([
      'EFACTURA_NO_VENTA',
      'EFACTURA_ESTADO_NO_EMITIDA',
      'EFACTURA_NIF_EMISOR_INVALIDO',
      'EFACTURA_NUMERO_INVALIDO',
      'EFACTURA_FECHA_INVALIDA',
      'EFACTURA_CUOTA_DESCUADRADA',
      'EFACTURA_RETENCION_DESCUADRADA',
      'EFACTURA_RECTIFICATIVA_INCOMPLETA',
    ]);
    const isp = validarEFactura({
      ...base,
      isp: true,
      cuota: '1.00',
      total: '1334.43',
    });
    expect(isp.errores.map((e) => e.codigo)).toEqual([
      'EFACTURA_ISP_CON_CUOTA',
    ]);
    const sinLineas = validarEFactura({
      ...base,
      lineas: [],
      base: '1333.43',
    });
    expect(sinLineas.errores.map((e) => e.codigo)).toContain(
      'EFACTURA_SIN_LINEAS',
    );
    expect(sinLineas.errores.map((e) => e.codigo)).toContain(
      'EFACTURA_BASE_DESCUADRADA',
    );
  });

  it('máquina de estados y esquemas de envío/acuse', () => {
    expect(puedeTransitarEFactura('generada', 'enviada')).toBe(true);
    expect(puedeTransitarEFactura('enviada', 'anulada')).toBe(false);
    expect(puedeTransitarEFactura('aceptada', 'rechazada')).toBe(false);
    expect(
      efacturaAcuseSchema.safeParse({ resultado: 'rechazada' }).success,
    ).toBe(false);
    expect(
      efacturaAcuseSchema.safeParse({ resultado: 'aceptada' }).success,
    ).toBe(true);
  });
});

const datos = (n: number, extra: Partial<DatosHuellaAlta> = {}) =>
  ({
    nifEmisor: 'B12345674',
    numSerie: `F-${n}`,
    fechaExpedicion: '2026-11-30',
    tipoFactura: 'F1',
    cuotaTotalCentimos: 2100n * BigInt(n),
    importeTotalCentimos: 12100n * BigInt(n),
    fechaHoraHuso: '2026-12-03T10:00:00+00:00',
    ...extra,
  }) satisfies DatosHuellaAlta;

function cadena(n: number): RegistroCadena[] {
  const out: RegistroCadena[] = [];
  let anterior = '';
  for (let i = 1; i <= n; i++) {
    const d = datos(i);
    const huella = huellaRegistroAlta(d, anterior);
    out.push({
      id: `r${i}`,
      secuencia: i,
      huella,
      huellaAnterior: anterior,
      datos: d,
    });
    anterior = huella;
  }
  return out;
}

describe('Fase 28 — huella encadenada SII / VeriFactu', () => {
  it('cadena canónica, huella en mayúsculas y determinismo', () => {
    const d = datos(1, {
      cuotaTotalCentimos: -2100n,
      importeTotalCentimos: -12100n,
      tipoFactura: 'R4',
    });
    const c = cadenaCanonicaAlta(d, 'ABC');
    expect(c).toBe(
      'IDEmisorFactura=B12345674&NumSerieFactura=F-1&FechaExpedicionFactura=30-11-2026&TipoFactura=R4&CuotaTotal=-21.00&ImporteTotal=-121.00&Huella=ABC&FechaHoraHusoGenRegistro=2026-12-03T10:00:00+00:00',
    );
    const h = huellaRegistroAlta(d, 'ABC');
    expect(h).toBe(nodeSha(c).toUpperCase());
    expect(huellaRegistroAlta(d, 'ABC')).toBe(h);
    expect(huellaRegistroAlta(d, 'ABD')).not.toBe(h);
    expect(fechaHoraHuso(new Date('2026-12-03T10:00:00.123Z'))).toBe(
      '2026-12-03T10:00:00+00:00',
    );
  });

  it('verifica la cadena y señala el eslabón roto', () => {
    const ok = verificarCadenaFiscal(cadena(4));
    expect(ok.integra).toBe(true);
    expect(ok.registros).toBe(4);
    expect(ok.ultimaHuella).toBe(cadena(4)[3]!.huella);
    expect(verificarCadenaFiscal([]).integra).toBe(true);

    const manipulada = cadena(4);
    manipulada[1] = {
      ...manipulada[1]!,
      datos: { ...manipulada[1]!.datos, importeTotalCentimos: 1n },
    };
    expect(verificarCadenaFiscal(manipulada).rotoEn).toEqual({
      id: 'r2',
      secuencia: 2,
      motivo: 'HUELLA',
    });
    const reenlazada = cadena(3);
    reenlazada[2] = { ...reenlazada[2]!, huellaAnterior: 'X' };
    expect(verificarCadenaFiscal(reenlazada).rotoEn?.motivo).toBe(
      'HUELLA_ANTERIOR',
    );
    const hueco = cadena(3).filter((r) => r.secuencia !== 2);
    expect(verificarCadenaFiscal(hueco).rotoEn?.motivo).toBe('SECUENCIA');
  });

  it('tipo de factura, transiciones y respuestas', () => {
    expect(tipoFacturaFiscal({ rectificativa: false, motivo: null })).toBe(
      'F1',
    );
    expect(tipoFacturaFiscal({ rectificativa: true, motivo: 'R3' })).toBe('R3');
    expect(tipoFacturaFiscal({ rectificativa: true, motivo: null })).toBeNull();
    expect(puedeTransitarRegistro('pendiente', 'remitido')).toBe(true);
    expect(puedeTransitarRegistro('error_envio', 'remitido')).toBe(true);
    expect(puedeTransitarRegistro('aceptado', 'subsanado')).toBe(false);
    expect(puedeTransitarRegistro('rechazado', 'subsanado')).toBe(true);
    expect(puedeTransitarRegistro('pendiente', 'aceptado')).toBe(false);
    expect(
      registroFiscalRespuestaSchema.safeParse({ resultado: 'rechazado' })
        .success,
    ).toBe(false);
  });
});

const venc = (p: Partial<VencimientoCandidato>): VencimientoCandidato => ({
  id: p.id ?? 'v',
  invoiceId: 'f1',
  direction: 'pago',
  kind: 'ordinario',
  paymentInstrument: 'transferencia',
  dueDate: '2026-12-01',
  amount: '100.00',
  settledAmount: '0',
  status: 'previsto',
  invoiceStatus: 'aprobada',
  projectIds: ['o1'],
  ...p,
});

const regla: ReglaLiquidacionAuto = {
  direccion: 'pago',
  paymentInstrument: 'transferencia',
  importeMaximoCentimos: 50000n,
  horizonteDias: 5,
  incluirRetenciones: false,
  projectId: null,
};

describe('Fase 28 — selección de vencimientos para liquidar', () => {
  it('filtra, omite con motivo y ordena de forma determinista', () => {
    const vs = [
      venc({ id: 'b', dueDate: '2026-12-08', settledAmount: '40.10' }),
      venc({ id: 'a', dueDate: '2026-12-08' }),
      venc({ id: 'tarde', dueDate: '2026-12-09' }),
      venc({ id: 'cobro', direction: 'cobro' }),
      venc({ id: 'pagado', status: 'pagado', settledAmount: '100.00' }),
      venc({ id: 'confirming', paymentInstrument: 'confirming' }),
      venc({ id: 'ret', kind: 'retencion' }),
      venc({ id: 'grande', amount: '500.01' }),
      venc({ id: 'neg', amount: '-50.00' }),
      venc({ id: 'anulada', invoiceStatus: 'anulada' }),
      venc({ id: 'ajena', projectIds: ['o2'] }),
      venc({ id: 'c', dueDate: '2026-11-15' }),
    ];
    const copia = JSON.parse(JSON.stringify(vs));
    const r = seleccionarVencimientosAuto(vs, regla, {
      fecha: '2026-12-03',
      obrasAccesibles: ['o1'],
    });
    expect(vs).toEqual(copia);
    expect(r.fechaLimite).toBe('2026-12-08');
    expect(
      r.seleccionados.map((s) => [s.milestoneId, s.importeCentimos]),
    ).toEqual([
      ['c', 10000n],
      ['a', 10000n],
      ['b', 5990n],
    ]);
    expect(r.totalCentimos).toBe(25990n);
    expect(r.omitidos.map((o) => [o.milestoneId, o.codigo])).toEqual([
      ['anulada', 'FACTURA_NO_LIQUIDABLE'],
      ['grande', 'IMPORTE_SUPERA_MAXIMO'],
      ['neg', 'VENCIMIENTO_NEGATIVO'],
    ]);
  });

  it('sin restricción de obras, retenciones incluidas y obra fijada', () => {
    const r = seleccionarVencimientosAuto(
      [
        venc({ id: 'ret', kind: 'retencion' }),
        venc({ id: 'x', projectIds: ['o2'] }),
      ],
      {
        ...regla,
        incluirRetenciones: true,
        importeMaximoCentimos: null,
        projectId: 'o1',
        paymentInstrument: null,
      },
      { fecha: '2026-12-03', obrasAccesibles: null },
    );
    expect(r.seleccionados.map((s) => s.milestoneId)).toEqual(['ret']);
  });

  it('fecha futura y esquema de regla', () => {
    expect(fechaEjecucionInvalida('2026-12-04', '2026-12-03')?.codigo).toBe(
      'LIQ_AUTO_FECHA_FUTURA',
    );
    expect(fechaEjecucionInvalida('2026-12-03', '2026-12-03')).toBeNull();
    const ok = reglaLiquidacionAutoCreateSchema.safeParse({
      nombre: 'Pagos semanales',
      direccion: 'pago',
      bankAccountId: '00000000-0000-4000-8000-000000000000',
      importeMaximo: 1500.5,
    });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data.horizonteDias).toBe(0);
    expect(
      reglaLiquidacionAutoCreateSchema.safeParse({
        nombre: 'x',
        direccion: 'pago',
        bankAccountId: '00000000-0000-4000-8000-000000000000',
        importeMaximo: 10.005,
      }).success,
    ).toBe(false);
    expect(
      reglaLiquidacionAutoCreateSchema.safeParse({
        nombre: 'x',
        direccion: 'pago',
        bankAccountId: '00000000-0000-4000-8000-000000000000',
        horizonteDias: 91,
      }).success,
    ).toBe(false);
  });
});
