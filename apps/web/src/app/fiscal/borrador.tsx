'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  casillaConDetalle,
  facturasDeCasilla303,
  type BorradorFiscalDto,
} from '@erp/shared';
import { KpiCard } from '@/components/kpi-card';
import { btnGhostCls, TableSkeleton } from '@/components/ui';
import { fiscalApi } from '@/lib/api';
import { CLAVES, importeFiscal } from '@/lib/fiscal';
import { Tabla } from '../liquidez/paneles';
import { AvisoError, celda, cifra, SinFilas } from './comunes';
import { TablaFacturas } from './libros';

/** `datos` del modelo indicado: `Extract` no vale porque algunos van en grupo. */
type DatosDe<B, M> = B extends { modelo: infer X; datos: infer D }
  ? M extends X
    ? D
    : never
  : never;
type Datos<M extends BorradorFiscalDto['modelo']> = DatosDe<
  BorradorFiscalDto,
  M
>;
const ver = importeFiscal;

/** Contenido de un modelo, sea el borrador vivo o el congelado al cerrar. */
export function DetalleModelo({
  b,
  usuarioId,
}: {
  b: BorradorFiscalDto;
  usuarioId: string;
}) {
  switch (b.modelo) {
    case '303':
      return (
        <Modelo303 d={b.datos} periodo={b.periodo} usuarioId={usuarioId} />
      );
    case '390':
      return <Modelo390 d={b.datos} />;
    case '347':
      return <Modelo347 d={b.datos} />;
    case '349':
      return <Modelo349 d={b.datos} />;
    case '111':
    case '115':
    case '123':
      return (
        <Grupos
          nombre="Retenciones por clave"
          grupos={b.datos.grupos}
          total={b.datos.ingresarCentimos}
        />
      );
    default:
      return <Anual d={b.datos} />;
  }
}

function Modelo303({
  d,
  periodo,
  usuarioId,
}: {
  d: Datos<'303'>;
  periodo: string;
  usuarioId: string;
}) {
  const [casilla, setCasilla] = useState<string | null>(null);
  const libros = useQuery({
    queryKey: ['fiscal', 'libros', usuarioId, periodo],
    queryFn: () => fiscalApi.libros({ periodo }),
    enabled: casilla !== null,
    retry: false,
  });
  const r = d.resultado;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          etiqueta="IVA devengado"
          valor={ver(d.devengado.totalCentimos)}
        />
        <KpiCard
          etiqueta="IVA deducible"
          valor={ver(d.deducible.totalCentimos)}
        />
        <KpiCard
          etiqueta="Compensado de periodos anteriores"
          valor={ver(d.compensacion.aplicadaCentimos)}
          detalle={`Queda ${ver(d.compensacion.siguienteCentimos)}`}
        />
        <KpiCard
          etiqueta={
            r.devolverCentimos !== '0'
              ? 'A devolver'
              : r.compensarCentimos !== '0'
                ? 'A compensar'
                : 'A ingresar'
          }
          valor={ver(
            r.devolverCentimos !== '0'
              ? r.devolverCentimos
              : r.compensarCentimos !== '0'
                ? r.compensarCentimos
                : r.ingresarCentimos,
          )}
        />
      </div>
      <Tabla
        nombre="Casillas del 303"
        columnas={['Casilla', 'Concepto', 'Importe', 'Facturas']}
      >
        {d.casillas.map((c) => (
          <tr key={`${c.casilla}|${c.concepto}`}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {c.casilla ?? 'Por confirmar'}
            </th>
            <td className={celda}>{c.concepto}</td>
            <td className={cifra}>{ver(c.importeCentimos)}</td>
            <td className={celda}>
              {casillaConDetalle(c.casilla) && (
                <button
                  type="button"
                  className={btnGhostCls}
                  aria-label={`Ver facturas de la casilla ${c.casilla}`}
                  aria-pressed={casilla === c.casilla}
                  onClick={() =>
                    setCasilla(casilla === c.casilla ? null : c.casilla)
                  }
                >
                  Ver
                </button>
              )}
            </td>
          </tr>
        ))}
        {!d.casillas.length && (
          <SinFilas columnas={4} texto="Sin operaciones en el periodo." />
        )}
      </Tabla>
      {casilla && (
        <>
          <AvisoError error={libros.error} />
          {libros.isLoading && <TableSkeleton rows={3} />}
          {libros.data && (
            <TablaFacturas
              nombre={`Facturas de la casilla ${casilla}`}
              facturas={facturasDeCasilla303(libros.data.anotaciones, casilla)}
            />
          )}
        </>
      )}
    </div>
  );
}

