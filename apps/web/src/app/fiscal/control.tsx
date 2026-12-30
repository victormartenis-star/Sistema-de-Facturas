'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { hoyMadrid, type EstadoSiiDto } from '@erp/shared';
import Link from 'next/link';
import { TableSkeleton } from '@/components/ui';
import { fiscalApi } from '@/lib/api';
import { ESTADOS_SII, importeFiscal, periodoInicial } from '@/lib/fiscal';
import { Tabla } from '../liquidez/paneles';
import { AvisoError, celda, cifra, SelectorPeriodo, SinFilas } from './comunes';

const CUENTAS: Record<string, string> = {
  '472': '472 · IVA soportado',
  '477': '477 · IVA repercutido',
  '4700': '4700 · IVA a compensar o devolver',
  '4750': '4750 · IVA a ingresar',
  '4751': '4751 · Retenciones practicadas',
};

export function ControlFiscal({
  periodos,
  conSii,
  usuarioId,
}: {
  periodos: readonly string[];
  conSii: boolean;
  usuarioId: string;
}) {
  const [periodo, setPeriodo] = useState(() =>
    periodoInicial(periodos, hoyMadrid()),
  );
  const cuadre = useQuery({
    queryKey: ['fiscal', 'conciliacion', usuarioId, periodo],
    queryFn: () => fiscalApi.conciliacion(periodo),
    retry: false,
  });
  const sii = useQuery({
    queryKey: ['fiscal', 'sii', usuarioId, periodo],
    queryFn: () => fiscalApi.sii(periodo),
    enabled: conSii,
    retry: false,
  });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectorPeriodo
          periodos={periodos}
          valor={periodo}
          cambiar={setPeriodo}
        />
      </div>
      <AvisoError error={cuadre.error ?? sii.error} />
      {cuadre.isLoading && <TableSkeleton rows={5} />}
      {cuadre.data && (
        <>
          <p
            role="status"
            className={
              cuadre.data.cuadra
                ? 'text-sm text-emerald-800'
                : 'text-sm text-amber-800'
            }
          >
            {cuadre.data.cuadra
              ? 'La contabilidad cuadra con los libros y las declaraciones.'
              : 'Hay diferencias entre la contabilidad y los libros o las declaraciones.'}
          </p>
          <Tabla
            nombre="Conciliación fiscal y contable"
            columnas={['Cuenta', 'Según libros', 'Según mayor', 'Diferencia']}
          >
            {cuadre.data.filas.map((f) => (
              <tr key={f.cuenta}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {CUENTAS[f.cuenta] ?? f.cuenta}
                </th>
                <td className={cifra}>{importeFiscal(f.fiscalCentimos)}</td>
                <td className={cifra}>{importeFiscal(f.contableCentimos)}</td>
                <td
                  className={`${cifra} ${f.diferenciaCentimos === '0' ? '' : 'font-semibold text-amber-800'}`}
                >
                  {importeFiscal(f.diferenciaCentimos)}
                </td>
              </tr>
            ))}
          </Tabla>
          <p className="text-xs text-slate-600">
            Importes positivos: saldo deudor.
          </p>
        </>
      )}
      {!conSii && (
        <p className="text-sm text-slate-600">
          La empresa no está en el SII en este ejercicio.
        </p>
      )}
      {sii.data && <Sii s={sii.data} />}
    </div>
  );
}

function Sii({ s }: { s: EstadoSiiDto }) {
  return (
    <section aria-label="Estado del SII" className="space-y-3">
      <p className="text-sm text-slate-700">
        {s.cuadre.cuadra
          ? 'Todo lo del libro está aceptado por el SII.'
          : 'Hay facturas del libro sin aceptar o con importes distintos en el SII.'}{' '}
        {s.fueraDePlazo > 0 && `${s.fueraDePlazo} fuera de plazo. `}
        <Link href="/facturacion-electronica" className="underline">
          Remitir y corregir registros
        </Link>
      </p>
      <Tabla
        nombre="Facturas en el SII"
        columnas={[
          'Factura',
          'Libro',
          'Límite',
          'Remitida',
          'Estado',
          'Respuesta',
        ]}
      >
        {s.facturas.map((f) => (
          <tr key={f.facturaId}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {f.numero}
            </th>
            <td className={celda}>
              {f.libro === 'emitidas' ? 'Emitidas' : 'Recibidas'}
            </td>
            <td className={`${celda} whitespace-nowrap`}>
              {f.limite}
              {f.incidencia && (
                <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800">
                  Fuera de plazo
                </span>
              )}
            </td>
            <td className={`${celda} whitespace-nowrap`}>
              {f.remitidoEl ?? '—'}
            </td>
            <td className={celda}>{ESTADOS_SII[f.estado]}</td>
            <td className={celda}>{f.respuesta ?? f.csv ?? '—'}</td>
          </tr>
        ))}
        {!s.facturas.length && (
          <SinFilas columnas={6} texto="Sin facturas en este periodo." />
        )}
      </Tabla>
    </section>
  );
}
