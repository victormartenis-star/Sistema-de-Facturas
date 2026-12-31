'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ejercicio62Schema,
  periodosDelEjercicio,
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
import { fiscalApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { resumenReferencias } from '@/lib/fiscal';
import { SEVERIDADES } from '@/lib/resultado';
import { AvisoError } from './comunes';
import { ControlFiscal } from './control';
import { LibrosIva } from './libros';
import { Modelos } from './modelos';
import { RegimenYCalendario } from './regimen';
import { Retenciones } from './retenciones';

const VISTAS = {
  modelos: 'Modelos',
  libros: 'Libros de IVA',
  retenciones: 'Retenciones de IRPF',
  control: 'SII y conciliación',
  regimen: 'Régimen y calendario',
};
type Vista = keyof typeof VISTAS;

export default function FiscalPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return <p role="alert">No tienes permiso para consultar la fiscalidad.</p>;
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [texto, setTexto] = useState(() => String(new Date().getFullYear()));
  const [vista, setVista] = useState<Vista>('modelos');
  const r = ejercicio62Schema.safeParse(texto);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Fiscalidad"
        subtitle="IVA, SII, retenciones y modelos. El ERP prepara y anota; la presentación en la AEAT se hace fuera."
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
        <nav aria-label="Apartados fiscales" className="flex flex-wrap gap-1">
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
  const regimen = useQuery({
    queryKey: ['fiscal', 'regimen', usuarioId, ejercicio],
    queryFn: () => fiscalApi.regimen(ejercicio),
    retry: false,
  });
  const actual = regimen.data;
  const periodos = periodosDelEjercicio(
    ejercicio,
    actual?.periodicidadIva ?? 'trimestral',
  );
  return (
    <>
      <Alertas ejercicio={ejercicio} usuarioId={usuarioId} />
      <AvisoError error={regimen.error} />
      {regimen.isLoading && <TableSkeleton rows={4} />}
      {vista === 'modelos' &&
        (actual ? (
          <Modelos regimen={actual} usuarioId={usuarioId} />
        ) : (
          actual === null && (
            <p role="status">
              Confirma antes el régimen del ejercicio en «Régimen y calendario».
            </p>
          )
        ))}
      {actual !== undefined && vista === 'libros' && (
        <LibrosIva
          key={periodos[0]}
          periodos={periodos}
          usuarioId={usuarioId}
        />
      )}
      {vista === 'retenciones' && (
        <Retenciones ejercicio={ejercicio} usuarioId={usuarioId} />
      )}
      {actual !== undefined && vista === 'control' && (
        <ControlFiscal
          key={periodos[0]}
          periodos={periodos}
          conSii={actual?.sii ?? false}
          usuarioId={usuarioId}
        />
      )}
      {actual !== undefined && vista === 'regimen' && (
        <RegimenYCalendario
          key={actual?.version ?? 0}
          ejercicio={ejercicio}
          actual={actual}
          usuarioId={usuarioId}
        />
      )}
    </>
  );
}

function Alertas({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const alertas = useQuery({
    queryKey: ['fiscal', 'alertas', usuarioId, ejercicio],
    queryFn: () => fiscalApi.alertas(ejercicio),
    retry: false,
  });
  return (
    <section
      aria-label="Alertas fiscales"
      className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
    >
      <h2 className="font-semibold">Alertas fiscales</h2>
      <AvisoError error={alertas.error} />
      {alertas.data?.alertas.map((a) => (
        <p key={a.codigo} data-testid={`alerta-${a.codigo}`}>
          <span
            className={`mr-2 rounded px-1.5 py-0.5 text-xs ${SEVERIDADES[a.severidad].clase}`}
          >
            {SEVERIDADES[a.severidad].texto}
          </span>
          {a.detalle}
          {a.referencias.length > 0 && (
            <span className="text-slate-600">: {resumenReferencias(a)}</span>
          )}
        </p>
      ))}
      {alertas.data?.alertas.length === 0 && (
        <p className="text-slate-600">Sin alertas en este ejercicio.</p>
      )}
    </section>
  );
}
