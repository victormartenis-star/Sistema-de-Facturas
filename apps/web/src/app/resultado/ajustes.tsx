'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ajusteEbitdaSchema,
  transicionAjusteValida,
  type AjusteEbitdaDto,
  type AjusteEbitdaInput,
  type DecisionAjusteEbitdaInput,
  type Periodo56Query,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  ErrorBanner,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { contabilidadApi, resultadoApi } from '@/lib/api';
import { eurosATextoCentimos } from '@/lib/importes';
import { clavesPorPeticion, importe } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { apuntesAjustables, ESTADOS_AJUSTE } from '@/lib/resultado';
import { Tabla } from '../liquidez/paneles';

const LIMITE = 200;
const VACIO = { apunteId: '', importe: '', motivo: '', referencia: '' };
const DECISIONES: [DecisionAjusteEbitdaInput['estado'], string][] = [
  ['aprobada', 'Aprobar'],
  ['rechazada', 'Rechazar'],
  ['revertida', 'Revertir'],
];
const celda = 'px-3 py-2.5';
const dos = (n: number) => String(n).padStart(2, '0');

export function AjustesEbitda({
  q,
  usuarioId,
  cerrado,
}: {
  q: Periodo56Query;
  usuarioId: string;
  cerrado: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const propone = can('crear', 'devengo_cierre') && !cerrado;
  const decide = can('cambiarEstado', 'devengo_cierre') && !cerrado;
  const [claves] = useState(() => clavesPorPeticion());
  const primero = `${q.ejercicio}-${dos(q.mes)}-01`;
  const ultimo = new Date(Date.UTC(q.ejercicio, q.mes, 0))
    .toISOString()
    .slice(0, 10);
  const [fecha, setFecha] = useState('');
  const [f, setF] = useState(VACIO);
  const [decision, setDecision] = useState<{
    a: AjusteEbitdaDto;
    estado: DecisionAjusteEbitdaInput['estado'];
    titulo: string;
  } | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['cierre'] });

  const ajustes = useQuery({
    queryKey: ['cierre', 'ajustes-ebitda', usuarioId, q],
    queryFn: () => resultadoApi.ajustes(q),
    retry: false,
  });
  const fechaValida = fecha >= primero && fecha <= ultimo;
  const asientos = useQuery({
    queryKey: ['cierre', 'apuntes-ajustables', usuarioId, fecha],
    queryFn: () =>
      contabilidadApi.asientos({ desde: fecha, hasta: fecha, limit: LIMITE }),
    enabled: propone && fechaValida,
    retry: false,
  });
  const apuntes = apuntesAjustables(asientos.data?.items ?? []);
  const datos = ajusteEbitdaSchema.safeParse({
    apunteId: f.apunteId,
    importeCentimos: eurosATextoCentimos(f.importe),
    motivo: f.motivo,
    referencia: f.referencia,
  });
  const proponer = useMutation({
    mutationFn: (d: AjusteEbitdaInput) =>
      resultadoApi.proponerAjuste(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      setF(VACIO);
      toast('Ajuste propuesto. Debe aprobarlo otra persona.');
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const decidir = useMutation({
    mutationFn: ({
      a,
      estado,
      motivo,
    }: NonNullable<typeof decision> & { motivo?: string }) =>
      resultadoApi.decidirAjuste(
        a.id,
        { estado, motivo },
        a.version,
        claves.de([a.id, a.version, estado, motivo]),
      ),
    onSuccess: async (r) => {
      setDecision(null);
      toast(`Ajuste: ${ESTADOS_AJUSTE[r.estado].toLowerCase()}`);
      await refrescar();
    },
    onError: (e) => {
      setDecision(null);
      avisar(e, refrescar);
    },
  });
  const error = ajustes.error ?? asientos.error;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner message={error.message} />}
      {cerrado && (
        <p role="status" className="text-sm text-slate-600">
          Mes cerrado: sus ajustes no se pueden cambiar sin reabrirlo.
        </p>
      )}
      {ajustes.data && (
        <Tabla
          nombre="Ajustes de EBITDA del mes"
          columnas={[
            'Apunte',
            'Fecha',
            'Efecto',
            'Motivo',
            'Estado',
            'Acciones',
          ]}
        >
          {ajustes.data.ajustes.map((a) => (
            <tr key={a.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {a.cuenta} · asiento {a.asientoNumero}
                {a.asientoAnulado && ' (anulado)'}
              </th>
              <td className={`${celda} whitespace-nowrap`}>{a.fecha}</td>
              <td className={`${celda} whitespace-nowrap tabular-nums`}>
                {importe(a.efectoCentimos, ajustes.data.moneda)}
              </td>
              <td className={celda}>
                {a.motivo}
                <span className="block text-xs text-slate-500">
                  {a.referencia}
                  {a.motivoRevision && ` · ${a.motivoRevision}`}
                </span>
              </td>
              <td className={celda}>{ESTADOS_AJUSTE[a.estado]}</td>
              <td className={celda}>
                <div className="flex flex-wrap items-center gap-1">
                  {decide &&
                    DECISIONES.filter(
                      ([e]) =>
                        transicionAjusteValida(a.estado, e) &&
                        (e !== 'aprobada' || a.propuestaPor !== usuarioId),
                    ).map(([estado, titulo]) => (
                      <button
                        key={estado}
                        type="button"
                        className={btnGhostCls}
                        disabled={decidir.isPending}
                        onClick={() => setDecision({ a, estado, titulo })}
                      >
                        {titulo}
                      </button>
                    ))}
                  {a.estado === 'propuesta' && a.propuestaPor === usuarioId && (
                    <span className="text-xs text-slate-500">
                      Debe aprobarlo otra persona
                    </span>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {!ajustes.data.ajustes.length && (
            <tr>
              <td colSpan={6} className="px-3 py-6 text-center text-slate-600">
                No hay ajustes en este mes.
              </td>
            </tr>
          )}
        </Tabla>
      )}
      {propone && (
        <form
          aria-label="Proponer ajuste"
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (datos.success && !proponer.isPending)
              proponer.mutate(datos.data);
          }}
        >
          <h2 className="font-semibold">Proponer un ajuste no recurrente</h2>
          <p className="text-slate-600">
            El ajuste se liga a un apunte de explotación. No cambia la
            contabilidad.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>
              <span className={labelCls}>Fecha del asiento</span>
              <input
                type="date"
                min={primero}
                max={ultimo}
                className={fieldCls}
                value={fecha}
                onChange={(e) => {
                  setFecha(e.target.value);
                  setF({ ...f, apunteId: '' });
                }}
              />
            </label>
            <label>
              <span className={labelCls}>Apunte</span>
              <select
                className={fieldCls}
                value={f.apunteId}
                onChange={(e) => setF({ ...f, apunteId: e.target.value })}
              >
                <option value="">
                  {!fechaValida
                    ? 'Elige una fecha del mes'
                    : asientos.isLoading
                      ? 'Cargando apuntes…'
                      : apuntes.length
                        ? 'Selecciona un apunte'
                        : 'Sin apuntes ajustables ese día'}
                </option>
                {apuntes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.texto}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelCls}>Parte no recurrente (€)</span>
              <input
                inputMode="decimal"
                className={fieldCls}
                value={f.importe}
                onChange={(e) => setF({ ...f, importe: e.target.value })}
              />
            </label>
            <label>
              <span className={labelCls}>Motivo (mínimo 10 caracteres)</span>
              <input
                className={fieldCls}
                maxLength={500}
                value={f.motivo}
                onChange={(e) => setF({ ...f, motivo: e.target.value })}
              />
            </label>
            <label>
              <span className={labelCls}>Documento de referencia</span>
              <input
                className={fieldCls}
                maxLength={240}
                value={f.referencia}
                onChange={(e) => setF({ ...f, referencia: e.target.value })}
              />
            </label>
          </div>
          {asientos.data && asientos.data.total > LIMITE && (
            <p role="status" className="text-amber-800">
              Ese día hay más de {LIMITE} asientos y solo se muestran los
              últimos.
            </p>
          )}
          <button
            type="submit"
            className={`${btnPrimaryCls} disabled:opacity-50`}
            disabled={!datos.success || proponer.isPending}
          >
            Proponer ajuste
          </button>
        </form>
      )}
      {decision && (
        <DecisionModal
          titulo={`${decision.titulo} el ajuste`}
          descripcion={`Apunte de la cuenta ${decision.a.cuenta}, asiento ${decision.a.asientoNumero}. La contabilidad no cambia.`}
          pideMotivo={decision.estado !== 'aprobada'}
          ocupado={decidir.isPending}
          onCerrar={() => setDecision(null)}
          onConfirmar={(motivo) => decidir.mutate({ ...decision, motivo })}
        />
      )}
    </div>
  );
}
