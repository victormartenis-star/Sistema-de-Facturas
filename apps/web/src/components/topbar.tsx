'use client';

import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { NIVEL_LABELS, USER_ROLE_LABELS } from '@erp/shared';
import { GlobalSearch } from '@/components/global-search';
import { NotificationsBell } from '@/components/notifications-bell';
import {
  IconChevronDown,
  IconChevronRight,
  IconLogOut,
} from '@/components/icons';
import { useAuth } from '@/lib/auth';
import { migasDeRuta } from '@/lib/navegacion';
import { usePermisos } from '@/lib/permisos';

function iniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/);
  return ((partes[0]?.[0] ?? '') + (partes[1]?.[0] ?? '')).toUpperCase();
}

function MenuUsuario() {
  const { user, logout } = useAuth();
  const { nivel } = usePermisos();
  const [open, setOpen] = useState(false);
  if (!user) return null;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-9 items-center gap-2 rounded-md pr-2 pl-1 transition-colors hover:bg-slate-100"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-950 text-[11px] font-semibold text-white">
          {iniciales(user.fullName)}
        </span>
        <span className="hidden text-left leading-tight md:block">
          <span className="block max-w-40 truncate text-[13px] font-medium text-slate-800">
            {user.fullName}
          </span>
          <span className="block text-[11px] text-slate-500">
            {USER_ROLE_LABELS[user.role]}
          </span>
        </span>
        <IconChevronDown size={14} className="text-slate-400" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            role="menu"
            className="absolute top-11 right-0 z-50 w-64 rounded-md border border-slate-200 bg-white py-1 shadow-xl"
          >
            <div className="border-b border-slate-100 px-4 py-3">
              <p className="truncate text-sm font-medium text-slate-900">
                {user.fullName}
              </p>
              <p className="truncate text-xs text-slate-500">{user.email}</p>
              <p className="mt-2 text-[11px] text-slate-500">
                {USER_ROLE_LABELS[user.role]}
                {nivel && <> · Perfil {NIVEL_LABELS[nivel]}</>}
              </p>
            </div>
            <button
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void logout();
              }}
              className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-50"
            >
              <IconLogOut size={15} className="text-slate-400" />
              Cerrar sesión
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Barra superior: migas de pan, búsqueda global, avisos y usuario. */
export function Topbar() {
  const pathname = usePathname();
  const migas = migasDeRuta(pathname);

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b border-slate-200 bg-white px-4 lg:px-8">
      <nav
        aria-label="Ruta"
        className="hidden min-w-0 items-center gap-1.5 text-[13px] md:flex"
      >
        {migas.map((m, i) => (
          <span key={`${i}-${m}`} className="flex min-w-0 items-center gap-1.5">
            {i > 0 && (
              <IconChevronRight size={13} className="shrink-0 text-slate-300" />
            )}
            <span
              className={`truncate ${
                i === migas.length - 1
                  ? 'font-medium text-slate-800'
                  : 'text-slate-500'
              }`}
            >
              {m}
            </span>
          </span>
        ))}
      </nav>
      <div className="ml-auto flex flex-1 items-center justify-end gap-2 md:flex-none">
        <div className="w-full max-w-xs md:w-72">
          <GlobalSearch />
        </div>
        <NotificationsBell />
        <span aria-hidden className="mx-1 h-6 w-px bg-slate-200" />
        <MenuUsuario />
      </div>
    </header>
  );
}
