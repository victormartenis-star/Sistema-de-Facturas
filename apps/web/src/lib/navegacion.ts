import type { ComponentType } from 'react';
import {
  IconAlertTriangle,
  IconBell,
  IconBuilding,
  IconCalculator,
  IconCalendar,
  IconChart,
  IconCheck,
  IconClipboard,
  IconClock,
  IconDashboard,
  IconEuro,
  IconFileText,
  IconGavel,
  IconHome,
  IconInbox,
  IconLeaf,
  IconLock,
  IconPercent,
  IconReceipt,
  IconShield,
  IconSparkles,
  IconTrendingUp,
  IconTruck,
  IconUpload,
  IconUsers,
  IconWallet,
  type IconProps,
} from '@/components/icons';

export interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<IconProps>;
  /** Solo activo con la ruta exacta (el panel `/` sería prefijo de todo). */
  exact?: boolean;
}

export interface NavSection {
  titulo: string;
  items: NavItem[];
  /** Sección solo visible para ADMIN (ver `RUTAS_ADMIN` en `lib/permisos`). */
  soloAdmin?: boolean;
}

export const NAV_PANEL: NavItem = {
  href: '/',
  label: 'Panel',
  icon: IconDashboard,
  exact: true,
};

/** Menú lateral agrupado por área de negocio. */
export const NAV_SECCIONES: NavSection[] = [
  {
    titulo: 'Obras y producción',
    items: [
      { href: '/obras', label: 'Obras', icon: IconBuilding },
      { href: '/presupuestos', label: 'Presupuestos', icon: IconCalculator },
      {
        href: '/certificaciones',
        label: 'Certificaciones',
        icon: IconClipboard,
      },
      {
        href: '/contradictorios',
        label: 'Contradictorios y modificados',
        icon: IconClipboard,
      },
      { href: '/partes', label: 'Partes diarios', icon: IconCalendar },
      { href: '/equipos', label: 'Maquinaria y equipos', icon: IconTruck },
      {
        href: '/actas-recepcion',
        label: 'Actas de recepción',
        icon: IconCheck,
      },
    ],
  },
  {
    titulo: 'Compras y subcontratación',
    items: [
      { href: '/pedidos', label: 'Pedidos', icon: IconClipboard },
      { href: '/albaranes', label: 'Albaranes', icon: IconInbox },
      { href: '/comparativos', label: 'Comparativos', icon: IconTrendingUp },
      { href: '/contratos', label: 'Contratos de obra', icon: IconEuro },
      { href: '/contactos', label: 'Contactos', icon: IconUsers },
      { href: '/cumplimiento', label: 'Homologación', icon: IconLock },
      {
        href: '/auditoria-contratos',
        label: 'Auditoría de contratos',
        icon: IconGavel,
      },
    ],
  },
  {
    titulo: 'Finanzas',
    items: [
      { href: '/facturas', label: 'Facturas', icon: IconReceipt },
      {
        href: '/validacion',
        label: 'Validación de documentos',
        icon: IconSparkles,
      },
      { href: '/tesoreria', label: 'Tesorería', icon: IconWallet, exact: true },
      {
        href: '/tesoreria/conciliacion',
        label: 'Conciliación bancaria',
        icon: IconUpload,
      },
      { href: '/informes', label: 'Informes', icon: IconChart },
    ],
  },
  {
    titulo: 'Documentación',
    items: [
      { href: '/documentos', label: 'Documentos', icon: IconFileText },
      { href: '/permisos', label: 'Permisos y licencias', icon: IconFileText },
    ],
  },
  {
    titulo: 'Personal y PRL',
    items: [
      { href: '/trabajadores', label: 'Trabajadores', icon: IconUsers },
      { href: '/fichajes', label: 'Fichajes', icon: IconClock },
      { href: '/checklist-prl', label: 'Checklist PRL', icon: IconShield },
      {
        href: '/incidencias-prl',
        label: 'Incidencias PRL',
        icon: IconAlertTriangle,
      },
      { href: '/homologacion/alertas', label: 'Alertas PRL', icon: IconBell },
    ],
  },
  {
    titulo: 'Patrimonio',
    items: [
      { href: '/promocion', label: 'Promoción y postventa', icon: IconHome },
      { href: '/inversores', label: 'Inversores', icon: IconPercent },
      { href: '/esg', label: 'Sostenibilidad y RCD', icon: IconLeaf },
    ],
  },
  {
    titulo: 'Configuración',
    soloAdmin: true,
    items: [
      { href: '/configuracion/usuarios', label: 'Usuarios', icon: IconUsers },
      {
        href: '/configuracion/auditoria',
        label: 'Auditoría',
        icon: IconShield,
      },
      {
        href: '/configuracion/alertas',
        label: 'Reglas de alerta',
        icon: IconBell,
      },
    ],
  },
];

export function navItemActivo(item: NavItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/**
 * Migas de pan de una ruta: sección › módulo [› Detalle]. Se busca el
 * elemento del menú con el prefijo más largo (así `/tesoreria/conciliacion`
 * gana a `/tesoreria`).
 */
export function migasDeRuta(pathname: string): string[] {
  if (pathname === '/') return [NAV_PANEL.label];
  let mejor: { seccion: NavSection; item: NavItem } | null = null;
  for (const seccion of NAV_SECCIONES) {
    for (const item of seccion.items) {
      const coincide =
        pathname === item.href || pathname.startsWith(`${item.href}/`);
      if (coincide && (!mejor || item.href.length > mejor.item.href.length)) {
        mejor = { seccion, item };
      }
    }
  }
  if (!mejor) return [];
  const migas = [mejor.seccion.titulo, mejor.item.label];
  if (pathname.length > mejor.item.href.length + 1) migas.push('Detalle');
  return migas;
}
