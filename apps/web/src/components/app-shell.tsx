'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Sidebar } from '@/components/sidebar';
import { Copiloto } from '@/components/copiloto';
import { OfflineSyncIndicator } from '@/components/offline-sync-indicator';
import { NotificationsBell } from '@/components/notifications-bell';
import { GlobalSearch } from '@/components/global-search';
import { useAuth } from '@/lib/auth';
import { RUTAS_AUDITOR, rutaDeAuditor } from '@/lib/cuentas-auditoria';

const AUTH_PATHS = ['/login', '/registro'];

/** Shell de la app: sin sidebar en login/registro; gate de sesión en el resto. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, user, soloLectura } = useAuth();
  const isAuthPage = AUTH_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  // El auditor externo solo tiene sus dos apartados: el resto de la app, el
  // buscador, los avisos y el copiloto le responderían 403.
  const auditor = user?.role === 'auditor';
  const desviar = auditor && !isAuthPage && !rutaDeAuditor(pathname);
  useEffect(() => {
    if (desviar) router.replace(RUTAS_AUDITOR[0]);
  }, [desviar, router]);

  if (isAuthPage) {
    return <>{children}</>;
  }

  if (!ready || !user || desviar) {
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
        {soloLectura && (
          <div className="bg-slate-100 px-4 py-1.5 text-center text-xs font-medium text-slate-700">
            Modo solo lectura: puedes consultar pero no modificar datos
          </div>
        )}
        {/* Cabecera en flujo: el buscador y la campana ya no flotan sobre el
            contenido, así que no tapan los botones de acción de las páginas. */}
        <header className="mx-auto flex max-w-6xl items-center justify-end gap-3 px-4 pt-4 lg:px-8">
          {!auditor && (
            <>
              <GlobalSearch />
              <NotificationsBell />
            </>
          )}
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8 lg:px-8">{children}</main>
      </div>
      {!auditor && (
        <>
          <Copiloto />
          <OfflineSyncIndicator />
        </>
      )}
    </>
  );
}
