'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  CANALES_EFACTURA,
  CANAL_EFACTURA_LABELS,
  ESTADOS_FACTURA_EMITIDA,
  ESTADO_EFACTURA_LABELS,
  ESTADO_REGISTRO_FISCAL_LABELS,
  RESULTADOS_RESPUESTA_FISCAL,
  SISTEMAS_FISCALES,
  SISTEMA_FISCAL_LABELS,
  puedeTransitarEFactura,
  puedeTransitarRegistro,
  type CanalEFactura,
  type EFacturaDto,
  type RegistroFiscalDto,
  type RegistroFiscalRespuestaInput,
  type SistemaFiscal,
} from '@erp/shared';
import {
  descargarEFacturaXml,
  facturacionElectronicaApi,
  formatEur,
  invoicesApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import { IconReceipt } from '@/components/icons';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  TableSkeleton,
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  selectCls,
} from '@/components/ui';

/**
 * Facturación electrónica (Fase 28): validación previa y emisión Facturae
 * con su envío y acuse, y libro de registros fiscales SII / VeriFactu con
 * huella encadenada, remisión, respuesta, reintento y subsanación. Los
 * permisos se comprueban antes de cada acción (la autoridad es la API); cada
 * acción lleva su `Idempotency-Key` y `If-Match` con la versión mostrada.
 */

type Respuesta = RegistroFiscalRespuestaInput['resultado'];

const corta = (h: string | null) => (h ? `${h.slice(0, 10)}…` : '—');

