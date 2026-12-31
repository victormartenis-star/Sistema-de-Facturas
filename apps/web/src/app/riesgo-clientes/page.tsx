'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  fechaRiesgoQuerySchema,
  tieneRol,
  hoyMadrid,
  type UserDto,
} from '@erp/shared';
import { useAuth } from '@/lib/auth';
import { riesgoClientesApi as api } from '@/lib/api';
import { importe68, pb68 } from '@/lib/comercial';
import {
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  labelCls,
  selectCls,
} from '@/components/ui';
import { Campo } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { ESTADO_LIMITE, Tabla } from './comunes';
import { FichaRiesgo } from './ficha';
import { FormularioRiesgo, type OperacionRiesgo } from './formulario';

const ALERTAS = {
  limite_superado: 'Límite superado',
  revision_limite: 'Revisión de límite vencida',
  scoring_empeora: 'Scoring empeora',
  cobro_no_producido: 'Cobro no producido',
} as const;

export default function RiesgoClientesPage() {
  const { user } = useAuth();
  if (!user || !tieneRol(user.role, ROLES_LECTURA_ADMINISTRACION))
    return <p>No tienes permiso para consultar el riesgo de clientes.</p>;
  return (
    <Panel key={`${user.companyId}:${user.id}:${user.role}`} usuario={user} />
  );
}

