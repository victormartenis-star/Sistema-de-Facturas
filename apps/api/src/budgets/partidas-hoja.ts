import { sql, type SQL } from 'drizzle-orm';
import { budgetItems } from '@erp/db';

/**
 * Condición SQL "esta partida es una hoja": no hay en el mismo presupuesto
 * ninguna otra cuyo `parent_code` sea su código.
 *
 * En un árbol BC3 los capítulos guardan su importe acumulado (precio del
 * capítulo × 1) **y** sus partidas hijas también están en la tabla. Sumar
 * todas las filas cuenta el mismo importe una vez por cada nivel del árbol;
 * el importe de un presupuesto es la suma de sus **hojas**. En un
 * presupuesto manual (todas las partidas sin padre) son todas hojas y el
 * resultado no cambia.
 */
export function esPartidaHoja(): SQL {
  return sql`not exists (
    select 1 from ${budgetItems} as hija
    where hija.budget_id = ${budgetItems.budgetId}
      and hija.parent_code = ${budgetItems.code}
  )`;
}
