'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROLES_ADMINISTRACION, tieneRol, hoyMadrid } from '@erp/shared';
import { bancosApi as api } from '@/lib/api';
import { finDeMes, mesAnterior } from '@/lib/bancos';
import { importe68 } from '@/lib/comercial';
import { btnPrimaryCls } from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { clave71, type Props71 } from './comunes';

export function Cierre({ usuario, operar }: Props71) {
  const [mes, setMes] = useState(() => mesAnterior(hoyMadrid()));
  const fecha = finDeMes(mes);
  const prevision = useQuery({
    queryKey: clave71(usuario, 'cierre', fecha),
    queryFn: () => api.previsionCierre(fecha!),
    enabled: !!fecha,
    retry: false,
  });
  const c = prevision.data;
  const cuadra = c?.grupos.every((g) => g.cuadra);
  return (
    <Seccion
      titulo="Cierre financiero"
      acciones={
        tieneRol(usuario.role, ROLES_ADMINISTRACION) &&
        c &&
        cuadra &&
        c.apuntes.length > 0 && (
          <button
            className={btnPrimaryCls}
            onClick={() =>
              operar({
                accion: 'cierre',
                fecha: c.fecha,
                apuntes: c.apuntes.length,
              })
            }
          >
            Contabilizar cierre
          </button>
        )
      }
    >
      <p className="text-sm">
        Pasa del largo al corto plazo las cuotas de los próximos doce meses y
        devenga los intereses. Solo contabiliza lo que falta.
      </p>
      <div className="max-w-xs">
        <Campo
          etiqueta="Mes del cierre (AAAA-MM)"
          type="month"
          valor={mes}
          onCambio={setMes}
        />
      </div>
      <AvisoError error={prevision.error} />
      {c && (
        <>
          <Tabla
            etiqueta="Corto y largo plazo"
            columnas={[
              'Grupo',
              'Corto según cuadro',
              'Largo según cuadro',
              'Corto en el mayor',
              'Largo en el mayor',
              'Diferencia',
              'Traspaso a corto',
            ]}
          >
            {c.grupos.map((g) => (
              <tr key={g.grupo} className="border-t">
                <td className="p-2">
                  {g.grupo === 'prestamos' ? 'Préstamos' : 'Leasing'}
                </td>
                <td>{importe68(g.cortoCuadroCentimos)}</td>
                <td>{importe68(g.largoCuadroCentimos)}</td>
                <td>{importe68(g.cortoMayorCentimos)}</td>
                <td>{importe68(g.largoMayorCentimos)}</td>
                <td>{importe68(g.diferenciaCentimos)}</td>
                <td>{importe68(g.traspasoCentimos)}</td>
              </tr>
            ))}
          </Tabla>
          {!cuadra && (
            <p role="alert">
              El mayor no cuadra con los cuadros: revisa el alta de la deuda y
              las cuotas antes de contabilizar.
            </p>
          )}
          {c.apuntes.length === 0 ? (
            <p>Nada pendiente de contabilizar en este cierre.</p>
          ) : (
            <Tabla
              etiqueta="Apuntes pendientes del cierre"
              columnas={['Cuenta', 'Debe', 'Haber']}
            >
              {c.apuntes.map((a, i) => (
                <tr key={i} className="border-t">
                  <td className="p-2">{a.cuenta}</td>
                  <td>{importe68(a.debeCentimos)}</td>
                  <td>{importe68(a.haberCentimos)}</td>
                </tr>
              ))}
            </Tabla>
          )}
        </>
      )}
    </Seccion>
  );
}
