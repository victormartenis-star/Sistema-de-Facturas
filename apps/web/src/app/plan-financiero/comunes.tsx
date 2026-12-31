'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  PARAMETROS_PLAN,
  type PalancasPlanDto,
  type PlanFinancieroDto,
  type ResumenPlanDto,
  type UserDto,
} from '@erp/shared';
import { btnGhostCls } from '@/components/ui';
import { planFinancieroApi } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import {
  NOMBRE_TIPO_PLAN,
  camposDePalancas,
  entradaDeFormulario,
  type FormPlan,
} from '@/lib/plan-financiero';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { useCambio } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';

export interface Props69 {
  usuario: UserDto;
}

export const useCambio69 = <T,>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
) => useCambio(fn, alTerminar, 'fase69');

export const Kpi = ({ t, v, id }: { t: string; v: string; id: string }) => (
  <div
    data-testid={id}
    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
  >
    <p className="text-xs text-slate-500">{t}</p>
    <p className="text-xl font-semibold tabular-nums">{v}</p>
  </div>
);

export const textoMesesCaja = (r: Pick<ResumenPlanDto, 'mesesDeCaja'>) =>
  r.mesesDeCaja.aguantaTodo
    ? `${r.mesesDeCaja.meses} (todo el plan)`
    : `${r.mesesDeCaja.meses} (rotura en ${r.mesesDeCaja.rotura})`;

export function ResumenKpis({ r }: { r: ResumenPlanDto }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi id="kpi-ventas" t="Ventas" v={importe68(r.ventas)} />
      <Kpi id="kpi-ebitda" t="EBITDA" v={importe68(r.ebitda)} />
      <Kpi id="kpi-resultado" t="Resultado" v={importe68(r.resultado)} />
      <Kpi id="kpi-caja-final" t="Caja final" v={importe68(r.cajaFinal)} />
      <Kpi
        id="kpi-caja-minima"
        t={`Caja mínima (${r.cajaMinima.periodo})`}
        v={importe68(r.cajaMinima.caja)}
      />
      <Kpi id="kpi-meses-caja" t="Meses de caja" v={textoMesesCaja(r)} />
    </div>
  );
}

const VACIO: FormPlan = {
  codigo: '',
  nombre: '',
  tipo: 'presupuesto',
  inicio: '',
  meses: '12',
  ventas: '',
  costeVentas: '',
  personal: '',
  estructura: '',
  amortizacion: '0',
  pmc: '60',
  pmp: '60',
  interes: '0',
  amortizacionDeuda: '0',
  cajaMinima: '0',
  notas: '',
};

