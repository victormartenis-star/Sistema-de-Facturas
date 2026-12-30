'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  reestimarPlanSchema,
  type EscenarioPlan,
  type MesPlanDto,
  type PlanDetalleDto,
  hoyMadrid,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { planFinancieroApi } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import {
  ESTADO_PLAN,
  NOMBRE_ESCENARIO,
  NOMBRE_TIPO_PLAN,
} from '@/lib/plan-financiero';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Selector } from '../vinculadas/comunes';
import {
  ModalPlan,
  ResumenKpis,
  textoMesesCaja,
  useCambio69,
  type Props69,
} from './comunes';
import { Simulacion } from './simulacion';

const PESTANAS = {
  estados: 'Estados mensuales',
  comparativa: 'Comparativa',
  escenarios: 'Escenarios',
  simulacion: 'Simulación y tensión',
} as const;
type Pestana = keyof typeof PESTANAS;

type Accion = 'editar' | 'aprobar' | 'reestimar' | 'escenario';

export function Ficha({
  usuario,
  id,
  onAbrir,
  onVolver,
}: Props69 & {
  id: string;
  onAbrir: (id: string) => void;
  onVolver: () => void;
}) {
  const { can } = usePermisos();
  const [pestana, setPestana] = useState<Pestana>('estados');
  const [accion, setAccion] = useState<Accion | null>(null);
  const q = useQuery({
    queryKey: ['fase69', 'plan', usuario.companyId, usuario.id, id],
    queryFn: () => planFinancieroApi.detalle(id),
    retry: false,
  });
  const d = q.data;
  const p = d?.plan;
  const esBase = p?.scenario === 'base';
  const aprobable =
    p?.kind === 'presupuesto' && esBase && p.status === 'borrador';
  const cerrar = () => setAccion(null);
  return (
    <>
      <button type="button" className={btnGhostCls} onClick={onVolver}>
        ← Volver a los planes
      </button>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {d && p && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">
              {p.code} · {p.name}
            </h2>
            <Etiqueta {...ESTADO_PLAN[p.status]} />
            <span className="text-sm text-slate-600">
              {NOMBRE_TIPO_PLAN[p.kind]} · {NOMBRE_ESCENARIO[p.scenario]} ·{' '}
              {p.startMonth}, {p.months} meses
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {p.status === 'borrador' && can('editar', 'plan_financiero') && (
              <button
                type="button"
                className={btnGhostCls}
                onClick={() => setAccion('editar')}
              >
                Corregir palancas
              </button>
            )}
            {aprobable && can('cambiarEstado', 'plan_financiero') && (
              <button
                type="button"
                className={btnPrimaryCls}
                onClick={() => setAccion('aprobar')}
              >
                Aprobar presupuesto
              </button>
            )}
            {can('editar', 'plan_financiero') && (
              <button
                type="button"
                className={btnGhostCls}
                onClick={() => setAccion('reestimar')}
              >
                Reestimar tras el cierre
              </button>
            )}
            {esBase && can('crear', 'plan_financiero') && (
              <button
                type="button"
                className={btnGhostCls}
                onClick={() => setAccion('escenario')}
              >
                Añadir escenario
              </button>
            )}
          </div>
          {p.status === 'aprobado' && (
            <p className="text-sm text-slate-600" data-testid="congelado">
              Presupuesto aprobado el{' '}
              {p.approvedAt && hoyMadrid(new Date(p.approvedAt))}: su cálculo
              queda congelado y es la referencia de la comparativa.
            </p>
          )}
          {d.calculo ? (
            <>
              {!d.calculo.actualizado && (
                <p role="status" className="text-sm text-amber-700">
                  El cálculo no corresponde a la última versión del plan.
                </p>
              )}
              <ResumenKpis r={d.calculo.resumen} />
            </>
          ) : (
            <p className="text-sm text-slate-600">El plan no tiene cálculo.</p>
          )}
          <nav aria-label="Apartados del plan" className="flex flex-wrap gap-1">
            {(Object.keys(PESTANAS) as Pestana[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-current={k === pestana ? 'page' : undefined}
                className={k === pestana ? btnPrimaryCls : btnGhostCls}
                onClick={() => setPestana(k)}
              >
                {PESTANAS[k]}
              </button>
            ))}
          </nav>
          {pestana === 'estados' && <Estados meses={d.calculo?.meses ?? []} />}
          {pestana === 'comparativa' && (
            <Comparativa usuario={usuario} id={id} />
          )}
          {pestana === 'escenarios' && <Escenarios d={d} onAbrir={onAbrir} />}
          {pestana === 'simulacion' && (
            <Simulacion id={id} inicio={p.startMonth} />
          )}
        </>
      )}
      {d && accion === 'editar' && (
        <ModalPlan existente={d} onCerrar={cerrar} />
      )}
      {d && accion === 'aprobar' && <ModalAprobar d={d} onCerrar={cerrar} />}
      {d && accion === 'reestimar' && (
        <ModalReestimar id={id} onCerrar={cerrar} />
      )}
      {d && accion === 'escenario' && (
        <ModalEscenario d={d} onCerrar={cerrar} />
      )}
    </>
  );
}

