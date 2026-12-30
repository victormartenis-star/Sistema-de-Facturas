'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  datosFiscalesFacturaSchema,
  hoyMadrid,
  TRATAMIENTOS_IVA,
  type DatosFiscalesFacturaInput,
  type FacturaFiscalDto,
  type LibroIvaQuery,
  type LibrosIvaDto,
} from '@erp/shared';
import { KpiCard } from '@/components/kpi-card';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  Modal,
  selectCls,
  TableSkeleton,
} from '@/components/ui';
import { fiscalApi } from '@/lib/api';
import {
  importeFiscal,
  periodoInicial,
  textoAviso,
  tiposDe,
  TRATAMIENTOS,
} from '@/lib/fiscal';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { Tabla } from '../liquidez/paneles';
import { AvisoError, celda, cifra, SelectorPeriodo, SinFilas } from './comunes';

const LIBROS: Record<NonNullable<LibroIvaQuery['libro']>, string> = {
  expedidas: 'Facturas expedidas',
  recibidas: 'Facturas recibidas',
  bienes_inversion: 'Bienes de inversión',
};

export function LibrosIva({
  periodos,
  usuarioId,
}: {
  periodos: readonly string[];
  usuarioId: string;
}) {
  const [periodo, setPeriodo] = useState(() =>
    periodoInicial(periodos, hoyMadrid()),
  );
  const [libro, setLibro] =
    useState<NonNullable<LibroIvaQuery['libro']>>('expedidas');
  const [factura, setFactura] = useState<string | null>(null);
  const { can } = usePermisos();
  const q = useQuery({
    queryKey: ['fiscal', 'libros', usuarioId, periodo, libro],
    queryFn: () => fiscalApi.libros({ periodo, libro }),
    retry: false,
  });
  const total =
    libro === 'expedidas'
      ? q.data?.totales.expedidas
      : q.data?.totales.recibidas;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className={labelCls}>Libro</span>
          <select
            className={`${selectCls} w-full`}
            value={libro}
            onChange={(e) => setLibro(e.target.value as typeof libro)}
          >
            {Object.entries(LIBROS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <SelectorPeriodo
          periodos={periodos}
          valor={periodo}
          cambiar={setPeriodo}
        />
      </div>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={5} />}
      {q.data && total && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <KpiCard
              etiqueta="Base"
              valor={importeFiscal(total.baseCentimos)}
              detalle={`${total.facturas} factura(s)`}
            />
            <KpiCard
              etiqueta="Cuota en factura"
              valor={importeFiscal(total.cuotaCentimos)}
            />
            <KpiCard
              etiqueta="Cuota autoliquidada"
              valor={importeFiscal(total.autoliquidadaCentimos)}
            />
          </div>
          <TablaFacturas
            nombre={LIBROS[libro]}
            facturas={q.data.anotaciones}
            editar={can('editar', 'contabilidad') ? setFactura : undefined}
          />
        </>
      )}
      {factura && (
        <DatosFactura
          id={factura}
          usuarioId={usuarioId}
          onCerrar={() => setFactura(null)}
        />
      )}
    </div>
  );
}

export function TablaFacturas({
  nombre,
  facturas,
  editar,
}: {
  nombre: string;
  facturas: LibrosIvaDto['anotaciones'];
  editar?: (id: string) => void;
}) {
  const columnas = [
    'Factura',
    'Fecha de IVA',
    'Tercero',
    'Tratamiento',
    'Tipos',
    'Base',
    'Cuota',
  ];
  return (
    <Tabla nombre={nombre} columnas={editar ? [...columnas, ''] : columnas}>
      {facturas.map((f) => (
        <tr key={f.facturaId}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {f.numero}
            {f.rectificativa && ' (rectificativa)'}
            {f.avisos.length > 0 && (
              <span className="block text-xs font-normal text-amber-800">
                {f.avisos.map(textoAviso).join(' · ')}
              </span>
            )}
          </th>
          <td className={`${celda} whitespace-nowrap`}>{f.fechaIva}</td>
          <td className={celda}>
            {f.nombre}
            <span className="block text-xs text-slate-500">
              {f.nif ?? 'Sin NIF'}
            </span>
          </td>
          <td className={celda}>
            {TRATAMIENTOS[f.tratamiento]}
            {f.bienInversion && ' · bien de inversión'}
          </td>
          <td className={`${celda} whitespace-nowrap`}>{tiposDe(f)}</td>
          <td className={cifra}>{importeFiscal(f.baseCentimos)}</td>
          <td className={cifra}>{importeFiscal(f.cuotaCentimos)}</td>
          {editar && (
            <td className={celda}>
              <button
                type="button"
                className={btnGhostCls}
                aria-label={`Datos fiscales de ${f.numero}`}
                onClick={() => editar(f.facturaId)}
              >
                Datos fiscales
              </button>
            </td>
          )}
        </tr>
      ))}
      {!facturas.length && (
        <SinFilas
          columnas={columnas.length + (editar ? 1 : 0)}
          texto="Sin facturas en este periodo."
        />
      )}
    </Tabla>
  );
}

