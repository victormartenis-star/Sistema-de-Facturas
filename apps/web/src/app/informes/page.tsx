'use client';

import { hoyMadrid } from '@erp/shared';
import { Autorizado } from '@/components/autorizado';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ApiError,
  dashboardApi,
  informesApi,
  formatEur,
  type ObrasKpiRow,
} from '@/lib/api';
import { ErrorBanner, PageHeader, TableSkeleton } from '@/components/ui';
import { IconBuilding, IconTrendingUp, IconSparkles } from '@/components/icons';

// ── Helpers ───────────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<string, string> = {
  en_curso: 'En curso',
  finalizada: 'Finalizada',
  pendiente: 'Pendiente',
  cancelada: 'Cancelada',
};

const STATUS_COLORS: Record<string, string> = {
  en_curso: 'bg-emerald-100 text-emerald-700',
  finalizada: 'bg-sky-100 text-sky-700',
  pendiente: 'bg-amber-100 text-amber-700',
  cancelada: 'bg-gray-100 text-gray-500',
};

function fmt(n: number) {
  return formatEur(n);
}

function pct(n: number) {
  return `${n.toFixed(1)}%`;
}

function MargenBadge({ pct: p }: { pct: number }) {
  const cls =
    p >= 15
      ? 'bg-emerald-100 text-emerald-700'
      : p >= 5
        ? 'bg-amber-100 text-amber-700'
        : 'bg-red-100 text-red-700';
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${cls}`}
    >
      {p.toFixed(1)}%
    </span>
  );
}

// ── Gráfico barras: contrato / certificado / coste por obra ──────────────────

function ObrasChart({ rows }: { rows: ObrasKpiRow[] }) {
  const data = rows
    .filter((r) => r.contractAmount > 0 || r.totalCertificado > 0)
    .map((r) => ({
      name: r.name.length > 16 ? r.name.slice(0, 14) + '…' : r.name,
      Contrato: r.contractAmount,
      Certificado: r.totalCertificado,
      'Coste real': r.costReal,
    }));

  if (data.length === 0) return null;

  return (
    <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 text-sm font-semibold">
        Contrato · Certificado · Coste real por obra
      </h2>
      <ResponsiveContainer
        width="100%"
        height={Math.max(200, data.length * 60 + 60)}
      >
        <BarChart
          layout="vertical"
          data={data}
          margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            horizontal={false}
            stroke="#f0f0f0"
          />
          <XAxis
            type="number"
            tickFormatter={(v: number) =>
              v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`
            }
            tick={{ fontSize: 10, fill: '#9ca3af' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 10, fill: '#6b7280' }}
            axisLine={false}
            tickLine={false}
            width={120}
          />
          <Tooltip
            formatter={(v, name) => [fmt(Number(v ?? 0)), String(name)]}
            contentStyle={{
              fontSize: 11,
              borderRadius: 8,
              border: '1px solid #e5e7eb',
            }}
          />
          <Legend
            iconType="square"
            iconSize={10}
            wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
          />
          <Bar
            dataKey="Contrato"
            fill="#e0f2fe"
            maxBarSize={14}
            radius={[0, 3, 3, 0]}
          />
          <Bar
            dataKey="Certificado"
            fill="#6ee7b7"
            maxBarSize={14}
            radius={[0, 3, 3, 0]}
          />
          <Bar dataKey="Coste real" maxBarSize={14} radius={[0, 3, 3, 0]}>
            {rows
              .filter((r) => r.contractAmount > 0 || r.totalCertificado > 0)
              .map((r, i) => (
                <Cell
                  key={i}
                  fill={r.margenBruto < 0 ? '#fca5a5' : '#fbbf24'}
                />
              ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </section>
  );
}

// ── Gráfico de márgenes ───────────────────────────────────────────────────────

function MargenesChart({ rows }: { rows: ObrasKpiRow[] }) {
  const data = rows
    .filter((r) => r.totalCertificado > 0)
    .map((r) => ({
      name: r.name.length > 16 ? r.name.slice(0, 14) + '…' : r.name,
      margenPct: r.margenPct,
      over: r.margenPct < 0,
    }));

  if (data.length === 0) return null;

  return (
    <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 text-sm font-semibold">Margen bruto por obra (%)</h2>
      <ResponsiveContainer
        width="100%"
        height={Math.max(160, data.length * 48 + 40)}
      >
        <BarChart
          layout="vertical"
          data={data}
          margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
        >
          <CartesianGrid
            strokeDasharray="3 3"
            horizontal={false}
            stroke="#f0f0f0"
          />
          <XAxis
            type="number"
            tickFormatter={(v: number) => `${v}%`}
            tick={{ fontSize: 10, fill: '#9ca3af' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 10, fill: '#6b7280' }}
            axisLine={false}
            tickLine={false}
            width={120}
          />
          <Tooltip
            formatter={(v) => [`${Number(v ?? 0).toFixed(1)}%`, 'Margen']}
            contentStyle={{
              fontSize: 11,
              borderRadius: 8,
              border: '1px solid #e5e7eb',
            }}
          />
          <Bar dataKey="margenPct" maxBarSize={16} radius={[0, 3, 3, 0]}>
            {data.map((d, i) => (
              <Cell
                key={i}
                fill={
                  d.margenPct < 0
                    ? '#fca5a5'
                    : d.margenPct < 5
                      ? '#fde68a'
                      : '#6ee7b7'
                }
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="mt-2 flex items-center gap-4 text-xs text-gray-400">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-4 rounded-sm bg-emerald-300" />≥
          15%
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-4 rounded-sm bg-yellow-200" />
          5–15%
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-4 rounded-sm bg-red-300" />
          {'< 5%'}
        </span>
      </div>
    </section>
  );
}

// ── Tabla resumen ────────────────────────────────────────────────────────────

function ObrasTable({ rows }: { rows: ObrasKpiRow[] }) {
  if (rows.length === 0) return null;

  const totContrato = rows.reduce((s, r) => s + r.contractAmount, 0);
  const totCert = rows.reduce((s, r) => s + r.totalCertificado, 0);
  const totCost = rows.reduce((s, r) => s + r.costReal, 0);
  const totMargen = totCert - totCost;
  const totMargenPct = totCert > 0 ? (totMargen / totCert) * 100 : 0;

  return (
    <section className="mt-6 rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="border-b border-gray-200 bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                Obra
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
                Estado
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                Contrato
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                Certificado
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                % cert.
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                Coste real
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                Margen
              </th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wide">
                % margen
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={r.projectId} className="hover:bg-gray-50">
                <td className="px-4 py-3">
                  <Link
                    href={`/obras/${r.projectId}`}
                    className="font-medium text-gray-900 hover:text-amber-600"
                  >
                    <span className="mr-2 text-xs text-gray-400">{r.code}</span>
                    {r.name}
                  </Link>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[r.status] ?? 'bg-gray-100 text-gray-500'}`}
                  >
                    {STATUS_LABELS[r.status] ?? r.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                  {fmt(r.contractAmount)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-emerald-700 font-medium">
                  {fmt(r.totalCertificado)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                  {pct(r.pctCertificado)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                  {fmt(r.costReal)}
                </td>
                <td
                  className={`px-4 py-3 text-right tabular-nums font-medium ${r.margenBruto < 0 ? 'text-red-600' : 'text-emerald-700'}`}
                >
                  {fmt(r.margenBruto)}
                </td>
                <td className="px-4 py-3 text-right">
                  <MargenBadge pct={r.margenPct} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-gray-300 bg-gray-50">
            <tr>
              <td className="px-4 py-3 font-semibold text-gray-700" colSpan={2}>
                Total
              </td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums">
                {fmt(totContrato)}
              </td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                {fmt(totCert)}
              </td>
              <td className="px-4 py-3" />
              <td className="px-4 py-3 text-right font-semibold tabular-nums">
                {fmt(totCost)}
              </td>
              <td
                className={`px-4 py-3 text-right font-semibold tabular-nums ${totMargen < 0 ? 'text-red-600' : 'text-emerald-700'}`}
              >
                {fmt(totMargen)}
              </td>
              <td className="px-4 py-3 text-right">
                <MargenBadge pct={totMargenPct} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

// ── Informe mensual redactado por IA ─────────────────────────────────────────

function currentMonth(): string {
  return hoyMadrid().slice(0, 7);
}

function InformeMensualPanel({ rows }: { rows: ObrasKpiRow[] }) {
  const [mes, setMes] = useState(currentMonth());
  const [projectId, setProjectId] = useState('');
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailStatus, setEmailStatus] = useState<
    'idle' | 'sending' | 'sent' | 'no-smtp' | 'error'
  >('idle');

  async function generar() {
    setLoading(true);
    setError(null);
    setMarkdown(null);
    setEmailStatus('idle');
    try {
      const res = await informesApi.generarMensual(mes, projectId || undefined);
      setMarkdown(res.markdown);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se ha podido generar el informe.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function enviar() {
    if (!markdown || !emailTo.trim()) return;
    setEmailStatus('sending');
    try {
      const to = emailTo
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
      const res = await informesApi.enviarEmail(markdown, mes, to);
      setEmailStatus(res.sent ? 'sent' : 'no-smtp');
    } catch {
      setEmailStatus('error');
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <IconSparkles size={16} className="text-amber-500" />
        <h2 className="text-sm font-semibold">Informe mensual (IA)</h2>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        Narrativa redactada por IA a partir de los KPIs de la empresa (o de una
        obra concreta), para compartir con gerencia.
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-gray-600">
          Mes
          <input
            type="month"
            value={mes}
            onChange={(e) => setMes(e.target.value)}
            className="rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600">
          Obra (opcional — vacío = toda la empresa)
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
          >
            <option value="">Toda la empresa</option>
            {rows.map((r) => (
              <option key={r.projectId} value={r.projectId}>
                {r.code} — {r.name}
              </option>
            ))}
          </select>
        </label>
        <Autorizado accion="crear">
          <button
            onClick={generar}
            disabled={loading || !mes}
            className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-40"
          >
            {loading ? 'Generando…' : 'Generar informe'}
          </button>
        </Autorizado>
      </div>

      {error && <ErrorBanner message={error} />}

      {markdown && (
        <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
            {markdown}
          </p>

          <Autorizado accion="crear">
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-gray-200 pt-3">
              <input
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="Enviar por email a… (separa varios con coma)"
                className="min-w-[220px] flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
              />
              <button
                onClick={enviar}
                disabled={emailStatus === 'sending' || !emailTo.trim()}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-40"
              >
                {emailStatus === 'sending' ? 'Enviando…' : 'Enviar por email'}
              </button>
              {emailStatus === 'sent' && (
                <span className="text-xs text-emerald-600">Enviado.</span>
              )}
              {emailStatus === 'no-smtp' && (
                <span className="text-xs text-amber-600">
                  No hay email configurado en el servidor (SMTP).
                </span>
              )}
              {emailStatus === 'error' && (
                <span className="text-xs text-red-600">
                  No se ha podido enviar.
                </span>
              )}
            </div>
          </Autorizado>
        </div>
      )}
    </section>
  );
}

// ── Página ────────────────────────────────────────────────────────────────────

export default function InformesPage() {
  const query = useQuery({
    queryKey: ['dashboard-obras'],
    queryFn: dashboardApi.obrasKpi,
    staleTime: 2 * 60 * 1000,
  });

  const rows = query.data ?? [];

  // KPIs resumen
  const enCurso = rows.filter((r) => r.status === 'en_curso');
  const totContrato = enCurso.reduce((s, r) => s + r.contractAmount, 0);
  const totCert = enCurso.reduce((s, r) => s + r.totalCertificado, 0);
  const totMargen = enCurso.reduce((s, r) => s + r.margenBruto, 0);
  const margenGlobal = totCert > 0 ? (totMargen / totCert) * 100 : 0;

  return (
    <div className="animate-fade-in-up">
      <PageHeader
        title="Informes"
        subtitle="Rentabilidad y avance económico por obra"
        count={rows.length}
      />

      {query.isError && (
        <ErrorBanner message={(query.error as Error).message} />
      )}

      {/* KPIs resumen (solo obras en curso) */}
      {!query.isLoading && enCurso.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            {
              label: 'Obras en curso',
              value: String(enCurso.length),
              icon: <IconBuilding size={18} />,
              color: 'text-sky-600 bg-sky-50',
            },
            {
              label: 'Contratado',
              value: fmt(totContrato),
              icon: <IconTrendingUp size={18} />,
              color: 'text-gray-700 bg-gray-100',
            },
            {
              label: 'Certificado',
              value: fmt(totCert),
              icon: <IconTrendingUp size={18} />,
              color: 'text-emerald-600 bg-emerald-50',
            },
            {
              label: 'Margen global',
              value: `${margenGlobal.toFixed(1)}%`,
              icon: <IconTrendingUp size={18} />,
              color:
                margenGlobal < 5
                  ? 'text-red-600 bg-red-50'
                  : margenGlobal < 15
                    ? 'text-amber-600 bg-amber-50'
                    : 'text-emerald-600 bg-emerald-50',
            },
          ].map(({ label, value, icon, color }) => (
            <div
              key={label}
              className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl ${color}`}
                >
                  {icon}
                </span>
                <p className="text-sm font-medium text-gray-500">{label}</p>
              </div>
              <p className="mt-3 text-xl font-bold tracking-tight tabular-nums text-gray-900">
                {value}
              </p>
            </div>
          ))}
        </div>
      )}

      {query.isLoading && <TableSkeleton rows={5} />}

      {!query.isLoading && rows.length === 0 && !query.isError && (
        <p className="mt-8 text-center text-sm text-gray-500">
          Sin obras con datos económicos.{' '}
          <Link href="/obras" className="text-amber-600 underline">
            Crea una obra
          </Link>{' '}
          para ver informes.
        </p>
      )}

      <ObrasTable rows={rows} />
      <ObrasChart rows={rows} />
      <MargenesChart rows={rows} />
      <InformeMensualPanel rows={rows} />
    </div>
  );
}
