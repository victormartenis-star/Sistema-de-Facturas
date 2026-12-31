'use client';

import { useEffect, useState } from 'react';
import { eurosCentimos } from '@/lib/importes';
import {
  EVENTO_AVISO_PLAN,
  tituloAviso,
  type AvisoPlan,
} from '@/lib/plan-costes';
import { Modal, btnPrimaryCls } from './ui';

/**
 * Opción 4 · Fase 41 — Aviso emergente del control preventivo del plan de
 * costes. Escucha los avisos que publica el cliente de la API (cabecera
 * `X-Budget-Warning`) y los bloqueos (`COST_PLAN_EXCEEDED`,
 * `COST_PLAN_CATCH_ALL_ACCOUNT`) en cualquier pantalla: pedidos, facturas…
 */
export function AvisoPlanCostes() {
  const [avisos, setAvisos] = useState<AvisoPlan[]>([]);
  useEffect(() => {
    const oir = (e: Event) => {
      const nuevos = (e as CustomEvent<AvisoPlan[]>).detail;
      if (Array.isArray(nuevos) && nuevos.length > 0) setAvisos(nuevos);
    };
    window.addEventListener(EVENTO_AVISO_PLAN, oir);
    return () => window.removeEventListener(EVENTO_AVISO_PLAN, oir);
  }, []);
  const bloqueo = avisos.some((a) => a.tipo === 'bloqueo');
  return (
    <Modal
      open={avisos.length > 0}
      title={
        bloqueo
          ? 'Operación bloqueada por el plan de costes'
          : 'Aviso del plan de costes'
      }
      onClose={() => setAvisos([])}
    >
      <ul className="space-y-3" data-testid="aviso-plan-costes">
        {avisos.map((a, i) => (
          <li
            key={`${a.codigo}-${i}`}
            role={a.tipo === 'bloqueo' ? 'alert' : 'status'}
            className={`rounded-xl border px-4 py-3 text-sm ${
              a.tipo === 'bloqueo'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            <p className="font-semibold">{tituloAviso(a)}</p>
            {a.mensaje && <p className="mt-1">{a.mensaje}</p>}
            {a.excesoCentimos && (
              <p className="mt-1">
                Exceso sobre el plan: {eurosCentimos(a.excesoCentimos)}
                {a.cuenta ? ` (cuenta ${a.cuenta})` : ''}
              </p>
            )}
            <p className="mt-1 text-xs opacity-80">Código: {a.codigo}</p>
            {a.tipo === 'bloqueo' && (
              <p className="mt-1 text-xs">
                Un aprobador (administración o dirección) puede autorizar el
                exceso al registrar la operación.
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex justify-end">
        <button className={btnPrimaryCls} onClick={() => setAvisos([])}>
          Entendido
        </button>
      </div>
    </Modal>
  );
}
