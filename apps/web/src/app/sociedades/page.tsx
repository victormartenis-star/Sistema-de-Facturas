'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ejercicio57Schema,
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type UserDto,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  labelCls,
  PageHeader,
  TableSkeleton,
} from '@/components/ui';
import { sociedadesApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AvisoError } from '../fiscal/comunes';
import { Conciliacion, Simulador } from './analisis';
import { Ajustes, Reservas } from './datos';
import { EstadoYAvisos } from './estado';
import { Modelo200, PagosFraccionados } from './modelos';
import { Parametros } from './parametros';

const VISTAS = {
  m200: 'Modelo 200',
  m202: 'Pagos fraccionados (202)',
  ajustes: 'Ajustes',
  reservas: 'Reservas y créditos',
  conciliacion: 'Conciliación',
  simulador: 'Simulador',
  parametros: 'Parámetros',
};
type Vista = keyof typeof VISTAS;

export default function SociedadesPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">
        No tienes permiso para consultar el Impuesto sobre Sociedades.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [texto, setTexto] = useState(() => String(new Date().getFullYear()));
  const [vista, setVista] = useState<Vista>('m200');
  const r = ejercicio57Schema.safeParse(texto);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Impuesto sobre Sociedades"
        subtitle="Base, cuota y modelos 200 y 202. El ERP calcula, contabiliza y anota; la presentación en la AEAT se hace fuera."
      />
      <div className="flex flex-wrap items-end gap-3">
        <label>
          <span className={labelCls}>Ejercicio</span>
          <input
            type="number"
            min={2000}
            max={2099}
            className={inputCls}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
        </label>
        <nav
          aria-label="Apartados del impuesto"
          className="flex flex-wrap gap-1"
        >
          {(Object.keys(VISTAS) as Vista[]).map((v) => (
            <button
              key={v}
              type="button"
              aria-current={v === vista ? 'page' : undefined}
              className={v === vista ? btnPrimaryCls : btnGhostCls}
              onClick={() => setVista(v)}
            >
              {VISTAS[v]}
            </button>
          ))}
        </nav>
      </div>
      {r.success ? (
        <Ejercicio
          key={r.data}
          ejercicio={r.data}
          vista={vista}
          usuarioId={usuario.id}
        />
      ) : (
        <p role="status">Indica un ejercicio entre 2000 y 2099.</p>
      )}
    </div>
  );
}

function Ejercicio({
  ejercicio,
  vista,
  usuarioId,
}: {
  ejercicio: number;
  vista: Vista;
  usuarioId: string;
}) {
  const parametros = useQuery({
    queryKey: ['sociedades', 'parametros', usuarioId, ejercicio],
    queryFn: () => sociedadesApi.parametros(ejercicio),
    retry: false,
  });
  const actual = parametros.data;
  const p = { ejercicio, usuarioId };
  return (
    <>
      <EstadoYAvisos {...p} />
      <AvisoError error={parametros.error} />
      {parametros.isLoading && <TableSkeleton rows={4} />}
      {vista === 'ajustes' && <Ajustes {...p} />}
      {vista === 'reservas' && <Reservas usuarioId={usuarioId} />}
      {vista === 'parametros' && actual !== undefined && (
        <Parametros
          key={actual?.version ?? 0}
          ejercicio={ejercicio}
          actual={actual}
        />
      )}
      {/* Los cálculos no existen sin tipos ni límites confirmados. */}
      {['m200', 'm202', 'conciliacion', 'simulador'].includes(vista) &&
        (actual ? (
          <>
            {vista === 'm200' && <Modelo200 {...p} />}
            {vista === 'm202' && <PagosFraccionados {...p} />}
            {vista === 'conciliacion' && <Conciliacion {...p} />}
            {vista === 'simulador' && <Simulador ejercicio={ejercicio} />}
          </>
        ) : (
          actual === null && (
            <p role="status">
              Fija antes los parámetros del ejercicio en «Parámetros».
            </p>
          )
        ))}
    </>
  );
}
