'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  polizaSeguroSchema,
  type PolizaSeguroDto,
  type PolizaSeguroInput,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { formatDate, invoicesApi, resultadoApi } from '@/lib/api';
import { eurosATextoCentimos, eurosCentimos } from '@/lib/importes';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';

const VACIA = {
  facturaId: '',
  numero: '',
  descripcion: '',
  prima: '',
  desde: '',
  hasta: '',
};

/** Pólizas de seguro cuya prima se reparte por días entre los meses. */
export function SegurosDevengo() {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const gestiona = can('crear', 'devengo_cierre');
  const [claves] = useState(() => clavesPorPeticion());
  const [alta, setAlta] = useState(false);
  const [f, setF] = useState(VACIA);
  const [anulando, setAnulando] = useState<PolizaSeguroDto | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: ['cierre'] });
  const polizas = useQuery({
    queryKey: ['cierre', 'polizas-seguro'],
    queryFn: resultadoApi.polizas,
    retry: false,
  });
  const facturas = useQuery({
    queryKey: ['cierre', 'facturas-seguro'],
    queryFn: () => invoicesApi.list('compra', '', ''),
    enabled: alta && gestiona,
    retry: false,
  });
  const { prima, ...campos } = f;
  const datos = polizaSeguroSchema.safeParse({
    ...campos,
    primaCentimos: eurosATextoCentimos(prima),
  });
  const crear = useMutation({
    mutationFn: (d: PolizaSeguroInput) =>
      resultadoApi.crearPoliza(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      setAlta(false);
      setF(VACIA);
      toast('Póliza de seguro registrada');
      await refrescar();
    },
    onError: (e) => avisar(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: ({ p, motivo }: { p: PolizaSeguroDto; motivo: string }) =>
      resultadoApi.anularPoliza(
        p.id,
        motivo,
        p.version,
        claves.de([p.id, p.version, motivo]),
      ),
    onSuccess: async () => {
      setAnulando(null);
      toast('Póliza de seguro anulada');
      await refrescar();
    },
    onError: (e) => {
      setAnulando(null);
      avisar(e, refrescar);
    },
  });
  const error = polizas.error ?? facturas.error;
  const campo = (
    clave: keyof typeof VACIA,
    etiqueta: string,
    type: 'text' | 'date' = 'text',
  ) => (
    <label>
      <span className={labelCls}>{etiqueta}</span>
      <input
        type={type}
        className={fieldCls}
        value={f[clave]}
        onChange={(e) => setF({ ...f, [clave]: e.target.value })}
      />
    </label>
  );
  return (
    <div
      role="group"
      aria-label="Pólizas de seguro"
      className="space-y-2 rounded border border-gray-200 p-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Pólizas de seguro</h3>
        {gestiona && !alta && (
          <button
            type="button"
            className={btnGhostCls}
            onClick={() => setAlta(true)}
          >
            Registrar póliza
          </button>
        )}
      </div>
      {error && <ErrorBanner message={error.message} />}
      {polizas.data?.map((p) => (
        <p key={p.id} className="flex flex-wrap items-center gap-2">
          <span>
            {p.numero} · {p.descripcion} · {formatDate(p.desde)} –{' '}
            {formatDate(p.hasta)} ·{' '}
            <span className="font-mono">{eurosCentimos(p.primaCentimos)}</span>
            {p.estado === 'anulada' && ` · anulada: ${p.motivoAnulacion ?? ''}`}
          </span>
          {gestiona && p.estado === 'activa' && (
            <button
              type="button"
              className="text-xs text-red-700 hover:underline"
              disabled={anular.isPending}
              onClick={() => setAnulando(p)}
            >
              Anular póliza {p.numero}
            </button>
          )}
        </p>
      ))}
      {polizas.data?.length === 0 && (
        <p className="text-gray-500">No hay pólizas de seguro registradas.</p>
      )}
      {gestiona && alta && (
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (datos.success && !crear.isPending) crear.mutate(datos.data);
          }}
        >
          <label>
            <span className={labelCls}>Factura de la prima</span>
            <select
              className={fieldCls}
              value={f.facturaId}
              onChange={(e) => setF({ ...f, facturaId: e.target.value })}
            >
              <option value="">Selecciona una factura contabilizada</option>
              {facturas.data?.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.invoiceNumber} · {x.issueDate}
                </option>
              ))}
            </select>
          </label>
          {campo('numero', 'Número de póliza')}
          {campo('descripcion', 'Cobertura')}
          {campo('prima', 'Prima contabilizada como gasto (€)')}
          {campo('desde', 'Vigente desde', 'date')}
          {campo('hasta', 'Vigente hasta', 'date')}
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              className={`${btnPrimaryCls} disabled:opacity-50`}
              disabled={!datos.success || crear.isPending}
            >
              Guardar póliza
            </button>
            <button
              type="button"
              className={btnGhostCls}
              onClick={() => setAlta(false)}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
      {anulando && (
        <DecisionModal
          titulo={`Anular la póliza ${anulando.numero}`}
          descripcion="Deja de generar devengos nuevos."
          pideMotivo
          ocupado={anular.isPending}
          onCerrar={() => setAnulando(null)}
          onConfirmar={(motivo) =>
            motivo && anular.mutate({ p: anulando, motivo })
          }
        />
      )}
    </div>
  );
}
