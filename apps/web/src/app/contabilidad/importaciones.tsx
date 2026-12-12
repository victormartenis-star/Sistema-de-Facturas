'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  DetalleImportacionDto,
  ImportacionHistoricaInput,
} from '@erp/shared';
import { pgcApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import {
  impedimentoConfirmacion,
  leerFilasHistoricas,
  periodoTexto,
} from '@/lib/pgc';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  ErrorBanner,
  fieldCls,
  TableSkeleton,
} from '@/components/ui';
import {
  FilasRevisadas,
  InformeConciliacion,
  ResumenMes,
} from './informe-importacion';
import Mapeos from './mapeos';
import { Paginas, SelectorMes, tamanoPagina, useClavePgc } from './pgc-comun';

export default function Importaciones({ ambito }: { ambito: string }) {
  const { can } = usePermisos();
  const puedeImportar = can('crear', 'contabilidad');
  const [id, setId] = useState<string>();
  const meses = useQuery({
    queryKey: ['pgc', ambito, 'meses'],
    queryFn: pgcApi.importaciones,
    enabled: puedeImportar,
  });
  if (!puedeImportar) return null;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">
            Importación histórica · 2024–2026
          </h2>
          <p className="text-sm text-gray-600">
            Un mes por asiento. Una segunda persona revisa y confirma el
            borrador.
          </p>
        </div>
        {id && (
          <button
            className={btnGhostCls}
            type="button"
            onClick={() => setId(undefined)}
          >
            Nueva importación
          </button>
        )}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
          {id ? (
            <RevisarImportacion key={id} ambito={ambito} id={id} />
          ) : (
            <Asistente ambito={ambito} abrir={setId} />
          )}
        </div>
        <aside
          className="space-y-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
          aria-label="Meses importados"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Meses guardados</h3>
            <button
              type="button"
              className={btnGhostCls}
              disabled={meses.isFetching}
              onClick={() => void meses.refetch()}
            >
              Actualizar
            </button>
          </div>
          {meses.isLoading && <TableSkeleton rows={2} />}
          {meses.error && <ErrorBanner message={meses.error.message} />}
          {meses.data?.length === 0 && (
            <p className="text-sm text-gray-500">Aún no hay borradores.</p>
          )}
          {meses.data?.map((fila) => (
            <button
              key={fila.id}
              type="button"
              aria-pressed={id === fila.id}
              className={`flex w-full items-center justify-between gap-2 rounded-lg p-2 text-sm ${id === fila.id ? 'bg-amber-50 ring-1 ring-amber-300' : 'hover:bg-gray-50'}`}
              onClick={() => setId(fila.id)}
            >
              <span className="font-medium tabular-nums">
                {periodoTexto(fila.ejercicio, fila.mes)}
              </span>
              {fila.estado === 'confirmado' ? (
                <span className="text-xs text-emerald-800">Confirmado</span>
              ) : (
                <span className="text-xs text-amber-900">
                  {fila.propio ? 'Mi borrador' : 'Por revisar'}
                </span>
              )}
            </button>
          ))}
        </aside>
      </div>
    </section>
  );
}

function Pasos({ paso }: { paso: number }) {
  return (
    <ol
      className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4"
      aria-label="Progreso de importación"
    >
      {['Subir', 'Mapear', 'Revisar', 'Confirmar'].map((titulo, i) => (
        <li
          key={titulo}
          aria-current={i + 1 === paso ? 'step' : undefined}
          className={`border-b-2 pb-2 ${i + 1 === paso ? 'border-amber-500 font-semibold' : 'border-gray-100 text-gray-500'}`}
        >
          {i + 1}. {titulo}
        </li>
      ))}
    </ol>
  );
}

function TablaFilas({ filas }: { filas: DetalleImportacionDto['filas'] }) {
  const [pagina, setPagina] = useState(0);
  const inicio = pagina * tamanoPagina;
  return (
    <div>
      <FilasRevisadas filas={filas.slice(inicio, inicio + tamanoPagina)} />
      <Paginas pagina={pagina} total={filas.length} cambiar={setPagina} />
    </div>
  );
}

