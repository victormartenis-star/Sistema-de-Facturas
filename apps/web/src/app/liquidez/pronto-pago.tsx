'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ofertaProntoPagoSchema,
  simulacionProntoPagoSchema,
  type CicloCajaQuery,
  type DecisionOfertaInput,
  type OfertaProntoPagoDto,
  type OfertaProntoPagoInput,
} from '@erp/shared';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { KpiCard } from '@/components/kpi-card';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  inputCls,
  labelCls,
  selectCls,
  TableSkeleton,
} from '@/components/ui';
import { liquidezApi } from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { textoDeError } from '@/lib/errores';
import { pctBps } from '@/lib/importes';
import {
  candidatasProntoPago,
  clavesPorPeticion,
  dias,
  ESTADOS_OFERTA,
  importe,
  pctABps,
  puedeDecidir,
} from '@/lib/liquidez';
import { usePermisos } from '@/lib/permisos';
import { Tabla } from './paneles';

type Decision = DecisionOfertaInput['estado'];
const DECISIONES: [Decision, string][] = [
  ['aceptada', 'Aceptar'],
  ['rechazada', 'Rechazar'],
  ['anulada', 'Anular'],
];
const celda = 'px-3 py-2.5';
const cifra = `${celda} whitespace-nowrap tabular-nums`;

