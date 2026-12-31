'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  TIPOS_SOLICITUD_AUDITORIA,
  crearSolicitudAuditoriaSchema,
  entregarSolicitudSchema,
  type CrearSolicitudAuditoriaInput,
  type EntregarSolicitudInput,
  type ResolverSolicitudInput,
  type SolicitudAuditoriaDto,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { SelectorDocumento } from '@/components/selector-documento';
import { useAvisarError } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  Modal,
  TableSkeleton,
} from '@/components/ui';
import { auditoriaExternaApi, cumplimientoLegalApi } from '@/lib/api';
import {
  ESTADOS_SOLICITUD,
  NOMBRE_SOLICITUD,
  extractoCsv,
  tablaExtracto,
} from '@/lib/cuentas-auditoria';
import { descargar, descargarCsv } from '@/lib/descarga';
import { usePermisos } from '@/lib/permisos';
import {
  Campo,
  ModalFormulario,
  useCambio64,
  type Props64,
} from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta, SelectorPersona } from '../umbrales/comunes';

type Accion = 'entregar' | 'ver' | 'devuelta' | 'anulada';

export function Solicitudes({ ejercicio, usuario }: Props64) {
  const { can } = usePermisos();
  const administra = can('cambiarEstado', 'contabilidad');
  const avisar = useAvisarError();
  const [creando, setCreando] = useState(false);
  const [abierta, setAbierta] = useState<{
    s: SolicitudAuditoriaDto;
    accion: Accion;
  } | null>(null);
  const q = useQuery({
    queryKey: ['fase64', 'solicitudes', usuario.id, ejercicio],
    queryFn: () => auditoriaExternaApi.solicitudes(ejercicio),
    retry: false,
  });
  // Los nombres de las personas son de la empresa: el auditor no los recibe.
  const personas = useQuery({
    queryKey: ['fase64', 'responsables', usuario.id],
    queryFn: () => cumplimientoLegalApi.responsables(),
    enabled: administra,
    retry: false,
  });
  const cerrar = () => setAbierta(null);
  const resolver = useCambio64(
    (d: { s: SolicitudAuditoriaDto } & ResolverSolicitudInput, clave) =>
      auditoriaExternaApi.resolver(
        d.s.id,
        { estado: d.estado, motivo: d.motivo },
        d.s.version,
        clave,
      ),
    (d) => {
      cerrar();
      return `Solicitud ${ESTADOS_SOLICITUD[d.estado].texto.toLowerCase()}`;
    },
  );
  const bajar = async (s: SolicitudAuditoriaDto) => {
    try {
      const d = await auditoriaExternaApi.documento(s.id);
      descargar(d.nombre, d.contenido);
    } catch (e) {
      avisar(e);
    }
  };
  const boton = (texto: string, onClick: () => void) => (
    <button
      type="button"
      className={btnGhostCls}
      disabled={resolver.isPending}
      onClick={onClick}
    >
      {texto}
    </button>
  );
  return (
    <>
      {administra && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Añadir solicitud
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Solicitudes de ${ejercicio}`}
          columnas={['Documentación', 'Vence', 'Estado', 'Acciones']}
        >
          {q.data.solicitudes.map((s) => (
            <tr key={s.id} data-testid={`solicitud-${s.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {NOMBRE_SOLICITUD[s.tipo]}
                <span className="block text-xs font-normal text-slate-600">
                  {s.descripcion}
                </span>
              </th>
              <td className={celda}>
                {s.vencimiento}
                <span className="block text-xs text-slate-600">
                  {
                    personas.data?.responsables.find(
                      (p) => p.id === s.responsableId,
                    )?.nombre
                  }
                </span>
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADOS_SOLICITUD[s.estado]} />
                {s.motivo && (
                  <span className="block text-xs text-slate-600">
                    {s.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>
                <div className="flex flex-wrap gap-1">
                  {s.entrega &&
                    (s.entrega.documentoId
                      ? boton('Descargar', () => void bajar(s))
                      : boton('Ver entrega', () =>
                          setAbierta({ s, accion: 'ver' }),
                        ))}
                  {administra &&
                    (s.estado === 'pendiente' || s.estado === 'devuelta') && (
                      <>
                        {boton('Entregar', () =>
                          setAbierta({ s, accion: 'entregar' }),
                        )}
                        {boton('Anular', () =>
                          setAbierta({ s, accion: 'anulada' }),
                        )}
                      </>
                    )}
                  {administra && s.estado === 'entregada' && (
                    <>
                      {boton('Aceptada', () =>
                        resolver.mutate({ s, estado: 'aceptada' }),
                      )}
                      {boton('Devuelta', () =>
                        setAbierta({ s, accion: 'devuelta' }),
                      )}
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {q.data.solicitudes.length === 0 && (
            <SinFilas columnas={4} texto="El auditor no ha pedido nada." />
          )}
        </Tabla>
      )}
      {creando && (
        <Crear
          ejercicio={ejercicio}
          personas={personas.data?.responsables ?? []}
          onCerrar={() => setCreando(false)}
        />
      )}
      {abierta?.accion === 'ver' && (
        <Entrega s={abierta.s} usuarioId={usuario.id} onCerrar={cerrar} />
      )}
      {abierta?.accion === 'entregar' && (
        <Entregar s={abierta.s} usuarioId={usuario.id} onCerrar={cerrar} />
      )}
      {(abierta?.accion === 'devuelta' || abierta?.accion === 'anulada') && (
        <DecisionModal
          titulo={
            abierta.accion === 'devuelta'
              ? 'Marcar como devuelta'
              : 'Anular la solicitud'
          }
          descripcion={NOMBRE_SOLICITUD[abierta.s.tipo]}
          pideMotivo
          ocupado={resolver.isPending}
          onConfirmar={(motivo) =>
            resolver.mutate({
              s: abierta.s,
              estado: abierta.accion as 'devuelta' | 'anulada',
              motivo,
            })
          }
          onCerrar={cerrar}
        />
      )}
    </>
  );
}

function Crear({
  ejercicio,
  personas,
  onCerrar,
}: {
  ejercicio: number;
  personas: { id: string; nombre: string }[];
  onCerrar: () => void;
}) {
  const [tipo, setTipo] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [vencimiento, setVencimiento] = useState('');
  const [responsableId, setResponsable] = useState('');
  const r = crearSolicitudAuditoriaSchema.safeParse({
    ejercicio,
    tipo,
    descripcion,
    vencimiento,
    responsableId: responsableId || null,
  });
  const crear = useCambio64(
    (d: CrearSolicitudAuditoriaInput, clave) =>
      auditoriaExternaApi.crearSolicitud(d, clave),
    () => {
      onCerrar();
      return 'Solicitud añadida';
    },
  );
  return (
    <ModalFormulario
      titulo={`Solicitud del auditor para ${ejercicio}`}
      texto="Añadir"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <label className="block">
        <span className={labelCls}>Documentación</span>
        <select
          className={fieldCls}
          value={tipo}
          onChange={(e) => setTipo(e.target.value)}
        >
          <option value="">Sin elegir</option>
          {TIPOS_SOLICITUD_AUDITORIA.map((t) => (
            <option key={t} value={t}>
              {NOMBRE_SOLICITUD[t]}
            </option>
          ))}
        </select>
      </label>
      <Campo
        etiqueta="Qué ha pedido"
        valor={descripcion}
        onCambio={setDescripcion}
      />
      <Campo
        etiqueta="Fecha límite"
        type="date"
        valor={vencimiento}
        onCambio={setVencimiento}
      />
      <SelectorPersona
        personas={personas}
        valor={responsableId}
        onCambio={setResponsable}
      />
    </ModalFormulario>
  );
}

function Entregar({
  s,
  usuarioId,
  onCerrar,
}: {
  s: SolicitudAuditoriaDto;
  usuarioId: string;
  onCerrar: () => void;
}) {
  const soloDocumento = s.tipo === 'otro';
  const [conDocumento, setConDocumento] = useState(soloDocumento);
  const [documentoId, setDocumento] = useState('');
  // Un documento sin elegir no debe acabar entregando el extracto.
  const r = entregarSolicitudSchema.safeParse(
    conDocumento ? { documentoId } : {},
  );
  const entregar = useCambio64(
    (d: EntregarSolicitudInput, clave) =>
      auditoriaExternaApi.entregar(s.id, d, s.version, clave),
    () => {
      onCerrar();
      return 'Documentación entregada';
    },
  );
  return (
    <ModalFormulario
      titulo={`Entregar: ${NOMBRE_SOLICITUD[s.tipo]}`}
      texto="Entregar"
      datos={r.data}
      ocupado={entregar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => entregar.mutate(d)}
    >
      {!soloDocumento && (
        <fieldset className="space-y-1 text-sm">
          <label className="flex gap-2">
            <input
              type="radio"
              name="entrega"
              checked={!conDocumento}
              onChange={() => setConDocumento(false)}
            />
            Extracto del ERP a 31 de diciembre de {s.ejercicio}
          </label>
          <label className="flex gap-2">
            <input
              type="radio"
              name="entrega"
              checked={conDocumento}
              onChange={() => setConDocumento(true)}
            />
            Un documento
          </label>
        </fieldset>
      )}
      {conDocumento && (
        <SelectorDocumento usuarioId={usuarioId} onCambio={setDocumento} />
      )}
      <p className="text-sm text-gray-600">
        El auditor verá exactamente lo que entregues, con su huella.
      </p>
    </ModalFormulario>
  );
}

function Entrega({
  s,
  usuarioId,
  onCerrar,
}: {
  s: SolicitudAuditoriaDto;
  usuarioId: string;
  onCerrar: () => void;
}) {
  const q = useQuery({
    queryKey: ['fase64', 'entrega', usuarioId, s.id, s.version],
    queryFn: () => auditoriaExternaApi.entrega(s.id),
    retry: false,
  });
  const c = q.data?.contenido;
  const t = c && tablaExtracto(c.datos);
  const nombre = `${s.ejercicio}-${s.tipo}`;
  return (
    <Modal open wide title={NOMBRE_SOLICITUD[s.tipo]} onClose={onCerrar}>
      <div className="space-y-3 text-sm">
        <AvisoError error={q.error} />
        {q.isLoading && <TableSkeleton rows={4} />}
        {q.data?.integra === false && (
          <p role="alert" className="text-red-800">
            El contenido no coincide con su huella: no lo uses y avisa a
            administración.
          </p>
        )}
        {c && (
          <>
            <p>Datos a {c.corte}.</p>
            <p className="text-xs break-all text-slate-600">
              Huella SHA-256: {s.entrega?.huella}
            </p>
            {t ? (
              <div className="max-h-96 overflow-auto">
                <Tabla nombre="Entrega" columnas={t.columnas}>
                  {t.filas.map((f, i) => (
                    <tr key={i}>
                      {f.map((v, j) => (
                        <td key={j} className={celda}>
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {t.filas.length === 0 && (
                    <SinFilas columnas={1} texto="Sin datos en el ejercicio." />
                  )}
                </Tabla>
              </div>
            ) : (
              <pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs">
                {JSON.stringify(c.datos, null, 2)}
              </pre>
            )}
            <button
              type="button"
              className={btnGhostCls}
              onClick={() =>
                t
                  ? descargarCsv(`${nombre}.csv`, extractoCsv(t))
                  : descargar(
                      `${nombre}.json`,
                      new Blob([JSON.stringify(c.datos, null, 2)], {
                        type: 'application/json',
                      }),
                    )
              }
            >
              Descargar {t ? 'CSV' : 'JSON'}
            </button>
          </>
        )}{' '}
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </Modal>
  );
}
