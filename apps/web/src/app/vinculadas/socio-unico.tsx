'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  crearContratoSocioSchema,
  decidirContratoSocioSchema,
  type ContratoSocioDto,
  type CrearContratoSocioInput,
  type DecidirContratoSocioInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { SelectorDocumento } from '@/components/selector-documento';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { eurosATextoCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { ESTADOS_CONTRATO } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import {
  Area,
  SelectorParte,
  useCambio60,
  usePartes,
  type Parte,
  type Props60,
} from './comunes';

export function SocioUnico({ usuario }: Props60) {
  const [creando, setCreando] = useState(false);
  const [abierto, setAbierto] = useState<{
    c: ContratoSocioDto;
    accion: 'inscribir' | 'anular';
  } | null>(null);
  const partes = usePartes(usuario);
  const q = useQuery({
    queryKey: ['fase60', 'libro', usuario.id],
    queryFn: () => vinculadasApi.libro(),
    retry: false,
  });
  const decidir = useCambio60(
    (d: { c: ContratoSocioDto; datos: DecidirContratoSocioInput }, clave) =>
      vinculadasApi.decidirContrato(d.c.id, d.datos, d.c.version, clave),
    (d) => {
      setAbierto(null);
      return `Contrato ${ESTADOS_CONTRATO[d.datos.estado].texto.toLowerCase()}`;
    },
  );
  const { can } = usePermisos();
  const escribe = can('editar', 'contabilidad');
  return (
    <>
      {escribe && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Añadir contrato
        </button>
      )}
      <AvisoError error={q.error ?? partes.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <Tabla
            nombre="Libro registro de contratos con el socio único"
            columnas={['Número', 'Contrato', 'Importe', 'Estado', 'Acciones']}
          >
            {q.data.contratos.map((c) => (
              <tr key={c.id} data-testid="contrato">
                <td className={celda}>{c.numero ?? '—'}</td>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {c.objeto}
                  <span className="block text-xs font-normal text-slate-600">
                    {partes.nombre(c.parteId)}, {c.fecha}
                  </span>
                  <span className="block text-xs font-normal whitespace-pre-wrap text-slate-600">
                    {c.condiciones}
                  </span>
                </th>
                <td className={cifra}>{importeFiscal(c.importeCentimos)}</td>
                <td className={celda}>
                  <Etiqueta {...ESTADOS_CONTRATO[c.estado]} />
                  {c.inscripcion && (
                    <span className="block text-xs text-slate-600">
                      Inscrito el {c.inscripcion.fecha}
                    </span>
                  )}
                  {c.motivo && (
                    <span className="block text-xs text-slate-600">
                      {c.motivo}
                    </span>
                  )}
                </td>
                <td className={celda}>
                  {escribe && c.estado !== 'anulado' && (
                    <div className="flex flex-wrap gap-1">
                      {c.estado === 'pendiente' && (
                        <button
                          type="button"
                          className={btnGhostCls}
                          onClick={() => setAbierto({ c, accion: 'inscribir' })}
                        >
                          Inscribir
                        </button>
                      )}
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setAbierto({ c, accion: 'anular' })}
                      >
                        Anular
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {q.data.contratos.length === 0 && (
              <SinFilas columnas={5} texto="No hay contratos." />
            )}
          </Tabla>
          <Tabla
            nombre="Decisiones del socio único"
            columnas={['Decisión', 'Ejercicio', 'Vencimiento', 'Estado']}
          >
            {q.data.decisiones.map((d) => (
              <tr key={d.id}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {d.descripcion}
                  {d.referencia && (
                    <span className="block text-xs font-normal text-slate-600">
                      {d.referencia}
                    </span>
                  )}
                </th>
                <td className={celda}>{d.ejercicio}</td>
                <td className={celda}>{d.vencimiento}</td>
                <td className={celda}>
                  {d.fecha ? `Cumplida el ${d.fecha}` : 'Sin cumplir'}
                </td>
              </tr>
            ))}
            {q.data.decisiones.length === 0 && (
              <SinFilas
                columnas={4}
                texto="No hay decisiones en el calendario societario."
              />
            )}
          </Tabla>
        </>
      )}
      {creando && (
        <Crear
          usuarioId={usuario.id}
          partes={partes.partes.filter((p) => p.tipo === 'socio_unico')}
          onCerrar={() => setCreando(false)}
        />
      )}
      {abierto?.accion === 'inscribir' && (
        <Inscribir
          objeto={abierto.c.objeto}
          ocupado={decidir.isPending}
          onEnviar={(datos) => decidir.mutate({ c: abierto.c, datos })}
          onCerrar={() => setAbierto(null)}
        />
      )}
      {abierto?.accion === 'anular' && (
        <DecisionModal
          titulo="Anular el contrato"
          descripcion={
            abierto.c.numero
              ? `«${abierto.c.objeto}» conserva su número ${abierto.c.numero} en el libro.`
              : abierto.c.objeto
          }
          pideMotivo
          ocupado={decidir.isPending}
          onConfirmar={(motivo) =>
            decidir.mutate({
              c: abierto.c,
              datos: { estado: 'anulado', motivo },
            })
          }
          onCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}

function Inscribir({
  objeto,
  ocupado,
  onEnviar,
  onCerrar,
}: {
  objeto: string;
  ocupado: boolean;
  onEnviar: (d: DecidirContratoSocioInput) => void;
  onCerrar: () => void;
}) {
  const [fecha, setFecha] = useState('');
  const r = decidirContratoSocioSchema.safeParse({ estado: 'inscrito', fecha });
  return (
    <ModalFormulario
      titulo={`Inscribir «${objeto}»`}
      texto="Inscribir"
      datos={r.data}
      ocupado={ocupado}
      onCerrar={onCerrar}
      onEnviar={onEnviar}
    >
      <Campo
        etiqueta="Fecha de inscripción"
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
      <p className="text-sm text-slate-600">
        Recibe el siguiente número. No puede ser anterior a la última
        inscripción.
      </p>
    </ModalFormulario>
  );
}

function Crear({
  usuarioId,
  partes,
  onCerrar,
}: {
  usuarioId: string;
  partes: readonly Parte[];
  onCerrar: () => void;
}) {
  const [parteId, setParteId] = useState(
    partes.find((p) => !p.hasta)?.id ?? '',
  );
  const [fecha, setFecha] = useState('');
  const [objeto, setObjeto] = useState('');
  const [condiciones, setCondiciones] = useState('');
  const [importe, setImporte] = useState('');
  const [documentoId, setDocumentoId] = useState('');
  const r = crearContratoSocioSchema.safeParse({
    parteId,
    fecha,
    objeto,
    condiciones,
    // En blanco es que no tiene importe; mal escrito no deja guardar.
    importeCentimos: importe.trim() ? eurosATextoCentimos(importe) : undefined,
    documentoId,
  });
  const crear = useCambio60(
    (d: CrearContratoSocioInput, clave) =>
      vinculadasApi.crearContrato(d, clave),
    () => {
      onCerrar();
      return 'Contrato añadido';
    },
  );
  return (
    <ModalFormulario
      titulo="Añadir contrato con el socio único"
      texto="Añadir"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <SelectorParte partes={partes} valor={parteId} onCambio={setParteId} />
      <Campo
        etiqueta="Fecha del contrato"
        type="date"
        valor={fecha}
        onCambio={setFecha}
      />
      <Campo etiqueta="Objeto" valor={objeto} onCambio={setObjeto} />
      <Area
        etiqueta="Condiciones"
        valor={condiciones}
        onCambio={setCondiciones}
      />
      <Campo
        etiqueta="Importe (si lo tiene)"
        placeholder="0,00"
        valor={importe}
        onCambio={setImporte}
      />
      <SelectorDocumento usuarioId={usuarioId} onCambio={setDocumentoId} />
    </ModalFormulario>
  );
}
