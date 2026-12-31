'use client';

import type { CuentasAnualesDto } from '@erp/shared';
import { formatEur } from '@/lib/api';

/** Balance, pérdidas y ganancias, ECPN y flujos de efectivo de un ejercicio. */
export function EstadosCuentas({ c }: { c: CuentasAnualesDto }) {
  const masa = (
    titulo: string,
    m: {
      total: number;
      cuentas: { cuenta: string; nombre: string; importe: number }[];
    },
  ) => (
    <details className="text-sm">
      <summary className="flex cursor-pointer justify-between gap-2 py-0.5">
        <span>{titulo}</span>
        <span className="font-semibold tabular-nums">{formatEur(m.total)}</span>
      </summary>
      <ul className="ml-4 text-xs text-gray-600">
        {m.cuentas.map((x) => (
          <li key={x.cuenta} className="flex justify-between gap-2">
            <span>
              {x.cuenta} {x.nombre}
            </span>
            <span className="tabular-nums">{formatEur(x.importe)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border bg-white p-3 shadow-sm">
          <p className="mb-1 text-xs font-semibold uppercase text-gray-500">
            Activo
          </p>
          {masa('Activo no corriente', c.balance.activoNoCorriente)}
          {masa('Activo corriente', c.balance.activoCorriente)}
          <p className="mt-1 flex justify-between border-t pt-1 text-sm font-semibold">
            <span>Total activo</span>
            <span className="tabular-nums">
              {formatEur(c.balance.totalActivo)}
            </span>
          </p>
        </div>
        <div className="rounded-xl border bg-white p-3 shadow-sm">
          <p className="mb-1 text-xs font-semibold uppercase text-gray-500">
            Patrimonio neto y pasivo
          </p>
          {masa('Patrimonio neto', c.balance.patrimonioNeto)}
          <p className="ml-4 text-xs text-gray-600">
            incluye resultado del ejercicio{' '}
            {formatEur(c.balance.resultadoEjercicio)}
          </p>
          {masa('Pasivo no corriente', c.balance.pasivoNoCorriente)}
          {masa('Pasivo corriente', c.balance.pasivoCorriente)}
          <p className="mt-1 flex justify-between border-t pt-1 text-sm font-semibold">
            <span>Total PN y pasivo</span>
            <span className="tabular-nums">
              {formatEur(c.balance.totalPatrimonioNetoYPasivo)}
            </span>
          </p>
        </div>
        <div className="rounded-xl border bg-white p-3 shadow-sm">
          <p className="mb-1 text-xs font-semibold uppercase text-gray-500">
            Pérdidas y ganancias
          </p>
          {c.pyg.partidas
            .filter((x) => x.importe !== 0)
            .map((x) => (
              <p key={x.clave} className="flex justify-between gap-2 text-sm">
                <span className="text-gray-600">{x.etiqueta}</span>
                <span className="tabular-nums">{formatEur(x.importe)}</span>
              </p>
            ))}
          <p className="mt-1 flex justify-between border-t pt-1 text-sm">
            <span>Resultado de explotación</span>
            <span className="tabular-nums">
              {formatEur(c.pyg.resultadoExplotacion)}
            </span>
          </p>
          <p className="flex justify-between text-sm">
            <span>Resultado financiero</span>
            <span className="tabular-nums">
              {formatEur(c.pyg.resultadoFinanciero)}
            </span>
          </p>
          <p className="flex justify-between text-sm font-semibold">
            <span>Resultado del ejercicio</span>
            <span className="tabular-nums">{formatEur(c.pyg.resultado)}</span>
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="overflow-x-auto rounded-xl border bg-white p-3 shadow-sm lg:col-span-2">
          <p className="mb-1 text-xs font-semibold uppercase text-gray-500">
            Estado de cambios en el patrimonio neto
            {!c.ecpn.cuadraConBalance && (
              <span className="ml-2 text-red-700">
                (no cuadra con el balance)
              </span>
            )}
          </p>
          <table className="w-full text-xs">
            <thead className="text-left text-gray-500">
              <tr>
                <th className="py-1" />
                <th className="py-1 text-right">Capital</th>
                <th className="py-1 text-right">Reservas</th>
                <th className="py-1 text-right">Rdos. anteriores</th>
                <th className="py-1 text-right">Rdo. ejercicio</th>
                <th className="py-1 text-right">Otros</th>
                <th className="py-1 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {c.ecpn.filas.map((f) => (
                <tr
                  key={f.clave}
                  className={`border-t border-gray-100 ${f.clave === 'saldoFinal' || f.clave === 'saldoInicial' ? 'font-semibold' : ''}`}
                >
                  <td className="py-1 pr-2">{f.etiqueta}</td>
                  {(
                    [
                      'capital',
                      'reservas',
                      'resultadosAnteriores',
                      'resultadoEjercicio',
                      'otros',
                    ] as const
                  ).map((col) => (
                    <td key={col} className="py-1 text-right tabular-nums">
                      {f.importes[col] === 0 ? '' : formatEur(f.importes[col])}
                    </td>
                  ))}
                  <td className="py-1 text-right font-semibold tabular-nums">
                    {formatEur(f.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="rounded-xl border bg-white p-3 shadow-sm">
          <p className="mb-1 text-xs font-semibold uppercase text-gray-500">
            Estado de flujos de efectivo
            {!c.efe.cuadra && (
              <span className="ml-2 text-red-700">(no cuadra)</span>
            )}
          </p>
          {(
            [
              ['Resultado del ejercicio', c.efe.explotacion.resultado],
              [
                'Ajustes (amortizaciones, provisiones)',
                c.efe.explotacion.ajustes,
              ],
              [
                'Cambios en el capital corriente',
                c.efe.explotacion.capitalCorriente,
              ],
            ] as const
          ).map(([e, v]) => (
            <p
              key={e}
              className="flex justify-between gap-2 text-xs text-gray-600"
            >
              <span>{e}</span>
              <span className="tabular-nums">{formatEur(v)}</span>
            </p>
          ))}
          {(
            [
              ['clientes', 'Clientes (facturado − cobrado)'],
              ['proveedores', 'Proveedores y acreedores'],
              ['administraciones', 'Administraciones públicas'],
              ['existencias', 'Existencias'],
              ['otros', 'Otros deudores y acreedores'],
            ] as const
          ).map(([k, e]) =>
            c.efe.explotacion.capitalCorrienteDesglose[k] === 0 ? null : (
              <p
                key={k}
                className="ml-3 flex justify-between gap-2 text-[11px] text-gray-500"
              >
                <span>{e}</span>
                <span className="tabular-nums">
                  {formatEur(c.efe.explotacion.capitalCorrienteDesglose[k])}
                </span>
              </p>
            ),
          )}
          <p className="flex justify-between text-sm">
            <span>Flujos de explotación</span>
            <span className="tabular-nums">
              {formatEur(c.efe.explotacion.total)}
            </span>
          </p>
          <p className="flex justify-between text-sm">
            <span>Flujos de inversión</span>
            <span className="tabular-nums">{formatEur(c.efe.inversion)}</span>
          </p>
          <p className="flex justify-between text-sm">
            <span>Flujos de financiación</span>
            <span className="tabular-nums">
              {formatEur(c.efe.financiacion)}
            </span>
          </p>
          <p className="mt-1 flex justify-between border-t pt-1 text-sm font-semibold">
            <span>Variación del efectivo</span>
            <span className="tabular-nums">
              {formatEur(c.efe.variacionEfectivo)}
            </span>
          </p>
          <p className="text-xs text-gray-500">
            Efectivo inicial {formatEur(c.efe.efectivoInicial)} · final{' '}
            {formatEur(c.efe.efectivoFinal)}
          </p>
          {c.efe.cobrosPagos && (
            <p className="text-xs text-gray-500">
              Cobros de clientes {formatEur(c.efe.cobrosPagos.cobrosClientes)} ·
              pagos a proveedores{' '}
              {formatEur(c.efe.cobrosPagos.pagosProveedores)} · otros{' '}
              {formatEur(c.efe.cobrosPagos.otros)}
              {!c.efe.cobrosPagos.cuadra && (
                <span className="ml-1 text-red-700">(no cuadra con 57x)</span>
              )}
            </p>
          )}
          {c.efe.metodoDirecto && (
            <div className="mt-3 border-t pt-2 text-xs">
              <p className="mb-1 font-semibold uppercase text-gray-500">
                Método directo (por contrapartidas de 57x)
                <span
                  className={`ml-2 normal-case ${c.efe.metodoDirecto.cuadra ? 'text-emerald-700' : 'text-red-700'}`}
                >
                  {c.efe.metodoDirecto.cuadra
                    ? 'cuadra con la variación de tesorería'
                    : 'no cuadra con 57x'}
                </span>
              </p>
              {(
                [
                  [
                    'Cobros de clientes',
                    c.efe.metodoDirecto.explotacion.cobrosClientes,
                  ],
                  [
                    'Pagos a proveedores y subcontratas',
                    c.efe.metodoDirecto.explotacion.pagosProveedores,
                  ],
                  [
                    'Pagos al personal',
                    c.efe.metodoDirecto.explotacion.pagosPersonal,
                  ],
                  ['Tributos', c.efe.metodoDirecto.explotacion.tributos],
                  ['Intereses', c.efe.metodoDirecto.explotacion.intereses],
                  [
                    'Otros de explotación',
                    c.efe.metodoDirecto.explotacion.otros,
                  ],
                  ['Explotación', c.efe.metodoDirecto.explotacion.total],
                  ['Inversión', c.efe.metodoDirecto.inversion.total],
                  [
                    'Financiación (con dividendos)',
                    c.efe.metodoDirecto.financiacion.total,
                  ],
                  ['Total', c.efe.metodoDirecto.total],
                ] as const
              ).map(([k, v]) => (
                <p key={k} className="flex justify-between">
                  <span>{k}</span>
                  <span className="tabular-nums">{formatEur(v)}</span>
                </p>
              ))}
              <p className="mt-1 text-gray-500">
                Retenciones de garantía cobradas{' '}
                {formatEur(c.efe.metodoDirecto.retenciones.cobradas)} · pagadas{' '}
                {formatEur(c.efe.metodoDirecto.retenciones.pagadas)} (incluidas
                arriba)
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
