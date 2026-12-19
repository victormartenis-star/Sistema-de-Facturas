'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  PARAMETROS_PLAN,
  simularPlanSchema,
  type DecisionInput,
  type SimularPlanInput,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import { planFinancieroApi } from '@/lib/api';
import { centimos68, importe68, margenDe } from '@/lib/comercial';
import { usePermisos } from '@/lib/permisos';
import { diasDe } from '@/lib/plan-financiero';
import { pbDe } from '@/lib/revision-precios';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Selector } from '../vinculadas/comunes';
import { Kpi } from './comunes';

const TIPOS_DECISION = {
  dividendo: 'Pagar un dividendo',
  inversion: 'Invertir',
  plazo_pago: 'Cambiar el plazo de pago a proveedores',
  contratacion: 'Contratar personal',
  licitacion: 'Ganar una licitación',
} as const;
type TipoDecision = keyof typeof TIPOS_DECISION;

const NOMBRE_TENSION: Record<string, string> = {
  caida_ventas: 'Caída de ventas',
  impago_cliente: 'Impago de un cliente',
  sin_financiacion_proveedores: 'Proveedores al contado',
};

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;
const cents = (t: string) => (t.trim() ? centimos68(t) : null);

/** Campos de la decisión que se está escribiendo → decisión válida o nula. */
function decisionDe(
  tipo: TipoDecision,
  c: Record<
    'importe' | 'periodo' | 'dias' | 'meses' | 'margen' | 'financiada',
    string
  >,
): DecisionInput | null {
  const importe = cents(c.importe);
  const periodo = PERIODO.test(c.periodo.trim()) ? c.periodo.trim() : null;
  switch (tipo) {
    case 'dividendo':
      return importe && periodo
        ? { tipo, importeCentimos: importe, periodo }
        : null;
    case 'inversion': {
      const financiada = c.financiada.trim() ? cents(c.financiada) : undefined;
      if (!importe || !periodo || financiada === null) return null;
      return {
        tipo,
        importeCentimos: importe,
        periodo,
        ...(financiada && { financiadaCentimos: financiada }),
      };
    }
    case 'plazo_pago': {
      const dias = diasDe(c.dias);
      return dias === null ? null : { tipo, dias };
    }
    case 'contratacion':
      return importe && periodo
        ? { tipo, costeMensualCentimos: importe, desde: periodo }
        : null;
    case 'licitacion': {
      const meses = Number(c.meses);
      const margen = margenDe(c.margen);
      return importe &&
        periodo &&
        Number.isInteger(meses) &&
        meses >= 1 &&
        margen !== null
        ? {
            tipo,
            importeCentimos: importe,
            desde: periodo,
            meses,
            margenPb: margen,
          }
        : null;
    }
  }
}

const describir = (d: DecisionInput) => {
  switch (d.tipo) {
    case 'dividendo':
      return `Dividendo de ${importe68(d.importeCentimos)} en ${d.periodo}`;
    case 'inversion':
      return `Inversión de ${importe68(d.importeCentimos)} en ${d.periodo}${d.financiadaCentimos ? `, financiada ${importe68(d.financiadaCentimos)}` : ''}`;
    case 'plazo_pago':
      return `Pago a proveedores a ${d.dias} días`;
    case 'contratacion':
      return `Contratación de ${importe68(d.costeMensualCentimos)}/mes desde ${d.desde}`;
    case 'licitacion':
      return `Licitación de ${importe68(d.importeCentimos)} desde ${d.desde} en ${d.meses} meses`;
  }
};

