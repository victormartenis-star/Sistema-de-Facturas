'use client';

import Link from 'next/link';
import type { FormEvent, ReactNode } from 'react';
import { btnPrimaryCls, inputCls } from '@/components/ui';

export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-screen bg-white">
      {/* Panel de marca (solo escritorio) */}
      <aside className="hidden w-[42%] max-w-xl flex-col justify-between bg-brand-950 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded bg-white text-base font-bold text-brand-950">
            D
          </span>
          <div className="leading-tight">
            <p className="text-base font-semibold tracking-[0.14em]">DINTEL</p>
            <p className="text-xs tracking-wide text-slate-400">
              ERP Construcción
            </p>
          </div>
        </div>
        <div>
          <p className="max-w-sm text-2xl leading-snug font-light text-slate-100">
            Gestión integral de obra: producción, compras, finanzas y prevención
            en un solo sistema.
          </p>
          <div className="mt-8 h-px w-16 bg-brand-400" />
        </div>
        <p className="text-xs text-slate-500">
          © {new Date().getFullYear()} Dintel
        </p>
      </aside>

      {/* Formulario */}
      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded bg-brand-950 text-sm font-bold text-white">
              D
            </span>
            <p className="text-sm font-semibold tracking-[0.14em] text-brand-950">
              DINTEL
            </p>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">{subtitle}</p>
          <div className="mt-8">{children}</div>
          {footer && (
            <p className="mt-8 border-t border-slate-200 pt-6 text-sm text-slate-500">
              {footer}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

export function AuthField({
  label,
  id,
  type = 'text',
  autoComplete,
  value,
  onChange,
  required = true,
  minLength,
}: {
  label: string;
  id: string;
  type?: string;
  autoComplete?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  minLength?: number;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        required={required}
        minLength={minLength}
        className={`${inputCls} w-full`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function AuthSubmit({
  loading,
  children,
}: {
  loading: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={loading}
      className={`${btnPrimaryCls} h-10 w-full justify-center disabled:opacity-60`}
    >
      {loading ? 'Espera…' : children}
    </button>
  );
}

export function AuthForm({
  onSubmit,
  children,
}: {
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {children}
    </form>
  );
}

export function AuthSwitchLink({
  prompt,
  href,
  label,
}: {
  prompt: string;
  href: string;
  label: string;
}) {
  return (
    <>
      {prompt}{' '}
      <Link href={href} className="font-medium text-brand-700 hover:underline">
        {label}
      </Link>
    </>
  );
}

/** Auth0 Universal Login cuando hay dominio + client id públicos. */
export function Auth0Button() {
  const domain = process.env.NEXT_PUBLIC_AUTH0_DOMAIN;
  const clientId = process.env.NEXT_PUBLIC_AUTH0_CLIENT_ID;
  const audience = process.env.NEXT_PUBLIC_AUTH0_AUDIENCE;

  if (!domain || !clientId) {
    return (
      <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs text-slate-500">
        Auth0 opcional: define{' '}
        <code className="text-[11px]">NEXT_PUBLIC_AUTH0_DOMAIN</code> y{' '}
        <code className="text-[11px]">NEXT_PUBLIC_AUTH0_CLIENT_ID</code>
      </p>
    );
  }

  const redirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/login/callback`
      : '';
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile email',
    ...(audience ? { audience } : {}),
  });
  const href = `https://${domain}/authorize?${params}`;

  return (
    <a
      href={href}
      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
    >
      Continuar con Auth0
    </a>
  );
}