function RevisarImportacion({ ambito, id }: { ambito: string; id: string }) {
  const [revisada, setRevisada] = useState('');
  const { can } = usePermisos();
  const puedeConfirmar = can('cambiarEstado', 'contabilidad');
  const clave = useClavePgc();
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const detalle = useQuery({
    queryKey: ['pgc', ambito, 'detalle', id],
    queryFn: () => pgcApi.detalle(id),
    retry: false,
  });
  const datos = detalle.data;
  const conciliacion = useQuery({
    queryKey: [
      'pgc',
      ambito,
      'conciliacion',
      id,
      datos?.version,
      datos?.huellaRevision,
    ],
    queryFn: () => pgcApi.conciliacion(id),
    enabled: !!datos,
  });
  const recargar = () => {
    setRevisada('');
    void qc.invalidateQueries({ queryKey: ['pgc', ambito] });
  };
  const confirmar = useMutation({
    mutationFn: (d: DetalleImportacionDto) =>
      pgcApi.confirmar(
        d.id,
        d.version,
        d.huellaRevision,
        clave([d.id, d.version, d.huellaRevision]),
      ),
    onSuccess: () => {
      recargar();
      void qc.invalidateQueries({ queryKey: ['libros'] });
      void qc.invalidateQueries({ queryKey: ['contabilidad'] });
      toast('Mes contabilizado', 'success');
    },
    onError: (e) => {
      recargar();
      avisar(e);
    },
  });
  if (detalle.error) return <ErrorBanner message={detalle.error.message} />;
  if (!datos) return <TableSkeleton />;
  const obstaculo = impedimentoConfirmacion(datos);
  const guardando = confirmar.isPending || confirmar.isSuccess;
  return (
    <>
      <Pasos paso={4} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {datos.estado === 'confirmado' ? 'Confirmado' : 'Borrador'} ·{' '}
          {periodoTexto(datos.ejercicio, datos.mes)}
        </h3>
        <button
          type="button"
          className={btnGhostCls}
          disabled={detalle.isFetching || confirmar.isPending}
          onClick={recargar}
        >
          Actualizar revisión
        </button>
      </div>
      <ResumenMes datos={datos} />
      {datos.asientoId && (
        <p className="break-all text-sm">
          Asiento contabilizado <code>{datos.asientoId}</code>
        </p>
      )}
      {datos.estado === 'borrador' && datos.pendientes.length > 0 && (
        <Mapeos
          ambito={ambito}
          pendientes={datos.pendientes}
          alGuardar={() => setRevisada('')}
        />
      )}
      <TablaFilas filas={datos.filas} />
      {conciliacion.isLoading && <TableSkeleton rows={2} />}
      {conciliacion.error && (
        <ErrorBanner message={conciliacion.error.message} />
      )}
      {conciliacion.data && <InformeConciliacion datos={conciliacion.data} />}
      {datos.estado === 'borrador' &&
        puedeConfirmar &&
        (obstaculo ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {obstaculo}
          </p>
        ) : (
          <div className="space-y-3 border-t border-gray-200 pt-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={revisada === datos.huellaRevision}
                onChange={(e) =>
                  setRevisada(e.target.checked ? datos.huellaRevision : '')
                }
              />
              He revisado el cuadre y las cuentas de destino.
            </label>
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={
                guardando ||
                detalle.isFetching ||
                conciliacion.isFetching ||
                !conciliacion.data ||
                !!conciliacion.error ||
                revisada !== datos.huellaRevision
              }
              onClick={() => confirmar.mutate(datos)}
            >
              Contabilizar mes
            </button>
          </div>
        ))}
      {confirmar.error && (
        <p className="text-sm text-red-700" role="alert">
          {confirmar.error.message}
        </p>
      )}
    </>
  );
}

