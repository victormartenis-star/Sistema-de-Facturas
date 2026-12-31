'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  ParametrosSociedadesDto,
  ParametrosSociedadesInput,
} from '@erp/shared';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { sociedadesApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { pctBps } from '@/lib/importes';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import {
  CAMPOS_PARAMETROS,
  formularioParametros,
  validarParametros,
  type FormularioParametros,
} from '@/lib/sociedades';
import { celda, cifra, formCls } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

export function Parametros({
  ejercicio,
  actual,
}: {
  ejercicio: number;
  actual: ParametrosSociedadesDto | null;
}) {
  const { can } = usePermisos();
  const [editando, setEditando] = useState(false);
  return (
    <div className="space-y-4">
      {!actual && (
        <p className="text-sm">
          Sin fijar. Los tipos, límites, umbrales y plazos los debe facilitar la
          asesoría: el ERP no propone ninguno.
        </p>
      )}
      {can('editar', 'contabilidad') && !editando && (
        <button
          type="button"
          className={btnGhostCls}
          onClick={() => setEditando(true)}
        >
          {actual ? 'Cambiar los parámetros' : 'Fijar los parámetros'}
        </button>
      )}
      {editando ? (
        <Formulario
          ejercicio={ejercicio}
          actual={actual}
          onCerrar={() => setEditando(false)}
        />
      ) : (
        actual && <Detalle p={actual} />
      )}
    </div>
  );
}

function Detalle({ p }: { p: ParametrosSociedadesDto }) {
  return (
    <>
      <p className="text-sm text-slate-600">
        {p.norma} · versión {p.version}
      </p>
      <Tabla
        nombre={`Parámetros de ${p.ejercicio}`}
        columnas={['Parámetro', 'Valor']}
      >
        {p.tramos.map((t, i) => (
          <tr key={t.hastaCentimos ?? 'resto'}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              Tipo del tramo {i + 1},{' '}
              {t.hastaCentimos === null
                ? 'resto de la base'
                : `hasta ${importeFiscal(t.hastaCentimos)}`}
            </th>
            <td className={cifra}>{pctBps(t.tipoBps)}</td>
          </tr>
        ))}
        {CAMPOS_PARAMETROS.map(([k, texto, tipo]) => {
          const v = p[k];
          return (
            <tr key={k}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {texto}
              </th>
              <td className={cifra}>
                {v === null
                  ? '—'
                  : tipo === 'pct'
                    ? pctBps(v)
                    : tipo === 'anios'
                      ? v
                      : importeFiscal(String(v))}
              </td>
            </tr>
          );
        })}
        <tr>
          <th scope="row" className={`${celda} text-left font-medium`}>
            202: optó por la modalidad de base
          </th>
          <td className={cifra}>{p.fraccionadoOpcionBase ? 'Sí' : 'No'}</td>
        </tr>
        {p.calendario.map((c) => (
          <tr key={c.periodo}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              Plazo del {c.modelo} · {c.periodo}
            </th>
            <td className={cifra}>{c.limite}</td>
          </tr>
        ))}
      </Tabla>
    </>
  );
}

function Formulario({
  ejercicio,
  actual,
  onCerrar,
}: {
  ejercicio: number;
  actual: ParametrosSociedadesDto | null;
  onCerrar: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const [f, setF] = useState(() => formularioParametros(actual));
  const [opcionBase, setOpcionBase] = useState(
    actual?.fraccionadoOpcionBase ?? false,
  );
  const datos = validarParametros(f, opcionBase);
  const errorListas = datos.success
    ? undefined
    : datos.error.issues.find(
        (i) =>
          (i.path[0] === 'tramos' && f.tramos.trim()) ||
          i.path[0] === 'calendario',
      );
  const refrescar = () => qc.invalidateQueries({ queryKey: ['sociedades'] });
  const fijar = useMutation({
    mutationFn: (d: ParametrosSociedadesInput) =>
      sociedadesApi.fijarParametros(
        ejercicio,
        d,
        actual?.version,
        claves.de([d, actual?.version]),
      ),
    onSuccess: async () => {
      toast('Parámetros guardados');
      onCerrar();
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const campo = (k: keyof FormularioParametros) => ({
    className: fieldCls,
    value: f[k],
    onChange: (e: { target: { value: string } }) =>
      setF({ ...f, [k]: e.target.value }),
  });
  return (
    <form
      aria-label="Fijar parámetros"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !fijar.isPending) fijar.mutate(datos.data);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={labelCls}>
            Tramos: tope (€) y tipo (%), uno por línea; el último, «resto»
          </span>
          <textarea rows={4} {...campo('tramos')} />
        </label>
        <label>
          <span className={labelCls}>
            Plazos: modelo, periodo y límite, uno por línea
          </span>
          <textarea
            rows={4}
            placeholder={`202 1P AAAA-MM-DD\n200 ${ejercicio} AAAA-MM-DD`}
            {...campo('calendario')}
          />
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CAMPOS_PARAMETROS.map(([k, texto]) => (
          <label key={k}>
            <span className={labelCls}>{texto}</span>
            <input inputMode="decimal" {...campo(k)} />
          </label>
        ))}
        <label>
          <span className={labelCls}>Norma que lo respalda</span>
          <input maxLength={240} {...campo('norma')} />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={opcionBase}
          onChange={(e) => setOpcionBase(e.target.checked)}
        />
        202: la empresa optó por la modalidad de base
      </label>
      {errorListas && (
        <p role="alert" className="text-red-700">
          {errorListas.path[0] === 'tramos' ? 'Tramos' : 'Plazos'}
          {typeof errorListas.path[1] === 'number' &&
            `, línea ${errorListas.path[1] + 1}`}
          : {errorListas.message}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={!datos.success || fijar.isPending}
        >
          Guardar parámetros
        </button>
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
