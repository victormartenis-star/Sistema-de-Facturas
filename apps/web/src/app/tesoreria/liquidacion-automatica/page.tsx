'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  HORIZONTE_MAX_LIQ_AUTO,
  PAYMENT_INSTRUMENTS,
  hoyMadrid,
  type PaymentInstrument,
  type ReglaLiquidacionAutoCreateInput,
  type ReglaLiquidacionAutoDto,
} from '@erp/shared';
import { formatEur, liquidacionAutomaticaApi, treasuryApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import { IconWallet } from '@/components/icons';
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
 * Cobros y pagos automatizados (Fase 28): reglas explícitas (dirección,
 * medio, cuenta, horizonte, importe máximo y obra), simulación sin efectos
 * y ejecución idempotente en una fecha (una por regla y día, período
 * abierto, sin sobrepagos ni duplicados). Permisos comprobados antes de
 * cada acción; la autoridad es la API.
 */

const VACIA: ReglaLiquidacionAutoCreateInput = {
  nombre: '',
  direccion: 'cobro',
  bankAccountId: '',
  horizonteDias: 0,
};

export default function LiquidacionAutomaticaPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const avisarError = useAvisarError();
  const { can } = usePermisos();
  const puedeReglas = can('crear', 'regla_liquidacion');
  const puedeEjecutar = can('crear', 'liquidacion_automatica');

  const [nueva, setNueva] = useState<ReglaLiquidacionAutoCreateInput>(VACIA);
  const [importeMax, setImporteMax] = useState('');
  const [fecha, setFecha] = useState(hoyMadrid());
  const [simulando, setSimulando] = useState<string | null>(null);
  const clave = useRef(nuevoUuid());
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['liquidacion-automatica'] });

  const reglas = useQuery({
    queryKey: ['liquidacion-automatica', 'reglas'],
    queryFn: () => liquidacionAutomaticaApi.reglas(),
    enabled: puedeEjecutar,
  });
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', true],
    queryFn: () => treasuryApi.listBankAccounts(true),
    enabled: puedeReglas,
  });
  const ejecuciones = useQuery({
    queryKey: ['liquidacion-automatica', 'ejecuciones'],
    queryFn: () => liquidacionAutomaticaApi.ejecuciones(),
    enabled: puedeEjecutar,
  });
  const simulacion = useQuery({
    queryKey: ['liquidacion-automatica', 'simulacion', simulando, fecha],
    queryFn: () => liquidacionAutomaticaApi.simular(simulando!, fecha),
    enabled: Boolean(simulando) && Boolean(fecha) && puedeEjecutar,
  });

  const exito = (msg: string) => {
    clave.current = nuevoUuid();
    refrescar();
    toast(msg);
  };
  const fallo = (err: unknown) => avisarError(err, refrescar);

  const crear = useMutation({
    mutationFn: (input: ReglaLiquidacionAutoCreateInput) =>
      liquidacionAutomaticaApi.crearRegla(input, clave.current),
    onSuccess: () => {
      setNueva(VACIA);
      setImporteMax('');
      exito('Regla creada');
    },
    onError: fallo,
  });
  const alternar = useMutation({
    mutationFn: (r: ReglaLiquidacionAutoDto) =>
      liquidacionAutomaticaApi.actualizarRegla(
        r.id,
        { activa: !r.activa },
        r.version,
      ),
    onSuccess: (r) => exito(r.activa ? 'Regla activada' : 'Regla desactivada'),
    onError: fallo,
  });
  const ejecutar = useMutation({
    mutationFn: (r: ReglaLiquidacionAutoDto) =>
      liquidacionAutomaticaApi.ejecutar(r.id, fecha, r.version, clave.current),
    onSuccess: (e) => {
      setSimulando(null);
      exito(
        `Ejecución ${e.estado === 'completada' ? 'completada' : 'con omisiones'}: ${e.liquidadas} liquidadas por ${formatEur(e.importeTotal)}`,
      );
    },
    onError: fallo,
  });
  const ocupado = crear.isPending || alternar.isPending || ejecutar.isPending;

  const guardarRegla = () => {
    if (!puedeReglas || ocupado) return;
    if (!nueva.nombre.trim() || !nueva.bankAccountId) {
      toast('Indica nombre y cuenta bancaria');
      return;
    }
    const max = importeMax.trim() ? Number(importeMax) : null;
    if (max !== null && !(max > 0)) {
      toast('El importe máximo debe ser positivo');
      return;
    }
    crear.mutate({ ...nueva, importeMaximo: max });
  };
  const lanzarEjecucion = (r: ReglaLiquidacionAutoDto) => {
    if (!puedeEjecutar || ocupado) return;
    if (!fecha || fecha > hoyMadrid()) {
      toast('La fecha de ejecución no puede ser futura');
      return;
    }
    ejecutar.mutate(r);
  };

  const s = simulacion.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cobros y pagos automáticos"
        subtitle="Liquidación de vencimientos por reglas explícitas: simula, ejecuta una vez por día y revisa lo omitido."
      />
      <Link href="/tesoreria" className="text-sm text-blue-700 hover:underline">
        ← Tesorería
      </Link>

      {!puedeEjecutar ? (
        <EmptyState
          icon={<IconWallet size={20} />}
          title="Tu rol no puede consultar ni ejecutar liquidaciones automáticas"
        />
      ) : (
        <>
          {puedeReglas && (
            <section className="rounded-lg border border-gray-200 p-4">
              <h2 className="mb-3 text-sm font-semibold">Nueva regla</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  className={fieldCls}
                  placeholder="Nombre"
                  value={nueva.nombre}
                  onChange={(ev) =>
                    setNueva({ ...nueva, nombre: ev.target.value })
                  }
                />
                <select
                  className={selectCls}
                  value={nueva.direccion}
                  onChange={(ev) =>
                    setNueva({
                      ...nueva,
                      direccion: ev.target.value as 'cobro' | 'pago',
                    })
                  }
                >
                  <option value="cobro">Cobros</option>
                  <option value="pago">Pagos</option>
                </select>
                <select
                  className={selectCls}
                  value={nueva.bankAccountId}
                  onChange={(ev) =>
                    setNueva({ ...nueva, bankAccountId: ev.target.value })
                  }
                >
                  <option value="">Cuenta bancaria…</option>
                  {(cuentas.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  className={selectCls}
                  value={nueva.paymentInstrument ?? ''}
                  onChange={(ev) =>
                    setNueva({
                      ...nueva,
                      paymentInstrument:
                        (ev.target.value as PaymentInstrument) || null,
                    })
                  }
                >
                  <option value="">Cualquier medio</option>
                  {PAYMENT_INSTRUMENTS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <label className="text-sm">
                  <span className="mb-1 block text-xs text-gray-500">
                    Horizonte en días (máx. {HORIZONTE_MAX_LIQ_AUTO})
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={HORIZONTE_MAX_LIQ_AUTO}
                    className={fieldCls}
                    value={nueva.horizonteDias ?? 0}
                    onChange={(ev) =>
                      setNueva({
                        ...nueva,
                        horizonteDias: Math.max(
                          0,
                          Math.min(
                            HORIZONTE_MAX_LIQ_AUTO,
                            Number(ev.target.value) || 0,
                          ),
                        ),
                      })
                    }
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-xs text-gray-500">
                    Importe máximo por vencimiento (vacío = sin límite)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    className={fieldCls}
                    value={importeMax}
                    onChange={(ev) => setImporteMax(ev.target.value)}
                  />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(nueva.incluirRetenciones)}
                    onChange={(ev) =>
                      setNueva({
                        ...nueva,
                        incluirRetenciones: ev.target.checked,
                      })
                    }
                  />
                  Incluir retenciones en garantía
                </label>
                <button
                  className={btnPrimaryCls}
                  disabled={ocupado}
                  onClick={guardarRegla}
                >
                  Crear regla
                </button>
              </div>
            </section>
          )}

          <section>
            <div className="mb-2 flex items-end gap-3">
              <h2 className="text-sm font-semibold">Reglas</h2>
              <label className="text-sm">
                <span className="mb-1 block text-xs text-gray-500">
                  Fecha de ejecución
                </span>
                <input
                  type="date"
                  className={fieldCls}
                  value={fecha}
                  max={hoyMadrid()}
                  onChange={(ev) => setFecha(ev.target.value)}
                />
              </label>
            </div>
            {reglas.isError ? (
              <ErrorBanner message={(reglas.error as Error).message} />
            ) : !reglas.data ? (
              <TableSkeleton rows={3} />
            ) : reglas.data.length === 0 ? (
              <EmptyState icon={<IconWallet size={20} />} title="Sin reglas" />
            ) : (
              <ul className="space-y-2">
                {reglas.data.map((r) => (
                  <li
                    key={r.id}
                    className="rounded-lg border border-gray-200 p-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.nombre}</span>
                      <span className="text-xs text-gray-600">
                        {r.direccion === 'cobro' ? 'Cobros' : 'Pagos'} ·{' '}
                        {r.paymentInstrument ?? 'cualquier medio'} ·{' '}
                        {r.bankAccountName ?? '—'} · horizonte {r.horizonteDias}{' '}
                        d · máx.{' '}
                        {r.importeMaximo === null
                          ? 'sin límite'
                          : formatEur(r.importeMaximo)}
                        {r.activa ? '' : ' · inactiva'}
                      </span>
                      <button
                        className={btnGhostCls}
                        onClick={() =>
                          setSimulando(simulando === r.id ? null : r.id)
                        }
                      >
                        {simulando === r.id ? 'Ocultar simulación' : 'Simular'}
                      </button>
                      {r.activa && (
                        <button
                          className={btnPrimaryCls}
                          disabled={ocupado}
                          onClick={() => lanzarEjecucion(r)}
                        >
                          Ejecutar el {fecha}
                        </button>
                      )}
                      {puedeReglas && (
                        <button
                          className={btnGhostCls}
                          disabled={ocupado}
                          onClick={() => {
                            if (!puedeReglas || ocupado) return;
                            alternar.mutate(r);
                          }}
                        >
                          {r.activa ? 'Desactivar' : 'Activar'}
                        </button>
                      )}
                    </div>
                    {simulando === r.id &&
                      (simulacion.isError ? (
                        <div className="mt-2">
                          <ErrorBanner
                            message={(simulacion.error as Error).message}
                          />
                        </div>
                      ) : !s ? (
                        <TableSkeleton rows={2} />
                      ) : (
                        <div className="mt-2 space-y-1 text-xs">
                          <p>
                            Hasta {s.fechaLimite}: {s.seleccionados.length}{' '}
                            vencimiento(s) por {formatEur(s.total)}
                          </p>
                          {s.seleccionados.map((x) => (
                            <p key={x.milestoneId} className="text-gray-700">
                              {x.dueDate} · {formatEur(x.importe)}
                            </p>
                          ))}
                          {s.omitidos.map((o) => (
                            <p key={o.milestoneId} className="text-amber-700">
                              Omitido: {o.motivo}
                            </p>
                          ))}
                        </div>
                      ))}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold">Ejecuciones</h2>
            {ejecuciones.isError ? (
              <ErrorBanner message={(ejecuciones.error as Error).message} />
            ) : !ejecuciones.data ? (
              <TableSkeleton rows={3} />
            ) : ejecuciones.data.length === 0 ? (
              <EmptyState
                icon={<IconWallet size={20} />}
                title="Sin ejecuciones"
              />
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-gray-500">
                  <tr>
                    <th className="py-1">Fecha</th>
                    <th>Regla</th>
                    <th>Estado</th>
                    <th className="text-right">Liquidadas</th>
                    <th className="text-right">Omitidas</th>
                    <th className="text-right">Importe</th>
                  </tr>
                </thead>
                <tbody>
                  {ejecuciones.data.map((e) => (
                    <tr key={e.id} className="border-t border-gray-100">
                      <td className="py-1">{e.fecha}</td>
                      <td>{e.reglaNombre ?? '—'}</td>
                      <td>
                        {e.estado === 'completada'
                          ? 'Completada'
                          : e.estado === 'con_omisiones'
                            ? 'Con omisiones'
                            : 'En curso'}
                      </td>
                      <td className="text-right tabular-nums">
                        {e.liquidadas}
                      </td>
                      <td
                        className="text-right tabular-nums"
                        title={e.omitidos.map((o) => o.motivo).join('\n')}
                      >
                        {e.omitidas}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatEur(e.importeTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
