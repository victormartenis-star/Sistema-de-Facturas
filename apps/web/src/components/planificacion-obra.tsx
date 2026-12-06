'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import {
  isPortalRole,
  ROLES_APROBAR_LINEA_BASE,
  ROLES_GENERAR_LINEA_BASE,
  versionLineaBaseSchema,
  type CurvaSDto,
  type ResumenLineaBaseDto,
  type UserRole,
} from '@erp/shared';
import { planificacionApi, formatEur } from '@/lib/api';
import { ApiError, nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { useClaveIntento } from '@/lib/clave-intento';
import { usePermisos } from '@/lib/permisos';
import { eurosCentimos } from '@/lib/importes';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
} from '@/components/ui';

const series = [
  { campo: 'pvLineaBaseCentimos', nombre: 'PV línea base', color: '#1d4ed8' },
  { campo: 'planVigenteCentimos', nombre: 'Plan vigente', color: '#7c3aed' },
  {
    campo: 'avanceCertificadoCentimos',
    nombre: 'Avance certificado',
    color: '#047857',
  },
] as const;
const columnas = [
  ...series,
  {
    campo: 'desviacionPlanCentimos',
    nombre: 'Desviación del plan frente al PV',
  },
  {
    campo: 'desviacionAvanceCentimos',
    nombre: 'Desviación del avance frente al PV',
  },
] as const;

export const planificacionObraQueryKey = (obraId: string) =>
  ['planificacion-obra', obraId] as const;

