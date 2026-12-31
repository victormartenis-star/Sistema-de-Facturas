'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  CRITERIOS_EVALUACION,
  PESOS_EVALUACION,
  evaluacionProveedorSchema,
  hoyMadrid,
  type CriterioEvaluacion,
  type EvaluacionProveedorInput,
} from '@erp/shared';
import { btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { compraEstrategicaApi } from '@/lib/api';
import {
  importe66,
  pb66,
  RESULTADO_EVALUACION,
} from '@/lib/compra-estrategica';
import { eurosATextoCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import {
  SelectorProveedor,
  useCambio66,
  useProveedores,
  type Props66,
} from './comunes';

const CRITERIO: Record<CriterioEvaluacion, string> = {
  calidad: 'Calidad',
  plazo: 'Plazo',
  prl: 'PRL',
  incidencias: 'Incidencias',
  postventa: 'Postventa',
};

export function Proveedores({ usuario }: Props66) {
  const { can } = usePermisos();
  const proveedores = useProveedores();
  const [id, setId] = useState('');
  const [evaluando, setEvaluando] = useState(false);
  const q = useQuery({
    queryKey: ['fase66', 'evaluaciones', usuario.id, id],
    queryFn: () => compraEstrategicaApi.evaluaciones(id),
    enabled: !!id,
    retry: false,
  });
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <SelectorProveedor
          proveedores={proveedores}
          valor={id}
          onCambio={setId}
        />
        {id && can('editar', 'compra_estrategica') && (
          <button
            type="button"
            className={btnPrimaryCls}
            onClick={() => setEvaluando(true)}
          >
            Nueva evaluación
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600">
        Pesos: calidad 30, plazo 25, PRL 20, incidencias 15 y postventa 10. Una
        nota de PRL por debajo de 50 veta. Homologado desde 70, condicionado
        desde 50.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Evaluaciones, la vigente primero"
          columnas={[
            'Fecha',
            'Resultado',
            'Puntuación',
            ...CRITERIOS_EVALUACION.map((c) => CRITERIO[c]),
            'Compras 12 meses',
            'Dependencia',
          ]}
        >
          {q.data.map((e) => (
            <tr key={e.id} data-testid={`evaluacion-${e.fecha}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {e.fecha}
                {e.familia && (
                  <span className="block text-xs font-normal text-slate-600">
                    {e.familia}
                  </span>
                )}
              </th>
              <td className={celda}>
                <Etiqueta {...RESULTADO_EVALUACION[e.resultado]} />
                {e.motivoVeto === 'prl' && (
                  <span className="block text-xs text-red-700">Por PRL</span>
                )}
              </td>
              <td className={cifra}>{pb66(e.puntuacionPb)}</td>
              {CRITERIOS_EVALUACION.map((c) => (
                <td key={c} className={cifra}>
                  {e.notas[c] ?? '—'}
                </td>
              ))}
              <td className={cifra}>{importe66(e.comprasCentimos)}</td>
              <td className={cifra}>{pb66(e.dependenciaPb)}</td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={10} texto="Sin evaluaciones." />
          )}
        </Tabla>
      )}
      {evaluando && (
        <Evaluar proveedorId={id} onCerrar={() => setEvaluando(false)} />
      )}
    </>
  );
}

function Evaluar({
  proveedorId,
  onCerrar,
}: {
  proveedorId: string;
  onCerrar: () => void;
}) {
  const [notas, setNotas] = useState<Record<CriterioEvaluacion, string>>({
    calidad: '',
    plazo: '',
    prl: '',
    incidencias: '',
    postventa: '',
  });
  const [fecha, setFecha] = useState(hoyMadrid());
  const [familia, setFamilia] = useState('');
  const [facturacion, setFacturacion] = useState('');
  const r = evaluacionProveedorSchema.safeParse({
    fecha,
    familia: familia.trim() || null,
    facturacionProveedorCentimos: facturacion.trim()
      ? (eurosATextoCentimos(facturacion) ?? 'x')
      : null,
    ...Object.fromEntries(
      CRITERIOS_EVALUACION.map((c) => [
        c,
        notas[c].trim() === '' ? null : Number(notas[c]),
      ]),
    ),
  });
  const evaluar = useCambio66(
    (d: EvaluacionProveedorInput, clave) =>
      compraEstrategicaApi.evaluar(proveedorId, d, clave),
    () => {
      onCerrar();
      return 'Evaluación guardada';
    },
  );
  return (
    <ModalFormulario
      titulo="Nueva evaluación"
      texto="Guardar"
      datos={r.data}
      ocupado={evaluar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => evaluar.mutate(d)}
    >
      <Campo
        etiqueta="Fecha"
        type="date"
        max={hoyMadrid()}
        valor={fecha}
        onCambio={setFecha}
      />
      <Campo etiqueta="Familia" valor={familia} onCambio={setFamilia} />
      {CRITERIOS_EVALUACION.map((c) => (
        <Campo
          key={c}
          etiqueta={`${CRITERIO[c]} (0–100, peso ${PESOS_EVALUACION[c]})`}
          valor={notas[c]}
          onCambio={(v) => setNotas({ ...notas, [c]: v })}
        />
      ))}
      <Campo
        etiqueta="Facturación anual del proveedor (€)"
        valor={facturacion}
        onCambio={setFacturacion}
      />
      <p className="text-sm text-slate-600">
        Las notas que no apliquen se dejan vacías. La evaluación no se corrige:
        se hace otra.
      </p>
    </ModalFormulario>
  );
}
