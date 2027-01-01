import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Tx } from '@erp/db';
import {
  addMonths,
  balancePorMasas,
  COLUMNAS_PATRIMONIO,
  ecpnEntreFechas,
  efeIndirecto,
  mismaFechaAnioAnterior,
  pygConSensibilidad,
  sumCents,
  type AvisoInformeDto,
  type BalanceInformeDto,
  type ColumnaInformeDto,
  type FlujosInformeDto,
  type InformeAFechaQuery,
  type InformePeriodoQuery,
  type PatrimonioInformeDto,
  type SensibilidadInformeDto,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import { ambito55, dto55, type Ambito55 } from '../fase55/ambito';
import {
  esAnalitico,
  faltaApertura,
  leerDoceMeses,
  leerMovimientosMayor,
  leerSaldosMayor,
  mesesSinApuntes,
} from '../libro-mayor/lectura-mayor';

const anio = (fecha: string) => Number(fecha.slice(0, 4));
const inicio = (fecha: string) => `${fecha.slice(0, 4)}-01-01`;
const avisoApertura = (cuando: string): AvisoInformeDto => ({
  codigo: 'APERTURA_PENDIENTE',
  mensaje: `Falta el asiento de apertura del ejercicio ${cuando}: los saldos solo recogen los movimientos del año`,
});

/**
 * Balance, patrimonio, flujos y sensibilidad (tramo 73.0 + 54.1). Solo
 * lectura: la clasificación y el cálculo viven en `@erp/shared` y los saldos
 * salen de la lectura única del mayor.
 */
@Injectable()
export class InformesFinancierosService {
  constructor(private readonly dbs: DbService) {}

  private leer<T>(
    q: { obra?: string; centro?: string },
    fn: (tx: Tx, a: Ambito55) => Promise<T>,
  ) {
    return this.dbs.db.transaction(
      async (tx) => {
        const a = await ambito55(this.dbs, tx, q);
        return dto55({ moneda: a.moneda, ...(await fn(tx, a)) });
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  balance(q: InformeAFechaQuery): Promise<BalanceInformeDto> {
    return this.leer(q, async (tx, a) => {
      const analitico = esAnalitico(a);
      const cierre = `${anio(q.fecha) - 1}-12-31`;
      const anterior = mismaFechaAnioAnterior(q.fecha);
      const cortes = [
        ['actual', 'A la fecha', q.fecha],
        ['cierreAnterior', 'Cierre anterior', cierre],
        ['anioAnterior', 'Misma fecha del año anterior', anterior],
      ] as const;
      const lecturas = [];
      for (const [clave, etiqueta, fecha] of cortes)
        lecturas.push({
          clave,
          etiqueta,
          fecha,
          saldos: await leerSaldosMayor(tx, a, anio(fecha), fecha),
          pendiente:
            !analitico &&
            (await faltaApertura(tx, a.companyId, anio(fecha), fecha)),
        });
      const b = balancePorMasas(lecturas);
      const avisos: AvisoInformeDto[] = [];
      if (analitico)
        avisos.push({
          codigo: 'INFORME_PARCIAL_POR_AMBITO',
          mensaje:
            'Un balance por obra o centro solo recoge los apuntes imputados: no tiene por qué cuadrar',
        });
      for (const [i, l] of lecturas.entries()) {
        if (l.pendiente && l.saldos.length)
          avisos.push(avisoApertura(l.fecha.slice(0, 4)));
        if (!analitico && b.descuadreCentimos[i])
          avisos.push({
            codigo: 'BALANCE_DESCUADRADO',
            mensaje: `${l.etiqueta}: el activo no coincide con el patrimonio neto y el pasivo`,
          });
        if (!analitico && b.descubiertos[i].length)
          avisos.push({
            codigo: 'BANCO_DESCUBIERTO',
            mensaje: `${l.etiqueta}: saldo acreedor en ${b.descubiertos[i]
              .map((c) => `${c.codigo} ${c.nombre}`)
              .join(', ')}. Resta en el efectivo; no se reclasifica`,
          });
      }
      const sinMasa = [...new Set(b.sinClasificar.flat())].sort();
      if (sinMasa.length)
        avisos.push({
          codigo: 'CUENTAS_SIN_CLASIFICAR',
          mensaje: `Cuentas sin masa del balance: ${sinMasa.join(', ')}`,
        });
      return {
        fecha: q.fecha,
        analitico,
        columnas: lecturas.map((l, i): ColumnaInformeDto => ({
          clave: l.clave,
          etiqueta: l.etiqueta,
          desde: inicio(l.fecha),
          hasta: l.fecha,
          cobertura: !l.saldos.length
            ? 'sin_datos'
            : analitico ||
                l.pendiente ||
                b.sinClasificar[i].length ||
                b.descuadreCentimos[i] !== 0n
              ? 'parcial'
              : 'completa',
          estimacion: false,
        })),
        descuadreCentimos: b.descuadreCentimos,
        filas: b.filas,
        avisos,
      };
    });
  }

  patrimonio(q: InformePeriodoQuery): Promise<PatrimonioInformeDto> {
    return this.periodo(q, async (tx, a, pendiente) => {
      const e = ecpnEntreFechas(
        await leerMovimientosMayor(tx, a.companyId, q.desde, q.hasta),
      );
      const final = await this.lineaBalance(tx, a, q.hasta, 'patrimonioNeto');
      return {
        ...q,
        columnas: COLUMNAS_PATRIMONIO.map(([clave, etiqueta]) => ({
          clave,
          etiqueta,
        })),
        filas: e.filas,
        balanceFinalCentimos: final,
        cuadra: e.finalCentimos === final,
        avisos: pendiente,
      };
    });
  }

  flujos(q: InformePeriodoQuery): Promise<FlujosInformeDto> {
    return this.periodo(q, async (tx, a, pendiente) => {
      const f = efeIndirecto(
        await leerMovimientosMayor(tx, a.companyId, q.desde, q.hasta),
        Number(q.desde.slice(5, 7)),
        Number(q.hasta.slice(5, 7)),
      );
      // El efectivo del EFE es el subgrupo 57, sea cual sea su masa.
      const final = sumCents(
        (await leerSaldosMayor(tx, a, anio(q.hasta), q.hasta))
          .filter((s) => s.codigo.startsWith('57'))
          .map((s) => s.netoDeudorCentimos),
      );
      return {
        ...q,
        ...f,
        balanceFinalCentimos: final,
        cuadra: f.cuadra && f.efectivoFinalCentimos.at(-1) === final,
        avisos: pendiente,
      };
    });
  }

  sensibilidad(q: InformeAFechaQuery): Promise<SensibilidadInformeDto> {
    return this.leer(q, async (tx, a) => {
      const analitico = esAnalitico(a);
      const anterior = mismaFechaAnioAnterior(q.fecha);
      const acumulado = await leerSaldosMayor(tx, a, anio(q.fecha), q.fecha);
      // Se mira la empresa: una obra puede no tener actividad algún mes.
      const huecos = await mesesSinApuntes(tx, a.companyId, q.fecha);
      const huecosAnterior = await mesesSinApuntes(tx, a.companyId, anterior);
      const r = pygConSensibilidad({
        completo: huecos.length === 0,
        fecha: q.fecha,
        acumulado,
        anterior: await leerSaldosMayor(tx, a, anio(anterior), anterior),
        doceMeses: analitico
          ? []
          : await leerDoceMeses(tx, a.companyId, q.fecha),
      });
      const hayDatos = r.filas[0].valores;
      const columna = (
        i: number,
        clave: string,
        etiqueta: string,
        desde: string,
        hasta: string,
      ): ColumnaInformeDto => ({
        clave,
        etiqueta,
        desde,
        hasta,
        cobertura:
          hayDatos[i] === null
            ? 'sin_datos'
            : (clave === 'anterior' ? huecosAnterior : huecos).length &&
                clave !== 'doceMeses'
              ? 'parcial'
              : 'completa',
        estimacion: clave === 'anualizado',
      });
      return {
        fecha: q.fecha,
        analitico,
        columnas: [
          columna(0, 'acumulado', 'Acumulado', inicio(q.fecha), q.fecha),
          columna(
            1,
            'anterior',
            'Mismo periodo anterior',
            inicio(anterior),
            anterior,
          ),
          columna(
            2,
            'doceMeses',
            'Últimos doce meses',
            addMonths(`${q.fecha.slice(0, 7)}-01`, -11),
            q.fecha,
          ),
          columna(
            3,
            'anualizado',
            'Estimación anual',
            inicio(q.fecha),
            `${q.fecha.slice(0, 4)}-12-31`,
          ),
        ],
        filas: r.filas,
        sensibilidad: r.sensibilidad,
        avisos: (
          [
            [0, q.fecha, huecos, '. No se estima el año'],
            [1, anterior, huecosAnterior, ''],
          ] as const
        ).flatMap(([i, fecha, meses, fin]) =>
          meses.length && hayDatos[i] !== null
            ? [
                {
                  codigo: 'MESES_SIN_APUNTES' as const,
                  mensaje: `Meses de ${anio(fecha)} sin apuntes: ${meses.join(', ')}${fin}`,
                },
              ]
            : [],
        ),
      };
    });
  }

  /** Patrimonio y flujos son de toda la empresa: nadie los ve por obra. */
  private periodo<T>(
    q: InformePeriodoQuery,
    fn: (tx: Tx, a: Ambito55, avisos: AvisoInformeDto[]) => Promise<T>,
  ) {
    return this.leer({}, async (tx, a) => {
      if (a.restringido)
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Este informe es de toda la empresa',
        });
      const falta = await faltaApertura(
        tx,
        a.companyId,
        anio(q.hasta),
        q.hasta,
      );
      return fn(tx, a, falta ? [avisoApertura(q.hasta.slice(0, 4))] : []);
    });
  }

  private async lineaBalance(
    tx: Tx,
    a: Ambito55,
    fecha: string,
    clave: string,
  ) {
    const { filas } = balancePorMasas([
      { clave, saldos: await leerSaldosMayor(tx, a, anio(fecha), fecha) },
    ]);
    return filas.find((f) => f.clave === clave)!.valores[0] ?? 0n;
  }
}
