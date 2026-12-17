'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  AMBITOS_LIMITE,
  FINALIDADES_LIMITE,
  fijarLimiteVinculadasSchema,
  type AmbitoLimite,
  type FijarLimiteVinculadasInput,
  type FinalidadLimite,
  type LimiteVinculadasDto,
} from '@erp/shared';
import { btnGhostCls, TableSkeleton } from '@/components/ui';
import { vinculadasApi } from '@/lib/api';
import { importeEditable, importeFiscal } from '@/lib/fiscal';
import { eurosATextoCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { NOMBRE_AMBITO, NOMBRE_FINALIDAD } from '@/lib/vinculadas';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { useCambio60, type Props60 } from './comunes';

interface Hueco {
  finalidad: FinalidadLimite;
  ambito: AmbitoLimite;
  actual?: LimiteVinculadasDto;
}

export function Limites({ ejercicio, usuario }: Props60) {
  const [abierto, setAbierto] = useState<Hueco | null>(null);
  const q = useQuery({
    queryKey: ['fase60', 'limites', usuario.id, ejercicio],
    queryFn: () => vinculadasApi.limites(ejercicio),
    retry: false,
  });
  const { can } = usePermisos();
  const huecos: Hueco[] = FINALIDADES_LIMITE.flatMap((finalidad) =>
    AMBITOS_LIMITE.map((ambito) => ({
      finalidad,
      ambito,
      actual: q.data?.limites.find(
        (l) => l.finalidad === finalidad && l.ambito === ambito,
      ),
    })),
  );
  return (
    <>
      <p className="text-sm text-slate-600">
        El ERP no trae límites: el importe y la norma de cada ejercicio los da
        la asesoría. Alcanzar justo el límite no lo supera.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre={`Límites de ${ejercicio}`}
          columnas={[
            'Para qué',
            'Qué se compara',
            'Límite',
            'Norma',
            'Acciones',
          ]}
        >
          {huecos.map((h) => (
            <tr
              key={`${h.finalidad}-${h.ambito}`}
              data-testid={`limite-${h.finalidad}-${h.ambito}`}
            >
              <th scope="row" className={`${celda} text-left font-medium`}>
                {NOMBRE_FINALIDAD[h.finalidad]}
              </th>
              <td className={celda}>{NOMBRE_AMBITO[h.ambito]}</td>
              <td className={cifra}>
                {h.actual
                  ? importeFiscal(h.actual.limiteCentimos)
                  : 'Sin cargar'}
              </td>
              <td className={celda}>{h.actual?.baseLegal ?? '—'}</td>
              <td className={celda}>
                {can('editar', 'contabilidad') && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setAbierto(h)}
                  >
                    {h.actual ? 'Corregir' : 'Cargar'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Tabla>
      )}
      {abierto && (
        <Fijar
          ejercicio={ejercicio}
          hueco={abierto}
          onCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}

function Fijar({
  ejercicio,
  hueco: { finalidad, ambito, actual },
  onCerrar,
}: {
  ejercicio: number;
  hueco: Hueco;
  onCerrar: () => void;
}) {
  const [importe, setImporte] = useState(
    actual ? importeEditable(actual.limiteCentimos) : '',
  );
  const [baseLegal, setBaseLegal] = useState(actual?.baseLegal ?? '');
  const r = fijarLimiteVinculadasSchema.safeParse({
    ejercicio,
    finalidad,
    ambito,
    limiteCentimos: eurosATextoCentimos(importe),
    baseLegal,
  });
  const fijar = useCambio60(
    (d: FijarLimiteVinculadasInput, clave) =>
      vinculadasApi.fijarLimite(d, actual?.version, clave),
    () => {
      onCerrar();
      return 'Límite guardado';
    },
  );
  return (
    <ModalFormulario
      titulo={`${NOMBRE_FINALIDAD[finalidad]} en ${ejercicio}`}
      texto="Guardar"
      datos={r.data}
      ocupado={fijar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => fijar.mutate(d)}
    >
      <p className="text-sm text-slate-600">{NOMBRE_AMBITO[ambito]}.</p>
      <Campo
        etiqueta="Límite"
        placeholder="0,00"
        valor={importe}
        onCambio={setImporte}
      />
      <Campo etiqueta="Norma" valor={baseLegal} onCambio={setBaseLegal} />
    </ModalFormulario>
  );
}
