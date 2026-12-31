'use client';

import { useState } from 'react';
import {
  cerrar200Schema,
  type Cerrar200Input,
  type LiquidacionSociedadesDto,
} from '@erp/shared';
import { btnGhostCls, fieldCls, labelCls } from '@/components/ui';
import { importeEditable, importeFiscal } from '@/lib/fiscal';
import { pctBps } from '@/lib/importes';
import { importeOCero } from '@/lib/resultado';
import { pasosLiquidacion, textoAvisoIs } from '@/lib/sociedades';
import { celda, cifra, formCls } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

export type Decisiones = Omit<Cerrar200Input, 'huella'>;
export const decisionesSchema = cerrar200Schema.omit({ huella: true });
export const SIN_DECIDIR: Decisiones = decisionesSchema.parse({});

/** Lo que la ley permite pero no obliga. Solo se aplica al pulsar el botón. */
export function FormularioDecisiones({
  nombre,
  boton,
  ocupado = false,
  inicial = SIN_DECIDIR,
  onAplicar,
  children,
}: {
  nombre: string;
  boton: string;
  ocupado?: boolean;
  /** Lo ya aplicado: el formulario vuelve a montarse al reabrir el modelo. */
  inicial?: Decisiones;
  onAplicar: (d: Decisiones) => void;
  children?: React.ReactNode;
}) {
  const [f, setF] = useState(() => {
    const texto = (c: string) => (c === '0' ? '' : importeEditable(c));
    return {
      fondos: texto(inicial.incrementoFondosPropiosCentimos),
      nivelacion: texto(inicial.nivelacionCentimos),
      bonificacion: texto(inicial.bonificacionesCentimos),
    };
  });
  const [activarCreditos, setActivar] = useState(inicial.activarCreditos);
  const importe = (v: string) => (v.trim() ? (importeOCero(v) ?? '') : '0');
  const datos = decisionesSchema.safeParse({
    incrementoFondosPropiosCentimos: importe(f.fondos),
    nivelacionCentimos: importe(f.nivelacion),
    bonificacionesCentimos: importe(f.bonificacion),
    activarCreditos,
  });
  const campo = (k: keyof typeof f, texto: string) => (
    <label>
      <span className={labelCls}>{texto}</span>
      <input
        inputMode="decimal"
        className={fieldCls}
        value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
      />
    </label>
  );
  return (
    <form
      aria-label={nombre}
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !ocupado) onAplicar(datos.data);
      }}
    >
      <h2 className="font-semibold">{nombre}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {children}
        {campo('fondos', 'Incremento de fondos propios (€)')}
        {campo('nivelacion', 'Minoración por nivelación (€)')}
        {campo('bonificacion', 'Bonificaciones (€)')}
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={activarCreditos}
          onChange={(e) => setActivar(e.target.checked)}
        />
        Reconocer en el mayor el crédito si la base es negativa
      </label>
      <button
        type="submit"
        className={`${btnGhostCls} disabled:opacity-50`}
        disabled={!datos.success || ocupado}
      >
        {boton}
      </button>
    </form>
  );
}

export function Avisos({ avisos }: { avisos: readonly string[] }) {
  if (!avisos.length) return null;
  return (
    <ul
      aria-label="Avisos del cálculo"
      className="list-disc pl-5 text-sm text-amber-900"
    >
      {avisos.map((a) => (
        <li key={a}>{textoAvisoIs(a)}</li>
      ))}
    </ul>
  );
}

/** Del resultado a la cuota; con una segunda liquidación, para comparar. */
export function Liquidacion({
  nombre,
  l,
  comparada,
}: {
  nombre: string;
  l: LiquidacionSociedadesDto;
  comparada?: { texto: string; l: LiquidacionSociedadesDto };
}) {
  const otros = comparada && pasosLiquidacion(comparada.l);
  const tipo = (x: LiquidacionSociedadesDto) =>
    x.tipoEfectivo.cajaBps === null ? '—' : pctBps(x.tipoEfectivo.cajaBps);
  return (
    <Tabla
      nombre={nombre}
      columnas={[
        'Concepto',
        'Importe',
        ...(comparada ? [comparada.texto] : []),
      ]}
    >
      {pasosLiquidacion(l).map((x, i) => (
        <tr
          key={x.texto}
          className={x.total ? 'bg-slate-50 font-semibold' : ''}
        >
          <th
            scope="row"
            className={`${celda} text-left ${x.total ? 'font-semibold' : 'font-normal'}`}
          >
            {x.texto}
          </th>
          <td className={cifra}>{importeFiscal(x.importe)}</td>
          {otros && (
            <td className={cifra}>{importeFiscal(otros[i].importe)}</td>
          )}
        </tr>
      ))}
      <tr>
        <th scope="row" className={`${celda} text-left font-medium`}>
          Tipo efectivo sobre el resultado
        </th>
        <td className={cifra}>{tipo(l)}</td>
        {comparada && <td className={cifra}>{tipo(comparada.l)}</td>}
      </tr>
    </Tabla>
  );
}