export default function FacturacionElectronicaPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const avisarError = useAvisarError();
  const { can } = usePermisos();
  const puede = can('crear', 'factura_electronica');

  const [invoiceId, setInvoiceId] = useState('');
  const [sistema, setSistema] = useState<SistemaFiscal>('verifactu');
  const [canal, setCanal] = useState<CanalEFactura>('face');
  const [refEnvio, setRefEnvio] = useState<Record<string, string>>({});
  const [motivo, setMotivo] = useState<Record<string, string>>({});
  const [respuesta, setRespuesta] = useState<Record<string, Respuesta>>({});
  const [descripcion, setDescripcion] = useState<Record<string, string>>({});
  // Una clave por intento: se renueva solo tras un éxito, así un reintento
  // del mismo intento (doble clic, red) lo deduplica la API.
  const clave = useRef(nuevoUuid());
  const renovar = () => {
    clave.current = nuevoUuid();
  };

  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['facturacion-electronica'] });

  const facturas = useQuery({
    queryKey: ['invoices', 'emitidas-fe'],
    queryFn: () => invoicesApi.list('', '', ''),
    staleTime: 60_000,
    select: (xs) =>
      xs.filter((f) =>
        (ESTADOS_FACTURA_EMITIDA as readonly string[]).includes(f.status),
      ),
  });
  const factura = facturas.data?.find((f) => f.id === invoiceId);
  const validacion = useQuery({
    queryKey: ['facturacion-electronica', 'validacion', invoiceId],
    queryFn: () => facturacionElectronicaApi.validar(invoiceId),
    enabled: Boolean(invoiceId) && factura?.kind === 'venta',
  });
  const efacturas = useQuery({
    queryKey: ['facturacion-electronica', 'efacturas', invoiceId],
    queryFn: () =>
      facturacionElectronicaApi.efacturas({
        invoiceId: invoiceId || undefined,
      }),
  });
  const registros = useQuery({
    queryKey: ['facturacion-electronica', 'registros', invoiceId],
    queryFn: () =>
      facturacionElectronicaApi.registros({
        invoiceId: invoiceId || undefined,
      }),
  });
  const cadena = useQuery({
    queryKey: ['facturacion-electronica', 'cadena'],
    queryFn: () => facturacionElectronicaApi.verificar(),
    enabled: puede,
  });

  const ok = (msg: string) => () => {
    renovar();
    refrescar();
    toast(msg);
  };
  const fallo = (err: unknown) => avisarError(err, refrescar);

  const generar = useMutation({
    mutationFn: () =>
      facturacionElectronicaApi.generar(invoiceId, clave.current),
    onSuccess: (e) => {
      ok(
        e.reutilizada
          ? 'La factura ya tenía una e-factura viva'
          : `E-factura generada (emisión ${e.numeroEmision})`,
      )();
    },
    onError: fallo,
  });
  const enviar = useMutation({
    mutationFn: (e: EFacturaDto) =>
      facturacionElectronicaApi.enviar(
        e.id,
        { canal, referencia: (refEnvio[e.id] ?? '').trim() },
        e.version,
        clave.current,
      ),
    onSuccess: ok('Envío registrado'),
    onError: fallo,
  });
  const acuse = useMutation({
    mutationFn: (a: { e: EFacturaDto; resultado: 'aceptada' | 'rechazada' }) =>
      facturacionElectronicaApi.acuse(
        a.e.id,
        {
          resultado: a.resultado,
          motivo: (motivo[a.e.id] ?? '').trim() || undefined,
        },
        a.e.version,
        clave.current,
      ),
    onSuccess: ok('Acuse registrado'),
    onError: fallo,
  });
  const anular = useMutation({
    mutationFn: (e: EFacturaDto) =>
      facturacionElectronicaApi.anular(
        e.id,
        { motivo: (motivo[e.id] ?? '').trim() },
        e.version,
        clave.current,
      ),
    onSuccess: ok('E-factura anulada'),
    onError: fallo,
  });
  const registrar = useMutation({
    mutationFn: () =>
      facturacionElectronicaApi.registrar(
        { invoiceId, sistema },
        clave.current,
      ),
    onSuccess: ok('Registro fiscal creado'),
    onError: fallo,
  });
  const remitir = useMutation({
    mutationFn: (r: RegistroFiscalDto) =>
      facturacionElectronicaApi.remitir(r.id, r.version, clave.current),
    onSuccess: ok('Registro remitido'),
    onError: fallo,
  });
  const responder = useMutation({
    mutationFn: (r: RegistroFiscalDto) =>
      facturacionElectronicaApi.respuesta(
        r.id,
        {
          resultado: respuesta[r.id] ?? 'aceptado',
          descripcion: (descripcion[r.id] ?? '').trim() || undefined,
        },
        r.version,
        clave.current,
      ),
    onSuccess: ok('Respuesta registrada'),
    onError: fallo,
  });
  const subsanar = useMutation({
    mutationFn: (r: RegistroFiscalDto) =>
      facturacionElectronicaApi.subsanar(r.id, r.version, clave.current),
    onSuccess: ok('Subsanación encadenada'),
    onError: fallo,
  });

  const ocupado =
    generar.isPending ||
    enviar.isPending ||
    acuse.isPending ||
    anular.isPending ||
    registrar.isPending ||
    remitir.isPending ||
    responder.isPending ||
    subsanar.isPending;

  /** Guardia común: permiso y un solo envío en vuelo. */
  const lanzar = (fn: () => void) => {
    if (!puede || ocupado) return;
    fn();
  };

  const v = validacion.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Facturación electrónica · SII / VeriFactu"
        subtitle="Facturae validada antes de emitir, envío y acuse; registro fiscal con huella encadenada, remisión, respuesta y subsanación."
      />
      <Link href="/facturas" className="text-sm text-blue-700 hover:underline">
        ← Facturas
      </Link>

      {puede && (
        <section className="rounded-lg border border-gray-200 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">Cadena VeriFactu</h2>
            {cadena.isError ? (
              <ErrorBanner message={(cadena.error as Error).message} />
            ) : !cadena.data ? (
              <span className="text-gray-500">Verificando…</span>
            ) : cadena.data.integra ? (
              <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                Íntegra · {cadena.data.registros} registros · última{' '}
                {corta(cadena.data.ultimaHuella || null)}
              </span>
            ) : (
              <span className="rounded bg-red-50 px-2 py-0.5 text-red-700">
                Rota en el registro {cadena.data.rotoEn?.secuencia} (
                {cadena.data.rotoEn?.motivo})
              </span>
            )}
            <button
              className={btnGhostCls}
              onClick={() => void cadena.refetch()}
              disabled={cadena.isFetching}
            >
              Recalcular
            </button>
          </div>
        </section>
      )}

      <section className="rounded-lg border border-gray-200 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-gray-500">
              Factura emitida o recibida
            </span>
            <select
              className={selectCls}
              value={invoiceId}
              onChange={(ev) => setInvoiceId(ev.target.value)}
            >
              <option value="">Todas / selecciona una factura…</option>
              {(facturas.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.kind === 'venta' ? 'Emitida' : 'Recibida'} ·{' '}
                  {f.invoiceNumber} · {f.contactName ?? ''} ·{' '}
                  {formatEur(f.totalAmount)}
                </option>
              ))}
            </select>
          </label>
          {factura && puede && (
            <>
              {factura.kind === 'venta' && (
                <button
                  className={btnPrimaryCls}
                  disabled={ocupado || v?.valida === false}
                  onClick={() => lanzar(() => generar.mutate())}
                >
                  Generar e-factura
                </button>
              )}
              <select
                className={selectCls}
                value={sistema}
                onChange={(ev) => setSistema(ev.target.value as SistemaFiscal)}
              >
                {SISTEMAS_FISCALES.map((s) => (
                  <option key={s} value={s}>
                    {SISTEMA_FISCAL_LABELS[s]}
                  </option>
                ))}
              </select>
              <button
                className={btnGhostCls}
                disabled={ocupado}
                onClick={() => lanzar(() => registrar.mutate())}
              >
                Registrar en {SISTEMA_FISCAL_LABELS[sistema]}
              </button>
            </>
          )}
        </div>

        {factura?.kind === 'venta' &&
          (validacion.isError ? (
            <div className="mt-3">
              <ErrorBanner message={(validacion.error as Error).message} />
            </div>
          ) : v ? (
            <div className="mt-3 space-y-1 text-sm">
              <p className={v.valida ? 'text-emerald-700' : 'text-red-700'}>
                {v.valida
                  ? 'Validación previa correcta'
                  : 'La factura no supera la validación previa'}{' '}
                · base {formatEur(v.calculado.base)} · cuota{' '}
                {formatEur(v.calculado.cuota)} · total{' '}
                {formatEur(v.calculado.total)}
              </p>
              {v.errores.map((e) => (
                <p key={e.codigo + e.mensaje} className="text-xs text-red-700">
                  {e.mensaje}
                </p>
              ))}
              {v.avisos.map((a) => (
                <p
                  key={a.codigo + a.mensaje}
                  className="text-xs text-amber-700"
                >
                  {a.mensaje}
                </p>
              ))}
            </div>
          ) : null)}
      </section>

      <section>
        <div className="mb-2 flex items-center gap-3">
          <h2 className="text-sm font-semibold">E-facturas</h2>
          <select
            className={selectCls}
            value={canal}
            onChange={(ev) => setCanal(ev.target.value as CanalEFactura)}
          >
            {CANALES_EFACTURA.map((c) => (
              <option key={c} value={c}>
                Canal de envío: {CANAL_EFACTURA_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        {efacturas.isError ? (
          <ErrorBanner message={(efacturas.error as Error).message} />
        ) : !efacturas.data ? (
          <TableSkeleton rows={3} />
        ) : efacturas.data.length === 0 ? (
          <EmptyState
            icon={<IconReceipt size={20} />}
            title="Sin e-facturas emitidas"
          />
        ) : (
          <ul className="space-y-2">
            {efacturas.data.map((e) => (
              <li
                key={e.id}
                className="rounded-lg border border-gray-200 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {e.invoiceNumber} · emisión {e.numeroEmision}
                  </span>
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">
                    {ESTADO_EFACTURA_LABELS[e.estado]}
                  </span>
                  <span className="text-xs text-gray-500">
                    SHA-256 {corta(e.xmlSha256)} ·{' '}
                    {e.firmada ? 'firmada' : 'sin firma'}
                    {e.canal
                      ? ` · ${CANAL_EFACTURA_LABELS[e.canal]} ${e.referenciaEnvio}`
                      : ''}
                    {e.motivo ? ` · ${e.motivo}` : ''}
                  </span>
                  <button
                    className={btnGhostCls}
                    onClick={() =>
                      void descargarEFacturaXml(e.id).catch((err) =>
                        avisarError(err),
                      )
                    }
                  >
                    XML
                  </button>
                </div>
                {puede && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {puedeTransitarEFactura(e.estado, 'enviada') && (
                      <>
                        <input
                          className={fieldCls}
                          placeholder="Referencia del envío"
                          value={refEnvio[e.id] ?? ''}
                          onChange={(ev) =>
                            setRefEnvio((m) => ({
                              ...m,
                              [e.id]: ev.target.value,
                            }))
                          }
                        />
                        <button
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() =>
                            lanzar(() => {
                              if (!(refEnvio[e.id] ?? '').trim()) {
                                toast('Indica la referencia del envío');
                                return;
                              }
                              enviar.mutate(e);
                            })
                          }
                        >
                          Marcar enviada
                        </button>
                      </>
                    )}
                    {(puedeTransitarEFactura(e.estado, 'rechazada') ||
                      puedeTransitarEFactura(e.estado, 'anulada')) && (
                      <input
                        className={fieldCls}
                        placeholder="Motivo (rechazo o anulación)"
                        value={motivo[e.id] ?? ''}
                        onChange={(ev) =>
                          setMotivo((m) => ({ ...m, [e.id]: ev.target.value }))
                        }
                      />
                    )}
                    {puedeTransitarEFactura(e.estado, 'aceptada') && (
                      <>
                        <button
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() =>
                            lanzar(() =>
                              acuse.mutate({ e, resultado: 'aceptada' }),
                            )
                          }
                        >
                          Acuse: aceptada
                        </button>
                        <button
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() =>
                            lanzar(() => {
                              if (!(motivo[e.id] ?? '').trim()) {
                                toast('El rechazo exige motivo');
                                return;
                              }
                              acuse.mutate({ e, resultado: 'rechazada' });
                            })
                          }
                        >
                          Acuse: rechazada
                        </button>
                      </>
                    )}
                    {puedeTransitarEFactura(e.estado, 'anulada') && (
                      <button
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() =>
                          lanzar(() => {
                            if ((motivo[e.id] ?? '').trim().length < 5) {
                              toast(
                                'Indica un motivo de anulación (mín. 5 caracteres)',
                              );
                              return;
                            }
                            anular.mutate(e);
                          })
                        }
                      >
                        Anular
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">Registros fiscales</h2>
        {registros.isError ? (
          <ErrorBanner message={(registros.error as Error).message} />
        ) : !registros.data ? (
          <TableSkeleton rows={3} />
        ) : registros.data.length === 0 ? (
          <EmptyState
            icon={<IconReceipt size={20} />}
            title="Sin registros SII / VeriFactu"
          />
        ) : (
          <ul className="space-y-2">
            {registros.data.map((r) => (
              <li
                key={r.id}
                className="rounded-lg border border-gray-200 p-3 text-sm"
              >
                <p className="font-medium">
                  {SISTEMA_FISCAL_LABELS[r.sistema]} #{r.secuencia} ·{' '}
                  {r.invoiceNumber} · {r.tipoFactura}
                  {r.tipoRegistro === 'subsanacion'
                    ? ' · subsanación'
                    : ''} · {ESTADO_REGISTRO_FISCAL_LABELS[r.estado]} ·{' '}
                  {r.intentos} intento(s)
                </p>
                <p className="text-xs text-gray-600">
                  {r.nifEmisor} → {r.nifContraparte ?? '—'} · base{' '}
                  {formatEur(r.base)} · cuota {formatEur(r.cuota)} · huella{' '}
                  {corta(r.huella)} · anterior {corta(r.huellaAnterior)}
                </p>
                {r.descripcionRespuesta && (
                  <p className="text-xs text-amber-700">
                    {r.codigoRespuesta ? `${r.codigoRespuesta}: ` : ''}
                    {r.descripcionRespuesta}
                  </p>
                )}
                {puede && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {puedeTransitarRegistro(r.estado, 'remitido') && (
                      <button
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() => lanzar(() => remitir.mutate(r))}
                      >
                        {r.estado === 'error_envio'
                          ? 'Reintentar remisión'
                          : 'Remitir'}
                      </button>
                    )}
                    {r.estado === 'remitido' && (
                      <>
                        <select
                          className={selectCls}
                          value={respuesta[r.id] ?? 'aceptado'}
                          onChange={(ev) =>
                            setRespuesta((m) => ({
                              ...m,
                              [r.id]: ev.target.value as Respuesta,
                            }))
                          }
                        >
                          {RESULTADOS_RESPUESTA_FISCAL.map((x) => (
                            <option key={x} value={x}>
                              {ESTADO_REGISTRO_FISCAL_LABELS[x]}
                            </option>
                          ))}
                        </select>
                        <input
                          className={fieldCls}
                          placeholder="Descripción de la respuesta"
                          value={descripcion[r.id] ?? ''}
                          onChange={(ev) =>
                            setDescripcion((m) => ({
                              ...m,
                              [r.id]: ev.target.value,
                            }))
                          }
                        />
                        <button
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() =>
                            lanzar(() => {
                              if (
                                (respuesta[r.id] ?? 'aceptado') !==
                                  'aceptado' &&
                                !(descripcion[r.id] ?? '').trim()
                              ) {
                                toast('Esa respuesta exige descripción');
                                return;
                              }
                              responder.mutate(r);
                            })
                          }
                        >
                          Registrar respuesta
                        </button>
                      </>
                    )}
                    {puedeTransitarRegistro(r.estado, 'subsanado') && (
                      <button
                        className={btnGhostCls}
                        disabled={ocupado}
                        onClick={() => lanzar(() => subsanar.mutate(r))}
                      >
                        Subsanar
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
