import { describe, expect, it } from 'vitest';
import {
  actividadFlujoDirecto,
  efeMetodoDirecto,
  type AsientoTesoreria,
} from './calculo';
import {
  conciliarDocumentos,
  estadoRetencion,
  resumenRetenciones,
  type DocumentoConciliacionEntrada,
} from './cartera';
import { toCents } from './dinero';

const l = (cuenta: string, debe: number, haber = 0) => ({
  cuenta,
  debe,
  haber,
});

describe('EFE por el método directo', () => {
  const asientos: AsientoTesoreria[] = [
    // Cobro de cliente con retención liberada (4300 + 4301).
    { lineas: [l('5720', 1210), l('4300', 0, 1100), l('4301', 0, 110)] },
    // Pago a proveedor por talón: primero a 5729 en tránsito…
    { lineas: [l('4000', 605), l('5729', 0, 605)] },
    // …y el banco compensa el talón: traspaso interno sin flujo.
    { lineas: [l('5729', 605), l('5720', 0, 605)] },
    // Servicio bancario con IVA al contado: servicios exteriores (proveedores).
    { lineas: [l('6260', 10), l('4720', 2.1), l('5720', 0, 12.1)] },
    // Compra pagada en el mismo asiento: todo, IVA incluido, a proveedores.
    { lineas: [l('6000', 100), l('4720', 21), l('5720', 0, 121)] },
    // Gasto excepcional al contado: otros flujos de explotación.
    { lineas: [l('6780', 7.5), l('5720', 0, 7.5)] },
    // Nóminas y Seguridad Social.
    { lineas: [l('4650', 2000), l('4760', 300), l('5720', 0, 2300)] },
    // Pago de IVA a Hacienda.
    { lineas: [l('4750', 400), l('5720', 0, 400)] },
    // Compra de maquinaria y préstamo recibido.
    { lineas: [l('2130', 5000), l('5720', 0, 5000)] },
    { lineas: [l('5720', 8000), l('1700', 0, 8000)] },
    // Intereses y dividendos pagados.
    { lineas: [l('6620', 50), l('5720', 0, 50)] },
    { lineas: [l('5260', 1000), l('5720', 0, 1000)] },
    // Asiento sin tesorería: se ignora.
    { lineas: [l('4300', 500), l('7050', 0, 500)] },
  ];
  // Variación de 57x = suma de los movimientos de tesorería.
  const variacion =
    1210 -
    605 +
    605 -
    605 -
    12.1 -
    121 -
    7.5 -
    2300 -
    400 -
    5000 +
    8000 -
    50 -
    1000;

  it('desglosa por contrapartida y cuadra con la variación de 57x', () => {
    const r = efeMetodoDirecto(asientos, variacion.toFixed(2));
    expect(r.explotacion).toEqual({
      cobrosClientes: 1210,
      pagosProveedores: -738.1,
      pagosPersonal: -2300,
      tributos: -400,
      intereses: -50,
      otros: -7.5,
      total: -2285.6,
    });
    expect(r.retenciones).toEqual({ cobradas: 110, pagadas: 0 });
    expect(r.inversion).toEqual({ pagos: -5000, cobros: 0, total: -5000 });
    expect(r.financiacion).toEqual({
      cobros: 8000,
      pagos: 0,
      dividendos: -1000,
      total: 7000,
    });
    expect(r.total).toBe(-285.6);
    expect(r.cuadra).toBe(true);
    expect(r.asientos).toBe(12);
  });

  it('detecta un descuadre frente a la variación declarada', () => {
    expect(efeMetodoDirecto(asientos, 0).cuadra).toBe(false);
  });

  it('barrido de céntimos: nunca pierde ni crea dinero', () => {
    const muchos: AsientoTesoreria[] = [];
    let total = 0n;
    for (let i = 1; i <= 50; i++) {
      const c = i * 0.07 + (i % 3) * 1000.01;
      muchos.push({
        lineas: [l('5720', c), l(i % 2 ? '4300' : '7780', 0, c)],
      });
      total += toCents(c);
    }
    const r = efeMetodoDirecto(muchos, Number(total) / 100);
    expect(r.cuadra).toBe(true);
    expect(
      toCents(r.explotacion.cobrosClientes) + toCents(r.explotacion.otros),
    ).toBe(total);
  });

  it('clasificación de contrapartidas', () => {
    expect(actividadFlujoDirecto('5729')).toBe('tesoreria');
    expect(actividadFlujoDirecto('4380')).toBe('clientes');
    expect(actividadFlujoDirecto('4070')).toBe('proveedores');
    expect(actividadFlujoDirecto('4001')).toBe('proveedores');
    expect(actividadFlujoDirecto('5200')).toBe('financiacion');
    expect(actividadFlujoDirecto('5260')).toBe('dividendos');
    expect(actividadFlujoDirecto('5550')).toBe('otros_explotacion');
  });
});

