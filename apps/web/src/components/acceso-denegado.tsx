'use client';

import Link from 'next/link';
import { NIVEL_LABELS, USER_ROLE_LABELS } from '@erp/shared';
import { usePermisos } from '@/lib/permisos';
import { IconLock } from './icons';
import { btnPrimaryCls } from './ui';

/** Vista que sustituye a una página que el perfil del usuario no puede abrir. */
export function AccesoDenegado() {
  const { rol, nivel } = usePermisos();
  return (
    <div className="animate-fade-in-up mx-auto mt-16 max-w-md rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-sm">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-500">
        <IconLock size={28} />
      </span>
      <h1 className="mt-4 text-lg font-semibold text-slate-900">
        Acceso denegado
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        Esta sección solo está disponible para administradores.
        {rol && nivel && (
          <>
            {' '}
            Tu rol es <strong>{USER_ROLE_LABELS[rol]}</strong> (perfil{' '}
            {NIVEL_LABELS[nivel]}).
          </>
        )}
      </p>
      <Link href="/" className={`${btnPrimaryCls} mt-6 inline-flex`}>
        Volver al panel
      </Link>
    </div>
  );
}
