'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
} from '@erp/shared';
import {
  complianceApi,
  dashboardApi,
  documentsApi,
  formatDate,
  formatEur,
  projectsApi,
  validationApi,
} from '@/lib/api';
import { DocStatusBadge } from '@/components/doc-status-badge';
import { ErrorBanner } from '@/components/ui';
import {
  IconBell,
  IconBuilding,
  IconCalculator,
  IconCalendar,
  IconClipboard,
  IconEuro,
  IconFileText,
  IconPlus,
  IconSparkles,
  IconTrendingUp,
  IconUpload,
  IconUsers,
  type IconProps,
} from '@/components/icons';

const STATUS_BAR_COLORS: Record<ProjectStatus, string> = {
  oferta: 'bg-sky-400',
  adjudicada: 'bg-indigo-400',
  en_curso: 'bg-emerald-500',
  pausada: 'bg-amber-400',
  finalizada: 'bg-slate-400',
  garantia: 'bg-violet-400',
  cerrada: 'bg-slate-300',
};

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
  alert,
}: {
  icon: (p: IconProps) => ReactNode;
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border bg-white px-5 py-4 ${alert ? 'border-red-200 border-l-4 border-l-red-600' : 'border-slate-200'}`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
          {label}
        </p>
        <Icon
          size={16}
          className={`shrink-0 ${alert ? 'text-red-500' : 'text-slate-400'}`}
        />
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
        {value}
      </p>
      {hint && (
        <p
          className={`mt-1 text-xs ${alert ? 'font-medium text-red-600' : 'text-slate-500'}`}
        >
          {hint}
        </p>
      )}
    </div>
  );
}

function Card({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function QuickAction({
  href,
  icon,
  title,
  subtitle,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <Link
      href={href}
      className="group flex items-center gap-3.5 rounded-lg border border-slate-200 bg-white px-4 py-3.5 transition-colors hover:border-brand-300 hover:bg-brand-50/40"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600 transition-colors group-hover:bg-brand-600 group-hover:text-white">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-900">
          {title}
        </span>
        <span className="block truncate text-xs text-slate-500">
          {subtitle}
        </span>
      </span>
    </Link>
  );
}

function AlertBadge({ count, label }: { count: number; label: string }) {
  if (count === 0) return null;
  return (
    <Link
      href="/tesoreria"
      className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100"
    >
      <span className="font-bold">{count}</span>
      <span>{label}</span>
      <span className="text-xs">→</span>
    </Link>
  );
}

export default function DashboardPage() {
  const [today, setToday] = useState('');
  useEffect(() => {
    const text = new Intl.DateTimeFormat('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
    setToday(text.charAt(0).toUpperCase() + text.slice(1));
  }, []);

  const resumenQuery = useQuery({
    queryKey: ['dashboard-resumen'],
    queryFn: dashboardApi.resumen,
    staleTime: 2 * 60_000,
  });
  const projectsQuery = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
  });
  const documentsQuery = useQuery({
    queryKey: ['documents', '', '', ''],
    queryFn: () => documentsApi.list('', '', ''),
  });
  const validacionQuery = useQuery({
    queryKey: ['validacion', ''],
    queryFn: () => validationApi.list(''),
  });
  const complianceAlertasQuery = useQuery({
    queryKey: ['compliance-alertas', 30],
    queryFn: () => complianceApi.alertas(30),
    staleTime: 5 * 60_000,
  });
  const complianceAlertas = complianceAlertasQuery.data ?? [];
  const vencidosCount = complianceAlertas.filter((a) =>
    a.alerts.some((x) => x.expired),
  ).length;
  const proximosCount = complianceAlertas.filter(
    (a) => !a.alerts.some((x) => x.expired),
  ).length;

  const r = resumenQuery.data;
  const projects = projectsQuery.data ?? [];
  const documents = documentsQuery.data ?? [];

  const pendientesOcr = (validacionQuery.data ?? []).filter(
    (v) => v.status === 'extraido',
  ).length;

  const statusCounts = PROJECT_STATUSES.map((s) => ({
    status: s,
    count: projects.filter((p) => p.status === s).length,
  })).filter((x) => x.count > 0);

  const recentDocs = [...documents]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  const loading = resumenQuery.isLoading || projectsQuery.isLoading;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Panel de control
        </h1>
        <p className="mt-1 text-sm text-slate-500">{today || ' '}</p>
      </div>

      {resumenQuery.isError && (
        <div className="mb-6">
          <ErrorBanner message={(resumenQuery.error as Error).message} />
        </div>
      )}

      {/* Alertas activas */}
      {r &&
        (r.tesoreria.vencidoCobro > 0 ||
          r.tesoreria.vencidoPago > 0 ||
          r.certificaciones.certsPendientesFacturar > 0 ||
          vencidosCount > 0 ||
          proximosCount > 0) && (
          <div className="mb-6 flex flex-wrap gap-2">
            {r.tesoreria.vencidoCobro > 0 && (
              <AlertBadge
                count={1}
                label={`${formatEur(r.tesoreria.vencidoCobro)} en cobros vencidos`}
              />
            )}
            {r.tesoreria.vencidoPago > 0 && (
              <AlertBadge
                count={1}
                label={`${formatEur(r.tesoreria.vencidoPago)} en pagos vencidos`}
              />
            )}
            {r.certificaciones.certsPendientesFacturar > 0 && (
              <Link
                href="/certificaciones"
                className="flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 hover:bg-brand-100"
              >
                <span className="font-bold">
                  {r.certificaciones.certsPendientesFacturar}
                </span>
                <span>
                  certificación
                  {r.certificaciones.certsPendientesFacturar > 1
                    ? 'es'
                    : ''}{' '}
                  sin facturar
                </span>
                <span className="text-xs">→</span>
              </Link>
            )}
            {vencidosCount > 0 && (
              <Link
                href="/homologacion/alertas"
                className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100"
              >
                <IconBell size={14} />
                <span className="font-bold">{vencidosCount}</span>
                <span>
                  proveedor{vencidosCount > 1 ? 'es' : ''} con doc. compliance
                  vencida
                </span>
                <span className="text-xs">→</span>
              </Link>
            )}
            {vencidosCount === 0 && proximosCount > 0 && (
              <Link
                href="/homologacion/alertas"
                className="flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 hover:bg-brand-100"
              >
                <IconBell size={14} />
                <span className="font-bold">{proximosCount}</span>
                <span>
                  proveedor{proximosCount > 1 ? 'es' : ''} con doc. compliance
                  próxima a vencer
                </span>
                <span className="text-xs">→</span>
              </Link>
            )}
          </div>
        )}

      {loading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 bg-white p-5"
            >
              <div className="skeleton h-10 w-10 rounded-xl" />
              <div className="skeleton mt-4 h-6 w-24" />
              <div className="skeleton mt-2 h-3 w-32" />
            </div>
          ))}
        </div>
      )}

      {!loading && !resumenQuery.isError && r && (
        <>
          {/* KPIs fila 1 — Obras y certificaciones */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              icon={IconBuilding}
              label="Obras en curso"
              value={String(r.obras.enCurso)}
              hint={`de ${r.obras.total} en total`}
            />
            <KpiCard
              icon={IconEuro}
              label="Contratado (en curso)"
              value={formatEur(r.obras.contratado)}
              hint="Suma de contratos sin IVA"
            />
            <KpiCard
              icon={IconClipboard}
              label="Total certificado"
              value={formatEur(r.certificaciones.totalCertificado)}
              hint={`Retención acumulada: ${formatEur(r.certificaciones.retencionAcumulada)}`}
            />
            <KpiCard
              icon={IconTrendingUp}
              label="Pedidos pendientes"
              value={String(r.compras.pedidosPendientes)}
              hint={formatEur(r.compras.importePedidosPendientes)}
            />
          </div>

          {/* KPIs fila 2 — Tesorería */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              icon={IconCalendar}
              label="Pendiente de cobro"
              value={formatEur(r.tesoreria.pendienteCobro)}
              hint={
                r.tesoreria.vencidoCobro > 0
                  ? `${formatEur(r.tesoreria.vencidoCobro)} vencido`
                  : 'Sin vencidos'
              }
              alert={r.tesoreria.vencidoCobro > 0}
            />
            <KpiCard
              icon={IconCalendar}
              label="Pendiente de pago"
              value={formatEur(r.tesoreria.pendientePago)}
              hint={
                r.tesoreria.vencidoPago > 0
                  ? `${formatEur(r.tesoreria.vencidoPago)} vencido`
                  : 'Sin vencidos'
              }
              alert={r.tesoreria.vencidoPago > 0}
            />
            <KpiCard
              icon={IconFileText}
              label="Facturas de venta en borrador"
              value={String(r.facturas.ventaBorradores)}
              hint="Pendientes de aprobar"
            />
            <KpiCard
              icon={IconUsers}
              label="Facturas de compra en borrador"
              value={String(r.facturas.compraBorradores)}
              hint="Pendientes de aprobar"
            />
          </div>

          {/* Detalle en dos columnas */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card
              title="Obras por estado"
              action={
                <Link
                  href="/obras"
                  className="text-xs font-medium text-brand-700 hover:text-brand-700"
                >
                  Ver obras →
                </Link>
              }
            >
              {projects.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Todavía no hay obras registradas
                </p>
              ) : (
                <>
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100">
                    {statusCounts.map(({ status, count }) => (
                      <div
                        key={status}
                        className={STATUS_BAR_COLORS[status]}
                        style={{ width: `${(count / projects.length) * 100}%` }}
                        title={`${PROJECT_STATUS_LABELS[status]}: ${count}`}
                      />
                    ))}
                  </div>
                  <ul className="mt-4 space-y-2.5">
                    {statusCounts.map(({ status, count }) => (
                      <li
                        key={status}
                        className="flex items-center gap-2.5 text-sm"
                      >
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_BAR_COLORS[status]}`}
                        />
                        <span className="flex-1 text-slate-700">
                          {PROJECT_STATUS_LABELS[status]}
                        </span>
                        <span className="font-semibold tabular-nums">
                          {count}
                        </span>
                        <span className="w-12 text-right text-xs text-slate-400 tabular-nums">
                          {Math.round((count / projects.length) * 100)} %
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>

            <Card
              title="Documentos recientes"
              action={
                <Link
                  href="/documentos"
                  className="text-xs font-medium text-brand-700 hover:text-brand-700"
                >
                  Ver todos →
                </Link>
              }
            >
              {recentDocs.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Todavía no hay documentos: sube la primera factura
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recentDocs.map((d) => (
                    <li key={d.id} className="flex items-center gap-3 py-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                        <IconFileText size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className="truncate text-sm font-medium text-slate-800"
                          title={d.fileName}
                        >
                          {d.fileName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatDate(d.createdAt.slice(0, 10))}
                        </p>
                      </div>
                      <DocStatusBadge status={d.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* Accesos rápidos */}
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <QuickAction
              href="/obras"
              icon={<IconPlus size={19} />}
              title="Nueva obra"
              subtitle="Alta de proyecto"
            />
            <QuickAction
              href="/documentos"
              icon={<IconUpload size={19} />}
              title="Subir facturas"
              subtitle="PDF o foto"
            />
            <QuickAction
              href="/presupuestos"
              icon={<IconCalculator size={19} />}
              title="Presupuestos"
              subtitle="BC3 e importar"
            />
            <QuickAction
              href="/certificaciones"
              icon={<IconClipboard size={19} />}
              title="Certificaciones"
              subtitle="Avance a origen"
            />
            <QuickAction
              href="/pedidos"
              icon={<IconFileText size={19} />}
              title="Pedidos"
              subtitle="Compras a proveedores"
            />
            <QuickAction
              href="/tesoreria"
              icon={<IconCalendar size={19} />}
              title="Tesorería"
              subtitle="Cobros y pagos"
            />
          </div>

          {/* Bandeja de validación de la IA */}
          <Link
            href="/validacion"
            className="mt-6 flex items-start gap-4 rounded-lg border border-l-4 border-slate-200 border-l-brand-600 bg-white p-5 transition-colors hover:bg-slate-50"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-700">
              <IconSparkles size={18} />
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {pendientesOcr > 0
                  ? `${pendientesOcr} documento${pendientesOcr > 1 ? 's' : ''} leído${pendientesOcr > 1 ? 's' : ''} por la IA esperando validación`
                  : 'Lectura automática de facturas con IA'}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {pendientesOcr > 0
                  ? 'Revisa número, fecha, proveedor e importes y confirma en segundos: la factura se crea en borrador →'
                  : 'Sube una factura en Documentos y la IA extraerá número, fecha, proveedor, base, IVA y total para que solo tengas que validarla →'}
              </p>
            </div>
          </Link>
        </>
      )}
    </div>
  );
}
