import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  and,
  between,
  eq,
  gt,
  inArray,
  isNotNull,
  like,
  or,
  sql,
} from 'drizzle-orm';
import {
  costCenters,
  ledgerAccounts,
  ledgerBalancesMonthly,
  ledgerBalancesMonthlyAnalytic,
  type Tx,
} from '@erp/db';
import {
  construirComparativaYoY,
  type ComparativaYoYDto,
  type ComparativaYoYQuery,
} from '@erp/shared';
import { exigirObraAccesible } from '../common/acceso-obra';
import { centroNoEncontrado } from '../control-analitico/centros-coste.service';
import { DbService } from '../db/db.service';

@Injectable()
export class AnalisisFinancieroService {
  constructor(private readonly dbs: DbService) {}

  comparar(
    q: ComparativaYoYQuery,
    informe: 'yoy' | 'pyg',
  ): Promise<ComparativaYoYDto> {
    return this.dbs.db.transaction(
      async (tx) => {
        const companyId = this.dbs.getCompanyId();
        const { centros, obra, restringido } = await this.ambito(
          tx,
          companyId,
          q,
        );
        const porCentro = q.agrupacion === 'centro';
        const analitico = !!(obra || q.centro || porCentro);
        const dim = ledgerBalancesMonthlyAnalytic;
        const mayor = ledgerBalancesMonthly;
        const saldos = analitico ? dim : mayor;
        const filas = await tx
          .select({
            codigo: ledgerAccounts.code,
            nombre: ledgerAccounts.name,
            tipo: ledgerAccounts.type,
            masaBalance: ledgerAccounts.masaBalance,
            partidaPygDetalle: ledgerAccounts.partidaPygDetalle,
            centroId: analitico ? dim.costCenterId : sql<null>`null`,
            ejercicio: saldos.fiscalYear,
            mes: saldos.month,
            netoDeudorCentimos: analitico
              ? dim.netDebitCents
              : sql<bigint>`${mayor.debitCents} - ${mayor.creditCents}`.mapWith(
                  BigInt,
                ),
          })
          .from(ledgerAccounts)
          .leftJoin(
            saldos,
            and(
              eq(saldos.companyId, ledgerAccounts.companyId),
              eq(saldos.accountId, ledgerAccounts.id),
              inArray(saldos.fiscalYear, [q.ejercicio - 1, q.ejercicio]),
              between(saldos.month, 1, q.mes),
              analitico ? undefined : gt(mayor.linesCount, 0),
              obra ? eq(dim.projectId, obra) : undefined,
              q.centro ? eq(dim.costCenterId, q.centro) : undefined,
              porCentro ? isNotNull(dim.costCenterId) : undefined,
            ),
          )
          .where(
            and(
              eq(ledgerAccounts.companyId, companyId),
              q.cuenta ? eq(ledgerAccounts.code, q.cuenta) : undefined,
              q.grupo ? like(ledgerAccounts.code, `${q.grupo}%`) : undefined,
              q.agrupacion === '629'
                ? like(ledgerAccounts.code, '629%')
                : undefined,
              informe === 'pyg'
                ? or(
                    like(ledgerAccounts.code, '6%'),
                    like(ledgerAccounts.code, '7%'),
                  )
                : porCentro
                  ? like(ledgerAccounts.code, '6%')
                  : undefined,
              // Una cuenta solicitada o una subcuenta 629 sin apuntes conserva
              // sus huecos. Un usuario de obra solo ve cuentas con actividad propia.
              restringido || (!q.cuenta && q.agrupacion !== '629')
                ? isNotNull(saldos.accountId)
                : undefined,
            ),
          );
        return construirComparativaYoY(q, informe, filas, centros);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async ambito(tx: Tx, companyId: string, q: ComparativaYoYQuery) {
    const permitidas = await this.dbs.getObrasAccesibles(tx);
    const restringido = permitidas !== null;
    if (restringido && !q.obra && !q.centro) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message:
          'Selecciona una obra o un centro de tus obras para consultar la comparativa',
      });
    }
    const centros =
      q.centro || q.agrupacion === 'centro'
        ? await tx
            .select({
              id: costCenters.id,
              nombre: costCenters.name,
              obra: costCenters.projectId,
            })
            .from(costCenters)
            .where(
              and(
                eq(costCenters.companyId, companyId),
                q.centro ? eq(costCenters.id, q.centro) : undefined,
                q.obra ? eq(costCenters.projectId, q.obra) : undefined,
                restringido
                  ? inArray(costCenters.projectId, permitidas)
                  : undefined,
              ),
            )
        : [];
    if (q.centro && !centros.length) throw centroNoEncontrado();
    // Una imputación sin obra puede pertenecer a un centro general. Nunca
    // se convierte en actividad visible para un rol restringido por obra.
    const obra = q.obra ?? (restringido ? centros[0]?.obra : null);
    if (obra) await exigirObraAccesible(this.dbs, obra, { tx });
    return { centros, obra, restringido };
  }
}