export function Simulacion({ id, inicio }: { id: string; inicio: string }) {
  const { can } = usePermisos();
  const [tipo, setTipo] = useState<TipoDecision>('dividendo');
  const [c, setC] = useState({
    importe: '',
    periodo: inicio,
    dias: '',
    meses: '12',
    margen: '10',
    financiada: '',
  });
  const [decisiones, setDecisiones] = useState<DecisionInput[]>([]);
  const [caida, setCaida] = useState('');
  const [impago, setImpago] = useState({ importe: '', periodo: '' });
  const [contado, setContado] = useState(false);
  const [dividendo, setDividendo] = useState({ periodo: '', cajaMinima: '' });
  const simular = useMutation({
    mutationFn: (d: SimularPlanInput) => planFinancieroApi.simular(id, d),
  });
  if (!can('editar', 'plan_financiero'))
    return (
      <p className="text-sm text-slate-600">
        La simulación es de administración y dirección.
      </p>
    );
  const poner = (k: keyof typeof c) => (v: string) =>
    setC((x) => ({ ...x, [k]: v }));
  const nueva = decisionDe(tipo, c);
  // Un campo escrito que no se entiende llega como nulo al contrato y bloquea
  // la simulación: nunca se omite ni se toma por cero.
  const hayImpago = !!(impago.importe.trim() || impago.periodo.trim());
  const hayDividendo = !!(
    dividendo.periodo.trim() || dividendo.cajaMinima.trim()
  );
  const algoEscrito =
    decisiones.length > 0 ||
    !!caida.trim() ||
    hayImpago ||
    contado ||
    hayDividendo;
  const entrada = simularPlanSchema.safeParse({
    decisiones,
    tensiones: [
      ...(caida.trim() ? [{ tipo: 'caida_ventas', pb: pbDe(caida) }] : []),
      ...(hayImpago
        ? [
            {
              tipo: 'impago_cliente',
              importeCentimos: cents(impago.importe),
              periodo: impago.periodo.trim(),
            },
          ]
        : []),
      ...(contado ? [{ tipo: 'sin_financiacion_proveedores' }] : []),
    ],
    ...(hayDividendo && {
      dividendo: {
        periodo: dividendo.periodo.trim(),
        cajaMinimaCentimos: dividendo.cajaMinima.trim()
          ? cents(dividendo.cajaMinima)
          : '0',
      },
    }),
  });
  const r = simular.data;
  return (
    <div className="space-y-5">
      <section
        aria-label="Decisiones"
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
      >
        <h3 className="font-semibold">Decisiones a simular</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <Selector
            etiqueta="Decisión"
            valor={tipo}
            onCambio={setTipo}
            opciones={TIPOS_DECISION}
          />
          {tipo === 'plazo_pago' ? (
            <Campo
              etiqueta="Días de pago"
              valor={c.dias}
              onCambio={poner('dias')}
            />
          ) : (
            <>
              <Campo
                etiqueta={
                  tipo === 'contratacion' ? 'Coste mensual (€)' : 'Importe (€)'
                }
                valor={c.importe}
                onCambio={poner('importe')}
              />
              <Campo
                etiqueta="Mes (AAAA-MM)"
                valor={c.periodo}
                onCambio={poner('periodo')}
              />
            </>
          )}
          {tipo === 'inversion' && (
            <Campo
              etiqueta="Financiada con deuda (€)"
              valor={c.financiada}
              onCambio={poner('financiada')}
            />
          )}
          {tipo === 'licitacion' && (
            <>
              <Campo
                etiqueta="Meses de obra"
                valor={c.meses}
                onCambio={poner('meses')}
              />
              <Campo
                etiqueta="Margen (%)"
                valor={c.margen}
                onCambio={poner('margen')}
              />
            </>
          )}
        </div>
        <button
          type="button"
          className={btnGhostCls}
          disabled={
            !nueva || decisiones.length >= PARAMETROS_PLAN.maxDecisiones
          }
          onClick={() => nueva && setDecisiones((x) => [...x, nueva])}
        >
          Añadir decisión
        </button>
        {decisiones.length > 0 && (
          <ul className="space-y-1 text-sm" aria-label="Decisiones añadidas">
            {decisiones.map((d, i) => (
              <li key={i} className="flex items-center gap-2">
                {describir(d)}
                <button
                  type="button"
                  className="text-xs text-red-700 underline"
                  onClick={() =>
                    setDecisiones((x) => x.filter((_, j) => j !== i))
                  }
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section
        aria-label="Tensiones y dividendo"
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
      >
        <h3 className="font-semibold">Pruebas de tensión y dividendo</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <Campo
            etiqueta="Caída de ventas (%)"
            valor={caida}
            onCambio={setCaida}
          />
          <Campo
            etiqueta="Impago de cliente (€)"
            valor={impago.importe}
            onCambio={(v) => setImpago((x) => ({ ...x, importe: v }))}
          />
          <Campo
            etiqueta="Mes del impago (AAAA-MM)"
            valor={impago.periodo}
            onCambio={(v) => setImpago((x) => ({ ...x, periodo: v }))}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={contado}
              onChange={(e) => setContado(e.target.checked)}
            />
            Proveedores al contado
          </label>
          <Campo
            etiqueta="Dividendo máximo en el mes (AAAA-MM)"
            valor={dividendo.periodo}
            onCambio={(v) => setDividendo((x) => ({ ...x, periodo: v }))}
          />
          <Campo
            etiqueta="Caja mínima tras el dividendo (€)"
            valor={dividendo.cajaMinima}
            onCambio={(v) => setDividendo((x) => ({ ...x, cajaMinima: v }))}
          />
        </div>
      </section>
      <button
        type="button"
        className={btnPrimaryCls}
        disabled={!entrada.success || simular.isPending}
        onClick={() => entrada.success && simular.mutate(entrada.data)}
      >
        Simular (no guarda nada)
      </button>
      {algoEscrito && !entrada.success && (
        <p role="status" className="text-sm text-amber-700">
          Hay un dato que no se entiende: revisa importes (€), porcentajes y
          meses (AAAA-MM).
        </p>
      )}
      <AvisoError error={simular.error} />
      {r && (
        <div className="space-y-4" data-testid="simulacion">
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi
              id="sim-caja-base"
              t="Caja final del plan"
              v={importe68(r.base.resumen.cajaFinal)}
            />
            {r.decisiones && (
              <>
                <Kpi
                  id="sim-efecto-caja"
                  t="Efecto en caja final"
                  v={importe68(r.decisiones.efecto.cajaFinal)}
                />
                <Kpi
                  id="sim-efecto-resultado"
                  t="Efecto en resultado"
                  v={importe68(r.decisiones.efecto.resultado)}
                />
                <Kpi
                  id="sim-meses-caja"
                  t="Meses de caja con las decisiones"
                  v={
                    r.decisiones.mesesDeCaja.aguantaTodo
                      ? `${r.decisiones.mesesDeCaja.meses} (todo el plan)`
                      : `${r.decisiones.mesesDeCaja.meses} (rotura en ${r.decisiones.mesesDeCaja.rotura})`
                  }
                />
              </>
            )}
            {r.dividendo && (
              <Kpi
                id="sim-dividendo"
                t={`Dividendo máximo (limita ${r.dividendo.limitadoPor} en ${r.dividendo.mesLimitante})`}
                v={importe68(r.dividendo.maximoCentimos)}
              />
            )}
          </div>
          {r.tensiones.length > 0 && (
            <Tabla
              nombre="Pruebas de tensión"
              columnas={[
                'Tensión',
                'Caja final',
                'Efecto caja final',
                'Efecto caja mínima',
                'Meses de caja',
              ]}
            >
              {r.tensiones.map((t, i) => (
                <tr key={i}>
                  <th scope="row" className={`${celda} text-left font-medium`}>
                    {NOMBRE_TENSION[t.tension.tipo] ?? t.tension.tipo}
                  </th>
                  <td className={cifra}>{importe68(t.resumen.cajaFinal)}</td>
                  <td className={cifra}>{importe68(t.efectoCajaFinal)}</td>
                  <td className={cifra}>{importe68(t.efectoCajaMinima)}</td>
                  <td className={cifra}>
                    {t.mesesDeCaja.aguantaTodo
                      ? `${t.mesesDeCaja.meses} (todo el plan)`
                      : `${t.mesesDeCaja.meses} (rotura en ${t.mesesDeCaja.rotura})`}
                  </td>
                </tr>
              ))}
            </Tabla>
          )}
        </div>
      )}
    </div>
  );
}
