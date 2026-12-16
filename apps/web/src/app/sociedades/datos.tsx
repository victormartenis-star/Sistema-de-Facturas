'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ajusteFiscalSchema,
  CLASES_SALDO_FISCAL,
  saldoFiscalSchema,
  type AjusteFiscalDto,
  type AjusteFiscalInput,
  type SaldoFiscalInput,
  type SaldoPendienteDto,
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
import { sociedadesApi } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { importeOCero } from '@/lib/resultado';
import { CLASES_SALDO, ESTADOS_AJUSTE } from '@/lib/sociedades';
import { AvisoError, celda, cifra, formCls, SinFilas } from '../fiscal/comunes';
import { Tabla } from '../liquidez/paneles';

const DECISIONES = {
  aprobada: { boton: 'Aprobar', hecho: 'Ajuste aprobado' },
  rechazada: { boton: 'Rechazar', hecho: 'Ajuste rechazado' },
  anulada: { boton: 'Anular', hecho: 'Ajuste anulado' },
};
type Decision = keyof typeof DECISIONES;

/** Mutación con su clave por petición y refresco de todo el apartado. */
function useCambio<T>(
  fn: (datos: T, clave: string) => Promise<unknown>,
  alTerminar: (d: T) => string,
  alFallar?: () => void,
) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const [claves] = useState(() => clavesPorPeticion());
  const refrescar = () => qc.invalidateQueries({ queryKey: ['sociedades'] });
  return useMutation({
    mutationFn: (d: T) => fn(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      toast(alTerminar(d));
      await refrescar();
    },
    onError: (e) => {
      alFallar?.();
      avisar(e, refrescar);
    },
  });
}

const useReservas = (usuarioId: string) =>
  useQuery({
    queryKey: ['sociedades', 'reservas', usuarioId],
    queryFn: () => sociedadesApi.reservas(),
    retry: false,
  });

/* ───────────────────────────── ajustes ───────────────────────────── */

export function Ajustes({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [sel, setSel] = useState<{
    a: AjusteFiscalDto;
    estado: Decision;
  } | null>(null);
  const q = useQuery({
    queryKey: ['sociedades', 'ajustes', usuarioId, ejercicio],
    queryFn: () => sociedadesApi.ajustes(ejercicio),
    retry: false,
  });
  const decidir = useCambio(
    (
      d: { id: string; version: number; estado: Decision; motivo?: string },
      clave,
    ) =>
      sociedadesApi.decidirAjuste(
        d.id,
        { estado: d.estado, ...(d.motivo && { motivo: d.motivo }) },
        d.version,
        clave,
      ),
    (d) => {
      setSel(null);
      return DECISIONES[d.estado].hecho;
    },
    () => setSel(null),
  );
  const boton = (a: AjusteFiscalDto, estado: Decision) => (
    <button
      key={estado}
      type="button"
      className={btnGhostCls}
      disabled={decidir.isPending}
      onClick={() => setSel({ a, estado })}
    >
      {DECISIONES[estado].boton}
    </button>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Los ajustes automáticos salen del tratamiento fiscal de cada cuenta y se
        ven en la conciliación. Aquí van los manuales: los aprueba otra persona.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <Tabla
          nombre="Ajustes extracontables"
          columnas={['Referencia', 'Fecha', 'Clase', 'Importe', 'Estado', '']}
        >
          {q.data.ajustes.map((a) => (
            <tr key={a.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {a.referencia}
                <span className="block text-xs font-normal text-slate-600">
                  {a.motivo}
                </span>
              </th>
              <td className={`${celda} whitespace-nowrap`}>{a.fecha}</td>
              <td className={celda}>
                {a.clase === 'permanente' ? 'Permanente' : 'Temporaria'}
                {a.saldoId && ' (reversión)'}
              </td>
              <td className={cifra}>{importeFiscal(a.importeCentimos)}</td>
              <td className={celda}>
                {ESTADOS_AJUSTE[a.estado]}
                {a.motivoDecision && `: ${a.motivoDecision}`}
              </td>
              <td className={celda}>
                {gestiona && (
                  <div className="flex flex-wrap gap-1">
                    {a.estado === 'propuesta' && (
                      <>
                        {a.creadoPor !== usuarioId && boton(a, 'aprobada')}
                        {boton(a, 'rechazada')}
                      </>
                    )}
                    {a.estado === 'aprobada' && boton(a, 'anulada')}
                  </div>
                )}
              </td>
            </tr>
          ))}
          {!q.data.ajustes.length && (
            <SinFilas columnas={6} texto="Sin ajustes en el ejercicio." />
          )}
        </Tabla>
      )}
      {can('crear', 'contabilidad') && (
        <NuevoAjuste ejercicio={ejercicio} usuarioId={usuarioId} />
      )}
      {sel && (
        <DecisionModal
          titulo={`${DECISIONES[sel.estado].boton} el ajuste`}
          descripcion={`${sel.a.referencia}: ${importeFiscal(sel.a.importeCentimos)} en la base imponible.`}
          pideMotivo={sel.estado !== 'aprobada'}
          ocupado={decidir.isPending}
          onCerrar={() => setSel(null)}
          onConfirmar={(motivo) =>
            decidir.mutate({
              id: sel.a.id,
              version: sel.a.version,
              estado: sel.estado,
              motivo,
            })
          }
        />
      )}
    </div>
  );
}