const ESTADOS_FIN = {
  pyg: {
    texto: 'Cuenta de resultados',
    conceptos: {
      ventas: 'Ventas',
      costeVentas: 'Coste de ventas',
      margenBruto: 'Margen bruto',
      personal: 'Personal',
      estructura: 'Estructura',
      ebitda: 'EBITDA',
      amortizacion: 'Amortización',
      gastosFinancieros: 'Gastos financieros',
      impuesto: 'Impuesto',
      resultado: 'Resultado',
    },
  },
  tesoreria: {
    texto: 'Tesorería',
    conceptos: {
      cobros: 'Cobros',
      pagosProveedores: 'Pagos a proveedores',
      pagosPersonal: 'Pagos de personal',
      pagoImpuesto: 'Pago del impuesto',
      intereses: 'Intereses',
      inversiones: 'Inversiones',
      financiacionNeta: 'Financiación neta',
      dividendos: 'Dividendos',
      flujoNeto: 'Flujo neto',
      cajaFinal: 'Caja final',
    },
  },
  balance: {
    texto: 'Balance',
    conceptos: {
      caja: 'Caja',
      clientes: 'Clientes',
      inmovilizado: 'Inmovilizado',
      proveedores: 'Proveedores',
      deuda: 'Deuda',
      impuestoPendiente: 'Impuesto pendiente',
      patrimonioNeto: 'Patrimonio neto',
      descuadre: 'Descuadre',
    },
  },
} as const;
type EstadoFin = keyof typeof ESTADOS_FIN;

function Estados({ meses }: { meses: MesPlanDto[] }) {
  const [estado, setEstado] = useState<EstadoFin>('pyg');
  const conceptos = ESTADOS_FIN[estado].conceptos as Record<string, string>;
  const opciones = Object.fromEntries(
    Object.entries(ESTADOS_FIN).map(([k, v]) => [k, v.texto]),
  ) as Record<EstadoFin, string>;
  return (
    <>
      <div className="w-60">
        <Selector
          etiqueta="Estado financiero"
          valor={estado}
          onCambio={setEstado}
          opciones={opciones}
        />
      </div>
      <Tabla
        nombre={ESTADOS_FIN[estado].texto}
        columnas={['Mes', ...Object.values(conceptos)]}
      >
        {meses.map((m) => {
          const fila = m[estado];
          return (
            <tr key={m.periodo}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {m.periodo}
                {m.origen === 'real' && (
                  <span className="ml-1 text-xs text-slate-500">(real)</span>
                )}
              </th>
              {Object.keys(conceptos).map((k) => (
                <td key={k} className={cifra}>
                  {importe68(fila?.[k])}
                </td>
              ))}
            </tr>
          );
        })}
        {meses.length === 0 && (
          <SinFilas
            columnas={Object.keys(conceptos).length + 1}
            texto="Sin cálculo."
          />
        )}
      </Tabla>
    </>
  );
}

