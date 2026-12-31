'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  CODIGOS_UMBRAL,
  MAGNITUDES,
  NOMBRE_UMBRAL,
  type CodigoUmbral,
  type UmbralLegalDto,
  type UmbralLegalInput,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { cumplimientoLegalApi } from '@/lib/api';
import {
  NOMBRE_MAGNITUD,
  formularioUmbral,
  textoMagnitud,
  validarUmbral,
} from '@/lib/cumplimiento-legal';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, celda, formCls } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { useCambio, type Props63 } from './comunes';

/** Límites y regla de cada umbral en el ejercicio. El ERP no propone ninguno. */
export function Catalogo({ ejercicio, usuario }: Props63) {
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [editando, setEditando] = useState<CodigoUmbral | null>(null);
  const q = useQuery({
    queryKey: ['umbrales', 'catalogo', usuario.id, ejercicio],
    queryFn: () => cumplimientoLegalApi.catalogo(ejercicio),
    retry: false,
  });
  const de = (c: CodigoUmbral) => q.data?.umbrales.find((u) => u.codigo === c);
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && editando && (
        <Formulario
          key={editando}
          ejercicio={ejercicio}
          codigo={editando}
          actual={de(editando)}
          onCerrar={() => setEditando(null)}
        />
      )}
      {q.data && (
        <Tabla
          nombre={`Límites de ${ejercicio}`}
          columnas={['Umbral', 'Límites', 'Regla', 'Norma', 'Acciones']}
        >
          {CODIGOS_UMBRAL.map((c) => {
            const u = de(c);
            return (
              <tr key={c} data-testid={`limite-${c}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {NOMBRE_UMBRAL[c]}
                </th>
                <td className={celda}>
                  {!u && 'Sin cargar'}
                  {u?.fechaExigible && `Exigible desde ${u.fechaExigible}`}
                  {u?.limites.map((l) => (
                    <p key={l.magnitud}>
                      {NOMBRE_MAGNITUD[l.magnitud]}:{' '}
                      {textoMagnitud(l.magnitud, l.valor)}
                    </p>
                  ))}
                </td>
                <td className={celda}>{u && textoRegla(u)}</td>
                <td className={celda}>{u?.norma}</td>
                <td className={celda}>
                  {gestiona && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setEditando(c)}
                    >
                      {u ? 'Cambiar' : 'Añadir'}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </Tabla>
      )}
    </>
  );
}

const textoRegla = (u: UmbralLegalDto) =>
  u.fechaExigible
    ? 'Por fecha'
    : [
        `${u.minimoLimites} de ${u.limites.length}`,
        u.ejerciciosConsecutivos > 1 &&
          `${u.ejerciciosConsecutivos} ejercicios seguidos`,
        `mide el ejercicio ${u.mide}`,
        `rige si ${u.rige === 'superado' ? 'se supera' : 'no se supera'}`,
      ]
        .filter(Boolean)
        .join(', ');

function Formulario({
  ejercicio,
  codigo,
  actual,
  onCerrar,
}: {
  ejercicio: number;
  codigo: CodigoUmbral;
  actual: UmbralLegalDto | undefined;
  onCerrar: () => void;
}) {
  const [f, setF] = useState(() => formularioUmbral(actual));
  // La versión que se leyó al abrir: si otro guarda entretanto, hay conflicto.
  const [version] = useState(actual?.version);
  const datos = validarUmbral(f);
  const fijar = useCambio(
    (d: UmbralLegalInput, clave) =>
      cumplimientoLegalApi.fijarUmbral(ejercicio, codigo, d, version, clave),
    () => {
      onCerrar();
      return 'Umbral guardado';
    },
  );
  const campo = (
    k: Exclude<keyof typeof f, 'limites'>,
    texto: string,
    tipo = 'text',
  ) => (
    <label>
      <span className={labelCls}>{texto}</span>
      <input
        type={tipo}
        className={fieldCls}
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      />
    </label>
  );
  const opciones = (
    k: 'mide' | 'comparador' | 'rige',
    texto: string,
    valores: Record<string, string>,
  ) => (
    <label>
      <span className={labelCls}>{texto}</span>
      <select
        className={fieldCls}
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      >
        <option value="">Elige…</option>
        {Object.entries(valores).map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <form
      aria-label={`Límites de ${NOMBRE_UMBRAL[codigo]}`}
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !fijar.isPending) fijar.mutate(datos.data);
      }}
    >
      <h2 className="font-semibold">
        {NOMBRE_UMBRAL[codigo]} · {ejercicio}
      </h2>
      <p className="text-slate-600">
        Copia los valores de la norma o de la asesoría: el ERP no propone
        ninguno. Deja vacías las cifras que no cuentan, con un máximo de tres.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {MAGNITUDES.map((m) => (
          <label key={m}>
            <span className={labelCls}>
              {NOMBRE_MAGNITUD[m]} ({m === 'plantilla_media' ? 'personas' : '€'}
              )
            </span>
            <input
              inputMode="decimal"
              className={fieldCls}
              value={f.limites[m]}
              onChange={(e) =>
                setF({ ...f, limites: { ...f.limites, [m]: e.target.value } })
              }
            />
          </label>
        ))}
        {campo('fechaExigible', 'O exigible desde (sin límites)', 'date')}
        {!f.fechaExigible && (
          <>
            {campo('minimoLimites', 'Límites que hay que superar', 'number')}
            {campo('ejerciciosConsecutivos', 'Ejercicios seguidos', 'number')}
          </>
        )}
        {opciones('mide', 'Ejercicio que se mide', {
          anterior: 'El anterior',
          propio: 'El propio',
        })}
        {opciones('comparador', 'Se supera al', {
          mayor: 'Pasar del límite',
          mayor_igual: 'Llegar al límite',
        })}
        {opciones('rige', 'La consecuencia rige si', {
          superado: 'Se supera',
          no_superado: 'No se supera',
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {campo('consecuencia', 'Consecuencia')}
        {campo('norma', 'Norma')}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cancelar
        </button>
        <button
          type="submit"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={!datos.success || fijar.isPending}
        >
          Guardar umbral
        </button>
      </div>
    </form>
  );
}
