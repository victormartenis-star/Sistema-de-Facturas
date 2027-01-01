import { variacionYoY } from './calculo';
import type { MasaPgc } from './clasificacion-balance';
import { mulDivRound, sumCents } from './dinero';

/*
 * Tramo 73.0 — motor de informes financieros. Puro: recibe los saldos ya
 * leídos y una definición en código, y devuelve filas por columna. Todo en
 * céntimos y puntos básicos con BigInt.
 */

export interface SeleccionCuentas {
  masas?: readonly MasaPgc[];
  prefijos?: readonly string[];
  /** Extremos incluidos, comparados por la longitud del extremo. */
  rangos?: readonly (readonly [string, string])[];
}

interface FilaBase {
  clave: string;
  etiqueta: string;
}
export type FilaDefinicion = FilaBase &
  (
    | {
        tipo: 'cuentas';
        seleccion: SeleccionCuentas;
        /** 1n: el saldo deudor suma. -1n: suma el acreedor. */
        signo: 1n | -1n;
      }
    | { tipo: 'subtotal'; suma: readonly string[] }
    | { tipo: 'cociente'; numerador: string; denominador: string }
  );

export interface DefinicionInforme {
  clave: string;
  /** Cuentas que el informe debe repartir; las que nadie recoge se avisan. */
  alcance: (c: CuentaInforme) => boolean;
  /** Fila que vale el 100 % en el análisis vertical. */
  base: string;
  /**
   * Cada cuenta va a la primera fila de cuentas que la selecciona: una fila
   * «resto» se escribe después de las concretas.
   */
  filas: readonly FilaDefinicion[];
}

export interface CuentaInforme {
  codigo: string;
  nombre: string;
  /** Debe menos haber. */
  netoDeudorCentimos: bigint;
  masa: MasaPgc | null;
}

export interface ColumnaInforme {
  clave: string;
  /** `null`: la columna no tiene datos. No se rellena con ceros. */
  cuentas: readonly CuentaInforme[] | null;
}

export interface FilaInforme extends FilaBase {
  tipo: FilaDefinicion['tipo'];
  /** Uno por columna: céntimos, o puntos básicos en un cociente. */
  valores: (bigint | null)[];
  verticalBps: (bigint | null)[];
  /** La primera columna frente a cada una de las demás. */
  variaciones: {
    variacion: bigint | null;
    variacionBps: bigint | null;
  }[];
  cuentas: { codigo: string; nombre: string; valores: (bigint | null)[] }[];
}

/** Cociente en puntos básicos; sin base positiva no hay porcentaje. */
export const cocienteBps = (n: bigint, d: bigint) =>
  d > 0n ? mulDivRound(n, 10_000n, d) : null;

export function seleccionaCuenta(s: SeleccionCuentas, c: CuentaInforme) {
  if (s.masas && (!c.masa || !s.masas.includes(c.masa))) return false;
  if (!s.prefijos && !s.rangos) return true;
  return (
    !!s.prefijos?.some((p) => c.codigo.startsWith(p)) ||
    !!s.rangos?.some(
      ([a, b]) =>
        c.codigo.slice(0, a.length) >= a && c.codigo.slice(0, b.length) <= b,
    )
  );
}

