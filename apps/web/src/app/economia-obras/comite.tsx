'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { comentarioComiteSchema, hoyMadrid } from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { economiaObraApi } from '@/lib/api';
import { importe65, meses65 } from '@/lib/economia-obra';
import { usePermisos } from '@/lib/permisos';
import { ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Area } from '../vinculadas/comunes';
import { useCambio65, useObras, type Props65 } from './comunes';

const EN_COMITE = ['adjudicada', 'en_curso', 'pausada', 'finalizada'];

interface Comentando {
  projectId: string;
  codigo: string;
  texto: string;
  version?: number;
}

export function Comite(props: Props65) {
  const { periodo, usuario } = props;
  const [comentando, setComentando] = useState<Comentando | null>(null);
  const [congelando, setCongelando] = useState(false);
  const { can } = usePermisos();
  const obras = useObras(props);
  const q = useQuery({
    queryKey: ['fase65', 'comite', usuario.id, periodo],
    queryFn: () => economiaObraApi.comite(periodo),
    retry: false,
  });
  if (q.isLoading || obras.isLoading) return <TableSkeleton rows={4} />;
  if (!q.data) return <AvisoError error={q.error} />;
  const c = q.data;

  if (c.congelado)
    return (
      <>
        <section
          aria-label="Comité congelado"
          className="space-y-1 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm"
        >
          <h2 className="font-semibold">
            Comité de {periodo} congelado el{' '}
            {hoyMadrid(new Date(c.congeladoEn))}
          </h2>
          <p>
            Cifras a {c.corte}. Cartera {importe65(c.resumen.cartera)} ·{' '}
            {meses65(c.resumen.mesesCartera)} · margen a fin de obra{' '}
            {importe65(c.resumen.margenFinObra)}.
          </p>
          {c.huella ? (
            <p className="break-all">
              Huella SHA-256: <code data-testid="huella">{c.huella}</code>
            </p>
          ) : (
            <p className="text-slate-600">
              Ves solo tus obras: los totales son parciales y sin huella.
            </p>
          )}
        </section>
        <Tabla
          nombre={`Fichas del comité de ${periodo}`}
          columnas={[
            'Obra',
            'Contrato',
            'Ejecutada',
            'Margen a fin de obra',
            'Comentario',
          ]}
        >
          {c.fichas.map((f) => (
            <tr key={f.id} data-testid={`ficha-${f.codigo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {f.ficha?.obra.codigo ?? f.codigo}
                <span className="block text-xs font-normal text-slate-600">
                  {f.ficha?.obra.nombre ?? f.nombre}
                </span>
              </th>
              <td className={cifra}>
                {importe65(f.ficha?.magnitudes.contrato)}
              </td>
              <td className={cifra}>
                {importe65(f.ficha?.magnitudes.ejecutada)}
              </td>
              <td className={cifra}>{importe65(f.ficha?.margenFinObra)}</td>
              <td className={celda}>{f.comentario ?? '—'}</td>
            </tr>
          ))}
          {c.fichas.length === 0 && (
            <SinFilas
              columnas={5}
              texto="Ninguna de tus obras fue al comité."
            />
          )}
        </Tabla>
      </>
    );

  const comentarios = new Map(c.fichas.map((f) => [f.projectId, f]));
  const lista = obras.obras.filter((o) => EN_COMITE.includes(o.estado));
  return (
    <>
      <p className="text-sm text-slate-600">
        Cada responsable comenta su obra. Al congelar, las cifras del mes y los
        comentarios quedan fijos con una huella; después ya no se pueden
        cambiar.
      </p>
      {can('cambiarEstado', 'economia_obra') && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setCongelando(true)}
        >
          Congelar el comité de {periodo}
        </button>
      )}
      <AvisoError error={obras.error} />
      <Tabla
        nombre={`Comité de ${periodo}`}
        columnas={['Obra', 'Comentario', 'Acciones']}
      >
        {lista.map((o) => {
          const f = comentarios.get(o.id);
          return (
            <tr key={o.id} data-testid={`comite-${o.codigo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {o.codigo}
                <span className="block text-xs font-normal text-slate-600">
                  {o.nombre}
                </span>
              </th>
              <td className={celda}>{f?.comentario ?? 'Sin comentario'}</td>
              <td className={celda}>
                {can('editar', 'comite_obra') && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() =>
                      setComentando({
                        projectId: o.id,
                        codigo: o.codigo,
                        texto: f?.comentario ?? '',
                        version: f?.version,
                      })
                    }
                  >
                    Comentar
                  </button>
                )}
              </td>
            </tr>
          );
        })}
        {lista.length === 0 && (
          <SinFilas columnas={3} texto="No hay obras en curso visibles." />
        )}
      </Tabla>
      {comentando && (
        <Comentar
          periodo={periodo}
          actual={comentando}
          onCerrar={() => setComentando(null)}
        />
      )}
      {congelando && (
        <Congelar periodo={periodo} onCerrar={() => setCongelando(false)} />
      )}
    </>
  );
}

function Comentar({
  periodo,
  actual,
  onCerrar,
}: {
  periodo: string;
  actual: Comentando;
  onCerrar: () => void;
}) {
  const [texto, setTexto] = useState(actual.texto);
  const r = comentarioComiteSchema.safeParse({ comentario: texto });
  const guardar = useCambio65(
    (d: { comentario: string }, clave) =>
      economiaObraApi.comentar(
        actual.projectId,
        periodo,
        d.comentario,
        actual.version,
        clave,
      ),
    () => {
      onCerrar();
      return 'Comentario guardado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Comentario de ${actual.codigo} para ${periodo}`}
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Area etiqueta="Comentario" valor={texto} onCambio={setTexto} />
    </ModalFormulario>
  );
}

function Congelar({
  periodo,
  onCerrar,
}: {
  periodo: string;
  onCerrar: () => void;
}) {
  const congelar = useCambio65(
    (_d: object, clave) => economiaObraApi.congelarComite(periodo, clave),
    () => {
      onCerrar();
      return `Comité de ${periodo} congelado`;
    },
  );
  return (
    <ModalFormulario
      titulo={`Congelar el comité de ${periodo}`}
      texto="Congelar"
      datos={{}}
      ocupado={congelar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => congelar.mutate(d)}
    >
      <p className="text-sm">
        Se fijan las cifras de todas las obras en curso y sus comentarios. No se
        puede deshacer.
      </p>
    </ModalFormulario>
  );
}
