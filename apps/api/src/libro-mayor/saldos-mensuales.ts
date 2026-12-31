import { sql } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import {
  agregarApuntesPorCuenta,
  periodoSaldo,
  siguienteNumeroAsiento,
  ORIGEN_APERTURA,
} from '@erp/shared';

/*
 * Opción 4 · Tramo 53.0 — piezas del mayor que se ejecutan DENTRO de la
 * transacción del asiento (`ContabilidadService.contabilizar`, único punto de
 * escritura): numeración correlativa y saldos mensuales precalculados
 * (ADR-F2). Funciones, no proveedores: no crean dependencias entre módulos.
 */

/**
 * Número del asiento nuevo según `siguienteNumeroAsiento`. Debe llamarse con
 * el bloqueo consultivo `asiento:<empresa>:<ejercicio>` ya tomado; el trigger
 * `erp_asiento_numeracion` aplica la misma regla en la base.
 */
export async function siguienteNumeroEnTx(
  tx: Tx,
  companyId: string,
  ejercicio: number,
  origen: string,
): Promise<number> {
  const { rows } = await tx.execute<{
    maximo: number;
    uno_ocupado: boolean;
    reservada: boolean;
  }>(sql`
    select
      coalesce((select max(number) from journal_entries
                 where company_id = ${companyId} and fiscal_year = ${ejercicio}), 0)::int as maximo,
      exists (select 1 from journal_entries
               where company_id = ${companyId} and fiscal_year = ${ejercicio} and number = 1) as uno_ocupado,
      exists (select 1 from journal_entries
               where company_id = ${companyId} and fiscal_year = ${ejercicio - 1}) as reservada`);
  const f = rows[0];
  return siguienteNumeroAsiento({
    maximo: Number(f.maximo),
    unoLibre: !f.uno_ocupado,
    aperturaReservada: f.reservada,
    esApertura: origen === ORIGEN_APERTURA,
  });
}

export interface ApunteSaldoTx {
  accountId: string;
  debitCents: bigint;
  creditCents: bigint;
}

/**
 * Suma los apuntes de un asiento a `ledger_balances_monthly` (upsert
 * acumulativo por empresa, ejercicio, período y cuenta). El contra-asiento
 * llega con `origenAnulado` y cae en el período del asiento que anula.
 */
export async function acumularSaldosEnTx(
  tx: Tx,
  a: {
    companyId: string;
    ejercicio: number;
    mesNatural: number;
    origen: string;
    origenAnulado: string | null;
    apuntes: readonly ApunteSaldoTx[];
  },
): Promise<void> {
  const mes = periodoSaldo({
    origen: a.origen,
    origenAnulado: a.origenAnulado,
    mes: a.mesNatural,
  });
  const porCuenta = agregarApuntesPorCuenta(
    a.apuntes.map((p) => ({
      cuentaId: p.accountId,
      debeCentimos: p.debitCents,
      haberCentimos: p.creditCents,
    })),
  );
  for (const f of porCuenta) {
    await tx.execute(sql`
      insert into ledger_balances_monthly
        (company_id, fiscal_year, month, account_id, debit_cents, credit_cents, lines_count, updated_at)
      values (${a.companyId}, ${a.ejercicio}, ${mes}, ${f.cuentaId},
              ${f.debeCentimos.toString()}::bigint, ${f.haberCentimos.toString()}::bigint, ${f.lineas}, now())
      on conflict (company_id, fiscal_year, month, account_id) do update set
        debit_cents = ledger_balances_monthly.debit_cents + excluded.debit_cents,
        credit_cents = ledger_balances_monthly.credit_cents + excluded.credit_cents,
        lines_count = ledger_balances_monthly.lines_count + excluded.lines_count,
        updated_at = now()`);
  }
}
