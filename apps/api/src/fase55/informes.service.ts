import { Injectable } from '@nestjs/common';
import type { Tx } from '@erp/db';
import {
  cicloCaja,
  morosidad,
  periodosMediosSaldos,
  pmpIcac,
  simularProntoPago,
  type CicloCajaQuery,
  type MorosidadQuery,
  type RatiosLiquidezQuery,
  type SimulacionProntoPagoInput,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import {
  ambito55,
  dto55,
  identificar,
  nombrarTerceros,
  type Ambito55,
} from './ambito';
import { leerCartera } from './cartera';
import { leerRatios } from './saldos';

function pagina<T>(filas: readonly T[], q: MorosidadQuery) {
  const inicio = (q.pagina - 1) * q.limite;
  return {
    pagina: q.pagina,
    limite: q.limite,
    total: filas.length,
    datos: filas.slice(inicio, inicio + q.limite),
  };
}

@Injectable()
export class InformesLiquidezService {
  constructor(private readonly dbs: DbService) {}

  private leer<T>(
    q: Partial<RatiosLiquidezQuery>,
    fn: (tx: Tx, a: Ambito55) => Promise<T>,
  ) {
    return this.dbs.db.transaction(
      async (tx) => {
        const a = await ambito55(this.dbs, tx, q);
        // Los importes son los contabilizados en la sociedad. La moneda original
        // de un extracto no es un segundo ingreso ni una base de ponderación.
        return dto55({ moneda: a.moneda, ...(await fn(tx, a)) });
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  ratios(q: RatiosLiquidezQuery) {
    return this.leer(q, (tx, a) => leerRatios(tx, a, q.ejercicio, q.fecha));
  }

  periodos(q: CicloCajaQuery, conCiclo: boolean) {
    return this.leer(q, async (tx, a) => {
      const { ejercicio, fecha, desde, metodo } = q;
      const cartera = await leerCartera(tx, a, desde, fecha);
      const saldos = periodosMediosSaldos(cartera);
      const { operaciones, ...transaccional } = cartera;
      const pmcDias = metodo === 'saldos' ? saldos.pmcDias : cartera.pmc.dias;
      const pmpDias = metodo === 'saldos' ? saldos.pmpDias : cartera.pmp.dias;
      const detalle = pagina(
        operaciones.filter((o) => o.enPeriodo),
        q,
      );
      const datos = await identificar(tx, a.companyId, detalle.datos);
      const resultado = {
        ejercicio,
        fecha,
        desde,
        metodo,
        pmcDias,
        pmpDias,
        transaccional,
        saldos,
        pmpIcac: pmpIcac(cartera),
        detalle: { ...detalle, datos },
      };
      if (!conCiclo) return resultado;
      const mayor = await leerRatios(tx, a, ejercicio, fecha);
      // Los aprovisionamientos del mayor son acumulados del ejercicio. Para
      // un intervalo más corto se resta el acumulado anterior al primer día.
      const antes =
        desde === ejercicio + '-01-01'
          ? null
          : await leerRatios(
              tx,
              a,
              ejercicio,
              new Date(Date.parse(desde + 'T00:00:00Z') - 86400000)
                .toISOString()
                .slice(0, 10),
            );
      const ciclo =
        mayor.flujos &&
        antes?.cobertura !== 'parcial' &&
        cartera.cobertura === 'completa'
          ? cicloCaja({
              existenciasCentimos: mayor.masas.existenciasCentimos,
              aprovisionamientosCentimos:
                mayor.flujos.aprovisionamientosCentimos -
                (antes?.flujos?.aprovisionamientosCentimos ?? 0n),
              diasPeriodo: cartera.diasPeriodo,
              pmcDias,
              pmpDias,
            })
          : null;
      return {
        ...resultado,
        coberturaMayor: mayor.cobertura,
        ciclo,
        nofCentimos: mayor.nofCentimos,
      };
    });
  }

  morosidad(q: MorosidadQuery) {
    return this.leer(q, async (tx, a) => {
      const cartera = await leerCartera(tx, a, q.desde, q.fecha);
      const { facturas, proveedores, tramos } = morosidad(cartera);
      const detalle = pagina(facturas, q);
      const datos = await identificar(tx, a.companyId, detalle.datos);
      const deudas = await nombrarTerceros(tx, a.companyId, proveedores);
      return {
        ejercicio: q.ejercicio,
        fecha: q.fecha,
        desde: q.desde,
        cobertura: cartera.cobertura,
        excluidas: cartera.excluidas,
        tramos,
        proveedores: deudas,
        subcontratas: deudas.filter((t) => t.subcontrata),
        detalle: { ...detalle, datos },
        pmpIcac: pmpIcac(cartera),
      };
    });
  }

  simular(p: SimulacionProntoPagoInput) {
    return this.leer({}, async () =>
      simularProntoPago({
        ...p,
        nominalCentimos: BigInt(p.nominalCentimos),
        descuentoBps: BigInt(p.descuentoBps),
        costeFinanciacionBps: BigInt(p.costeFinanciacionBps),
      }),
    );
  }
}