function Panel({ usuario }: { usuario: UserDto }) {
  const [fecha, setFecha] = useState(hoyMadrid);
  const [meses, setMeses] = useState(3);
  const [clienteId, seleccionar] = useState('');
  const [operacion, operar] = useState<OperacionRiesgo | null>(null);
  const escribe = tieneRol(usuario.role, ROLES_ADMINISTRACION);
  const aprueba = tieneRol(usuario.role, ROLES_APROBADOR);
  const clave = (...partes: unknown[]) => [
    'fase70',
    usuario.companyId,
    usuario.id,
    usuario.role,
    ...partes,
  ];
  const valida = fechaRiesgoQuerySchema.safeParse({ fecha }).success;
  const riesgos = useQuery({
    queryKey: clave('riesgos', fecha),
    queryFn: () => api.riesgos(fecha),
    enabled: valida,
    retry: false,
  });
  const alertas = useQuery({
    queryKey: clave('alertas', fecha),
    queryFn: () => api.alertas(fecha),
    enabled: valida,
    retry: false,
  });
  const prevision = useQuery({
    queryKey: clave('prevision', fecha, meses),
    queryFn: () => api.prevision({ fecha, meses }),
    enabled: valida,
    retry: false,
  });
  const limites = useQuery({
    queryKey: clave('limites'),
    queryFn: () => api.limites(),
    retry: false,
  });
  const reclamaciones = useQuery({
    queryKey: clave('reclamaciones'),
    queryFn: () => api.reclamaciones(),
    retry: false,
  });
  const seguros = useQuery({
    queryKey: clave('seguros'),
    queryFn: () => api.seguros(),
    retry: false,
  });
  const p = prevision.data;
  const accion = (texto: string, o: OperacionRiesgo) =>
    escribe && (
      <button className={btnPrimaryCls} onClick={() => operar(o)}>
        {texto}
      </button>
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Riesgo de clientes y cobros"
        subtitle="Exposición, límites con doble persona, scoring, reclamaciones, previsión y seguro de crédito."
      />
      <div className="max-w-xs">
        <Campo
          etiqueta="Fecha de consulta"
          type="date"
          valor={fecha}
          onCambio={setFecha}
        />
      </div>

      <Seccion titulo="Alertas de cobro">
        <AvisoError error={alertas.error} />
        {alertas.data?.length === 0 && <p>Sin alertas a esta fecha.</p>}
        <ul className="space-y-1 text-sm">
          {alertas.data?.map((a, i) => (
            <li key={i}>
              <strong>{ALERTAS[a.tipo]}</strong> · {a.cliente}: {a.detalle}
              {a.importe && ` · ${importe68(a.importe)}`}
            </li>
          ))}
        </ul>
      </Seccion>

      <Seccion
        titulo="Exposición por cliente"
        acciones={accion('Proponer límite', { accion: 'limite' })}
      >
        <AvisoError error={riesgos.error} />
        {riesgos.isLoading && <p>Cargando clientes…</p>}
        {riesgos.data?.length === 0 && <p>Sin clientes con riesgo.</p>}
        <Tabla
          etiqueta="Exposición por cliente"
          columnas={[
            'Cliente',
            'Scoring',
            'Exposición',
            'Vencido',
            'Límite',
            'Uso',
            'Situación',
          ]}
        >
          {riesgos.data?.map((x) => (
            <tr key={x.contactId} className="border-t">
              <td className="p-2">
                <button
                  className={btnGhostCls}
                  onClick={() => seleccionar(x.contactId)}
                >
                  {x.nombre}
                </button>
              </td>
              <td>
                {x.clase} ({x.puntos})
              </td>
              <td>{importe68(x.exposicion.total)}</td>
              <td>{importe68(x.vencido)}</td>
              <td>{importe68(x.evaluacion.limite)}</td>
              <td>{pb68(x.evaluacion.usoPb)}</td>
              <td>
                {ESTADO_LIMITE[x.evaluacion.estado]}
                {x.evaluacion.bloquea && ' (bloquea)'}
                {x.limitePropuesto && ' · límite pendiente de decidir'}
              </td>
            </tr>
          ))}
        </Tabla>
      </Seccion>

      {clienteId && valida && (
        <FichaRiesgo
          key={clienteId}
          clienteId={clienteId}
          fecha={fecha}
          clave={clave}
        />
      )}

      <Seccion titulo="Límites de riesgo">
        <AvisoError error={limites.error} />
        <Tabla
          etiqueta="Límites de riesgo"
          columnas={[
            'Cliente',
            'Límite',
            'Modo',
            'Revisión',
            'Estado',
            'Motivo',
            'Acciones',
          ]}
        >
          {limites.data?.map((l) => (
            <tr key={l.id} className="border-t">
              <td className="p-2">{l.cliente}</td>
              <td>{importe68(l.importe)}</td>
              <td>{l.modo}</td>
              <td>{l.fechaRevision}</td>
              <td>
                {l.estado}
                {l.motivoRevision && ` · ${l.motivoRevision}`}
              </td>
              <td>{l.motivo}</td>
              <td>
                {l.estado === 'propuesto' &&
                  (l.creadoPor === usuario.id
                    ? 'Otra persona debe decidir'
                    : aprueba && (
                        <>
                          <button
                            className={btnGhostCls}
                            onClick={() =>
                              operar({ accion: 'aprobar', limite: l })
                            }
                          >
                            Aprobar
                          </button>
                          <button
                            className={btnGhostCls}
                            onClick={() =>
                              operar({ accion: 'rechazar', limite: l })
                            }
                          >
                            Rechazar
                          </button>
                        </>
                      ))}
              </td>
            </tr>
          ))}
        </Tabla>
      </Seccion>

      <Seccion
        titulo="Previsión de cobros"
        acciones={
          <label>
            <span className={labelCls}>Meses</span>
            <select
              className={selectCls}
              value={meses}
              onChange={(e) => setMeses(Number(e.target.value))}
            >
              {[1, 3, 6, 12].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        }
      >
        <AvisoError error={prevision.error} />
        {p && (
          <>
            <p className="text-sm">
              Pendiente {importe68(p.pendiente)} · esperado{' '}
              {importe68(p.esperado)}
            </p>
            <Tabla
              etiqueta="Previsión por mes"
              columnas={['Mes', 'Pendiente', 'Esperado']}
            >
              {[...p.porMes, { mes: 'Después', ...p.posterior }].map((m) => (
                <tr key={m.mes} className="border-t">
                  <td className="p-2">{m.mes}</td>
                  <td>{importe68(m.pendiente)}</td>
                  <td>{importe68(m.esperado)}</td>
                </tr>
              ))}
            </Tabla>
            <Tabla
              etiqueta="Previsión por cliente"
              columnas={['Cliente', 'Retraso medio', 'Pendiente', 'Esperado']}
            >
              {p.porCliente.map((c) => (
                <tr key={c.contactId} className="border-t">
                  <td className="p-2">{c.nombre}</td>
                  <td>{c.retrasoMedioDias} días</td>
                  <td>{importe68(c.pendiente)}</td>
                  <td>{importe68(c.esperado)}</td>
                </tr>
              ))}
            </Tabla>
          </>
        )}
      </Seccion>

      <Seccion
        titulo="Reclamaciones"
        acciones={accion('Ejecutar reclamaciones', { accion: 'reclamar' })}
      >
        <AvisoError error={reclamaciones.error} />
        <p className="text-sm">
          Las cartas quedan registradas, pero el ERP no las envía.
        </p>
        {reclamaciones.data?.length === 0 && <p>Sin reclamaciones.</p>}
        {reclamaciones.data?.map((r) => (
          <details key={r.id} className="border-t py-2 text-sm">
            <summary>
              {r.fecha} · {r.origen === 'manual' ? 'manual' : 'automática'} ·{' '}
              {r.cartas} cartas · demora {pb68(r.tipoDemoraPb)} · intereses{' '}
              {importe68(r.intereses)} · candidatos a dudoso{' '}
              {r.candidatosDudoso}
            </summary>
            <ul className="space-y-1 p-2">
              {r.detalle.map((c) => (
                <li key={c.id}>
                  <strong>
                    {c.cliente} · {c.plantilla}
                  </strong>
                  : {c.texto}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </Seccion>

      <Seccion
        titulo="Seguro de crédito"
        acciones={accion('Registrar seguro', { accion: 'seguro' })}
      >
        <AvisoError error={seguros.error} />
        <Tabla
          etiqueta="Seguro de crédito"
          columnas={[
            'Cliente',
            'Aseguradora',
            'Póliza',
            'Cobertura',
            'Porcentaje',
            'Vigencia',
            'Aviso',
          ]}
        >
          {seguros.data?.map((s) => (
            <tr key={s.id} className="border-t">
              <td className="p-2">{s.cliente}</td>
              <td>{s.aseguradora}</td>
              <td>{s.poliza}</td>
              <td>{importe68(s.cobertura)}</td>
              <td>{pb68(s.coberturaPb)}</td>
              <td>
                {s.desde} a {s.hasta}
              </td>
              <td>{s.plazoAvisoDias} días</td>
            </tr>
          ))}
        </Tabla>
      </Seccion>

      {operacion && (
        <FormularioRiesgo
          o={operacion}
          usuario={usuario}
          onCerrar={() => operar(null)}
        />
      )}
    </div>
  );
}
