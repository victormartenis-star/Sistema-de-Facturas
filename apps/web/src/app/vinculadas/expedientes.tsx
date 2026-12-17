'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  NOMBRE_OPERACION_VINCULADA,
  crearExpedienteValorSchema,
  type CrearExpedienteValorInput,
  type DecidirExpedienteValorInput,
  type ExpedienteValorDto,
  type TipoOperacionVinculada,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { SelectorDocumento } from '@/components/selector-documento';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { ESTADOS_EXPEDIENTE, NOMBRE_METODO } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import {
  Area,
  Selector,
  SelectorParte,
  useCambio60,
  usePartes,
  type Parte,
  type Props60,
} from './comunes';

type Decision = DecidirExpedienteValorInput['estado'];

export function Expedientes({ ejercicio, usuario }: Props60) {
  const [creando, setCreando] = useState(false);
  const [abierto, setAbierto] = useState<{
    e: ExpedienteValorDto;
    estado: Decision;
  } | null>(null);
  const partes = usePartes(usuario);
  const q = useQuery({
    queryKey: ['fase60', 'expedientes', usuario.id, ejercicio],
    queryFn: () => vinculadasApi.expedientes(ejercicio),
    retry: false,
  });
  const decidir = useCambio60(
    (d: { e: ExpedienteValorDto } & DecidirExpedienteValorInput, clave) =>
      vinculadasApi.decidirExpediente(
        d.e.id,
        { estado: d.estado, motivo: d.motivo },
        d.e.version,
        clave,
      ),
    (d) => {
      setAbierto(null);
      return `Expediente ${ESTADOS_EXPEDIENTE[d.estado].texto.toLowerCase()}`;
    },
  );
  const { can } = usePermisos();
  const dirige = can('cambiarEstado', 'cierre_ejercicio');
  return (
    <>
      {can('editar', 'contabilidad') && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCreando(true)}
        >
          Preparar expediente
        </button>
      )}
      <AvisoError error={q.error ?? partes.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Expedientes de valor de mercado de ${ejercicio}`}
          columnas={['Operación', 'Método y comparables', 'Estado', 'Acciones']}
        >
          {q.data.expedientes.map((e) => (
            <tr key={e.id} data-testid="expediente">
              <th scope="row" className={`${celda} text-left font-medium`}>
                {partes.nombre(e.parteId)}
                <span className="block text-xs font-normal text-slate-600">
                  {NOMBRE_OPERACION_VINCULADA[e.tipo]}
                </span>
              </th>
              <td className={celda}>
                {NOMBRE_METODO[e.metodo]}
                {e.comparables.map((c, i) => (
                  <span key={i} className="block text-xs text-slate-600">
                    {c.descripcion} ({c.fuente}): {c.valor}
                  </span>
                ))}
                <span className="block text-xs whitespace-pre-wrap">
                  {e.conclusion}
                </span>
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADOS_EXPEDIENTE[e.estado]} />
                {e.motivo && (
                  <span className="block text-xs text-slate-600">
                    {e.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>
                {dirige && e.estado === 'borrador' && (
                  <div className="flex flex-wrap gap-1">
                    {e.preparadoPor === usuario.id ? (
                      <span className="text-xs text-slate-600">
                        Lo aprueba otra persona.
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={btnGhostCls}
                        onClick={() => setAbierto({ e, estado: 'aprobado' })}
                      >
                        Aprobar
                      </button>
                    )}
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAbierto({ e, estado: 'descartado' })}
                    >
                      Descartar
                    </button>
                  </div>
                )}
              </td>
            </tr>
          ))}
          {q.data.expedientes.length === 0 && (
            <SinFilas columnas={4} texto="No hay expedientes." />
          )}
        </Tabla>
      )}
      {creando && (
        <Preparar
          ejercicio={ejercicio}
          usuarioId={usuario.id}
          partes={partes.partes}
          onCerrar={() => setCreando(false)}
        />
      )}
      {abierto && (
        <DecisionModal
          titulo={
            abierto.estado === 'aprobado'
              ? 'Aprobar el expediente'
              : 'Descartar el expediente'
          }
          descripcion={
            abierto.estado === 'aprobado'
              ? 'Si ya había uno aprobado de la misma persona y tipo, queda sustituido.'
              : abierto.e.conclusion
          }
          pideMotivo={abierto.estado === 'descartado'}
          ocupado={decidir.isPending}
          onConfirmar={(motivo) => decidir.mutate({ ...abierto, motivo })}
          onCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}

function Preparar({
  ejercicio,
  usuarioId,
  partes,
  onCerrar,
}: {
  ejercicio: number;
  usuarioId: string;
  partes: readonly Parte[];
  onCerrar: () => void;
}) {
  const vacio = { descripcion: '', fuente: '', valor: '' };
  const [parteId, setParteId] = useState('');
  const [tipo, setTipo] = useState<TipoOperacionVinculada>('servicios');
  const [metodo, setMetodo] = useState<ExpedienteValorDto['metodo']>(
    'precio_libre_comparable',
  );
  const [comparables, setComparables] = useState([vacio]);
  const [conclusion, setConclusion] = useState('');
  const [documentoId, setDocumentoId] = useState('');
  const r = crearExpedienteValorSchema.safeParse({
    ejercicio,
    parteId,
    tipo,
    metodo,
    // Una fila en blanco no cuenta; a medias, no deja guardar.
    comparables: comparables.filter(
      (c) => c.descripcion || c.fuente || c.valor,
    ),
    conclusion,
    documentoId,
  });
  const crear = useCambio60(
    (d: CrearExpedienteValorInput, clave) =>
      vinculadasApi.crearExpediente(d, clave),
    () => {
      onCerrar();
      return 'Expediente preparado';
    },
  );
  const cambiar = (i: number, cambio: Partial<typeof vacio>) =>
    setComparables(
      comparables.map((c, j) => (j === i ? { ...c, ...cambio } : c)),
    );
  return (
    <ModalFormulario
      titulo={`Expediente de valor de mercado de ${ejercicio}`}
      texto="Preparar"
      datos={r.data}
      ocupado={crear.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => crear.mutate(d)}
    >
      <SelectorParte partes={partes} valor={parteId} onCambio={setParteId} />
      <Selector
        etiqueta="Tipo"
        valor={tipo}
        onCambio={setTipo}
        opciones={NOMBRE_OPERACION_VINCULADA}
      />
      <Selector
        etiqueta="Método"
        valor={metodo}
        onCambio={setMetodo}
        opciones={NOMBRE_METODO}
      />
      {comparables.map((c, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-3">
          <Campo
            etiqueta={`Comparable ${i + 1}`}
            valor={c.descripcion}
            onCambio={(descripcion) => cambiar(i, { descripcion })}
          />
          <Campo
            etiqueta={`Fuente ${i + 1}`}
            valor={c.fuente}
            onCambio={(fuente) => cambiar(i, { fuente })}
          />
          <Campo
            etiqueta={`Valor ${i + 1}`}
            placeholder="Precio, margen o tipo"
            valor={c.valor}
            onCambio={(valor) => cambiar(i, { valor })}
          />
        </div>
      ))}
      <button
        type="button"
        className={btnGhostCls}
        onClick={() => setComparables([...comparables, vacio])}
      >
        Añadir comparable
      </button>
      <Area etiqueta="Conclusión" valor={conclusion} onCambio={setConclusion} />
      <SelectorDocumento usuarioId={usuarioId} onCambio={setDocumentoId} />
    </ModalFormulario>
  );
}
