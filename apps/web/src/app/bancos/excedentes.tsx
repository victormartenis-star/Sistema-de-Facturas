'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  tieneRol,
  type ColocacionDto,
} from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import { TIPO_COLOCACION } from '@/lib/bancos';
import { centimos68, importe68 } from '@/lib/comercial';
import { pctBps } from '@/lib/importes';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { clave71, type Props71 } from './comunes';

export function Excedentes({ usuario, fecha, operar }: Props71) {
  const [colchon, setColchon] = useState('0');
  const colchonCentimos = centimos68(colchon);
  const excedentes = useQuery({
    queryKey: clave71(usuario, 'excedentes', fecha, colchonCentimos),
    queryFn: () => api.excedentes({ fecha, colchonCentimos }),
    enabled: colchonCentimos !== null,
    retry: false,
  });
  const colocaciones = useQuery({
    queryKey: clave71(usuario, 'colocaciones'),
    queryFn: () => api.colocaciones(),
    retry: false,
  });
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const aprueba = tieneRol(usuario.role, ROLES_APROBADOR);
  const e = excedentes.data;
  const boton = (
    texto: string,
    accion: 'aprobar' | 'rechazar' | 'liquidar' | 'anular',
    colocacion: ColocacionDto,
  ) => (
    <button
      className={btnGhostCls}
      onClick={() => operar({ accion, colocacion })}
    >
      {texto}
    </button>
  );
  return (
    <Seccion
      titulo="Excedentes y colocaciones"
      acciones={
        escribe && (
          <button
            className={btnPrimaryCls}
            onClick={() => operar({ accion: 'colocacion' })}
          >
            Proponer colocación
          </button>
        )
      }
    >
      <div className="max-w-xs">
        <Campo
          etiqueta="Caja que se conserva (€)"
          valor={colchon}
          onCambio={setColchon}
        />
      </div>
      <AvisoError error={excedentes.error ?? colocaciones.error} />
      {e && (
        <>
          <p className="text-sm">
            Caja en el mayor {importe68(e.cajaCentimos)} · excedente{' '}
            {importe68(e.excedenteCentimos)} · colocado{' '}
            {importe68(e.colocadoCentimos)} · rendimiento medio{' '}
            {pctBps(e.rendimientoMedioPb)}
          </p>
          {e.prontoPago.length > 0 && (
            <Tabla
              etiqueta="Alternativas de pronto pago"
              columnas={['Tercero', 'Factura', 'Nominal', 'Rentabilidad anual']}
            >
              {e.prontoPago.map((o) => (
                <tr key={o.ofertaId} className="border-t">
                  <td className="p-2">{o.tercero}</td>
                  <td>{o.factura}</td>
                  <td>{importe68(o.nominalCentimos)}</td>
                  <td>{pctBps(o.rentabilidadAnualPb)}</td>
                </tr>
              ))}
            </Tabla>
          )}
        </>
      )}
      {colocaciones.data?.length === 0 && <p>Sin colocaciones.</p>}
      <Tabla
        etiqueta="Colocaciones"
        columnas={[
          'Referencia',
          'Tipo',
          'Entidad',
          'Principal',
          'Tipo de interés',
          'Plazo',
          'Intereses',
          'Estado',
          'Acciones',
        ]}
      >
        {colocaciones.data?.map((c) => (
          <tr key={c.id} className="border-t">
            <td className="p-2">{c.referencia}</td>
            <td>{TIPO_COLOCACION[c.tipo]}</td>
            <td>{c.entidad}</td>
            <td>{importe68(c.principalCentimos)}</td>
            <td>{pctBps(c.tipoInteresPb)}</td>
            <td>
              {c.fechaInicio} a {c.fechaVencimiento}
            </td>
            <td>
              {c.interesesCentimos === null
                ? `${importe68(c.interesesEsperadosCentimos)} previstos`
                : `${importe68(c.interesesCentimos)} cobrados`}
            </td>
            <td>
              {c.estado}
              {(c.motivoAnulacion ?? c.motivoRevision) &&
                ` · ${c.motivoAnulacion ?? c.motivoRevision}`}
            </td>
            <td>
              {c.estado === 'propuesta' &&
                (c.propuestaPor === usuario.id
                  ? 'Otra persona debe decidir'
                  : aprueba && (
                      <>
                        {boton('Aprobar', 'aprobar', c)}
                        {boton('Rechazar', 'rechazar', c)}
                      </>
                    ))}
              {c.estado === 'vigente' && (
                <>
                  {escribe && boton('Liquidar', 'liquidar', c)}
                  {aprueba && boton('Anular', 'anular', c)}
                </>
              )}
            </td>
          </tr>
        ))}
      </Tabla>
    </Seccion>
  );
}
