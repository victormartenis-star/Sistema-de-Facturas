'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  parametrosDevengoSchema,
  type DocumentoDevengoDto,
  type ParametrosDevengoDto,
  type ParametrosDevengoInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { resultadoApi } from '@/lib/api';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { clavesPorPeticion, pctABps } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import {
  bloqueoAprobacion,
  CONCEPTOS,
  ESTADOS_DEVENGO,
  importeOCero,
} from '@/lib/resultado';
import { SegurosDevengo } from './seguros';

const ESTADO: Record<DocumentoDevengoDto['estado'], string> = {
  borrador: 'bg-amber-100 text-amber-800',
  aprobada: 'bg-emerald-100 text-emerald-800',
  anulada: 'bg-gray-200 text-gray-700',
};
type Decision = { d: DocumentoDevengoDto; estado: 'aprobada' | 'anulada' };

/**
 * Fase 56: amortización, seguros, pagas extra e impuesto del mes. Aprueba otra
 * persona, y tampoco quien fijó los parámetros; la API lo exige igualmente.
 */
export function PanelDevengosMes({
  ejercicio,
  mes,
  abierto,
  usuarioId,
}: {
  ejercicio: number;
  mes: number;
  abierto: boolean;
  usuarioId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const puedePreparar = can('crear', 'devengo_cierre');
  const puedeDecidir = can('cambiarEstado', 'devengo_cierre');
  const [claves] = useState(() => clavesPorPeticion());
  const [decision, setDecision] = useState<Decision | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['cierre'] });

  const devengos = useQuery({
    queryKey: ['cierre', 'devengos', ejercicio, mes],
    queryFn: () => resultadoApi.devengos(ejercicio, mes),
    retry: false,
  });
  const parametros = useQuery({
    queryKey: ['cierre', 'parametros-devengo', ejercicio],
    queryFn: () => resultadoApi.parametros(ejercicio),
    retry: false,
  });
  const preparar = useMutation({
    mutationFn: () =>
      resultadoApi.prepararDevengos(ejercicio, mes, claves.de('preparar')),
    onSuccess: async (r) => {
      claves.completar('preparar');
      const { cuotas } = r.amortizacion;
      toast(
        [
          cuotas > 0 && `Contabilizadas ${cuotas} cuota(s) de amortización.`,
          r.documento
            ? 'Devengos preparados. Debe aprobarlos otra persona.'
            : r.faltanParametros.length
              ? 'Sin borrador: faltan parámetros del ejercicio.'
              : 'No quedan devengos por preparar.',
        ]
          .filter(Boolean)
          .join(' '),
      );
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const decidir = useMutation({
    mutationFn: ({ d, estado, motivo }: Decision & { motivo?: string }) =>
      resultadoApi.decidirDevengos(
        d.id,
        { estado, motivo },
        d.version,
        claves.de([d.id, d.version, estado, motivo]),
      ),
    onSuccess: async (r) => {
      setDecision(null);
      toast(
        r.estado === 'aprobada'
          ? 'Devengos aprobados y contabilizados'
          : 'Devengos anulados',
      );
      await refrescar();
    },
    onError: (e) => {
      setDecision(null);
      avisar(e, refrescar);
    },
  });

  const p = devengos.data?.pendiente;
  const error = devengos.error ?? parametros.error;
  const ocupado = preparar.isPending || decidir.isPending;
  return (
    <section
      aria-label="Devengos del mes"
      className="mt-6 space-y-4 rounded-xl border border-gray-200 bg-white p-3 text-sm"
    >
      <h2 className="font-semibold">
        Devengos del mes: amortización, seguros, pagas extra e impuesto
      </h2>
      {error && <ErrorBanner message={error.message} />}
      {p && p.faltanParametros.length > 0 && (
        <p
          role="status"
          className="rounded bg-amber-50 p-2 text-xs text-amber-800"
        >
          Faltan parámetros del ejercicio para calcular:{' '}
          {p.faltanParametros.map((c) => CONCEPTOS[c]).join(', ')}. Sin ellos no
          hay estimación del resultado devengado.
        </p>
      )}
      {parametros.data !== undefined && (
        <Parametros
          key={parametros.data?.version ?? 0}
          ejercicio={ejercicio}
          actual={parametros.data}
          editable={puedePreparar}
        />
      )}
      {p && (
        <Lineas
          nombre="Pendiente de devengar"
          vacio="nada con los datos actuales."
          lineas={p.lineas}
        />
      )}
      {puedePreparar && abierto && p && (
        <button
          type="button"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={ocupado}
          onClick={() => preparar.mutate()}
        >
          Calcular amortización y preparar
        </button>
      )}
      {!abierto && (
        <p className="text-gray-500">
          Mes cerrado: para cambiar sus devengos hay que reabrirlo.
        </p>
      )}
      {devengos.data?.documentos.map((d) => {
        const bloqueo = bloqueoAprobacion(d, parametros.data, usuarioId);
        return (
          <div
            key={d.id}
            data-testid="documento-devengo"
            className="space-y-2 rounded border border-gray-200 p-2"
          >
            <p>
              <span
                className={`rounded px-2 py-0.5 text-xs ${ESTADO[d.estado]}`}
              >
                {ESTADOS_DEVENGO[d.estado]}
              </span>
              {d.motivoRevision && (
                <span className="ml-2 text-xs text-gray-600">
                  {d.motivoRevision}
                </span>
              )}
            </p>
            <Lineas
              nombre="Líneas del documento"
              vacio="ninguna."
              lineas={d.lineas}
            />
            {abierto && d.estado === 'borrador' && bloqueo && (
              <p className="text-xs text-gray-500">{bloqueo}</p>
            )}
            {abierto && puedeDecidir && d.estado !== 'anulada' && (
              <div className="flex flex-wrap items-center gap-2">
                {d.estado === 'borrador' && !bloqueo && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={ocupado}
                    onClick={() => setDecision({ d, estado: 'aprobada' })}
                  >
                    Aprobar y contabilizar
                  </button>
                )}
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => setDecision({ d, estado: 'anulada' })}
                >
                  Anular
                </button>
              </div>
            )}
          </div>
        );
      })}
      <SegurosDevengo />
      {decision && (
        <DecisionModal
          titulo={
            decision.estado === 'aprobada'
              ? 'Aprobar los devengos'
              : 'Anular los devengos'
          }
          descripcion={
            decision.estado === 'aprobada'
              ? `Se contabilizan ${decision.d.lineas.length} línea(s) en el mes ${mes}/${ejercicio}.`
              : 'Se anulan también sus asientos, si estaban contabilizados.'
          }
          pideMotivo={decision.estado === 'anulada'}
          ocupado={decidir.isPending}
          onCerrar={() => setDecision(null)}
          onConfirmar={(motivo) => decidir.mutate({ ...decision, motivo })}
        />
      )}
    </section>
  );
}

