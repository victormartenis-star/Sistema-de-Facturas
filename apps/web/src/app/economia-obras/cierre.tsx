'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { cierreObraSchema } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { economiaObraApi } from '@/lib/api';
import { ESTADO_CIERRE, importe65, margen65 } from '@/lib/economia-obra';
import { usePermisos } from '@/lib/permisos';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError } from '../fiscal/comunes';
import { Etiqueta } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';
import { SelectorObra, useCambio65, useObras, type Props65 } from './comunes';

const TERMINADAS = ['finalizada', 'garantia', 'cerrada'];

export function Cierre(props: Props65) {
  const { obras, error } = useObras(props);
  const [id, setId] = useState('');
  const lista = obras.filter((o) => TERMINADAS.includes(o.estado));
  return (
    <>
      <p className="text-sm text-slate-600">
        La ficha de cierre se prepara cuando la obra está finalizada. La aprueba
        otra persona de dirección y la obra pasa a garantía.
      </p>
      <AvisoError error={error} />
      <SelectorObra obras={lista} valor={id} onCambio={setId} />
      {id && (
        <FichaCierre
          key={id}
          projectId={id}
          finalizada={lista.find((o) => o.id === id)?.estado === 'finalizada'}
          usuario={props.usuario}
        />
      )}
    </>
  );
}

function FichaCierre({
  projectId,
  finalizada,
  usuario,
}: {
  projectId: string;
  finalizada: boolean;
  usuario: Props65['usuario'];
}) {
  const [editando, setEditando] = useState(false);
  const { can } = usePermisos();
  const q = useQuery({
    queryKey: ['fase65', 'cierre', usuario.id, projectId],
    queryFn: () => economiaObraApi.cierre(projectId),
    retry: false,
  });
  const aprobar = useCambio65(
    (version: number, clave) =>
      economiaObraApi.aprobarCierre(projectId, version, clave),
    () => 'Cierre aprobado: la obra pasa a garantía',
  );
  if (q.isLoading) return <TableSkeleton rows={4} />;
  if (!q.data) return <AvisoError error={q.error} />;
  const c = q.data;
  const cifras = 'propuesta' in c ? c.propuesta : c.cifras;
  const guardada = 'propuesta' in c ? null : c;
  const borrador = !guardada || guardada.estado === 'borrador';
  return (
    <section
      aria-label="Ficha de cierre"
      className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
    >
      <h2 className="font-semibold">
        {guardada ? (
          <>
            Ficha de cierre <Etiqueta {...ESTADO_CIERRE[guardada.estado]} />
          </>
        ) : (
          'Propuesta con las cifras de hoy'
        )}
      </h2>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <dt className="text-slate-600">Venta final</dt>
        <dd data-testid="venta-final">{importe65(cifras.ventaFinal)}</dd>
        <dt className="text-slate-600">Coste final</dt>
        <dd>{importe65(cifras.costeFinal)}</dd>
        <dt className="text-slate-600">Margen final</dt>
        <dd>
          {importe65(cifras.margenFinal)} ({margen65(cifras.margenFinalPb)})
        </dd>
        <dt className="text-slate-600">Margen del estudio</dt>
        <dd>
          {importe65(cifras.margenEstudio)} ({margen65(cifras.margenEstudioPb)})
        </dd>
        <dt className="text-slate-600">Facturado y cobrado</dt>
        <dd>
          {importe65(cifras.facturado)} / {importe65(cifras.cobrado)}
        </dd>
        <dt className="text-slate-600">Retenciones por cobrar</dt>
        <dd>{importe65(cifras.retencionesPendientes)}</dd>
        <dt className="text-slate-600">Avales vivos</dt>
        <dd>{importe65(cifras.avalesPendientes)}</dd>
      </dl>
      {guardada && (
        <p className="whitespace-pre-line" data-testid="lecciones">
          {guardada.lecciones}
        </p>
      )}
      {!finalizada && borrador && (
        <p className="text-slate-600">
          La obra no está finalizada: la ficha no se puede preparar.
        </p>
      )}
      <div className="flex gap-2">
        {finalizada && borrador && can('editar', 'economia_obra') && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setEditando(true)}
          >
            {guardada ? 'Corregir lecciones' : 'Preparar la ficha'}
          </button>
        )}
        {guardada?.estado === 'borrador' &&
          finalizada &&
          can('cambiarEstado', 'economia_obra') &&
          (guardada.preparadoPor === usuario.id ? (
            <p className="text-slate-600">
              La preparaste tú: la aprueba otra persona de dirección.
            </p>
          ) : (
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={aprobar.isPending}
              onClick={() => aprobar.mutate(guardada.version)}
            >
              Aprobar el cierre
            </button>
          ))}
      </div>
      {editando && (
        <Lecciones
          projectId={projectId}
          actual={guardada?.lecciones ?? ''}
          version={guardada?.version}
          onCerrar={() => setEditando(false)}
        />
      )}
    </section>
  );
}

function Lecciones({
  projectId,
  actual,
  version,
  onCerrar,
}: {
  projectId: string;
  actual: string;
  version?: number;
  onCerrar: () => void;
}) {
  const [texto, setTexto] = useState(actual);
  // La versión es la de la ficha que se abrió, aunque se refresque.
  const [abierta] = useState(version);
  const r = cierreObraSchema.safeParse({ lecciones: texto });
  const guardar = useCambio65(
    (d: { lecciones: string }, clave) =>
      economiaObraApi.guardarCierre(projectId, d.lecciones, abierta, clave),
    () => {
      onCerrar();
      return 'Ficha de cierre guardada';
    },
  );
  return (
    <ModalFormulario
      titulo="Lecciones aprendidas"
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Area etiqueta="Lecciones" valor={texto} onCambio={setTexto} />
      <p className="text-sm text-slate-600">
        Entre 10 y 8000 caracteres. Al guardar se recalculan las cifras a hoy.
      </p>
    </ModalFormulario>
  );
}
