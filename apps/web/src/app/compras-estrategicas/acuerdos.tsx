'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  acuerdoMarcoSchema,
  hoyMadrid,
  type AcuerdoMarcoConRappelDto,
  type AcuerdoMarcoInput,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { compraEstrategicaApi } from '@/lib/api';
import {
  ESTADO_ACUERDO,
  importe66,
  pb66,
  textoTramos,
  tramosDe,
} from '@/lib/compra-estrategica';
import { eurosCentimos } from '@/lib/importes';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Etiqueta } from '../umbrales/comunes';
import { Area } from '../vinculadas/comunes';
import {
  SelectorProveedor,
  useCambio66,
  useProveedores,
  type Props66,
} from './comunes';

type Acuerdo = AcuerdoMarcoConRappelDto;

export function Acuerdos({ usuario }: Props66) {
  const { can } = usePermisos();
  const [editando, setEditando] = useState<Acuerdo | 'nuevo' | null>(null);
  const q = useQuery({
    queryKey: ['fase66', 'acuerdos', usuario.id],
    queryFn: () => compraEstrategicaApi.acuerdos(),
    retry: false,
  });
  const cambiar = useCambio66(
    (d: { a: Acuerdo; accion: 'activar' | 'cancelar' }, clave) =>
      compraEstrategicaApi.cambiarAcuerdo(d.a.id, d.accion, d.a.version, clave),
    (d) =>
      d.accion === 'activar' ? 'Acuerdo marco firmado' : 'Acuerdo cancelado',
  );
  const editar = can('editar', 'compra_estrategica');
  const decidir = can('cambiarEstado', 'compra_estrategica');
  return (
    <>
      {editar && (
        <button
          type="button"
          className={btnPrimaryCls}
          onClick={() => setEditando('nuevo')}
        >
          Nuevo acuerdo marco
        </button>
      )}
      <p className="text-sm text-slate-600">
        Lo firma alguien de dirección que no lo preparó ni lo corrigió. El
        rappel se aplica a todo el volumen con el porcentaje del tramo
        alcanzado. Plazo de pago máximo: 60 días.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.data && (
        <Tabla
          nombre="Acuerdos marco"
          columnas={[
            'Código',
            'Proveedor',
            'Vigencia',
            'Tramos',
            'Comprado',
            'Rappel',
            'Estado',
            'Acciones',
          ]}
        >
          {q.data.map((a) => (
            <tr key={a.id} data-testid={`acuerdo-${a.codigo}`}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {a.codigo}
                <span className="block text-xs font-normal text-slate-600">
                  {a.familia} · pago a {a.plazoPagoDias} días
                </span>
              </th>
              <td className={celda}>{a.proveedor.nombre}</td>
              <td className={celda}>
                {a.desde} a {a.hasta}
                {a.vencido && (
                  <span className="block text-xs text-slate-600">Vencido</span>
                )}
              </td>
              <td className={celda}>{textoTramos(a.tramos) || '—'}</td>
              <td className={cifra}>{importe66(a.rappel?.volumenCents)}</td>
              <td className={cifra}>
                {importe66(a.rappel?.rappelCents)}
                {a.rappel?.siguiente && (
                  <span className="block text-xs text-slate-600">
                    Faltan {eurosCentimos(a.rappel.siguiente.faltaCents)} para
                    el {pb66(a.rappel.siguiente.pb)}
                  </span>
                )}
              </td>
              <td className={celda}>
                <Etiqueta {...ESTADO_ACUERDO[a.estado]} />
              </td>
              <td className={`${celda} space-x-1 whitespace-nowrap`}>
                {a.estado === 'borrador' && editar && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() => setEditando(a)}
                  >
                    Corregir
                  </button>
                )}
                {a.estado === 'borrador' && decidir && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={cambiar.isPending}
                    onClick={() => cambiar.mutate({ a, accion: 'activar' })}
                  >
                    Firmar
                  </button>
                )}
                {a.estado !== 'cancelado' && decidir && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={cambiar.isPending}
                    onClick={() => cambiar.mutate({ a, accion: 'cancelar' })}
                  >
                    Cancelar
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={8} texto="No hay acuerdos marco." />
          )}
        </Tabla>
      )}
      {editando && (
        <FormAcuerdo
          acuerdo={editando === 'nuevo' ? null : editando}
          onCerrar={() => setEditando(null)}
        />
      )}
    </>
  );
}

const centimosAEuros = (c: string) =>
  eurosCentimos(c).replace(/\s€$/, '').replace(/\./g, '');

function FormAcuerdo({
  acuerdo,
  onCerrar,
}: {
  acuerdo: Acuerdo | null;
  onCerrar: () => void;
}) {
  const proveedores = useProveedores();
  const [f, setF] = useState({
    codigo: acuerdo?.codigo ?? '',
    proveedorId: acuerdo?.proveedorId ?? '',
    familia: acuerdo?.familia ?? '',
    desde: acuerdo?.desde ?? hoyMadrid(),
    hasta: acuerdo?.hasta ?? '',
    plazo: String(acuerdo?.plazoPagoDias ?? 60),
    tramos:
      acuerdo?.tramos
        .map(
          (t) =>
            `${centimosAEuros(t.desdeCentimos)}; ${centimosAEuros(String(t.pb))}`,
        )
        .join('\n') ?? '',
    notas: acuerdo?.notas ?? '',
  });
  const r = acuerdoMarcoSchema.safeParse({
    codigo: f.codigo,
    proveedorId: f.proveedorId,
    familia: f.familia,
    desde: f.desde,
    hasta: f.hasta,
    plazoPagoDias: /^\d+$/.test(f.plazo) ? Number(f.plazo) : -1,
    tramos: tramosDe(f.tramos),
    notas: f.notas.trim() || null,
  });
  const guardar = useCambio66(
    (d: AcuerdoMarcoInput, clave) =>
      acuerdo
        ? compraEstrategicaApi.editarAcuerdo(
            acuerdo.id,
            d,
            acuerdo.version,
            clave,
          )
        : compraEstrategicaApi.crearAcuerdo(d, clave),
    () => {
      onCerrar();
      return 'Acuerdo guardado en borrador';
    },
  );
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ModalFormulario
      titulo={acuerdo ? `Corregir ${acuerdo.codigo}` : 'Nuevo acuerdo marco'}
      texto="Guardar"
      datos={r.data}
      ocupado={guardar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => guardar.mutate(d)}
    >
      <Campo etiqueta="Código" valor={f.codigo} onCambio={campo('codigo')} />
      <SelectorProveedor
        proveedores={proveedores}
        valor={f.proveedorId}
        onCambio={campo('proveedorId')}
      />
      <Campo etiqueta="Familia" valor={f.familia} onCambio={campo('familia')} />
      <Campo
        etiqueta="Desde"
        type="date"
        valor={f.desde}
        onCambio={campo('desde')}
      />
      <Campo
        etiqueta="Hasta"
        type="date"
        valor={f.hasta}
        onCambio={campo('hasta')}
      />
      <Campo
        etiqueta="Plazo de pago (días, máximo 60)"
        valor={f.plazo}
        onCambio={campo('plazo')}
      />
      <Area
        etiqueta="Tramos de rappel: «desde euros; porcentaje», uno por línea"
        valor={f.tramos}
        onCambio={campo('tramos')}
      />
      <Area etiqueta="Notas" valor={f.notas} onCambio={campo('notas')} />
    </ModalFormulario>
  );
}
