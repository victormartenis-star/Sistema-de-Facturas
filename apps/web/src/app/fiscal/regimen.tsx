'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  regimenFiscalSchema,
  type RegimenFiscalDto,
  type RegimenFiscalInput,
} from '@erp/shared';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { fiscalApi } from '@/lib/api';
import {
  escribirCalendario,
  importeEditable,
  importeFiscal,
  leerCalendario,
  leerFechas,
  MODELOS,
  REGIMENES,
  textoPeriodo,
} from '@/lib/fiscal';
import { pctBps } from '@/lib/importes';
import { clavesPorPeticion, pctABps } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { importeOCero } from '@/lib/resultado';
import { Tabla } from '../liquidez/paneles';
import { AvisoError, celda, cifra, Estado, formCls, SinFilas } from './comunes';

export function RegimenYCalendario({
  ejercicio,
  actual,
  usuarioId,
}: {
  ejercicio: number;
  actual: RegimenFiscalDto | null;
  usuarioId: string;
}) {
  const { can } = usePermisos();
  const editable = can('editar', 'contabilidad');
  const [editando, setEditando] = useState(false);
  const calendario = useQuery({
    queryKey: ['fiscal', 'calendario', usuarioId, ejercicio],
    queryFn: () => fiscalApi.calendario(ejercicio),
    enabled: actual !== null,
    retry: false,
  });
  return (
    <div className="space-y-4">
      <section aria-label="Régimen fiscal" className={formCls}>
        <h2 className="font-semibold">Régimen de {ejercicio}</h2>
        {actual ? (
          <>
            <p>
              {REGIMENES[actual.regimen]} ·{' '}
              {actual.sii ? 'en el SII' : 'sin SII'} · IVA{' '}
              {actual.periodicidadIva} · retenciones{' '}
              {actual.periodicidadRetenciones} · prorrata{' '}
              {pctBps(actual.prorrataBps)}
            </p>
            <p className="text-slate-600">
              Umbral de gran empresa{' '}
              {importeFiscal(actual.umbralGranEmpresaCentimos)} · umbral del 347{' '}
              {importeFiscal(actual.umbral347Centimos)} · {actual.norma}
            </p>
            {actual.regimenPorVolumen !== null &&
              actual.regimenPorVolumen !== actual.regimen && (
                <p role="status" className="text-amber-800">
                  Por el volumen del año anterior correspondería:{' '}
                  {REGIMENES[actual.regimenPorVolumen]}. Revísalo con la
                  asesoría.
                </p>
              )}
          </>
        ) : (
          <p>
            Sin confirmar. Los umbrales, plazos y festivos los debe facilitar la
            asesoría: el ERP no propone ninguno.
          </p>
        )}
        {editable && !editando && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setEditando(true)}
          >
            {actual ? 'Cambiar el régimen' : 'Confirmar el régimen'}
          </button>
        )}
      </section>
      {editable && editando && (
        <Formulario
          ejercicio={ejercicio}
          actual={actual}
          onCerrar={() => setEditando(false)}
        />
      )}
      <AvisoError error={calendario.error} />
      {calendario.isLoading && <TableSkeleton rows={4} />}
      {calendario.data && (
        <Tabla
          nombre="Calendario fiscal"
          columnas={['Modelo', 'Periodo', 'Límite', 'Días', 'Estado']}
        >
          {calendario.data.vencimientos.map((v) => (
            <tr key={`${v.modelo}|${v.periodo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {MODELOS[v.modelo]}
              </th>
              <td className={celda}>{textoPeriodo(v.periodo)}</td>
              <td className={`${celda} whitespace-nowrap`}>
                {v.limite ?? 'Sin fecha'}
                {v.vencido && (
                  <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800">
                    Vencido
                  </span>
                )}
              </td>
              <td className={cifra}>
                {v.estado === 'presentado' ? '—' : (v.diasRestantes ?? '—')}
              </td>
              <td className={celda}>
                <Estado estado={v.estado} />
                {v.rectificativa && ' rectificativa'}
              </td>
            </tr>
          ))}
          {!calendario.data.vencimientos.length && (
            <SinFilas columnas={5} texto="Sin vencimientos." />
          )}
        </Tabla>
      )}
    </div>
  );
}

const pct = (bps: number | null) =>
  bps === null ? '' : pctBps(bps).replace(/\s*%$/, '');

function Formulario({
  ejercicio,
  actual,
  onCerrar,
}: {
  ejercicio: number;
  actual: RegimenFiscalDto | null;
  onCerrar: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const [b, setB] = useState({
    sii: actual?.sii ?? false,
    devolucionMensual: actual?.devolucionMensual ?? false,
  });
  // Sin régimen previo los datos legales quedan vacíos: no hay valores propuestos.
  const [f, setF] = useState({
    regimen: actual?.regimen ?? '',
    prorrata: pct(actual?.prorrataBps ?? null),
    definitiva: pct(actual?.prorrataDefinitivaBps ?? null),
    compensacion: importeEditable(actual?.compensacionInicialCentimos ?? null),
    granEmpresa: importeEditable(actual?.umbralGranEmpresaCentimos ?? null),
    volumen: importeEditable(actual?.volumenAnteriorCentimos ?? null),
    umbral347: importeEditable(actual?.umbral347Centimos ?? null),
    diasHabiles: String(actual?.siiDiasHabiles ?? ''),
    diaTope: String(actual?.siiDiaTope ?? ''),
    festivos: (actual?.festivos ?? []).join('\n'),
    calendario: escribirCalendario(actual?.calendario ?? []),
    norma: actual?.norma ?? '',
  });
  const datos = regimenFiscalSchema.safeParse({
    regimen: f.regimen,
    ...b,
    prorrataBps: pctABps(f.prorrata),
    // Un texto mal escrito llega como valor no válido, nunca como «sin definir».
    prorrataDefinitivaBps: f.definitiva.trim()
      ? (pctABps(f.definitiva) ?? -1)
      : null,
    compensacionInicialCentimos: importeOCero(f.compensacion),
    umbralGranEmpresaCentimos: importeOCero(f.granEmpresa),
    volumenAnteriorCentimos: f.volumen.trim()
      ? (importeOCero(f.volumen) ?? '')
      : null,
    umbral347Centimos: importeOCero(f.umbral347),
    siiDiasHabiles: Number(f.diasHabiles),
    siiDiaTope: Number(f.diaTope),
    festivos: leerFechas(f.festivos),
    calendario: leerCalendario(f.calendario),
    norma: f.norma,
  });
  const errorListas = datos.success
    ? undefined
    : datos.error.issues.find(
        (i) => i.path[0] === 'calendario' || i.path[0] === 'festivos',
      );
  const refrescar = () => qc.invalidateQueries({ queryKey: ['fiscal'] });
  const fijar = useMutation({
    mutationFn: (d: RegimenFiscalInput) =>
      fiscalApi.fijarRegimen(
        ejercicio,
        d,
        actual?.version,
        claves.de([d, actual?.version]),
      ),
    onSuccess: async () => {
      toast('Régimen fiscal guardado');
      onCerrar();
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const campo = (k: keyof typeof f) => ({
    className: fieldCls,
    value: f[k],
    onChange: (e: { target: { value: string } }) =>
      setF({ ...f, [k]: e.target.value }),
  });
  const entradas: [keyof typeof f, string][] = [
    ['prorrata', 'Prorrata provisional (%)'],
    ['definitiva', 'Prorrata definitiva (%), si se conoce'],
    ['compensacion', 'IVA a compensar anterior al ERP (€)'],
    ['granEmpresa', 'Umbral de gran empresa (€)'],
    ['volumen', 'Volumen del año anterior (€), si se conoce'],
    ['umbral347', 'Umbral del 347 (€)'],
    ['diasHabiles', 'Días hábiles para remitir al SII'],
    ['diaTope', 'Día tope del mes siguiente en el SII'],
  ];
  return (
    <form
      aria-label="Confirmar régimen"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !fijar.isPending) fijar.mutate(datos.data);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          <span className={labelCls}>Régimen</span>
          <select {...campo('regimen')}>
            <option value="">Selecciona</option>
            {Object.entries(REGIMENES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {entradas.map(([k, texto]) => (
          <label key={k}>
            <span className={labelCls}>{texto}</span>
            <input inputMode="decimal" {...campo(k)} />
          </label>
        ))}
        <label className="sm:col-span-2">
          <span className={labelCls}>Norma que lo respalda</span>
          <input maxLength={240} {...campo('norma')} />
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={b.sii}
            onChange={(e) =>
              setB({
                sii: e.target.checked,
                devolucionMensual: e.target.checked && b.devolucionMensual,
              })
            }
          />
          Está en el SII
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={b.devolucionMensual}
            disabled={!b.sii}
            onChange={(e) =>
              setB({ ...b, devolucionMensual: e.target.checked })
            }
          />
          Devolución mensual
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={labelCls}>
            Plazos: modelo, periodo y límite, uno por línea
          </span>
          <textarea
            rows={5}
            placeholder={`303 ${ejercicio}-T1 AAAA-MM-DD`}
            {...campo('calendario')}
          />
        </label>
        <label>
          <span className={labelCls}>Festivos (AAAA-MM-DD)</span>
          <textarea rows={5} {...campo('festivos')} />
        </label>
      </div>
      {errorListas && (
        <p role="alert" className="text-red-700">
          {errorListas.path[0] === 'calendario' ? 'Plazos' : 'Festivos'}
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
          Guardar régimen
        </button>
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
