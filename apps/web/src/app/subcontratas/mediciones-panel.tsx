'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  acopioSubcontrataSchema,
  medicionSubcontrataSchema,
  motivoFase31Schema,
  hoyMadrid,
  toCents,
  type AcopioSubcontrataDto,
  type AcopioSubcontrataInput,
  type ContratoSubcontrataResumenDto,
  type MedicionSubcontrataInput,
} from '@erp/shared';
import {
  btnGhostCls,
  btnPrimaryCls,
  fieldCls,
  labelCls,
} from '@/components/ui';
import { useAvisarError, useToast } from '@/components/toast';
import { formatEur, subcontratasApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { useAuth } from '@/lib/auth';
import { usePermisos } from '@/lib/permisos';
import { puedeGestionarDinero, puedeMedir } from '@/lib/subcontratas';

const texto = (datos: FormData, campo: string) =>
  String(datos.get(campo) ?? '').trim();
const euros = (v: string) => formatEur(Number(v));

export function DetalleMedicion({ id }: { id: string }) {
  const consulta = useQuery({
    queryKey: ['subcontratas', 'medicion', id],
    queryFn: () => subcontratasApi.medicion(id),
  });
  const d = consulta.data;
  if (consulta.isError)
    return <p role="alert">No se pudo consultar la medición.</p>;
  if (!d) return <p role="status">Cargando medición…</p>;
  return (
    <div className="space-y-2 bg-gray-50 p-3 text-sm">
      <p>
        Producción {euros(d.obra)} · Altas {euros(d.altasAcopio)} · Amortización{' '}
        {euros(d.amortizacion)} · Base {euros(d.base)}
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {d.lineas.map((l) => (
          <li key={l.origenId}>
            {l.descripcion} · {l.clase} · {l.cantidadPeriodo} {l.unidad} en el
            periodo · {l.cantidadOrigen} a origen · {euros(l.importePeriodo)}
          </li>
        ))}
      </ul>
      {d.certificacion.facturaCompra && (
        <p>Factura {d.certificacion.facturaCompra.invoiceNumber}</p>
      )}
      {d.asientoId && (
        <p>
          Asiento: <span className="font-mono">{d.asientoId}</span>
        </p>
      )}
      {d.liberacionId && (
        <p>
          <Link className="underline" href="/project-system">
            Garantía en Project System
          </Link>{' '}
          · {d.liberacionId}
        </p>
      )}
      {d.autofactura && (
        <p>
          Autofactura · Acuerdo {d.autofactura.acuerdo} · Aceptación{' '}
          {d.autofactura.aceptacion} · Remisión {d.autofactura.remisionCopia}
        </p>
      )}
    </div>
  );
}

export function PanelMediciones({
  contrato,
}: {
  contrato: ContratoSubcontrataResumenDto;
}) {
  const { user } = useAuth();
  const { can } = usePermisos();
  const puedeCrear =
    can('crear') && puedeMedir(user?.role) && contrato.status === 'activo';
  const puedeAnular = can('anular') && puedeGestionarDinero(user?.role);
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const refrescar = () =>
    void qc.invalidateQueries({ queryKey: ['subcontratas'] });
  const [claveAcopio, setClaveAcopio] = useState(nuevoUuid);
  const [claveMedicion, setClaveMedicion] = useState(nuevoUuid);
  const [renglones, setRenglones] = useState([0]);
  const [secuencia, setSecuencia] = useState(1);
  const acopios = useQuery({
    queryKey: ['subcontratas', 'acopios', contrato.id],
    queryFn: () => subcontratasApi.acopios(contrato.id),
    enabled: !!user,
  });
  const catalogo = useQuery({
    queryKey: ['subcontratas', 'origenes', contrato.id],
    queryFn: () => subcontratasApi.origenes(contrato.id),
    enabled: puedeCrear,
  });
  const alta = useMutation({
    mutationFn: (d: AcopioSubcontrataInput) =>
      subcontratasApi.registrarAcopio(contrato.id, d, claveAcopio),
    onSuccess: () => {
      setClaveAcopio(nuevoUuid());
      refrescar();
      toast('Acopio registrado');
    },
    onError: (e) => avisar(e, refrescar),
  });
  const anular = useMutation({
    mutationFn: ({ a, motivo }: { a: AcopioSubcontrataDto; motivo: string }) =>
      subcontratasApi.anularAcopio(contrato.id, a.id, motivo, a.version),
    onSuccess: () => {
      refrescar();
      toast('Acopio anulado');
    },
    onError: (e) => avisar(e, refrescar),
  });
  const medir = useMutation({
    mutationFn: (d: MedicionSubcontrataInput) =>
      subcontratasApi.crearMedicion(contrato.id, d, claveMedicion),
    onSuccess: () => {
      setClaveMedicion(nuevoUuid());
      refrescar();
      toast('Certificación medida en borrador');
    },
    onError: (e) => avisar(e, refrescar),
  });

  const almacenados = acopios.data ?? [];
  const fuentes = catalogo.data ?? [];
  const pendientes = almacenados.filter((a) => !a.certAltaId && !a.anulado);
  const amortizables = almacenados.filter(
    (a) => a.certAltaId && !a.anulado && toCents(a.pendiente) > 0n,
  );

  const registrar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!puedeCrear || alta.isPending) return;
    const d = new FormData(e.currentTarget);
    const parsed = acopioSubcontrataSchema.safeParse({
      fecha: texto(d, 'fecha'),
      referencia: texto(d, 'referencia'),
      importe: texto(d, 'importe'),
      budgetItemId: texto(d, 'partida') || undefined,
      articleId: texto(d, 'articulo') || undefined,
      lotId: texto(d, 'lote') || undefined,
      warehouseId: texto(d, 'almacen') || undefined,
    });
    if (!parsed.success) {
      toast(parsed.error.issues[0]?.message ?? 'Revisa el acopio', 'error');
      return;
    }
    alta.mutate(parsed.data);
  };
  const certificar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!puedeCrear || contrato.hayBorrador || medir.isPending) return;
    const d = new FormData(e.currentTarget);
    const lineas = renglones.flatMap((id) => {
      const o = fuentes.find((l) => l.origenId === texto(d, 'origen-' + id));
      return o
        ? [
            {
              origen: o.origen,
              origenId: o.origenId,
              cantidadOrigen: texto(d, 'cantidad-' + id),
            },
          ]
        : [];
    });
    const amortizaciones = amortizables.flatMap((a) => {
      const valor = texto(d, 'aplicar-' + a.id);
      if (!valor) return [];
      return [
        {
          acopioId: a.id,
          regla:
            texto(d, 'regla-' + a.id) === 'proporcion'
              ? {
                  tipo: 'proporcion',
                  puntosBase: Math.round(Number(valor) * 100),
                }
              : { tipo: 'importe', importe: valor },
        },
      ];
    });
    const altasAcopio = d.getAll('incorporar').map(String);
    const parsed = medicionSubcontrataSchema.safeParse({
      fecha: texto(d, 'fecha'),
      periodoDesde: texto(d, 'desde'),
      periodoHasta: texto(d, 'hasta'),
      lineas,
      altasAcopio: altasAcopio.length ? altasAcopio : undefined,
      amortizaciones,
    });
    if (!parsed.success) {
      toast(parsed.error.issues[0]?.message ?? 'Revisa la medición', 'error');
      return;
    }
    medir.mutate(parsed.data);
  };

  return (
    <section className="mb-5 space-y-3 rounded-xl border border-gray-200 p-4">
      <h3 className="font-semibold">Mediciones y acopios</h3>
      {acopios.isError && (
        <p role="alert">No se pudieron consultar los acopios.</p>
      )}
      {almacenados.length > 0 && (
        <ul className="divide-y divide-gray-200 text-sm">
          {almacenados.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span>
                {a.referencia} · {euros(a.importe)} · Amortizado{' '}
                {euros(a.amortizado)} · Pendiente {euros(a.pendiente)}
                {a.anulado
                  ? ' · Anulado'
                  : a.certAltaId
                    ? ''
                    : ' · Por certificar'}
              </span>
              {puedeAnular && !a.certAltaId && !a.anulado && (
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={anular.isPending}
                  onClick={() => {
                    if (
                      !puedeAnular ||
                      !Number.isInteger(a.version) ||
                      a.version <= 0 ||
                      anular.isPending
                    )
                      return;
                    const motivo = motivoFase31Schema.safeParse({
                      motivo: window.prompt('Motivo de anulación del acopio'),
                    });
                    if (motivo.success)
                      anular.mutate({ a, motivo: motivo.data.motivo });
                  }}
                >
                  Anular acopio
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {puedeCrear && (
        <details className="rounded border border-gray-200 p-3">
          <summary className="cursor-pointer font-medium">
            Registrar acopio
          </summary>
          <form className="mt-3 space-y-3" onSubmit={registrar}>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className={labelCls}>
                Fecha del acopio
                <input
                  name="fecha"
                  className={fieldCls}
                  type="date"
                  defaultValue={hoyMadrid()}
                  required
                />
              </label>
              <label className={labelCls}>
                Referencia del acopio
                <input
                  name="referencia"
                  className={fieldCls}
                  required
                  minLength={3}
                />
              </label>
              <label className={labelCls}>
                Importe del acopio
                <input
                  name="importe"
                  className={fieldCls}
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                />
              </label>
            </div>
            <label className={labelCls}>
              Partida de acopio
              <select name="partida" className={fieldCls}>
                <option value="">Sin partida</option>
                {fuentes
                  .filter((o) => o.origen === 'presupuesto')
                  .map((o) => (
                    <option key={o.origenId} value={o.origenId}>
                      {o.descripcion}
                    </option>
                  ))}
              </select>
            </label>
            <details>
              <summary className="cursor-pointer text-sm">
                Referencias de almacén
              </summary>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className={labelCls}>
                  ID de artículo
                  <input name="articulo" className={fieldCls} />
                </label>
                <label className={labelCls}>
                  ID de lote
                  <input name="lote" className={fieldCls} />
                </label>
                <label className={labelCls}>
                  ID de almacén
                  <input name="almacen" className={fieldCls} />
                </label>
              </div>
            </details>
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={alta.isPending}
            >
              Guardar acopio
            </button>
          </form>
        </details>
      )}
      {puedeCrear && !contrato.hayBorrador && (
        <details className="rounded border border-gray-200 p-3">
          <summary className="cursor-pointer font-medium">
            Nueva medición
          </summary>
          <form className="mt-3 space-y-3" onSubmit={certificar}>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className={labelCls}>
                Periodo desde
                <input
                  name="desde"
                  className={fieldCls}
                  type="date"
                  defaultValue={hoyMadrid().slice(0, 7) + '-01'}
                  required
                />
              </label>
              <label className={labelCls}>
                Periodo hasta
                <input
                  name="hasta"
                  className={fieldCls}
                  type="date"
                  defaultValue={hoyMadrid()}
                  required
                />
              </label>
              <label className={labelCls}>
                Fecha de certificación
                <input
                  name="fecha"
                  className={fieldCls}
                  type="date"
                  defaultValue={hoyMadrid()}
                  required
                />
              </label>
            </div>
            {catalogo.isError && (
              <p role="alert">
                No se pudo consultar el presupuesto y sus cambios.
              </p>
            )}
            {fuentes.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">
                  Unidades de obra
                </legend>
                {renglones.map((id) => (
                  <div
                    key={id}
                    className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]"
                  >
                    <label className={labelCls}>
                      Origen de medición
                      <select name={'origen-' + id} className={fieldCls}>
                        <option value="">Sin línea</option>
                        {fuentes.map((o) => (
                          <option key={o.origenId} value={o.origenId}>
                            {o.descripcion} · {o.clase} · límite {o.cantidad}{' '}
                            {o.unidad}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={labelCls}>
                      Cantidad a origen
                      <input
                        type="number"
                        step="0.0001"
                        min="0"
                        name={'cantidad-' + id}
                        className={fieldCls}
                      />
                    </label>
                    <button
                      type="button"
                      className={btnGhostCls}
                      onClick={() =>
                        setRenglones((r) => r.filter((x) => x !== id))
                      }
                    >
                      Quitar línea
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={btnGhostCls}
                  disabled={renglones.length >= 50}
                  onClick={() => {
                    setRenglones((r) => [...r, secuencia]);
                    setSecuencia((v) => v + 1);
                  }}
                >
                  Añadir línea
                </button>
              </fieldset>
            )}
            {pendientes.map((a) => (
              <label key={a.id} className="block text-sm">
                <input type="checkbox" name="incorporar" value={a.id} />{' '}
                Certificar acopio {a.referencia}
              </label>
            ))}
            {amortizables.map((a) => (
              <div key={a.id} className="grid gap-2 sm:grid-cols-2">
                <label className={labelCls}>
                  Regla de {a.referencia}
                  <select name={'regla-' + a.id} className={fieldCls}>
                    <option value="importe">Importe en euros</option>
                    <option value="proporcion">
                      Porcentaje de la producción
                    </option>
                  </select>
                </label>
                <label className={labelCls}>
                  Amortización de {a.referencia}
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    name={'aplicar-' + a.id}
                    className={fieldCls}
                  />
                </label>
              </div>
            ))}
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={medir.isPending}
            >
              Crear borrador medido
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
