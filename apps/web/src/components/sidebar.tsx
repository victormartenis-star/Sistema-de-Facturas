'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  NAV_PANEL,
  NAV_SECCIONES,
  navItemActivo,
  type NavItem,
} from '@/lib/navegacion';
import { usePermisos } from '@/lib/permisos';

function SectionTitle({ children }: { children: string }) {
  return (
    <p className="mt-5 mb-1 hidden px-3 text-[10px] font-semibold tracking-[0.08em] text-slate-400/80 uppercase lg:block">
      {children}
    </p>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { esAdmin } = usePermisos();

  const renderItem = (item: NavItem) => {
    const active = navItemActivo(item, pathname);
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={item.label}
        aria-current={active ? 'page' : undefined}
        className={`relative flex items-center justify-center gap-2.5 rounded-md px-3 py-1.5 text-[13px] transition-colors lg:justify-start ${
          active
            ? 'bg-white/10 font-medium text-white'
            : 'text-slate-300 hover:bg-white/5 hover:text-white'
        }`}
      >
        {active && (
          <span
            aria-hidden
            className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-brand-400"
          />
        )}
        <Icon
          size={16}
          className={`shrink-0 ${active ? 'text-white' : 'text-slate-400'}`}
        />
        <span className="hidden truncate lg:inline">{item.label}</span>
      </Link>
    );
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-30 flex w-16 flex-col bg-brand-950 lg:w-60">
      {/* Marca */}
      <div className="flex h-14 shrink-0 items-center justify-center gap-2.5 border-b border-white/10 px-3 lg:justify-start lg:px-5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-white text-[13px] font-bold text-brand-950">
          D
        </span>
        <div className="hidden min-w-0 leading-tight lg:block">
          <p className="text-sm font-semibold tracking-[0.12em] text-white">
            DINTEL
          </p>
          <p className="text-[10px] tracking-wide text-slate-400">
            ERP Construcción
          </p>
        </div>
      </div>

      {/* Navegación */}
      <nav
        aria-label="Navegación principal"
        className="flex-1 overflow-y-auto px-2 py-3 lg:px-3"
      >
        <div className="space-y-0.5">{renderItem(NAV_PANEL)}</div>
        {NAV_SECCIONES.filter((s) => !s.soloAdmin || esAdmin).map((s) => (
          <div key={s.titulo}>
            <SectionTitle>{s.titulo}</SectionTitle>
            <div className="mt-1 space-y-0.5 border-t border-white/5 pt-1 lg:mt-0 lg:border-0 lg:pt-0">
              {s.items.map(renderItem)}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  );
}
