import type { ReactNode } from 'react';
import type {
  CicloCajaDto,
  MorosidadDto,
  RatiosLiquidezDto,
} from '@erp/shared';
import { KpiCard } from '../../components/kpi-card';
import { pctBps } from '../../lib/importes';
import {
  COBERTURAS,
  dias,
  importe,
  resumenExcluidas,
  TRAMOS,
  veces,
} from '../../lib/liquidez';

const celda = 'px-3 py-2.5';
const cifra = `${celda} whitespace-nowrap tabular-nums`;
const rejilla = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-4';
const aviso = 'rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900';

export function Cobertura({ estado }: { estado: keyof typeof COBERTURAS }) {
  const color =
    estado === 'completa'
      ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
      : estado === 'parcial'
        ? 'bg-amber-50 text-amber-900 ring-amber-200'
        : 'bg-slate-100 text-slate-700 ring-slate-200';
  return (
    <span
      className={`inline-block rounded-full px-2 py-1 text-xs font-medium ring-1 ring-inset ${color}`}
    >
      {COBERTURAS[estado]}
    </span>
  );
}

export function Tabla({
  nombre,
  columnas,
  children,
}: {
  nombre: string;
  columnas: readonly string[];
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={nombre}
      tabIndex={0}
      className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <table className="w-full text-sm text-slate-800">
        <caption className="px-4 py-3 text-left font-semibold">
          {nombre}
        </caption>
        <thead className="border-y border-slate-200 bg-slate-100 text-left text-xs text-slate-600">
          <tr>
            {columnas.map((c) => (
              <th key={c} scope="col" className="px-3 py-3 whitespace-nowrap">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

export function Paginas({
  p,
  cambiar,
}: {
  p: { pagina: number; limite: number; total: number };
  cambiar: (pagina: number) => void;
}) {
  const ultima = Math.ceil(p.total / p.limite);
  if (ultima <= 1) return null;
  const boton =
    'rounded-lg border border-slate-300 px-3 py-1.5 disabled:opacity-40';
  return (
    <nav aria-label="Páginas" className="flex items-center gap-3 text-sm">
      <button
        type="button"
        className={boton}
        disabled={p.pagina <= 1}
        onClick={() => cambiar(p.pagina - 1)}
      >
        Anterior
      </button>
      Página {p.pagina} de {ultima}
      <button
        type="button"
        className={boton}
        disabled={p.pagina >= ultima}
        onClick={() => cambiar(p.pagina + 1)}
      >
        Siguiente
      </button>
    </nav>
  );
}

function Excluidas({ lista }: { lista: MorosidadDto['excluidas'] }) {
  if (!lista.length) return null;
  return (
    <p role="status" className={aviso}>
      Facturas fuera del cálculo: {resumenExcluidas(lista).join(', ')}.
    </p>
  );
}

function PmpLegal({ p }: { p: MorosidadDto['pmpIcac'] }) {
  const parcial = p.cobertura === 'parcial';
  return (
    <section aria-label="PMP legal" className="space-y-3">
      <div className={rejilla}>
        <KpiCard
          etiqueta="PMP legal (ICAC)"
          valor={parcial ? 'Incompleto' : dias(p.pmpDias)}
          tono={parcial ? 'aviso' : p.alertaLegal ? 'malo' : 'neutro'}
          detalle={p.alertaLegal ? 'Supera los 60 días' : undefined}
        />
        <KpiCard
          etiqueta="Facturas pagadas en plazo"
          valor={`${p.facturasEnPlazo} de ${p.facturasPagadas}`}
          detalle={parcial ? 'Solo facturas justificadas' : undefined}
        />
        <KpiCard
          etiqueta="Pagadas en menos de 60 días"
          valor={pctBps(p.porcentajeFacturasInferiorBps)}
          detalle={`${pctBps(p.porcentajeVolumenInferiorBps)} del volumen`}
        />
      </div>
      {parcial && (
        <p role="status" className={aviso}>
          PMP legal incompleto. Facturas de compra sin base suficiente:{' '}
          {p.sinBase.length}. Lo habitual es que falte la fecha de entrega. La
          media no se publica hasta completarlas.
        </p>
      )}
    </section>
  );
}

export function PanelLiquidez({ d }: { d: RatiosLiquidezDto }) {
  const { liquidez: l, solvencia: s } = d;
  const eur = (c: string | null) => importe(c, d.moneda);
  return (
    <div className="space-y-5">
      <Cobertura estado={d.cobertura} />
      {d.cobertura !== 'completa' && (
        <p role="status" className={aviso}>
          {d.cobertura === 'sin_datos'
            ? 'No hay apuntes contables para estos filtros.'
            : 'No se calculan ratios porque el balance está incompleto.'}
          {d.aperturaPendiente && ' Falta el asiento de apertura.'}
          {d.sinClasificar.length > 0 &&
            ` Cuentas sin clasificar: ${d.sinClasificar.join(', ')}.`}
          {d.analitico &&
            d.cobertura === 'parcial' &&
            ' Los apuntes de una obra, centro o tercero no suelen cuadrar por sí solos.'}
        </p>
      )}
      {l && s && (
        <div className={rejilla}>
          <KpiCard
            etiqueta="Fondo de maniobra"
            valor={eur(l.fondoManiobraCentimos)}
            tono={BigInt(l.fondoManiobraCentimos) < 0n ? 'malo' : 'neutro'}
          />
          <KpiCard
            etiqueta="Liquidez general"
            valor={veces(l.liquidezGeneralBps)}
            tono={l.alertaLiquidez ? 'malo' : 'neutro'}
            detalle={l.alertaLiquidez ? 'Por debajo de 1,1' : undefined}
          />
          <KpiCard etiqueta="Prueba ácida" valor={veces(l.pruebaAcidaBps)} />
          <KpiCard etiqueta="Tesorería" valor={veces(l.tesoreriaBps)} />
          <KpiCard
            etiqueta="Posición financiera neta"
            valor={eur(s.posicionFinancieraNetaCentimos)}
          />
          <KpiCard
            etiqueta="Necesidades operativas de fondos"
            valor={eur(d.nofCentimos)}
          />
          <KpiCard etiqueta="Endeudamiento" valor={veces(s.endeudamientoBps)} />
          <KpiCard etiqueta="Autonomía" valor={pctBps(s.autonomiaBps)} />
          <KpiCard
            etiqueta="Deuda neta / EBITDA"
            valor={veces(s.dfnEbitdaBps)}
            detalle={
              d.coberturaDoceMeses === 'sin_base'
                ? 'Sin doce meses completos'
                : 'Últimos doce meses'
            }
          />
          <KpiCard
            etiqueta="Cobertura de intereses"
            valor={veces(s.coberturaInteresesBps)}
          />
        </div>
      )}
      <Tabla nombre="Masas patrimoniales" columnas={['Masa', 'Importe']}>
        {(
          [
            ['Activo corriente', d.masas.activoCorrienteCentimos],
            ['Existencias', d.masas.existenciasCentimos],
            ['Clientes', d.masas.clientesCentimos],
            ['Efectivo', d.masas.efectivoCentimos],
            ['Pasivo corriente', d.masas.pasivoCorrienteCentimos],
            ['Proveedores', d.masas.proveedoresCentimos],
            ['Deuda financiera', d.masas.deudaFinancieraCentimos],
            ['Patrimonio neto', d.masas.patrimonioNetoCentimos],
            ['Descuadre', d.descuadreCentimos],
          ] as const
        ).map(([nombre, c]) => (
          <tr key={nombre}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {nombre}
            </th>
            <td className={`${celda} tabular-nums`}>{eur(c)}</td>
          </tr>
        ))}
      </Tabla>
    </div>
  );
}

const ESTADOS = {
  pagada: 'Pagada',
  pendiente: 'Pendiente',
  no_monetaria: 'Compensada',
  en_transito: 'En tránsito',
};
export function PanelPlazos({
  d,
  pagina,
}: {
  d: CicloCajaDto;
  pagina: (n: number) => void;
}) {
  const t = d.transaccional;
  const saldos = d.metodo === 'saldos';
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
        <Cobertura estado={t.cobertura} />
        {saldos
          ? 'Saldo pendiente entre facturación del periodo, ambos sin IVA.'
          : 'Días reales hasta el cobro o pago de cada factura, ponderados por la base sin IVA.'}
      </div>
      <Excluidas lista={t.excluidas} />
      <div className={rejilla}>
        <KpiCard etiqueta="PMC" valor={dias(d.pmcDias)} />
        {!saldos && (
          <KpiCard
            etiqueta="PMC sin retenciones"
            valor={dias(t.pmcSinRetenciones.dias)}
          />
        )}
        <KpiCard etiqueta="PMP" valor={dias(d.pmpDias)} />
        <KpiCard
          etiqueta="Ciclo de caja"
          valor={dias(d.ciclo?.cicloDias ?? null)}
          detalle={
            d.ciclo
              ? `Existencias: ${dias(d.ciclo.diasExistencias)}`
              : 'Falta cobertura en el mayor o en la cartera'
          }
        />
        <KpiCard
          etiqueta="PMP con ISP"
          valor={dias(saldos ? d.saldos.isp.pmpDias : t.isp.pmp.dias)}
        />
        <KpiCard
          etiqueta="PMP sin ISP"
          valor={dias(saldos ? d.saldos.sinIsp.pmpDias : t.sinIsp.pmp.dias)}
        />
        <KpiCard
          etiqueta="Retenciones de clientes"
          valor={importe(t.pendientes.retencionesClientesCentimos, d.moneda)}
          detalle="Pendientes al corte"
        />
        <KpiCard
          etiqueta="Retenciones a proveedores"
          valor={importe(t.pendientes.retencionesProveedoresCentimos, d.moneda)}
          detalle="Pendientes al corte"
        />
      </div>
      <PmpLegal p={d.pmpIcac} />
      <Tabla
        nombre="Detalle por factura"
        columnas={[
          'Factura',
          'Tercero',
          'Tipo',
          'Estado',
          'Fecha',
          'Base sin IVA',
          'Días',
          'Días legales',
        ]}
      >
        {d.detalle.datos.map((o) => (
          <tr key={`${o.vencimientoId}:${o.liquidacionId ?? ''}`}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {o.facturaNumero}
            </th>
            <td className={celda}>{o.terceroNombre}</td>
            <td className={celda}>
              {o.tipo === 'compra' ? 'Compra' : 'Venta'}
              {o.isp && ' · ISP'}
              {o.retencion && ' · Retención'}
            </td>
            <td className={celda}>{ESTADOS[o.estado]}</td>
            <td className={`${celda} whitespace-nowrap`}>{o.fecha}</td>
            <td className={cifra}>{importe(o.baseCentimos, d.moneda)}</td>
            <td className={cifra}>{o.dias}</td>
            <td className={cifra}>{o.diasLegales ?? '—'}</td>
          </tr>
        ))}
      </Tabla>
      <Paginas p={d.detalle} cambiar={pagina} />
    </div>
  );
}

const alerta = (a: boolean | null) =>
  a === null ? 'Sin base' : a ? 'Más de 60 días' : 'En plazo';
export function PanelMorosidad({
  d,
  pagina,
}: {
  d: MorosidadDto;
  pagina: (n: number) => void;
}) {
  const eur = (c: string) => importe(c, d.moneda);
  return (
    <div className="space-y-5">
      <Cobertura estado={d.cobertura} />
      <Excluidas lista={d.excluidas} />
      <section aria-label="Antigüedad de la deuda">
        <p className="mb-2 text-sm text-slate-600">
          Deuda pendiente con proveedores, IVA incluido, según los días desde su
          vencimiento.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {(Object.keys(TRAMOS) as (keyof typeof TRAMOS)[]).map((k) => (
            <KpiCard
              key={k}
              etiqueta={TRAMOS[k]}
              valor={eur(d.tramos[k])}
              tono={
                (k === 'd61_90' || k === 'mas_90') && BigInt(d.tramos[k]) > 0n
                  ? 'malo'
                  : 'neutro'
              }
            />
          ))}
        </div>
      </section>
      <PmpLegal p={d.pmpIcac} />
      <Tabla
        nombre="Morosidad por proveedor"
        columnas={[
          'Proveedor',
          'Facturas',
          'Facturas de más de 60 días',
          'Pendiente',
          'Vencido hace más de 60 días',
          'Máximo legal',
        ]}
      >
        {d.proveedores.map((p) => (
          <tr key={p.terceroId}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {p.terceroNombre}
              {p.subcontrata && (
                <span className="ml-2 text-xs text-slate-500">Subcontrata</span>
              )}
            </th>
            <td className={cifra}>{p.facturas}</td>
            <td className={cifra}>{p.facturasMas60}</td>
            <td className={cifra}>{eur(p.pendienteCentimos)}</td>
            <td className={cifra}>{eur(p.vencidoMas60Centimos)}</td>
            <td className={celda}>{alerta(p.alertaLegal)}</td>
          </tr>
        ))}
      </Tabla>
      <Tabla
        nombre="Morosidad por factura"
        columnas={[
          'Factura',
          'Proveedor',
          'Días desde factura',
          'Pendiente',
          'Plazo pactado',
          'Máximo legal',
        ]}
      >
        {d.detalle.datos.map((f) => (
          <tr key={f.facturaId} className={f.supera60 ? 'bg-red-50/60' : ''}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {f.facturaNumero}
            </th>
            <td className={celda}>{f.terceroNombre}</td>
            <td className={cifra}>{f.dias}</td>
            <td className={cifra}>{eur(f.pendienteCentimos)}</td>
            <td className={celda}>
              {f.superaPacto === null
                ? 'Sin pacto'
                : f.superaPacto
                  ? 'Superado'
                  : 'En plazo'}
            </td>
            <td className={celda}>{alerta(f.alertaLegal)}</td>
          </tr>
        ))}
      </Tabla>
      <Paginas p={d.detalle} cambiar={pagina} />
    </div>
  );
}
