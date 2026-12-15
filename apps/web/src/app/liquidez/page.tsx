'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { UserDto } from '@erp/shared';
import {
  inputCls,
  labelCls,
  PageHeader,
  selectCls,
  TableSkeleton,
} from '@/components/ui';
import {
  analisisFinancieroApi,
  contactsApi,
  controlAnaliticoApi,
  liquidezApi,
  projectsApi,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { refSoporte } from '@/lib/api-error';
import { textoDeError } from '@/lib/errores';
import {
  accesoLiquidez,
  consultaLiquidez,
  type FiltrosLiquidez,
} from '@/lib/liquidez';
import { PanelLiquidez, PanelMorosidad, PanelPlazos } from './paneles';
import { ProntoPago } from './pronto-pago';

const VISTAS = {
  liquidez: 'Liquidez',
  plazos: 'PMC y PMP',
  morosidad: 'Morosidad',
  ofertas: 'Pronto pago',
};
type Vista = keyof typeof VISTAS;
const selector = `${selectCls} block w-full min-w-0 disabled:bg-slate-50`;
const campo = `${inputCls} w-full min-w-0`;

function iniciales(): FiltrosLiquidez {
  const hoy = new Date();
  const dos = (n: number) => String(n).padStart(2, '0');
  const ejercicio = String(hoy.getFullYear());
  return {
    ejercicio,
    fecha: `${ejercicio}-${dos(hoy.getMonth() + 1)}-${dos(hoy.getDate())}`,
    obra: '',
    centro: '',
    terceroId: '',
    metodo: 'transaccional',
  };
}

export default function LiquidezPage() {
  const { user } = useAuth();
  if (!user || !accesoLiquidez(user.role).plazos) {
    return (
      <p role="alert">No tienes permiso para consultar liquidez y morosidad.</p>
    );
  }
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const acceso = accesoLiquidez(usuario.role);
  const [f, setFiltros] = useState(iniciales);
  const [pagina, setPagina] = useState(1);
  const [vista, setVista] = useState<Vista>(
    acceso.empresa ? 'liquidez' : 'plazos',
  );
  const ambito = ['liquidez', usuario.companyId, usuario.id, usuario.role];
  const { q, aviso } = consultaLiquidez(f, acceso, pagina);
  const obras = useQuery({
    queryKey: [...ambito, 'obras'],
    queryFn: () => projectsApi.list('', ''),
    retry: false,
  });
  const terceros = useQuery({
    queryKey: [...ambito, 'terceros'],
    queryFn: () => contactsApi.list('', ''),
    retry: false,
  });
  // El catálogo de centros es de administración. Para obra se usan los que
  // tienen coste en la obra elegida, igual que en la comparativa.
  const centros = useQuery({
    queryKey: [
      ...ambito,
      'centros',
      acceso.porObra ? [f.obra, q?.fecha.slice(0, 7)] : null,
    ],
    enabled: !acceso.porObra || (!!f.obra && !!q),
    retry: false,
    queryFn: async () => {
      if (!acceso.porObra) {
        const lista = await controlAnaliticoApi.centros();
        return lista.map((c) => ({
          id: c.id,
          nombre: `${c.codigo} · ${c.nombre}`,
        }));
      }
      if (!q) return [];
      const r = await analisisFinancieroApi.yoy({
        ejercicio: q.ejercicio,
        mes: Number(q.fecha.slice(5, 7)),
        agrupacion: 'centro',
        obra: f.obra,
      });
      return r.series.map((s) => ({ id: s.clave, nombre: s.nombre }));
    },
  });
  // Un saldo a fecha no admite intervalo, método ni página.
  const corte = q && {
    ejercicio: q.ejercicio,
    fecha: q.fecha,
    obra: q.obra,
    centro: q.centro,
    terceroId: q.terceroId,
  };
  const intervalo = q &&
    corte && {
      ...corte,
      desde: q.desde,
      pagina: q.pagina,
      limite: q.limite,
    };
  const ratios = useQuery({
    queryKey: [...ambito, 'ratios', corte],
    queryFn: () => liquidezApi.ratios(corte!),
    enabled: !!corte && acceso.empresa && vista === 'liquidez',
    retry: false,
  });
  const plazos = useQuery({
    queryKey: [...ambito, 'plazos', q],
    queryFn: () => liquidezApi.ciclo(q!),
    enabled: !!q && vista === 'plazos',
    retry: false,
  });
  const morosidad = useQuery({
    queryKey: [...ambito, 'morosidad', intervalo],
    queryFn: () => liquidezApi.morosidad(intervalo!),
    enabled: !!intervalo && vista === 'morosidad',
    retry: false,
  });

  function cambiar(cambio: Partial<FiltrosLiquidez>) {
    setPagina(1);
    setFiltros((prev) => ({ ...prev, ...cambio }));
  }
  const informe = { liquidez: ratios, plazos, morosidad, ofertas: null }[vista];
  const error =
    informe?.error ?? obras.error ?? terceros.error ?? centros.error;
  const vistas = (Object.keys(VISTAS) as Vista[]).filter(
    (v) => acceso.empresa || v === 'plazos' || v === 'morosidad',
  );
  return (
    <>
      <PageHeader title="Liquidez y morosidad">
        <div
          role="group"
          aria-label="Vista"
          className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
        >
          {vistas.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === vista}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition ${v === vista ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              onClick={() => {
                setPagina(1);
                setVista(v);
              }}
            >
              {VISTAS[v]}
            </button>
          ))}
        </div>
      </PageHeader>
      <section
        aria-label="Filtros de liquidez"
        className="mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-3"
      >
        <label className="min-w-0">
          <span className={labelCls}>Ejercicio</span>
          <input
            inputMode="numeric"
            maxLength={4}
            className={campo}
            value={f.ejercicio}
            onChange={(e) => {
              const ejercicio = e.target.value;
              // Otro ejercicio empieza sin fecha, es decir, a 31 de diciembre.
              cambiar({
                ejercicio,
                fecha: f.fecha.startsWith(`${ejercicio}-`) ? f.fecha : '',
              });
            }}
          />
        </label>
        <label className="min-w-0">
          <span className={labelCls}>Fecha de corte</span>
          <input
            type="date"
            className={campo}
            value={f.fecha}
            onChange={(e) =>
              cambiar({
                fecha: e.target.value,
                ejercicio: e.target.value.slice(0, 4) || f.ejercicio,
              })
            }
          />
        </label>
        <label className="min-w-0">
          <span className={labelCls}>Tercero</span>
          <select
            className={selector}
            value={f.terceroId}
            onChange={(e) => cambiar({ terceroId: e.target.value })}
          >
            <option value="">Todos los terceros</option>
            {terceros.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.legalName}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className={labelCls}>Obra</span>
          <select
            className={selector}
            value={f.obra}
            onChange={(e) => cambiar({ obra: e.target.value, centro: '' })}
          >
            <option value="">
              {acceso.porObra ? 'Selecciona una obra' : 'Todas las obras'}
            </option>
            {obras.data?.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className={labelCls}>Centro de coste</span>
          <select
            className={selector}
            value={f.centro}
            disabled={!centros.data?.length}
            onChange={(e) =>
              cambiar({
                centro: e.target.value,
                obra: acceso.porObra ? f.obra : '',
              })
            }
          >
            <option value="">Todos los centros</option>
            {centros.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
        </label>
        {vista === 'plazos' && (
          <label className="min-w-0">
            <span className={labelCls}>Método</span>
            <select
              className={selector}
              value={f.metodo}
              onChange={(e) =>
                cambiar({ metodo: e.target.value as FiltrosLiquidez['metodo'] })
              }
            >
              <option value="transaccional">Factura a factura</option>
              <option value="saldos">Por saldos sin IVA</option>
            </select>
          </label>
        )}
      </section>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {textoDeError(error)} {refSoporte(error)}
        </p>
      )}
      {aviso && (
        <p
          role="status"
          className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
        >
          {aviso}
        </p>
      )}
      {q && informe?.isLoading && <TableSkeleton rows={4} />}
      {q && vista === 'liquidez' && !ratios.error && ratios.data && (
        <PanelLiquidez d={ratios.data} />
      )}
      {q && vista === 'plazos' && !plazos.error && plazos.data && (
        <PanelPlazos d={plazos.data} pagina={setPagina} />
      )}
      {q && vista === 'morosidad' && !morosidad.error && morosidad.data && (
        <PanelMorosidad d={morosidad.data} pagina={setPagina} />
      )}
      {q && vista === 'ofertas' && (
        <ProntoPago q={q} usuarioId={usuario.id} ambito={ambito} />
      )}
    </>
  );
}
