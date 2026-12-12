'use client';

import { useRef } from 'react';
import { nuevoUuid } from '@/lib/api-error';
import { btnGhostCls, selectCls } from '@/components/ui';

/** Una clave por acción, estable si se reintenta tras perder la respuesta. */
export function useClavePgc() {
  const intento = useRef<{ firma: string; clave: string } | null>(null);
  return (datos: unknown) => {
    const firma = JSON.stringify(datos);
    if (intento.current?.firma !== firma)
      intento.current = { firma, clave: nuevoUuid() };
    return intento.current.clave;
  };
}

export function SelectorMes({
  ejercicio,
  mes,
  ejercicios,
  cambiar,
}: {
  ejercicio: number;
  mes: number;
  ejercicios: number[];
  cambiar: (ejercicio: number, mes: number) => void;
}) {
  return (
    <>
      <label className="grid gap-1 text-xs text-gray-600">
        Ejercicio
        <select
          className={selectCls}
          value={ejercicio}
          onChange={(e) => cambiar(Number(e.target.value), mes)}
        >
          {ejercicios.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-gray-600">
        Mes
        <select
          className={selectCls}
          value={mes}
          onChange={(e) => cambiar(ejercicio, Number(e.target.value))}
        >
          {[
            'Enero',
            'Febrero',
            'Marzo',
            'Abril',
            'Mayo',
            'Junio',
            'Julio',
            'Agosto',
            'Septiembre',
            'Octubre',
            'Noviembre',
            'Diciembre',
          ].map((nombre, i) => (
            <option key={nombre} value={i + 1}>
              {nombre}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export const tamanoPagina = 25;
export function Paginas({
  total,
  pagina,
  cambiar,
}: {
  total: number;
  pagina: number;
  cambiar: (pagina: number) => void;
}) {
  if (total <= tamanoPagina) return null;
  return (
    <div className="flex items-center justify-end gap-3 text-xs tabular-nums text-gray-600">
      <button
        className={btnGhostCls}
        type="button"
        disabled={pagina === 0}
        onClick={() => cambiar(pagina - 1)}
      >
        Anterior
      </button>
      <span>
        {pagina * tamanoPagina + 1}–
        {Math.min(total, (pagina + 1) * tamanoPagina)} de {total}
      </span>
      <button
        className={btnGhostCls}
        type="button"
        disabled={(pagina + 1) * tamanoPagina >= total}
        onClick={() => cambiar(pagina + 1)}
      >
        Siguiente
      </button>
    </div>
  );
}
