'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ESTADOS_EXCEPCION_COMPRA,
  decidirExcepcionSchema,
  type DecidirExcepcionInput,
  type EstadoExcepcionCompra,
  type ExcepcionCompraDto,
} from '@erp/shared';
import { btnGhostCls, TableSkeleton } from '@/components/ui';
import { compraEstrategicaApi } from '@/lib/api';
import { ESTADO_EXCEPCION, TIPO_EXCEPCION } from '@/lib/compra-estrategica';
import { usePermisos } from '@/lib/permisos';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area, Selector } from '../vinculadas/comunes';
import { useCambio66, type Props66 } from './comunes';

export function Excepciones({ usuario }: Props66) {
  const { can } = usePermisos();
  const [estado, setEstado] = useState<EstadoExcepcionCompra | ''>('pendiente');
  const [abierta, setAbierta] = useState<ExcepcionCompraDto | null>(null);
  const q = useQuery({
    queryKey: ['fase66', 'excepciones', usuario.id, estado],
    queryFn: () => compraEstrategicaApi.excepciones(estado ? { estado } : {}),
    retry: false,
  });
  return (
    <>
      <Selector
        etiqueta="Estado"
        valor={estado}
        onCambio={setEstado}
        vacio="Todas"
        opciones={Object.fromEntries(
          ESTADOS_EXCEPCION_COMPRA.map((e) => [e, ESTADO_EXCEPCION[e].texto]),
        )}
      />
      <p className="text-sm text-slate-600">
        La decide alguien de dirección que no la pidió.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Excepciones a la disciplina de ofertas"
          columnas={[
            'Lote',
            'Qué se justifica',
            'Motivo',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.map((e) => (
            <tr key={e.id} data-testid={`excepcion-${e.tipo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {e.lote === 'comparativo' ? 'Comparativo' : 'Petición'}
              </th>
              <td className={celda}>{TIPO_EXCEPCION[e.tipo]}</td>
              <td className={celda}>
                {e.motivo}
                {e.nota && (
                  <span className="block text-xs text-slate-600">
                    Decisión: {e.nota}
                  </span>
                )}
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADO_EXCEPCION[e.estado]} />
              </td>
              <td className={celda}>
                {e.estado === 'pendiente' &&
                  can('cambiarEstado', 'compra_estrategica') && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAbierta(e)}
                    >
                      Decidir
                    </button>
                  )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas
              columnas={5}
              texto="No hay excepciones con este filtro."
            />
          )}
        </Tabla>
      )}
      {abierta && (
        <Decidir excepcion={abierta} onCerrar={() => setAbierta(null)} />
      )}
    </>
  );
}

function Decidir({
  excepcion,
  onCerrar,
}: {
  excepcion: ExcepcionCompraDto;
  onCerrar: () => void;
}) {
  const [aprobar, setAprobar] = useState<'si' | 'no'>('si');
  const [nota, setNota] = useState('');
  const r = decidirExcepcionSchema.safeParse({
    aprobar: aprobar === 'si',
    nota,
  });
  const decidir = useCambio66(
    (d: DecidirExcepcionInput, clave) =>
      compraEstrategicaApi.decidirExcepcion(
        excepcion.id,
        d,
        excepcion.version,
        clave,
      ),
    (d) => {
      onCerrar();
      return d.aprobar ? 'Excepción aprobada' : 'Excepción rechazada';
    },
  );
  return (
    <ModalFormulario
      titulo={TIPO_EXCEPCION[excepcion.tipo]}
      texto="Decidir"
      datos={r.data}
      ocupado={decidir.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => decidir.mutate(d)}
    >
      <p className="text-sm">{excepcion.motivo}</p>
      <Selector
        etiqueta="Decisión"
        valor={aprobar}
        onCambio={setAprobar}
        opciones={{ si: 'Aprobar', no: 'Rechazar' }}
      />
      <Area etiqueta="Nota" valor={nota} onCambio={setNota} />
    </ModalFormulario>
  );
}
