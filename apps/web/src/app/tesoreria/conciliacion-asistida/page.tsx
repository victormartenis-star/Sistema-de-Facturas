'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  TIPO_CONCILIACION_LABELS,
  type BankTransactionDto,
  type ConciliacionInput,
  type ReglaConciliacionDto,
  type ResultadoConciliacionAutomaticaDto,
  type SugerenciaConciliacion,
  type SugerenciasMovimientoDto,
} from '@erp/shared';
import {
  bancaApi,
  bankReconciliationApi,
  formatDate,
  formatEur,
  treasuryApi,
} from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { crearGuardaEnvio } from '@/lib/envio-unico';
import { ROLES_LECTURA_BANCA } from '@erp/shared';
import { useAuth } from '@/lib/auth';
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

const CONFIANZA_CLS: Record<SugerenciaConciliacion['confianza'], string> = {
  alta: 'bg-emerald-50 text-emerald-700',
  media: 'bg-amber-50 text-amber-700',
  baja: 'bg-gray-100 text-gray-600',
};

function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['conciliacion-asistida'] });
    void qc.invalidateQueries({ queryKey: ['treasury'] });
    void qc.invalidateQueries({ queryKey: ['remesas'] });
    void qc.invalidateQueries({ queryKey: ['talones'] });
  };
}

/**
 * Conciliación asistida: sugerencias puntuadas contra vencimientos, cobros y
 * pagos ya registrados, remesas SEPA, devoluciones y talones; comisión
 * bancaria (6260 a 5720) y desconciliación con If-Match.
 */