function Asistente({
  ambito,
  abrir,
}: {
  ambito: string;
  abrir: (id: string) => void;
}) {
  const [ejercicio, setEjercicio] = useState(2024);
  const [mes, setMes] = useState(1);
  const [texto, setTexto] = useState('');
  const [error, setError] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [lote, setLote] = useState<{
    clave: string;
    entrada: ImportacionHistoricaInput;
  }>();
  const [revisar, setRevisar] = useState(false);
  const qc = useQueryClient();
  const avisar = useAvisarError();
  const simulacion = useQuery({
    queryKey: ['pgc', ambito, 'simulacion', lote?.clave],
    queryFn: () => pgcApi.simular(lote!.entrada),
    enabled: !!lote,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const guardar = useMutation({
    mutationFn: () => pgcApi.preparar(lote!.entrada, lote!.clave),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['pgc', ambito, 'meses'] });
      if (r.id) abrir(r.id);
    },
    onError: (e) => avisar(e),
  });
  async function leerArchivo(archivo: File) {
    setLeyendo(true);
    setError('');
    try {
      if (archivo.size > 512 * 1024)
        throw new Error('El archivo de intercambio admite hasta 512 KiB.');
      setTexto(await archivo.text());
    } catch (e) {
      setTexto('');
      setError(e instanceof Error ? e.message : 'No se pudo leer el archivo.');
    } finally {
      setLeyendo(false);
    }
  }
  function simular() {
    try {
      const filas = leerFilasHistoricas(texto);
      setError('');
      setRevisar(false);
      guardar.reset();
      setLote({ clave: nuevoUuid(), entrada: { ejercicio, mes, filas } });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Revisa las filas.');
    }
  }
  const previa = simulacion.data;
  const listo =
    previa?.cuadra &&
    !previa.pendientes.length &&
    !simulacion.isFetching &&
    !simulacion.error;
  const revision = revisar && !!listo;
  return (
    <>
      <Pasos paso={!lote ? 1 : revision ? 3 : 2} />
      {!lote && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <SelectorMes
              ejercicio={ejercicio}
              mes={mes}
              ejercicios={[2024, 2025, 2026]}
              cambiar={(y, m) => {
                setEjercicio(y);
                setMes(m);
              }}
            />
            <label className="grid min-w-0 gap-1 text-xs text-gray-600">
              Archivo normalizado
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                className="max-w-full rounded-lg border border-gray-200 p-2"
                disabled={leyendo}
                onChange={(e) => {
                  const archivo = e.target.files?.[0];
                  if (archivo) void leerArchivo(archivo);
                }}
              />
            </label>
          </div>
          <div className="space-y-2 text-sm">
            <label className="block font-medium" htmlFor="filas-mes">
              Pegar filas del mes
            </label>
            <p className="text-gray-600" id="ayuda-filas">
              Usa cuenta externa, debe y haber en euros, separados por punto y
              coma o tabulador. Escribe cero en el lado sin movimiento. Máximo
              5.000 filas.
            </p>
            <textarea
              id="filas-mes"
              aria-describedby="ayuda-filas"
              rows={6}
              disabled={leyendo}
              className={`${fieldCls} font-mono`}
              spellCheck={false}
              value={texto}
              placeholder="cuentaExterna;debe;haber"
              onChange={(e) => {
                setError('');
                setTexto(e.target.value);
              }}
            />
            <p className="text-xs text-gray-500">
              La simulación no guarda datos. El formato del programa de origen
              está pendiente de validación.
            </p>
          </div>
          {error && (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={leyendo || !texto.trim()}
            onClick={simular}
          >
            Simular mes
          </button>
          <details>
            <summary className="mb-2 cursor-pointer text-sm font-medium">
              Administrar mapeos
            </summary>
            <Mapeos ambito={ambito} pendientes={[]} />
          </details>
        </>
      )}
      {lote && (
        <>
          {simulacion.isFetching && <TableSkeleton rows={2} />}
          {simulacion.error && (
            <p role="alert" className="text-sm text-red-700">
              {simulacion.error.message}
            </p>
          )}
          {previa && (
            <>
              <ResumenMes datos={previa} />
              {revision ? (
                <>
                  <TablaFilas
                    filas={lote.entrada.filas.map((f) => ({
                      ...f,
                      cuenta: previa.destinos?.[f.cuentaExterna] ?? null,
                    }))}
                  />
                  <p className="text-sm text-gray-600">
                    Al guardar se reserva el mes para la revisión. El asiento se
                    crea en la confirmación.
                  </p>
                </>
              ) : (
                <Mapeos ambito={ambito} pendientes={previa.pendientes} />
              )}
              <InformeConciliacion datos={previa} />
            </>
          )}
          {guardar.error && (
            <p role="alert" className="text-sm text-red-700">
              {guardar.error.message}
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            <button
              type="button"
              className={btnGhostCls}
              disabled={guardar.isPending}
              onClick={() =>
                revision ? setRevisar(false) : setLote(undefined)
              }
            >
              {revision ? 'Volver a mapeos' : 'Editar filas'}
            </button>
            {revision ? (
              <button
                type="button"
                className={btnPrimaryCls}
                disabled={guardar.isPending || !listo}
                onClick={() => guardar.mutate()}
              >
                Guardar borrador
              </button>
            ) : (
              <button
                type="button"
                className={btnPrimaryCls}
                disabled={!listo}
                onClick={() => setRevisar(true)}
              >
                Revisar mes
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
