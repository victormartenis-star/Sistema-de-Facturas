'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  cerrarModeloSchema,
  pagoModeloSchema,
  periodoFiscal,
  presentarModeloSchema,
  hoyMadrid,
  type CerrarModeloInput,
  type DeclaracionFiscalDto,
  type ModeloFiscal,
  type ModeloFiscalDto,
  type RegimenFiscalDto,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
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
  declaracionPorPagar,
  importeFiscal,
  MODELOS,
  modelosAplicables,
  periodoInicial,
  periodosDeModelo,
  textoAviso,
  textoPeriodo,
} from '@/lib/fiscal';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { Tabla } from '../liquidez/paneles';
import { DetalleModelo } from './borrador';
import {
  AvisoError,
  celda,
  cifra,
  Estado,
  SelectorPeriodo,
  SinFilas,
} from './comunes';

export function Modelos({
  regimen,
  usuarioId,
}: {
  regimen: RegimenFiscalDto;
  usuarioId: string;
}) {
  const [modelo, setModelo] = useState<ModeloFiscal>('303');
  const [periodo, setPeriodo] = useState(() =>
    periodoInicial(periodosDeModelo('303', regimen), hoyMadrid()),
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          <span className={labelCls}>Modelo</span>
          <select
            className={`${selectCls} w-full`}
            value={modelo}
            onChange={(e) => {
              const m = e.target.value as ModeloFiscal;
              const periodos = periodosDeModelo(m, regimen);
              setModelo(m);
              if (!periodos.includes(periodo))
                setPeriodo(periodoInicial(periodos, hoyMadrid()));
            }}
          >
            {modelosAplicables(regimen).map((m) => (
              <option key={m} value={m}>
                {MODELOS[m]}
              </option>
            ))}
          </select>
        </label>
        <SelectorPeriodo
          periodos={periodosDeModelo(modelo, regimen)}
          valor={periodo}
          cambiar={setPeriodo}
        />
      </div>
      <Periodo
        key={`${modelo}|${periodo}`}
        modelo={modelo}
        periodo={periodo}
        regimen={regimen}
        usuarioId={usuarioId}
      />
    </div>
  );
}

type Accion = 'cerrar' | 'presentar' | 'reabrir' | 'pagar';

