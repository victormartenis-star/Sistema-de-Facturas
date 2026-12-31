import { describe, expect, it } from 'vitest';
import { computeInvoiceAmounts } from './calculo';
import { toCents } from './dinero';
import { nifValido } from './fase28';
import {
  ErrorB2b,
  baseLineaB2bCentimos,
  calcularFacturaB2b,
  exigirTransicionTransporte,
  facturaB2bCreateSchema,
  facturaB2bRectificarSchema,
  formatearNumeroB2b,
  lineasRectificacionTotal,
  totalesTransporte,
  transporteCreateSchema,
  validarRectificacionB2b,
  validarVinculoTransporte,
} from './facturacion-b2b';

const OBRA = '00000000-0000-4000-8000-000000000001';
const CLIENTE = '00000000-0000-4000-8000-000000000002';
const codigo = (e: () => unknown) => {
  try {
    e();
  } catch (err) {
    return (err as ErrorB2b).code;
  }
  return null;
};

describe('cálculo BigInt de facturas B2B', () => {
  it('redondea la base de línea half-up simétrico en x,xx5', () => {
    // 1 ud × 10,0050 € = 10,005 € → 10,01 €; en negativo → −10,01 €.
    expect(baseLineaB2bCentimos(1000n, 100_050n)).toBe(1001n);
    expect(baseLineaB2bCentimos(-1000n, 100_050n)).toBe(-1001n);
    // 2,5 ud × 3,3333 € = 8,33325 € → 8,33 €.
    expect(baseLineaB2bCentimos(2500n, 33_333n)).toBe(833n);
  });

  it('desglosa IVA 0/4/10/21 por tipo, con retención sobre la base', () => {
    const r = calcularFacturaB2b({
      isp: false,
      retencionBp: 500,
      lineas: [
        {
          cantidadMilesimas: '1000',
          precioDiezmilesimas: '1000050',
          tipoIvaBp: 2100,
        },
        {
          cantidadMilesimas: '1000',
          precioDiezmilesimas: '1000050',
          tipoIvaBp: 2100,
        },
        {
          cantidadMilesimas: '3000',
          precioDiezmilesimas: '15',
          tipoIvaBp: 1000,
        },
        {
          cantidadMilesimas: '1000',
          precioDiezmilesimas: '12345',
          tipoIvaBp: 400,
        },
        {
          cantidadMilesimas: '1000',
          precioDiezmilesimas: '9999',
          tipoIvaBp: 0,
        },
      ],
    });
    // 100,005 → 100,01 por línea: el redondeo es por línea y el IVA por tipo.
    expect(r.basesLinea).toEqual([10001n, 10001n, 0n, 123n, 100n]);
    expect(r.desglose).toEqual([
      { tipoIvaBp: 0, base: 100n, cuota: 0n },
      { tipoIvaBp: 400, base: 123n, cuota: 5n },
      { tipoIvaBp: 1000, base: 0n, cuota: 0n },
      { tipoIvaBp: 2100, base: 20002n, cuota: 4200n },
    ]);
    expect(r.base).toBe(20225n);
    expect(r.iva).toBe(4205n);
    expect(r.retencion).toBe(1011n);
    expect(r.total).toBe(24430n);
    expect(r.liquido).toBe(23419n);
  });

  it('con ISP el IVA repercutido es cero y se informa la autorrepercusión', () => {
    const r = calcularFacturaB2b({
      isp: true,
      retencionBp: 0,
      lineas: [
        {
          cantidadMilesimas: '1000',
          precioDiezmilesimas: '2500500',
          tipoIvaBp: 2100,
        },
      ],
    });
    expect(r.iva).toBe(0n);
    expect(r.ivaAutorrepercutido).toBe(5251n);
    expect(r.total).toBe(25005n);
  });

  it('cuadra al céntimo con computeInvoiceAmounts (la factura materializada)', () => {
    const lineas = [
      {
        cantidadMilesimas: '1333',
        precioDiezmilesimas: '77777',
        tipoIvaBp: 2100,
      },
      {
        cantidadMilesimas: '7',
        precioDiezmilesimas: '1234567',
        tipoIvaBp: 1000,
      },
      {
        cantidadMilesimas: '1000',
        precioDiezmilesimas: '500050',
        tipoIvaBp: 2100,
      },
    ];
    for (const isp of [false, true]) {
      const r = calcularFacturaB2b({ isp, retencionBp: 750, lineas });
      const inv = computeInvoiceAmounts(
        lineas.map((l, i) => ({
          baseAmount: Number(r.basesLinea[i]) / 100,
          vatPct: l.tipoIvaBp / 100,
        })),
        isp,
        7.5,
      );
      expect(toCents(inv.baseAmount)).toBe(r.base);
      expect(toCents(inv.vatAmount)).toBe(r.iva);
      expect(toCents(inv.totalAmount)).toBe(r.total);
      expect(toCents(inv.retentionAmount)).toBe(r.retencion);
    }
  });

  it('numera sin huecos con prefijo, año y seis dígitos', () => {
    expect(formatearNumeroB2b('FB', 2026, 7)).toBe('FB-2026-000007');
    expect(codigo(() => formatearNumeroB2b('FB', 2026, 1_000_000))).toBe(
      'B2B_SERIES_EXHAUSTED',
    );
  });
});

