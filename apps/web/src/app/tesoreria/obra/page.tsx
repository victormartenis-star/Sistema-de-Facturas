'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  addDays,
  type ConciliacionNorma43Dto,
  type ExtractoNorma43Dto,
  type RemesaObraDto,
} from '@erp/shared';
import {
  descargarRemesaXml,
  formatDate,
  formatEur,
  projectsApi,
  tesoreriaObraApi,
  treasuryApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import {
  clasificarConciliacion,
  euros,
  puedeAprobarRemesaObra,
  puedeEmitirRemesaObra,
} from '@/lib/tesoreria-obra';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  selectCls,
} from '@/components/ui';

const hoy = () => new Date().toISOString().slice(0, 10);
const eur = (centimos: string) => formatEur(euros(centimos));

const ESTADO_N43: Record<string, string> = {
  exacta: 'Cuadra al céntimo',
  diferencia: 'Con diferencia',
  ambigua: 'Ambigua',
  sin_candidato: 'Sin candidato',
  ya_conciliado: 'Ya conciliado',
};

/** Fase 36: tesorería por obra, remesas pain.001 de obra y Norma 43. */
export default function TesoreriaObraPage() {
  const [obraId, setObraId] = useState('');
  // El servidor solo devuelve las obras accesibles (getObrasAccesibles).
  const obras = useQuery({
    queryKey: ['projects', 'tesoreria-obra'],
    queryFn: () => projectsApi.list('', ''),
  });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Tesorería por obra"
        subtitle="Previsión semanal de cobros y pagos de la obra, remesas SEPA de transferencias con aprobación separada y conciliación de extractos Norma 43."
      />
      {obras.isError && <ErrorBanner message={obras.error.message} />}
      <label className="block text-sm">
        Obra
        <select
          aria-label="Obra"
          className={selectCls}
          value={obraId}
          onChange={(e) => setObraId(e.target.value)}
        >
          <option value="">Selecciona una obra</option>
          {(obras.data ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.code} · {o.name}
            </option>
          ))}
        </select>
      </label>
      {obraId && (
        <>
          <Prevision key={`p-${obraId}`} obraId={obraId} />
          <Remesas key={`r-${obraId}`} obraId={obraId} />
        </>
      )}
      <Norma43 />
    </div>
  );
}

