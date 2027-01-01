import { describe, expect, it } from 'vitest';
import {
  balanceDeSaldos,
  centsToNumeric,
  cuentasAnuales,
  MASAS_PGC,
  masaPgc,
  ratiosPgc,
  tipoCuentaPorCodigo,
  toCents,
  type CuentaClasificable,
} from './index';

const f55 = (s: CuentaClasificable) => {
  const m = ratiosPgc([s]).masas;
  return {
    activo: m.activoCorrienteCentimos + m.activoNoCorrienteCentimos,
    pasivo: m.pasivoCorrienteCentimos + m.pasivoNoCorrienteCentimos,
    pn: m.patrimonioNetoCentimos,
  };
};
const anuales = (s: CuentaClasificable) =>
  cuentasAnuales([
    {
      cuenta: s.codigo,
      nombre: '',
      tipo: s.tipo,
      masaBalance: s.masaBalance,
      debe: centsToNumeric(s.netoDeudorCentimos),
      haber: '0.00',
    },
  ]).balance;
const f69 = (s: CuentaClasificable) => {
  const b = balanceDeSaldos([s]);
  return {
    activo: b.caja + b.clientes + b.inmovilizado + b.otrosActivos,
    pasivo: b.proveedores + b.deuda + b.impuestoPendiente + b.otrosPasivos,
    pn: b.patrimonioNeto,
  };
};

describe('D1 · una sola clasificación del balance', () => {
  // Todas las cuentas de tres cifras, deudoras y acreedoras, con cada masa.
  const casos: CuentaClasificable[] = [];
  for (let i = 100; i < 1000; i++)
    for (const neto of [12_345n, -12_345n])
      for (const masaBalance of [null, ...MASAS_PGC])
        casos.push({
          codigo: String(i),
          tipo: tipoCuentaPorCodigo(String(i)),
          netoDeudorCentimos: neto,
          masaBalance,
        });
  const clasificados = casos.filter(
    (s) => /^[67]/.test(s.codigo) || masaPgc(s) !== null,
  );

  it('las Fases 55, 64 y 69 ponen cada cuenta en el mismo lado', () => {
    expect(clasificados.length).toBeGreaterThan(15_000);
    const distintos = clasificados.filter((s) => {
      const a = f55(s);
      const b = f69(s);
      const c = anuales(s);
      return (
        a.activo !== b.activo ||
        a.pasivo !== b.pasivo ||
        a.pn !== b.pn ||
        a.activo !== toCents(c.totalActivo) ||
        a.pn !== toCents(c.patrimonioNeto.total)
      );
    });
    expect(distintos).toEqual([]);
  });

  it('la 55 y la 64 separan igual corriente y no corriente', () => {
    const distintos = clasificados.filter((s) => {
      const m = ratiosPgc([s]).masas;
      const c = anuales(s);
      return (
        m.activoNoCorrienteCentimos !== toCents(c.activoNoCorriente.total) ||
        m.activoCorrienteCentimos !== toCents(c.activoCorriente.total) ||
        m.pasivoNoCorrienteCentimos !== toCents(c.pasivoNoCorriente.total) ||
        m.pasivoCorrienteCentimos !== toCents(c.pasivoCorriente.total)
      );
    });
    expect(distintos).toEqual([]);
  });

  it('14, 15 y 18 sin masa son pasivo no corriente; con masa, manda la masa', () => {
    const pnc: string[] = [];
    for (let i = 100; i < 1000; i++) {
      const s: CuentaClasificable = {
        codigo: String(i),
        tipo: 'patrimonio',
        netoDeudorCentimos: -100n,
      };
      if (masaPgc(s) === 'pnc') pnc.push(s.codigo.slice(0, 2));
      else expect(masaPgc(s)).toBe('pn');
      expect(masaPgc({ ...s, masaBalance: 'pn' })).toBe('pn');
    }
    expect([...new Set(pnc)]).toEqual(['14', '15', '18']);
    expect(pnc).toHaveLength(30);
  });

  it('sin clasificar: la 55 avisa y la 64 y la 69 siguen cuadrando', () => {
    // Grupo 8 dado de alta a mano: el ERP lo deduce como activo.
    const s: CuentaClasificable = {
      codigo: '800',
      tipo: 'activo',
      netoDeudorCentimos: 500n,
    };
    expect(ratiosPgc([s]).sinClasificar).toEqual(['800']);
    expect(anuales(s).activoCorriente.total).toBe(5);
    expect(f69(s)).toEqual({ activo: 0n, pasivo: 0n, pn: -500n });
  });
});
