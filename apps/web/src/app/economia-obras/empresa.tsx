'use client';

import { useQuery } from '@tanstack/react-query';
import { NOMBRE_TIPOLOGIA_OBRA, type TipologiaObra } from '@erp/shared';
import { TableSkeleton } from '@/components/ui';
import { economiaObraApi } from '@/lib/api';
import { importe65, margen65, meses65 } from '@/lib/economia-obra';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import type { Props65 } from './comunes';

const nombreTipologia = (clave: string) =>
  NOMBRE_TIPOLOGIA_OBRA[clave as TipologiaObra] ?? 'Sin tipología';

/** Cartera y margen de todas las obras que ve el usuario. */
export function Empresa({ periodo, usuario }: Props65) {
  const cartera = useQuery({
    queryKey: ['fase65', 'cartera', usuario.id, periodo],
    queryFn: () => economiaObraApi.cartera(periodo),
    retry: false,
  });
  const rentab = useQuery({
    queryKey: ['fase65', 'rentabilidad', usuario.id, periodo],
    queryFn: () => economiaObraApi.rentabilidad(periodo),
    retry: false,
  });
  if (cartera.isLoading) return <TableSkeleton rows={4} />;
  if (!cartera.data) return <AvisoError error={cartera.error} />;
  const { obras, total } = cartera.data;
  return (
    <>
      <section
        aria-label="Totales"
        className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm sm:grid-cols-4"
      >
        <p>
          <span className="block text-slate-600">Cartera pendiente</span>
          <strong data-testid="total-cartera">
            {importe65(total.cartera)}
          </strong>
        </p>
        <p>
          <span className="block text-slate-600">Meses de cartera</span>
          <strong>{meses65(total.mesesCartera)}</strong>
        </p>
        <p>
          <span className="block text-slate-600">Margen a fin de obra</span>
          <strong data-testid="total-margen">
            {importe65(total.margenFinObra)} ({margen65(total.margenFinObraPb)})
          </strong>
        </p>
        <p>
          <span className="block text-slate-600">Producción en 12 meses</span>
          <strong>{importe65(total.produccionDoceMeses)}</strong>
        </p>
      </section>
      {total.sinContrato > 0 && (
        <p className="text-sm text-amber-800">
          {total.sinContrato} obra(s) sin contrato: no cuentan en la cartera ni
          en el margen.
        </p>
      )}
      <Tabla
        nombre={`Cartera por obra a ${cartera.data.corte}`}
        columnas={[
          'Obra',
          'Contrato',
          'Ejecutada',
          'Pendiente',
          'Margen a fin de obra',
        ]}
      >
        {obras.map((o) => (
          <tr key={o.obra.id} data-testid={`cartera-${o.obra.codigo}`}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {o.obra.codigo}
              <span className="block text-xs font-normal text-slate-600">
                {o.obra.nombre}
              </span>
            </th>
            <td className={cifra}>{importe65(o.contrato)}</td>
            <td className={cifra}>{importe65(o.ejecutada)}</td>
            <td className={cifra}>{importe65(o.cartera.pendiente)}</td>
            <td className={cifra}>{importe65(o.margenFinObra)}</td>
          </tr>
        ))}
        {obras.length === 0 && (
          <SinFilas columnas={5} texto="No hay obras adjudicadas visibles." />
        )}
      </Tabla>
      <Tabla
        nombre="Calendario de la cartera"
        columnas={['Mes', 'Producción prevista']}
      >
        {total.calendario.map((c) => (
          <tr key={c.periodo}>
            <th scope="row" className={`${celda} text-left font-medium`}>
              {c.periodo}
            </th>
            <td className={cifra}>{importe65(c.importe)}</td>
          </tr>
        ))}
        {total.calendario.length === 0 && (
          <SinFilas columnas={2} texto="Sin cartera pendiente." />
        )}
      </Tabla>
      <p className="text-sm text-slate-600">
        El calendario reparte lo pendiente por igual hasta el fin previsto de
        cada obra; sin fecha de fin, va al mes siguiente.
      </p>
      <AvisoError error={rentab.error} />
      {rentab.data && (
        <>
          <Tabla
            nombre="Margen por tipología"
            columnas={['Tipología', 'Obras', 'Contrato', 'Margen', '%']}
          >
            {rentab.data.porTipologia.map((g) => (
              <tr key={g.clave}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {nombreTipologia(g.clave)}
                </th>
                <td className={cifra}>{g.obras}</td>
                <td className={cifra}>{importe65(g.contrato)}</td>
                <td className={cifra}>{importe65(g.margen)}</td>
                <td className={cifra}>{margen65(g.margenPb)}</td>
              </tr>
            ))}
          </Tabla>
          <Tabla
            nombre="Margen por cliente"
            columnas={['Cliente', 'Obras', 'Contrato', 'Margen', '%']}
          >
            {rentab.data.porCliente.map((g) => (
              <tr key={g.clave}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {g.nombre ?? 'Sin cliente asignado'}
                </th>
                <td className={cifra}>{g.obras}</td>
                <td className={cifra}>{importe65(g.contrato)}</td>
                <td className={cifra}>{importe65(g.margen)}</td>
                <td className={cifra}>{margen65(g.margenPb)}</td>
              </tr>
            ))}
          </Tabla>
        </>
      )}
    </>
  );
}