function Comparativa({ usuario, id }: Props69 & { id: string }) {
  const q = useQuery({
    queryKey: ['fase69', 'comparativa', usuario.companyId, usuario.id, id],
    queryFn: () => planFinancieroApi.comparativa(id),
    retry: false,
  });
  const c = q.data;
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {c && (
        <>
          <p className="text-sm text-slate-600">
            Último mes cerrado: {c.ultimoMesCerrado ?? 'ninguno'} · forecast{' '}
            {c.cierreForecast
              ? `reestimado al cierre de ${c.cierreForecast}`
              : 'sin reestimar (igual al presupuesto)'}
            .
          </p>
          {c.reestimacionPendiente && (
            <p
              role="status"
              data-testid="reestimacion-pendiente"
              className="text-sm text-amber-700"
            >
              Hay un mes cerrado después de la última reestimación: conviene
              reestimar el forecast.
            </p>
          )}
          <Tabla
            nombre="Real, presupuesto y forecast"
            columnas={[
              'Mes',
              'Ventas ppto.',
              'Ventas forecast',
              'Ventas real',
              'Resultado ppto.',
              'Resultado forecast',
              'Resultado real',
              'Desv. resultado',
              'Caja forecast',
            ]}
          >
            {c.meses.map((m) => (
              <tr key={m.periodo}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {m.periodo}
                </th>
                <td className={cifra}>{importe68(m.presupuesto.ventas)}</td>
                <td className={cifra}>{importe68(m.forecast.ventas)}</td>
                <td className={cifra}>{importe68(m.real?.ventas)}</td>
                <td className={cifra}>{importe68(m.presupuesto.resultado)}</td>
                <td className={cifra}>{importe68(m.forecast.resultado)}</td>
                <td className={cifra}>{importe68(m.real?.resultado)}</td>
                <td className={cifra}>
                  {importe68(m.desviacionReal?.resultado)}
                </td>
                <td className={cifra}>{importe68(m.forecast.caja)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <th scope="row" className={`${celda} text-left`}>
                Total
              </th>
              <td className={cifra}>
                {importe68(c.totales.presupuesto.ventas)}
              </td>
              <td className={cifra}>{importe68(c.totales.forecast.ventas)}</td>
              <td className={cifra} />
              <td className={cifra}>
                {importe68(c.totales.presupuesto.resultado)}
              </td>
              <td className={cifra}>
                {importe68(c.totales.forecast.resultado)}
              </td>
              <td className={cifra} colSpan={3} />
            </tr>
          </Tabla>
        </>
      )}
    </>
  );
}

function Escenarios({
  d,
  onAbrir,
}: {
  d: PlanDetalleDto;
  onAbrir: (id: string) => void;
}) {
  const filas = [
    {
      id: d.plan.id,
      codigo: d.plan.code,
      escenario: d.plan.scenario,
      resumen: d.calculo?.resumen ?? null,
    },
    ...d.escenarios,
  ];
  return (
    <Tabla
      nombre="Escenarios"
      columnas={[
        'Escenario',
        'Código',
        'Ventas',
        'Resultado',
        'Caja mínima',
        'Meses de caja',
        '',
      ]}
    >
      {filas.map((e) => (
        <tr key={e.id}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {NOMBRE_ESCENARIO[e.escenario]}
          </th>
          <td className={celda}>{e.codigo}</td>
          <td className={cifra}>{importe68(e.resumen?.ventas)}</td>
          <td className={cifra}>{importe68(e.resumen?.resultado)}</td>
          <td className={cifra}>{importe68(e.resumen?.cajaMinima.caja)}</td>
          <td className={cifra}>
            {e.resumen ? textoMesesCaja(e.resumen) : '—'}
          </td>
          <td className={celda}>
            {e.id !== d.plan.id && (
              <button
                type="button"
                className={btnGhostCls}
                aria-label={`Abrir ${e.codigo}`}
                onClick={() => onAbrir(e.id)}
              >
                Abrir
              </button>
            )}
          </td>
        </tr>
      ))}
    </Tabla>
  );
}

function ModalAprobar({
  d,
  onCerrar,
}: {
  d: PlanDetalleDto;
  onCerrar: () => void;
}) {
  const aprobar = useCambio69(
    (_: object, clave) =>
      planFinancieroApi.aprobar(d.plan.id, d.plan.version, clave),
    () => {
      onCerrar();
      return 'Presupuesto aprobado y congelado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Aprobar ${d.plan.code}`}
      texto="Aprobar y congelar"
      datos={{}}
      ocupado={aprobar.isPending}
      onCerrar={onCerrar}
      onEnviar={(x) => aprobar.mutate(x)}
    >
      <p className="text-sm text-slate-600">
        El cálculo actual queda congelado como presupuesto del ejercicio{' '}
        {d.plan.startMonth.slice(0, 4)}; si había otro aprobado, pasa a
        sustituido. Lo aprueba una persona de dirección distinta de quien lo
        preparó.
      </p>
    </ModalFormulario>
  );
}

function ModalReestimar({
  id,
  onCerrar,
}: {
  id: string;
  onCerrar: () => void;
}) {
  const [cierre, setCierre] = useState('');
  const r = reestimarPlanSchema.safeParse(
    cierre.trim() ? { cierre: cierre.trim() } : {},
  );
  const reestimar = useCambio69(
    (x: { cierre?: string }, clave) =>
      planFinancieroApi.reestimar(id, x, clave),
    () => {
      onCerrar();
      return 'Forecast reestimado';
    },
  );
  return (
    <ModalFormulario
      titulo="Reestimar tras el cierre"
      texto="Reestimar"
      datos={r.data}
      ocupado={reestimar.isPending}
      onCerrar={onCerrar}
      onEnviar={(x) => reestimar.mutate(x)}
    >
      <p className="text-sm text-slate-600">
        Los meses cerrados toman la cuenta de resultados real y el resto se
        reproyecta desde el balance real al cierre. El plan no cambia.
      </p>
      <Campo
        etiqueta="Último mes cerrado (AAAA-MM, vacío = el último cierre)"
        valor={cierre}
        onCambio={setCierre}
      />
    </ModalFormulario>
  );
}

function ModalEscenario({
  d,
  onCerrar,
}: {
  d: PlanDetalleDto;
  onCerrar: () => void;
}) {
  const libres = (['pesimista', 'optimista'] as const).filter(
    (e) => !d.escenarios.some((x) => x.escenario === e),
  );
  const [escenario, setEscenario] = useState<EscenarioPlan>(
    libres[0] ?? 'pesimista',
  );
  const [codigo, setCodigo] = useState(
    `${d.plan.code}-${escenario.slice(0, 3).toUpperCase()}`.slice(0, 30),
  );
  const crear = useCambio69(
    (x: { escenario: 'pesimista' | 'optimista'; codigo: string }, clave) =>
      planFinancieroApi.escenario(d.plan.id, x, clave),
    () => {
      onCerrar();
      return 'Escenario calculado';
    },
  );
  const valido =
    (escenario === 'pesimista' || escenario === 'optimista') &&
    /^[A-Za-z0-9._-]{1,30}$/.test(codigo);
  return (
    <ModalFormulario
      titulo="Añadir escenario"
      texto="Crear y calcular"
      datos={valido ? { escenario, codigo } : null}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(x) => crear.mutate(x)}
    >
      <p className="text-sm text-slate-600">
        Se deriva del plan base con los ajustes por defecto: el pesimista vende
        un 15 % menos, con 2 puntos más de coste, cobra 15 días más tarde y paga
        1 punto más de interés; el optimista vende un 10 % más, con 1 punto
        menos de coste, y cobra 5 días antes.
      </p>
      <Selector
        etiqueta="Escenario"
        valor={escenario}
        onCambio={(v) => {
          setEscenario(v);
          setCodigo(
            `${d.plan.code}-${v.slice(0, 3).toUpperCase()}`.slice(0, 30),
          );
        }}
        opciones={{ pesimista: 'Pesimista', optimista: 'Optimista' }}
      />
      <Campo etiqueta="Código" valor={codigo} onCambio={setCodigo} />
    </ModalFormulario>
  );
}
