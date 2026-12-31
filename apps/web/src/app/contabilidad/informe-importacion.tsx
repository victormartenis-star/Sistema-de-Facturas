import {
  centimosHistoricos,
  type ConciliacionImportacionDto,
  type DetalleImportacionDto,
} from '@erp/shared';
import { eurosCentimos } from '../../lib/importes';
import { periodoTexto } from '../../lib/pgc';

type Totales = Pick<
  DetalleImportacionDto,
  'debeCentimos' | 'haberCentimos' | 'cuadra' | 'ejercicio' | 'mes' | 'hash'
>;

export function ResumenMes({ datos }: { datos: Totales }) {
  const neto = BigInt(datos.debeCentimos) - BigInt(datos.haberCentimos);
  return (
    <div className="space-y-2">
      <dl className="grid gap-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-gray-500">
            Debe · {periodoTexto(datos.ejercicio, datos.mes)}
          </dt>
          <dd className="text-lg font-semibold tabular-nums">
            {eurosCentimos(datos.debeCentimos)}
          </dd>
        </div>
        <div>
          <dt className="text-gray-500">Haber</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {eurosCentimos(datos.haberCentimos)}
          </dd>
        </div>
        <div>
          <dt className="text-gray-500">Cuadre del mes</dt>
          <dd className="mt-1 font-semibold">
            {datos.cuadra && neto === 0n ? (
              <span className="text-emerald-800">Cuadra al céntimo</span>
            ) : (
              <span className="text-red-700" role="alert">
                Descuadre de {eurosCentimos(neto.toString())}
              </span>
            )}
          </dd>
        </div>
      </dl>
      <p className="break-all text-xs text-gray-500">
        SHA-256 de las filas y el periodo <code>{datos.hash}</code>
      </p>
    </div>
  );
}

export function InformeConciliacion({
  datos,
}: {
  datos: Pick<ConciliacionImportacionDto, 'pendientes' | 'diferencias'>;
}) {
  return (
    <section className="space-y-2 text-sm" aria-label="Conciliación">
      <h3 className="font-semibold">Conciliación por cuenta</h3>
      {datos.pendientes.length > 0 && (
        <p className="text-amber-900">
          Comparación parcial. Hay cuentas sin destino.
        </p>
      )}
      {datos.diferencias.length === 0 ? (
        !datos.pendientes.length && (
          <p className="text-emerald-800">Sin diferencias con el mayor.</p>
        )
      ) : (
        <div className="max-h-64 overflow-auto rounded-lg border border-gray-200">
          <table className="w-full text-right tabular-nums">
            <thead className="sticky top-0 bg-gray-50 text-xs">
              <tr>
                <th className="p-2 text-left">Cuenta</th>
                <th className="p-2">Saldo ERP menos saldo de origen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {datos.diferencias.map((d) => (
                <tr key={d.cuenta}>
                  <th className="p-2 text-left font-mono font-normal">
                    {d.cuenta}
                  </th>
                  <td className="px-2">
                    {eurosCentimos(d.diferenciaCentimos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function FilasRevisadas({
  filas,
}: {
  filas: DetalleImportacionDto['filas'];
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="w-full text-right text-sm tabular-nums">
        <thead className="bg-gray-50 text-xs">
          <tr>
            <th className="p-2 text-left">Cuenta externa</th>
            <th className="p-2 text-left">Destino PGC</th>
            <th className="p-2">Debe</th>
            <th className="p-2">Haber</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {filas.map((f, i) => (
            <tr key={i}>
              <td className="p-2 text-left font-mono">{f.cuentaExterna}</td>
              <td className="p-2 text-left font-mono">
                {f.cuenta ?? 'Pendiente'}
              </td>
              <td className="px-2">
                {eurosCentimos(centimosHistoricos(f.debe).toString())}
              </td>
              <td className="px-2">
                {eurosCentimos(centimosHistoricos(f.haber).toString())}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
