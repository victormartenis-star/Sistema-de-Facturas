'use client';

import { useQuery } from '@tanstack/react-query';
import { ROLES_ADMINISTRACION, tieneRol } from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import { METRICA, RESULTADO, valorCovenant } from '@/lib/bancos';
import { pctBps } from '@/lib/importes';
import { btnGhostCls, btnPrimaryCls } from '@/components/ui';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { clave71, type Props71 } from './comunes';

export function Covenants({ usuario, operar }: Props71) {
  const covenants = useQuery({
    queryKey: clave71(usuario, 'covenants'),
    queryFn: () => api.covenants(),
    retry: false,
  });
  const proyeccion = useQuery({
    queryKey: clave71(usuario, 'proyeccion'),
    queryFn: () => api.proyeccion(),
    retry: false,
  });
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const p = proyeccion.data;
  return (
    <Seccion
      titulo="Covenants"
      acciones={
        escribe && (
          <>
            <button
              className={btnGhostCls}
              onClick={() => operar({ accion: 'evaluar' })}
            >
              Evaluar un mes
            </button>
            <button
              className={btnPrimaryCls}
              onClick={() => operar({ accion: 'covenant' })}
            >
              Registrar covenant
            </button>
          </>
        )
      }
    >
      <AvisoError error={covenants.error} />
      <p className="text-sm">Se evalúan solos al cerrar cada mes.</p>
      {covenants.data?.length === 0 && <p>Sin covenants registrados.</p>}
      <Tabla
        etiqueta="Covenants"
        columnas={[
          'Covenant',
          'Entidad',
          'Métrica',
          'Umbral',
          'Valor',
          'Holgura',
          'Situación',
          'Acciones',
        ]}
      >
        {covenants.data?.map((c) => {
          const u = c.ultimaPrueba;
          return (
            <tr key={c.id} className="border-t">
              <td className="p-2">{c.nombre}</td>
              <td>{c.entidad}</td>
              <td>{METRICA[c.metrica]}</td>
              <td>{valorCovenant(c.metrica, c.umbral)}</td>
              <td>{valorCovenant(c.metrica, u?.valor ?? null)}</td>
              <td>{pctBps(u?.holguraPb ?? null)}</td>
              <td>
                {c.estado === 'baja'
                  ? `Baja: ${c.motivoBaja ?? ''}`
                  : u
                    ? `${RESULTADO[u.resultado].luz} ${RESULTADO[u.resultado].texto} a ${u.fecha}${u.motivo ? ` · ${u.motivo}` : ''}`
                    : '⚪ Sin evaluar'}
                {c.mesesSinEvaluar.length > 0 &&
                  ` · faltan ${c.mesesSinEvaluar.join(', ')}`}
              </td>
              <td>
                {escribe && c.estado === 'vigente' && (
                  <button
                    className={btnGhostCls}
                    onClick={() => operar({ accion: 'baja', covenant: c })}
                  >
                    Dar de baja
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </Tabla>
      <AvisoError error={proyeccion.error} />
      {p && !p.plan && (
        <p className="text-sm">
          Sin proyección: hace falta un plan financiero aprobado.
        </p>
      )}
      {p?.plan && (
        <Tabla
          etiqueta="Proyección de covenants"
          columnas={['Covenant', 'Mes', 'Valor', 'Holgura', 'Situación']}
        >
          {p.covenants.flatMap((c) =>
            c.meses.map((m) => (
              <tr key={`${c.id}:${m.mes}`} className="border-t">
                <td className="p-2">{c.nombre}</td>
                <td>{m.mes}</td>
                <td>{valorCovenant(c.metrica, m.valor)}</td>
                <td>{pctBps(m.holguraPb)}</td>
                <td>
                  {RESULTADO[m.resultado].luz} {RESULTADO[m.resultado].texto}
                </td>
              </tr>
            )),
          )}
        </Tabla>
      )}
    </Seccion>
  );
}