function Periodo({
  modelo,
  periodo,
  regimen,
  usuarioId,
}: {
  modelo: ModeloFiscal;
  periodo: string;
  regimen: RegimenFiscalDto;
  usuarioId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [claves] = useState(() => clavesPorPeticion());
  const [devolucion, setDevolucion] = useState(false);
  const [accion, setAccion] = useState<Accion | null>(null);
  const p = periodoFiscal(periodo);
  const admiteDevolucion =
    modelo === '303' && (p.ultimo || regimen.devolucionMensual);
  const terminado = p.hasta < hoyMadrid();

  const q = useQuery({
    queryKey: ['fiscal', 'modelo', usuarioId, modelo, periodo, devolucion],
    queryFn: () => fiscalApi.modelo(modelo, periodo, devolucion),
    retry: false,
  });
  const declaraciones = q.data?.declaraciones ?? [];
  const ultima = declaraciones.at(-1);
  const cerrada = ultima && ultima.estado !== 'borrador' ? ultima : undefined;
  // Ya cerrado se enseña lo congelado, no un cálculo nuevo.
  const congelada = useQuery({
    queryKey: [
      'fiscal',
      'declaracion',
      usuarioId,
      cerrada?.id,
      cerrada?.huella,
    ],
    queryFn: () => fiscalApi.declaracion(cerrada!.id),
    enabled: Boolean(cerrada),
    retry: false,
  });
  const porPagar = declaracionPorPagar(declaraciones);
  const borrador = cerrada ? congelada.data?.borrador : q.data?.borrador;

  const refrescar = () => qc.invalidateQueries({ queryKey: ['fiscal'] });
  const ejecutar = useMutation({
    mutationFn: ({
      paso,
      datos,
      version,
    }: {
      paso: 'cerrar' | 'presentado' | 'reabrir' | 'pago';
      datos: object;
      version?: number;
      mensaje: string;
    }) =>
      fiscalApi.paso(
        modelo,
        periodo,
        paso,
        datos,
        version,
        claves.de([paso, datos, version]),
      ),
    onSuccess: async (_r, v) => {
      claves.completar([v.paso, v.datos, v.version]);
      setAccion(null);
      toast(v.mensaje);
      await refrescar();
    },
    onError: (e) => {
      setAccion(null);
      avisar(e, refrescar);
    },
  });
  const boton = (a: Accion, texto: string, principal = false) => (
    <button
      type="button"
      className={principal ? btnPrimaryCls : btnGhostCls}
      disabled={ejecutar.isPending}
      onClick={() => setAccion(a)}
    >
      {texto}
    </button>
  );

  return (
    <div className="space-y-4">
      <AvisoError error={q.error ?? congelada.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {q.data && (
        <section
          aria-label="Estado del modelo"
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
        >
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">
              {MODELOS[modelo]} · {textoPeriodo(periodo)}
            </span>
            <Estado estado={ultima?.estado ?? 'sin_preparar'} />
          </p>
          {!cerrada && q.data.borrador.avisos.length > 0 && (
            <ul
              aria-label="Avisos del borrador"
              className="list-disc pl-5 text-amber-900"
            >
              {q.data.borrador.avisos.map((a) => (
                <li key={a}>{textoAviso(a)}</li>
              ))}
            </ul>
          )}
          {!cerrada && admiteDevolucion && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={devolucion}
                onChange={(e) => setDevolucion(e.target.checked)}
              />
              Pedir la devolución en vez de compensar
            </label>
          )}
          {!terminado && (
            <p className="text-slate-600">
              El periodo aún no ha terminado: el borrador es provisional.
            </p>
          )}
          {cerrada?.estado === 'revisado' && (
            <p className="text-slate-600">
              {cerrada.cerradoPor === usuarioId
                ? 'Lo cerraste tú: debe presentarlo otra persona.'
                : 'Cerrado y pendiente de presentar.'}
            </p>
          )}
          {gestiona && (
            <div className="flex flex-wrap gap-2">
              {!cerrada &&
                terminado &&
                boton('cerrar', 'Cerrar el modelo', true)}
              {cerrada?.estado === 'revisado' &&
                cerrada.cerradoPor !== usuarioId &&
                boton('presentar', 'Anotar la presentación', true)}
              {porPagar && boton('pagar', textoPago(porPagar))}
              {cerrada &&
                boton(
                  'reabrir',
                  cerrada.estado === 'revisado'
                    ? 'Reabrir'
                    : 'Abrir rectificativa',
                )}
            </div>
          )}
        </section>
      )}
      {declaraciones.length > 0 && (
        <Declaraciones declaraciones={declaraciones} />
      )}
      {borrador && <DetalleModelo b={borrador} usuarioId={usuarioId} />}

      {accion === 'cerrar' && q.data && (
        <Cerrar
          datos={q.data}
          devolucion={admiteDevolucion && devolucion}
          usuarioId={usuarioId}
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(datos) =>
            ejecutar.mutate({
              paso: 'cerrar',
              datos,
              mensaje: 'Modelo cerrado. Debe presentarlo otra persona.',
            })
          }
        />
      )}
      {accion === 'presentar' && cerrada && (
        <DosCampos
          titulo="Anotar la presentación"
          descripcion="Anota la presentación ya hecha en la AEAT. El ERP no envía nada."
          campo="Justificante"
          fechaMinima={p.hasta}
          valido={(justificante, fecha) =>
            presentarModeloSchema.safeParse({ justificante, fecha }).success
          }
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(justificante, fecha) =>
            ejecutar.mutate({
              paso: 'presentado',
              datos: { justificante, fecha },
              version: cerrada.version,
              mensaje: 'Presentación anotada',
            })
          }
        />
      )}
      {accion === 'pagar' && porPagar && (
        <DosCampos
          titulo={textoPago(porPagar)}
          descripcion={`Importe: ${importeFiscal(porPagar.importeCentimos)}. Solo contabiliza: no ordena ninguna transferencia.`}
          campo="Cuenta de tesorería (57…)"
          fechaMinima={p.hasta}
          valido={(cuenta, fecha) =>
            pagoModeloSchema.safeParse({ cuenta, fecha }).success
          }
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(cuenta, fecha) =>
            ejecutar.mutate({
              paso: 'pago',
              datos: { cuenta, fecha },
              version: porPagar.version,
              mensaje: 'Asiento del modelo contabilizado',
            })
          }
        />
      )}
      {accion === 'reabrir' && cerrada && (
        <DecisionModal
          titulo={
            cerrada.estado === 'revisado'
              ? 'Reabrir el modelo'
              : 'Abrir una rectificativa'
          }
          descripcion={
            cerrada.estado === 'revisado'
              ? 'Vuelve a borrador y se anula su asiento de liquidación.'
              : 'Lo presentado no cambia. La rectificativa solo contabiliza la diferencia.'
          }
          pideMotivo
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(motivo) =>
            ejecutar.mutate({
              paso: 'reabrir',
              datos: { motivo },
              version: cerrada.version,
              mensaje:
                cerrada.estado === 'revisado'
                  ? 'Modelo reabierto'
                  : 'Rectificativa abierta',
            })
          }
        />
      )}
    </div>
  );
}