describe('rectificativas B2B', () => {
  const original = {
    estado: 'emitida' as const,
    esRectificativa: false,
    base: 10_000n,
  };

  it('la total invierte las cantidades y anula la base', () => {
    const lineas = lineasRectificacionTotal([
      {
        cantidadMilesimas: '2500',
        precioDiezmilesimas: '400000',
        tipoIvaBp: 2100,
      },
    ]);
    expect(lineas[0].cantidadMilesimas).toBe('-2500');
    const r = calcularFacturaB2b({ isp: false, retencionBp: 0, lineas });
    expect(r.base).toBe(-10_000n);
    expect(() =>
      validarRectificacionB2b({
        original,
        existentes: [],
        clase: 'total',
        nuevaBase: r.base,
      }),
    ).not.toThrow();
  });

  it('rechaza rectificar en exceso, dos totales o total tras diferencias', () => {
    expect(
      codigo(() =>
        validarRectificacionB2b({
          original,
          existentes: [{ clase: 'diferencias', base: -6_000n }],
          clase: 'diferencias',
          nuevaBase: -4_001n,
        }),
      ),
    ).toBe('B2B_RECTIFICATION_EXCEEDS');
    expect(
      codigo(() =>
        validarRectificacionB2b({
          original,
          existentes: [{ clase: 'diferencias', base: -1n }],
          clase: 'total',
          nuevaBase: -9_999n,
        }),
      ),
    ).toBe('B2B_HAS_DIFFERENCE_RECTIFICATIONS');
    expect(
      codigo(() =>
        validarRectificacionB2b({
          original,
          existentes: [{ clase: 'total', base: -10_000n }],
          clase: 'diferencias',
          nuevaBase: 1n,
        }),
      ),
    ).toBe('B2B_ALREADY_RECTIFIED_TOTAL');
    expect(
      codigo(() =>
        validarRectificacionB2b({
          original: { ...original, estado: 'borrador' },
          existentes: [],
          clase: 'total',
          nuevaBase: -10_000n,
        }),
      ),
    ).toBe('B2B_INVOICE_NOT_RECTIFIABLE');
  });

  it('exige motivo Facturae coherente y líneas solo por diferencias', () => {
    const base = {
      serieId: OBRA,
      fechaEmision: '2026-12-08',
      motivo: 'Error de precio',
      motivoRectificacion: 'R1' as const,
      codigoFacturae: '80',
    };
    expect(
      facturaB2bRectificarSchema.safeParse({ ...base, clase: 'total' }).success,
    ).toBe(true);
    expect(
      facturaB2bRectificarSchema.safeParse({ ...base, clase: 'diferencias' })
        .success,
    ).toBe(false);
    expect(
      facturaB2bRectificarSchema.safeParse({
        ...base,
        clase: 'total',
        codigoFacturae: '99',
      }).success,
    ).toBe(false);
  });
});

