import { describe, expect, it } from 'vitest';
import {
  ErrorStock,
  anulacionEntradaStock,
  comprometidoPendiente,
  entradaStock,
} from './calculo';
import {
  ErrorCompras,
  anulacionRecepcionSchema,
  cuadreTresBandas,
  ejecutadoPedido,
  hojaServicioCreateSchema,
  validarAnulacionRecepcion,
  validarHojaServicioLinea,
  validarLineasCompra,
} from './compras';
import { transicion } from './maquina-estados';

const codigo = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ErrorCompras | ErrorStock).codigo;
  }
  return null;
};

const TOL = { precioPct: 2, precioImporte: 50, cantidadPct: 0 };

describe('hoja de entrada de servicios: validación en BigInt', () => {
  it('devuelve el importe conformado al precio del pedido (half-up)', () => {
    expect(
      validarHojaServicioLinea({
        cantidadPedida: '10',
        aceptadaPrevia: '0',
        pendientePrevia: '0',
        cantidad: 3.333,
        precioUnitario: '1000.0050',
      }),
    ).toBe(333302n); // 3333,016665 € → 3333,02 €
  });

  it('cuenta lo aceptado y lo pendiente frente a lo pedido', () => {
    expect(
      validarHojaServicioLinea({
        cantidadPedida: '10',
        aceptadaPrevia: '6',
        pendientePrevia: '3',
        cantidad: 1,
        precioUnitario: 100,
      }),
    ).toBe(10000n);
    expect(
      codigo(() =>
        validarHojaServicioLinea({
          cantidadPedida: '10',
          aceptadaPrevia: '6',
          pendientePrevia: '3',
          cantidad: 1.001,
          precioUnitario: 100,
        }),
      ),
    ).toBe('P2P_SES_EXCEEDS_ORDER');
  });

  it('al aceptar no cuentan las hojas pendientes de otros (pendientePrevia = 0)', () => {
    expect(
      validarHojaServicioLinea({
        cantidadPedida: '10',
        aceptadaPrevia: '6',
        pendientePrevia: 0,
        cantidad: 4,
        precioUnitario: 1,
      }),
    ).toBe(400n);
  });

  it('rechaza cantidad no positiva', () => {
    expect(
      codigo(() =>
        validarHojaServicioLinea({
          cantidadPedida: '10',
          aceptadaPrevia: 0,
          pendientePrevia: 0,
          cantidad: 0,
          precioUnitario: 1,
        }),
      ),
    ).toBe('P2P_SES_INVALID');
  });

  it('solo servicios y subcontratas exigen conformidad, y nunca sin recepción', () => {
    const base = { descripcion: 'x', cantidad: 1, precioUnitario: 1 };
    expect(
      codigo(() =>
        validarLineasCompra([
          { ...base, tipo: 'material', exigeConformidad: true },
        ]),
      ),
    ).toBe('P2P_LINE_INVALID');
    expect(
      codigo(() =>
        validarLineasCompra([
          {
            ...base,
            tipo: 'servicio',
            exigeConformidad: true,
            exigeRecepcion: false,
          },
        ]),
      ),
    ).toBe('P2P_LINE_INVALID');
    expect(
      codigo(() =>
        validarLineasCompra([
          { ...base, tipo: 'subcontrata', exigeConformidad: true },
        ]),
      ),
    ).toBeNull();
  });

  it('el cuadre factura solo lo aceptado (aceptado = recibido de la línea)', () => {
    const linea = {
      lineaPedidoId: 'l1',
      cantidadPedida: '10',
      precioPedido: '100',
      facturadaPrevia: '0',
      exigeRecepcion: true,
      precioFactura: '100',
      tolerancias: TOL,
    };
    expect(
      cuadreTresBandas({ ...linea, cantidadRecibida: '0', cantidadFactura: 1 })
        .motivos[0].codigo,
    ).toBe('P2P_MATCH_NOT_RECEIVED');
    expect(
      cuadreTresBandas({ ...linea, cantidadRecibida: '4', cantidadFactura: 4 })
        .estado,
    ).toBe('cuadra');
    expect(
      cuadreTresBandas({ ...linea, cantidadRecibida: '4', cantidadFactura: 5 })
        .motivos[0].codigo,
    ).toBe('P2P_MATCH_QUANTITY_VARIANCE');
  });

  it('esquema: período coherente y transiciones terminales', () => {
    expect(
      hojaServicioCreateSchema.safeParse({
        fecha: '2026-11-01',
        periodoDesde: '2026-11-30',
        periodoHasta: '2026-11-01',
        lineas: [{ lineaId: crypto.randomUUID(), cantidad: 1 }],
      }).success,
    ).toBe(false);
    expect(() =>
      transicion('service_entry_sheet', 'pendiente', 'aceptada'),
    ).not.toThrow();
    expect(() =>
      transicion('service_entry_sheet', 'aceptada', 'rechazada'),
    ).toThrow();
    expect(() =>
      transicion('goods_receipt', 'anulada', 'registrada'),
    ).toThrow();
  });
});