const textoPago = (d: DeclaracionFiscalDto) =>
  d.importeCentimos?.startsWith('-')
    ? 'Contabilizar el cobro'
    : 'Contabilizar el pago';

function Declaraciones({
  declaraciones,
}: {
  declaraciones: readonly DeclaracionFiscalDto[];
}) {
  return (
    <Tabla
      nombre="Declaraciones del periodo"
      columnas={['N.º', 'Estado', 'Importe', 'Justificante', 'Pago', 'Notas']}
    >
      {declaraciones.map((d) => (
        <tr key={d.id}>
          <th scope="row" className={`${celda} text-left font-medium`}>
            {d.secuencia}
            {d.rectificaId && ' (rectificativa)'}
          </th>
          <td className={celda}>
            <Estado estado={d.estado} />
          </td>
          <td className={cifra}>{importeFiscal(d.importeCentimos)}</td>
          <td className={celda}>
            {d.justificante
              ? `${d.justificante} · ${d.fechaPresentacion}`
              : '—'}
          </td>
          <td className={celda}>{d.asientoPagoId ? 'Contabilizado' : '—'}</td>
          <td className={celda}>
            {[
              d.motivoDescuadre && `Descuadre: ${d.motivoDescuadre}`,
              d.motivoReapertura && `Reapertura: ${d.motivoReapertura}`,
            ]
              .filter(Boolean)
              .join(' · ') || '—'}
            {d.huella && (
              <span
                className="block font-mono text-xs text-slate-500"
                title={d.huella}
              >
                {d.huella.slice(0, 12)}…
              </span>
            )}
          </td>
        </tr>
      ))}
      {!declaraciones.length && (
        <SinFilas columnas={6} texto="Sin declaraciones." />
      )}
    </Tabla>
  );
}