describe('contratos de alta', () => {
  const linea = {
    descripcion: 'Hormigón HA-25',
    cantidadMilesimas: '1000',
    precioDiezmilesimas: '10000',
    tipoIvaBp: 2100,
    projectId: OBRA,
  };
  const factura = {
    serieId: OBRA,
    contactId: CLIENTE,
    fechaEmision: '2026-12-08',
    lineas: [linea],
  };

  it('imputa cada línea a obra o centro, nunca a ambos ni a ninguno', () => {
    expect(facturaB2bCreateSchema.safeParse(factura).success).toBe(true);
    for (const l of [
      { ...linea, costCenterId: CLIENTE },
      { ...linea, projectId: null },
    ]) {
      expect(
        facturaB2bCreateSchema.safeParse({ ...factura, lineas: [l] }).success,
      ).toBe(false);
    }
  });

  it('rechaza ISP con tipo 0, cantidades negativas, IVA fuera de catálogo y floats', () => {
    for (const f of [
      { ...factura, isp: true, lineas: [{ ...linea, tipoIvaBp: 0 }] },
      { ...factura, lineas: [{ ...linea, cantidadMilesimas: '-1000' }] },
      { ...factura, lineas: [{ ...linea, tipoIvaBp: 1600 }] },
      { ...factura, lineas: [{ ...linea, precioDiezmilesimas: '10.5' }] },
      { ...factura, fechaVencimiento: '2026-12-01' },
    ]) {
      expect(facturaB2bCreateSchema.safeParse(f).success).toBe(false);
    }
  });
});

describe('transporte fiscal', () => {
  const alta = {
    projectId: OBRA,
    cargadorNombre: 'Áridos del Sur',
    cargadorNif: 'b-12345674',
    transportistaId: CLIENTE,
    consignatarioId: CLIENTE,
    matricula: '1234 bcd',
    origenDireccion: 'Cantera 1',
    origenCp: '41001',
    destinoDireccion: 'Obra Norte',
    destinoCp: '28001',
    fechaCarga: '2026-12-08',
    lineas: [
      {
        descripcion: 'Grava',
        cantidadMilesimas: '20000',
        unidad: 't',
        pesoGramos: '20000000',
        valorCentimos: '45000',
      },
      {
        descripcion: 'Arena',
        cantidadMilesimas: '5000',
        unidad: 't',
        pesoGramos: '5000000',
        valorCentimos: '12005',
      },
    ],
  };

  it('normaliza matrícula y NIF y valida códigos postales', () => {
    expect(nifValido('B12345674')).toBe(true);
    const r = transporteCreateSchema.parse(alta);
    expect(r.matricula).toBe('1234BCD');
    expect(r.cargadorNif).toBe('B12345674');
    expect(
      transporteCreateSchema.safeParse({ ...alta, destinoCp: '60001' }).success,
    ).toBe(false);
    expect(
      transporteCreateSchema.safeParse({
        ...alta,
        destinoDireccion: 'cantera 1',
        destinoCp: '41001',
      }).success,
    ).toBe(false);
  });

  it('suma peso y valor en enteros exactos', () => {
    expect(totalesTransporte(alta.lineas)).toEqual({
      pesoGramos: 25_000_000n,
      valorCentimos: 57_005n,
    });
  });

  it('controla las transiciones y no anula lo facturado', () => {
    const t = {
      estado: 'borrador' as const,
      estadoFiscal: 'sin_factura' as const,
    };
    expect(() => exigirTransicionTransporte(t, 'expedido')).not.toThrow();
    expect(codigo(() => exigirTransicionTransporte(t, 'entregado'))).toBe(
      'TRANSPORT_INVALID_TRANSITION',
    );
    expect(
      codigo(() =>
        exigirTransicionTransporte(
          { estado: 'expedido', estadoFiscal: 'facturado' },
          'anulado',
        ),
      ),
    ).toBe('TRANSPORT_ALREADY_INVOICED');
  });

  it('vincula solo a una factura emitida del mismo destinatario y obra', () => {
    const transporte = {
      estado: 'expedido' as const,
      estadoFiscal: 'sin_factura' as const,
      projectId: OBRA,
      consignatarioId: CLIENTE,
    };
    const factura = {
      estado: 'emitida' as const,
      esRectificativa: false,
      contactId: CLIENTE,
      projectIds: [OBRA],
    };
    expect(() =>
      validarVinculoTransporte({ transporte, factura }),
    ).not.toThrow();
    expect(
      codigo(() =>
        validarVinculoTransporte({
          transporte,
          factura: { ...factura, projectIds: [null] },
        }),
      ),
    ).toBe('TRANSPORT_INVOICE_MISMATCH');
    expect(
      codigo(() =>
        validarVinculoTransporte({
          transporte: { ...transporte, estado: 'borrador' },
          factura,
        }),
      ),
    ).toBe('TRANSPORT_NOT_SHIPPED');
    expect(
      codigo(() =>
        validarVinculoTransporte({
          transporte,
          factura: { ...factura, estado: 'borrador' },
        }),
      ),
    ).toBe('B2B_INVOICE_NOT_ISSUED');
  });
});