function Modelo390({ d }: { d: Datos<'390'> }) {
  const filas: [string, string][] = [
    ['IVA devengado', d.devengado.totalCentimos],
    ['IVA deducible', d.deducible.totalCentimos],
    ['Resultado del ejercicio', d.resultadoPrevioCentimos],
    ['Ingresado en los 303', d.ingresadoCentimos],
    ['Devuelto', d.devueltoCentimos],
    ['Pendiente de compensar', d.pendienteFinalCentimos],
  ];
  return (
    <Tabla nombre="Resumen anual de IVA" columnas={['Concepto', 'Importe']}>
      {filas.map(([concepto, importe]) => (
        <tr key={concepto}>
          <th scope="row" className={`${celda} text-left font-normal`}>
            {concepto}
          </th>
          <td className={cifra}>{ver(importe)}</td>
        </tr>
      ))}
      <tr>
        <th scope="row" className={`${celda} text-left font-normal`}>
          Periodos sumados
        </th>
        <td className={cifra}>{d.periodos.join(', ') || '—'}</td>
      </tr>
    </Tabla>
  );
}

function Modelo347({ d }: { d: Datos<'347'> }) {
  return (
    <Tabla
      nombre="Operaciones con terceros"
      columnas={['Tercero', 'Clave', 'T1', 'T2', 'T3', 'T4', 'Total']}
    >
      {d.operaciones.map((o) => (
        <tr key={`${o.clave}|${o.terceroId}`}>
          <Tercero nombre={o.nombre} nif={o.nif} />
          <td className={celda}>
            {o.clave === 'A' ? 'A · Compras' : 'B · Ventas'}
          </td>
          {o.trimestresCentimos.map((t, i) => (
            <td key={i} className={cifra}>
              {ver(t)}
            </td>
          ))}
          <td className={`${cifra} font-semibold`}>{ver(o.totalCentimos)}</td>
        </tr>
      ))}
      {!d.operaciones.length && (
        <SinFilas columnas={7} texto="Ningún tercero supera el umbral." />
      )}
    </Tabla>
  );
}

const CLAVES_349 = {
  E: 'E · Entrega de bienes',
  A: 'A · Adquisición de bienes',
  S: 'S · Servicio prestado',
  I: 'I · Servicio recibido',
};
function Modelo349({ d }: { d: Datos<'349'> }) {
  return (
    <Tabla
      nombre="Operaciones intracomunitarias"
      columnas={['Tercero', 'Clave', 'Base']}
    >
      {d.operaciones.map((o) => (
        <tr key={`${o.clave}|${o.terceroId}`}>
          <Tercero nombre={o.nombre} nif={o.nif} />
          <td className={celda}>{CLAVES_349[o.clave]}</td>
          <td className={cifra}>{ver(o.baseCentimos)}</td>
        </tr>
      ))}
      {!d.operaciones.length && (
        <SinFilas columnas={3} texto="Sin operaciones intracomunitarias." />
      )}
    </Tabla>
  );
}

function Tercero({
  nombre,
  nif,
}: {
  nombre: string | null;
  nif: string | null;
}) {
  return (
    <th scope="row" className={`${celda} text-left font-medium`}>
      {nombre ?? 'Sin nombre'}
      <span className="block text-xs text-slate-500">{nif ?? 'Sin NIF'}</span>
    </th>
  );
}

function Grupos({
  nombre,
  grupos,
  total,
}: {
  nombre: string;
  grupos: Datos<'111'>['grupos'];
  total?: string;
}) {
  return (
    <Tabla
      nombre={nombre}
      columnas={['Clave', 'Perceptores', 'Base', 'Retención']}
    >
      {grupos.map((g) => (
        <tr key={g.clave}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {CLAVES[g.clave] ?? g.clave}
          </th>
          <td className={cifra}>{g.perceptores}</td>
          <td className={cifra}>{ver(g.baseCentimos)}</td>
          <td className={cifra}>{ver(g.retencionCentimos)}</td>
        </tr>
      ))}
      {!grupos.length && (
        <SinFilas columnas={4} texto="Sin retenciones en el periodo." />
      )}
      {total !== undefined && (
        <tr className="font-semibold">
          <th scope="row" colSpan={3} className={`${celda} text-left`}>
            Total a ingresar
          </th>
          <td className={cifra}>{ver(total)}</td>
        </tr>
      )}
    </Tabla>
  );
}

function Anual({ d }: { d: Datos<'190'> }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700">
        Retenido {ver(d.retencionCentimos)} · declarado en los modelos
        periódicos {ver(d.declaradoCentimos)}
      </p>
      <Tabla
        nombre="Perceptores"
        columnas={['Perceptor', 'Clave', 'Base', 'Retención']}
      >
        {d.perceptores.map((p) => (
          <tr key={`${p.clave}|${p.terceroId}`}>
            <Tercero nombre={p.nombre} nif={p.nif} />
            <td className={celda}>{CLAVES[p.clave] ?? p.clave}</td>
            <td className={cifra}>{ver(p.baseCentimos)}</td>
            <td className={cifra}>{ver(p.retencionCentimos)}</td>
          </tr>
        ))}
        {!d.perceptores.length && (
          <SinFilas columnas={4} texto="Sin perceptores identificados." />
        )}
      </Tabla>
      {d.sinPerceptor.length > 0 && (
        <Grupos nombre="Sin desglosar por perceptor" grupos={d.sinPerceptor} />
      )}
    </div>
  );
}