/** Cierra el borrador que se está viendo: viaja su huella. */
function Cerrar({
  datos,
  devolucion,
  usuarioId,
  ocupado,
  onCerrar,
  onConfirmar,
}: {
  datos: ModeloFiscalDto;
  devolucion: boolean;
  usuarioId: string;
  ocupado: boolean;
  onCerrar: () => void;
  onConfirmar: (d: CerrarModeloInput) => void;
}) {
  const { modelo, periodo, hasta } = datos.borrador;
  const [fecha, setFecha] = useState(hasta);
  const [motivo, setMotivo] = useState('');
  const cuadre = useQuery({
    queryKey: ['fiscal', 'conciliacion', usuarioId, periodo],
    queryFn: () => fiscalApi.conciliacion(periodo),
    enabled: modelo === '303',
    retry: false,
  });
  const descuadres = (cuadre.data?.filas ?? []).filter(
    (f) =>
      (f.cuenta === '472' || f.cuenta === '477') &&
      f.diferenciaCentimos !== '0',
  );
  const r = cerrarModeloSchema.safeParse({
    huella: datos.huella,
    devolucion,
    fechaAsiento: fecha,
    ...(descuadres.length > 0 && { motivoDescuadre: motivo }),
  });
  const listo =
    r.success && fecha >= hasta && fecha <= hoyMadrid() && !cuadre.isLoading;
  return (
    <Modal open title="Cerrar el modelo" onClose={onCerrar}>
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (listo && !ocupado) onConfirmar(r.data);
        }}
      >
        <p className="text-slate-600">
          Se cierra el borrador que estás viendo.
          {modelo === '303' &&
            ' Se contabiliza la liquidación y ya no se podrán registrar facturas de este periodo.'}
        </p>
        <AvisoError error={cuadre.error} />
        {modelo === '303' && (
          <label className="block">
            <span className={labelCls}>Fecha del asiento</span>
            <input
              type="date"
              min={hasta}
              max={hoyMadrid()}
              className={fieldCls}
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
            />
          </label>
        )}
        {descuadres.length > 0 && (
          <>
            <div
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900"
            >
              Los libros no cuadran con el mayor:{' '}
              {descuadres
                .map(
                  (f) =>
                    `${f.cuenta} difiere en ${importeFiscal(f.diferenciaCentimos)}`,
                )
                .join('; ')}
              .
            </div>
            <label className="block">
              <span className={labelCls}>Explicación de la diferencia</span>
              <textarea
                className={fieldCls}
                rows={2}
                maxLength={500}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
              />
            </label>
          </>
        )}
        <Botones ocupado={ocupado} listo={listo} onCerrar={onCerrar} />
      </form>
    </Modal>
  );
}

export function DosCampos({
  titulo,
  descripcion,
  campo,
  fechaMinima,
  valido,
  ocupado,
  onCerrar,
  onConfirmar,
}: {
  titulo: string;
  descripcion: string;
  campo: string;
  fechaMinima: string;
  valido: (texto: string, fecha: string) => boolean;
  ocupado: boolean;
  onCerrar: () => void;
  onConfirmar: (texto: string, fecha: string) => void;
}) {
  const [texto, setTexto] = useState('');
  const [fecha, setFecha] = useState(hoyMadrid);
  const listo =
    valido(texto.trim(), fecha) && fecha > fechaMinima && fecha <= hoyMadrid();
  return (
    <Modal open title={titulo} onClose={onCerrar}>
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (listo && !ocupado) onConfirmar(texto.trim(), fecha);
        }}
      >
        <p className="text-slate-600">{descripcion}</p>
        <label className="block">
          <span className={labelCls}>{campo}</span>
          <input
            className={fieldCls}
            maxLength={60}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
        </label>
        <label className="block">
          <span className={labelCls}>Fecha</span>
          <input
            type="date"
            max={hoyMadrid()}
            className={fieldCls}
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </label>
        <Botones ocupado={ocupado} listo={listo} onCerrar={onCerrar} />
      </form>
    </Modal>
  );
}

function Botones({
  ocupado,
  listo,
  onCerrar,
}: {
  ocupado: boolean;
  listo: boolean;
  onCerrar: () => void;
}) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={btnGhostCls} onClick={onCerrar}>
        Cancelar
      </button>
      <button
        type="submit"
        className={`${btnPrimaryCls} disabled:opacity-50`}
        disabled={!listo || ocupado}
      >
        Confirmar
      </button>
    </div>
  );
}
