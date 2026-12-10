'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CO_PA_DIMENSIONES,
  coPaPeriodoSchema,
  ROLES_INTERNOS,
  tieneRol,
  type CuboCoPaDto,
  type DimensionCoPa,
} from '@erp/shared';
import { coPaApi, controlAnaliticoApi, projectsApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { eurosCoPa } from '@/lib/co-pa';
import { textoDeError } from '@/lib/errores';
import { usePermisos } from '@/lib/permisos';
import { puedeGestionarDinero } from '@/lib/subcontratas';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnPrimaryCls,
  EmptyState,
  ErrorBanner,
  fieldCls,
  labelCls,
  PageHeader,
  TableSkeleton,
} from '@/components/ui';
import { IconPercent } from '@/components/icons';
import { PanelAbc } from './abc-panel';

const etiquetas: Record<DimensionCoPa, string> = {
  sociedad: 'Sociedad',
  obra: 'Obra',
  capitulo: 'Capítulo',
  partida: 'Partida',
  tipoContrato: 'Tipo de contrato',
  cliente: 'Cliente o promotor',
  centroCoste: 'Centro de coste',
};
const cortes = [
  ['previsto', 'Previsto'],
  ['curso', 'En curso'],
  ['realizado', 'Realizado'],
  ['caja', 'Caja sin IVA'],
] as const;

