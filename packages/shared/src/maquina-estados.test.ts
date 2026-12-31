import { describe, expect, it } from 'vitest';
import {
  TransicionInvalidaError,
  motivoTransicionInvalida,
  puedeTransitar,
  transicion,
  type Transiciones,
} from './maquina-estados';
import { BUDGET_STATUSES, BUDGET_TRANSITIONS } from './budgets';
import { CERT_STATUSES, CERT_TRANSITIONS } from './certifications';
import {
  CERT_SUBCONTRATA_STATUSES,
  CERT_SUBCONTRATA_TRANSITIONS,
} from './certificaciones-subcontrata';
import {
  DELIVERY_NOTE_STATUSES,
  DELIVERY_NOTE_TRANSITIONS,
} from './delivery-notes';
import { INVOICE_STATUSES, INVOICE_TRANSITIONS } from './invoices';
import {
  PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_TRANSITIONS,
  deriveOrderStatus,
} from './purchase-orders';
import {
  ESTADOS_ESTUDIO_LEASING,
  ESTUDIO_LEASING_TRANSITIONS,
  ESTADOS_LEASING,
  LEASING_TRANSITIONS,
} from './fase42';
import {
  ESTADOS_IMPORTACION_HISTORICA,
  IMPORTACION_HISTORICA_TRANSITIONS,
} from './fase53';
import {
  estadoOfertaProntoPagoSchema,
  OFERTA_PRONTO_PAGO_TRANSITIONS,
} from './fase55';
import {
  ESTADOS_POLIZA_SEGURO,
  POLIZA_SEGURO_TRANSITIONS,
  ESTADOS_DEVENGO_MENSUAL,
  DEVENGO_MENSUAL_TRANSITIONS,
  ESTADOS_AJUSTE_EBITDA,
  AJUSTE_EBITDA_TRANSITIONS,
} from './fase56';
import { ESTADOS_NOMINA, NOMINA_TRANSITIONS } from './fase58';
import { ESTADOS_DETERIORO, DETERIORO_TRANSITIONS } from './fase59';
import {
  ESTADOS_DECLARACION,
  DECLARACION_TRANSITIONS,
  ESTADOS_RETENCION_FISCAL,
  RETENCION_FISCAL_TRANSITIONS,
} from './fase62';
import { ESTADOS_LICITACION, LICITACION_TRANSITIONS } from './fase68';
import { ESTADOS_PLAN, PLAN_FINANCIERO_TRANSITIONS } from './fase69';
import { ESTADOS_LIMITE, LIMITE_CREDITO_TRANSITIONS } from './fase70';
import { MILESTONE_STATUSES, MILESTONE_TRANSITIONS } from './treasury';

type S = 'a' | 'b' | 'c';
const T: Transiciones<S> = { a: ['b'], b: ['c'], c: [] };
const ETIQUETAS: Record<S, string> = { a: 'A', b: 'B', c: 'C' };

describe('puedeTransitar', () => {
  it('solo permite las transiciones declaradas', () => {
    expect(puedeTransitar(T, 'a', 'b')).toBe(true);
    expect(puedeTransitar(T, 'a', 'c')).toBe(false);
    expect(puedeTransitar(T, 'c', 'a')).toBe(false);
  });

  it('mantenerse en el mismo estado no es una transición', () => {
    expect(puedeTransitar(T, 'a', 'a')).toBe(false);
  });
});

describe('motivoTransicionInvalida', () => {
  it('devuelve null si es válida', () => {
    expect(
      motivoTransicionInvalida(T, 'a', 'b', ETIQUETAS, 'el doc'),
    ).toBeNull();
  });

  it('devuelve un mensaje listo para el 409 si no lo es', () => {
    const m = motivoTransicionInvalida(T, 'b', 'a', ETIQUETAS, 'el doc');
    expect(m).toContain('el doc');
    expect(m).toContain('B');
    expect(m).toContain('A');
  });

  it('distingue el estado terminal', () => {
    expect(
      motivoTransicionInvalida(T, 'c', 'b', ETIQUETAS, 'el doc'),
    ).toContain('terminal');
  });
});

