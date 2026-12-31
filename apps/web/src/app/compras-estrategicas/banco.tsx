'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  anularPrecioSchema,
  bancoPreciosQuerySchema,
  indicePrecioSchema,
  precioManualSchema,
  serieIndiceSchema,
  type AnularPrecioInput,
  type BancoPreciosDto,
  type IndicePrecioDto,
  type IndicePrecioInput,
  type PrecioManualInput,
  hoyMadrid,
} from '@erp/shared';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { compraEstrategicaApi } from '@/lib/api';
import {
  importe66,
  indice66,
  centimosDe,
  milesimasDe,
  ORIGEN_PRECIO,
} from '@/lib/compra-estrategica';
import { usePermisos } from '@/lib/permisos';
import { Campo, ModalFormulario } from '../cuentas-anuales/comunes';
import { AvisoError, celda, cifra, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';
import { Area } from '../vinculadas/comunes';
import {
  SelectorProveedor,
  useCambio66,
  useProveedores,
  type Props66,
} from './comunes';

type Precio = BancoPreciosDto['items'][number];

export function Banco({ usuario }: Props66) {
  const { can } = usePermisos();
  const [filtro, setFiltro] = useState({ q: '', unidad: '', serie: '' });
  const [alta, setAlta] = useState(false);
  const [anular, setAnular] = useState<Precio | null>(null);
  const consulta = bancoPreciosQuerySchema.safeParse(
    Object.fromEntries(Object.entries(filtro).filter(([, v]) => v.trim())),
  );
  const q = useQuery({
    queryKey: ['fase66', 'banco', usuario.id, consulta.data],
    queryFn: () => compraEstrategicaApi.banco(consulta.data!),
    enabled: consulta.success,
    retry: false,
  });
  const sincronizar = useCambio66(
    (_d: 'sincronizar', clave) => compraEstrategicaApi.sincronizar(clave),
    () => 'Adjudicaciones incorporadas al banco',
  );
  const editar = can('editar', 'compra_estrategica');
  const b = q.data;
  return (
    <>
      <form
        role="search"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => e.preventDefault()}
      >
        <Campo
          etiqueta="Concepto"
          valor={filtro.q}
          onCambio={(v) => setFiltro({ ...filtro, q: v })}
        />
        <Campo
          etiqueta="Unidad"
          valor={filtro.unidad}
          placeholder="m3, m2, ud…"
          onCambio={(v) => setFiltro({ ...filtro, unidad: v })}
        />
        <Campo
          etiqueta="Actualizar con la serie"
          valor={filtro.serie}
          placeholder="ipc-obra"
          onCambio={(v) => setFiltro({ ...filtro, serie: v })}
        />
        {editar && (
          <>
            <button
              type="button"
              className={btnPrimaryCls}
              onClick={() => setAlta(true)}
            >
              Alta manual
            </button>
            <button
              type="button"
              className={btnGhostCls}
              disabled={sincronizar.isPending}
              onClick={() => sincronizar.mutate('sincronizar')}
            >
              Traer adjudicaciones anteriores
            </button>
          </>
        )}
      </form>
      {!consulta.success && (
        <p role="status">Revisa el filtro: concepto de 2 letras o más.</p>
      )}
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {b && (
        <>
          {b.referencia && (
            <p role="status" data-testid="referencia" className="text-sm">
              Referencia con {b.referencia.n} precios: mediana{' '}
              <strong>{importe66(b.referencia.medianaCents)}</strong>, de{' '}
              {importe66(b.referencia.minimoCents)} a{' '}
              {importe66(b.referencia.maximoCents)}
              {b.serie && ` (al índice de ${b.serie.periodo})`}.
            </p>
          )}
          {b.sinIndice > 0 && (
            <p className="text-sm text-amber-800">
              {b.sinIndice} precios sin índice de su mes: no se actualizan.
            </p>
          )}
          {b.recortado && (
            <p className="text-sm text-amber-800">
              Hay más de 500 precios: afina el filtro.
            </p>
          )}
          <Tabla
            nombre="Banco de precios"
            columnas={[
              'Concepto',
              'Fecha',
              'Precio',
              ...(b.serie ? ['Actualizado'] : []),
              'Proveedor',
              'Obra',
              'Origen',
              'Acciones',
            ]}
          >
            {b.items.map((p) => (
              <tr key={p.id} data-testid={`precio-${p.concepto}`}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {p.concepto}
                  <span className="block text-xs font-normal text-slate-600">
                    {p.unidad}
                    {p.familia && ` · ${p.familia}`}
                  </span>
                </th>
                <td className={celda}>{p.fecha}</td>
                <td className={cifra}>{importe66(p.precioCentimos)}</td>
                {b.serie && (
                  <td className={cifra}>
                    {importe66(p.precioActualizadoCentimos)}
                  </td>
                )}
                <td className={celda}>{p.proveedor?.nombre ?? '—'}</td>
                <td className={celda}>{p.obra?.codigo ?? '—'}</td>
                <td className={celda}>{ORIGEN_PRECIO[p.origen]}</td>
                <td className={celda}>
                  {editar && (
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() => setAnular(p)}
                    >
                      Anular
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {b.items.length === 0 && (
              <SinFilas
                columnas={b.serie ? 8 : 7}
                texto="No hay precios con este filtro."
              />
            )}
          </Tabla>
        </>
      )}
      <Indices usuario={usuario} />
      {alta && <AltaPrecio onCerrar={() => setAlta(false)} />}
      {anular && <Anular precio={anular} onCerrar={() => setAnular(null)} />}
    </>
  );
}

function AltaPrecio({ onCerrar }: { onCerrar: () => void }) {
  const proveedores = useProveedores();
  const [f, setF] = useState({
    concepto: '',
    unidad: '',
    euros: '',
    fecha: hoyMadrid(),
    familia: '',
    proveedorId: '',
  });
  const r = precioManualSchema.safeParse({
    concepto: f.concepto,
    unidad: f.unidad,
    precioCentimos: centimosDe(f.euros) ?? '',
    fecha: f.fecha,
    familia: f.familia.trim() || null,
    proveedorId: f.proveedorId || null,
  });
  const alta = useCambio66(
    (d: PrecioManualInput, clave) => compraEstrategicaApi.altaPrecio(d, clave),
    () => {
      onCerrar();
      return 'Precio añadido al banco';
    },
  );
  const campo = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ModalFormulario
      titulo="Alta manual de precio"
      texto="Añadir"
      datos={r.data}
      ocupado={alta.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => alta.mutate(d)}
    >
      <Campo
        etiqueta="Concepto"
        valor={f.concepto}
        onCambio={campo('concepto')}
      />
      <Campo etiqueta="Unidad" valor={f.unidad} onCambio={campo('unidad')} />
      <Campo
        etiqueta="Precio unitario (€)"
        valor={f.euros}
        onCambio={campo('euros')}
      />
      <Campo
        etiqueta="Fecha"
        type="date"
        max={hoyMadrid()}
        valor={f.fecha}
        onCambio={campo('fecha')}
      />
      <Campo etiqueta="Familia" valor={f.familia} onCambio={campo('familia')} />
      <SelectorProveedor
        proveedores={proveedores}
        valor={f.proveedorId}
        onCambio={campo('proveedorId')}
        vacio="Sin proveedor"
      />
    </ModalFormulario>
  );
}

function Anular({
  precio,
  onCerrar,
}: {
  precio: Precio;
  onCerrar: () => void;
}) {
  const [motivo, setMotivo] = useState('');
  const r = anularPrecioSchema.safeParse({ motivo });
  const anular = useCambio66(
    (d: AnularPrecioInput, clave) =>
      compraEstrategicaApi.anularPrecio(
        precio.id,
        d.motivo,
        precio.version,
        clave,
      ),
    () => {
      onCerrar();
      return 'Precio anulado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Anular ${precio.concepto} del ${precio.fecha}`}
      texto="Anular"
      datos={r.data}
      ocupado={anular.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => anular.mutate(d)}
    >
      <Area etiqueta="Motivo" valor={motivo} onCambio={setMotivo} />
      <p className="text-sm text-slate-600">
        Entre 10 y 500 caracteres. No se puede deshacer.
      </p>
    </ModalFormulario>
  );
}

function Indices({ usuario }: Pick<Props66, 'usuario'>) {
  const { can } = usePermisos();
  const [serie, setSerie] = useState('ipc-obra');
  const [editando, setEditando] = useState<{
    periodo: string;
    actual?: IndicePrecioDto;
  } | null>(null);
  const valida = serieIndiceSchema.safeParse(serie);
  const q = useQuery({
    queryKey: ['fase66', 'indices', usuario.id, serie],
    queryFn: () => compraEstrategicaApi.indices(serie),
    enabled: valida.success,
    retry: false,
  });
  return (
    <section aria-label="Índices de precios" className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Campo etiqueta="Serie de índices" valor={serie} onCambio={setSerie} />
        {valida.success && can('editar', 'compra_estrategica') && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setEditando({ periodo: '' })}
          >
            Fijar un mes
          </button>
        )}
      </div>
      <AvisoError error={q.error} />
      {q.data && (
        <Tabla
          nombre={`Serie ${serie}`}
          columnas={['Mes', 'Valor', 'Fuente', 'Acciones']}
        >
          {q.data.map((i) => (
            <tr key={i.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {i.periodo}
              </th>
              <td className={cifra}>{indice66(i.valorMilesimas)}</td>
              <td className={celda}>{i.fuente ?? '—'}</td>
              <td className={celda}>
                {can('editar', 'compra_estrategica') && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    onClick={() =>
                      setEditando({ periodo: i.periodo, actual: i })
                    }
                  >
                    Corregir
                  </button>
                )}
              </td>
            </tr>
          ))}
          {q.data.length === 0 && (
            <SinFilas columnas={4} texto="La serie no tiene valores." />
          )}
        </Tabla>
      )}
      {editando && (
        <FijarIndice
          serie={serie}
          {...editando}
          onCerrar={() => setEditando(null)}
        />
      )}
    </section>
  );
}

function FijarIndice({
  serie,
  periodo: inicial,
  actual,
  onCerrar,
}: {
  serie: string;
  periodo: string;
  actual?: IndicePrecioDto;
  onCerrar: () => void;
}) {
  const [periodo, setPeriodo] = useState(inicial);
  const [valor, setValor] = useState(
    actual ? indice66(actual.valorMilesimas) : '',
  );
  const [fuente, setFuente] = useState(actual?.fuente ?? '');
  const r = indicePrecioSchema.safeParse({
    valorMilesimas: milesimasDe(valor),
    fuente: fuente.trim() || null,
  });
  const fijar = useCambio66(
    (d: IndicePrecioInput, clave) =>
      compraEstrategicaApi.fijarIndice(
        serie,
        periodo,
        d,
        actual?.version,
        clave,
      ),
    () => {
      onCerrar();
      return 'Índice guardado';
    },
  );
  return (
    <ModalFormulario
      titulo={`Índice ${serie}`}
      texto="Guardar"
      datos={/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo) ? r.data : undefined}
      ocupado={fijar.isPending}
      onCerrar={onCerrar}
      onEnviar={(d) => fijar.mutate(d)}
    >
      {!actual && (
        <Campo
          etiqueta="Mes"
          placeholder="AAAA-MM"
          valor={periodo}
          onCambio={setPeriodo}
        />
      )}
      <Campo
        etiqueta="Valor"
        placeholder="104,235"
        valor={valor}
        onCambio={setValor}
      />
      <Campo etiqueta="Fuente" valor={fuente} onCambio={setFuente} />
    </ModalFormulario>
  );
}
