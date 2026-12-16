'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  CLAVES_RETENCION,
  MODELOS_RETENCION,
  retencionIrpfSchema,
  type ModeloRetencion,
  type RetencionIrpfDto,
  type RetencionIrpfInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
  TableSkeleton,
} from '@/components/ui';
import { contactsApi, fiscalApi } from '@/lib/api';
import { CLAVES, importeFiscal, MODELOS } from '@/lib/fiscal';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { importeOCero } from '@/lib/resultado';
import { Tabla } from '../liquidez/paneles';
import { AvisoError, celda, cifra, formCls, SinFilas } from './comunes';

export function Retenciones({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const gestiona = can('crear', 'contabilidad');
  const [claves] = useState(() => clavesPorPeticion());
  const [anular, setAnular] = useState<RetencionIrpfDto | null>(null);
  const q = useQuery({
    queryKey: ['fiscal', 'retenciones', usuarioId, ejercicio],
    queryFn: () => fiscalApi.retenciones(ejercicio),
    retry: false,
  });
  const refrescar = () => qc.invalidateQueries({ queryKey: ['fiscal'] });
  const anulacion = useMutation({
    mutationFn: ({ r, motivo }: { r: RetencionIrpfDto; motivo: string }) =>
      fiscalApi.anularRetencion(
        r.id,
        motivo,
        r.version,
        claves.de([r.id, r.version, motivo]),
      ),
    onSuccess: async () => {
      setAnular(null);
      toast('Retención anulada');
      await refrescar();
    },
    onError: (e) => {
      setAnular(null);
      avisar(e, refrescar);
    },
  });
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Registrar una retención no crea su asiento en la 4751 ni cambia el
        vencimiento de la factura. La conciliación muestra la diferencia.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Retenciones de IRPF"
          columnas={[
            'Referencia',
            'Modelo',
            'Fecha',
            'Perceptores',
            'Base',
            'Retención',
            'Estado',
            '',
          ]}
        >
          {q.data.retenciones.map((r) => (
            <tr key={r.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {r.referencia}
              </th>
              <td className={celda}>
                {r.modelo} · {CLAVES[r.clave] ?? r.clave}
              </td>
              <td className={`${celda} whitespace-nowrap`}>{r.fecha}</td>
              <td className={cifra}>{r.perceptores}</td>
              <td className={cifra}>{importeFiscal(r.baseCentimos)}</td>
              <td className={cifra}>{importeFiscal(r.retencionCentimos)}</td>
              <td className={celda}>
                {r.estado === 'activa'
                  ? 'Activa'
                  : `Anulada: ${r.motivoAnulacion}`}
              </td>
              <td className={celda}>
                {gestiona && r.estado === 'activa' && (
                  <button
                    type="button"
                    className={btnGhostCls}
                    disabled={anulacion.isPending}
                    onClick={() => setAnular(r)}
                  >
                    Anular
                  </button>
                )}
              </td>
            </tr>
          ))}
          {!q.data.retenciones.length && (
            <SinFilas columnas={8} texto="Sin retenciones en el ejercicio." />
          )}
        </Tabla>
      )}
      {gestiona && (
        <NuevaRetencion ejercicio={ejercicio} usuarioId={usuarioId} />
      )}
      {anular && (
        <DecisionModal
          titulo="Anular la retención"
          descripcion={`${anular.referencia}: ${importeFiscal(anular.retencionCentimos)}.`}
          pideMotivo
          ocupado={anulacion.isPending}
          onCerrar={() => setAnular(null)}
          onConfirmar={(motivo) =>
            anulacion.mutate({ r: anular, motivo: motivo ?? '' })
          }
        />
      )}
    </div>
  );
}

const VACIO = {
  clave: 'profesional',
  fecha: '',
  terceroId: '',
  facturaId: '',
  perceptores: '1',
  base: '',
  retencion: '',
  referencia: '',
};

