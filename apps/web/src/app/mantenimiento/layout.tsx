'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** Los cinco módulos de la división de mantenimiento integral. */
const TABS = [
  { href: '/mantenimiento/edificios', label: '1 · Edificios y cartera' },
  { href: '/mantenimiento/contratos', label: '2 · Contratos y cuotas' },
  { href: '/mantenimiento/ordenes', label: '3 · Avisos y OT' },
  { href: '/mantenimiento/preventivo', label: '4 · Preventivo' },
  { href: '/mantenimiento/indicadores', label: '5 · Rentabilidad' },
];

export default function MantenimientoLayout({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  return (
    <div>
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => {
          const active = pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${
                active
                  ? 'border-amber-500 text-amber-700'
                  : 'border-transparent text-gray-500 hover:text-gray-800'
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