export function ProntoPago({
  q,
  usuarioId,
  ambito,
}: {
  q: CicloCajaQuery;
  usuarioId: string;
  ambito: readonly unknown[];
}) {
  const cliente = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const { can } = usePermisos();
  const gestion = can('cambiarEstado', 'propuesta_pago');
  const [claves] = useState(() => clavesPorPeticion());
  const [vencimientoId, setVencimiento] = useState('');
  const [fechaPago, setFechaPago] = useState('');
  const [descuento, setDescuento] = useState('');
  const [coste, setCoste] = useState('');
  const [decision, setDecision] = useState<{
    oferta: OfertaProntoPagoDto;
    estado: Decision;
    titulo: string;
  } | null>(null);

  const filtros = { terceroId: q.terceroId, obra: q.obra, centro: q.centro };
  const ofertas = useQuery({
    queryKey: [...ambito, 'ofertas', filtros],
    queryFn: () => liquidezApi.ofertas(filtros),
    retry: false,
  });
  // La oferta cubre el vencimiento entero. Con obra o centro la cartera solo
  // trae la parte imputada, así que el nominal se lee sin esa dimensión.
  const consulta: CicloCajaQuery = {
    ...q,
    obra: undefined,
    centro: undefined,
    metodo: 'transaccional',
    pagina: 1,
    limite: 500,
  };
  const cartera = useQuery({
    queryKey: [...ambito, 'candidatas', consulta],
    queryFn: () => liquidezApi.periodos(consulta),
    enabled: gestion,
    retry: false,
  });
  const candidatas = candidatasProntoPago(cartera.data?.detalle.datos ?? []);
  const elegida = candidatas.find((c) => c.vencimientoId === vencimientoId);
  const condiciones = {
    fechaPago,
    descuentoBps: pctABps(descuento),
    costeFinanciacionBps: pctABps(coste),
  };
  const datos = elegida
    ? simulacionProntoPagoSchema.safeParse({
        ...condiciones,
        nominalCentimos: elegida.importeCentimos,
        fechaVencimiento: elegida.fechaVencimiento,
      })
    : null;
  const peticion = ofertaProntoPagoSchema.safeParse({
    ...condiciones,
    vencimientoId,
  });
  const simular = useMutation({
    mutationFn: liquidezApi.simular,
    onError: (e) => avisar(e),
  });
  const recargar = () => cliente.invalidateQueries({ queryKey: ambito });
  const crear = useMutation({
    mutationFn: (d: OfertaProntoPagoInput) =>
      liquidezApi.crearOferta(d, claves.de(d)),
    onSuccess: async (_r, d) => {
      claves.completar(d);
      setVencimiento('');
      simular.reset();
      toast('Oferta registrada. Debe aceptarla otra persona.');
      await recargar();
    },
    onError: (e) => avisar(e, recargar),
  });
  const decidir = useMutation({
    mutationFn: ({ oferta: o, estado }: NonNullable<typeof decision>) =>
      liquidezApi.decidirOferta(
        o.id,
        { estado },
        o.version,
        claves.de([o.id, o.version, estado]),
      ),
    onSuccess: async (_r, { oferta: o, estado }) => {
      claves.completar([o.id, o.version, estado]);
      setDecision(null);
      toast(`Oferta ${ESTADOS_OFERTA[estado].toLowerCase()}`);
      await recargar();
    },
    onError: (e) => {
      setDecision(null);
      avisar(e, recargar);
    },
  });
  // Cualquier cambio en el formulario invalida la simulación mostrada.
  const vigente =
    datos?.success &&
    JSON.stringify(simular.variables) === JSON.stringify(datos.data)
      ? simular.data
      : undefined;
  const error = ofertas.error ?? cartera.error;

  return (
    <div className="space-y-5">
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {textoDeError(error)} {refSoporte(error)}
        </p>
      )}
      {gestion && (
        <form
          aria-label="Simulador de pronto pago"
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (datos?.success) simular.mutate(datos.data);
          }}
        >
          <h2 className="font-semibold">Simular y proponer un pronto pago</h2>
          <p className="text-sm text-slate-600">
            La oferta cubre el vencimiento completo, aunque filtres por obra o
            centro. Aceptarla no ejecuta el pago ni genera asientos.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="min-w-0">
              <span className={labelCls}>Vencimiento pendiente</span>
              <select
                className={`${selectCls} w-full`}
                value={vencimientoId}
                onChange={(e) => setVencimiento(e.target.value)}
              >
                <option value="">
                  {candidatas.length
                    ? 'Selecciona un vencimiento'
                    : 'Sin vencimientos por anticipar'}
                </option>
                {candidatas.map((c) => (
                  <option key={c.vencimientoId} value={c.vencimientoId}>
                    {`${c.facturaNumero} · ${c.terceroNombre} · ${importe(c.importeCentimos, cartera.data?.moneda ?? 'EUR')} · vence ${c.fechaVencimiento}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className={labelCls}>Fecha de pago</span>
              <input
                type="date"
                className={`${inputCls} w-full`}
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
              />
            </label>
            <label className="min-w-0">
              <span className={labelCls}>Descuento (%)</span>
              <input
                inputMode="decimal"
                className={`${inputCls} w-full`}
                placeholder="2,00"
                value={descuento}
                onChange={(e) => setDescuento(e.target.value)}
              />
            </label>
            <label className="min-w-0">
              <span className={labelCls}>Coste anual de la caja (%)</span>
              <input
                inputMode="decimal"
                className={`${inputCls} w-full`}
                placeholder="5,00"
                value={coste}
                onChange={(e) => setCoste(e.target.value)}
              />
            </label>
          </div>
          {cartera.data && cartera.data.detalle.total > consulta.limite && (
            <p role="status" className="text-sm text-amber-800">
              Solo se revisan los primeros {consulta.limite} movimientos de la
              cartera. Filtra por tercero para encontrar los demás vencimientos.
            </p>
          )}
          {elegida && fechaPago && descuento && coste && !datos?.success && (
            <p role="status" className="text-sm text-amber-800">
              El pago debe ser anterior al {elegida.fechaVencimiento} y los
              porcentajes, válidos y con dos decimales como máximo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={`${btnPrimaryCls} disabled:opacity-50`}
              disabled={!datos?.success || simular.isPending}
            >
              Simular
            </button>
            <button
              type="button"
              className={`${btnGhostCls} disabled:opacity-50`}
              disabled={!vigente || !peticion.success || crear.isPending}
              onClick={() => peticion.success && crear.mutate(peticion.data)}
            >
              Registrar oferta
            </button>
          </div>
          {vigente && (
            <div
              role="group"
              aria-label="Resultado de la simulación"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <KpiCard
                etiqueta="Descuento"
                valor={importe(vigente.descuentoCentimos, vigente.moneda)}
                detalle={`${dias(vigente.diasAnticipo)} de anticipo`}
              />
              <KpiCard
                etiqueta="Importe a pagar"
                valor={importe(vigente.netoCentimos, vigente.moneda)}
              />
              <KpiCard
                etiqueta="Ahorro neto"
                valor={importe(vigente.ahorroNetoCentimos, vigente.moneda)}
                tono={vigente.conviene ? 'bueno' : 'malo'}
                detalle={vigente.conviene ? 'Conviene' : 'No conviene'}
              />
              <KpiCard
                etiqueta="Rentabilidad anual"
                valor={pctBps(vigente.rentabilidadAnualBps)}
              />
            </div>
          )}
        </form>
      )}
      {ofertas.isLoading && <TableSkeleton rows={3} />}
      {ofertas.data && (
        <Tabla
          nombre="Ofertas de pronto pago"
          columnas={[
            'Factura',
            'Proveedor',
            'Nominal',
            'Pago',
            'Vencimiento',
            'Descuento',
            'Ahorro neto',
            'Estado',
            'Acciones',
          ]}
        >
          {ofertas.data.map((o) => (
            <tr key={o.id}>
              <th scope="row" className={`${celda} text-left font-medium`}>
                {o.facturaNumero}
              </th>
              <td className={celda}>{o.terceroNombre}</td>
              <td className={cifra}>{importe(o.nominalCentimos, o.moneda)}</td>
              <td className={cifra}>{o.fechaPago}</td>
              <td className={cifra}>{o.fechaVencimiento}</td>
              <td className={cifra}>{pctBps(o.descuentoBps)}</td>
              <td className={cifra}>
                {importe(o.simulacion.ahorroNetoCentimos, o.moneda)}
              </td>
              <td className={celda}>{ESTADOS_OFERTA[o.estado]}</td>
              <td className={celda}>
                <div className="flex flex-wrap items-center gap-1">
                  {DECISIONES.filter(([e]) =>
                    puedeDecidir(o, e, gestion, usuarioId),
                  ).map(([estado, titulo]) => (
                    <button
                      key={estado}
                      type="button"
                      className={btnGhostCls}
                      disabled={decidir.isPending}
                      onClick={() => setDecision({ oferta: o, estado, titulo })}
                    >
                      {titulo}
                    </button>
                  ))}
                  {gestion &&
                    o.estado === 'propuesta' &&
                    o.creadaPor === usuarioId && (
                      <span className="text-xs text-slate-500">
                        Debe aceptarla otra persona
                      </span>
                    )}
                </div>
              </td>
            </tr>
          ))}
          {!ofertas.data.length && (
            <tr>
              <td colSpan={9} className="px-3 py-6 text-center text-slate-600">
                No hay ofertas para estos filtros.
              </td>
            </tr>
          )}
        </Tabla>
      )}
      <ConfirmDialog
        open={decision !== null}
        title={decision ? `${decision.titulo} la oferta` : ''}
        description={
          decision
            ? `Factura ${decision.oferta.facturaNumero ?? ''} por ${importe(decision.oferta.nominalCentimos, decision.oferta.moneda)}. No se ejecuta ningún pago.`
            : undefined
        }
        confirmLabel="Confirmar"
        loading={decidir.isPending}
        onConfirm={() => decision && decidir.mutate(decision)}
        onCancel={() => setDecision(null)}
      />
    </div>
  );
}
