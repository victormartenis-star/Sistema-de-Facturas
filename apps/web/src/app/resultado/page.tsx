'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  periodo56QuerySchema,
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type EbitdaDto,
  type Periodo56Query,
  type UmbralDto,
  type UserDto,
} from '@erp/shared';
import { AlertasCierre } from '@/components/alertas-cierre';
import { KpiCard } from '@/components/kpi-card';
import {
  inputCls,
  labelCls,
  PageHeader,
  selectCls,
  TableSkeleton,
} from '@/components/ui';
import { resultadoApi } from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { textoDeError } from '@/lib/errores';
import { pctBps } from '@/lib/importes';
import { importe } from '@/lib/liquidez';
import { CONCEPTOS, PUENTE } from '@/lib/resultado';
import { Tabla } from '../liquidez/paneles';
import { AjustesEbitda } from './ajustes';

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export default function ResultadoPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return (
      <p role="alert">
        No tienes permiso para consultar el resultado recurrente.
      </p>
    );
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [ejercicio, setEjercicio] = useState(() =>
    String(new Date().getFullYear()),
  );
  const [mes, setMes] = useState(() => String(new Date().getMonth() + 1));
  const r = periodo56QuerySchema.safeParse({ ejercicio, mes });
  return (
    <div className="space-y-5">
      <PageHeader
        title="Resultado recurrente"
        subtitle="EBITDA recurrente, umbral de rentabilidad y ajustes ligados a su apunte."
      />
      <div className="grid gap-3 sm:grid-cols-4">
        <label>
          <span className={labelCls}>Ejercicio</span>
          <input
            type="number"
            min={2000}
            max={2100}
            className={`${inputCls} w-full`}
            value={ejercicio}
            onChange={(e) => setEjercicio(e.target.value)}
          />
        </label>
        <label>
          <span className={labelCls}>Mes</span>
          <select
            className={`${selectCls} w-full`}
            value={mes}
            onChange={(e) => setMes(e.target.value)}
          >
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      {r.success ? (
        <Informe
          key={`${r.data.ejercicio}-${r.data.mes}`}
          q={r.data}
          usuarioId={usuario.id}
        />
      ) : (
        <p role="status">Indica un ejercicio entre 2000 y 2100.</p>
      )}
    </div>
  );
}

function Informe({ q, usuarioId }: { q: Periodo56Query; usuarioId: string }) {
  const ebitda = useQuery({
    queryKey: ['cierre', 'ebitda', usuarioId, q],
    queryFn: () => resultadoApi.ebitda(q),
    retry: false,
  });
  const umbral = useQuery({
    queryKey: ['cierre', 'umbral', usuarioId, q],
    queryFn: () => resultadoApi.umbral(q),
    retry: false,
  });
  const error = ebitda.error ?? umbral.error;
  return (
    <>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {textoDeError(error)} {refSoporte(error)}
        </p>
      )}
      <AlertasCierre ejercicio={q.ejercicio} mes={q.mes} />
      {ebitda.isLoading && <TableSkeleton rows={6} />}
      {ebitda.data && <Puente e={ebitda.data} />}
      {umbral.data && <Umbral u={umbral.data} />}
      {ebitda.data && (
        <AjustesEbitda
          q={q}
          usuarioId={usuarioId}
          cerrado={ebitda.data.devengo.periodoCerrado}
        />
      )}
    </>
  );
}

function Puente({ e }: { e: EbitdaDto }) {
  const d = e.devengo;
  const ver = (c: string | null) => importe(c, e.moneda);
  const cifra = 'px-3 py-2.5 text-right whitespace-nowrap tabular-nums';
  return (
    <>
      {d.estado === 'devengado' ? (
        <p role="status" className="text-sm text-emerald-800">
          Resultado devengado: no faltan amortización, seguros, pagas ni
          impuesto.
        </p>
      ) : (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <p className="font-semibold">Resultado no devengado</p>
          {d.pendientes.length > 0 && (
            <p>
              Falta contabilizar:{' '}
              {d.pendientes
                .map(
                  (x) => `${CONCEPTOS[x.concepto]} ${ver(x.importeCentimos)}`,
                )
                .join(' · ')}
            </p>
          )}
          {d.faltanParametros.length > 0 && (
            <p>
              Faltan parámetros para:{' '}
              {d.faltanParametros.map((c) => CONCEPTOS[c]).join(', ')}
            </p>
          )}
          <p>
            Resultado acumulado con los devengos estimados:{' '}
            {d.resultadoAjustadoEstimadoCentimos === null
              ? 'sin base para estimarlo'
              : ver(d.resultadoAjustadoEstimadoCentimos)}
          </p>
        </div>
      )}
      <Tabla
        nombre="Puente al EBITDA recurrente"
        columnas={['Concepto', 'Mes', 'Acumulado']}
      >
        {PUENTE.map(([clave, texto, total]) => (
          <tr key={clave} className={total ? 'font-semibold' : undefined}>
            <th
              scope="row"
              className={`px-3 py-2.5 text-left ${total ? 'font-semibold' : 'font-normal'}`}
            >
              {texto}
            </th>
            <td className={cifra}>{ver(e.delMes[clave])}</td>
            <td className={cifra}>{ver(e.acumulado[clave])}</td>
          </tr>
        ))}
      </Tabla>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          etiqueta="Margen recurrente acumulado"
          valor={pctBps(e.acumulado.margenRecurrenteBps)}
          detalle={`Ventas ${ver(e.acumulado.ventasCentimos)}`}
        />
        <KpiCard
          etiqueta="Resultado contable acumulado"
          valor={ver(e.acumulado.resultadoCentimos)}
        />
        <KpiCard
          etiqueta="Caja generada"
          valor={ver(e.acumulado.calidad.cajaGeneradaCentimos)}
        />
        <KpiCard
          etiqueta="Conversión en caja"
          valor={pctBps(e.acumulado.calidad.conversionCajaBps)}
          detalle="Caja generada sobre EBITDA recurrente"
        />
      </div>
    </>
  );
}

function Umbral({ u }: { u: UmbralDto }) {
  const ver = (c: string | null) => importe(c, u.moneda);
  return (
    <section aria-label="Umbral de rentabilidad" className="space-y-3">
      <h2 className="font-semibold">Umbral de rentabilidad acumulado</h2>
      {u.cobertura === 'parcial' && (
        <p role="status" className="text-sm text-amber-800">
          Sin umbral: faltan por clasificar como fijas o variables las cuentas{' '}
          {u.sinClasificar.join(', ')}.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard etiqueta="Umbral" valor={ver(u.umbralCentimos)} />
        <KpiCard
          etiqueta="Margen de seguridad"
          valor={pctBps(u.margenSeguridadBps)}
        />
        <KpiCard
          etiqueta="Margen de contribución"
          valor={ver(u.margenContribucionCentimos)}
          detalle={pctBps(u.margenContribucionBps)}
        />
        <KpiCard
          etiqueta="Costes fijos"
          valor={ver(u.costesFijosCentimos)}
          detalle={`Variables ${ver(u.costesVariablesCentimos)}`}
        />
      </div>
    </section>
  );
}
