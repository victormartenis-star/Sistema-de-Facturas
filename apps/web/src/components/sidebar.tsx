'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType } from 'react';
import {
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_LECTURA_AUDITORIA,
  USER_ROLES,
  tieneRol,
  type UserRole,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import {
  IconAlertTriangle,
  IconBell,
  IconBuilding,
  IconCalculator,
  IconCalendar,
  IconCheck,
  IconChart,
  IconClipboard,
  IconDashboard,
  IconEuro,
  IconFileText,
  IconClock,
  IconCube,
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
  IconWrench,
  type IconProps,
} from './icons';

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<IconProps>;
  exact?: boolean;
  roles?: readonly UserRole[];
}

const MAIN: NavItem[] = [
  { href: '/', label: 'Panel', icon: IconDashboard, exact: true },
];

const GESTION: NavItem[] = [
  { href: '/obras', label: 'Obras', icon: IconBuilding },
  { href: '/presupuestos', label: 'Presupuestos', icon: IconCalculator },
  { href: '/certificaciones', label: 'Certificaciones', icon: IconClipboard },
  { href: '/contactos', label: 'Contactos', icon: IconUsers },
  { href: '/documentos', label: 'Documentos', icon: IconFileText },
  { href: '/validacion', label: 'Validación IA', icon: IconSparkles },
  {
    href: '/auditoria-contratos',
    label: 'Auditoría de contratos',
    icon: IconGavel,
  },
  { href: '/comparativos', label: 'Comparativos', icon: IconTrendingUp },
  { href: '/partes', label: 'Partes diarios', icon: IconCalendar },
  { href: '/equipos', label: 'Maquinaria y equipos', icon: IconTruck },
  {
    href: '/maquinaria',
    label: 'Mantenimiento y explotación',
    icon: IconTruck,
  },
  {
    href: '/maquinaria/predictivo',
    label: 'Mantenimiento predictivo',
    icon: IconTruck,
  },
  {
    href: '/flota-leasing',
    label: 'Flota y leasing',
    icon: IconTruck,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  { href: '/trabajadores', label: 'Trabajadores', icon: IconUsers },
  { href: '/laboral', label: 'Laboral · PRL / CAE', icon: IconShield },
  { href: '/compras', label: 'Compras (P2P)', icon: IconClipboard },
  { href: '/pedidos', label: 'Pedidos', icon: IconClipboard },
  { href: '/aprobaciones', label: 'Aprobaciones', icon: IconCheck },
  { href: '/facturas', label: 'Facturas', icon: IconReceipt },
  {
    href: '/facturacion-electronica',
    label: 'E-factura y SII / VeriFactu',
    icon: IconReceipt,
  },
  {
    href: '/facturacion-b2b',
    label: 'Facturación B2B y transporte',
    icon: IconReceipt,
  },
  {
    href: '/aplicacion-cobros',
    label: 'Aplicación de cobros',
    icon: IconReceipt,
  },
  {
    href: '/propuestas-pago',
    label: 'Propuestas de pago',
    icon: IconReceipt,
  },
  { href: '/albaranes', label: 'Albaranes', icon: IconInbox },
  { href: '/tesoreria', label: 'Tesorería', icon: IconWallet },
  {
    href: '/cartera',
    label: 'Cartera clientes y proveedores',
    icon: IconWallet,
  },
  {
    href: '/riesgo-clientes',
    label: 'Riesgo de clientes y cobros',
    icon: IconWallet,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/riesgos',
    label: 'Riesgos y seguros',
    icon: IconShield,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/bancos',
    label: 'Financiación bancaria',
    icon: IconWallet,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  { href: '/tesoreria/talones', label: 'Talones y cheques', icon: IconWallet },
  { href: '/tesoreria/remesas', label: 'Remesas SEPA', icon: IconWallet },
  { href: '/tesoreria/obra', label: 'Tesorería por obra', icon: IconWallet },
  {
    href: '/tesoreria/conciliacion-asistida',
    label: 'Conciliación asistida',
    icon: IconWallet,
  },
  {
    href: '/tesoreria/liquidez',
    label: 'Previsión de liquidez',
    icon: IconWallet,
  },
  {
    href: '/tesoreria/liquidacion-automatica',
    label: 'Cobros y pagos automáticos',
    icon: IconWallet,
  },
  { href: '/avales', label: 'Avales y garantías', icon: IconShield },
  {
    href: '/project-system',
    label: 'Project System (retenciones)',
    icon: IconShield,
  },
  { href: '/margenes', label: 'Márgenes y presupuesto', icon: IconTrendingUp },
  {
    href: '/control-presupuestario',
    label: 'Control presupuestario por obra',
    icon: IconTrendingUp,
  },
  { href: '/copa', label: 'Cuadro ejecutivo CO-PA', icon: IconTrendingUp },
  {
    href: '/analitica-ejecutiva',
    label: 'Analítica ejecutiva (EVM)',
    icon: IconTrendingUp,
  },
  {
    href: '/economia-obras',
    label: 'Economía de obras',
    icon: IconEuro,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/compras-estrategicas',
    label: 'Compra estratégica',
    icon: IconClipboard,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/revision-precios',
    label: 'Revisión de precios',
    icon: IconEuro,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/comercial',
    label: 'Comercial',
    icon: IconTrendingUp,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/plan-financiero',
    label: 'Plan financiero',
    icon: IconChart,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/personal',
    label: 'Personal y productividad',
    icon: IconUsers,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/calidad-activos',
    label: 'Calidad de activos',
    icon: IconShield,
    roles: ROLES_INTERNOS,
  },
  { href: '/contabilidad', label: 'Contabilidad', icon: IconCalculator },
  {
    href: '/analisis-financiero',
    label: 'Análisis financiero',
    icon: IconChart,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/liquidez',
    label: 'Liquidez y morosidad',
    icon: IconWallet,
    roles: ROLES_INTERNOS,
  },
  {
    href: '/resultado',
    label: 'Resultado recurrente',
    icon: IconChart,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/fiscal',
    label: 'Fiscalidad (IVA y retenciones)',
    icon: IconFileText,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/sociedades',
    label: 'Impuesto sobre Sociedades',
    icon: IconFileText,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/umbrales',
    label: 'Umbrales y calendario legal',
    icon: IconGavel,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/vinculadas',
    label: 'Operaciones vinculadas',
    icon: IconUsers,
    roles: ROLES_LECTURA_ADMINISTRACION,
  },
  {
    href: '/cuentas-anuales',
    label: 'Cuentas anuales',
    icon: IconFileText,
    roles: ROLES_LECTURA_AUDITORIA,
  },
  {
    href: '/auditoria-externa',
    label: 'Auditoría externa',
    icon: IconClipboard,
    roles: ROLES_LECTURA_AUDITORIA,
  },
  { href: '/cierre-mensual', label: 'Cierre mensual', icon: IconCalculator },
  {
    href: '/cierre-ejercicio',
    label: 'Cierre del ejercicio',
    icon: IconCalculator,
  },
  {
    href: '/obra-en-curso',
    label: 'Obra en curso (cierre)',
    icon: IconCalculator,
  },
  { href: '/activos', label: 'Activos fijos', icon: IconCalculator },
  {
    href: '/consolidacion',
    label: 'Consolidación de grupo',
    icon: IconBuilding,
  },
  {
    href: '/control-analitico',
    label: 'Control analítico',
    icon: IconPercent,
  },
  { href: '/plan-costes', label: 'Plan de costes', icon: IconCalculator },
  { href: '/almacen', label: 'Almacén y stock', icon: IconCube },
  {
    href: '/tesoreria/conciliacion',
    label: 'Conciliación bancaria',
    icon: IconUpload,
  },
  { href: '/inversores', label: 'Inversores', icon: IconPercent },
  { href: '/promocion', label: 'Promoción y postventa', icon: IconHome },
  { href: '/esg', label: 'Sostenibilidad y RCD', icon: IconLeaf },
  { href: '/fichajes', label: 'Fichajes', icon: IconClock },
  { href: '/checklist-prl', label: 'Checklist PRL', icon: IconShield },
  { href: '/cumplimiento', label: 'Homologación', icon: IconLock },
  { href: '/homologacion/alertas', label: 'Alertas PRL', icon: IconBell },
  { href: '/permisos', label: 'Permisos y licencias', icon: IconFileText },
  { href: '/contratos', label: 'Contratos de obra', icon: IconEuro },
  {
    href: '/subcontratas',
    label: 'Certificaciones de subcontrata',
    icon: IconWrench,
  },
  { href: '/co-pa', label: 'Rentabilidad y reparto ABC', icon: IconPercent },
  {
    href: '/contradictorios',
    label: 'Contradictorios y Modificados',
    icon: IconClipboard,
  },
  { href: '/actas-recepcion', label: 'Actas de recepción', icon: IconCheck },
  {
    href: '/incidencias-prl',
    label: 'Incidencias PRL',
    icon: IconAlertTriangle,
  },
  { href: '/informes', label: 'Informes', icon: IconChart },
];

const CONFIGURACION: NavItem[] = [
  { href: '/configuracion/usuarios', label: 'Usuarios', icon: IconUsers },
  { href: '/configuracion/auditoria', label: 'Auditoría', icon: IconShield },
  { href: '/configuracion/alertas', label: 'Reglas de alerta', icon: IconBell },
];

/** Módulos previstos en la hoja de ruta que aún no están construidos. */
const PROXIMAMENTE: { label: string; icon: ComponentType<IconProps> }[] = [];

function SectionTitle({ children }: { children: string }) {
  return (
    <p className="mt-6 mb-2 hidden px-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase lg:block">
      {children}
    </p>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();

  const auditor = user?.role === 'auditor';

  const isActive = (item: NavItem) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href);

  const renderItem = (item: NavItem) => {
    // El auditor externo solo ve lo que lo nombra.
    if (!tieneRol(user?.role, item.roles ?? (auditor ? [] : USER_ROLES)))
      return null;
    const active = isActive(item);
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        title={item.label}
        className={`flex items-center justify-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition lg:justify-start ${
          active
            ? 'bg-amber-500/15 text-amber-300'
            : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
        }`}
      >
        <Icon size={18} className="shrink-0" />
        <span className="hidden lg:inline">{item.label}</span>
      </Link>
    );
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-16 flex-col border-r border-white/10 bg-slate-900 lg:w-56">
      {/* Logo */}
      <div className="flex h-16 items-center justify-center gap-3 border-b border-white/10 px-3 lg:justify-start lg:px-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-sm font-bold text-white shadow-lg shadow-amber-500/25">
          SF
        </span>
        <div className="hidden min-w-0 lg:block">
          <p className="truncate text-sm font-semibold text-white">
            Sistema de Facturas
          </p>
          <p className="text-[11px] text-slate-500">ERP Construcción</p>
        </div>
      </div>

      {/* Navegación */}
      <nav className="flex-1 overflow-y-auto px-2 py-4 lg:px-3">
        <div className="space-y-1">{MAIN.map(renderItem)}</div>

        <SectionTitle>Gestión</SectionTitle>
        <div className="space-y-1">{GESTION.map(renderItem)}</div>

        {!auditor && <SectionTitle>Configuración</SectionTitle>}
        <div className="space-y-1">{CONFIGURACION.map(renderItem)}</div>

        {!auditor && <SectionTitle>Próximamente</SectionTitle>}
        <div className="space-y-1">
          {PROXIMAMENTE.map(({ label, icon: Icon }) => (
            <div
              key={label}
              title={`${label} (próximamente)`}
              className="flex cursor-not-allowed items-center justify-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 lg:justify-start"
            >
              <Icon size={18} className="shrink-0" />
              <span className="hidden flex-1 lg:inline">{label}</span>
              <IconLock size={12} className="hidden text-slate-700 lg:block" />
            </div>
          ))}
        </div>
      </nav>

      {/* Pie */}
      <div className="border-t border-white/10 px-4 py-3">
        <p className="hidden text-[11px] text-slate-500 lg:block">
          v0.1 · Fase 1
        </p>
        <p className="text-center text-[11px] text-slate-600 lg:hidden">v0.1</p>
      </div>
    </aside>
  );
}
