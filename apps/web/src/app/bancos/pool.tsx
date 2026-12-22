'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROLES_ADMINISTRACION, tieneRol, type UserDto } from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import { TIPO_POSICION } from '@/lib/bancos';
import { importe68 } from '@/lib/comercial';
import { pctBps } from '@/lib/importes';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { clave71, type Props71 } from './comunes';

const GRUPO: Record<string, string> = {
  prestamos: 'Préstamos',
  polizas: 'Pólizas de crédito',
  leasing: 'Leasing',
  descuento: 'Descuento',
  factoring: 'Factoring',
  colocaciones: 'Colocaciones',
  cuentas: 'Cuentas',
};

export function Pool({ usuario, fecha, operar }: Props71) {
  const [detalle, ver] = useState('');
  const pool = useQuery({
    queryKey: clave71(usuario, 'pool', fecha),
    queryFn: () => api.pool(fecha),
    retry: false,
  });
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const p = pool.data;
  return (
    <>
      <Seccion
        titulo="Pool bancario"
        acciones={
          escribe && (
            <button
              className={btnPrimaryCls}
              onClick={() => operar({ accion: 'posicion' })}
            >
              Registrar posición
            </button>
          )
        }
      >
        <AvisoError error={pool.error} />
        {pool.isLoading && <p>Cargando el pool…</p>}
        {p && (
          <>
            <p className="text-sm">
              Dispuesto {importe68(p.totales.dispuestoCentimos)} · disponible{' '}
              {importe68(p.totales.disponibleCentimos)} · avales{' '}
              {importe68(p.totales.avalesCentimos)} (disponible{' '}
              {importe68(p.totales.disponibleAvalesCentimos)}) · saldo en
              cuentas {importe68(p.totales.saldoCuentasCentimos)} (siempre el
              actual)
            </p>
            {p.posiciones.length === 0 && <p>Sin posiciones a esta fecha.</p>}
            <Tabla
              etiqueta="Pool por entidad"
              columnas={[
                'Entidad',
                'Límite',
                'Dispuesto',
                'Disponible',
                'Avales',
                'Coste anual',
              ]}
            >
              {p.entidades.map((e) => (
                <tr key={e.entidad} className="border-t">
                  <td className="p-2">{e.entidad}</td>
                  <td>{importe68(e.limiteCentimos)}</td>
                  <td>{importe68(e.dispuestoCentimos)}</td>
                  <td>{importe68(e.disponibleCentimos)}</td>
                  <td>{importe68(e.avalesCentimos)}</td>
                  <td>{importe68(e.costeAnualLineasCentimos)}</td>
                </tr>
              ))}
            </Tabla>
            <Tabla
              etiqueta="Posiciones bancarias"
              columnas={[
                'Referencia',
                'Tipo',
                'Entidad',
                'Dispuesto',
                'Disponible',
                'Corto plazo',
                'Largo plazo',
                'Vencimiento',
                'Coste efectivo',
                'Acciones',
              ]}
            >
              {p.posiciones.map((x, i) => (
                <tr key={x.posicionId ?? x.origenId ?? i} className="border-t">
                  <td className="p-2">{x.referencia}</td>
                  <td>{TIPO_POSICION[x.tipo]}</td>
                  <td>{x.entidad}</td>
                  <td>
                    {importe68(x.saldoCentimos ?? x.dispuestoCentimos)}
                    {x.fechaDispuesto &&
                      ` a ${x.fechaDispuesto}${x.fechaDispuesto > fecha ? ' (posterior a la consulta)' : ''}`}
                  </td>
                  <td>{importe68(x.disponibleCentimos)}</td>
                  <td>{importe68(x.cortoPlazoCentimos)}</td>
                  <td>{importe68(x.largoPlazoCentimos)}</td>
                  <td>{x.fechaVencimiento ?? '—'}</td>
                  <td>{pctBps(x.costeEfectivoPb)}</td>
                  <td>
                    {x.posicionId && (
                      <button
                        className={btnGhostCls}
                        onClick={() => ver(x.posicionId!)}
                      >
                        Detalle
                      </button>
                    )}
                    {escribe && x.posicionId && (
                      <>
                        <button
                          className={btnGhostCls}
                          onClick={() =>
                            operar({ accion: 'actualizar', posicion: x })
                          }
                        >
                          Actualizar
                        </button>
                        <button
                          className={btnGhostCls}
                          onClick={() =>
                            operar({ accion: 'cancelar', posicion: x })
                          }
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                    {escribe &&
                      !x.posicionId &&
                      x.origenId &&
                      x.tipo !== 'cuenta' && (
                        <button
                          className={btnGhostCls}
                          onClick={() =>
                            operar({ accion: 'enlazar', posicion: x })
                          }
                        >
                          Añadir comisiones
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </Tabla>
          </>
        )}
      </Seccion>
      {detalle && (
        <Detalle key={detalle} id={detalle} usuario={usuario} fecha={fecha} />
      )}
      {p && (
        <Seccion titulo="Cuadre con el mayor">
          <p>
            {p.cuadra
              ? '🟢 El pool cuadra con el mayor.'
              : '🔴 El pool no cuadra con el mayor.'}
          </p>
          <p className="text-sm">
            Los avales y el confirming no tienen cuenta de deuda y no se
            comparan; las cuentas, solo con la fecha de hoy.
          </p>
          <Tabla
            etiqueta="Cuadre con el mayor"
            columnas={['Grupo', 'Pool', 'Mayor', 'Diferencia']}
          >
            {p.cuadre.map((c) => (
              <tr key={c.grupo} className="border-t">
                <td className="p-2">{GRUPO[c.grupo] ?? c.grupo}</td>
                <td>{importe68(c.poolCentimos)}</td>
                <td>{importe68(c.mayorCentimos)}</td>
                <td>{importe68(c.diferenciaCentimos)}</td>
              </tr>
            ))}
          </Tabla>
        </Seccion>
      )}
    </>
  );
}

function Detalle({
  id,
  usuario,
  fecha,
}: {
  id: string;
  usuario: UserDto;
  fecha: string;
}) {
  const posicion = useQuery({
    queryKey: clave71(usuario, 'posicion', id, fecha),
    queryFn: () => api.posicion(id, fecha),
    retry: false,
  });
  const x = posicion.data;
  const c = x?.prestamo;
  return (
    <Seccion titulo="Detalle de la posición">
      <AvisoError error={posicion.error} />
      {x && (
        <p className="text-sm">
          <strong>{x.referencia}</strong> · {TIPO_POSICION[x.tipo]} ·{' '}
          {x.entidad} · apertura {pctBps(x.comisionAperturaPb)} · estudio{' '}
          {importe68(x.gastosEstudioCentimos)} · no disposición{' '}
          {pctBps(x.comisionNoDisposicionPb)}
        </p>
      )}
      {c && (
        <>
          <p className="text-sm">
            Capital vivo {importe68(c.capitalVivoCentimos)} · corto plazo{' '}
            {importe68(c.cortoPlazoCentimos)} · largo plazo{' '}
            {importe68(c.largoPlazoCentimos)} · intereses devengados{' '}
            {importe68(c.interesesDevengadosCentimos)} · coste efectivo{' '}
            {pctBps(c.costeEfectivoPb)}
          </p>
          <Tabla
            etiqueta="Cuadro de amortización"
            columnas={[
              'Cuota',
              'Fecha',
              'Importe',
              'Intereses',
              'Capital',
              'Pendiente',
            ]}
          >
            {c.cuadro.map((f) => (
              <tr key={f.numero} className="border-t">
                <td className="p-2">{f.numero}</td>
                <td>{f.fecha}</td>
                <td>{importe68(f.importe)}</td>
                <td>{importe68(f.intereses)}</td>
                <td>{importe68(f.capital)}</td>
                <td>{importe68(f.pendiente)}</td>
              </tr>
            ))}
          </Tabla>
        </>
      )}
    </Seccion>
  );
}
