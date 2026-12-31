'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  ISP_LEGEND,
  type InvoiceCreateInput,
  type InvoiceDto,
  type InvoiceKind,
  type InvoiceRectifyInput,
  type InvoiceStatus,
} from '@erp/shared';
import {
  ApiError,
  categoriesApi,
  controlAnaliticoApi,
  exportsApi,
  formatDate,
  formatEur,
  invoicesApi,
  projectsApi,
  reimputarCentrosFactura,
} from '@/lib/api';
import { useListadoPaginado } from '@/lib/use-listado-paginado';
import { AprobacionDocumento } from '@/components/aprobacion-documento';
import { usePermisos } from '@/lib/permisos';
import { textoDeError } from '@/lib/errores';
import {
  BarraFiltros,
  DataTable,
  FiltroEstado,
  FiltroObra,
  type ColumnaDef,
} from '@/components/data-table';
import { Autorizado } from '@/components/autorizado';
import { CotejoRecepciones } from '@/components/cotejo-recepciones';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useAvisarError, useToast } from '@/components/toast';
import { useClaveIntento } from '@/lib/clave-intento';
import { InvoiceFormModal } from '@/components/invoice-form-modal';
import { InvoiceRectifyModal } from '@/components/invoice-rectify-modal';
import { JustificacionSodDialog } from '@/components/justificacion-sod-dialog';
import { ReasonDialog } from '@/components/reason-dialog';
import { pideJustificacionSod } from '@/lib/api-error';
import { TrazabilidadFiscal } from '@/components/trazabilidad-fiscal';
import {
  IconCheck,
  IconPencil,
  IconPlus,
  IconReceipt,
  IconTrash,
  IconX,
} from '@/components/icons';
import {
  PageHeader,
  SearchInput,
  btnGhostCls,
  btnPrimaryCls,
} from '@/components/ui';

const STATUS_STYLES: Record<InvoiceStatus, string> = {
  borrador: 'bg-gray-200 text-gray-700',
  aprobada: 'bg-sky-100 text-sky-700',
  pagada: 'bg-emerald-100 text-emerald-700',
  rectificada: 'bg-amber-100 text-amber-700',
  anulada: 'bg-red-100 text-red-600',
};

function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {INVOICE_STATUS_LABELS[status]}
    </span>
  );
}

const errText = textoDeError;