function Lineas({
  nombre,
  vacio,
  lineas,
}: {
  nombre: string;
  vacio: string;
  lineas: readonly Omit<
    DocumentoDevengoDto['lineas'][number],
    'id' | 'asientoId' | 'asientoReversionId'
  >[];
}) {
  if (!lineas.length)
    return (
      <p className="text-gray-500">
        {nombre}: {vacio}
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <caption className="text-left text-xs text-gray-500">{nombre}</caption>
        <thead className="text-left text-xs text-gray-500">
          <tr>
            <th scope="col">Concepto</th>
            <th scope="col">Detalle</th>
            <th scope="col">Debe / haber</th>
            <th scope="col" className="text-right">
              Importe
            </th>
          </tr>
        </thead>
        <tbody>
          {lineas.map((l, i) => (
            <tr key={i} className="border-t">
              <td>{CONCEPTOS[l.concepto]}</td>
              <td>{l.descripcion}</td>
              <td>
                {l.cuentaDebe} / {l.cuentaHaber}
              </td>
              <td className="text-right font-mono whitespace-nowrap">
                {eurosCentimos(l.importeCentimos)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Parametros({
  ejercicio,
  actual,
  editable,
}: {
  ejercicio: number;
  actual: ParametrosDevengoDto | null;
  editable: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const [editando, setEditando] = useState(false);
  const [tipo, setTipo] = useState('');
  const [pagas, setPagas] = useState('');
  const [norma, setNorma] = useState(actual?.norma ?? '');
  const datos = parametrosDevengoSchema.safeParse({
    tipoImpuestoBps: pctABps(tipo),
    pagasAnualCentimos: importeOCero(pagas),
    norma,
  });
  const refrescar = () => qc.invalidateQueries({ queryKey: ['cierre'] });
  const fijar = useMutation({
    mutationFn: (d: ParametrosDevengoInput) =>
      resultadoApi.fijarParametros(
        ejercicio,
        d,
        actual?.version,
        claves.de([d, actual?.version]),
      ),
    onSuccess: async () => {
      setEditando(false);
      toast('Parámetros de devengo guardados');
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  return (
    <div
      role="group"
      aria-label="Parámetros de devengo"
      className="space-y-2 rounded border border-gray-200 p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p>
          {actual
            ? `Impuesto ${pctBps(actual.tipoImpuestoBps)} · pagas extra ${eurosCentimos(actual.pagasAnualCentimos)} al año · ${actual.norma}`
            : 'Sin tipo del impuesto ni coste anual de las pagas extra.'}
        </p>
        {editable && !editando && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setEditando(true)}
          >
            {actual ? 'Cambiar parámetros' : 'Fijar parámetros'}
          </button>
        )}
      </div>
      {editable && editando && (
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (datos.success && !fijar.isPending) fijar.mutate(datos.data);
          }}
        >
          <label>
            <span className={labelCls}>Tipo del impuesto (%)</span>
            <input
              inputMode="decimal"
              className={fieldCls}
              value={tipo}
              onChange={(e) => setTipo(e.target.value)}
            />
          </label>
          <label>
            <span className={labelCls}>Pagas extra al año (€)</span>
            <input
              inputMode="decimal"
              className={fieldCls}
              value={pagas}
              onChange={(e) => setPagas(e.target.value)}
            />
          </label>
          <label>
            <span className={labelCls}>Norma y convenio</span>
            <input
              className={fieldCls}
              maxLength={240}
              value={norma}
              onChange={(e) => setNorma(e.target.value)}
            />
          </label>
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              className={`${btnPrimaryCls} disabled:opacity-50`}
              disabled={!datos.success || fijar.isPending}
            >
              Guardar parámetros
            </button>
            <button
              type="button"
              className={btnGhostCls}
              onClick={() => setEditando(false)}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