export function evaluarDefinicionInforme(
  def: DefinicionInforme,
  columnas: readonly ColumnaInforme[],
): { filas: FilaInforme[]; sinAsignar: string[] } {
  const porClave = new Map(def.filas.map((f) => [f.clave, f]));
  if (porClave.size !== def.filas.length)
    throw new RangeError(`Claves repetidas en el informe ${def.clave}`);
  if (!porClave.has(def.base))
    throw new RangeError(`Base desconocida en el informe ${def.clave}`);

  const detalle = new Map<string, FilaInforme['cuentas']>();
  const sinAsignar = new Set<string>();
  columnas.forEach((col, i) => {
    for (const c of col.cuentas ?? []) {
      if (c.netoDeudorCentimos === 0n || !def.alcance(c)) continue;
      const fila = def.filas.find(
        (f) => f.tipo === 'cuentas' && seleccionaCuenta(f.seleccion, c),
      );
      if (fila?.tipo !== 'cuentas') {
        sinAsignar.add(c.codigo);
        continue;
      }
      const lista = detalle.get(fila.clave) ?? [];
      detalle.set(fila.clave, lista);
      let cuenta = lista.find((x) => x.codigo === c.codigo);
      if (!cuenta) {
        cuenta = {
          codigo: c.codigo,
          nombre: c.nombre,
          valores: columnas.map((x) => (x.cuentas ? 0n : null)),
        };
        lista.push(cuenta);
      }
      cuenta.valores[i] =
        cuenta.valores[i]! + fila.signo * c.netoDeudorCentimos;
    }
  });

  const resueltas = new Map<string, (bigint | null)[]>();
  const resolver = (
    clave: string,
    camino: readonly string[],
  ): (bigint | null)[] => {
    const hecho = resueltas.get(clave);
    if (hecho) return hecho;
    const f = porClave.get(clave);
    if (!f || camino.includes(clave))
      throw new RangeError(
        `Referencia ${f ? 'circular' : 'desconocida'}: ${clave}`,
      );
    const de = (k: string) => resolver(k, [...camino, clave]);
    let valores: (bigint | null)[];
    if (f.tipo === 'cociente') {
      const n = de(f.numerador);
      const d = de(f.denominador);
      valores = n.map((v, i) =>
        v === null || d[i] === null ? null : cocienteBps(v, d[i]!),
      );
    } else {
      const partes =
        f.tipo === 'subtotal'
          ? f.suma.map(de)
          : (detalle.get(clave) ?? []).map((c) => c.valores);
      valores = columnas.map((c, i) =>
        c.cuentas ? sumCents(partes.map((p) => p[i] ?? 0n)) : null,
      );
    }
    resueltas.set(clave, valores);
    return valores;
  };

  const base = resolver(def.base, []);
  const filas = def.filas.map((f): FilaInforme => {
    const valores = resolver(f.clave, []);
    const actual = valores[0] ?? null;
    return {
      clave: f.clave,
      etiqueta: f.etiqueta,
      tipo: f.tipo,
      valores,
      verticalBps: valores.map((v, i) =>
        f.tipo === 'cociente' || v === null || base[i] === null
          ? null
          : cocienteBps(v, base[i]!),
      ),
      variaciones: valores.slice(1).map((v) => {
        if (actual === null || v === null)
          return { variacion: null, variacionBps: null };
        // Un cociente se compara en puntos, no en tanto por ciento.
        if (f.tipo === 'cociente')
          return { variacion: actual - v, variacionBps: null };
        const y = variacionYoY(actual, v);
        return {
          variacion: y.variacionCentimos,
          variacionBps: y.variacionBps,
        };
      }),
      cuentas: (detalle.get(f.clave) ?? []).sort((a, b) =>
        a.codigo < b.codigo ? -1 : 1,
      ),
    };
  });
  return { filas, sinAsignar: [...sinAsignar].sort() };
}

/** Estimación lineal a doce meses. Quien la muestre la marca como estimación. */
export function anualizar(importe: bigint, meses: number): bigint {
  if (!Number.isInteger(meses) || meses < 1 || meses > 12)
    throw new RangeError('Meses entre 1 y 12');
  return mulDivRound(importe, 12n, BigInt(meses));
}

/**
 * Efecto en el resultado antes de impuestos de abaratar los
 * aprovisionamientos un punto sobre ventas, y de vender un 1 % más o menos con
 * el mismo peso de aprovisionamientos y sin cambiar los demás gastos.
 */
export function sensibilidades(p: {
  ventasCentimos: bigint;
  /** Con el signo de la PyG: un gasto es negativo. */
  aprovisionamientosCentimos: bigint;
}) {
  return {
    puntoAprovisionamientosCentimos: mulDivRound(p.ventasCentimos, 1n, 100n),
    ventasUnoPorCientoCentimos: mulDivRound(
      p.ventasCentimos + p.aprovisionamientosCentimos,
      1n,
      100n,
    ),
  };
}