function NuevoAjuste({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const vacio = {
    fecha: `${ejercicio}-12-31`,
    clase: 'permanente',
    sentido: 'aumenta',
    importe: '',
    saldoId: '',
    motivo: '',
    referencia: '',
  };
  const [f, setF] = useState(vacio);
  const reservas = useReservas(usuarioId);
  const reversibles = (reservas.data?.saldos ?? []).filter(
    (s) =>
      s.clase.startsWith('temporaria') &&
      s.ejercicioOrigen < ejercicio &&
      s.pendienteCentimos !== '0',
  );
  const reversion =
    f.clase === 'temporaria'
      ? reversibles.find((s) => s.id === f.saldoId)
      : undefined;
  // Una reversión va siempre contra el signo de su saldo.
  const sentido = reversion
    ? reversion.clase === 'temporaria_deducible'
      ? 'reduce'
      : 'aumenta'
    : f.sentido;
  const importe = importeOCero(f.importe);
  const datos = ajusteFiscalSchema.safeParse({
    fecha: f.fecha,
    clase: f.clase,
    importeCentimos:
      importe === null || importe.startsWith('-')
        ? ''
        : `${sentido === 'reduce' ? '-' : ''}${importe}`,
    saldoId: (f.clase === 'temporaria' && f.saldoId) || null,
    motivo: f.motivo,
    referencia: f.referencia,
  });
  const listo = datos.success && f.fecha.startsWith(`${ejercicio}-`);
  const crear = useCambio(
    (d: AjusteFiscalInput, clave) => sociedadesApi.crearAjuste(d, clave),
    () => {
      setF(vacio);
      return 'Ajuste propuesto. Debe aprobarlo otra persona.';
    },
  );
  const campo = (k: keyof typeof vacio) => ({
    className: fieldCls,
    value: f[k],
    onChange: (e: { target: { value: string } }) =>
      setF({ ...f, [k]: e.target.value }),
  });
  return (
    <form
      aria-label="Proponer ajuste"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (listo && !crear.isPending) crear.mutate(datos.data);
      }}
    >
      <h2 className="font-semibold">Proponer un ajuste</h2>
      <AvisoError error={reservas.error} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          <span className={labelCls}>Fecha</span>
          <input
            type="date"
            min={`${ejercicio}-01-01`}
            max={`${ejercicio}-12-31`}
            {...campo('fecha')}
          />
        </label>
        <label>
          <span className={labelCls}>Clase</span>
          <select {...campo('clase')}>
            <option value="permanente">Permanente</option>
            <option value="temporaria">Temporaria</option>
          </select>
        </label>
        {f.clase === 'temporaria' && (
          <label>
            <span className={labelCls}>Saldo que revierte</span>
            <select {...campo('saldoId')}>
              <option value="">Ninguno: es una diferencia nueva</option>
              {reversibles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.ejercicioOrigen} · {s.descripcion} ·{' '}
                  {importeFiscal(s.pendienteCentimos)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className={labelCls}>Efecto en la base</span>
          <select
            {...campo('sentido')}
            value={sentido}
            disabled={Boolean(reversion)}
          >
            <option value="aumenta">Aumenta la base</option>
            <option value="reduce">Reduce la base</option>
          </select>
        </label>
        <label>
          <span className={labelCls}>Importe (€)</span>
          <input inputMode="decimal" {...campo('importe')} />
        </label>
        <label>
          <span className={labelCls}>Referencia del documento</span>
          <input maxLength={240} {...campo('referencia')} />
        </label>
        <label className="sm:col-span-2">
          <span className={labelCls}>Motivo del ajuste</span>
          <input maxLength={500} {...campo('motivo')} />
        </label>
      </div>
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!listo || crear.isPending}
      >
        Proponer ajuste
      </button>
    </form>
  );
}

/* ───────────────────────────── reservas ───────────────────────────── */

export function Reservas({ usuarioId }: { usuarioId: string }) {
  const { can } = usePermisos();
  const [anular, setAnular] = useState<SaldoPendienteDto | null>(null);
  const q = useReservas(usuarioId);
  const anulacion = useCambio(
    (d: { id: string; version: number; motivo: string }, clave) =>
      sociedadesApi.anularReserva(d.id, d.motivo, d.version, clave),
    () => {
      setAnular(null);
      return 'Saldo anulado';
    },
    () => setAnular(null),
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Lo pendiente descuenta todos los 200 cerrados. Un saldo inicial no crea
        ningún asiento.
      </p>
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={4} />}
      {q.data && (
        <>
          <Tabla
            nombre="Saldos fiscales"
            columnas={[
              'Saldo',
              'Origen',
              'Límite',
              'Importe',
              'Pendiente',
              'Diferido pendiente',
              '',
            ]}
          >
            {q.data.saldos.map((s) => (
              <tr key={s.id}>
                <th scope="row" className={`${celda} text-left font-medium`}>
                  {CLASES_SALDO[s.clase]}
                  <span className="block text-xs font-normal text-slate-600">
                    {s.descripcion}
                  </span>
                </th>
                <td className={celda}>{s.ejercicioOrigen}</td>
                <td className={celda}>{s.ejercicioLimite ?? 'Sin límite'}</td>
                <td className={cifra}>{importeFiscal(s.importeCentimos)}</td>
                <td className={cifra}>{importeFiscal(s.pendienteCentimos)}</td>
                <td className={cifra}>
                  {importeFiscal(s.diferidoPendienteCentimos)}
                </td>
                <td className={celda}>
                  {s.modeloId
                    ? 'Nació de un 200'
                    : can('cambiarEstado', 'contabilidad') && (
                        <button
                          type="button"
                          className={btnGhostCls}
                          disabled={anulacion.isPending}
                          onClick={() => setAnular(s)}
                        >
                          Anular
                        </button>
                      )}
                </td>
              </tr>
            ))}
            {!q.data.saldos.length && (
              <SinFilas columnas={7} texto="Sin saldos fiscales." />
            )}
          </Tabla>
          {q.data.reversionNivelacion.length > 0 && (
            <Tabla
              nombre="Reversión de la nivelación"
              columnas={['Como tarde en', 'Importe que se suma a la base']}
            >
              {q.data.reversionNivelacion.map((r) => (
                <tr key={r.ejercicio}>
                  <th scope="row" className={`${celda} text-left font-medium`}>
                    {r.ejercicio}
                  </th>
                  <td className={cifra}>{importeFiscal(r.importeCentimos)}</td>
                </tr>
              ))}
            </Tabla>
          )}
        </>
      )}
      {can('crear', 'contabilidad') && <NuevaReserva />}
      {anular && (
        <DecisionModal
          titulo="Anular el saldo fiscal"
          descripcion={`${anular.descripcion}: ${importeFiscal(anular.importeCentimos)}.`}
          pideMotivo
          ocupado={anulacion.isPending}
          onCerrar={() => setAnular(null)}
          onConfirmar={(motivo) =>
            anulacion.mutate({
              id: anular.id,
              version: anular.version,
              motivo: motivo ?? '',
            })
          }
        />
      )}
    </div>
  );
}

