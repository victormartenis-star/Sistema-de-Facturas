'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import {
  expedienteEdtSubcontrataSchema,
  type AsignarEdtSubcontrataInput,
  type CertSubcontrataDto,
  type ExpedienteSubcontrataDto,
  type ExpedienteEdtSubcontrataDto,
  type OrigenMedicionDto,
  type PhaseDto,
  type ResumenLineaBaseDto,
} from '@erp/shared';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
} from '@/components/ui';
import { useAvisarError, useToast } from '@/components/toast';
import { ApiError, nuevoUuid } from '@/lib/api-error';
import { phasesApi, planificacionApi, subcontratasApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { datosEdt, filaEdt, type FilaEdt } from '@/lib/edt-subcontrata';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { puedeGestionarDinero, puedeMedir } from '@/lib/subcontratas';

const claveEdt = (id: string) => ['subcontratas', 'edt', id];

function useActividades(obraId: string) {
  return useQuery({
    queryKey: ['phases', obraId],
    queryFn: () => phasesApi.list(obraId),
  });
}

function nombresActividad(fases: PhaseDto[]) {
  return new Map(fases.map((fase) => [fase.id, `${fase.code} · ${fase.name}`]));
}

export function AvanceEdt({ obraId }: { obraId: string }) {
  const consulta = useQuery({
    queryKey: ['subcontratas', 'avance-edt', obraId],
    queryFn: () => subcontratasApi.avanceEdt(obraId),
  });
  const actividades = useActividades(obraId);
  const [periodo, setPeriodo] = useState('');
  const meses = consulta.data?.meses ?? [];
  const mes = meses.find((fila) => fila.mes === periodo) ?? meses.at(-1);
  const nombres = nombresActividad(actividades.data ?? []);

  return (
    <section
      aria-label="Avance EDT de subcontratas"
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4"
    >
      <h3 className="text-sm font-semibold">Avance EDT de subcontratas</h3>
      {consulta.isLoading && <TableSkeleton rows={2} />}
      {consulta.error && <ErrorBanner message={consulta.error.message} />}
      {consulta.isSuccess && !mes && (
        <p className="text-sm text-gray-500">Sin certificaciones vigentes.</p>
      )}
      {mes && (
        <>
          <label className="block w-fit text-sm">
            Mes del avance EDT
            <select
              className={fieldCls}
              value={mes.mes}
              onChange={(e) => setPeriodo(e.target.value)}
            >
              {meses.map(({ mes }) => (
                <option key={mes}>{mes}</option>
              ))}
            </select>
          </label>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {(
              [
                ['Coste certificado', mes.costeCertificadoCentimos],
                ['Obra medida', mes.obraMedidaCentimos],
                ['Histórico', mes.historicoCentimos],
                ['Ajuste de acopios', mes.ajusteAcopiosCentimos],
                [
                  'Obra medida pendiente de imputar',
                  mes.obraMedidaSinImputarCentimos,
                ],
                [
                  'Histórico pendiente de imputar',
                  mes.historicoSinImputarCentimos,
                ],
              ] as const
            ).map(([nombre, valor]) => (
              <div key={nombre} className="rounded-lg bg-gray-50 p-2">
                <dt className="text-gray-600">{nombre}</dt>
                <dd className="font-medium tabular-nums">
                  {eurosCentimos(valor)}
                </dd>
              </div>
            ))}
          </dl>
          {mes.actividades.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  Coste y unidades por actividad EDT
                </caption>
                <thead>
                  <tr className="border-b text-left text-gray-600">
                    <th scope="col" className="p-2">
                      Actividad
                    </th>
                    <th scope="col" className="p-2 text-right">
                      Obra medida
                    </th>
                    <th scope="col" className="p-2 text-right">
                      Histórico
                    </th>
                    <th scope="col" className="p-2">
                      Unidades medidas e históricas
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {mes.actividades.map((a) => (
                    <tr key={a.actividadId} className="border-b last:border-0">
                      <th scope="row" className="p-2 text-left font-medium">
                        {nombres.get(a.actividadId) ?? a.actividadId}
                      </th>
                      <td className="p-2 text-right tabular-nums">
                        {eurosCentimos(a.medidaCentimos)}
                      </td>
                      <td className="p-2 text-right tabular-nums">
                        {eurosCentimos(a.historicaCentimos)}
                      </td>
                      <td className="p-2">
                        {a.unidades.length
                          ? a.unidades.map((u) => (
                              <div key={u.unidad}>
                                {u.medida} medidas · {u.historica} históricas{' '}
                                {u.unidad}
                              </div>
                            ))
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              Sin imputaciones a actividades en este mes.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function ExpedienteEdt({
  cert,
  obraId,
}: {
  cert: CertSubcontrataDto;
  obraId: string;
}) {
  const { user } = useAuth();
  const { can } = usePermisos();
  const consulta = useQuery({
    queryKey: claveEdt(cert.id),
    queryFn: () => subcontratasApi.obtenerEdt(cert.id),
  });
  const expediente = consulta.data;
  const editable =
    can('editar') &&
    (expediente?.tipo === 'medicion'
      ? cert.status === 'borrador' && puedeMedir(user?.role)
      : !!expediente &&
        (cert.status === 'aprobada' || cert.status === 'pagada') &&
        puedeGestionarDinero(user?.role));
  const fases = useActividades(obraId);
  const bases = useQuery({
    queryKey: ['planificacion-obra', obraId],
    queryFn: () => planificacionApi.listar(obraId),
    enabled: editable || !!expediente?.lineaBaseId,
  });
  const medida = useQuery({
    queryKey: ['subcontratas', 'medicion', cert.id],
    queryFn: () => subcontratasApi.medicion(cert.id),
    enabled: editable && expediente?.tipo === 'medicion',
  });
  const catalogo = useQuery({
    queryKey: ['subcontratas', 'origenes', cert.contratoId],
    queryFn: () => subcontratasApi.origenes(cert.contratoId),
    enabled: editable && expediente?.tipo === 'historica',
  });
  const error =
    consulta.error ??
    fases.error ??
    bases.error ??
    medida.error ??
    catalogo.error;
  const cargando =
    consulta.isLoading ||
    fases.isLoading ||
    bases.isLoading ||
    medida.isLoading ||
    catalogo.isLoading;
  const nombres = nombresActividad(fases.data ?? []);

  return (
    <section
      aria-label="Imputaciones EDT del certificado"
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4"
    >
      <h3 className="text-sm font-semibold">
        Imputaciones EDT · Certificado {cert.numero}
      </h3>
      {error && <ErrorBanner message={error.message} />}
      {cargando && <TableSkeleton rows={2} />}
      {expediente && (
        <>
          <dl className="text-sm">
            <dt className="text-gray-600">
              {expediente.tipo === 'historica'
                ? 'Importe histórico pendiente de imputar'
                : 'Obra medida pendiente de imputar'}
            </dt>
            <dd className="font-medium">
              {eurosCentimos(expediente.pendienteCentimos)}
            </dd>
          </dl>
          {expediente.lineaBaseId && (
            <p className="text-sm text-gray-600">
              Línea base vinculada ·{' '}
              {bases.data?.find((b) => b.id === expediente.lineaBaseId)
                ?.numero ?? expediente.lineaBaseId}
            </p>
          )}
          {expediente.asignaciones.length > 0 && (
            <ul
              aria-label="Imputaciones guardadas"
              className="divide-y rounded-lg border border-gray-200 text-sm"
            >
              {expediente.asignaciones.map((a, i) => (
                <li
                  key={i}
                  className="flex flex-wrap justify-between gap-2 p-2"
                >
                  <span>
                    {nombres.get(a.actividadId) ?? a.actividadId}
                    {a.cantidad && ` · ${a.cantidad} ${a.unidad}`}
                  </span>
                  <strong>{eurosCentimos(a.importeCentimos)}</strong>
                </li>
              ))}
            </ul>
          )}
          {editable && !cargando && !error && (
            <FormularioEdt
              key={`${expediente.certId}:${expediente.version}`}
              expediente={expediente}
              editable={editable}
              fases={fases.data ?? []}
              bases={(bases.data ?? []).filter((b) => b.estado === 'aprobada')}
              medida={medida.data}
              partidas={(catalogo.data ?? []).filter(
                (p) => p.origen === 'presupuesto',
              )}
            />
          )}
        </>
      )}
    </section>
  );
}

function FormularioEdt({
  expediente,
  editable,
  fases,
  bases,
  medida,
  partidas,
}: {
  expediente: ExpedienteEdtSubcontrataDto;
  editable: boolean;
  fases: PhaseDto[];
  bases: ResumenLineaBaseDto[];
  medida?: ExpedienteSubcontrataDto;
  partidas: OrigenMedicionDto[];
}) {
  const { can } = usePermisos();
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [lineaBaseId, setLineaBaseId] = useState(expediente.lineaBaseId ?? '');
  const [filas, setFilas] = useState(() =>
    expediente.asignaciones.map((a, i) => ({
      id: String(i),
      datos: filaEdt(a),
    })),
  );
  const [error, setError] = useState('');
  const intento = useRef<{ firma: string; clave: string } | null>(null);
  const vigente = expedienteEdtSubcontrataSchema.shape.version.safeParse(
    expediente.version,
  ).success;
  const puedeGuardar = editable && can('editar') && vigente;
  const refrescar = () => qc.invalidateQueries({ queryKey: ['subcontratas'] });
  const guardar = useMutation({
    mutationFn: (args: { datos: AsignarEdtSubcontrataInput; clave: string }) =>
      subcontratasApi.asignarEdt(
        expediente.certId,
        args.datos,
        expediente.version,
        args.clave,
      ),
    onSuccess: async (actual) => {
      qc.setQueryData(claveEdt(expediente.certId), actual);
      await refrescar();
      toast('Imputaciones EDT guardadas');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 412) void refrescar();
      setError(e.message);
      avisarError(e, refrescar);
    },
  });
  const lineas = (medida?.lineas ?? []).filter((l) => l.lineaMedicionId);
  const historica = expediente.tipo === 'historica';

  function editar(id: string, cambios: Partial<FilaEdt>) {
    setFilas((actual) =>
      actual.map((f) =>
        f.id === id ? { ...f, datos: { ...f.datos, ...cambios } } : f,
      ),
    );
    setError('');
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (!puedeGuardar || guardar.isPending) return;
    const resultado = datosEdt(
      expediente.tipo,
      lineaBaseId,
      filas.map((f) => f.datos),
    );
    if (!resultado.success) {
      setError(
        'Revisa la actividad, la línea y las cantidades o importes de cada imputación.',
      );
      return;
    }
    setError('');
    const firma = JSON.stringify(resultado.data);
    if (intento.current?.firma !== firma)
      intento.current = { firma, clave: nuevoUuid() };
    guardar.mutate({ datos: resultado.data, clave: intento.current.clave });
  }

  return (
    <form className="space-y-3" onSubmit={enviar}>
      <fieldset
        className="space-y-3"
        disabled={!puedeGuardar || guardar.isPending}
      >
        <label className="block w-fit text-sm">
          Línea base aprobada (opcional)
          <select
            className={fieldCls}
            value={lineaBaseId}
            onChange={(e) => setLineaBaseId(e.target.value)}
          >
            <option value="">Sin línea base</option>
            {bases.map((b) => (
              <option key={b.id} value={b.id}>
                Versión {b.numero}
              </option>
            ))}
          </select>
        </label>
        {filas.map(({ id, datos }, i) => (
          <fieldset
            key={id}
            className="grid gap-2 rounded-lg border border-gray-200 p-3 text-sm md:grid-cols-2"
          >
            <legend className="px-1 text-gray-600">Imputación {i + 1}</legend>
            {!historica && (
              <label>
                Línea de medición
                <select
                  className={fieldCls}
                  value={datos.lineaMedicionId}
                  onChange={(e) => {
                    const linea = lineas.find(
                      (l) => l.lineaMedicionId === e.target.value,
                    );
                    editar(id, {
                      lineaMedicionId: e.target.value,
                      cantidad: linea?.cantidadPeriodo ?? '',
                    });
                  }}
                >
                  <option value="">Elige una línea</option>
                  {lineas.map((l) => (
                    <option key={l.lineaMedicionId} value={l.lineaMedicionId}>
                      {l.descripcion} · {l.cantidadPeriodo} {l.unidad}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Actividad EDT
              <select
                className={fieldCls}
                value={datos.actividadId}
                onChange={(e) =>
                  editar(id, { actividadId: e.target.value, partidaId: '' })
                }
              >
                <option value="">Elige una actividad</option>
                {fases.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} · {f.name}
                  </option>
                ))}
              </select>
            </label>
            {historica && (
              <>
                <label>
                  Importe histórico (€)
                  <input
                    className={fieldCls}
                    inputMode="decimal"
                    value={datos.importe}
                    onChange={(e) => editar(id, { importe: e.target.value })}
                  />
                </label>
                <label>
                  Partida para cantidad documentada (opcional)
                  <select
                    className={fieldCls}
                    value={datos.partidaId}
                    onChange={(e) => editar(id, { partidaId: e.target.value })}
                  >
                    <option value="">Solo importe</option>
                    {partidas
                      .filter((p) => p.phaseId === datos.actividadId)
                      .map((p) => (
                        <option key={p.origenId} value={p.origenId}>
                          {p.descripcion} · {p.unidad}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            {(!historica || datos.partidaId) && (
              <label>
                Cantidad
                <input
                  className={fieldCls}
                  inputMode="decimal"
                  value={datos.cantidad}
                  onChange={(e) => editar(id, { cantidad: e.target.value })}
                />
              </label>
            )}
            <button
              type="button"
              className={`${btnGhostCls} justify-self-start`}
              onClick={() =>
                setFilas((actual) => actual.filter((f) => f.id !== id))
              }
            >
              Quitar imputación {i + 1}
            </button>
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={btnGhostCls}
            disabled={
              !fases.length ||
              (!historica && !lineas.length) ||
              filas.length >= 250
            }
            onClick={() =>
              setFilas((actual) => [
                ...actual,
                { id: nuevoUuid(), datos: filaEdt() },
              ])
            }
          >
            Añadir imputación
          </button>
          <button type="submit" className={btnPrimaryCls}>
            Guardar imputaciones
          </button>
        </div>
      </fieldset>
      {error && <ErrorBanner message={error} />}
    </form>
  );
}

export function EdtEnObra({ obraId }: { obraId: string }) {
  const [abierto, setAbierto] = useState(false);
  const [contratoId, setContratoId] = useState('');
  const [certId, setCertId] = useState('');
  const contratos = useQuery({
    queryKey: ['subcontratas', 'contratos', obraId],
    queryFn: () => subcontratasApi.contratos({ proyectoId: obraId }),
    enabled: abierto,
  });
  const certs = useQuery({
    queryKey: ['subcontratas', 'certificaciones', contratoId],
    queryFn: () => subcontratasApi.certificaciones(contratoId),
    enabled: abierto && !!contratoId,
  });
  const cert = certs.data?.find((c) => c.id === certId);

  return (
    <div className="space-y-3">
      <AvanceEdt obraId={obraId} />
      <button
        type="button"
        aria-expanded={abierto}
        className={btnGhostCls}
        onClick={() => setAbierto(!abierto)}
      >
        Certificados e imputaciones EDT
      </button>
      {abierto && (
        <div className="space-y-3">
          {contratos.error && <ErrorBanner message={contratos.error.message} />}
          {certs.error && <ErrorBanner message={certs.error.message} />}
          {contratos.isLoading && <TableSkeleton rows={1} />}
          <div className="flex flex-wrap gap-3 text-sm">
            <label>
              Contrato de subcontrata
              <select
                className={fieldCls}
                value={contratoId}
                onChange={(e) => {
                  setContratoId(e.target.value);
                  setCertId('');
                }}
              >
                <option value="">Elige un contrato</option>
                {contratos.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.numeroContrato} · {c.proveedorNombre}
                  </option>
                ))}
              </select>
            </label>
            {contratoId && (
              <label>
                Certificado de subcontrata
                <select
                  className={fieldCls}
                  value={certId}
                  onChange={(e) => setCertId(e.target.value)}
                >
                  <option value="">Elige un certificado</option>
                  {certs.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      Nº {c.numero} · {c.periodoHasta}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {cert && <ExpedienteEdt key={cert.id} cert={cert} obraId={obraId} />}
        </div>
      )}
    </div>
  );
}
