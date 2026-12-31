'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  SUBGRUPOS_CLASIFICACION,
  clasificacionSchema,
  requisitoClasificacionQuerySchema,
  type ClasificacionInput,
} from '@erp/shared';
import { btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { contratacionPublicaApi } from '@/lib/api';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { ESTADO_CLASIFICACION } from '@/lib/revision-precios';
import { centimosDe } from '@/lib/compra-estrategica';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { useCambio67, type Props67 } from './comunes';

const entero = (t: string) => (/^\d{1,3}$/.test(t.trim()) ? Number(t) : -1);

export function Clasificacion({ usuario }: Props67) {
  const { can } = usePermisos();
  const [nueva, setNueva] = useState(false);
  const q = useQuery({
    queryKey: ['fase67', 'clasificacion', usuario.id],
    queryFn: () => contratacionPublicaApi.clasificaciones(),
    retry: false,
  });
  return (
    <>
      {can('cambiarEstado', 'contratacion_publica') && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setNueva(true)}
        >
          Registrar clasificación
        </button>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Clasificación del contratista"
          columnas={[
            'Grupo',
            'Subgrupo',
            'Categoría',
            'Resolución',
            'Caduca',
            'Estado',
          ]}
        >
          {q.data.map((c) => (
            <tr
              key={c.id}
              data-testid={`clasificacion-${c.groupCode}${c.subgroup}`}
            >
              <th scope="row" className={`${celda} text-left font-medium`}>
                {c.groupCode}
              </th>
              <td className={celda}>{c.subgroup}</td>
              <td className={celda}>{c.category}</td>
              <td className={celda}>{c.resolutionDate}</td>
              <td className={celda}>{c.expiryDate}</td>
              <td className={celda}>
                {c.estado && <Etiqueta {...ESTADO_CLASIFICACION[c.estado]} />}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={6} texto="Sin clasificación registrada." />
          )}
        </Tabla>
      )}
      <Requisito usuarioId={usuario.id} />
      {nueva && <FormClasificacion onCerrar={() => setNueva(false)} />}
    </>
  );
}

/** Antes de licitar: ¿nos exigen clasificación y la tenemos? */
function Requisito({ usuarioId }: { usuarioId: string }) {
  const [f, setF] = useState({ grupo: '', subgrupo: '', valor: '', plazo: '' });
  const r = requisitoClasificacionQuerySchema.safeParse({
    grupo: f.grupo.trim().toUpperCase(),
    subgrupo: entero(f.subgrupo),
    valorEstimadoCentimos: centimosDe(f.valor) ?? '',
    plazoMeses: entero(f.plazo),
  });
  const q = useQuery({
    queryKey: ['fase67', 'requisito', usuarioId, r.data],
    queryFn: () => contratacionPublicaApi.requisito(r.data!),
    enabled: r.success,
    retry: false,
  });
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const d = q.data;
  return (
    <section className="space-y-3" aria-labelledby="t-requisito">
      <h2 id="t-requisito" className="text-lg font-semibold">
        ¿Podemos licitar?
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Campo
          etiqueta="Grupo (A–K)"
          valor={f.grupo}
          onCambio={campo('grupo')}
        />
        <Campo
          etiqueta="Subgrupo"
          valor={f.subgrupo}
          onCambio={campo('subgrupo')}
        />
        <Campo
          etiqueta="Valor estimado sin IVA (€)"
          valor={f.valor}
          onCambio={campo('valor')}
        />
        <Campo
          etiqueta="Plazo (meses)"
          valor={f.plazo}
          onCambio={campo('plazo')}
        />
      </div>
      <AvisoError error={q.error} />
      {d && (
        <p role="status" data-testid="requisito" className="text-sm">
          {d.exigible
            ? `Se exige clasificación: anualidad media ${eurosCentimos(d.anualidadCentimos)}, categoría ${d.categoriaExigida}. `
            : 'No se exige clasificación (valor estimado inferior a 500.000 €). '}
          {d.categoriaPropia !== null
            ? `Tenemos la categoría ${d.categoriaPropia}${d.estado === 'caducada' ? ', caducada' : ''}. `
            : 'No tenemos ese grupo y subgrupo. '}
          <strong>{d.cumple ? 'Cumplimos.' : 'No cumplimos.'}</strong>
        </p>
      )}
    </section>
  );
}

function FormClasificacion({ onCerrar }: { onCerrar: () => void }) {
  const [f, setF] = useState({
    grupo: '',
    subgrupo: '',
    categoria: '',
    fechaResolucion: '',
    caducidad: '',
    referencia: '',
  });
  const grupo = f.grupo.trim().toUpperCase();
  const r = clasificacionSchema.safeParse({
    grupo,
    subgrupo: entero(f.subgrupo),
    categoria: entero(f.categoria),
    fechaResolucion: f.fechaResolucion,
    caducidad: f.caducidad,
    referencia: f.referencia.trim() || null,
  });
  const guardar = useCambio67(
    (d: ClasificacionInput, clave) =>
      contratacionPublicaApi.registrarClasificacion(d, clave),
    () => {
      onCerrar();
      return 'Clasificación registrada';
    },
  );
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const subgrupos = SUBGRUPOS_CLASIFICACION[grupo];
  return (
    <ModalFormulario
      titulo="Registrar clasificación"
      texto="Registrar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Campo etiqueta="Grupo (A–K)" valor={f.grupo} onCambio={campo('grupo')} />
      <Campo
        etiqueta={subgrupos ? `Subgrupo (1–${subgrupos})` : 'Subgrupo'}
        valor={f.subgrupo}
        onCambio={campo('subgrupo')}
      />
      <Campo
        etiqueta="Categoría (1–6)"
        valor={f.categoria}
        onCambio={campo('categoria')}
      />
      <Campo
        etiqueta="Fecha de resolución"
        type="date"
        valor={f.fechaResolucion}
        onCambio={campo('fechaResolucion')}
      />
      <Campo
        etiqueta="Caducidad"
        type="date"
        valor={f.caducidad}
        onCambio={campo('caducidad')}
      />
      <Campo
        etiqueta="Referencia"
        valor={f.referencia}
        onCambio={campo('referencia')}
      />
    </ModalFormulario>
  );
}
