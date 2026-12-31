'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { LibroOficial, LibroOficialDto } from '@erp/shared';
import { descargarLibroOficial, librosOficialesApi } from '@/lib/api';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  selectCls,
} from '@/components/ui';

const nombres: Record<LibroOficial, string> = {
  diario: 'Diario',
  mayor: 'Mayor',
  sumas_saldos: 'Sumas y Saldos',
  inventarios_cuentas_anuales: 'Inventarios y Cuentas Anuales',
};

export default function LibrosOficiales() {
  const [ejercicio, setEjercicio] = useState(new Date().getFullYear());
  const [mes, setMes] = useState<number | undefined>();
  const [libro, setLibro] = useState<LibroOficial>('diario');
  const [oficial, setOficial] = useState(false);
  const [referencia, setReferencia] = useState('');
  const { can } = usePermisos();
  const gestiona = can('crear', 'contabilidad');
  const cambia = can('cambiarEstado', 'contabilidad');
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const saldos = useQuery({
    queryKey: ['libros', 'saldos', ejercicio, mes],
    queryFn: () => librosOficialesApi.saldos(ejercicio, mes),
  });
  const correlatividad = useQuery({
    queryKey: ['libros', 'correlatividad', ejercicio],
    queryFn: () => librosOficialesApi.correlatividad(ejercicio),
  });
  const libros = useQuery({
    queryKey: ['libros', 'ediciones', ejercicio],
    queryFn: () => librosOficialesApi.listar(ejercicio),
  });
  const verificar = useMutation({
    mutationFn: () => librosOficialesApi.verificarSaldos(ejercicio),
    onSuccess: (r) =>
      toast(
        r.cuadra
          ? 'Saldos verificados'
          : `${r.diferencias.length} diferencias en saldos`,
        r.cuadra ? 'success' : 'error',
      ),
    onError: (e) => avisarError(e),
  });
  const generar = useMutation({
    mutationFn: () => librosOficialesApi.generar({ ejercicio, libro, oficial }),
    onSuccess: () => {
      toast('Libro generado', 'success');
      void qc.invalidateQueries({ queryKey: ['libros', 'ediciones'] });
    },
    onError: (e) => avisarError(e),
  });
  const integridad = useMutation({
    mutationFn: (id: string) => librosOficialesApi.integridad(id),
    onSuccess: (r) =>
      toast(
        r.integro ? 'Huella íntegra' : 'La huella ya no coincide',
        r.integro ? 'success' : 'error',
      ),
    onError: (e) => avisarError(e),
  });
  const estado = useMutation({
    mutationFn: ({
      fila,
      siguiente,
    }: {
      fila: LibroOficialDto;
      siguiente: 'presentado' | 'legalizado' | 'rechazado';
    }) =>
      librosOficialesApi.cambiarEstado(fila.id, fila.version, {
        estado: siguiente,
        ...(referencia.trim() ? { referenciaRegistro: referencia.trim() } : {}),
        ...(siguiente === 'rechazado'
          ? { motivo: 'Rechazado por el Registro' }
          : {}),
      }),
    onSuccess: () => {
      toast('Estado actualizado', 'success');
      void qc.invalidateQueries({ queryKey: ['libros', 'ediciones'] });
    },
    onError: (e) => avisarError(e),
  });
  const descargar = useMutation({
    mutationFn: ({
      id,
      formato,
    }: {
      id: string;
      formato: 'txt' | 'pdf' | 'rtf';
    }) => descargarLibroOficial(id, formato),
    onSuccess: (hash) =>
      toast(`Descarga lista. SHA-256: ${hash ?? 'no disponible'}`, 'success'),
    onError: (e) => avisarError(e),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Ejercicio
          <input
            aria-label="Ejercicio de libros"
            type="number"
            min="2000"
            max="2100"
            className={`${inputCls} block w-28`}
            value={ejercicio}
            onChange={(e) => setEjercicio(Number(e.target.value))}
          />
        </label>
        <label className="text-sm">
          Mes
          <select
            aria-label="Mes de saldos"
            className={`${selectCls} block`}
            value={mes ?? ''}
            onChange={(e) =>
              setMes(e.target.value === '' ? undefined : Number(e.target.value))
            }
          >
            <option value="">Todos</option>
            {Array.from({ length: 14 }, (_, i) => (
              <option value={i} key={i}>
                {i === 0 ? 'Apertura' : i === 13 ? 'Cierre' : `Mes ${i}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <section aria-label="Correlatividad">
        <h2 className="text-lg font-semibold">Correlatividad</h2>
        {correlatividad.isLoading ? (
          <TableSkeleton rows={2} />
        ) : correlatividad.isError ? (
          <ErrorBanner message={correlatividad.error.message} />
        ) : (
          <p>
            {correlatividad.data?.correlativa
              ? 'Sin huecos'
              : `${correlatividad.data?.totalHuecos} huecos`}
            {' · '}
            {correlatividad.data?.asientos} asientos
            {correlatividad.data?.unoNoEsApertura &&
              ' · El asiento 1 no es de apertura'}
          </p>
        )}
      </section>
      <section aria-label="Saldos mensuales">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold">Saldos mensuales</h2>
          {gestiona && (
            <button
              type="button"
              className={btnGhostCls}
              disabled={verificar.isPending}
              onClick={() => verificar.mutate()}
            >
              Verificar contra el mayor
            </button>
          )}
        </div>
        {saldos.isLoading ? (
          <TableSkeleton rows={4} />
        ) : saldos.isError ? (
          <ErrorBanner message={saldos.error.message} />
        ) : (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th>Mes</th>
                  <th>Cuenta</th>
                  <th className="text-right">Debe</th>
                  <th className="text-right">Haber</th>
                </tr>
              </thead>
              <tbody>
                {saldos.data?.map((s) => (
                  <tr key={`${s.mes}-${s.cuentaId}`}>
                    <td>{s.mes}</td>
                    <td>{s.cuenta}</td>
                    <td className="text-right">
                      {eurosCentimos(s.debeCentimos)}
                    </td>
                    <td className="text-right">
                      {eurosCentimos(s.haberCentimos)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-label="Ediciones de libros oficiales">
        <h2 className="text-lg font-semibold">Libros oficiales</h2>
        {gestiona && (
          <div className="my-3 flex flex-wrap items-end gap-3">
            <label>
              Libro
              <select
                aria-label="Libro para generar"
                className={`${selectCls} block`}
                value={libro}
                onChange={(e) => setLibro(e.target.value as LibroOficial)}
              >
                <option value="diario">Diario</option>
                <option value="mayor">Mayor</option>
                <option value="sumas_saldos">Sumas y Saldos</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={oficial}
                onChange={(e) => setOficial(e.target.checked)}
              />{' '}
              Oficial
            </label>
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={generar.isPending}
              onClick={() => generar.mutate()}
            >
              Generar libro
            </button>
          </div>
        )}
        {cambia && (
          <label className="block text-sm">
            Referencia del Registro{' '}
            <input
              aria-label="Referencia del Registro"
              className={inputCls}
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
            />
          </label>
        )}
        {libros.isLoading ? (
          <TableSkeleton rows={4} />
        ) : libros.isError ? (
          <ErrorBanner message={libros.error.message} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th>Libro</th>
                  <th>Edición</th>
                  <th>Estado</th>
                  <th>Huella SHA-256</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {libros.data?.map((l) => (
                  <tr key={l.id}>
                    <td>{nombres[l.libro]}</td>
                    <td>{l.edicion}</td>
                    <td>{l.estado}</td>
                    <td className="break-all font-mono text-xs">{l.hash}</td>
                    <td className="space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => integridad.mutate(l.id)}
                      >
                        Integridad
                      </button>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          descargar.mutate({ id: l.id, formato: 'txt' })
                        }
                      >
                        TXT
                      </button>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          descargar.mutate({ id: l.id, formato: 'pdf' })
                        }
                      >
                        PDF
                      </button>
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() =>
                          descargar.mutate({ id: l.id, formato: 'rtf' })
                        }
                      >
                        RTF
                      </button>
                      {cambia &&
                        Number.isInteger(l.version) &&
                        l.version > 0 &&
                        l.estado === 'generado' &&
                        l.oficial && (
                          <button
                            type="button"
                            className={btnGhostCls}
                            onClick={() =>
                              estado.mutate({
                                fila: l,
                                siguiente: 'presentado',
                              })
                            }
                          >
                            Presentar
                          </button>
                        )}
                      {cambia &&
                        Number.isInteger(l.version) &&
                        l.version > 0 &&
                        l.estado === 'presentado' && (
                          <>
                            <button
                              type="button"
                              className={btnGhostCls}
                              disabled={!referencia.trim()}
                              onClick={() =>
                                estado.mutate({
                                  fila: l,
                                  siguiente: 'legalizado',
                                })
                              }
                            >
                              Legalizar
                            </button>
                            <button
                              type="button"
                              className={btnGhostCls}
                              onClick={() =>
                                estado.mutate({
                                  fila: l,
                                  siguiente: 'rechazado',
                                })
                              }
                            >
                              Rechazar
                            </button>
                          </>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