function DetalleFactura({ inv, kind }: { inv: InvoiceDto; kind: InvoiceKind }) {
  const cotejable =
    kind === 'compra' && inv.lines.some((l) => l.purchaseOrderLineId);
  return (
    <div className="space-y-4">
      {cotejable && (
        <CotejoRecepciones
          key={inv.id}
          facturaId={inv.id}
          borrador={inv.status === 'borrador'}
        />
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold text-gray-600 uppercase">
            Líneas e imputación
          </p>
          <ul className="space-y-1">
            {inv.lines.map((l) => (
              <li
                key={l.id}
                className="flex items-baseline justify-between gap-3 text-sm"
              >
                <span>
                  {l.description}
                  {(l.projectCode || l.phaseCode) && (
                    <span className="ml-2 rounded bg-gray-200 px-1.5 py-0.5 font-mono text-[10px] text-gray-600">
                      {l.projectCode ?? ''}
                      {l.phaseCode ? ` · ${l.phaseCode}` : ''}
                    </span>
                  )}
                  {l.costCenterCode && (
                    <span
                      className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700"
                      title="Centro de coste"
                    >
                      CC {l.costCenterCode}
                    </span>
                  )}
                  {l.reparto?.map((r) => (
                    <span
                      key={r.costCenterId}
                      className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 font-mono text-[10px] text-violet-700"
                      title="Reparto multi-centro"
                    >
                      CC {r.costCenterCode} · {formatEur(r.importe)}
                    </span>
                  ))}
                </span>
                <span className="tabular-nums">
                  {formatEur(l.baseAmount)} + {l.vatPct} %
                </span>
              </li>
            ))}
          </ul>
          {inv.isp && (
            <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
              {ISP_LEGEND}
            </p>
          )}
        </div>
        <div>
          {kind === 'compra' && !cotejable && (
            <>
              <p className="mb-2 text-xs font-semibold text-gray-600 uppercase">
                Albaranes punteados
              </p>
              {inv.deliveryNotes.length === 0 ? (
                <p className="flex items-center gap-1.5 text-sm text-amber-700">
                  <IconX size={13} />
                  Sin albaranes: no se podrá aprobar
                </p>
              ) : (
                <ul className="space-y-1">
                  {inv.deliveryNotes.map((n) => (
                    <li
                      key={n.id}
                      className="flex items-center justify-between text-sm"
                    >
                      <span className="flex items-center gap-1.5">
                        <IconCheck size={13} className="text-emerald-700" />
                        {n.noteNumber}
                      </span>
                      <span className="tabular-nums">
                        {formatEur(n.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <p className="mt-3 text-xs text-gray-500">
            Vencimiento:{' '}
            {inv.dueDate ? formatDate(inv.dueDate) : 'según plazo del contacto'}
            {inv.retentionAmount > 0 && (
              <>
                {' · '}Garantía {inv.retentionPct} % (
                {formatEur(inv.retentionAmount)}) hasta{' '}
                {inv.retentionReleaseDate
                  ? formatDate(inv.retentionReleaseDate)
                  : '1 año tras emisión'}
              </>
            )}
          </p>
        </div>
      </div>
      {kind === 'compra' &&
        inv.status !== 'borrador' &&
        inv.status !== 'anulada' &&
        inv.lines.some((l) => !l.projectId) && <ReimputarCentros inv={inv} />}
      <TrazabilidadFiscal
        entityType="invoice"
        entityId={inv.id}
        fiscal={{
          estado: INVOICE_STATUS_LABELS[inv.status],
          rectificaA: inv.rectifiesInvoiceNumber ?? inv.rectifiesInvoiceId,
          motivo: inv.rectificationMotive,
          tipo: inv.rectificationType,
          facturaeReasonCode: inv.facturaeReasonCode,
          facturaeXsd: inv.facturaeXsdStatus,
        }}
      />
    </div>
  );
}

/** `"33,5"` → 33.5; vacío o inválido → null. */
function aNumero(texto: string): number | null {
  const t = texto.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

interface FraccionBorrador {
  centroId: string;
  pct: string;
}

/**
 * Reimputación del centro de coste de las líneas sin obra de una compra ya
 * aprobada (Fase 19), con reparto multi-centro por porcentaje (Fase 24): si
 * está contabilizada, la API anula el asiento y lo rehace con los centros
 * nuevos. Guarda de envío único, If-Match con la versión de la factura (solo
 * si es positiva) y errores RFC 7807.
 */
function ReimputarCentros({ inv }: { inv: InvoiceDto }) {
  const { can } = usePermisos();
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const [abierto, setAbierto] = useState(false);
  const [cambios, setCambios] = useState<Record<string, string>>({});
  const [repartos, setRepartos] = useState<Record<string, FraccionBorrador[]>>(
    {},
  );
  const [motivo, setMotivo] = useState('');
  const clave = useClaveIntento(abierto);
  const puede = can('editar', 'contabilidad');
  const centros = useQuery({
    queryKey: ['control-analitico', 'centros'],
    queryFn: controlAnaliticoApi.centros,
    enabled: abierto && puede,
    retry: false,
    staleTime: 60_000,
  });
  const reimputar = useMutation({
    mutationFn: () =>
      reimputarCentrosFactura(
        inv.id,
        {
          lineas: [
            ...Object.entries(cambios)
              .filter(([lineaId]) => !repartos[lineaId])
              .map(([lineaId, c]) => ({ lineaId, costCenterId: c || null })),
            ...Object.entries(repartos).map(([lineaId, fr]) => ({
              lineaId,
              reparto: fr.map((x) => ({
                costCenterId: x.centroId,
                pct: aNumero(x.pct),
              })),
            })),
          ],
          motivo: motivo.trim(),
        },
        inv.version,
        clave.actual(),
      ),
    onSuccess: (r) => {
      clave.renovar();
      toast(
        r.asientoId
          ? 'Centros reimputados: asiento anulado y rehecho'
          : 'Centros reimputados (se contabilizarán con la interfaz)',
      );
      setAbierto(false);
      setCambios({});
      setRepartos({});
      setMotivo('');
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (e) =>
      avisarError(e, () => qc.invalidateQueries({ queryKey: ['invoices'] })),
  });
  if (!puede) return null;
  if (!abierto) {
    return (
      <button
        type="button"
        className="text-xs font-medium text-indigo-700 hover:underline"
        onClick={() => setAbierto(true)}
      >
        Reimputar centros de coste
      </button>
    );
  }
  const activos = (centros.data ?? []).filter((c) => c.activo);
  return (
    <form
      className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (reimputar.isPending || !can('editar', 'contabilidad')) return;
        reimputar.mutate();
      }}
    >
      <p className="text-xs font-semibold text-gray-600 uppercase">
        Reimputar centros de coste (líneas sin obra)
      </p>
      {inv.lines
        .filter((l) => !l.projectId)
        .map((l) => {
          const fr = repartos[l.id];
          const setFr = (n: FraccionBorrador[] | null) =>
            setRepartos((r) => {
              const resto = { ...r };
              delete resto[l.id];
              return n ? { ...resto, [l.id]: n } : resto;
            });
          return (
            <div key={l.id} className="space-y-1 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {l.description} · {formatEur(l.baseAmount)}
                </span>
                <span className="flex items-center gap-2">
                  {!fr && (
                    <select
                      className="rounded-md border border-gray-300 px-2 py-1 text-sm"
                      aria-label={`Centro de ${l.description}`}
                      value={cambios[l.id] ?? l.costCenterId ?? ''}
                      onChange={(e) =>
                        setCambios((c) => ({ ...c, [l.id]: e.target.value }))
                      }
                    >
                      <option value="">Sin centro (el de la cuenta)</option>
                      {activos.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.codigo} · {c.nombre}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="text-xs text-violet-700 hover:underline"
                    onClick={() =>
                      setFr(
                        fr
                          ? null
                          : l.reparto?.length
                            ? l.reparto.map((r) => ({
                                centroId: r.costCenterId,
                                pct: String(r.pct ?? ''),
                              }))
                            : [
                                { centroId: '', pct: '' },
                                { centroId: '', pct: '' },
                              ],
                      )
                    }
                  >
                    {fr ? 'Centro único' : 'Repartir entre centros'}
                  </button>
                </span>
              </div>
              {fr && (
                <div className="space-y-1 rounded-md bg-white/70 p-2">
                  {fr.map((x, k) => (
                    <div key={k} className="flex flex-wrap items-center gap-2">
                      <select
                        className="rounded-md border border-gray-300 px-2 py-1 text-sm"
                        required
                        aria-label={`Centro ${k + 1}`}
                        value={x.centroId}
                        onChange={(e) =>
                          setFr(
                            fr.map((y, j) =>
                              j === k ? { ...y, centroId: e.target.value } : y,
                            ),
                          )
                        }
                      >
                        <option value="">Centro</option>
                        {activos.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.codigo} · {c.nombre}
                          </option>
                        ))}
                      </select>
                      <input
                        className="w-24 rounded-md border border-gray-300 px-2 py-1 text-sm"
                        inputMode="decimal"
                        placeholder="%"
                        required
                        aria-label={`Porcentaje ${k + 1}`}
                        value={x.pct}
                        onChange={(e) =>
                          setFr(
                            fr.map((y, j) =>
                              j === k ? { ...y, pct: e.target.value } : y,
                            ),
                          )
                        }
                      />
                      {fr.length > 2 && (
                        <button
                          type="button"
                          className="text-xs text-red-700 hover:underline"
                          onClick={() => setFr(fr.filter((_, j) => j !== k))}
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="text-xs text-gray-700 hover:underline"
                    disabled={fr.length >= 50}
                    onClick={() => setFr([...fr, { centroId: '', pct: '' }])}
                  >
                    Añadir centro
                  </button>
                  <span className="ml-3 text-xs text-gray-500">
                    Los porcentajes suman{' '}
                    {Math.round(
                      fr.reduce((t, y) => t + (aNumero(y.pct) ?? 0), 0) *
                        10_000,
                    ) / 10_000}{' '}
                    % (deben sumar 100; el resto al céntimo lo cuadra la API)
                  </span>
                </div>
              )}
            </div>
          );
        })}
      <input
        className="w-full rounded-md border border-gray-300 px-2 py-1 text-sm"
        placeholder="Motivo de la reimputación *"
        value={motivo}
        minLength={3}
        maxLength={240}
        required
        onChange={(e) => setMotivo(e.target.value)}
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className={btnGhostCls}
          onClick={() => setAbierto(false)}
        >
          Cancelar
        </button>
        <button
          type="submit"
          className={btnPrimaryCls}
          disabled={
            reimputar.isPending ||
            Object.keys(cambios).length + Object.keys(repartos).length === 0
          }
        >
          {reimputar.isPending ? 'Guardando…' : 'Reimputar'}
        </button>
      </div>
    </form>
  );
}

export default function FacturasPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const avisarError = useAvisarError();
  const { can } = usePermisos();
  const [kind, setKind] = useState<InvoiceKind>('compra');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InvoiceDto | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InvoiceDto | null>(null);
  const [cancelTarget, setCancelTarget] = useState<InvoiceDto | null>(null);
  const [rectifyTarget, setRectifyTarget] = useState<InvoiceDto | null>(null);
  const claveAlta = useClaveIntento(modalOpen);
  const claveRectif = useClaveIntento(rectifyTarget !== null);

  const listado = useListadoPaginado({
    clave: 'invoices',
    filtrosIniciales: { kind: 'compra', status: '', search: '', projectId: '' },
    camposConRetardo: ['search'],
    consulta: (p) => invoicesApi.listPaginado(p),
  });
  const { filtros, setFiltro } = listado;
  const projectsQuery = useQuery({
    queryKey: ['projects', '', ''],
    queryFn: () => projectsApi.list('', ''),
    staleTime: 5 * 60_000,
  });
  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: categoriesApi.list,
    staleTime: 5 * 60_000,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['delivery-notes'] });
    qc.invalidateQueries({ queryKey: ['economics'] });
  };

  const saveMutation = useMutation({
    mutationFn: (values: InvoiceCreateInput) =>
      editing
        ? invoicesApi.update(editing.id, values, editing.version)
        : invoicesApi.create(values, claveAlta.actual()),
    onSuccess: () => {
      claveAlta.renovar();
      toast(editing ? 'Factura actualizada' : 'Borrador de factura creado');
      invalidate();
      setModalOpen(false);
      setEditing(null);
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => invoicesApi.approve(id),
    onSuccess: () => {
      toast('Factura aprobada: vencimientos generados');
      invalidate();
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  /** Factura o vencimiento cuyo pago pide justificación (SoD). */
  const [porJustificar, setPorJustificar] = useState<string | null>(null);
  const payMutation = useMutation({
    mutationFn: (p: { id: string; justificacionSod?: string }) =>
      invoicesApi.markPaid(p.id, p.justificacionSod),
    onSuccess: () => {
      toast('Factura liquidada');
      setPorJustificar(null);
      invalidate();
    },
    onError: (e, p) =>
      pideJustificacionSod(e)
        ? setPorJustificar(p.id)
        : toast(errText(e), 'error'),
  });

  const cancelMutation = useMutation({
    mutationFn: ({ id, motivo }: { id: string; motivo: string }) =>
      invoicesApi.cancel(id, motivo),
    onSuccess: () => {
      toast('Factura anulada');
      invalidate();
      setCancelTarget(null);
    },
    onError: (e) => toast(errText(e), 'error'),
  });

  const rectifyMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: InvoiceRectifyInput }) =>
      invoicesApi.rectify(id, input, claveRectif.actual()),
    onSuccess: (rect) => {
      claveRectif.renovar();
      toast(
        `Rectificativa ${rect.invoiceNumber} creada en borrador: apruébala para aplicarla`,
      );
      invalidate();
      setRectifyTarget(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (inv: InvoiceDto) => invoicesApi.remove(inv.id, inv.version),
    onSuccess: () => {
      toast('Borrador eliminado');
      invalidate();
      setDeleteTarget(null);
    },
    onError: (e) => {
      avisarError(e, invalidate);
      setDeleteTarget(null);
    },
  });

  /** Refresca la factura en edición con su versión vigente. */
  const recargarEditing = async () => {
    if (!editing) return;
    const fresca = await invoicesApi.get(editing.id);
    saveMutation.reset();
    setEditing(fresca);
    invalidate();
  };

  const abrirNueva = () => {
    setEditing(null);
    saveMutation.reset();
    setModalOpen(true);
  };

  const columnas: ColumnaDef<InvoiceDto>[] = [
    {
      id: 'numero',
      cabecera: 'Número',
      celda: (inv) => (
        <>
          <span className="font-medium">{inv.invoiceNumber}</span>
          {inv.isp && (
            <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
              ISP
            </span>
          )}
          {inv.rectifiesInvoiceNumber && (
            <span
              className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700"
              title={inv.rectificationReason ?? undefined}
            >
              Rectifica a {inv.rectifiesInvoiceNumber}
            </span>
          )}
        </>
      ),
    },
    {
      id: 'contacto',
      cabecera: kind === 'compra' ? 'Proveedor' : 'Cliente',
      celda: (inv) => inv.contactName,
    },
    {
      id: 'emision',
      cabecera: 'Emisión',
      celda: (inv) => (
        <span className="text-gray-600">{formatDate(inv.issueDate)}</span>
      ),
    },
    {
      id: 'base',
      cabecera: 'Base',
      alineacion: 'derecha',
      ocultaEnMovil: true,
      celda: (inv) => formatEur(inv.baseAmount),
    },
    {
      id: 'total',
      cabecera: 'Total',
      alineacion: 'derecha',
      celda: (inv) => (
        <span className="font-medium">{formatEur(inv.totalAmount)}</span>
      ),
    },
    {
      id: 'retencion',
      cabecera: 'Retención',
      alineacion: 'derecha',
      ocultaEnMovil: true,
      celda: (inv) => (
        <span className="text-gray-600">
          {inv.retentionAmount > 0 ? formatEur(inv.retentionAmount) : '—'}
        </span>
      ),
    },
    {
      id: 'estado',
      cabecera: 'Estado',
      celda: (inv) => <InvoiceStatusBadge status={inv.status} />,
    },
  ];

  return (
    <div className="animate-fade-in-up">
      <PageHeader title="Facturas" count={listado.total}>
        <SearchInput
          value={filtros.search}
          onChange={(v) => setFiltro('search', v)}
          placeholder="Buscar por número o contacto…"
        />
        <button
          onClick={() =>
            exportsApi
              .download('facturas', { kind, status: filtros.status })
              .catch((e) => toast(errText(e), 'error'))
          }
          className={btnGhostCls}
        >
          Exportar CSV
        </button>
        <Autorizado accion="crear" recurso="factura">
          <button onClick={abrirNueva} className={btnPrimaryCls}>
            <IconPlus size={15} />
            Nueva factura
          </button>
        </Autorizado>
      </PageHeader>

      {/* Pestañas compra / venta */}
      <div className="mb-4 inline-flex rounded-lg border border-gray-200 bg-white p-1">
        {(['compra', 'venta'] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              setKind(k);
              setFiltro('kind', k);
              setExpanded(null);
            }}
            className={`rounded-md px-4 py-1.5 text-sm font-medium transition ${
              kind === k
                ? 'bg-amber-500 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {k === 'compra' ? 'Recibidas (compra)' : 'Emitidas (venta)'}
          </button>
        ))}
      </div>

      <BarraFiltros
        hayFiltros={listado.hayFiltros}
        onLimpiar={() => {
          listado.limpiarFiltros();
          setKind('compra');
        }}
      >
        <FiltroObra
          value={filtros.projectId}
          onChange={(v) => setFiltro('projectId', v)}
        />
        <FiltroEstado<InvoiceStatus>
          value={filtros.status as InvoiceStatus | ''}
          onChange={(v) => setFiltro('status', v)}
          estados={INVOICE_STATUSES}
          etiquetas={INVOICE_STATUS_LABELS}
        />
      </BarraFiltros>

      <DataTable
        etiqueta="Facturas"
        columnas={columnas}
        filas={listado.filas}
        idFila={(inv) => inv.id}
        cargando={listado.cargando}
        actualizando={listado.actualizando}
        error={listado.error}
        onReintentar={listado.reintentar}
        hayFiltros={listado.hayFiltros}
        paginacion={{
          page: listado.page,
          pageSize: listado.pageSize,
          total: listado.total,
          onPageChange: listado.setPage,
          onPageSizeChange: listado.setPageSize,
        }}
        vacio={{
          icono: <IconReceipt size={26} />,
          titulo:
            kind === 'compra'
              ? 'Todavía no hay facturas de compra'
              : 'Todavía no hay facturas de venta',
        }}
        vacioConFiltros={{
          titulo: 'Ninguna factura coincide con el filtro',
          onLimpiar: listado.limpiarFiltros,
        }}
        idExpandida={expanded}
        onExpandir={setExpanded}
        filaExpandida={(inv) => <DetalleFactura inv={inv} kind={kind} />}
        acciones={(inv) => (
          <>
            {inv.status === 'borrador' && (
              <>
                {kind === 'compra' &&
                  !inv.rectifiesInvoiceId &&
                  !inv.certSubcontrataId && (
                    <AprobacionDocumento
                      operacion="factura_compra"
                      entidadId={inv.id}
                    />
                  )}
                {can('cambiarEstado', 'factura') && (
                  <button
                    onClick={() => {
                      if (!can('cambiarEstado', 'factura')) return;
                      if (
                        kind === 'compra' &&
                        inv.lines.some((l) => l.purchaseOrderLineId)
                      )
                        setExpanded(inv.id);
                      else approveMutation.mutate(inv.id);
                    }}
                    className="rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                  >
                    {kind === 'compra' &&
                    inv.lines.some((l) => l.purchaseOrderLineId)
                      ? 'Revisar cotejo'
                      : 'Aprobar'}
                  </button>
                )}
                {can('editar', 'factura') && (
                  <button
                    onClick={() => {
                      setEditing(inv);
                      saveMutation.reset();
                      setModalOpen(true);
                    }}
                    title="Editar"
                    className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                  >
                    <IconPencil size={14} />
                  </button>
                )}
                {can('borrar', 'factura') && (
                  <button
                    onClick={() => setDeleteTarget(inv)}
                    title="Eliminar borrador"
                    className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <IconTrash size={14} />
                  </button>
                )}
              </>
            )}
            {inv.status === 'aprobada' && (
              <>
                {can('cambiarEstado', 'factura') && (
                  <button
                    onClick={() => payMutation.mutate({ id: inv.id })}
                    className="rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
                  >
                    {kind === 'compra' ? 'Pagar' : 'Cobrar'}
                  </button>
                )}
                {/* Una venta aprobada no se anula: se rectifica. */}
                {kind === 'compra' && can('anular', 'factura') && (
                  <button
                    onClick={() => setCancelTarget(inv)}
                    className="rounded-md px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50"
                  >
                    Anular
                  </button>
                )}
              </>
            )}
            {(inv.status === 'aprobada' || inv.status === 'pagada') &&
              inv.rectifiesInvoiceId === null &&
              can('rectificar', 'factura') && (
                <button
                  onClick={() => {
                    rectifyMutation.reset();
                    setRectifyTarget(inv);
                  }}
                  className="rounded-md px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
                >
                  Rectificar
                </button>
              )}
          </>
        )}
      />

      <InvoiceFormModal
        open={modalOpen}
        kind={kind}
        invoice={editing}
        projects={projectsQuery.data ?? []}
        categories={categoriesQuery.data ?? []}
        saving={saveMutation.isPending}
        error={(saveMutation.error as ApiError | null) ?? null}
        onSave={(values) => saveMutation.mutate(values)}
        onReload={editing ? recargarEditing : undefined}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`¿Eliminar el borrador "${deleteTarget?.invoiceNumber ?? ''}"?`}
        description="Se desvincularán sus albaranes."
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />
      <ReasonDialog
        open={cancelTarget !== null}
        title={`¿Anular la factura "${cancelTarget?.invoiceNumber ?? ''}"?`}
        description="Se liberarán sus albaranes y se eliminarán los vencimientos previstos. Queda anulada para conservar la trazabilidad."
        confirmLabel="Anular"
        required={cancelTarget?.status !== 'borrador'}
        loading={cancelMutation.isPending}
        onConfirm={(motivo) =>
          cancelTarget && cancelMutation.mutate({ id: cancelTarget.id, motivo })
        }
        onCancel={() => setCancelTarget(null)}
      />
      <JustificacionSodDialog
        open={porJustificar !== null}
        loading={payMutation.isPending}
        onConfirm={(justificacionSod) =>
          porJustificar &&
          payMutation.mutate({ id: porJustificar, justificacionSod })
        }
        onCancel={() => setPorJustificar(null)}
      />
      <InvoiceRectifyModal
        open={rectifyTarget !== null}
        invoice={rectifyTarget}
        saving={rectifyMutation.isPending}
        error={rectifyMutation.error ? errText(rectifyMutation.error) : null}
        onSave={(input) =>
          rectifyTarget &&
          rectifyMutation.mutate({ id: rectifyTarget.id, input })
        }
        onClose={() => setRectifyTarget(null)}
      />
    </div>
  );
}
