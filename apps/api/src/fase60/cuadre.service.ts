import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { intercompanyEliminations as eliminaciones } from '@erp/db';
import {
  normalizarNif,
  toCents,
  type CuadreVinculadasQuery,
} from '@erp/shared';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { corteDe } from '../fase64/comun';
import { HoldingService } from '../holding/holding.service';
import { leerOperaciones, leerPartes } from './lectura';

/**
 * Las facturas que la consolidación elimina de cada par de sociedades frente a
 * las que cada una registra como vinculadas. Lo pide la dominante, con el
 * permiso de consolidación de las demás (lo exige `HoldingService`). Una
 * diferencia es una contraparte sin marcar o una factura excluida.
 */
@Injectable()
export class CuadreVinculadasService {
  constructor(
    private readonly dbs: DbService,
    private readonly holding: HoldingService,
  ) {}

  async cuadre(q: CuadreVinculadasQuery) {
    corteDe(q.ejercicio);
    const { companyId } = this.dbs.getContext();
    // Son datos de toda la empresa: un usuario limitado a obras no entra.
    await this.dbs.db.transaction((tx) => ambito55(this.dbs, tx));
    const desde = `${q.ejercicio}-01-01`;
    const hasta = `${q.ejercicio}-12-31`;
    const { moneda, sociedades, pares } =
      await this.holding.operacionesIntragrupo(q.grupoId, { desde, hasta });
    const porNif = new Map(
      sociedades.filter((s) => s.nif).map((s) => [normalizarNif(s.nif), s.id]),
    );
    const filas = new Map<string, Fila>();
    const fila = (vendedorId: string, compradorId: string) => {
      const k = `${vendedorId}|${compradorId}`;
      const f = filas.get(k) ?? {
        vendedorId,
        compradorId,
        eliminacion: { ventas: 0n, compras: 0n },
        vinculadas: { ventas: 0n, compras: 0n },
        aplicada: null,
      };
      filas.set(k, f);
      return f;
    };
    for (const p of pares)
      if (p.ventas || p.compras)
        fila(p.vendedor, p.comprador).eliminacion = {
          ventas: toCents(p.ventas),
          compras: toCents(p.compras),
        };
    await this.dbs.db.transaction(
      async (tx) => {
        for (const s of sociedades) {
          const contraparte = new Map(
            (await leerPartes(tx, s.id)).map((p) => [
              p.id,
              p.nif ? porNif.get(normalizarNif(p.nif)) : undefined,
            ]),
          );
          for (const o of await leerOperaciones(tx, s.id, desde, hasta)) {
            const otra = contraparte.get(o.parteId);
            if (o.origen !== 'factura' || o.tipo === 'excluida') continue;
            if (!otra || otra === s.id) continue;
            if (o.sentido === 'ingreso')
              fila(s.id, otra).vinculadas.ventas += o.importeCentimos;
            else fila(otra, s.id).vinculadas.compras += o.importeCentimos;
          }
        }
        const aplicadas = await tx
          .select({
            vendedor: eliminaciones.sellerCompanyId,
            comprador: eliminaciones.buyerCompanyId,
            importe: eliminaciones.amount,
          })
          .from(eliminaciones)
          .where(
            and(
              eq(eliminaciones.companyId, companyId),
              eq(eliminaciones.groupId, q.grupoId),
              eq(eliminaciones.periodFrom, desde),
              eq(eliminaciones.periodTo, hasta),
              eq(eliminaciones.kind, 'operaciones'),
              eq(eliminaciones.status, 'aplicada'),
            ),
          );
        for (const a of aplicadas)
          fila(a.vendedor, a.comprador).aplicada = toCents(a.importe);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    // Una eliminación aplicada puede ser de sociedades ya fuera del perímetro.
    await this.holding.exigirAcceso(
      [...filas.values()].flatMap((f) => [f.vendedorId, f.compradorId]),
    );
    const salida = [...filas].sort(([a], [b]) => (a < b ? -1 : 1));
    const resultado = salida.map(([, f]) => ({
      vendedorId: f.vendedorId,
      compradorId: f.compradorId,
      eliminacion: {
        ventasCentimos: f.eliminacion.ventas,
        comprasCentimos: f.eliminacion.compras,
        /** Debe de la eliminación aplicada del año; nulo si no se ha aplicado. */
        aplicadaCentimos: f.aplicada,
      },
      vinculadas: {
        ventasCentimos: f.vinculadas.ventas,
        comprasCentimos: f.vinculadas.compras,
      },
      diferenciaVentasCentimos: f.eliminacion.ventas - f.vinculadas.ventas,
      diferenciaComprasCentimos: f.eliminacion.compras - f.vinculadas.compras,
      cuadra:
        f.eliminacion.ventas === f.vinculadas.ventas &&
        f.eliminacion.compras === f.vinculadas.compras,
    }));
    return dto55({
      ejercicio: q.ejercicio,
      grupoId: q.grupoId,
      moneda,
      sociedades: sociedades.map(({ id, nombre, moneda }) => ({
        id,
        nombre,
        moneda,
      })),
      pares: resultado,
      cuadra: resultado.every((f) => f.cuadra),
    });
  }
}

interface Fila {
  vendedorId: string;
  compradorId: string;
  eliminacion: { ventas: bigint; compras: bigint };
  vinculadas: { ventas: bigint; compras: bigint };
  aplicada: bigint | null;
}
