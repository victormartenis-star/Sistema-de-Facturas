'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  pagoModeloSchema,
  presentarModeloSchema,
  hoyMadrid,
  type DeclaracionSociedadesDto,
  type PagosFraccionadosDto,
  type PeriodoFraccionado,
} from '@erp/shared';
import { DecisionModal } from '@/components/decision-modal';
import { useAvisarError, useToast } from '@/components/toast';
import { btnGhostCls, btnPrimaryCls, TableSkeleton } from '@/components/ui';
import { sociedadesApi, type PasoSociedades } from '@/lib/api';
import { importeFiscal } from '@/lib/fiscal';
import { clavesPorPeticion } from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { bloquea, finModelo } from '@/lib/sociedades';
import { AvisoError, celda, cifra, Estado } from '../fiscal/comunes';
import { DosCampos } from '../fiscal/modelos';
import { Tabla } from '../liquidez/paneles';
import {
  Avisos,
  FormularioDecisiones,
  Liquidacion,
  SIN_DECIDIR,
} from './comunes';

type Accion = 'cerrar' | 'presentar' | 'reabrir' | 'pagar';
const textoPago = (importe: string) =>
  importe.startsWith('-') ? 'Contabilizar el cobro' : 'Contabilizar el pago';

/** Estado de un modelo y sus pasos: cerrar, presentar, pagar y reabrir. */
function Ciclo({
  ejercicio,
  periodo,
  declaracion: d,
  avisos,
  cierre,
  descripcionCierre,
  usuarioId,
  children,
}: {
  ejercicio: number;
  /** Nulo en el 200. */
  periodo: PeriodoFraccionado | null;
  declaracion: DeclaracionSociedadesDto | null;
  avisos: readonly string[];
  /** Cuerpo del cierre: la huella del borrador que se ve y sus decisiones. */
  cierre: object;
  descripcionCierre: string;
  usuarioId: string;
  children?: React.ReactNode;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const gestiona = can('cambiarEstado', 'contabilidad');
  const [claves] = useState(() => clavesPorPeticion());
  const [accion, setAccion] = useState<Accion | null>(null);
  const titulo = periodo === null ? `200 · ${ejercicio}` : `202 · ${periodo}`;
  const fin = finModelo(ejercicio, periodo);
  const terminado = fin < hoyMadrid();
  const refrescar = () => qc.invalidateQueries({ queryKey: ['sociedades'] });
  const ejecutar = useMutation({
    mutationFn: ({
      paso,
      datos,
      version,
    }: {
      paso: PasoSociedades;
      datos: object;
      version?: number;
      mensaje: string;
    }) =>
      sociedadesApi.paso(
        ejercicio,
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
  const porPagar =
    d?.estado === 'presentado' && !d.asientoPagoId && d.importeCentimos !== '0';
  return (
    <section
      aria-label={`Modelo ${titulo}`}
      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{titulo}</span>
        <Estado
          estado={!d || d.estado === 'anulado' ? 'sin_preparar' : d.estado}
        />
      </p>
      {children}
      <Avisos avisos={avisos} />
      {!terminado && (
        <p className="text-slate-600">
          El periodo aún no ha terminado: el borrador es provisional.
        </p>
      )}
      {d?.desfasada && (d.estado === 'revisado' || periodo === null) && (
        <p role="status" className="text-red-800">
          El mayor o los ajustes han cambiado desde el cierre.{' '}
          {d.estado === 'revisado'
            ? 'Reabre el modelo y ciérralo de nuevo.'
            : 'Está presentado y no se puede reabrir: consúltalo con la asesoría.'}
        </p>
      )}
      {d?.estado === 'revisado' && (
        <p className="text-slate-600">
          {d.cerradoPor === usuarioId
            ? 'Lo cerraste tú: debe presentarlo otra persona.'
            : 'Cerrado y pendiente de presentar.'}
        </p>
      )}
      {d?.justificante && (
        <p>
          Justificante {d.justificante} · {d.fechaPresentacion} ·{' '}
          {d.asientoPagoId ? 'pago contabilizado' : 'sin pago contabilizado'}
        </p>
      )}
      {gestiona && (
        <div className="flex flex-wrap gap-2">
          {!d &&
            terminado &&
            !bloquea(avisos) &&
            boton('cerrar', 'Cerrar el modelo', true)}
          {d?.estado === 'revisado' &&
            d.cerradoPor !== usuarioId &&
            !d.desfasada &&
            boton('presentar', 'Anotar la presentación', true)}
          {d?.estado === 'revisado' && boton('reabrir', 'Reabrir')}
          {porPagar && boton('pagar', textoPago(d.importeCentimos))}
        </div>
      )}

      {accion === 'cerrar' && (
        <DecisionModal
          titulo={`Cerrar el ${titulo}`}
          descripcion={descripcionCierre}
          pideMotivo={false}
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={() =>
            ejecutar.mutate({
              paso: 'cerrar',
              datos: cierre,
              mensaje: 'Modelo cerrado. Debe presentarlo otra persona.',
            })
          }
        />
      )}
      {accion === 'presentar' && d && (
        <DosCampos
          titulo="Anotar la presentación"
          descripcion="Anota la presentación ya hecha en la AEAT. El ERP no envía nada y no se puede deshacer."
          campo="Justificante"
          fechaMinima={fin}
          valido={(justificante, fecha) =>
            presentarModeloSchema.safeParse({ justificante, fecha }).success
          }
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(justificante, fecha) =>
            ejecutar.mutate({
              paso: 'presentado',
              datos: { justificante, fecha },
              version: d.version,
              mensaje: 'Presentación anotada',
            })
          }
        />
      )}
      {accion === 'pagar' && d && (
        <DosCampos
          titulo={textoPago(d.importeCentimos)}
          descripcion={`Importe: ${importeFiscal(d.importeCentimos)}. Solo contabiliza: no ordena ninguna transferencia.${periodo === null ? '' : ` La fecha debe ser de ${ejercicio}.`}`}
          campo="Cuenta de tesorería (57…)"
          fechaMinima={fin}
          valido={(cuenta, fecha) =>
            pagoModeloSchema.safeParse({ cuenta, fecha }).success &&
            // El pago a cuenta se salda en la 473 de su ejercicio.
            (periodo === null || fecha <= `${ejercicio}-12-31`)
          }
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(cuenta, fecha) =>
            ejecutar.mutate({
              paso: 'pago',
              datos: { cuenta, fecha },
              version: d.version,
              mensaje: 'Asiento del modelo contabilizado',
            })
          }
        />
      )}
      {accion === 'reabrir' && d && (
        <DecisionModal
          titulo="Reabrir el modelo"
          descripcion={
            periodo === null
              ? 'Vuelve a borrador: se anula su asiento y se devuelven los saldos fiscales usados.'
              : 'Vuelve a borrador.'
          }
          pideMotivo
          ocupado={ejecutar.isPending}
          onCerrar={() => setAccion(null)}
          onConfirmar={(motivo) =>
            ejecutar.mutate({
              paso: 'reabrir',
              datos: { motivo },
              version: d.version,
              mensaje: 'Modelo reabierto',
            })
          }
        />
      )}
    </section>
  );
}

export function Modelo200({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const [decisiones, setDecisiones] = useState(SIN_DECIDIR);
  const q = useQuery({
    queryKey: ['sociedades', 'modelo-200', usuarioId, ejercicio, decisiones],
    queryFn: () => sociedadesApi.modelo200(ejercicio, decisiones),
    retry: false,
    // Al recalcular no desaparece lo que se está viendo.
    placeholderData: (anterior) => anterior,
  });
  const m = q.data;
  const b = m?.borrador;
  return (
    <div className="space-y-4">
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {m && b && (
        <>
          {!m.declaracion && (
            <FormularioDecisiones
              nombre="Decisiones de la liquidación"
              boton="Recalcular el borrador"
              ocupado={q.isFetching}
              inicial={decisiones}
              onAplicar={setDecisiones}
            />
          )}
          {!q.isPlaceholderData && (
            <Ciclo
              key={m.huella}
              ejercicio={ejercicio}
              periodo={null}
              declaracion={m.declaracion}
              avisos={b.avisos}
              cierre={{ ...decisiones, huella: m.huella }}
              descripcionCierre={`Se contabiliza el impuesto a 31-12-${ejercicio} y se mueven los saldos fiscales. Cuota diferencial: ${importeFiscal(b.liquidacion.cuotaDiferencialCentimos)}.`}
              usuarioId={usuarioId}
            >
              <p className="text-slate-600">{b.norma}</p>
            </Ciclo>
          )}
          <Liquidacion nombre="Liquidación del 200" l={b.liquidacion} />
          {(!m.declaracion || m.declaracion.desfasada) && (
            <Tabla
              nombre={
                m.declaracion
                  ? 'Asiento que correspondería hoy'
                  : 'Asiento previsto'
              }
              columnas={['Cuenta', 'Debe', 'Haber']}
            >
              {m.asiento.map((a) => {
                const haber = a.importeCentimos.startsWith('-');
                const importe = importeFiscal(
                  a.importeCentimos.replace('-', ''),
                );
                return (
                  <tr key={a.cuenta}>
                    <th scope="row" className={`${celda} text-left font-mono`}>
                      {a.cuenta}
                    </th>
                    <td className={cifra}>{haber ? '' : importe}</td>
                    <td className={cifra}>{haber ? importe : ''}</td>
                  </tr>
                );
              })}
            </Tabla>
          )}
          <Tabla
            nombre="Casillas del 200"
            columnas={['Casilla', 'Concepto', 'Importe']}
          >
            {b.casillas.map((c) => (
              <tr key={c.casilla}>
                <th scope="row" className={`${celda} text-left font-mono`}>
                  {c.casilla}
                </th>
                <td className={celda}>{c.concepto}</td>
                <td className={cifra}>{importeFiscal(c.importeCentimos)}</td>
              </tr>
            ))}
          </Tabla>
          <p className="text-sm text-slate-600">
            La numeración de las casillas es orientativa hasta que la valide la
            asesoría.
          </p>
        </>
      )}
    </div>
  );
}

const MODALIDADES = {
  cuota: 'Sobre la cuota del último ejercicio presentado',
  base: 'Sobre la base del ejercicio en curso',
};

export function PagosFraccionados({
  ejercicio,
  usuarioId,
}: {
  ejercicio: number;
  usuarioId: string;
}) {
  const q = useQuery({
    queryKey: ['sociedades', 'pagos-fraccionados', usuarioId, ejercicio],
    queryFn: () => sociedadesApi.fraccionados(ejercicio),
    retry: false,
  });
  return (
    <div className="space-y-4">
      <AvisoError error={q.error} />
      {q.isLoading && <TableSkeleton rows={6} />}
      {q.data?.periodos.map((p) => (
        <Ciclo
          key={`${p.periodo}|${p.huella}`}
          ejercicio={ejercicio}
          periodo={p.periodo}
          declaracion={p.declaracion}
          avisos={p.borrador.avisos}
          cierre={{ huella: p.huella }}
          descripcionCierre={`Importe: ${importeFiscal(p.borrador.importeCentimos)}. Nada se contabiliza hasta su pago.`}
          usuarioId={usuarioId}
        >
          <DetallePago p={p} />
        </Ciclo>
      ))}
    </div>
  );
}

function DetallePago({ p }: { p: PagosFraccionadosDto['periodos'][number] }) {
  const { borrador: b } = p;
  const filas: [string, string | undefined][] = [
    ['Base acumulada', b.baseCentimos],
    ['Retenciones', b.retencionesCentimos],
    ['Pago mínimo', b.minimoCentimos],
  ];
  return (
    <>
      <p className="text-lg font-semibold tabular-nums">
        {/* Sin un dato de partida, cero no es el importe: es que falta. */}
        {b.avisos.some((a) => a.startsWith('FALTA_'))
          ? 'Sin calcular'
          : importeFiscal(b.importeCentimos)}
      </p>
      <p className="text-slate-600">
        {b.modalidad === null
          ? 'Modalidad sin determinar'
          : MODALIDADES[b.modalidad]}
        {filas
          .filter(([, v]) => v !== undefined)
          .map(([texto, v]) => ` · ${texto}: ${importeFiscal(v ?? null)}`)
          .join('')}
      </p>
      {p.insuficienteCentimos !== '0' && (
        <p role="status" className="text-amber-900">
          Con los datos de hoy faltarían {importeFiscal(p.insuficienteCentimos)}
          .
        </p>
      )}
    </>
  );
}
