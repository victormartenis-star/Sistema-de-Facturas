'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  muestraAuditoriaQuerySchema,
  type MuestraAuditoriaQuery,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { auditoriaExternaApi } from '@/lib/api';
import { muestraCsv } from '@/lib/cuentas-auditoria';
import { descargarCsv } from '@/lib/descarga';
import { importeFiscal } from '@/lib/fiscal';
import { Campo, type Props64 } from '../cuentas-anuales/comunes';
import { AvisoError, celda, formCls, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

export function Muestreo({ ejercicio, usuario }: Props64) {
  const [poblacion, setPoblacion] = useState('facturas_venta');
  const [tamano, setTamano] = useState('25');
  const [semilla, setSemilla] = useState('');
  const [pedida, setPedida] = useState<MuestraAuditoriaQuery | null>(null);
  const r = muestraAuditoriaQuerySchema.safeParse({
    ejercicio,
    poblacion,
    tamano,
    semilla,
  });
  const q = useQuery({
    queryKey: ['fase64', 'muestra', usuario.id, pedida],
    queryFn: () => auditoriaExternaApi.muestra(pedida!),
    enabled: !!pedida,
    retry: false,
  });
  return (
    <>
      <form
        aria-label="Muestra"
        className={formCls}
        onSubmit={(e) => {
          e.preventDefault();
          if (r.success) setPedida(r.data);
        }}
      >
        <p>
          Con la misma semilla y los mismos datos sale siempre la misma muestra.
          La semilla la elige el auditor.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className={labelCls}>Población</span>
            <select
              className={fieldCls}
              value={poblacion}
              onChange={(e) => setPoblacion(e.target.value)}
            >
              <option value="facturas_venta">Facturas emitidas</option>
              <option value="facturas_compra">Facturas recibidas</option>
              <option value="asientos">Asientos</option>
            </select>
          </label>
          <Campo
            etiqueta="Tamaño (1 a 500)"
            type="number"
            valor={tamano}
            onCambio={setTamano}
          />
          <Campo etiqueta="Semilla" valor={semilla} onCambio={setSemilla} />
        </div>
        <button
          type="submit"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={!r.success}
        >
          Sacar muestra
        </button>
      </form>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && (
        <>
          <p className="text-sm break-all text-slate-600">
            {q.data.elementos.length} de {q.data.totalPoblacion} elementos, con
            la semilla «{q.data.semilla}». Importe de la población:{' '}
            {importeFiscal(q.data.importePoblacionCentimos)}. Huella de la
            población: {q.data.huellaPoblacion}
          </p>
          <Tabla
            nombre="Elementos de la muestra"
            columnas={['Número', 'Fecha', 'Importe']}
          >
            {q.data.elementos.map((e) => (
              <tr key={e.id}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {e.numero}
                </th>
                <td className={celda}>{e.fecha}</td>
                <td className={celda}>{importeFiscal(e.importeCentimos)}</td>
              </tr>
            ))}
            {q.data.elementos.length === 0 && (
              <SinFilas
                columnas={3}
                texto="No hay elementos en el ejercicio."
              />
            )}
          </Tabla>
          <button
            type="button"
            className={btnGhostCls}
            onClick={() =>
              descargarCsv(
                `muestra-${ejercicio}-${q.data.poblacion}.csv`,
                muestraCsv(q.data),
              )
            }
          >
            Descargar CSV
          </button>
        </>
      )}
    </>
  );
}
