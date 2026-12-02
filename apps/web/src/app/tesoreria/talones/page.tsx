'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  DIRECCION_TALON_LABELS,
  ESTADOS_TALON_IMPRIMIBLES,
  ESTADO_TALON_LABELS,
  TALON_TRANSITIONS,
  fromCents,
  toCents,
  type DireccionTalon,
  type EstadoTalon,
  type SoporteTalonesDto,
  type TalonAccionInput,
  type TalonDto,
} from '@erp/shared';
import { formatDate, formatEur, talonesApi, treasuryApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { crearGuardaEnvio } from '@/lib/envio-unico';
import { usePermisos } from '@/lib/permisos';
import { Autorizado } from '@/components/autorizado';
import { useAvisarError, useToast } from '@/components/toast';
import {
  ErrorBanner,
  PageHeader,
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  selectCls,
} from '@/components/ui';

const hoy = () => new Date().toISOString().slice(0, 10);
const num = (s: string) => Number(s.trim().replace(',', '.'));

type Accion = TalonAccionInput['accion'];
const ACCIONES: {
  accion: Accion;
  destino: EstadoTalon;
  texto: string;
  motivo: boolean;
}[] = [
  {
    accion: 'entregar',
    destino: 'entregado',
    texto: 'Entregar',
    motivo: false,
  },
  { accion: 'cobrar', destino: 'cobrado', texto: 'Cobrado', motivo: false },
  { accion: 'anular', destino: 'anulado', texto: 'Anular', motivo: true },
  { accion: 'detener', destino: 'detenido', texto: 'Detener', motivo: true },
  { accion: 'devolver', destino: 'devuelto', texto: 'Devuelto', motivo: true },
];

function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['talones'] });
    void qc.invalidateQueries({ queryKey: ['treasury'] });
    void qc.invalidateQueries({ queryKey: ['contabilidad'] });
  };
}

export default function TalonesPage() {
  return (
    <div>
      <PageHeader
        title="Talones y cheques"
        subtitle="Talonarios por cuenta, talones a proveedores y subcontratas y cheques de clientes: liquidan uno o varios vencimientos del mismo tercero contra 5729 (en tránsito) hasta que el banco los compensa. Los emitidos vivos se exportan en un soporte determinista para impresión o remesa."
      />
      <Talonarios />
      <Talones />
    </div>
  );
}

