'use client';

import type { ReactNode } from 'react';
import {
  IconAlertTriangle,
  IconArrowUpDown,
  IconChevronDown,
  IconChevronUp,
  IconSearch,
  IconX,
} from './icons';

/* Clases compartidas de formularios y botones, para mantener coherencia visual */

export const inputCls =
  'h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 transition-colors placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-slate-50 disabled:text-slate-500';

export const selectCls =
  'h-9 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 transition-colors focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:bg-slate-50';

export const btnPrimaryCls =
  'inline-flex h-9 items-center gap-1.5 rounded-md bg-brand-600 px-3.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:opacity-50';

/** Acción secundaria con borde (Exportar, Importar, Cancelar en barras de herramientas). */
export const btnSecondaryCls =
  'inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50';

export const btnGhostCls =
  'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900';

/** Cabecera estándar de página: título, contador y controles a la derecha. */
export function PageHeader({
  title,
  subtitle,
  count,
  children,
}: {
  title: string;
  subtitle?: string;
  count?: number;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-slate-200 pb-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {title}
          </h1>
          {count !== undefined && (
            <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-medium text-slate-500 tabular-nums">
              {count}
            </span>
          )}
        </div>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {children}
      </div>
    </div>
  );
}

/** Campo de búsqueda con icono de lupa integrado. */
export function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <IconSearch
        size={15}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
      />
      <input
        className={`${inputCls} w-60 pl-9`}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Cabecera de columna ordenable para tablas. */
export function SortableTh({
  label,
  active,
  dir,
  onClick,
  right = false,
}: {
  label: string;
  active: boolean;
  dir: 1 | -1;
  onClick: () => void;
  right?: boolean;
}) {
  return (
    <th
      className={`px-4 py-3 font-medium ${right ? 'text-right' : 'text-left'}`}
    >
      <button
        onClick={onClick}
        className={`group inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider uppercase transition-colors ${
          active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
        }`}
      >
        {label}
        {active ? (
          dir === 1 ? (
            <IconChevronUp size={12} />
          ) : (
            <IconChevronDown size={12} />
          )
        ) : (
          <IconArrowUpDown
            size={12}
            className="opacity-0 transition group-hover:opacity-60"
          />
        )}
      </button>
    </th>
  );
}

/** Esqueleto animado que se muestra mientras carga una tabla. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="skeleton h-3 w-1/3" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-4 border-b border-slate-100 px-4 py-4 last:border-0"
        >
          <div className="skeleton h-3 w-16" />
          <div className="skeleton h-3 flex-1" />
          <div className="skeleton h-5 w-20 rounded-full" />
          <div className="skeleton h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** Estado vacío de un listado, con icono y acción opcional. */
export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white py-14 text-center">
      <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-md bg-slate-100 text-slate-500">
        {icon}
      </span>
      <p className="mt-3 text-sm font-medium text-slate-700">{title}</p>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

/** Modal genérico: fondo oscurecido, panel centrado y cierre al pulsar fuera. */
export function Modal({
  open,
  title,
  wide = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-fade-in-up flex max-h-[90vh] w-full flex-col overflow-hidden rounded-lg bg-white shadow-2xl ${
          wide ? 'max-w-3xl' : 'max-w-lg'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="-mr-1.5 rounded p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <IconX size={16} />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

/** Clases estándar de los formularios de los modales. */
export const fieldCls =
  'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600';
export const labelCls = 'mb-1 block text-xs font-medium text-slate-700';

/** Aviso de error de carga (API caída, red, etc.). */
export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-l-4 border-red-200 border-l-red-600 bg-red-50 px-4 py-3 text-sm text-red-800">
      <IconAlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div>
        <p className="font-medium">No se pudo cargar la información</p>
        <p className="mt-0.5 text-red-600">
          {message}. ¿Está la API en marcha?
        </p>
      </div>
    </div>
  );
}