export default function ConciliacionAsistidaPage() {
  const { user } = useAuth();
  const autorizado = Boolean(user && ROLES_LECTURA_BANCA.includes(user.role));
  const [cuentaId, setCuentaId] = useState('');
  const cuentas = useQuery({
    queryKey: ['treasury', 'cuentas', 'activas'],
    queryFn: () => treasuryApi.listBankAccounts(true),
    enabled: autorizado,
  });
  if (!autorizado) return null;

  return (
    <div>
      <PageHeader
        title="Conciliación asistida"
        subtitle="Cada movimiento del extracto con sus candidatos puntuados por importe, fecha, referencia y tercero. La comisión que retiene el banco se contabiliza aparte."
      >
        <select
          className={selectCls}
          value={cuentaId}
          onChange={(e) => setCuentaId(e.target.value)}
          aria-label="Cuenta bancaria"
        >
          <option value="">Cuenta…</option>
          {(cuentas.data ?? [])
            .filter((c) => c.kind === 'banco')
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </PageHeader>
      {cuentaId ? (
        <>
          <TiempoReal
            key={`t-${cuentaId}`}
            cuentaId={cuentaId}
            moneda={
              (cuentas.data ?? []).find((c) => c.id === cuentaId)?.currency ??
              'EUR'
            }
          />
          <Pendientes key={`p-${cuentaId}`} cuentaId={cuentaId} />
          <Conciliados key={`c-${cuentaId}`} cuentaId={cuentaId} />
        </>
      ) : (
        <p className="text-sm text-gray-500">
          Elige una cuenta. El extracto se importa en Conciliación bancaria.
        </p>
      )}
    </div>
  );
}

/**
 * Fase 25: importación de camt.052 (intradía), camt.053 y camt.054 en la
 * moneda de la cuenta (con tipo de cambio si es divisa), reglas de
 * conciliación automática y su ejecución (simulada o real).
 */
function TiempoReal({
  cuentaId,
  moneda,
}: {
  cuentaId: string;
  moneda: string;
}) {
  const [xml, setXml] = useState<{ nombre: string; texto: string } | null>(
    null,
  );
  const [tipoCambio, setTipoCambio] = useState('');
  const [nombre, setNombre] = useState('');
  const [tolerancia, setTolerancia] = useState('0');
  const [ventana, setVentana] = useState('7');
  const [umbral, setUmbral] = useState('75');
  const [exigirReferencia, setExigirReferencia] = useState(false);
  const [resultado, setResultado] =
    useState<ResultadoConciliacionAutomaticaDto | null>(null);
  const claveImport = useRef(nuevoUuid());
  const claveRegla = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const qc = useQueryClient();
  const enDivisa = moneda !== 'EUR';
  const reglas = useQuery({
    queryKey: ['conciliacion-asistida', 'reglas', cuentaId],
    queryFn: () => bancaApi.reglasConciliacion(cuentaId),
  });
  const trasReglas = () =>
    void qc.invalidateQueries({
      queryKey: ['conciliacion-asistida', 'reglas', cuentaId],
    });
  const tc = Number(tipoCambio.trim().replace(',', '.'));
  const importar = useMutation({
    mutationFn: () =>
      bancaApi.importarCamtIso(
        {
          bankAccountId: cuentaId,
          xml: xml?.texto ?? '',
          ...(enDivisa ? { tipoCambio: tc } : {}),
        },
        claveImport.current,
      ),
    onSuccess: (r) => {
      claveImport.current = nuevoUuid();
      setXml(null);
      toast(
        r.duplicado
          ? `Fichero ${r.tipo} ya importado`
          : `${r.tipo}: ${r.imported} apunte(s) nuevos, ${r.duplicates} ya existentes, ${r.omitidos} no contabilizados`,
      );
      refrescar();
    },
    onError: (e) => {
      claveImport.current = nuevoUuid();
      avisarError(e, refrescar);
    },
  });
  const crearRegla = useMutation({
    mutationFn: () =>
      bancaApi.crearReglaConciliacion(
        {
          nombre: nombre.trim(),
          bankAccountId: cuentaId,
          toleranciaImporte: Number(tolerancia.replace(',', '.')),
          ventanaDias: Number(ventana),
          puntuacionMinima: Number(umbral),
          exigirReferencia,
        },
        claveRegla.current,
      ),
    onSuccess: (r) => {
      claveRegla.current = nuevoUuid();
      setNombre('');
      toast(`Regla «${r.nombre}» creada`);
      trasReglas();
    },
    onError: (e) => {
      claveRegla.current = nuevoUuid();
      avisarError(e, trasReglas);
    },
  });
  const alternar = useMutation({
    mutationFn: (r: ReglaConciliacionDto) =>
      bancaApi.actualizarReglaConciliacion(
        r.id,
        { activa: !r.activa },
        r.version,
      ),
    onSuccess: trasReglas,
    onError: (e) => avisarError(e, trasReglas),
  });
  const ejecutar = useMutation({
    mutationFn: (simular: boolean) =>
      bancaApi.conciliacionAutomatica(
        { bankAccountId: cuentaId, simular },
        nuevoUuid(),
      ),
    onSuccess: (r) => {
      setResultado(r);
      toast(
        r.simulado
          ? `Simulación: ${r.resultados.length} emparejamiento(s)`
          : `${r.conciliados} conciliado(s), ${r.errores} con error`,
      );
      if (!r.simulado) refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  const ocupado =
    importar.isPending ||
    crearRegla.isPending ||
    alternar.isPending ||
    ejecutar.isPending;
  useEffect(() => {
    if (!ocupado) guarda.liberar();
  }, [ocupado, guarda]);
  const importValido = xml !== null && (!enDivisa || tc > 0);
  const reglaValida =
    nombre.trim().length >= 3 &&
    Number(tolerancia.replace(',', '.')) >= 0 &&
    Number(ventana) >= 0 &&
    Number(umbral) >= 10 &&
    Number(umbral) <= 100;

  return (
    <section className="mb-8 space-y-3">
      <Autorizado accion="crear" recurso="banca">
        <div className="flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-3">
          <span className="text-xs font-semibold text-gray-700">
            Extracto ISO 20022 (camt.052 / 053 / 054)
            {enDivisa && ` · ${moneda}`}
          </span>
          <input
            type="file"
            accept=".xml,text/xml,application/xml"
            className="text-xs"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setXml(f ? { nombre: f.name, texto: await f.text() } : null);
            }}
            aria-label="Fichero camt"
          />
          {enDivisa && (
            <input
              className={`${inputCls} w-28`}
              placeholder={`${moneda} por 1 EUR`}
              inputMode="decimal"
              value={tipoCambio}
              onChange={(e) => setTipoCambio(e.target.value)}
              aria-label="Tipo de cambio"
            />
          )}
          <button
            type="button"
            className={btnPrimaryCls}
            disabled={!importValido || ocupado}
            onClick={() => {
              if (
                !can('crear', 'banca') ||
                !importValido ||
                ocupado ||
                !guarda.intentar()
              )
                return;
              importar.mutate();
            }}
          >
            Importar
          </button>
        </div>
      </Autorizado>

      <div>
        <h2 className="mb-2 text-sm font-semibold">
          Conciliación automática por reglas
        </h2>
        {reglas.isError && (
          <ErrorBanner message={(reglas.error as Error).message} />
        )}
        <ul className="mb-2 space-y-1 text-xs">
          {(reglas.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <span className={r.activa ? '' : 'text-gray-400 line-through'}>
                {r.prioridad} · {r.nombre} · ±{formatEur(r.toleranciaImporte)} ·{' '}
                {r.ventanaDias} días · mín. {r.puntuacionMinima}
                {r.exigirReferencia && ' · referencia'}
                {r.exigirTercero && ' · NIF/tercero'}
                {r.bankAccountId === null && ' · todas las cuentas'}
              </span>
              <Autorizado accion="editar" recurso="banca">
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={ocupado}
                  onClick={() => {
                    if (
                      !can('editar', 'banca') ||
                      ocupado ||
                      !guarda.intentar()
                    )
                      return;
                    alternar.mutate(r);
                  }}
                >
                  {r.activa ? 'Desactivar' : 'Activar'}
                </button>
              </Autorizado>
            </li>
          ))}
          {reglas.data?.length === 0 && (
            <li className="text-gray-500">Sin reglas: crea la primera.</li>
          )}
        </ul>
        <Autorizado accion="crear" recurso="banca">
          <form
            className="mb-2 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (
                !can('crear', 'banca') ||
                !reglaValida ||
                ocupado ||
                !guarda.intentar()
              )
                return;
              crearRegla.mutate();
            }}
          >
            <input
              className={`${inputCls} w-44`}
              placeholder="Nombre de la regla"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              aria-label="Nombre de la regla"
            />
            <input
              className={`${inputCls} w-24`}
              inputMode="decimal"
              value={tolerancia}
              onChange={(e) => setTolerancia(e.target.value)}
              aria-label="Tolerancia de importe (€)"
              title="Tolerancia de importe (€): la diferencia se contabiliza como comisión"
            />
            <input
              className={`${inputCls} w-20`}
              inputMode="numeric"
              value={ventana}
              onChange={(e) => setVentana(e.target.value)}
              aria-label="Ventana de días"
              title="Días de diferencia máximos con la fecha valor"
            />
            <input
              className={`${inputCls} w-20`}
              inputMode="numeric"
              value={umbral}
              onChange={(e) => setUmbral(e.target.value)}
              aria-label="Puntuación mínima"
              title="Puntuación mínima (10–100)"
            />
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={exigirReferencia}
                onChange={(e) => setExigirReferencia(e.target.checked)}
              />
              Exigir referencia
            </label>
            <button
              type="submit"
              className={btnGhostCls}
              disabled={!reglaValida || ocupado}
            >
              Añadir regla
            </button>
          </form>
        </Autorizado>
        <Autorizado accion="crear" recurso="banca">
          <div className="flex flex-wrap gap-2">
            {[true, false].map((simular) => (
              <button
                key={String(simular)}
                type="button"
                className={simular ? btnGhostCls : btnPrimaryCls}
                disabled={ocupado || (reglas.data ?? []).length === 0}
                onClick={() => {
                  if (!can('crear', 'banca') || ocupado || !guarda.intentar())
                    return;
                  ejecutar.mutate(simular);
                }}
              >
                {simular ? 'Simular' : 'Conciliar automáticamente'}
              </button>
            ))}
          </div>
        </Autorizado>
        {resultado && (
          <div className="mt-2 rounded-lg border bg-white p-3 text-xs">
            <p className="mb-1 font-medium">
              {resultado.simulado ? 'Simulación' : 'Ejecución'}:{' '}
              {resultado.movimientos} movimiento(s), {resultado.conciliados}{' '}
              conciliado(s), {resultado.errores} error(es),{' '}
              {resultado.asistidos.length} a revisar,{' '}
              {resultado.sinCandidato.length} sin candidato
            </p>
            <ul className="space-y-0.5">
              {resultado.resultados.map((r) => (
                <li
                  key={r.movimientoId}
                  className={r.estado === 'error' ? 'text-red-700' : ''}
                >
                  {r.descripcion} · {r.reglaNombre} · {r.puntuacion} pts
                  {r.comision > 0 && ` · comisión ${formatEur(r.comision)}`}
                  {r.diferenciaCambio !== 0 &&
                    ` · dif. cambio ${formatEur(r.diferenciaCambio)}`}
                  {r.estado === 'error' && ` · ${r.errorCode}: ${r.mensaje}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function Pendientes({ cuentaId }: { cuentaId: string }) {
  const datos = useQuery({
    queryKey: ['conciliacion-asistida', 'sugerencias', cuentaId],
    queryFn: () => bancaApi.sugerencias(cuentaId),
  });
  const movimientos = useQuery({
    queryKey: ['conciliacion-asistida', 'pendientes', cuentaId],
    queryFn: () => bankReconciliationApi.list(cuentaId, false),
  });
  const version = (id: string) =>
    movimientos.data?.find((m) => m.id === id)?.version;
  return (
    <section className="mb-8">
      <h2 className="mb-2 text-sm font-semibold">Movimientos pendientes</h2>
      {datos.isError && (
        <ErrorBanner message={(datos.error as Error).message} />
      )}
      <div className="space-y-2">
        {(datos.data ?? []).map((m) => (
          <Movimiento
            key={m.transactionId}
            m={m}
            version={version(m.transactionId)}
          />
        ))}
        {datos.data?.length === 0 && (
          <p className="text-sm text-gray-500">
            No hay movimientos pendientes.
          </p>
        )}
      </div>
    </section>
  );
}

function Movimiento({
  m,
  version,
}: {
  m: SugerenciasMovimientoDto;
  version: number | undefined;
}) {
  const [comision, setComision] = useState('');
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const conciliar = useMutation({
    mutationFn: (input: ConciliacionInput) =>
      bancaApi.conciliar(m.transactionId, input, version, clave.current),
    onSuccess: (r) => {
      clave.current = nuevoUuid();
      toast(
        `Conciliado (${TIPO_CONCILIACION_LABELS[r.reconciliationKind ?? 'vencimiento']})${r.feeAmount ? ` con comisión ${formatEur(r.feeAmount)}` : ''}`,
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  useEffect(() => {
    if (!conciliar.isPending) guarda.liberar();
  }, [conciliar.isPending, guarda]);
  const lanzar = (input: ConciliacionInput) => {
    if (
      !can('cambiarEstado', 'banca') ||
      conciliar.isPending ||
      !guarda.intentar()
    )
      return;
    conciliar.mutate(input);
  };
  const comisionManual =
    comision.trim() === '' ? undefined : Number(comision.replace(',', '.'));

  return (
    <div className="rounded-xl border bg-white p-3 text-sm shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <span className="tabular-nums">{formatDate(m.fecha)}</span> ·{' '}
          {m.concepto} ·{' '}
          <span
            className={`font-semibold tabular-nums ${m.importe < 0 ? 'text-red-700' : 'text-emerald-700'}`}
          >
            {formatEur(m.importe)}
          </span>
        </p>
        <Autorizado accion="cambiarEstado" recurso="banca">
          <div className="flex items-center gap-2">
            <input
              className={`${inputCls} w-28`}
              placeholder="Comisión"
              inputMode="decimal"
              value={comision}
              onChange={(e) => setComision(e.target.value)}
              aria-label="Comisión bancaria"
            />
            {m.importe < 0 && (
              <button
                type="button"
                className={btnGhostCls}
                disabled={conciliar.isPending}
                onClick={() => lanzar({ tipo: 'comision' })}
              >
                Es comisión o gasto
              </button>
            )}
          </div>
        </Autorizado>
      </div>
      {m.sugerencias.length === 0 ? (
        <p className="mt-1 text-xs text-gray-500">Sin candidatos.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {m.sugerencias.map((s) => (
            <li
              key={`${s.tipo}-${s.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded bg-gray-50 px-2 py-1"
            >
              <span>
                <span
                  className={`mr-2 rounded px-1.5 py-0.5 text-xs ${CONFIANZA_CLS[s.confianza]}`}
                >
                  {s.puntuacion} · {s.confianza}
                </span>
                {s.descripcion} · {formatEur(s.importe)} ·{' '}
                <span className="text-xs text-gray-500">
                  {s.motivos.join(', ')}
                </span>
              </span>
              <Autorizado accion="cambiarEstado" recurso="banca">
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={conciliar.isPending}
                  onClick={() =>
                    lanzar({
                      tipo: s.tipo,
                      id: s.id,
                      comision:
                        comisionManual ??
                        (s.comision > 0 ? s.comision : undefined),
                    })
                  }
                >
                  Conciliar
                </button>
              </Autorizado>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Conciliados({ cuentaId }: { cuentaId: string }) {
  const lista = useQuery({
    queryKey: ['conciliacion-asistida', 'conciliados', cuentaId],
    queryFn: () => bankReconciliationApi.list(cuentaId, true),
  });
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">Conciliados</h2>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs text-gray-500">
            <tr>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Concepto</th>
              <th className="px-3 py-2 text-right">Importe</th>
              <th className="px-3 py-2">Con</th>
              <th className="px-3 py-2 text-right">Comisión</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {(lista.data ?? []).map((t) => (
              <Conciliado key={t.id} t={t} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Conciliado({ t }: { t: BankTransactionDto }) {
  const [anularLiq, setAnularLiq] = useState(false);
  const clave = useRef(nuevoUuid());
  const [guarda] = useState(crearGuardaEnvio);
  const { can } = usePermisos();
  const toast = useToast();
  const avisarError = useAvisarError();
  const refrescar = useRefrescar();
  const desconciliar = useMutation({
    mutationFn: () =>
      bancaApi.desconciliar(
        t.id,
        {
          anularLiquidacion: anularLiq,
          motivo: 'Desconciliado desde la conciliación asistida',
        },
        t.version,
        clave.current,
      ),
    onSuccess: () => {
      clave.current = nuevoUuid();
      toast(
        anularLiq ? 'Desconciliado y cobro o pago anulado' : 'Desconciliado',
      );
      refrescar();
    },
    onError: (e) => avisarError(e, refrescar),
  });
  useEffect(() => {
    if (!desconciliar.isPending) guarda.liberar();
  }, [desconciliar.isPending, guarda]);
  const tipo = t.reconciliationKind ?? 'vencimiento';
  return (
    <tr className="border-t border-gray-100">
      <td className="px-3 py-1.5 tabular-nums">
        {formatDate(t.transactionDate)}
      </td>
      <td className="px-3 py-1.5">{t.concept}</td>
      <td className="px-3 py-1.5 text-right tabular-nums">
        {formatEur(t.amount)}
      </td>
      <td className="px-3 py-1.5 text-xs">{TIPO_CONCILIACION_LABELS[tipo]}</td>
      <td className="px-3 py-1.5 text-right tabular-nums">
        {t.feeAmount ? formatEur(t.feeAmount) : '—'}
      </td>
      <td className="px-3 py-1.5 text-right">
        <Autorizado accion="anular" recurso="banca">
          {tipo === 'vencimiento' && (
            <label className="mr-2 text-xs">
              <input
                type="checkbox"
                checked={anularLiq}
                onChange={(e) => setAnularLiq(e.target.checked)}
              />{' '}
              anular cobro/pago
            </label>
          )}
          <button
            type="button"
            className={btnGhostCls}
            disabled={desconciliar.isPending}
            onClick={() => {
              if (
                !can('anular', 'banca') ||
                desconciliar.isPending ||
                !guarda.intentar()
              )
                return;
              desconciliar.mutate();
            }}
          >
            Desconciliar
          </button>
        </Autorizado>
      </td>
    </tr>
  );
}
