'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  MAGNITUDES,
  NOMBRE_UMBRAL,
  evaluacionUmbralesSchema,
  type EvaluacionUmbralesDto,
  type EvaluacionUmbralesInput,
  type Magnitud,
  type SituacionUmbralesDto,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { cumplimientoLegalApi } from '@/lib/api';
import {
  ESTADOS_EVALUACION,
  NOMBRE_MAGNITUD,
  leerMagnitudes,
  textoMagnitud,
} from '@/lib/cumplimiento-legal';
import { usePermisos } from '@/lib/permisos';
import { AvisoError, celda, cifra, formCls, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { useCambio, useSituacion, type Props63 } from './comunes';

/** Cifras que deciden los umbrales y su aprobación por otra persona. */
export function Cifras(p: Props63) {
  const { can } = usePermisos();
  const q = useSituacion(p);
  const propia = q.data?.magnitudes.find((m) => m.ejercicio === p.ejercicio);
  return (
    <>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && (
        <Tabla
          nombre="Cifras por ejercicio"
          columnas={[
            'Cifra',
            ...q.data.magnitudes.map((m) => `${m.ejercicio}`),
          ]}
        >
          {MAGNITUDES.map((k) => (
            <tr key={k}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {NOMBRE_MAGNITUD[k]}
              </th>
              {q.data.magnitudes.map((m) => (
                <td key={m.ejercicio} className={cifra}>
                  {textoMagnitud(k, m.cifras[k].valor)}
                  {m.cifras[k].declarado !== null && (
                    <span className="block text-xs text-slate-600">
                      declarada; el ERP calcula{' '}
                      {textoMagnitud(k, m.cifras[k].calculado)}
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </Tabla>
      )}
      <p className="text-sm text-slate-600">
        La plantilla cuenta personas por días de alta, sin descontar la jornada
        parcial. Una cifra vacía es falta de dato, no un cero.
        {propia &&
          propia.trabajadoresSinFecha > 0 &&
          ` Hay ${propia.trabajadoresSinFecha} personas sin fecha de alta, que no se cuentan.`}
      </p>
      {propia && !propia.terminado && (
        <p role="status" className="text-sm">
          Las cifras de {p.ejercicio} se evalúan cuando termine el ejercicio.
        </p>
      )}
      {propia?.terminado &&
        !propia.evaluacion &&
        can('cambiarEstado', 'contabilidad') && (
          <Proponer key={propia.huella} magnitudes={propia} />
        )}
      <Evaluaciones {...p} desfasada={propia?.evaluacion?.desfasada ?? false} />
    </>
  );
}

function Proponer({
  magnitudes: m,
}: {
  magnitudes: SituacionUmbralesDto['magnitudes'][number];
}) {
  const [declaradas, setDeclaradas] = useState<
    Partial<Record<Magnitud, string>>
  >({});
  const [referencia, setReferencia] = useState('');
  const datos = evaluacionUmbralesSchema.safeParse({
    ejercicio: m.ejercicio,
    huella: m.huella,
    declaradas: leerMagnitudes(declaradas),
    referencia,
  });
  const proponer = useCambio(
    (d: EvaluacionUmbralesInput, clave) =>
      cumplimientoLegalApi.proponerEvaluacion(d, clave),
    () => 'Cifras propuestas: las aprueba otra persona',
  );
  return (
    <form
      aria-label="Proponer cifras"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !proponer.isPending) proponer.mutate(datos.data);
      }}
    >
      <h2 className="font-semibold">Proponer las cifras de {m.ejercicio}</h2>
      <p className="text-slate-600">
        Escribe solo las que el ERP no tiene o no tiene completas. Prevalecen
        sobre las calculadas cuando otra persona las aprueba.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {MAGNITUDES.map((k) => (
          <label key={k}>
            <span className={labelCls}>
              {NOMBRE_MAGNITUD[k]} ({k === 'plantilla_media' ? 'personas' : '€'}
              )
            </span>
            <input
              inputMode="decimal"
              className={fieldCls}
              placeholder={textoMagnitud(k, m.cifras[k].calculado)}
              value={declaradas[k] ?? ''}
              onChange={(e) =>
                setDeclaradas({ ...declaradas, [k]: e.target.value })
              }
            />
          </label>
        ))}
        <label>
          <span className={labelCls}>Documento del que salen</span>
          <input
            className={fieldCls}
            value={referencia}
            onChange={(e) => setReferencia(e.target.value)}
          />
        </label>
      </div>
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!datos.success || proponer.isPending}
      >
        Proponer cifras
      </button>
    </form>
  );
}

const DECISIONES = {
  aprobada: { boton: 'Aprobar', hecho: 'Cifras aprobadas' },
  rechazada: { boton: 'Rechazar', hecho: 'Cifras rechazadas' },
  anulada: { boton: 'Anular', hecho: 'Evaluación anulada' },
};
type Decision = keyof typeof DECISIONES;

function Evaluaciones({
  ejercicio,
  usuario,
  desfasada,
}: Props63 & { desfasada: boolean }) {
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [sel, setSel] = useState<{
    e: EvaluacionUmbralesDto;
    estado: Decision;
  } | null>(null);
  const q = useQuery({
    queryKey: ['umbrales', 'evaluaciones', usuario.id, ejercicio],
    queryFn: () => cumplimientoLegalApi.evaluaciones(ejercicio),
    retry: false,
  });
  const decidir = useCambio(
    (
      d: { id: string; version: number; estado: Decision; motivo?: string },
      clave,
    ) =>
      cumplimientoLegalApi.decidirEvaluacion(
        d.id,
        { estado: d.estado, ...(d.motivo && { motivo: d.motivo }) },
        d.version,
        clave,
      ),
    (d) => DECISIONES[d.estado].hecho,
  );
  const boton = (e: EvaluacionUmbralesDto, estado: Decision) => (
    <button
      key={estado}
      type="button"
      className={btnGhostCls}
      disabled={decidir.isPending}
      onClick={() => setSel({ e, estado })}
    >
      {DECISIONES[estado].boton}
    </button>
  );
  return (
    <>
      <AvisoError error={q.error} />
      {q.data && (
        <Tabla
          nombre={`Evaluaciones de ${ejercicio}`}
          columnas={[
            'Documento',
            'Cifras declaradas',
            'Resultado',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.evaluaciones.map((e) => (
            <tr key={e.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {e.referencia}
              </th>
              <td className={celda}>
                {e.cifras
                  .filter((c) => c.declarado !== null)
                  .map((c) => (
                    <p key={c.magnitud}>
                      {NOMBRE_MAGNITUD[c.magnitud]}:{' '}
                      {textoMagnitud(c.magnitud, c.declarado)}
                    </p>
                  ))}
                {e.cifras.every((c) => c.declarado === null) && 'Ninguna'}
              </td>
              <td className={celda}>
                {e.resultados.map((r) => (
                  <p key={r.codigo}>
                    {NOMBRE_UMBRAL[r.codigo]}:{' '}
                    {r.supera === null
                      ? 'faltan cifras'
                      : r.supera
                        ? 'supera los límites'
                        : 'no los supera'}
                  </p>
                ))}
                {e.resultados.length === 0 && 'Sin límites cargados'}
              </td>
              <td className={celda}>
                {ESTADOS_EVALUACION[e.estado]}
                {e.estado === 'aprobada' && desfasada && ', desfasada'}
                {e.motivoDecision && (
                  <span className="block text-xs text-slate-600">
                    {e.motivoDecision}
                  </span>
                )}
              </td>
              <td className={celda}>
                {gestiona && e.estado === 'propuesta' && (
                  <>
                    {e.creadoPor === usuario.id ? (
                      <span className="mr-2 text-xs text-slate-600">
                        La aprueba otra persona
                      </span>
                    ) : (
                      boton(e, 'aprobada')
                    )}
                    {boton(e, 'rechazada')}
                  </>
                )}
                {gestiona && e.estado === 'aprobada' && boton(e, 'anulada')}
              </td>
            </tr>
          ))}
          {q.data.evaluaciones.length === 0 && (
            <SinFilas columnas={5} texto="Sin evaluaciones en el ejercicio." />
          )}
        </Tabla>
      )}
      {sel && (
        <DecisionModal
          titulo={`${DECISIONES[sel.estado].boton} las cifras de ${ejercicio}`}
          descripcion={`Documento: ${sel.e.referencia}`}
          pideMotivo={sel.estado !== 'aprobada'}
          ocupado={decidir.isPending}
          onCerrar={() => setSel(null)}
          onConfirmar={(motivo) =>
            decidir.mutate(
              {
                id: sel.e.id,
                version: sel.e.version,
                estado: sel.estado,
                motivo,
              },
              { onSettled: () => setSel(null) },
            )
          }
        />
      )}
    </>
  );
}