function DatosFactura({
  id,
  usuarioId,
  onCerrar,
}: {
  id: string;
  usuarioId: string;
  onCerrar: () => void;
}) {
  const q = useQuery({
    queryKey: ['fiscal', 'factura', usuarioId, id],
    queryFn: () => fiscalApi.factura(id),
    retry: false,
  });
  return (
    <Modal open title="Datos fiscales de la factura" onClose={onCerrar}>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={2} />}
      {q.data && (
        <FormularioFactura
          key={q.data.version ?? 0}
          actual={q.data}
          onCerrar={onCerrar}
        />
      )}
    </Modal>
  );
}

function FormularioFactura({
  actual,
  onCerrar,
}: {
  actual: FacturaFiscalDto;
  onCerrar: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const [f, setF] = useState({
    tratamiento: actual.tratamiento,
    fechaOperacion: actual.fechaOperacion ?? '',
    fechaRegistro: actual.fechaRegistro ?? '',
    bienInversion: actual.bienInversion,
  });
  const compra = actual.clase === 'compra';
  const datos = datosFiscalesFacturaSchema.safeParse({
    ...f,
    fechaOperacion: f.fechaOperacion || null,
    fechaRegistro: f.fechaRegistro || null,
  });
  const refrescar = () => qc.invalidateQueries({ queryKey: ['fiscal'] });
  const guardar = useMutation({
    mutationFn: (d: DatosFiscalesFacturaInput) =>
      fiscalApi.guardarFactura(
        actual.facturaId,
        d,
        actual.version ?? undefined,
        claves.de([d, actual.version]),
      ),
    onSuccess: async () => {
      toast('Datos fiscales guardados');
      onCerrar();
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !guardar.isPending) guardar.mutate(datos.data);
      }}
    >
      <p className="text-slate-600">
        Factura {actual.numero}. Cuenta en el periodo del {actual.fechaIva}.
      </p>
      {actual.incoherencia && (
        <p role="status" className="text-amber-800">
          {actual.incoherencia}
        </p>
      )}
      <label className="block">
        <span className={labelCls}>Tratamiento</span>
        <select
          className={fieldCls}
          value={f.tratamiento}
          onChange={(e) =>
            setF({ ...f, tratamiento: e.target.value as typeof f.tratamiento })
          }
        >
          {TRATAMIENTOS_IVA.map((t) => (
            <option key={t} value={t}>
              {TRATAMIENTOS[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className={labelCls}>Fecha de operación (si es otra)</span>
        <input
          type="date"
          className={fieldCls}
          value={f.fechaOperacion}
          onChange={(e) => setF({ ...f, fechaOperacion: e.target.value })}
        />
      </label>
      {compra && (
        <>
          <label className="block">
            <span className={labelCls}>Fecha de registro (si es otra)</span>
            <input
              type="date"
              className={fieldCls}
              value={f.fechaRegistro}
              onChange={(e) => setF({ ...f, fechaRegistro: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={f.bienInversion}
              onChange={(e) => setF({ ...f, bienInversion: e.target.checked })}
            />
            Es un bien de inversión
          </label>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhostCls} onClick={onCerrar}>
          Cancelar
        </button>
        <button
          type="submit"
          className={`${btnPrimaryCls} disabled:opacity-50`}
          disabled={!datos.success || guardar.isPending}
        >
          Guardar datos fiscales
        </button>
      </div>
    </form>
  );
}
