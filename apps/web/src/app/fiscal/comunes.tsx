'use client';

import { labelCls, selectCls } from '@/components/ui';
import { refSoporte } from '@/lib/api-error';
import { textoDeError } from '@/lib/errores';
import { ESTADOS, textoPeriodo } from '@/lib/fiscal';

export const celda = 'px-3 py-2.5';
export const cifra = `${celda} text-right whitespace-nowrap tabular-nums`;
export const formCls =
  'space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm';

export function AvisoError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      {textoDeError(error)} {refSoporte(error)}
    </p>
  );
}

export function Estado({ estado }: { estado: keyof typeof ESTADOS }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs ${ESTADOS[estado].clase}`}>
      {ESTADOS[estado].texto}
    </span>
  );
}

export function SelectorPeriodo({
  periodos,
  valor,
  cambiar,
}: {
  periodos: readonly string[];
  valor: string;
  cambiar: (p: string) => void;
}) {
  return (
    <label>
      <span className={labelCls}>Periodo</span>
      <select
        className={`${selectCls} w-full`}
        value={valor}
        onChange={(e) => cambiar(e.target.value)}
      >
        {periodos.map((p) => (
          <option key={p} value={p}>
            {textoPeriodo(p)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SinFilas({
  columnas,
  texto,
}: {
  columnas: number;
  texto: string;
}) {
  return (
    <tr>
      <td colSpan={columnas} className="px-3 py-6 text-center text-slate-600">
        {texto}
      </td>
    </tr>
  );
}