/** Alta (con sugerencias del ERP) o corrección de un borrador. */
export function ModalPlan({
  existente,
  onCerrar,
}: {
  existente?: { plan: PlanFinancieroDto; palancas: PalancasPlanDto };
  onCerrar: () => void;
}) {
  const [f, setF] = useState<FormPlan>(() =>
    existente
      ? {
          ...VACIO,
          codigo: existente.plan.code,
          nombre: existente.plan.name,
          tipo: existente.plan.kind,
          inicio: existente.plan.startMonth,
          meses: String(existente.plan.months),
          notas: existente.plan.notes ?? '',
          ...camposDePalancas(existente.palancas),
        }
      : VACIO,
  );
  const poner = (k: keyof FormPlan) => (v: string) =>
    setF((x) => ({ ...x, [k]: v }));
  const fuentes = useMutation({
    mutationFn: () => planFinancieroApi.fuentes(f.inicio, Number(f.meses)),
    onSuccess: (d) => setF((x) => ({ ...x, ...camposDePalancas(d.palancas) })),
  });
  const { datos, error } = entradaDeFormulario(f, {
    base: existente?.palancas,
    apertura:
      existente?.plan.openingSource === 'manual'
        ? existente.plan.opening
        : null,
  });
  const guardar = useCambio69(
    (d: NonNullable<typeof datos>, clave) =>
      planFinancieroApi.guardar(
        d,
        clave,
        existente && {
          id: existente.plan.id,
          version: existente.plan.version,
        },
      ),
    () => {
      onCerrar();
      return existente ? 'Plan recalculado' : 'Plan creado y calculado';
    },
  );
  const meses = Object.fromEntries(
    Array.from(
      { length: PARAMETROS_PLAN.mesesMax - PARAMETROS_PLAN.mesesMin + 1 },
      (_, i) => {
        const n = String(PARAMETROS_PLAN.mesesMin + i);
        return [n, `${n} meses`];
      },
    ),
  );
  return (
    <ModalFormulario
      titulo={existente ? `Corregir ${existente.plan.code}` : 'Nuevo plan'}
      texto={existente ? 'Guardar y recalcular' : 'Crear y calcular'}
      datos={datos}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Campo etiqueta="Código" valor={f.codigo} onCambio={poner('codigo')} />
        <Campo etiqueta="Nombre" valor={f.nombre} onCambio={poner('nombre')} />
        <Selector
          etiqueta="Tipo"
          valor={f.tipo}
          onCambio={(v) => setF((x) => ({ ...x, tipo: v }))}
          opciones={NOMBRE_TIPO_PLAN}
        />
        <Campo
          etiqueta="Primer mes (AAAA-MM)"
          valor={f.inicio}
          onCambio={poner('inicio')}
          placeholder="2027-01"
        />
        <Selector
          etiqueta="Horizonte"
          valor={f.meses}
          onCambio={poner('meses')}
          opciones={meses}
        />
        {!existente && (
          <div className="flex items-end">
            <button
              type="button"
              className={btnGhostCls}
              disabled={!/^\d{4}-\d{2}$/.test(f.inicio) || fuentes.isPending}
              onClick={() => fuentes.mutate()}
            >
              Sugerir desde el ERP
            </button>
          </div>
        )}
      </div>
      <AvisoError error={fuentes.error} />
      {fuentes.data && (
        <p className="text-sm text-slate-600" data-testid="fuentes">
          Ventas de la cartera contratada más el embudo ponderado; coste,
          personal, estructura y plazos de los últimos 12 meses del mayor.
          {!fuentes.data.aperturaCuadra &&
            ' Atención: el balance del mayor al mes anterior no cuadra; el plan no podrá calcularse hasta revisar la contabilidad.'}
        </p>
      )}
      <Area
        etiqueta="Ventas sin IVA (€): un importe para todos los meses o uno por línea"
        valor={f.ventas}
        onCambio={poner('ventas')}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo
          etiqueta="Coste de ventas (% s/ventas)"
          valor={f.costeVentas}
          onCambio={poner('costeVentas')}
        />
        <Campo
          etiqueta="Personal mensual (€)"
          valor={f.personal}
          onCambio={poner('personal')}
        />
        <Campo
          etiqueta="Estructura mensual (€)"
          valor={f.estructura}
          onCambio={poner('estructura')}
        />
        <Campo
          etiqueta="Amortización mensual (€)"
          valor={f.amortizacion}
          onCambio={poner('amortizacion')}
        />
        <Campo
          etiqueta="Cobro a clientes (días)"
          valor={f.pmc}
          onCambio={poner('pmc')}
        />
        <Campo
          etiqueta="Pago a proveedores (días)"
          valor={f.pmp}
          onCambio={poner('pmp')}
        />
        <Campo
          etiqueta="Tipo de interés anual (%)"
          valor={f.interes}
          onCambio={poner('interes')}
        />
        <Campo
          etiqueta="Devolución de deuda mensual (€)"
          valor={f.amortizacionDeuda}
          onCambio={poner('amortizacionDeuda')}
        />
        <Campo
          etiqueta="Caja mínima exigida (€)"
          valor={f.cajaMinima}
          onCambio={poner('cajaMinima')}
        />
      </div>
      <Area etiqueta="Notas" valor={f.notas} onCambio={poner('notas')} />
      <p className="text-xs text-slate-500">
        {existente?.plan.openingSource === 'manual'
          ? 'Se mantiene el balance de partida escrito al crear el plan.'
          : 'Balance de partida: el del mayor al cierre del mes anterior.'}
      </p>
      {error && (
        <p role="status" className="text-sm text-amber-700">
          {error}
        </p>
      )}
    </ModalFormulario>
  );
}
