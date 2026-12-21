'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  tieneRol,
  type UserDto,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import { equiposApi, flotaLeasingApi as api, resultadoApi } from '@/lib/api';
import {
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  selectCls,
} from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { FormularioFlota, type OperacionFlota } from './formulario';

/** Céntimos (texto entero) a euros con BigInt: nunca flotantes. */
const euros = (texto: string | null) => {
  if (texto === null) return '—';
  const c = BigInt(texto);
  const a = c < 0n ? -c : c;
  return `${c < 0n ? '−' : ''}${(a / 100n).toLocaleString('es-ES')},${String(a % 100n).padStart(2, '0')} €`;
};
/** Puntos básicos a porcentaje con dos decimales. */
const porcentaje = (pb: number) =>
  `${Math.trunc(pb / 100)},${String(pb % 100).padStart(2, '0')} %`;
const hoy = () => new Date().toISOString().slice(0, 10);
const esFecha = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f);
const Tabla = ({
  columnas,
  children,
}: {
  columnas: string[];
  children: React.ReactNode;
}) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-sm">
      <thead>
        <tr>
          {columnas.map((t) => (
            <th key={t} className="p-2">
              {t}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export default function FlotaLeasingPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return <p>No tienes permiso para consultar la flota y el leasing.</p>;
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [fecha, setFecha] = useState(hoy);
  const [seleccionado, seleccionar] = useState('');
  const [equipoId, setEquipoId] = useState('');
  const [desde, setDesde] = useState(() => `${hoy().slice(0, 4)}-01-01`);
  const [hasta, setHasta] = useState(hoy);
  const [margen, setMargen] = useState('0');
  const [operacion, operar] = useState<OperacionFlota | null>(null);
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const aprueba = tieneRol(usuario.role, ROLES_APROBADOR);
  const clave = (...partes: unknown[]) => [
    'fase42',
    usuario.companyId,
    usuario.id,
    usuario.role,
    ...partes,
  ];
  const valida = esFecha(fecha);
  const resumen = useQuery({
    queryKey: clave('resumen', fecha),
    queryFn: () => api.resumen(fecha),
    enabled: valida,
    retry: false,
  });
  const leasings = useQuery({
    queryKey: clave('leasings', fecha),
    queryFn: () => api.leasings(fecha),
    enabled: valida,
    retry: false,
  });
  const detalle = useQuery({
    queryKey: clave('leasing', seleccionado, fecha),
    queryFn: () => api.leasing(seleccionado, fecha),
    enabled: valida && !!seleccionado,
    retry: false,
  });
  const estudios = useQuery({
    queryKey: clave('estudios'),
    queryFn: () => api.estudios(),
    retry: false,
  });
  const equipos = useQuery({
    queryKey: clave('equipos'),
    queryFn: () => equiposApi.list(),
    retry: false,
  });
  const margenPb = /^\d{1,5}$/.test(margen) ? Number(margen) : -1;
  const periodo = esFecha(desde) && esFecha(hasta) && margenPb >= 0;
  const coste = useQuery({
    queryKey: clave('coste', equipoId, desde, hasta, margenPb),
    queryFn: () => api.coste(equipoId, { desde, hasta, margenPb }),
    enabled: !!equipoId && periodo,
    retry: false,
  });
  const prevision = useQuery({
    queryKey: clave('prevision', equipoId, fecha),
    queryFn: () => api.prevision(equipoId, fecha),
    enabled: !!equipoId && valida,
    retry: false,
  });
  const seguros = useQuery({
    queryKey: clave('seguros', fecha),
    queryFn: () => api.seguros(fecha),
    enabled: valida,
    retry: false,
  });
  const polizas = useQuery({
    queryKey: clave('polizas'),
    queryFn: () => resultadoApi.polizas(),
    enabled: escribe,
    retry: false,
  });
  const activas = (polizas.data ?? [])
    .filter((p) => p.estado === 'activa')
    .map((p) => ({ id: p.id, numero: p.numero, version: p.version }));
  const r = resumen.data;
  const c = coste.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Flota y leasing"
        subtitle="Leasing de equipos, estudios con doble persona, coste por hora, revisiones y seguros de flota."
      />
      <div className="max-w-xs">
        <Campo
          etiqueta="Fecha de consulta"
          type="date"
          valor={fecha}
          onCambio={setFecha}
        />
      </div>

      <Seccion titulo="Leasing frente a contabilidad">
        <AvisoError error={resumen.error} />
        {r && (
          <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            <dt>Contratos vigentes</dt>
            <dd>{r.contratosVigentes}</dd>
            <dt>Capital vivo</dt>
            <dd>{euros(r.capitalVivoCentimos)}</dd>
            <dt>Corto plazo (5240)</dt>
            <dd>
              {euros(r.cortoPlazoCentimos)} · mayor{' '}
              {euros(r.mayorCortoCentimos)}
            </dd>
            <dt>Largo plazo (1740)</dt>
            <dd>
              {euros(r.largoPlazoCentimos)} · mayor{' '}
              {euros(r.mayorLargoCentimos)}
            </dd>
            <dt>Diferencia con el mayor</dt>
            <dd>{euros(r.diferenciaCentimos)}</dd>
            <dt>Reclasificación pendiente</dt>
            <dd>{euros(r.reclasificacionPendienteCentimos)}</dd>
            <dt>Intereses del ejercicio</dt>
            <dd>
              {euros(r.interesesEjercicioCentimos)} · 6623{' '}
              {euros(r.mayorInteresesCentimos)}
            </dd>
          </dl>
        )}
        <p className="text-sm">
          Cuadre informativo: el ERP no genera asientos de leasing.
        </p>
      </Seccion>

      <Seccion
        titulo="Contratos de leasing"
        acciones={
          escribe && (
            <button
              className={btnPrimaryCls}
              onClick={() => operar({ accion: 'alta' })}
            >
              Alta de leasing
            </button>
          )
        }
      >
        <AvisoError error={leasings.error} />
        {leasings.isPending && valida && <p>Cargando contratos…</p>}
        <Tabla
          columnas={[
            'Referencia',
            'Estado',
            'Cuota',
            'Capital vivo',
            'Corto plazo',
            'Largo plazo',
            'Próxima cuota',
            'Acciones',
          ]}
        >
          {leasings.data?.map((x) => (
            <tr key={x.id} className="border-t">
              <td className="p-2">
                <button
                  className={btnGhostCls}
                  onClick={() => seleccionar(x.id)}
                >
                  {x.referencia}
                </button>
              </td>
              <td>{x.estado}</td>
              <td>{euros(x.cuotaCentimos)}</td>
              <td>{euros(x.capitalVivoCentimos)}</td>
              <td>{euros(x.cortoPlazoCentimos)}</td>
              <td>{euros(x.largoPlazoCentimos)}</td>
              <td>
                {x.proximaCuota
                  ? `${x.proximaCuota.fecha} · ${euros(x.proximaCuota.importe)}`
                  : '—'}
              </td>
              <td>
                {escribe && x.estado === 'vigente' && (
                  <button
                    className={btnGhostCls}
                    onClick={() =>
                      operar({ accion: 'cancelacion', leasing: x })
                    }
                  >
                    Estudiar cancelación
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Tabla>
        <AvisoError error={detalle.error} />
        {detalle.data && (
          <section aria-label="Cuadro de amortización" className="space-y-2">
            <h3 className="font-medium">
              Cuadro de {detalle.data.referencia} · tipo{' '}
              {porcentaje(detalle.data.tipoInteresPb)} · intereses totales{' '}
              {euros(detalle.data.totalInteresesCentimos)}
            </h3>
            <Tabla
              columnas={[
                'Nº',
                'Tipo',
                'Fecha',
                'Importe',
                'Intereses',
                'Capital',
                'Pendiente',
              ]}
            >
              {detalle.data.cuadro.map((f) => (
                <tr key={`${f.tipo}-${f.numero}`} className="border-t">
                  <td className="p-2">{f.numero}</td>
                  <td>{f.tipo}</td>
                  <td>{f.fecha}</td>
                  <td>{euros(f.importe)}</td>
                  <td>{euros(f.intereses)}</td>
                  <td>{euros(f.capital)}</td>
                  <td>{euros(f.pendiente)}</td>
                </tr>
              ))}
            </Tabla>
          </section>
        )}
      </Seccion>

      <Seccion
        titulo="Estudios de leasing"
        acciones={
          escribe && (
            <button
              className={btnPrimaryCls}
              onClick={() => operar({ accion: 'compra' })}
            >
              Estudio compra o leasing
            </button>
          )
        }
      >
        <AvisoError error={estudios.error} />
        <p className="text-sm">
          Aprobar o rechazar un estudio requiere una persona distinta de quien
          lo propuso.
        </p>
        <Tabla
          columnas={[
            'Fecha',
            'Tipo',
            'Descripción',
            'Recomendación',
            'Estado',
            'Acciones',
          ]}
        >
          {estudios.data?.map((x) => (
            <tr key={x.id} className="border-t">
              <td className="p-2">{x.fecha}</td>
              <td>
                {x.tipo === 'cancelacion' ? 'Cancelación' : 'Compra o leasing'}
              </td>
              <td>{x.descripcion}</td>
              <td>{x.recomendacion}</td>
              <td>
                {x.estado}
                {x.motivoRevision && ` · ${x.motivoRevision}`}
              </td>
              <td>
                {aprueba &&
                  x.estado === 'propuesto' &&
                  x.propuestoPor !== usuario.id && (
                    <>
                      <button
                        className={btnGhostCls}
                        onClick={() =>
                          operar({ accion: 'aprobar', estudio: x })
                        }
                      >
                        Aprobar
                      </button>
                      <button
                        className={btnGhostCls}
                        onClick={() =>
                          operar({ accion: 'rechazar', estudio: x })
                        }
                      >
                        Rechazar
                      </button>
                    </>
                  )}
                {x.estado === 'propuesto' &&
                  x.propuestoPor === usuario.id &&
                  'Otra persona debe decidir'}
              </td>
            </tr>
          ))}
        </Tabla>
      </Seccion>

      <Seccion titulo="Coste por hora y revisiones del equipo">
        <AvisoError error={equipos.error} />
        <div className="grid gap-3 md:grid-cols-4">
          <label className="block">
            Equipo
            <select
              className={selectCls}
              value={equipoId}
              onChange={(e) => setEquipoId(e.target.value)}
            >
              <option value="">Selecciona…</option>
              {equipos.data?.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nombre}
                </option>
              ))}
            </select>
          </label>
          <Campo
            etiqueta="Desde"
            type="date"
            valor={desde}
            onCambio={setDesde}
          />
          <Campo
            etiqueta="Hasta"
            type="date"
            valor={hasta}
            onCambio={setHasta}
          />
          <Campo
            etiqueta="Margen (pb)"
            type="number"
            valor={margen}
            onCambio={setMargen}
          />
        </div>
        <AvisoError error={coste.error} />
        {c && (
          <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            <dt>Horas trabajadas</dt>
            <dd>{c.horasTrabajadas}</dd>
            <dt>Amortización</dt>
            <dd>{euros(c.amortizacionCentimos)}</dd>
            <dt>Mantenimiento</dt>
            <dd>{euros(c.mantenimientoCentimos)}</dd>
            <dt>Combustible</dt>
            <dd>{euros(c.combustibleCentimos)}</dd>
            <dt>Seguro</dt>
            <dd>{euros(c.seguroCentimos)}</dd>
            <dt>Otros</dt>
            <dd>{euros(c.otrosCentimos)}</dd>
            <dt>Intereses del leasing</dt>
            <dd>{euros(c.interesesLeasingCentimos)}</dd>
            <dt>Coste total</dt>
            <dd>{euros(c.totalCentimos)}</dd>
            <dt>Coste por hora</dt>
            <dd>{euros(c.costeHoraCentimos)}</dd>
            <dt>Tarifa con margen (obras y ofertas)</dt>
            <dd>{euros(c.tarifaConMargenCentimos)}</dd>
            <dt>Tarifa interna vigente</dt>
            <dd>{c.tarifaVigente === null ? '—' : `${c.tarifaVigente} €/h`}</dd>
          </dl>
        )}
        {c?.avisos.map((a) => (
          <p key={a} className="text-sm text-amber-800">
            {a}
          </p>
        ))}
        <AvisoError error={prevision.error} />
        {prevision.data && (
          <Tabla columnas={['Plan', 'Tipo', 'Próxima revisión', 'Situación']}>
            {prevision.data.planes.map((p) => (
              <tr key={p.planId} className="border-t">
                <td className="p-2">{p.nombre}</td>
                <td>{p.tipo}</td>
                <td>{p.fechaPrevista ?? 'Sin ritmo de uso'}</td>
                <td>{p.vencido ? 'Vencida' : 'Al día'}</td>
              </tr>
            ))}
          </Tabla>
        )}
        {prevision.data?.planes.length === 0 && (
          <p className="text-sm">Sin planes de mantenimiento activos.</p>
        )}
      </Seccion>

      <Seccion
        titulo="Seguros de flota"
        acciones={
          escribe && (
            <button
              className={btnPrimaryCls}
              onClick={() => operar({ accion: 'vincular' })}
            >
              Vincular póliza
            </button>
          )
        }
      >
        <AvisoError error={seguros.error} />
        {seguros.data && (
          <p className="text-sm">
            Equipos sin seguro vigente: {seguros.data.sinSeguro}
          </p>
        )}
        <Tabla
          columnas={['Equipo', 'Cubierto', 'Pólizas', 'Prima de las pólizas']}
        >
          {seguros.data?.equipos.map((e) => (
            <tr key={e.equipoId} className="border-t">
              <td className="p-2">{e.nombre}</td>
              <td>{e.cubierto ? 'Sí' : 'No'}</td>
              <td>
                {e.polizas.map((p) => (
                  <span key={p.id} className="mr-2">
                    {p.numero} ({p.inicio} a {p.fin})
                    {escribe && (
                      <button
                        className={btnGhostCls}
                        onClick={() =>
                          operar({
                            accion: 'vincular',
                            poliza: {
                              id: p.id,
                              numero: p.numero,
                              version: p.version,
                            },
                          })
                        }
                      >
                        Cambiar
                      </button>
                    )}
                  </span>
                ))}
              </td>
              <td>
                {euros(
                  e.polizas
                    .reduce((s, p) => s + BigInt(p.primaCentimos), 0n)
                    .toString(),
                )}
              </td>
            </tr>
          ))}
        </Tabla>
      </Seccion>

      {operacion && (
        <FormularioFlota
          o={operacion}
          usuario={usuario}
          polizas={
            operacion.accion === 'vincular' && operacion.poliza
              ? [
                  operacion.poliza,
                  ...activas.filter((p) => p.id !== operacion.poliza!.id),
                ]
              : activas
          }
          onCerrar={() => operar(null)}
        />
      )}
    </div>
  );
}
