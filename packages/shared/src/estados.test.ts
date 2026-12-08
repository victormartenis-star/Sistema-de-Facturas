import { describe, expect, it } from 'vitest';
import {
  assertTransicionFactura,
  assertTransicionPresupuesto,
  facturaEditable,
  presupuestoBorrable,
  presupuestoEditable,
  puedeRectificar,
  puedeTransicionarFactura,
  puedeTransicionarPresupuesto,
  TransicionNoPermitidaError,
} from './estados';
import { INVOICE_STATUSES } from './invoices';
import { BUDGET_STATUSES } from './budgets';

describe('máquina de estados de facturas', () => {
  it('flujo normal: borrador → aprobada → pagada', () => {
    expect(puedeTransicionarFactura('compra', 'borrador', 'aprobada')).toBe(
      true,
    );
    expect(puedeTransicionarFactura('compra', 'aprobada', 'pagada')).toBe(true);
    expect(puedeTransicionarFactura('venta', 'borrador', 'aprobada')).toBe(
      true,
    );
    expect(puedeTransicionarFactura('venta', 'aprobada', 'pagada')).toBe(true);
  });

  it('un borrador se puede descartar en compra y en venta', () => {
    expect(puedeTransicionarFactura('compra', 'borrador', 'anulada')).toBe(
      true,
    );
    expect(puedeTransicionarFactura('venta', 'borrador', 'anulada')).toBe(true);
  });

  it('una compra aprobada se puede anular (rechazo al proveedor)', () => {
    expect(puedeTransicionarFactura('compra', 'aprobada', 'anulada')).toBe(
      true,
    );
  });

  it('una venta emitida NO se anula: se rectifica', () => {
    expect(puedeTransicionarFactura('venta', 'aprobada', 'anulada')).toBe(
      false,
    );
    expect(() =>
      assertTransicionFactura('venta', 'aprobada', 'anulada'),
    ).toThrow(/rectificativa/);
  });

  it('anulada es un estado final', () => {
    for (const hacia of INVOICE_STATUSES) {
      expect(puedeTransicionarFactura('compra', 'anulada', hacia)).toBe(false);
      expect(puedeTransicionarFactura('venta', 'anulada', hacia)).toBe(false);
    }
  });

  it('no se salta pasos: un borrador no pasa directamente a pagada', () => {
    expect(puedeTransicionarFactura('compra', 'borrador', 'pagada')).toBe(
      false,
    );
  });

  it('el error lleva documento, origen y destino', () => {
    try {
      assertTransicionFactura('compra', 'anulada', 'aprobada');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TransicionNoPermitidaError);
      expect(e).toMatchObject({
        documento: 'factura',
        desde: 'anulada',
        hacia: 'aprobada',
      });
    }
  });

  it('solo el borrador es editable', () => {
    expect(INVOICE_STATUSES.filter(facturaEditable)).toEqual(['borrador']);
  });

  it('solo se rectifica una venta emitida que no sea ni esté rectificada', () => {
    const base = {
      kind: 'venta' as const,
      status: 'aprobada' as const,
      esRectificativa: false,
      rectificada: false,
    };
    expect(puedeRectificar(base)).toBe(true);
    expect(puedeRectificar({ ...base, kind: 'compra' })).toBe(false);
    expect(puedeRectificar({ ...base, status: 'borrador' })).toBe(false);
    expect(puedeRectificar({ ...base, status: 'pagada' })).toBe(false);
    expect(puedeRectificar({ ...base, esRectificativa: true })).toBe(false);
    expect(puedeRectificar({ ...base, rectificada: true })).toBe(false);
  });
});

describe('máquina de estados de presupuestos', () => {
  it('borrador → activo → cerrado', () => {
    expect(puedeTransicionarPresupuesto('borrador', 'activo')).toBe(true);
    expect(puedeTransicionarPresupuesto('activo', 'cerrado')).toBe(true);
  });

  it('un borrador se puede descartar directamente', () => {
    expect(puedeTransicionarPresupuesto('borrador', 'cerrado')).toBe(true);
  });

  it('no hay vuelta atrás', () => {
    expect(puedeTransicionarPresupuesto('activo', 'borrador')).toBe(false);
    for (const hacia of BUDGET_STATUSES) {
      expect(puedeTransicionarPresupuesto('cerrado', hacia)).toBe(false);
    }
    expect(() => assertTransicionPresupuesto('cerrado', 'activo')).toThrow(
      /versión nueva/,
    );
  });

  it('solo el borrador admite cambios en partidas', () => {
    expect(BUDGET_STATUSES.filter(presupuestoEditable)).toEqual(['borrador']);
  });

  it('el activo no se borra', () => {
    expect(BUDGET_STATUSES.filter((s) => !presupuestoBorrable(s))).toEqual([
      'activo',
    ]);
  });
});
