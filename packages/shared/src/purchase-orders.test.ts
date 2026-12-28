import { describe, expect, it } from 'vitest';
import {
  buildOrderNumber,
  canReceiveDeliveries,
  deliveryNoteBlockReason,
  deriveOrderStatus,
  parseOrderSeq,
  pendingToDeliver,
  traceabilityReading,
} from './purchase-orders';

describe('numeración de pedidos', () => {
  it('compone el número con el código de obra y el correlativo', () => {
    expect(buildOrderNumber('OBR-045', 32)).toBe('OBR-045-PED-0032');
    expect(buildOrderNumber('OBR-045', 1)).toBe('OBR-045-PED-0001');
  });

  it('no trunca correlativos por encima de 9999', () => {
    expect(buildOrderNumber('OBR-045', 10_000)).toBe('OBR-045-PED-10000');
  });

  it('el número es reversible: se puede leer el correlativo', () => {
    expect(parseOrderSeq('OBR-045-PED-0032')).toBe(32);
    expect(parseOrderSeq(buildOrderNumber('OBR-007', 5))).toBe(5);
  });

  it('devuelve null si el número no tiene el formato', () => {
    expect(parseOrderSeq('PEDIDO 32')).toBeNull();
    expect(parseOrderSeq('OBR-045')).toBeNull();
  });
});

describe('regla de oro: sin pedido no hay albarán validado', () => {
  it('un albarán sin pedido no se valida, con el texto del manual', () => {
    expect(
      deliveryNoteBlockReason({ orderNumber: null, orderStatus: null }),
    ).toBe('Pendiente de validación. Falta número de pedido.');
  });

  it('un albarán con pedido vivo sí se valida', () => {
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-045-PED-0032',
        orderStatus: 'emitido',
      }),
    ).toBeNull();
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-045-PED-0032',
        orderStatus: 'servido_parcial',
      }),
    ).toBeNull();
  });

  it('un pedido cerrado o anulado no debería recibir material', () => {
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-045-PED-0032',
        orderStatus: 'cerrado',
      }),
    ).toContain('no debería recibir más material');
    expect(canReceiveDeliveries('anulado')).toBe(false);
    expect(canReceiveDeliveries('cerrado')).toBe(false);
  });

  it('bloquea si el albarán excede el importe pendiente del pedido', () => {
    // Pedido de 10 000 €, ya recibido 8 000 €, nuevo albarán de 2 500 €
    // → total 10 500 € > 10 000 € → exceso 500 €
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-001-PED-0001',
        orderStatus: 'emitido',
        orderAmount: 10_000,
        alreadyDelivered: 8_000,
        noteAmount: 2_500,
      }),
    ).toContain('excede el importe del pedido');
  });

  it('permite el albarán si encaja exactamente en el pedido', () => {
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-001-PED-0001',
        orderStatus: 'emitido',
        orderAmount: 10_000,
        alreadyDelivered: 8_000,
        noteAmount: 2_000,
      }),
    ).toBeNull();
  });

  it('tolera diferencias de centavo (0.01 €) sin bloquear', () => {
    expect(
      deliveryNoteBlockReason({
        orderNumber: 'OBR-001-PED-0001',
        orderStatus: 'emitido',
        orderAmount: 10_000,
        alreadyDelivered: 0,
        noteAmount: 10_000.005,
      }),
    ).toBeNull();
  });
});

describe('deriveOrderStatus', () => {
  it('sin albaranes el pedido sigue emitido', () => {
    expect(deriveOrderStatus('emitido', 18_500, 0)).toBe('emitido');
  });

  it('con parte servida pasa a servido parcialmente', () => {
    expect(deriveOrderStatus('emitido', 18_500, 10_000)).toBe(
      'servido_parcial',
    );
  });

  it('al completarse el importe pasa a servido', () => {
    expect(deriveOrderStatus('servido_parcial', 18_500, 18_500)).toBe(
      'servido',
    );
  });

  it('un céntimo de diferencia no impide darlo por servido', () => {
    expect(deriveOrderStatus('servido_parcial', 18_500, 18_500.01)).toBe(
      'servido',
    );
  });

  it('servir de más también deja el pedido servido', () => {
    expect(deriveOrderStatus('emitido', 18_500, 19_000)).toBe('servido');
  });

  it('los estados terminales no se recalculan solos', () => {
    // Facturado o cerrado son decisiones administrativas: que llegue un
    // albarán tardío no debe reabrir el pedido por su cuenta.
    expect(deriveOrderStatus('facturado', 18_500, 0)).toBe('facturado');
    expect(deriveOrderStatus('cerrado', 18_500, 5_000)).toBe('cerrado');
    expect(deriveOrderStatus('anulado', 18_500, 18_500)).toBe('anulado');
  });
});

describe('pendingToDeliver', () => {
  it('descuenta lo servido', () => {
    expect(pendingToDeliver(18_500, 10_000)).toBe(8_500);
  });

  it('nunca es negativo aunque se sirva de más', () => {
    expect(pendingToDeliver(18_500, 19_000)).toBe(0);
  });
});

describe('lectura del cuadro de trazabilidad', () => {
  it('pedido con albarán y factura: ciclo completo', () => {
    expect(
      traceabilityReading({
        hasDeliveryNote: true,
        hasInvoice: true,
        accrualAmount: 0,
      }),
    ).toBe('Ciclo completo');
  });

  it('recibido sin factura: avisa del coste oculto', () => {
    expect(
      traceabilityReading({
        hasDeliveryNote: true,
        hasInvoice: false,
        accrualAmount: 80_000,
      }),
    ).toContain('coste real oculto si no se provisiona');
  });

  it('facturado solo en parte se distingue del ciclo completo', () => {
    expect(
      traceabilityReading({
        hasDeliveryNote: true,
        hasInvoice: true,
        accrualAmount: 5_000,
      }),
    ).toContain('el resto sigue pendiente de factura');
  });

  it('factura sin albarán señala que no debió aprobarse', () => {
    expect(
      traceabilityReading({
        hasDeliveryNote: false,
        hasInvoice: true,
        accrualAmount: 0,
      }),
    ).toContain('no debería haberse aprobado');
  });

  it('sin albarán ni factura es riesgo de plazo', () => {
    expect(
      traceabilityReading({
        hasDeliveryNote: false,
        hasInvoice: false,
        accrualAmount: 0,
      }),
    ).toContain('riesgo de plazo');
  });
});

describe('importes de pedido en céntimos', () => {
  const nota = (noteAmount: number) => ({
    orderNumber: 'OBR-001-PED-0001',
    orderStatus: 'emitido' as const,
    orderAmount: 0.3,
    alreadyDelivered: 0.1,
    noteAmount,
  });

  it('el exceso tolera un céntimo exacto y bloquea desde dos', () => {
    expect(deliveryNoteBlockReason(nota(0.21))).toBeNull();
    expect(deliveryNoteBlockReason(nota(0.22))).toContain('exceso 0.02 €');
  });

  it('pendingToDeliver resta en céntimos y nunca es negativo', () => {
    expect(pendingToDeliver(0.3, 0.1)).toBe(0.2);
    expect(pendingToDeliver(100, 100.01)).toBe(0);
  });
});
