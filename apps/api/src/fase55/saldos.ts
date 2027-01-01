import type { Tx } from '@erp/db';
import { ratiosPgc } from '@erp/shared';
import {
  esAnalitico,
  faltaApertura,
  leerDoceMeses,
  leerSaldosMayor,
} from '../libro-mayor/lectura-mayor';
import type { Ambito55 } from './ambito';

export async function leerRatios(
  tx: Tx,
  a: Ambito55,
  ejercicio: number,
  fecha: string,
) {
  const analitico = esAnalitico(a);
  // El nombre de la cuenta no forma parte del contrato de la Fase 55.
  const saldos = (await leerSaldosMayor(tx, a, ejercicio, fecha)).map(
    ({ nombre: _nombre, ...s }) => s,
  );
  const ultimosDoceMeses = analitico
    ? []
    : await leerDoceMeses(tx, a.companyId, fecha);
  const descuadre = saldos.reduce((s, f) => s + f.netoDeudorCentimos, 0n);
  const aperturaPendiente = analitico
    ? null
    : await faltaApertura(tx, a.companyId, ejercicio, fecha);
  const r = ratiosPgc(saldos, {
    cobertura: descuadre === 0n && !aperturaPendiente ? 'completa' : 'parcial',
    ultimosDoceMeses,
  });
  return {
    ...r,
    ejercicio,
    fecha,
    analitico,
    aperturaPendiente,
    coberturaDoceMeses: ultimosDoceMeses.length === 0 ? 'sin_base' : 'completa',
    cuentas: saldos,
  };
}