describe('retenciones como partidas abiertas', () => {
  it('estado: liquidada, sustituida, liberada, vencida o en garantía', () => {
    const base = {
      pendiente: 100,
      vencimiento: '2027-01-31',
      fecha: '2026-06-30',
    };
    expect(estadoRetencion({ ...base, liberacion: null })).toBe('en_garantia');
    expect(
      estadoRetencion({ ...base, vencimiento: '2026-06-30', liberacion: null }),
    ).toBe('vencida');
    expect(estadoRetencion({ ...base, liberacion: 'hito' })).toBe('liberada');
    expect(estadoRetencion({ ...base, liberacion: 'aval' })).toBe(
      'sustituida_aval',
    );
    expect(
      estadoRetencion({ ...base, pendiente: '0.00', liberacion: 'aval' }),
    ).toBe('liquidada');
  });

  it('resumen por estado: suma exacta, exigible y no exigible', () => {
    const r = resumenRetenciones([
      { estado: 'en_garantia', pendiente: '50.01' },
      { estado: 'vencida', pendiente: '10.10' },
      { estado: 'liberada', pendiente: '0.20' },
      { estado: 'sustituida_aval', pendiente: 30 },
      { estado: 'liquidada', pendiente: 0 },
    ]);
    expect(r).toMatchObject({
      exigible: 40.3,
      noExigible: 50.01,
      total: 90.31,
    });
    expect(r.porEstado.vencida).toBe(10.1);
  });
});

describe('conciliación por factura', () => {
  const doc = (
    id: string,
    contactId: string,
    v: DocumentoConciliacionEntrada['vencimientos'],
  ): DocumentoConciliacionEntrada => ({
    invoiceId: id,
    invoiceNumber: `F-${id}`,
    contactId,
    contactName: contactId === 'C1' ? 'Cliente Uno' : 'Cliente Dos',
    fecha: '2026-03-10',
    vencimientos: v,
  });

  it('cuadra documento a documento con liquidaciones por origen y retención', () => {
    const r = conciliarDocumentos({
      documentos: [
        doc('A', 'C1', [
          {
            kind: 'ordinario',
            importe: 1100,
            tesoreria: 600,
            anticipo: 200,
            compensacion: 0,
          },
          {
            kind: 'retencion',
            importe: 110,
            tesoreria: 0,
            anticipo: 0,
            compensacion: 0,
          },
        ]),
        doc('B', 'C1', [
          {
            kind: 'ordinario',
            importe: 500,
            tesoreria: 0,
            anticipo: 0,
            compensacion: 500,
          },
        ]),
      ],
      mayor: [
        { invoiceId: 'A', contactId: 'C1', saldo: 410 },
        { invoiceId: 'B', contactId: 'C1', saldo: 0 },
      ],
    });
    expect(r.cuadra).toBe(true);
    expect(r.terceros).toHaveLength(1);
    // B queda saldada y cuadrada: no se lista por defecto.
    expect(r.terceros[0].documentos).toEqual([
      expect.objectContaining({
        invoiceId: 'A',
        importe: 1210,
        retenido: 110,
        cobradoPagado: 600,
        anticiposAplicados: 200,
        pendienteOrdinario: 300,
        pendienteRetencion: 110,
        pendiente: 410,
        mayor: 410,
        cuadra: true,
      }),
    ]);
  });

  it('localiza el descuadre en la factura y separa lo que no tiene documento', () => {
    const r = conciliarDocumentos({
      documentos: [
        doc('A', 'C1', [
          {
            kind: 'ordinario',
            importe: 1000,
            tesoreria: 400,
            anticipo: 0,
            compensacion: 0,
          },
        ]),
        doc('C', 'C2', [
          {
            kind: 'ordinario',
            importe: -200,
            tesoreria: 0,
            anticipo: 0,
            compensacion: 0,
          },
        ]),
      ],
      mayor: [
        // Cobro no contabilizado en el mayor: diferencia de −400 en A.
        { invoiceId: 'A', contactId: 'C1', saldo: 1000 },
        // Abono (rectificativa) con signo contrario, cuadrado.
        { invoiceId: 'C', contactId: 'C2', saldo: -200 },
        // Saldo de apertura sin documento del cliente 1.
        { invoiceId: null, contactId: 'C1', saldo: 75.5 },
      ],
      incluirSaldados: true,
    });
    expect(r.cuadra).toBe(false);
    expect(r.documentosDescuadrados).toBe(1);
    const c1 = r.terceros.find((t) => t.contactId === 'C1')!;
    expect(c1.documentos[0]).toMatchObject({
      pendiente: 600,
      mayor: 1000,
      diferencia: 400,
    });
    expect(c1).toMatchObject({
      sinDocumento: 75.5,
      auxiliar: 600,
      mayor: 1075.5,
    });
    expect(r.terceros.find((t) => t.contactId === 'C2')!.cuadra).toBe(true);
    expect(r.totales).toEqual({
      auxiliar: 400,
      mayor: 875.5,
      diferencia: 475.5,
    });
  });

  it('mayor de una factura fuera del auxiliar cae en «sin documento» global', () => {
    const r = conciliarDocumentos({
      documentos: [],
      mayor: [{ invoiceId: 'Z', contactId: 'C9', saldo: 12.34 }],
    });
    expect(r.terceros).toEqual([
      expect.objectContaining({ contactId: null, sinDocumento: 12.34 }),
    ]);
  });
});