function CurvaS({ datos }: { datos: CurvaSDto }) {
  const [modo, setModo] = useState<'mensual' | 'acumulado'>('acumulado');
  const puntos = datos.puntos.map((punto) => ({
    mes: punto.mes,
    importes: punto[modo],
  }));

  return (
    <>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-gray-600">Presupuesto programado · línea base</dt>
          <dd className="font-medium">
            {eurosCentimos(datos.lineaBase.presupuestoProgramadoCentimos)}
          </dd>
        </div>
        <div>
          <dt className="text-gray-600">
            Presupuesto sin programar · línea base
          </dt>
          <dd className="font-medium">
            {eurosCentimos(datos.lineaBase.presupuestoSinProgramarCentimos)}
          </dd>
        </div>
        <div>
          <dt className="text-gray-600">
            Presupuesto programado · plan vigente
          </dt>
          <dd className="font-medium">
            {eurosCentimos(datos.planVigente.presupuestoProgramadoCentimos)}
          </dd>
        </div>
        <div>
          <dt className="text-gray-600">
            Presupuesto sin programar · plan vigente
          </dt>
          <dd className="font-medium">
            {eurosCentimos(datos.planVigente.presupuestoSinProgramarCentimos)}
          </dd>
        </div>
      </dl>
      {puntos.length ? (
        <>
          <label className="block w-fit text-sm">
            Importes de Curva S
            <select
              className={fieldCls}
              value={modo}
              onChange={(e) =>
                setModo(e.target.value === 'mensual' ? 'mensual' : 'acumulado')
              }
            >
              <option value="acumulado">Acumulados</option>
              <option value="mensual">Mensuales</option>
            </select>
          </label>
          <div className="h-64" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={puntos} accessibilityLayer={false}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
                <YAxis
                  tickFormatter={formatEur}
                  tick={{ fontSize: 11 }}
                  width={105}
                />
                <Legend />
                {series.map(({ campo, nombre, color }) => (
                  <Line
                    key={campo}
                    dataKey={(p: (typeof puntos)[number]) =>
                      Number(p.importes[campo]) / 100
                    }
                    name={nombre}
                    stroke={color}
                    strokeWidth={2}
                    dot={puntos.length === 1}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm tabular-nums">
              <caption className="sr-only">
                Curva S · importes{' '}
                {modo === 'mensual' ? 'mensuales' : 'acumulados'}
              </caption>
              <thead className="sticky top-0 bg-white text-gray-600">
                <tr>
                  <th scope="col" className="p-2 text-left">
                    Mes
                  </th>
                  {columnas.map(({ campo, nombre }) => (
                    <th
                      key={campo}
                      scope="col"
                      className="min-w-28 p-2 text-right"
                    >
                      {nombre}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {puntos.map(({ mes, importes }) => (
                  <tr key={mes} className="border-t border-gray-100">
                    <th scope="row" className="p-2 text-left font-medium">
                      {mes}
                    </th>
                    {columnas.map(({ campo }) => (
                      <td key={campo} className="p-2 text-right">
                        {eurosCentimos(importes[campo])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="text-sm text-gray-500">
          Sin periodos con planificación o certificación.
        </p>
      )}
    </>
  );
}

export function PlanificacionObra({
  obraId,
  gestionar = false,
}: {
  obraId: string;
  gestionar?: boolean;
}) {
  const { user } = useAuth();
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const qc = useQueryClient();
  const [seleccion, setSeleccion] = useState('');
  const claveGenerar = useClaveIntento(false);
  const clavesAprobar = useRef(new Map<string, string>());
  const rol = user?.role;
  const puedeVer = Boolean(rol && !isPortalRole(rol));
  const puedeGenerar =
    gestionar &&
    can('crear') &&
    !!rol &&
    (ROLES_GENERAR_LINEA_BASE as readonly UserRole[]).includes(rol);
  const puedeAprobar =
    gestionar &&
    can('cambiarEstado') &&
    !!rol &&
    (ROLES_APROBAR_LINEA_BASE as readonly UserRole[]).includes(rol);
  const queryKey = planificacionObraQueryKey(obraId);
  const refrescar = () => qc.invalidateQueries({ queryKey });
  const lineas = useQuery({
    queryKey,
    queryFn: () => planificacionApi.listar(obraId),
    enabled: puedeVer,
  });
  const aprobadas = (lineas.data ?? []).filter(
    (linea) => linea.estado === 'aprobada',
  );
  const borradores = (lineas.data ?? []).filter(
    (linea) => linea.estado === 'borrador',
  );
  const elegida =
    aprobadas.find((linea) => linea.id === seleccion) ?? aprobadas[0];
  const curva = useQuery({
    queryKey: [...queryKey, 'curva-s', elegida?.id],
    queryFn: () => planificacionApi.curvaS(obraId, elegida.id),
    enabled: puedeVer && !!elegida,
  });
  const generar = useMutation({
    mutationFn: () => planificacionApi.generar(obraId, claveGenerar.actual()),
    onSuccess: async () => {
      claveGenerar.renovar();
      await refrescar();
      toast('Borrador de línea base generado');
    },
    onError: (error) => avisarError(error, refrescar),
  });
  const aprobar = useMutation({
    mutationFn: ({
      linea,
      clave,
    }: {
      linea: ResumenLineaBaseDto;
      clave: string;
    }) => planificacionApi.aprobar(obraId, linea.id, linea.version, clave),
    onSuccess: async (linea, intento) => {
      clavesAprobar.current.delete(
        `${intento.linea.id}:${intento.linea.version}`,
      );
      setSeleccion(linea.id);
      await refrescar();
      toast(`Línea base ${linea.numero} aprobada`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 412) void refrescar();
      avisarError(error, refrescar);
    },
  });
  const ocupado = generar.isPending || aprobar.isPending;

  function aprobarBorrador(linea: ResumenLineaBaseDto) {
    if (
      !puedeAprobar ||
      ocupado ||
      linea.estado !== 'borrador' ||
      !versionLineaBaseSchema.safeParse(linea.version).success
    )
      return;
    const intento = `${linea.id}:${linea.version}`;
    const clave = clavesAprobar.current.get(intento) ?? nuevoUuid();
    clavesAprobar.current.set(intento, clave);
    aprobar.mutate({ linea, clave });
  }

  if (!puedeVer) return null;

  return (
    <section
      aria-label="Planificación de obra"
      className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Línea base y Curva S</h2>
        {puedeGenerar && (
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={ocupado}
            onClick={() => {
              if (puedeGenerar && !ocupado) generar.mutate();
            }}
          >
            Generar borrador
          </button>
        )}
      </div>
      {lineas.isLoading && <TableSkeleton rows={2} />}
      {lineas.error && <ErrorBanner message={lineas.error.message} />}
      {gestionar && borradores.length > 0 && (
        <ul
          aria-label="Borradores de línea base"
          className="divide-y divide-gray-100 rounded-lg border border-gray-200"
        >
          {borradores.map((linea) => (
            <li
              key={linea.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <div>
                <strong>Borrador · Versión {linea.numero}</strong>
                <div className="text-gray-600">
                  Presupuesto sin programar:{' '}
                  {eurosCentimos(linea.presupuestoSinProgramarCentimos)}
                </div>
              </div>
              {puedeAprobar && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={
                    ocupado ||
                    !versionLineaBaseSchema.safeParse(linea.version).success
                  }
                  onClick={() => aprobarBorrador(linea)}
                >
                  Aprobar versión {linea.numero}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {elegida ? (
        <>
          <label className="block w-fit text-sm">
            Línea base aprobada
            <select
              className={fieldCls}
              value={elegida.id}
              onChange={(e) => setSeleccion(e.target.value)}
            >
              {aprobadas.map((linea) => (
                <option key={linea.id} value={linea.id}>
                  Versión {linea.numero}
                </option>
              ))}
            </select>
          </label>
          {curva.isLoading && <TableSkeleton rows={2} />}
          {curva.error && <ErrorBanner message={curva.error.message} />}
          {curva.data && <CurvaS datos={curva.data} />}
        </>
      ) : (
        lineas.isSuccess && (
          <p className="text-sm text-gray-500">
            Aún no hay líneas base aprobadas.
          </p>
        )
      )}
    </section>
  );
}
