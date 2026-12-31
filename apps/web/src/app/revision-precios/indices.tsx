'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { importarIndicesSchema, type ImportarIndicesInput } from '@erp/shared';
import { btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { contratacionPublicaApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { indicesDe, kt67 } from '@/lib/revision-precios';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Area } from '../vinculadas/comunes';
import { useCambio67, type Props67 } from './comunes';

export function Indices({ usuario }: Props67) {
  const { can } = usePermisos();
  const [codigo, setCodigo] = useState('');
  const [importando, setImportando] = useState(false);
  const filtro = codigo.trim();
  const q = useQuery({
    queryKey: ['fase67', 'indices', usuario.id, filtro],
    queryFn: () =>
      contratacionPublicaApi.indices(filtro ? { codigo: filtro } : {}),
    retry: false,
  });
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Campo etiqueta="Índice" valor={codigo} onCambio={setCodigo} />
        </div>
        {can('editar', 'contratacion_publica') && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setImportando(true)}
          >
            Importar índices
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600">
        Un valor provisional se puede corregir: queda otra revisión del mes. Un
        valor definitivo ya no cambia. Las revisiones calculadas con índices
        provisionales se marcan como tales.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Índices oficiales"
          columnas={['Índice', 'Mes', 'Valor', 'Revisión', 'Fuente']}
        >
          {q.data.map((i) => (
            <tr key={i.id} data-testid={`indice-${i.code}-${i.period}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {i.code}
              </th>
              <td className={celda}>{i.period}</td>
              <td className={cifra}>{kt67(i.valueMicro)}</td>
              <td className={celda}>
                {i.revision}.ª · {i.definitive ? 'Definitivo' : 'Provisional'}
              </td>
              <td className={celda}>{i.source}</td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={5} texto="Sin índices importados." />
          )}
        </Tabla>
      )}
      {importando && <FormImportar onCerrar={() => setImportando(false)} />}
    </>
  );
}

function FormImportar({ onCerrar }: { onCerrar: () => void }) {
  const [fuente, setFuente] = useState('');
  const [lineas, setLineas] = useState('');
  const r = importarIndicesSchema.safeParse({
    fuente: fuente.trim(),
    indices: indicesDe(lineas),
  });
  const importar = useCambio67(
    (d: ImportarIndicesInput, clave) =>
      contratacionPublicaApi.importarIndices(d, clave),
    () => {
      onCerrar();
      return 'Índices importados';
    },
  );
  return (
    <ModalFormulario
      titulo="Importar índices oficiales"
      texto="Importar"
      datos={r.data}
      ocupado={importar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => importar.mutate(d)}
    >
      <Campo etiqueta="Fuente" valor={fuente} onCambio={setFuente} />
      <Area
        etiqueta="Valores: «código; AAAA-MM; valor[; definitivo]», uno por línea"
        valor={lineas}
        onCambio={setLineas}
      />
    </ModalFormulario>
  );
}