function NuevaRetencion({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const [modelo, setModelo] = useState<ModeloRetencion>('111');
  const [f, setF] = useState(VACIO);
  const contactos = useQuery({
    queryKey: ['fiscal', 'contactos', usuarioId],
    queryFn: () => contactsApi.list('', ''),
    retry: false,
  });
  const recibidas = useQuery({
    queryKey: ['fiscal', 'libros', usuarioId, String(ejercicio), 'recibidas'],
    queryFn: () =>
      fiscalApi.libros({ periodo: String(ejercicio), libro: 'recibidas' }),
    enabled: f.terceroId !== '',
    retry: false,
  });
  const facturas = (recibidas.data?.anotaciones ?? []).filter(
    (x) => x.terceroId === f.terceroId,
  );
  const datos = retencionIrpfSchema.safeParse({
    modelo,
    clave: f.clave,
    fecha: f.fecha,
    terceroId: f.terceroId || null,
    facturaId: f.facturaId || null,
    perceptores: f.terceroId ? 1 : Number(f.perceptores),
    baseCentimos: importeOCero(f.base),
    retencionCentimos: importeOCero(f.retencion),
    referencia: f.referencia,
  });
  const refrescar = () => qc.invalidateQueries({ queryKey: ['fiscal'] });
  const crear = useMutation({
    mutationFn: (d: RetencionIrpfInput) =>
      fiscalApi.crearRetencion(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      setF({ ...VACIO, clave: f.clave });
      toast('Retención registrada');
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const campo = (k: keyof typeof VACIO) => ({
    className: fieldCls,
    value: f[k],
    onChange: (e: { target: { value: string } }) =>
      setF({ ...f, [k]: e.target.value }),
  });
  return (
    <form
      aria-label="Registrar retención"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !crear.isPending) crear.mutate(datos.data);
      }}
    >
      <h2 className="font-semibold">Registrar una retención</h2>
      <AvisoError error={contactos.error ?? recibidas.error} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          <span className={labelCls}>Modelo de la retención</span>
          <select
            className={fieldCls}
            value={modelo}
            onChange={(e) => {
              const m = e.target.value as ModeloRetencion;
              setModelo(m);
              setF({ ...f, clave: CLAVES_RETENCION[m][0] });
            }}
          >
            {MODELOS_RETENCION.map((m) => (
              <option key={m} value={m}>
                {MODELOS[m]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Clave</span>
          <select {...campo('clave')}>
            {CLAVES_RETENCION[modelo].map((c) => (
              <option key={c} value={c}>
                {CLAVES[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Fecha</span>
          <input type="date" {...campo('fecha')} />
        </label>
        <label>
          <span className={labelCls}>Perceptor</span>
          <select
            className={fieldCls}
            value={f.terceroId}
            onChange={(e) =>
              setF({ ...f, terceroId: e.target.value, facturaId: '' })
            }
          >
            <option value="">
              {f.clave === 'trabajo'
                ? 'Resumen de nómina, sin desglosar'
                : 'Selecciona un tercero'}
            </option>
            {contactos.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </select>
        </label>
        {f.terceroId ? (
          <label>
            <span className={labelCls}>Factura (opcional)</span>
            <select {...campo('facturaId')}>
              <option value="">Sin factura</option>
              {facturas.map((x) => (
                <option key={x.facturaId} value={x.facturaId}>
                  {x.numero} · {importeFiscal(x.baseCentimos)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            <span className={labelCls}>Número de perceptores</span>
            <input type="number" min={1} {...campo('perceptores')} />
          </label>
        )}
        <label>
          <span className={labelCls}>Base (€)</span>
          <input inputMode="decimal" {...campo('base')} />
        </label>
        <label>
          <span className={labelCls}>Retención (€)</span>
          <input inputMode="decimal" {...campo('retencion')} />
        </label>
        <label>
          <span className={labelCls}>Referencia</span>
          <input maxLength={240} {...campo('referencia')} />
        </label>
      </div>
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!datos.success || crear.isPending}
      >
        Registrar retención
      </button>
    </form>
  );
}