function Talonarios() {
  const [cuenta, setCuenta] = useState('');
  const [prefijo, setPrefijo] = useState('');
  const [primero, setPrimero] = useState('');
  const [ultimo, setUltimo] = useState('');
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'talones'],
    queryFn: () => treasuryApi.listBankAccounts(true),
  });
  const lista = useQuery({
    queryKey: ['talones', 'talonarios'],
    queryFn: () => talonesApi.talonarios(),
  });
  const crear = useMutation({
    mutationFn: () =>
      talonesApi.crearTalonario(
        {
          bankAccountId: cuenta,
          prefijo,
          primero: Number(primero),
          ultimo: Number(ultimo),
        },
        clave.current,
      ),
    onSuccess: (t) => {
      clave.current = nuevoUuid();
      toast(`Talonario ${t.prefijo}${t.primero}–${t.ultimo} dado de alta`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: (t: { id: string; version: number }) =>
      talonesApi.anularTalonario(t.id, t.version),
    onSuccess: () => {
      toast('Talonario anulado');
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado = crear.isPending || anular.isPending;
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  const valido =
    cuenta && Number(primero) >= 1 && Number(ultimo) >= Number(primero);

  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">Talonarios</h2>
      <Autorizado accion="crear" recurso="talon">
        <form
          className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !can('crear', 'talon') ||
              !valido ||
              ocupado ||
              !guarda.intentar()
            )
              return;
            crear.mutate();
          }}
        >
          <select
            className={selectCls}
            value={cuenta}
            onChange={(e) => setCuenta(e.target.value)}
            aria-label="Cuenta bancaria"
          >
            <option value="">Cuenta…</option>
            {(cuentas.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            className={`${inputCls} w-24`}
            placeholder="Prefijo"
            value={prefijo}
            onChange={(e) => setPrefijo(e.target.value)}
            aria-label="Prefijo"
          />
          <input
            className={`${inputCls} w-24`}
            placeholder="Del nº"
            inputMode="numeric"
            value={primero}
            onChange={(e) => setPrimero(e.target.value)}
            aria-label="Primer número"
          />
          <input
            className={`${inputCls} w-24`}
            placeholder="Al nº"
            inputMode="numeric"
            value={ultimo}
            onChange={(e) => setUltimo(e.target.value)}
            aria-label="Último número"
          />
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={!valido || ocupado}
          >
            Alta de talonario
          </button>
        </form>
      </Autorizado>
      {lista.isError && (
        <ErrorBanner message={(lista.error as Error).message} />
      )}
      <ul className="text-sm">
        {(lista.data ?? []).map((t) => (
          <li
            key={t.id}
            className="flex items-center justify-between border-b border-gray-100 py-1"
          >
            <span>
              {t.bankAccountName} · {t.prefijo}
              {t.primero}–{t.ultimo} · siguiente {t.siguiente} · {t.disponibles}{' '}
              disponibles
              <span className="ml-2 text-xs text-gray-500">{t.estado}</span>
            </span>
            {t.estado === 'activo' && (
              <Autorizado accion="anular" recurso="talon">
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => {
                    if (
                      !can('anular', 'talon') ||
                      ocupado ||
                      !guarda.intentar()
                    )
                      return;
                    anular.mutate(t);
                  }}
                >
                  Anular
                </button>
              </Autorizado>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Descarga el CSV del soporte (con BOM para que Excel respete los acentos). */
function descargarCsv(nombre: string, csv: string) {
  const url = URL.createObjectURL(
    new Blob([String.fromCharCode(0xfeff), csv], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

/** Importe tecleado → céntimos (null si no es un importe válido). */
function centimos(s: string): bigint | null {
  const n = num(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  try {
    return toCents(n);
  } catch {
    return null;
  }
}

function Talones() {
  const [direccion, setDireccion] = useState<DireccionTalon>('emitido');
  /** Vencimientos del talón (uno o varios del mismo tercero) y su importe. */
  const [lineas, setLineas] = useState<{ id: string; importe: string }[]>([]);
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [soporte, setSoporte] = useState<SoporteTalonesDto | null>(null);
  const [emision, setEmision] = useState(hoy);
  const [pago, setPago] = useState('');
  const [talonario, setTalonario] = useState('');
  const [cuenta, setCuenta] = useState('');
  const [numero, setNumero] = useState('');
  const [fechaAccion, setFechaAccion] = useState(hoy);
  const [motivo, setMotivo] = useState('');
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const talonarios = useQuery({
    queryKey: ['talones', 'talonarios'],
    queryFn: () => talonesApi.talonarios(),
  });
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'talones'],
    queryFn: () => treasuryApi.listBankAccounts(true),
  });
  const vencimientos = useQuery({
    queryKey: ['treasury', 'milestones', 'talones', direccion],
    queryFn: () =>
      treasuryApi.milestones({
        direction: direccion === 'emitido' ? 'pago' : 'cobro',
        liquidacion: 'pendiente',
      }),
  });
  const lista = useQuery({
    queryKey: ['talones', 'lista'],
    queryFn: () => talonesApi.talones(),
  });
  const pendientes = vencimientos.data ?? [];
  // Orientativo (la API exige el mismo tercero: CHECK_DUE_MIXED_CONTACT).
  const contactoElegido =
    pendientes.find((v) => v.id === lineas[0]?.id)?.contactName ?? null;
  const importesLineas = lineas.map((l) => centimos(l.importe));
  const totalCents = importesLineas.every((c) => c !== null)
    ? (importesLineas as bigint[]).reduce((a, b) => a + b, 0n)
    : null;
  const emitir = useMutation({
    mutationFn: () =>
      talonesApi.emitir(
        {
          direccion,
          vencimientos: lineas.map((l) => ({
            vencimientoId: l.id,
            importe: num(l.importe),
          })),
          importe: fromCents(totalCents ?? 0n),
          fechaEmision: emision,
          fechaVencimiento: pago || null,
          ...(direccion === 'emitido'
            ? { talonarioId: talonario }
            : { bankAccountId: cuenta, numero }),
        },
        clave.current,
      ),
    onSuccess: (t) => {
      clave.current = nuevoUuid();
      setLineas([]);
      setNumero('');
      toast(`Talón ${t.numero} registrado por ${formatEur(t.importe)}`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const accion = useMutation({
    mutationFn: ({ t, a }: { t: TalonDto; a: Accion }) =>
      talonesApi.accion(
        t.id,
        {
          accion: a,
          fecha: fechaAccion,
          ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
        },
        t.version,
        nuevoUuid(),
      ),
    onSuccess: (t) => {
      setMotivo('');
      toast(`Talón ${t.numero}: ${ESTADO_TALON_LABELS[t.estado]}`);
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const imprimible = (t: TalonDto) =>
    t.direccion === 'emitido' && ESTADOS_TALON_IMPRIMIBLES.includes(t.estado);
  // Solo los seleccionados que siguen siendo imprimibles tras refrescar.
  const seleccionVigente = seleccion.filter((id) =>
    (lista.data ?? []).some((t) => t.id === id && imprimible(t)),
  );
  const generarSoporte = useMutation({
    mutationFn: () => talonesApi.soporte(seleccionVigente),
    onSuccess: (s) => {
      setSoporte(s);
      descargarCsv(`talones-${s.huella.slice(0, 12)}.csv`, s.csv);
      toast(
        `Soporte de ${s.numeroTalones} talón(es) por ${formatEur(s.importeTotal)}`,
      );
    },
    onError: (e) => avisarError(e, refrescar),
  });
  /** Marca de impresión / entrega al banco (Fase 25): no cambia estado ni asientos. */
  const [soporteMarca, setSoporteMarca] = useState<'impresion' | 'banco'>(
    'impresion',
  );
  const claveMarca = useRef(nuevoUuid());
  const marcar = useMutation({
    mutationFn: () => {
      const elegidos = (lista.data ?? []).filter((t) =>
        seleccionVigente.includes(t.id),
      );
      const reimpresion = elegidos.some((t) => (t.impresiones ?? 0) > 0);
      return talonesApi.marcarImpresion(
        {
          talones: elegidos.map((t) => ({ id: t.id, version: t.version })),
          soporte: soporteMarca,
          reimpresion,
          ...(reimpresion
            ? { motivo: motivo.trim() || 'Reimpresión desde la web' }
            : {}),
        },
        claveMarca.current,
      );
    },
    onSuccess: (r) => {
      claveMarca.current = nuevoUuid();
      setSeleccion([]);
      toast(`${r.talones.length} talón(es) marcados (${soporteMarca})`);
      refrescar();
    },
    onError: (e) => {
      claveMarca.current = nuevoUuid();
      avisarError(e, refrescar);
    },
  });
  const ocupado =
    emitir.isPending ||
    accion.isPending ||
    generarSoporte.isPending ||
    marcar.isPending;
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  const valido =
    lineas.length > 0 &&
    totalCents !== null &&
    totalCents > 0n &&
    (direccion === 'emitido'
      ? talonario !== ''
      : cuenta !== '' && numero.trim() !== '');

  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">Talones</h2>
      <Autorizado accion="crear" recurso="talon">
        <form
          className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !can('crear', 'talon') ||
              !valido ||
              ocupado ||
              !guarda.intentar()
            )
              return;
            emitir.mutate();
          }}
        >
          <select
            className={selectCls}
            value={direccion}
            onChange={(e) => {
              setDireccion(e.target.value as DireccionTalon);
              setLineas([]);
            }}
            aria-label="Dirección"
          >
            {(['emitido', 'recibido'] as const).map((d) => (
              <option key={d} value={d}>
                {DIRECCION_TALON_LABELS[d]}
              </option>
            ))}
          </select>
          <select
            className={selectCls}
            value=""
            onChange={(e) => {
              const v = pendientes.find((x) => x.id === e.target.value);
              if (v)
                setLineas((ls) => [
                  ...ls,
                  { id: v.id, importe: String(v.pendingAmount) },
                ]);
            }}
            aria-label="Añadir vencimiento"
          >
            <option value="">
              {lineas.length === 0
                ? 'Vencimiento pendiente…'
                : 'Añadir otro vencimiento del mismo tercero…'}
            </option>
            {pendientes
              .filter(
                (v) =>
                  !lineas.some((l) => l.id === v.id) &&
                  (contactoElegido === null ||
                    v.contactName === contactoElegido),
              )
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.contactName} · {v.invoiceNumber} · {formatDate(v.dueDate)}{' '}
                  · {formatEur(v.pendingAmount)}
                </option>
              ))}
          </select>
          {lineas.length > 0 && (
            <ul className="w-full space-y-1 text-xs">
              {lineas.map((l, i) => {
                const v = pendientes.find((x) => x.id === l.id);
                return (
                  <li key={l.id} className="flex items-center gap-2">
                    <span className="flex-1">
                      {v
                        ? `${v.contactName} · ${v.invoiceNumber} · ${formatDate(v.dueDate)} · pendiente ${formatEur(v.pendingAmount)}`
                        : l.id}
                    </span>
                    <input
                      className={`${inputCls} w-28`}
                      inputMode="decimal"
                      value={l.importe}
                      onChange={(e) =>
                        setLineas((ls) =>
                          ls.map((x, j) =>
                            j === i ? { ...x, importe: e.target.value } : x,
                          ),
                        )
                      }
                      aria-label={`Importe aplicado a ${v?.invoiceNumber ?? 'vencimiento'}`}
                    />
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() =>
                        setLineas((ls) => ls.filter((_, j) => j !== i))
                      }
                    >
                      Quitar
                    </button>
                  </li>
                );
              })}
              <li className="text-right font-medium">
                Importe del talón:{' '}
                {totalCents === null
                  ? 'importe no válido'
                  : formatEur(fromCents(totalCents))}
              </li>
            </ul>
          )}
          <input
            type="date"
            className={inputCls}
            value={emision}
            max={hoy()}
            onChange={(e) => setEmision(e.target.value)}
            aria-label="Fecha de emisión"
          />
          <input
            type="date"
            className={inputCls}
            value={pago}
            min={emision}
            onChange={(e) => setPago(e.target.value)}
            aria-label="Fecha de pago (diferido)"
          />
          {direccion === 'emitido' ? (
            <select
              className={selectCls}
              value={talonario}
              onChange={(e) => setTalonario(e.target.value)}
              aria-label="Talonario"
            >
              <option value="">Talonario…</option>
              {(talonarios.data ?? [])
                .filter((t) => t.estado === 'activo')
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.bankAccountName} · {t.prefijo}
                    {t.siguiente}
                  </option>
                ))}
            </select>
          ) : (
            <>
              <select
                className={selectCls}
                value={cuenta}
                onChange={(e) => setCuenta(e.target.value)}
                aria-label="Cuenta de depósito"
              >
                <option value="">Cuenta de depósito…</option>
                {(cuentas.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                className={`${inputCls} w-28`}
                placeholder="Nº de cheque"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                aria-label="Número del cheque"
              />
            </>
          )}
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={!valido || ocupado}
          >
            {direccion === 'emitido' ? 'Emitir talón' : 'Registrar cheque'}
          </button>
        </form>
      </Autorizado>
      <Autorizado accion="cambiarEstado" recurso="talon">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1">
            Fecha de la operación
            <input
              type="date"
              className={inputCls}
              value={fechaAccion}
              max={hoy()}
              onChange={(e) => setFechaAccion(e.target.value)}
            />
          </label>
          <input
            className={`${inputCls} flex-1`}
            placeholder="Motivo (anular, detener o devolver)"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            aria-label="Motivo"
          />
        </div>
      </Autorizado>
      {lista.isError && (
        <ErrorBanner message={(lista.error as Error).message} />
      )}
      <Autorizado accion="exportar" recurso="talon">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            className={btnGhostCls}
            disabled={seleccionVigente.length === 0 || ocupado}
            onClick={() => {
              if (
                !can('exportar', 'talon') ||
                seleccionVigente.length === 0 ||
                ocupado ||
                !guarda.intentar()
              )
                return;
              generarSoporte.mutate();
            }}
          >
            Soporte de impresión / remesa ({seleccionVigente.length})
          </button>
          {can('cambiarEstado', 'talon') && (
            <>
              <select
                className={selectCls}
                value={soporteMarca}
                onChange={(e) =>
                  setSoporteMarca(e.target.value as 'impresion' | 'banco')
                }
                aria-label="Soporte de la marca"
              >
                <option value="impresion">Impresos</option>
                <option value="banco">Entregados al banco</option>
              </select>
              <button
                type="button"
                className={btnGhostCls}
                disabled={seleccionVigente.length === 0 || ocupado}
                onClick={() => {
                  if (
                    !can('cambiarEstado', 'talon') ||
                    seleccionVigente.length === 0 ||
                    ocupado ||
                    !guarda.intentar()
                  )
                    return;
                  marcar.mutate();
                }}
              >
                Marcar ({seleccionVigente.length})
              </button>
            </>
          )}
          {soporte && (
            <span className="text-gray-600">
              {soporte.formato} · {soporte.cuenta.nombre}
              {soporte.cuenta.iban && ` (${soporte.cuenta.iban})`} ·{' '}
              {soporte.numeroTalones} talón(es) · {soporte.importeTotalTexto} €
              · huella{' '}
              <code title={soporte.huella}>{soporte.huella.slice(0, 12)}…</code>
            </span>
          )}
        </div>
      </Autorizado>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="px-3 py-2">
                <span className="sr-only">Seleccionar para el soporte</span>
              </th>
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2">Tercero</th>
              <th className="px-3 py-2">Factura</th>
              <th className="px-3 py-2 text-right">Importe</th>
              <th className="px-3 py-2">Fechas</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {(lista.data ?? []).map((t) => (
              <tr key={t.id} className="border-t border-gray-100">
                <td className="px-3 py-1.5">
                  {imprimible(t) && (
                    <input
                      type="checkbox"
                      checked={seleccionVigente.includes(t.id)}
                      onChange={(e) =>
                        setSeleccion((s) =>
                          e.target.checked
                            ? [...s, t.id]
                            : s.filter((x) => x !== t.id),
                        )
                      }
                      aria-label={`Incluir el talón ${t.numero} en el soporte`}
                    />
                  )}
                </td>
                <td className="px-3 py-1.5 font-medium">
                  {t.numero}
                  <span className="block text-[11px] text-gray-500">
                    {t.direccion}
                  </span>
                </td>
                <td className="px-3 py-1.5">{t.contactName}</td>
                <td className="px-3 py-1.5">
                  {t.vencimientos.length > 1
                    ? t.vencimientos.map((v) => (
                        <span key={v.liquidacionId} className="block text-xs">
                          {v.invoiceNumber} · {formatEur(v.importe)}
                        </span>
                      ))
                    : t.invoiceNumber}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {formatEur(t.importe)}
                </td>
                <td className="px-3 py-1.5 text-xs text-gray-600">
                  emisión {formatDate(t.fechaEmision)}
                  {t.fechaVencimiento &&
                    ` · pago ${formatDate(t.fechaVencimiento)}`}
                  {t.fechaCobro && ` · cobrado ${formatDate(t.fechaCobro)}`}
                  {t.fechaBaja && ` · baja ${formatDate(t.fechaBaja)}`}
                  {t.impresoEl &&
                    ` · ${t.soporteImpresion === 'banco' ? 'al banco' : 'impreso'} ${formatDate(t.impresoEl)} (×${t.impresiones ?? 1})`}
                </td>
                <td className="px-3 py-1.5 text-xs">
                  {ESTADO_TALON_LABELS[t.estado]}
                  {t.motivo && (
                    <span className="block text-red-700">{t.motivo}</span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Autorizado accion="cambiarEstado" recurso="talon">
                    <span className="flex flex-wrap justify-end gap-1">
                      {ACCIONES.filter((x) =>
                        TALON_TRANSITIONS[t.estado].includes(x.destino),
                      ).map((x) => (
                        <button
                          key={x.accion}
                          type="button"
                          className={btnGhostCls}
                          disabled={
                            ocupado || (x.motivo && motivo.trim().length < 3)
                          }
                          onClick={() => {
                            if (
                              !can('cambiarEstado', 'talon') ||
                              ocupado ||
                              (x.motivo && motivo.trim().length < 3) ||
                              !guarda.intentar()
                            )
                              return;
                            accion.mutate({ t, a: x.accion });
                          }}
                        >
                          {x.texto}
                        </button>
                      ))}
                    </span>
                  </Autorizado>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
