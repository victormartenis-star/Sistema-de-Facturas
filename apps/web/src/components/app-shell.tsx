'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/sidebar';
import { Copiloto } from '@/components/copiloto';
import { OfflineSyncIndicator } from '@/components/offline-sync-indicator';
import { NotificationsBell } from '@/components/notifications-bell';
import { GlobalSearch } from '@/components/global-search';
import { AccesoDenegado } from '@/components/acceso-denegado';
import { useAuth } from '@/lib/auth';
import { esRutaAdmin, usePermisos } from '@/lib/permisos';

const AUTH_PATHS = ['/login', '/registro'];

/** Shell de la app: sin sidebar en login/registro; gate de sesión en el resto. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { ready, user } = useAuth();
  const { esAdmin } = usePermisos();
  const isAuthPage = AUTH_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );

  if (isAuthPage) {
    return <>{children}</>;
  }

  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6f8] text-sm text-gray-500">
        Cargando sesión…
      </div>
    );
  }

  return (
    <>
      <Sidebar />
      <div className="min-h-screen pl-16 lg:pl-56">
        <main className="mx-auto max-w-6xl px-4 py-8 lg:px-8">
          {/* Entrar por URL a una ruta de administración sin ser admin: la
              página ni se monta (no lanza sus consultas, que darían 403). */}
          {esRutaAdmin(pathname) && !esAdmin ? <AccesoDenegado /> : children}
        </main>
      </div>
      <Copiloto />
      <OfflineSyncIndicator />
      <GlobalSearch />
      <NotificationsBell />
    </>
  );
}
