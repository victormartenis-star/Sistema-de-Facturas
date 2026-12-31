'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  NOMBRE_OPERACION_VINCULADA,
  clasificarOperacionVinculadaSchema,
  crearOperacionVinculadaSchema,
  type ClasificacionVinculada,
  type ClasificarOperacionVinculadaInput,
  type CrearOperacionVinculadaInput,
  type OperacionesVinculadasDto,
  type SentidoVinculada,
  type TipoOperacionVinculada,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { eurosATextoCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { NOMBRE_CLASIFICACION, NOMBRE_SENTIDO } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import {
  Selector,
  SelectorParte,
  useCambio60,
  usePartes,
  type Parte,
  type Props60,
} from './comunes';

type Operacion = OperacionesVinculadasDto['operaciones'][number];
const POR_PAGINA = 50;
const ORIGEN: Record<Operacion['origen'], string> = {
  factura: 'Factura',
  apunte: 'Asiento',
  manual: 'Registrada a mano',
};

export function Operaciones({ ejercicio, usuario }: Props60) {
  const [parteId, setParteId] = useState('');
  const [tipo, setTipo] = useState<ClasificacionVinculada | ''>('');
  const [desplazamiento, setDesplazamiento] = useState(0);
  const [creando, setCreando] = useState(false);
  const [abierta, setAbierta] = useState<Operacion | null>(null);
  const partes = usePartes(usuario);
  const filtro = {
    ejercicio,
    parteId: parteId || undefined,
    tipo: tipo || undefined,
    limite: POR_PAGINA,
    desplazamiento,
  };
  const q = useQuery({
    queryKey: ['fase60', 'operaciones', usuario.id, filtro],
    queryFn: () => vinculadasApi.operaciones(filtro),
    retry: false,
  });
  const anular = useCambio60(
    (d: { o: Operacion; motivo: string }, clave) =>
      vinculadasApi.anularOperacion(
        d.o.origenId,
        d.motivo,
        d.o.version!,
        clave,
      ),
    () => {
      setAbierta(null);
      return 'Operación anulada';
    },
  );
  const { can } = usePermisos();
  const escribe = can('editar', 'contabilidad');
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <SelectorParte
          partes={partes.partes}
          valor={parteId}
          vacio="Todas"
          onCambio={(v) => {
            setParteId(v);
            setDesplazamiento(0);
          }}
        />
        <Selector
          etiqueta="Tipo de operación"
          valor={tipo}
          vacio="Todos"
          opciones={NOMBRE_CLASIFICACION}
          onCambio={(v) => {
            setTipo(v);
            setDesplazamiento(0);
          }}
        />
        {escribe && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setCreando(true)}
          >
            Registrar operación
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600">
        Salen de las facturas aprobadas y de las cuentas asignadas. Las facturas
        entran como servicios hasta que se corrige su tipo.
      </p>
      <AvisoError error={q.error ?? partes.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <Tabla
            nombre={`Operaciones de ${ejercicio}`}
            columnas={[
              'Operación',
              'Parte vinculada',
              'Tipo',
              'Sentido',
              'Importe',
              'Acciones',
            ]}
          >
            {q.data.operaciones.map((o, i) => (
              // Un asiento puede tocar las cuentas de dos partes, o dos de una.
              <tr
                key={`${o.origenId}-${o.parteId}-${i}`}
                data-testid={`operacion-${o.origen}`}
              >
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {o.descripcion}
                  <span className="block text-xs font-normal text-slate-600">
                    {ORIGEN[o.origen]}, {o.fecha}
                  </span>
                </th>
                <td className={celda}>{partes.nombre(o.parteId)}</td>
                <td className={celda}>
                  {NOMBRE_CLASIFICACION[o.tipo]}
                  {o.origen !== 'manual' && o.version !== null && (
                    <span className="block text-xs text-slate-600">
                      Corregido a mano
                    </span>
                  )}
                </td>
                <td className={celda}>{NOMBRE_SENTIDO[o.sentido]}</td>
                <td className={cifra}>{importeFiscal(o.importeCentimos)}</td>
                <td className={celda}>
                  {escribe && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAbierta(o)}
                    >
                      {o.origen === 'manual' ? 'Anular' : 'Cambiar tipo'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {q.data.operaciones.length === 0 && (
              <SinFilas columnas={6} texto="No hay operaciones." />
            )}
          </Tabla>
          {q.data.total > POR_PAGINA && (
            <div className="flex items-center gap-3 text-sm">
              <button
                type="button"
                className={btnGhostCls}
                disabled={desplazamiento === 0}
                onClick={() => setDesplazamiento(desplazamiento - POR_PAGINA)}
              >
                Anteriores
              </button>
              <span>
                {desplazamiento + 1} a{' '}
                {Math.min(desplazamiento + POR_PAGINA, q.data.total)} de{' '}
                {q.data.total}
              </span>
              <button
                type="button"
                className={btnGhostCls}
                disabled={desplazamiento + POR_PAGINA >= q.data.total}
                onClick={() => setDesplazamiento(desplazamiento + POR_PAGINA)}
              >
                Siguientes
              </button>
            </div>
          )}
        </>
      )}
      {creando && (
        <Registrar partes={partes.partes} onCerrar={() => setCreando(false)} />
      )}
      {abierta?.origen === 'manual' && (
        <DecisionModal
          titulo="Anular la operación"
          descripcion={abierta.descripcion}
          pideMotivo
          ocupado={anular.isPending}
          onConfirmar={(motivo) =>
            anular.mutate({ o: abierta, motivo: motivo! })
          }
          onCerrar={() => setAbierta(null)}
        />
      )}
      {abierta && abierta.origen !== 'manual' && (
        <Clasificar o={abierta} onCerrar={() => setAbierta(null)} />
      )}
    </>
  );
}

function Clasificar({ o, onCerrar }: { o: Operacion; onCerrar: () => void }) {
  const [tipo, setTipo] = useState(o.tipo);
  const [motivo, setMotivo] = useState('');
  const r = clasificarOperacionVinculadaSchema.safeParse({
    origen: o.origen,
    origenId: o.origenId,
    tipo,
    motivo,
  });
  const clasificar = useCambio60(
    (d: ClasificarOperacionVinculadaInput, clave) =>
      vinculadasApi.clasificar(d, o.version, clave),
    () => {
      onCerrar();
      return 'Tipo corregido';
    },
  );
  return (
    <ModalFormulario
      titulo={`Cambiar el tipo de «${o.descripcion}»`}
      texto="Guardar"
      datos={tipo === o.tipo ? null : r.data}
      ocupado={clasificar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => clasificar.mutate(d)}
    >
      <Selector
        etiqueta="Tipo nuevo"
        valor={tipo}
        onCambio={setTipo}
        opciones={NOMBRE_CLASIFICACION}
      />
      <Campo etiqueta="Motivo" valor={motivo} onCambio={setMotivo} />
      <p className="text-sm text-slate-600">
        No cambia la factura ni el asiento, solo cómo cuenta aquí.
      </p>
    </ModalFormulario>
  );
}

function Registrar({
  partes,
  onCerrar,
}: {
  partes: readonly Parte[];
  onCerrar: () => void;
}) {
  const [parteId, setParteId] = useState('');
  const [fecha, setFecha] = useState('');
  const [tipo, setTipo] = useState<TipoOperacionVinculada>('cesion_personal');
  const [sentido, setSentido] = useState<SentidoVinculada>('pago');
  const [importe, setImporte] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const r = crearOperacionVinculadaSchema.safeParse({
    parteId,
    fecha,
    tipo,
    sentido,
    importeCentimos: eurosATextoCentimos(importe),
    descripcion,
  });
  const crear = useCambio60(
    (d: CrearOperacionVinculadaInput, clave) =>
      vinculadasApi.crearOperacion(d, clave),
    () => {
      onCerrar();
      return 'Operación registrada';
    },
  );
  return (
    <ModalFormulario
      titulo="Registrar operación"
      texto="Registrar"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <p className="text-sm text-slate-600">
        Solo lo que no esté en una factura ni en una cuenta asignada: si ya
        está, se contaría dos veces. No se contabiliza.
      </p>
      <SelectorParte partes={partes} valor={parteId} onCambio={setParteId} />
      <Campo etiqueta="Fecha" type="date" valor={fecha} onCambio={setFecha} />
      <Selector
        etiqueta="Tipo"
        valor={tipo}
        onCambio={setTipo}
        opciones={NOMBRE_OPERACION_VINCULADA}
      />
      <Selector
        etiqueta="Sentido"
        valor={sentido}
        onCambio={setSentido}
        opciones={NOMBRE_SENTIDO}
      />
      <Campo
        etiqueta="Importe"
        placeholder="0,00"
        valor={importe}
        onCambio={setImporte}
      />
      <Campo
        etiqueta="Descripción"
        valor={descripcion}
        onCambio={setDescripcion}
      />
    </ModalFormulario>
  );
}
