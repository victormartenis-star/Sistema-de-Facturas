import { sql } from 'drizzle-orm';
import type { Tx } from '@erp/db';
import { campoLibro, toCents, type LibroOficial } from '@erp/shared';

export interface MetadatosContenido {
  asientos: number;
  primerNumero: number | null;
  ultimoNumero: number | null;
  totalDebeCentimos: bigint;
  totalHaberCentimos: bigint;
}

type Fila = {
  numero: number;
  fecha: string;
  origen: string;
  concepto: string;
  linea: number;
  cuenta: string;
  debe: string;
  haber: string;
  concepto_linea: string | null;
};

/** Orden por cursor de clave de negocio; cada lectura conserva un máximo de 500 apuntes. */
export async function* contenidoPorLotes(
  tx: Tx,
  companyId: string,
  ejercicio: number,
  libro: LibroOficial,
  meta: MetadatosContenido,
): AsyncGenerator<string> {
  if (libro === 'inventarios_cuentas_anuales')
    throw new RangeError('Libro pendiente de Fase 64');
  const [resumen] = (
    await tx.execute<{
      n: number;
      primero: number | null;
      ultimo: number | null;
    }>(sql`
    select count(*)::int as n, min(number)::int as primero, max(number)::int as ultimo
      from journal_entries where company_id = ${companyId} and fiscal_year = ${ejercicio}
  `)
  ).rows;
  meta.asientos = resumen.n;
  meta.primerNumero = resumen.primero;
  meta.ultimoNumero = resumen.ultimo;
  meta.totalDebeCentimos = 0n;
  meta.totalHaberCentimos = 0n;
  yield `LIBRO|${libro}|${ejercicio}\n`;

  let ultimaCuenta = '';
  let ultimoNumero = 0;
  let ultimaLinea = 0;
  let cuentaActual = '';
  let asientoActual = 0;
  let ordinal = 0;
  let debeCuenta = 0n;
  let haberCuenta = 0n;
  for (;;) {
    const orden =
      libro === 'diario'
        ? sql`(j.number, l.line_no) > (${ultimoNumero}, ${ultimaLinea})`
        : sql`(a.code, j.number, l.line_no) > (${ultimaCuenta}, ${ultimoNumero}, ${ultimaLinea})`;
    const filas = (
      await tx.execute<Fila>(sql`
      select j.number as numero, j.entry_date::text as fecha, j.source as origen,
             j.description as concepto, l.line_no as linea, a.code as cuenta,
             l.debit::text as debe, l.credit::text as haber,
             l.description as concepto_linea
        from journal_entry_lines l
        join journal_entries j on j.id = l.entry_id and j.company_id = l.company_id
        join ledger_accounts a on a.id = l.account_id and a.company_id = l.company_id
       where l.company_id = ${companyId} and j.fiscal_year = ${ejercicio} and ${orden}
       order by ${libro === 'diario' ? sql`j.number, l.line_no` : sql`a.code, j.number, l.line_no`}
       limit 500
    `)
    ).rows;
    if (!filas.length) break;
    for (const f of filas) {
      const d = toCents(f.debe);
      const h = toCents(f.haber);
      meta.totalDebeCentimos += d;
      meta.totalHaberCentimos += h;
      if (libro === 'diario') {
        if (f.numero !== asientoActual) {
          asientoActual = f.numero;
          ordinal = 0;
          yield `A|${f.numero}|${f.fecha}|${f.origen}|${campoLibro(f.concepto)}\n`;
        }
        ordinal++;
        yield `L|${f.numero}|${ordinal}|${f.cuenta}|${d}|${h}|${campoLibro(f.concepto_linea)}\n`;
      } else {
        if (cuentaActual && cuentaActual !== f.cuenta) {
          yield `S|${cuentaActual}|${debeCuenta}|${haberCuenta}|${debeCuenta - haberCuenta}\n`;
          debeCuenta = 0n;
          haberCuenta = 0n;
        }
        cuentaActual = f.cuenta;
        debeCuenta += d;
        haberCuenta += h;
        if (libro === 'mayor') {
          yield `M|${f.cuenta}|${f.numero}|${f.fecha}|${d}|${h}|${debeCuenta - haberCuenta}|${campoLibro(f.concepto_linea ?? f.concepto)}\n`;
        }
      }
      ultimaCuenta = f.cuenta;
      ultimoNumero = f.numero;
      ultimaLinea = f.linea;
    }
  }
  if (cuentaActual) {
    yield `S|${cuentaActual}|${debeCuenta}|${haberCuenta}|${debeCuenta - haberCuenta}\n`;
  }
  yield `T|${meta.totalDebeCentimos}|${meta.totalHaberCentimos}\n`;
}
