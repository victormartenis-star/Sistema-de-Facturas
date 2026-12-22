'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TIPO_SEGURO_LABELS } from '@erp/shared';
import { projectsApi, riesgosApi as api } from '@/lib/api';
import { importe68 } from '@/lib/comercial';
import { ESTADO_SINIESTRO } from '@/lib/riesgos';
import { labelCls, selectCls } from '@/components/ui';
import { AvisoError } from '../fiscal/comunes';
import { Seccion } from '../personal/comunes';
import { Tabla } from '../riesgo-clientes/comunes';
import { Boton, clave72, dirige, escribe, type Props72 } from './comunes';

const useObras = (usuario: Props72['usuario']) =>
  useQuery({
    queryKey: clave72(usuario, 'obras'),
    queryFn: () => projectsApi.list('', ''),
    retry: false,
  });

export function Polizas({ usuario, fecha, operar }: Props72) {
  const seguros = useQuery({
    queryKey: clave72(usuario, 'seguros', fecha),
    queryFn: () => api.seguros(fecha),
    retry: false,
  });
  const obras = useObras(usuario);
  const obra = (id: string | null) =>
    id === null
      ? 'Todas las obras'
      : (obras.data?.find((o) => o.id === id)?.code ?? 'Una obra');
  const polizas = seguros.data?.polizas;
  const siniestros =
    polizas?.flatMap((p) =>
      p.siniestros.map((s) => {
        const tipo = p.coberturas.find((c) => c.id === s.coberturaId)?.tipo;
        return {
          ...s,
          poliza: `${p.numero}${tipo ? ` · ${TIPO_SEGURO_LABELS[tipo]}` : ''}`,
        };
      }),
    ) ?? [];
  const admin = escribe(usuario);
  return (
    <Seccion titulo="Pólizas y siniestros">
      <AvisoError error={seguros.error} />
      <p className="text-sm">
        Las pólizas entran por el cierre mensual, con su factura. Aquí se anota
        qué cubren.
      </p>
      {polizas?.length === 0 && <p>Sin pólizas registradas.</p>}
      <Tabla
        etiqueta="Pólizas"
        columnas={[
          'Póliza',
          'Aseguradora',
          'Vigencia',
          'Prima',
          'Prima pendiente',
          'Coberturas',
          'Acciones',
        ]}
      >
        {polizas?.map((p) => (
          <tr key={p.id} className="border-t align-top">
            <td className="p-2">
              {p.numero} · {p.descripcion}
            </td>
            <td>{p.aseguradora}</td>
            <td>
              {p.desde} a {p.hasta}
              {p.estado === 'anulada'
                ? ' · anulada'
                : p.enVigor
                  ? ''
                  : ' · fuera de vigor'}
            </td>
            <td>{importe68(p.primaCentimos)}</td>
            <td>{importe68(p.primaPendienteCentimos)}</td>
            <td>
              <ul>
                {p.coberturas.map((c) => (
                  <li key={c.id}>
                    {TIPO_SEGURO_LABELS[c.tipo]} · {importe68(c.sumaCentimos)} ·
                    franquicia {importe68(c.franquiciaCentimos)} ·{' '}
                    {obra(c.obraId)}
                    {c.estado === 'baja' && ` · baja: ${c.motivoBaja ?? ''}`}
                    {admin && p.estado === 'activa' && (
                      <Boton
                        onClick={() =>
                          operar({
                            accion: 'siniestro',
                            ruta: '/seguros/siniestros',
                            sobre: `${p.numero} · ${TIPO_SEGURO_LABELS[c.tipo]}`,
                            fijo: { coberturaId: c.id },
                            ...(c.obraId && { inicial: { obraId: c.obraId } }),
                          })
                        }
                      >
                        Abrir siniestro
                      </Boton>
                    )}
                    {admin && c.estado === 'activa' && (
                      <Boton
                        onClick={() =>
                          operar({
                            accion: 'bajaCobertura',
                            ruta: `/seguros/coberturas/${c.id}/baja`,
                            version: c.version,
                            sobre: `${p.numero} · ${TIPO_SEGURO_LABELS[c.tipo]}`,
                          })
                        }
                      >
                        Quitar cobertura
                      </Boton>
                    )}
                  </li>
                ))}
              </ul>
            </td>
            <td>
              {admin && p.estado === 'activa' && (
                <Boton
                  onClick={() =>
                    operar({
                      accion: 'cobertura',
                      ruta: '/seguros',
                      sobre: `${p.numero} · ${p.descripcion}`,
                      fijo: { polizaId: p.id },
                    })
                  }
                >
                  Añadir cobertura
                </Boton>
              )}
            </td>
          </tr>
        ))}
      </Tabla>
      {siniestros.length > 0 && (
        <Tabla
          etiqueta="Siniestros"
          columnas={[
            'Referencia',
            'Póliza',
            'Fecha',
            'Obra',
            'Reclamado',
            'Indemnización',
            'Estado',
            'Acciones',
          ]}
        >
          {siniestros.map((s) => (
            <tr key={s.id} className="border-t">
              <td className="p-2">
                {s.referencia} · {s.descripcion}
              </td>
              <td>{s.poliza}</td>
              <td>{s.fechaSiniestro}</td>
              <td>{s.obraId ? obra(s.obraId) : '—'}</td>
              <td>{importe68(s.reclamadoCentimos)}</td>
              <td>{importe68(s.indemnizacionCentimos)}</td>
              <td>
                {ESTADO_SINIESTRO[s.estado]}
                {s.ultimaNota && ` · ${s.ultimaNota}`}
              </td>
              <td>
                {admin &&
                  (s.estado === 'abierto' || s.estado === 'en_tramite') && (
                    <Boton
                      onClick={() =>
                        operar({
                          accion: 'seguimiento',
                          ruta: `/seguros/siniestros/${s.id}/seguimiento`,
                          version: s.version,
                          sobre: `${s.poliza} · ${s.referencia} · reclamado ${importe68(s.reclamadoCentimos)}`,
                        })
                      }
                    >
                      Seguimiento
                    </Boton>
                  )}
              </td>
            </tr>
          ))}
        </Tabla>
      )}
    </Seccion>
  );
}

