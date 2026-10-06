'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { MANT_EDIFICIO_ORIGEN_LABELS, todayIso } from '@erp/shared';
import { mantenimientoApi } from '@/lib/api';
import { IconCheck, IconX } from '@/components/icons';
import {
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  fieldCls,
} from '@/components/ui';

const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Error inesperado';
const eur = (n: number) =>
  n.toLocaleString('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  });
const pct = (n: number | null) => (n === null ? '—' : `${n} %`);

function Kpi({
  label,
  value,
  hint,
  alerta = false,
}: {
  label: string;
  value: string;
  hint?: string;
  alerta?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-gray-500">{label}</p>
      <p
        className={`mt-1 text-xl font-semibold tabular-nums ${
          alerta ? 'text-red-700' : ''
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-gray-400">{hint}</p>}
    </div>
  );
}

export default function IndicadoresPage() {
  const hoy = todayIso();
  const [desde, setDesde] = useState(`${hoy.slice(0, 4)}-01-01`);
  const [hasta, setHasta] = useState(hoy);
  const query = useQuery({
    queryKey: ['mant-cuadro-mando', desde, hasta],
    queryFn: () => mantenimientoApi.cuadroMando(desde, hasta),
    enabled: Boolean(desde && hasta && hasta >= desde),
  });
  const d = query.data;
  const r = d?.resumen;

  return (
    <div>
      <PageHeader
        title="Rentabilidad e indicadores"
        subtitle="Margen por contrato, edificio y técnico, y criterios de paso entre fases"
      >
        <input
          type="date"
          className={fieldCls}
          value={desde}
          onChange={(e) => setDesde(e.target.value)}
        />
        <input
          type="date"
          className={fieldCls}
          value={hasta}
          onChange={(e) => setHasta(e.target.value)}
        />
      </PageHeader>

      {query.isError && <ErrorBanner message={errText(query.error)} />}
      {query.isLoading && <TableSkeleton rows={4} />}
      {d && r && (
        <div className="space-y-8">
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Ingresos (cuotas)" value={eur(r.ingresos)} />
            <Kpi
              label="Margen bruto"
              value={eur(r.margen)}
              hint={pct(r.margenPct)}
              alerta={r.margenPct !== null && r.margenPct < 20}
            />
            <Kpi
              label="Coste en garantía de obra"
              value={eur(r.costeGarantiaObra)}
              hint="Lo soporta la constructora"
            />
            <Kpi
              label="Cobros pendientes"
              value={eur(r.cobrosPendientes)}
              hint={`Impagados: ${eur(r.impagados)}`}
              alerta={r.impagados > 0}
            />
            <Kpi
              label="SLA cumplido"
              value={pct(r.slaCumplidoPct)}
              hint={
                r.tiempoMedioRespuestaHoras === null
                  ? undefined
                  : `Respuesta media ${r.tiempoMedioRespuestaHoras} h`
              }
              alerta={r.slaCumplidoPct !== null && r.slaCumplidoPct < 90}
            />
            <Kpi
              label="Avisos"
              value={String(r.numOrdenes)}
              hint={`${r.ordenesAbiertas} abiertos · ${r.avisosRepetidos} repetidos`}
              alerta={r.avisosRepetidos > 0}
            />
            <Kpi
              label="NPS"
              value={r.nps === null ? '—' : String(r.nps)}
              alerta={r.nps !== null && r.nps <= 0}
            />
            <Kpi
              label="Mayor cliente"
              value={pct(r.concentracionMaxPct)}
              hint={`${r.concentracionClienteNombre ?? '—'} · externos ${pct(r.pctIngresosExternos)}`}
              alerta={
                r.concentracionMaxPct !== null && r.concentracionMaxPct > 20
              }
            />
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">
              Criterios de paso entre fases del plan
            </h2>
            <ul className="space-y-2 text-sm">
              {d.criteriosFase.map((c) => (
                <li key={c.criterio} className="flex items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      c.cumple
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-gray-100 text-gray-400'
                    }`}
                  >
                    {c.cumple ? <IconCheck size={12} /> : <IconX size={12} />}
                  </span>
                  <div>
                    <p className="text-xs text-gray-500">{c.fase}</p>
                    <p>{c.criterio}</p>
                    <p className="text-xs text-gray-500">{c.valor}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <Tabla
            titulo="Margen por contrato"
            cabeceras={[
              'Contrato',
              'Ingresos',
              'Costes',
              'Margen',
              'Horas',
              'Avisos',
            ]}
            filas={d.porContrato.map((c) => [
              `${c.codigo} · ${c.edificioNombre}`,
              eur(c.ingresos),
              eur(c.costes),
              `${eur(c.margen)} (${pct(c.margenPct)})`,
              String(c.horasConsumidas),
              String(c.numOrdenes),
            ])}
            alertas={d.porContrato.map(
              (c) => c.margenPct !== null && c.margenPct < 20,
            )}
          />
          <Tabla
            titulo="Por edificio"
            cabeceras={[
              'Edificio',
              'Origen',
              'Ingresos',
              'Costes',
              '€/m²',
              'Avisos',
            ]}
            filas={d.porEdificio.map((e) => [
              e.nombre,
              MANT_EDIFICIO_ORIGEN_LABELS[e.origen],
              eur(e.ingresos),
              eur(e.costes),
              e.costePorM2 === null ? '—' : `${e.costePorM2} €`,
              String(e.numOrdenes),
            ])}
          />
          <Tabla
            titulo="Por técnico"
            cabeceras={['Técnico', 'Horas', 'Coste', 'OT']}
            filas={d.porTecnico.map((t) => [
              t.nombre,
              String(t.horas),
              eur(t.coste),
              String(t.numOrdenes),
            ])}
          />
          <Tabla
            titulo="Por trimestre"
            cabeceras={['Trimestre', 'Ingresos', 'Costes', 'Margen']}
            filas={d.trimestres.map((q) => [
              q.trimestre,
              eur(q.ingresos),
              eur(q.costes),
              eur(q.margen),
            ])}
            alertas={d.trimestres.map((q) => q.margen <= 0)}
          />
        </div>
      )}
    </div>
  );
}

function Tabla({
  titulo,
  cabeceras,
  filas,
  alertas = [],
}: {
  titulo: string;
  cabeceras: string[];
  filas: string[][];
  alertas?: boolean[];
}) {
  if (filas.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">{titulo}</h2>
      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50/60 text-left text-xs tracking-wide text-gray-500 uppercase">
              {cabeceras.map((c) => (
                <th key={c} className="px-4 py-2.5 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr
                key={i}
                className={`border-b border-gray-100 last:border-0 ${
                  alertas[i] ? 'bg-red-50/60' : ''
                }`}
              >
                {f.map((celda, j) => (
                  <td
                    key={j}
                    className={`px-4 py-2 text-xs ${j > 0 ? 'tabular-nums' : 'font-medium'}`}
                  >
                    {celda}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