const MATRICES = [
  ['invoice', INVOICE_STATUSES, INVOICE_TRANSITIONS],
  ['budget', BUDGET_STATUSES, BUDGET_TRANSITIONS],
  ['certification', CERT_STATUSES, CERT_TRANSITIONS],
  ['delivery_note', DELIVERY_NOTE_STATUSES, DELIVERY_NOTE_TRANSITIONS],
  ['purchase_order', PURCHASE_ORDER_STATUSES, PURCHASE_ORDER_TRANSITIONS],
  ['milestone', MILESTONE_STATUSES, MILESTONE_TRANSITIONS],
  ['cert_subcontrata', CERT_SUBCONTRATA_STATUSES, CERT_SUBCONTRATA_TRANSITIONS],
  ['lease_study', ESTADOS_ESTUDIO_LEASING, ESTUDIO_LEASING_TRANSITIONS],
  ['equipment_lease', ESTADOS_LEASING, LEASING_TRANSITIONS],
  [
    'historical_import',
    ESTADOS_IMPORTACION_HISTORICA,
    IMPORTACION_HISTORICA_TRANSITIONS,
  ],
  [
    'early_payment_offer',
    estadoOfertaProntoPagoSchema.options,
    OFERTA_PRONTO_PAGO_TRANSITIONS,
  ],
  ['insurance_policy', ESTADOS_POLIZA_SEGURO, POLIZA_SEGURO_TRANSITIONS],
  ['monthly_accrual', ESTADOS_DEVENGO_MENSUAL, DEVENGO_MENSUAL_TRANSITIONS],
  ['ebitda_adjustment', ESTADOS_AJUSTE_EBITDA, AJUSTE_EBITDA_TRANSITIONS],
  ['payroll_import', ESTADOS_NOMINA, NOMINA_TRANSITIONS],
  ['impairment_file', ESTADOS_DETERIORO, DETERIORO_TRANSITIONS],
  ['tax_return', ESTADOS_DECLARACION, DECLARACION_TRANSITIONS],
  ['tax_withholding', ESTADOS_RETENCION_FISCAL, RETENCION_FISCAL_TRANSITIONS],
  ['tender', ESTADOS_LICITACION, LICITACION_TRANSITIONS],
  ['financial_plan', ESTADOS_PLAN, PLAN_FINANCIERO_TRANSITIONS],
  ['customer_credit_limit', ESTADOS_LIMITE, LIMITE_CREDITO_TRANSITIONS],
] as const;

const transicionSuelta = transicion as (
  entidad: string,
  de: string,
  a: string,
) => string;

describe('transicion: matriz por entidad', () => {
  for (const [entidad, estados, tabla] of MATRICES) {
    describe(entidad, () => {
      for (const de of estados) {
        for (const a of estados) {
          const legal = (tabla as Transiciones<string>)[de].includes(a);
          it(`${de} -> ${a}: ${legal ? 'legal' : 'ilegal'}`, () => {
            if (legal) {
              expect(transicionSuelta(entidad, de, a)).toBe(a);
            } else {
              expect(() => transicionSuelta(entidad, de, a)).toThrow(
                TransicionInvalidaError,
              );
            }
          });
        }
      }
    });
  }

  it('el error lleva código, entidad, de y a', () => {
    try {
      transicion('purchase_order', 'cerrado', 'anulado');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TransicionInvalidaError);
      const err = e as TransicionInvalidaError;
      expect(err.codigo).toBe('TRANSICION_INVALIDA');
      expect(err.entidad).toBe('purchase_order');
      expect(err.de).toBe('cerrado');
      expect(err.a).toBe('anulado');
    }
  });

  it('los estados terminales no admiten ninguna transición', () => {
    for (const [entidad, estados, tabla] of MATRICES) {
      for (const de of estados) {
        if ((tabla as Transiciones<string>)[de].length > 0) continue;
        for (const a of estados) {
          expect(() => transicionSuelta(entidad, de, a)).toThrow(
            TransicionInvalidaError,
          );
        }
      }
    }
  });
});

describe('pedido: tabla de transiciones', () => {
  it('cerrado y anulado son terminales; facturado solo cierra', () => {
    expect(PURCHASE_ORDER_TRANSITIONS.cerrado).toEqual([]);
    expect(PURCHASE_ORDER_TRANSITIONS.anulado).toEqual([]);
    expect(PURCHASE_ORDER_TRANSITIONS.facturado).toEqual(['cerrado']);
  });

  it('solo un pedido emitido se puede anular', () => {
    for (const de of PURCHASE_ORDER_STATUSES) {
      expect(puedeTransitar(PURCHASE_ORDER_TRANSITIONS, de, 'anulado')).toBe(
        de === 'emitido',
      );
    }
  });
});

describe('deriveOrderStatus respeta la máquina de estados', () => {
  it('para todo estado/importe/entregado devuelve el actual o una transición legal', () => {
    const importes = [0, 0.01, 1, 100, 1000.5];
    const entregados = [
      -5, 0, 0.005, 0.01, 50, 99.99, 100, 100.01, 1000.5, 5000,
    ];
    for (const actual of PURCHASE_ORDER_STATUSES) {
      for (const importe of importes) {
        for (const entregado of entregados) {
          const next = deriveOrderStatus(actual, importe, entregado);
          expect(
            next === actual ||
              puedeTransitar(PURCHASE_ORDER_TRANSITIONS, actual, next),
          ).toBe(true);
        }
      }
    }
  });
});