const RESERVA_VACIA = {
  clase: 'base_negativa',
  origen: '',
  limite: '',
  importe: '',
  diferido: '',
  descripcion: '',
};

function NuevaReserva() {
  const [f, setF] = useState(RESERVA_VACIA);
  const anio = (v: string) => (/^\d{4}$/.test(v.trim()) ? Number(v) : NaN);
  const datos = saldoFiscalSchema.safeParse({
    clase: f.clase,
    ejercicioOrigen: anio(f.origen),
    ejercicioLimite: f.limite.trim() ? anio(f.limite) : null,
    importeCentimos: importeOCero(f.importe) ?? '',
    diferidoCentimos: f.diferido.trim()
      ? (importeOCero(f.diferido) ?? '')
      : '0',
    descripcion: f.descripcion,
  });
  // Con todo escrito, el motivo del rechazo; antes, solo el botón apagado.
  const motivo =
    !datos.success && f.origen && f.importe && f.descripcion
      ? datos.error.issues[0].message
      : null;
  const crear = useCambio(
    (d: SaldoFiscalInput, clave) => sociedadesApi.crearReserva(d, clave),
    () => {
      setF({ ...RESERVA_VACIA, clase: f.clase });
      return 'Saldo registrado';
    },
  );
  const campo = (k: keyof typeof RESERVA_VACIA) => ({
    className: fieldCls,
    value: f[k],
    onChange: (e: { target: { value: string } }) =>
      setF({ ...f, [k]: e.target.value }),
  });
  return (
    <form
      aria-label="Registrar saldo fiscal"
      className={formCls}
      onSubmit={(e) => {
        e.preventDefault();
        if (datos.success && !crear.isPending) crear.mutate(datos.data);
      }}
    >
      <h2 className="font-semibold">Registrar un saldo inicial o deducción</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          <span className={labelCls}>Clase de saldo</span>
          <select {...campo('clase')}>
            {CLASES_SALDO_FISCAL.map((c) => (
              <option key={c} value={c}>
                {CLASES_SALDO[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Ejercicio de origen</span>
          <input inputMode="numeric" {...campo('origen')} />
        </label>
        <label>
          <span className={labelCls}>Ejercicio límite, si caduca</span>
          <input inputMode="numeric" {...campo('limite')} />
        </label>
        <label>
          <span className={labelCls}>Importe del saldo (€)</span>
          <input inputMode="decimal" {...campo('importe')} />
        </label>
        <label>
          <span className={labelCls}>
            Impuesto diferido ya contabilizado (€)
          </span>
          <input inputMode="decimal" {...campo('diferido')} />
        </label>
        <label>
          <span className={labelCls}>Descripción</span>
          <input maxLength={240} {...campo('descripcion')} />
        </label>
      </div>
      {motivo && (
        <p role="alert" className="text-red-700">
          {motivo}
        </p>
      )}
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!datos.success || crear.isPending}
      >
        Registrar saldo
      </button>
    </form>
  );
}
