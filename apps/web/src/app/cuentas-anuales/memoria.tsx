'use client';

import { useState } from 'react';
import { notaObligatoria, type CuentasFormuladasDto } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { cuentasAnualesApi } from '@/lib/api';
import { filasDeNota } from '@/lib/cuentas-auditoria';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, formCls } from '../fiscal/comunes';
import { Etiqueta } from '../umbrales/comunes';
import { useCambio64, type Props64 } from './comunes';
import { useCuentas } from './cuentas';

type Nota = NonNullable<CuentasFormuladasDto['borrador']>['notas'][number];

/** Las notas del borrador, editables; si no hay, las de lo formulado. */
export function Memoria(p: Props64) {
  const q = useCuentas(p);
  const { can } = usePermisos();
  if (!q.data)
    return q.isLoading ? (
      <TableSkeleton rows={6} />
    ) : (
      <AvisoError error={q.error} />
    );
  const { borrador, formulada } = q.data;
  const c = borrador ?? formulada;
  if (!c)
    return <p role="status">Abre un borrador en «Cuentas» para redactarla.</p>;
  const notas: Nota[] =
    borrador?.notas ??
    formulada!.contenido.notas.map((n) => ({ ...n, version: null }));
  const edita = !!borrador && can('cambiarEstado', 'contabilidad');
  return (
    <>
      <AvisoError error={q.error} />
      <p className="text-sm text-slate-600">
        {borrador
          ? `Borrador de la edición ${c.edicion}. Las cifras se calculan con los datos actuales: no las copies en el texto.`
          : `Memoria de la edición ${c.edicion}, congelada al formular.`}
      </p>
      {notas.map((n, i) => (
        <NotaMemoria
          key={`${c.id}:${n.codigo}`}
          ejercicio={p.ejercicio}
          numero={i + 1}
          n={n}
          edita={edita}
          falta={notaObligatoria(n.codigo, c.modelo) && !n.texto.trim()}
        />
      ))}
    </>
  );
}

function NotaMemoria({
  ejercicio,
  numero,
  n,
  edita,
  falta,
}: {
  ejercicio: number;
  numero: number;
  n: Nota;
  edita: boolean;
  falta: boolean;
}) {
  // La versión es la del texto del que se partió: si otra persona lo cambia
  // mientras tanto, guardar da conflicto en vez de pisarlo.
  const [edicion, setEdicion] = useState<{
    texto: string;
    version: number;
  } | null>(null);
  const guardar = useCambio64(
    (d: { texto: string; version: number }, clave) =>
      cuentasAnualesApi.editarNota(
        ejercicio,
        n.codigo,
        d.texto,
        d.version,
        clave,
      ),
    () => {
      setEdicion(null);
      return 'Nota guardada';
    },
  );
  const filas = filasDeNota(n.codigo, n.datos);
  return (
    <section
      aria-label={n.titulo}
      data-testid={`nota-${n.codigo}`}
      className={formCls}
    >
      <h2 className="font-semibold">
        {numero}. {n.titulo}{' '}
        {falta && (
          <Etiqueta texto="Sin escribir" clase="bg-red-100 text-red-800" />
        )}
      </h2>
      {filas.length > 0 && (
        <dl className="grid gap-x-4 sm:grid-cols-2">
          {filas.map((f, i) => (
            <div
              key={i}
              className="flex justify-between gap-3 border-b border-slate-100 py-1"
            >
              <dt className="text-slate-600">{f.concepto}</dt>
              <dd className="whitespace-nowrap tabular-nums">{f.valor}</dd>
            </div>
          ))}
        </dl>
      )}
      {edicion ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!guardar.isPending) guardar.mutate(edicion);
          }}
        >
          <textarea
            aria-label={`Texto de ${n.titulo}`}
            className="w-full rounded-lg border border-slate-300 p-2"
            rows={6}
            maxLength={20_000}
            value={edicion.texto}
            onChange={(e) => setEdicion({ ...edicion, texto: e.target.value })}
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className={`${btnPrimaryCls} disabled:opacity-50`}
              disabled={guardar.isPending}
            >
              Guardar nota
            </button>
            <button
              type="button"
              className={btnGhostCls}
              onClick={() => setEdicion(null)}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-wrap">{n.texto}</p>
          {edita && n.version !== null && (
            <button
              type="button"
              className={btnGhostCls}
              onClick={() =>
                setEdicion({ texto: n.texto, version: n.version! })
              }
            >
              Editar
            </button>
          )}
        </>
      )}
    </section>
  );
}