function TablaCubo({
  cubo,
  nombres,
}: {
  cubo: CuboCoPaDto;
  nombres: ReadonlyMap<string, string>;
}) {
  if (!cubo.filas.length)
    return (
      <EmptyState
        icon={<IconPercent size={24} />}
        title="Sin datos para esta selección"
      />
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-left text-xs text-gray-600">
          <tr>
            {cubo.por.map((d) => (
              <th className="px-3 py-2" key={d}>
                {etiquetas[d]}
              </th>
            ))}
            {cortes.map(([c, label]) => (
              <th className="px-3 py-2 text-right" key={c}>
                {label}
              </th>
            ))}
            <th className="px-3 py-2 text-right">Saldo WIP</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {cubo.filas.map((f) => (
            <tr key={JSON.stringify(f.dimensiones)}>
              {cubo.por.map((d) => {
                const valor = f.dimensiones[d];
                return (
                  <td className="px-3 py-2" key={d} title={valor ?? undefined}>
                    {valor && (nombres.get(valor) ?? valor)}
                    {!valor && 'Sin asignar'}
                  </td>
                );
              })}
              {cortes.map(([c]) => (
                <td
                  className="whitespace-nowrap px-3 py-2 text-right tabular-nums"
                  key={c}
                >
                  <span className="font-medium">{eurosCoPa(f[c].margen)}</span>
                  <span className="block text-xs text-gray-600">
                    Ingresos {eurosCoPa(f[c].ingresos)} · Costes{' '}
                    {eurosCoPa(f[c].costes)}
                  </span>
                </td>
              ))}
              <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                {eurosCoPa(f.curso.wip)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CoPaPage() {
  const { user } = useAuth();
  const { can } = usePermisos();
  const finanzas = puedeGestionarDinero(user?.role);
  const puedeLeer = tieneRol(user?.role, ROLES_INTERNOS);
  const puedeConciliar = finanzas && can('crear');
  const toast = useToast();
  const avisar = useAvisarError();
  const [periodo, setPeriodo] = useState(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [obraId, setObraId] = useState('');
  const [por, setPor] = useState<DimensionCoPa[]>(['obra']);
  const [clave, setClave] = useState(nuevoUuid);
  const periodoValido = coPaPeriodoSchema.safeParse(periodo).success;

  const obras = useQuery({
    queryKey: ['co-pa', 'obras'],
    queryFn: () => projectsApi.list('', ''),
    enabled: puedeLeer,
  });
  const centros = useQuery({
    queryKey: ['co-pa', 'centros'],
    queryFn: controlAnaliticoApi.centros,
    enabled: finanzas,
  });
  const cubo = useQuery({
    queryKey: ['co-pa', 'cubo', periodo, obraId, por],
    queryFn: () => coPaApi.cubo({ periodo, obraId: obraId || undefined, por }),
    enabled: puedeLeer && periodoValido,
  });
  const conciliar = useMutation({
    mutationFn: (mes: string) => coPaApi.conciliar(mes, clave),
    onSuccess: () => {
      setClave(nuevoUuid());
      toast('Conciliación guardada');
    },
    onError: (e) => avisar(e),
  });
  const resultado =
    conciliar.data?.period === periodo ? conciliar.data.result : undefined;
  const nombres = new Map([
    ...(obras.data ?? []).map((o) => [o.id, `${o.code} · ${o.name}`] as const),
    ...(centros.data ?? []).map(
      (c) => [c.id, `${c.codigo} · ${c.nombre}`] as const,
    ),
  ]);

  if (!puedeLeer)
    return (
      <ErrorBanner message="Tu perfil no tiene acceso a rentabilidad y reparto ABC." />
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rentabilidad y reparto ABC"
        subtitle="Márgenes por obra y conciliación WIP–PyG"
      />
      <section aria-label="Cubo de margen" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className={labelCls}>Período</span>
            <input
              type="month"
              className={fieldCls}
              value={periodo}
              disabled={conciliar.isPending}
              onChange={(e) => setPeriodo(e.target.value)}
            />
          </label>
          <label>
            <span className={labelCls}>Obra</span>
            <select
              className={fieldCls}
              value={obraId}
              onChange={(e) => setObraId(e.target.value)}
            >
              <option value="">Todas las accesibles</option>
              {(obras.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            <legend className={labelCls}>Agrupar por</legend>
            {CO_PA_DIMENSIONES.map((d) => (
              <label key={d} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={por.includes(d)}
                  disabled={por.length === 1 && por[0] === d}
                  onChange={(e) =>
                    setPor(
                      e.target.checked
                        ? [...por, d]
                        : por.filter((x) => x !== d),
                    )
                  }
                />
                {etiquetas[d]}
              </label>
            ))}
          </fieldset>
        </div>
        {cubo.isLoading && <TableSkeleton rows={3} />}
        {cubo.isError && <ErrorBanner message={textoDeError(cubo.error)} />}
        {periodoValido && cubo.data && (
          <TablaCubo cubo={cubo.data} nombres={nombres} />
        )}
      </section>

      {periodoValido && (
        <PanelAbc
          key={periodo}
          periodo={periodo}
          finanzas={finanzas}
          obras={obras.data ?? []}
          centros={centros.data ?? []}
        />
      )}

      {finanzas && (
        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="font-semibold">Conciliación WIP–PyG</h2>
          {puedeConciliar && (
            <button
              className={btnPrimaryCls}
              type="button"
              disabled={!periodoValido || conciliar.isPending}
              onClick={() => {
                if (puedeConciliar && periodoValido && !conciliar.isPending)
                  conciliar.mutate(periodo);
              }}
            >
              Registrar conciliación
            </button>
          )}
          {resultado && (
            <div className="space-y-2">
              <p
                role="status"
                className={resultado.cuadra ? 'text-green-700' : 'text-red-700'}
              >
                {resultado.cuadra
                  ? 'Conciliación sin diferencias'
                  : 'Conciliación con diferencias'}
              </p>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {(
                  [
                    ['WIP inicial', resultado.wipInicial],
                    ['WIP final', resultado.wipFinal],
                    ['WIP en mayor', resultado.wipMayor],
                    ['WIP en PyG', resultado.wipEnPyg],
                    ['Grupo 6', resultado.grupo6],
                    ['Grupo 7', resultado.grupo7],
                    ['Margen esperado', resultado.esperado],
                    ['Resultado PyG', resultado.resultadoPyg],
                    ['Diferencia de ingresos', resultado.diferencias.ingresos],
                    ['Diferencia de costes', resultado.diferencias.costes],
                    [
                      'Diferencia de variación WIP',
                      resultado.diferencias.variacionWip,
                    ],
                    ['Diferencia de saldo WIP', resultado.diferencias.saldoWip],
                    ['Diferencia de margen', resultado.diferencias.margen],
                  ] as const
                ).map(([label, valor]) => (
                  <div key={label}>
                    <dt className="text-gray-600">{label}</dt>
                    <dd className="font-medium tabular-nums">
                      {eurosCoPa(valor)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
