'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ESTADOS_RIESGO_OBRA,
  reconocerRiesgoObraSchema,
  type EstadoRiesgoObra,
  type ReconocerRiesgoObraInput,
  type RiesgoObraDto,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { economiaObraApi } from '@/lib/api';
import {
  ESTADO_RIESGO,
  NOMBRE_RIESGO,
  textoAvisoRiesgo,
} from '@/lib/economia-obra';
import { usePermisos } from '@/lib/permisos';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';
import { useCambio65, type Props65 } from './comunes';

export function Avisos({ usuario }: Props65) {
  const [estado, setEstado] = useState<EstadoRiesgoObra | ''>('abierta');
  const [abierto, setAbierto] = useState<RiesgoObraDto | null>(null);
  const { can } = usePermisos();
  const q = useQuery({
    queryKey: ['fase65', 'riesgos', usuario.id, estado],
    queryFn: () => economiaObraApi.riesgos(estado ? { estado } : {}),
    retry: false,
  });
  const evaluar = useCambio65(
    (_d: 'evaluar', clave) => economiaObraApi.evaluarRiesgos(clave),
    () => 'Avisos revisados',
  );
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Selector
          etiqueta="Estado"
          valor={estado}
          onCambio={setEstado}
          vacio="Todos"
          opciones={Object.fromEntries(
            ESTADOS_RIESGO_OBRA.map((e) => [e, ESTADO_RIESGO[e].texto]),
          )}
        />
        {can('editar', 'economia_obra') && (
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={evaluar.isPending}
            onClick={() => evaluar.mutate('evaluar')}
          >
            Revisar avisos ahora
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600">
        Los avisos se revisan con las cifras de hoy. Uno visto sigue vivo hasta
        que deja de cumplirse.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Avisos de riesgo"
          columnas={['Obra', 'Aviso', 'Valor', 'Estado', 'Acciones']}
        >
          {q.data.map((a) => (
            <tr key={a.id} data-testid={`riesgo-${a.codigo}-${a.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {a.codigo}
                <span className="block text-xs font-normal text-slate-600">
                  {a.nombre}
                </span>
              </th>
              <td className={celda}>
                {NOMBRE_RIESGO[a.tipo]}
                {a.severidad === 'alta' && (
                  <span className="ml-1 text-xs text-red-700">(grave)</span>
                )}
              </td>
              <td className={celda}>{textoAvisoRiesgo(a)}</td>
              <td className={celda}>
                <Etiqueta {...ESTADO_RIESGO[a.estado]} />
                {a.motivo && (
                  <span className="block text-xs text-slate-600">
                    {a.motivo}
                  </span>
                )}
              </td>
              <td className={celda}>
                {a.estado === 'abierta' && can('editar', 'comite_obra') && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setAbierto(a)}
                  >
                    Marcar como visto
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={5} texto="No hay avisos con este filtro." />
          )}
        </Tabla>
      )}
      {abierto && (
        <Reconocer aviso={abierto} onCerrar={() => setAbierto(null)} />
      )}
    </>
  );
}

function Reconocer({
  aviso,
  onCerrar,
}: {
  aviso: RiesgoObraDto;
  onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const r = reconocerRiesgoObraSchema.safeParse({ motivo });
  const reconocer = useCambio65(
    (d: ReconocerRiesgoObraInput, clave) =>
      economiaObraApi.reconocerRiesgo(aviso.id, d.motivo, aviso.version, clave),
    () => {
      onCerrar();
      return 'Aviso marcado como visto';
    },
  );
  return (
    <ModalFormulario
      titulo={`${NOMBRE_RIESGO[aviso.tipo]} en ${aviso.codigo}`}
      texto="Marcar como visto"
      datos={r.data}
      ocupado={reconocer.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => reconocer.mutate(d)}
    >
      <Area
        etiqueta="Qué se está haciendo"
        valor={motivo}
        onCambio={setMotivo}
      />
      <p className="text-sm text-slate-600">Entre 10 y 500 caracteres.</p>
    </ModalFormulario>
  );
}