describe('anulación de recepciones', () => {
  it('devuelve lo recibido tras anular sin mutar la entrada', () => {
    const lineas = [
      {
        lineaPedidoId: 'a',
        recibidaTotal: '10',
        cantidadAnulada: '4',
        facturada: '6',
        exigeRecepcion: true,
      },
    ];
    const copia = JSON.stringify(lineas);
    expect(validarAnulacionRecepcion(lineas)).toEqual([
      { lineaPedidoId: 'a', recibidaTras: '6.000' },
    ]);
    expect(JSON.stringify(lineas)).toBe(copia);
  });

  it('bloquea si lo facturado quedaría por encima de lo recibido', () => {
    expect(
      codigo(() =>
        validarAnulacionRecepcion([
          {
            lineaPedidoId: 'a',
            recibidaTotal: '10',
            cantidadAnulada: '4.001',
            facturada: '6',
            exigeRecepcion: true,
          },
        ]),
      ),
    ).toBe('P2P_RECEIPT_INVOICED');
  });

  it('una línea sin recepción obligatoria no se bloquea por lo facturado', () => {
    expect(
      validarAnulacionRecepcion([
        {
          lineaPedidoId: 'a',
          recibidaTotal: '2',
          cantidadAnulada: '2',
          facturada: '5',
          exigeRecepcion: false,
        },
      ])[0].recibidaTras,
    ).toBe('0.000');
  });

  it('rechaza anular más de lo recibido o una recepción vacía', () => {
    expect(
      codigo(() =>
        validarAnulacionRecepcion([
          {
            lineaPedidoId: 'a',
            recibidaTotal: '1',
            cantidadAnulada: '2',
            facturada: 0,
            exigeRecepcion: true,
          },
        ]),
      ),
    ).toBe('P2P_RECEIPT_INVALID');
    expect(codigo(() => validarAnulacionRecepcion([]))).toBe(
      'P2P_RECEIPT_INVALID',
    );
  });

  it('el comprometido no cambia: solo cuenta lo facturado', () => {
    const ejecutado = ejecutadoPedido({
      albaranesFacturados: 0,
      lineasFacturadas: 0,
    });
    // Antes y después de anular una recepción no facturada: mismo ejecutado.
    expect(comprometidoPendiente([{ importe: 1000, ejecutado }])).toBe(1000);
  });

  it('esquema exige motivo', () => {
    expect(anulacionRecepcionSchema.safeParse({ motivo: 'x' }).success).toBe(
      false,
    );
    expect(
      anulacionRecepcionSchema.safeParse({ motivo: 'Albarán duplicado' })
        .success,
    ).toBe(true);
  });
});

describe('anulacionEntradaStock: reversión exacta del valor de entrada', () => {
  it('deshace la entrada al céntimo y restaura el PMP', () => {
    const inicial = { cantidad: '10', valor: '100.00' };
    const tras = entradaStock(inicial, { cantidad: '5', valor: '62.50' });
    expect(
      anulacionEntradaStock(tras, { cantidad: '5', valor: '62.50' }),
    ).toEqual({ cantidad: '10.000', valor: '100.00', pmp: '10.0000' });
  });

  it('agotar el saldo deja valor 0 y PMP null', () => {
    expect(
      anulacionEntradaStock(
        { cantidad: '5', valor: '62.50' },
        { cantidad: '5', valor: '62.50' },
      ),
    ).toEqual({ cantidad: '0.000', valor: '0.00', pmp: null });
  });

  it('no revierte material ya consumido o reservado', () => {
    expect(
      codigo(() =>
        anulacionEntradaStock(
          { cantidad: '3', valor: '37.50' },
          { cantidad: '5', valor: '62.50' },
        ),
      ),
    ).toBe('STOCK_RECEIPT_CONSUMED');
    expect(
      codigo(() =>
        anulacionEntradaStock(
          { cantidad: '5', valor: '62.50' },
          { cantidad: '5', valor: '62.50' },
          '1',
        ),
      ),
    ).toBe('STOCK_RECEIPT_CONSUMED');
  });

  it('no deja valor sin cantidad cuando el PMP se movió', () => {
    // 10 a 2 € + 10 a 1 € → consumo 10 a 1,5 → quedan 10 por 15 €.
    expect(
      codigo(() =>
        anulacionEntradaStock(
          { cantidad: '10', valor: '15.00' },
          { cantidad: '10', valor: '10.00' },
        ),
      ),
    ).toBe('STOCK_RECEIPT_CONSUMED');
    expect(
      codigo(() =>
        anulacionEntradaStock(
          { cantidad: '10', valor: '15.00' },
          { cantidad: '5', valor: '20.00' },
        ),
      ),
    ).toBe('STOCK_RECEIPT_CONSUMED');
  });
});
