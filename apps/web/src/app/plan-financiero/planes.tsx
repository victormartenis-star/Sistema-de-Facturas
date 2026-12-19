'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { EstadoPlan } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { planFinancieroApi } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import {
  ESTADO_PLAN,
  NOMBRE_ESCENARIO,
  NOMBRE_TIPO_PLAN,
} from '@/lib/plan-financiero';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Selector } from '../vinculadas/comunes';
import { ModalPlan, textoMesesCaja, type Props69 } from './comunes';

const ESTADOS = Object.fromEntries(
  Object.entries(ESTADO_PLAN).map(([k, v]) => [k, v.texto]),
) as Record<EstadoPlan, string>;

export function Planes({
  usuario,
  onAbrir,
}: Props69 & { onAbrir: (id: string) => void }) {
  const { can } = usePermisos();
  const [estado, setEstado] = useState<EstadoPlan | ''>('');
  const [creando, setCreando] = useState(false);
  const q = useQuery({
    queryKey: ['fase69', 'planes', usuario.companyId, usuario.id, estado],
    queryFn: () => planFinancieroApi.planes(estado ? { estado } : {}),
    retry: false,
  });
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Selector
            etiqueta="Estado"
            valor={estado}
            onCambio={setEstado}
            opciones={ESTADOS}
            vacio="Todos"
          />
        </div>
        {can('crear', 'plan_financiero') && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setCreando(true)}
          >
            Nuevo plan
          </button>
        )}
      </div>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Planes financieros"
          columnas={[
            'Código',
            'Tipo',
            'Escenario',
            'Desde',
            'Meses',
            'Estado',
            'Resultado',
            'Caja final',
            'Meses de caja',
            '',
          ]}
        >
          {q.data.map((p) => (
            <tr key={p.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {p.code}
                <span className="block text-xs font-normal text-slate-500">
                  {p.name}
                </span>
              </th>
              <td className={celda}>{NOMBRE_TIPO_PLAN[p.kind]}</td>
              <td className={celda}>{NOMBRE_ESCENARIO[p.scenario]}</td>
              <td className={celda}>{p.startMonth}</td>
              <td className={cifra}>{p.months}</td>
              <td className={celda}>
                <Etiqueta {...ESTADO_PLAN[p.status]} />
              </td>
              <td className={cifra}>{importe68(p.resumen?.resultado)}</td>
              <td className={cifra}>{importe68(p.resumen?.cajaFinal)}</td>
              <td className={cifra}>
                {p.resumen ? textoMesesCaja(p.resumen) : '—'}
              </td>
              <td className={celda}>
                <button
                  type="button"
                  className={btnGhostCls}
                  aria-label={`Abrir ${p.code}`}
                  onClick={() => onAbrir(p.id)}
                >
                  Abrir
                </button>
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={10} texto="Todavía no hay planes." />
          )}
        </Tabla>
      )}
      {creando && <ModalPlan onCerrar={() => setCreando(false)} />}
    </>
  );
}
