import { PROJECT_STATUS_LABELS, type ProjectStatus } from '@erp/shared';

const STYLES: Record<ProjectStatus, string> = {
  oferta: 'bg-sky-100 text-sky-700',
  adjudicada: 'bg-indigo-100 text-indigo-700',
  en_curso: 'bg-emerald-100 text-emerald-700',
  pausada: 'bg-amber-100 text-amber-700',
  finalizada: 'bg-slate-200 text-slate-700',
  garantia: 'bg-violet-100 text-violet-700',
  cerrada: 'bg-slate-100 text-slate-500',
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${STYLES[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {PROJECT_STATUS_LABELS[status]}
    </span>
  );
}