export function SegurosObra({ usuario, fecha, operar }: Props72) {
  const [obraId, setObra] = useState('');
  const obras = useObras(usuario);
  const seguros = useQuery({
    queryKey: clave72(usuario, 'obra', obraId, fecha),
    queryFn: () => api.obra(obraId, fecha),
    enabled: !!obraId,
    retry: false,
  });
  const d = obraId ? seguros.data : undefined;
  const elegida = obras.data?.find((o) => o.id === obraId);
  const sobre = elegida ? `${elegida.code} · ${elegida.name}` : undefined;
  return (
    <Seccion
      titulo="Seguros exigidos por obra"
      acciones={
        obraId &&
        escribe(usuario) && (
          <Boton
            principal
            onClick={() =>
              operar({
                accion: 'requisito',
                ruta: `/obras/${obraId}/seguros`,
                sobre,
              })
            }
          >
            Exigir seguro
          </Boton>
        )
      }
    >
      <AvisoError error={obras.error ?? (obraId ? seguros.error : null)} />
      <label className="block max-w-md">
        <span className={labelCls}>Obra a revisar</span>
        <select
          className={selectCls}
          value={obraId}
          onChange={(e) => setObra(e.target.value)}
        >
          <option value="">Elige una obra</option>
          {obras.data?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.code} · {o.name}
            </option>
          ))}
        </select>
      </label>
      {d && (
        <>
          <p role="status">
            {d.requisitos.length === 0
              ? '⚪ Sin seguros exigidos registrados: no impide empezar la obra.'
              : d.cubierta
                ? `🟢 Cubierta a fecha ${d.fecha}.`
                : `🔴 Falta cobertura a fecha ${d.fecha}.`}
          </p>
          <p className="text-sm">
            Para pasar la obra a en curso cuenta la cobertura del día en que se
            hace.
          </p>
          <Tabla
            etiqueta="Seguros exigidos"
            columnas={[
              'Seguro',
              'Mínimo',
              'Mejor cobertura en vigor',
              'Situación',
              'Origen',
              'Acciones',
            ]}
          >
            {d.requisitos.map((r, i) => {
              // Mismo orden que los requisitos: puede haber dos del mismo tipo.
              const x = d.detalle[i];
              return (
                <tr key={r.id} className="border-t">
                  <td className="p-2">{TIPO_SEGURO_LABELS[r.tipo]}</td>
                  <td>{importe68(r.minimoCentimos)}</td>
                  <td>{importe68(x?.contratadoCentimos)}</td>
                  <td>{x?.cubierto ? '🟢 Cubierto' : '🔴 Falta'}</td>
                  <td>{r.origen}</td>
                  <td>
                    {dirige(usuario) && r.estado === 'vigente' && (
                      <Boton
                        onClick={() =>
                          operar({
                            accion: 'bajaRequisito',
                            ruta: `/obras/${obraId}/seguros/${r.id}/baja`,
                            version: r.version,
                            sobre: `${sobre} · ${TIPO_SEGURO_LABELS[r.tipo]}`,
                          })
                        }
                      >
                        Quitar exigencia
                      </Boton>
                    )}
                  </td>
                </tr>
              );
            })}
          </Tabla>
        </>
      )}
    </Seccion>
  );
}