function Prevision({ obraId }: { obraId: string }) {
  const desde = hoy();
  const hasta = addDays(desde, 27);
  const consulta = useQuery({
    queryKey: ['tesoreria-obra', 'prevision', obraId, desde],
    queryFn: () => tesoreriaObraApi.prevision(obraId, desde, hasta),
  });
  const p = consulta.data;
  if (consulta.isError) return <ErrorBanner message={consulta.error.message} />;
  if (!p) return <p className="text-sm text-gray-600">Cargando previsión…</p>;
  return (
    <section
      aria-label="Previsión de tesorería"
      className="rounded-xl border bg-white p-3 text-sm shadow-sm"
    >
      <h2 className="font-semibold">Previsión semanal</h2>
      <p className="text-gray-700">
        Neto del horizonte: <strong>{eur(p.netoCentimos)}</strong>
        {p.atrasadoNetoCentimos !== '0' && (
          <> · Atrasado incluido: {eur(p.atrasadoNetoCentimos)}</>
        )}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <thead className="bg-gray-50 text-xs">
            <tr>
              <th scope="col" className="p-2">
                Semana
              </th>
              <th scope="col" className="p-2 text-right">
                Cobros
              </th>
              <th scope="col" className="p-2 text-right">
                Proveedores
              </th>
              <th scope="col" className="p-2 text-right">
                Subcontratas
              </th>
              <th scope="col" className="p-2 text-right">
                Retenciones (±)
              </th>
              <th scope="col" className="p-2 text-right">
                Neto
              </th>
              <th scope="col" className="p-2 text-right">
                Acumulado
              </th>
            </tr>
          </thead>
          <tbody>
            {p.periodos.map((s) => (
              <tr key={s.inicio} className="border-t">
                <td className="p-2">
                  {formatDate(s.inicio)} – {formatDate(s.fin)}
                </td>
                <td className="p-2 text-right">{eur(s.cobrosCentimos)}</td>
                <td className="p-2 text-right">
                  {eur(s.pagosProveedoresCentimos)}
                </td>
                <td className="p-2 text-right">
                  {eur(s.pagosSubcontratasCentimos)}
                </td>
                <td className="p-2 text-right">
                  +{eur(s.retencionesCobrarCentimos)} / −
                  {eur(s.retencionesPagarCentimos)}
                </td>
                <td className="p-2 text-right font-medium">
                  {eur(s.netoCentimos)}
                </td>
                <td className="p-2 text-right">{eur(s.acumuladoCentimos)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Remesas({ obraId }: { obraId: string }) {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [cuentaId, setCuentaId] = useState('');
  const [marcados, setMarcados] = useState<string[]>([]);
  const [preparadas, setPreparadas] = useState<string[]>([]);
  const claveCrear = useRef(nuevoUuid());
  const claves = useRef(new Map<string, string>());
  const puedeCrear = can('crear', 'banca');
  const puedeCambiar = can('cambiarEstado', 'banca');
  const lista = useQuery({
    queryKey: ['tesoreria-obra', 'remesas', obraId],
    queryFn: () => tesoreriaObraApi.remesas(obraId),
  });
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
    enabled: puedeCrear,
  });
  const pagos = useQuery({
    queryKey: ['treasury', 'milestones', 'pago', 'previsto'],
    queryFn: () =>
      treasuryApi.milestones({ direction: 'pago', status: 'previsto' }),
    enabled: puedeCrear,
  });
  const refrescar = () => {
    for (const k of ['tesoreria-obra', 'treasury', 'remesas'])
      void qc.invalidateQueries({ queryKey: [k] });
  };
  const crear = useMutation({
    mutationFn: async () => {
      if (!puedeCrear || !cuentaId || marcados.length === 0) return null;
      return tesoreriaObraApi.crearRemesa(
        obraId,
        {
          bankAccountId: cuentaId,
          fechaEjecucion: hoy(),
          vencimientoIds: marcados,
        },
        claveCrear.current,
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      claveCrear.current = nuevoUuid();
      setMarcados([]);
      setPreparadas((p) => [...p, r.id]);
      toast(`Remesa ${r.numero} preparada`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: async ({
      r,
      tipo,
    }: {
      r: RemesaObraDto;
      tipo: 'aprobar' | 'emitir';
    }) => {
      const permitida =
        tipo === 'aprobar'
          ? puedeAprobarRemesaObra(r, {
              permitido: puedeCambiar,
              preparadaPorMi: preparadas.includes(r.id),
            })
          : puedeEmitirRemesaObra(r, puedeCambiar);
      if (!permitida) return null;
      const k = `${r.id}:${tipo}:${r.version}`;
      if (!claves.current.has(k)) claves.current.set(k, nuevoUuid());
      return tesoreriaObraApi.accionRemesa(
        r.id,
        tipo,
        r.version,
        claves.current.get(k)!,
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      toast(
        r.estado === 'generada'
          ? 'Fichero pain.001 emitido'
          : 'Remesa aprobada',
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = crear.isPending || accion.isPending;

  return (
    <section
      aria-label="Remesas SEPA de la obra"
      className="space-y-3 rounded-xl border bg-white p-3 text-sm shadow-sm"
    >
      <h2 className="font-semibold">Remesas SEPA de la obra (pain.001)</h2>
      <p className="text-xs text-gray-700">
        La aprobación la hace una persona distinta de quien prepara la remesa.
        Solo se admiten pagos aprobados que imputan únicamente a esta obra.
      </p>
      {lista.isError && <ErrorBanner message={lista.error.message} />}
      {puedeCrear && (
        <div className="space-y-2 rounded-lg border p-2">
          <select
            aria-label="Cuenta ordenante"
            className={selectCls}
            value={cuentaId}
            onChange={(e) => setCuentaId(e.target.value)}
          >
            <option value="">Cuenta ordenante</option>
            {(cuentas.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <ul className="max-h-48 overflow-y-auto">
            {(pagos.data ?? []).map((v) => (
              <li key={v.id}>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={marcados.includes(v.id)}
                    onChange={(e) =>
                      setMarcados((m) =>
                        e.target.checked
                          ? [...m, v.id]
                          : m.filter((x) => x !== v.id),
                      )
                    }
                  />
                  {v.invoiceNumber} · {v.contactName} ·{' '}
                  {formatEur(Math.abs(v.pendingAmount))} ·{' '}
                  {formatDate(v.dueDate)}
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={ocupado || !cuentaId || marcados.length === 0}
            onClick={() => {
              if (!puedeCrear || ocupado) return;
              crear.mutate();
            }}
          >
            Preparar remesa
          </button>
        </div>
      )}
      <ul className="space-y-2">
        {(lista.data ?? []).map((r) => {
          const preparadaPorMi = preparadas.includes(r.id);
          const aprobable = puedeAprobarRemesaObra(r, {
            permitido: puedeCambiar,
            preparadaPorMi,
          });
          const emitible = puedeEmitirRemesaObra(r, puedeCambiar);
          return (
            <li key={r.id} className="rounded-lg border p-2">
              <p>
                <strong>{r.numero}</strong> · {r.estado}
                {r.aprobada
                  ? ' · aprobada'
                  : ' · pendiente de aprobación'} · {eur(r.totalCentimos)} en{' '}
                {r.numeroOperaciones} operaciones
              </p>
              {preparadaPorMi && r.estado === 'borrador' && !r.aprobada && (
                <p className="text-xs text-amber-700">
                  La preparaste tú: debe aprobarla otra persona.
                </p>
              )}
              <div className="mt-1 flex gap-2">
                {aprobable && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={ocupado}
                    onClick={() => {
                      if (!aprobable || ocupado) return;
                      accion.mutate({ r, tipo: 'aprobar' });
                    }}
                  >
                    Aprobar
                  </button>
                )}
                {emitible && (
                  <button
                    type="button"
                    className={btnPrimaryCls}
                    disabled={ocupado}
                    onClick={() => {
                      if (!emitible || ocupado) return;
                      accion.mutate({ r, tipo: 'emitir' });
                    }}
                  >
                    Emitir pain.001
                  </button>
                )}
                {r.xmlHash && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => void descargarRemesaXml(r.id)}
                  >
                    Descargar XML
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Norma43() {
  const qc = useQueryClient();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [cuentaId, setCuentaId] = useState('');
  const [contenido, setContenido] = useState('');
  const [extracto, setExtracto] = useState<ExtractoNorma43Dto | null>(null);
  const [resultado, setResultado] = useState<ConciliacionNorma43Dto | null>(
    null,
  );
  const claveImportar = useRef(nuevoUuid());
  const claveConciliar = useRef(nuevoUuid());
  const puedeImportar = can('crear', 'banca');
  const puedeConciliar = can('cambiarEstado', 'banca');
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
    enabled: puedeImportar,
  });
  const importar = useMutation({
    mutationFn: async () => {
      if (!puedeImportar || !cuentaId || !contenido) return null;
      return tesoreriaObraApi.importarNorma43(
        { bankAccountId: cuentaId, contenido },
        claveImportar.current,
      );
    },
    onSuccess: (e) => {
      if (!e) return;
      claveImportar.current = nuevoUuid();
      setExtracto(e);
      setResultado(null);
      toast(`Extracto importado: ${e.importados} movimientos`);
    },
    onError: (e) => avisarError(e),
  });
  const conciliar = useMutation({
    mutationFn: async () => {
      const version = resultado?.version ?? extracto?.version;
      if (!puedeConciliar || !extracto || version === undefined) return null;
      return tesoreriaObraApi.conciliarNorma43(
        extracto.id,
        version,
        claveConciliar.current,
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      claveConciliar.current = nuevoUuid();
      setResultado(r);
      toast(`Conciliadas ${r.resumen.exactas} coincidencias exactas`);
      for (const k of ['treasury', 'tesoreria-obra', 'contabilidad'])
        void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => avisarError(e),
  });
  const clasificado = resultado ? clasificarConciliacion(resultado) : null;
  if (!puedeImportar && !puedeConciliar) return null;

  return (
    <section
      aria-label="Conciliación Norma 43"
      className="space-y-3 rounded-xl border bg-white p-3 text-sm shadow-sm"
    >
      <h2 className="font-semibold">Extracto Norma 43</h2>
      {puedeImportar && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Cuenta del extracto"
            className={selectCls}
            value={cuentaId}
            onChange={(e) => setCuentaId(e.target.value)}
          >
            <option value="">Cuenta del extracto</option>
            {(cuentas.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            aria-label="Fichero Norma 43"
            type="file"
            accept=".n43,.txt,.aeb,.csb"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void f.text().then(setContenido);
            }}
          />
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={importar.isPending || !cuentaId || !contenido}
            onClick={() => {
              if (!puedeImportar || importar.isPending) return;
              importar.mutate();
            }}
          >
            Importar extracto
          </button>
        </div>
      )}
      {extracto && (
        <p>
          Saldo {eur(extracto.saldoInicialCentimos)} →{' '}
          {eur(extracto.saldoFinalCentimos)} · Debe{' '}
          {eur(extracto.totalDebeCentimos)} ({extracto.apuntesDebe}) · Haber{' '}
          {eur(extracto.totalHaberCentimos)} ({extracto.apuntesHaber})
        </p>
      )}
      {extracto && puedeConciliar && (
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={conciliar.isPending}
          onClick={() => {
            if (!puedeConciliar || conciliar.isPending) return;
            conciliar.mutate();
          }}
        >
          Conciliar con remesas y vencimientos
        </button>
      )}
      {resultado && clasificado && (
        <div className="space-y-2">
          <p role="status">
            Aplicadas: {clasificado.aplicadas.length} · Pendientes de revisión:{' '}
            {clasificado.pendientes.length} · Diferencia total{' '}
            {eur(resultado.resumen.diferenciaCentimos)}
          </p>
          <table className="w-full text-left tabular-nums">
            <thead className="bg-gray-50 text-xs">
              <tr>
                <th scope="col" className="p-2">
                  Fecha
                </th>
                <th scope="col" className="p-2 text-right">
                  Importe
                </th>
                <th scope="col" className="p-2">
                  Resultado
                </th>
                <th scope="col" className="p-2 text-right">
                  Diferencia
                </th>
                <th scope="col" className="p-2">
                  Aplicada
                </th>
              </tr>
            </thead>
            <tbody>
              {resultado.lineas.map((l) => (
                <tr key={l.movimientoId} className="border-t">
                  <td className="p-2">{formatDate(l.fecha)}</td>
                  <td className="p-2 text-right">{eur(l.importeCentimos)}</td>
                  <td className="p-2">
                    {ESTADO_N43[l.estado]}
                    {l.tipo && ` · ${l.tipo}`}
                  </td>
                  <td className="p-2 text-right">
                    {eur(l.diferenciaCentimos)}
                  </td>
                  <td className="p-2">{l.aplicada ? 'Sí' : 'No'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
