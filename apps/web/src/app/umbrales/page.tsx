'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ejercicio63Schema,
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
} from '@/components/ui';
import { cumplimientoLegalApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { resumenReferencias } from '@/lib/fiscal';
import { SEVERIDADES } from '@/lib/resultado';
import { AvisoError } from '../fiscal/comunes';
import { Calendario } from './calendario';
import { Catalogo } from './catalogo';
import { Cifras } from './cifras';
import { Situacion } from './situacion';

const VISTAS = {
  situacion: 'Umbrales',
  cifras: 'Cifras y evaluación',
  calendario: 'Calendario societario',
  catalogo: 'Límites',
};
type Vista = keyof typeof VISTAS;

export default function UmbralesPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">
        No tienes permiso para consultar los umbrales legales ni el calendario
        societario.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [texto, setTexto] = useState(() => String(new Date().getFullYear()));
  const [vista, setVista] = useState<Vista>('situacion');
  const r = ejercicio63Schema.safeParse(texto);
  const p = { ejercicio: r.data ?? 0, usuario };
  return (
    <div className="space-y-5">
      <PageHeader
        title="Umbrales y calendario legal"
        subtitle="Qué obligaciones cambian con el tamaño de la empresa y qué plazos societarios quedan. Los límites, las normas y los plazos los carga administración y los valida la asesoría."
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
          aria-label="Apartados de cumplimiento"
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
        <div key={r.data} className="space-y-5">
          <Alertas {...p} />
          {vista === 'situacion' && <Situacion {...p} />}
          {vista === 'cifras' && <Cifras {...p} />}
          {vista === 'calendario' && <Calendario {...p} />}
          {vista === 'catalogo' && <Catalogo {...p} />}
        </div>
      ) : (
        <p role="status">Indica un ejercicio entre 2000 y 2099.</p>
      )}
    </div>
  );
}

function Alertas({
  ejercicio,
  usuario,
}: {
  ejercicio: number;
  usuario: UserDto;
}) {
  const q = useQuery({
    queryKey: ['umbrales', 'alertas', usuario.id, ejercicio],
    queryFn: () => cumplimientoLegalApi.alertas(ejercicio),
    retry: false,
  });
  return (
    <section
      aria-label="Alertas de cumplimiento"
      className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
    >
      <h2 className="font-semibold">Alertas de cumplimiento</h2>
      <AvisoError error={q.error} />
      {q.data?.alertas.map((a) => (
        <p key={a.codigo} data-testid={`alerta-${a.codigo}`}>
          <span
            className={`mr-2 rounded px-1.5 py-0.5 text-xs ${SEVERIDADES[a.severidad].clase}`}
          >
            {SEVERIDADES[a.severidad].texto}
          </span>
          {a.detalle}
          <span className="text-slate-600">: {resumenReferencias(a)}</span>
        </p>
      ))}
      {q.data?.alertas.length === 0 && (
        <p className="text-slate-600">Sin alertas.</p>
      )}
    </section>
  );
}
