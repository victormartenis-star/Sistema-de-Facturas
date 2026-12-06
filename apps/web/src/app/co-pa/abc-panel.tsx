'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ABC_DRIVERS,
  abcRevertirSchema,
  abcSimularSchema,
  claveDestinoAbc,
  limitesPeriodo,
  type AbcRunDto,
  type AbcSimularInput,
  type CentroCosteDto,
  type ProjectDto,
} from '@erp/shared';
import { coPaApi, contabilidadApi } from '@/lib/api';
import { nuevoUuid } from '@/lib/api-error';
import { eurosCoPa } from '@/lib/co-pa';
import { textoDeError } from '@/lib/errores';
import { usePermisos } from '@/lib/permisos';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  ErrorBanner,
  fieldCls,
  labelCls,
} from '@/components/ui';

type Driver = AbcSimularInput['drivers'][number];
type Base = Driver['bases'][number] & { key: string };
type DriverForm = Omit<Driver, 'bases'> & { key: string; bases: Base[] };
const estado = {
  simulado: 'Simulado',
  contabilizado: 'Contabilizado',
  revertido: 'Revertido',
} as const;
const sinBase = (): Base => ({
  key: nuevoUuid(),
  tipo: 'obra',
  id: '',
  base: '',
});
const nuevoDriver = (
  driver: Driver['driver'],
  puntosBase: number,
): DriverForm => ({ key: nuevoUuid(), driver, puntosBase, bases: [sinBase()] });
const etiquetasDriver: Record<Driver['driver'], string> = {
  HORAS_MAQUINA: 'Horas máquina',
  HORAS_HOMBRE: 'Horas hombre',
  SUPERFICIE_VOLUMEN: 'Superficie o volumen',
  CERTIFICACION: 'Certificación',
  COSTE_DIRECTO: 'Coste directo',
};

function EditarDriver({
  driver,
  usados,
  editar,
  quitar,
}: {
  driver: DriverForm;
  usados: Driver['driver'][];
  editar: (d: DriverForm) => void;
  quitar?: () => void;
}) {
  function editarBase(base: Base) {
    editar({
      ...driver,
      bases: driver.bases.map((b) => (b.key === base.key ? base : b)),
    });
  }
  return (
    <fieldset className="space-y-2 rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium">Base de reparto</legend>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          <span className={labelCls}>Driver</span>
          <select
            className={fieldCls}
            value={driver.driver}
            onChange={(e) =>
              editar({ ...driver, driver: e.target.value as Driver['driver'] })
            }
          >
            {ABC_DRIVERS.map((d) => (
              <option
                key={d}
                value={d}
                disabled={d !== driver.driver && usados.includes(d)}
              >
                {etiquetasDriver[d]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Peso (puntos base)</span>
          <input
            type="number"
            min="1"
            max="10000"
            step="1"
            required
            className={fieldCls}
            value={driver.puntosBase || ''}
            onChange={(e) =>
              editar({ ...driver, puntosBase: Number(e.target.value) })
            }
          />
        </label>
        {quitar && (
          <button type="button" className={btnGhostCls} onClick={quitar}>
            Quitar driver
          </button>
        )}
      </div>
      {driver.bases.map((base) => (
        <div key={base.key} className="flex flex-wrap items-end gap-2">
          <label>
            <span className={labelCls}>Tipo de destino</span>
            <select
              className={fieldCls}
              value={base.tipo}
              onChange={(e) =>
                editarBase({
                  ...base,
                  tipo: e.target.value === 'centro' ? 'centro' : 'obra',
                  id: '',
                })
              }
            >
              <option value="obra">Obra</option>
              <option value="centro">Centro de coste</option>
            </select>
          </label>
          <label>
            <span className={labelCls}>Destino</span>
            <input
              required
              className={fieldCls}
              list={base.tipo === 'obra' ? 'abc-obras' : 'abc-centros'}
              value={base.id}
              onChange={(e) => editarBase({ ...base, id: e.target.value })}
            />
          </label>
          <label>
            <span className={labelCls}>Base positiva</span>
            <input
              required
              inputMode="decimal"
              className={fieldCls}
              value={base.base}
              onChange={(e) => editarBase({ ...base, base: e.target.value })}
            />
          </label>
          {driver.bases.length > 1 && (
            <button
              type="button"
              className={btnGhostCls}
              onClick={() =>
                editar({
                  ...driver,
                  bases: driver.bases.filter((b) => b.key !== base.key),
                })
              }
            >
              Quitar destino
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        className={btnGhostCls}
        disabled={driver.bases.length >= 50}
        onClick={() =>
          editar({ ...driver, bases: [...driver.bases, sinBase()] })
        }
      >
        Añadir destino
      </button>
    </fieldset>
  );
}

function DetalleAbc({
  reparto,
  finanzas,
  nombres,
  actualizar,
  recargar,
}: {
  reparto: AbcRunDto;
  finanzas: boolean;
  nombres: ReadonlyMap<string, string>;
  actualizar: (r: AbcRunDto) => void;
  recargar: () => void;
}) {
  const { can } = usePermisos();
  const toast = useToast();
  const avisar = useAvisarError();
  const [motivo, setMotivo] = useState('');
  const [clave] = useState(nuevoUuid);
  const cambio = useMutation({
    mutationFn: (
      d: { accion: 'contabilizar' } | { accion: 'revertir'; motivo: string },
    ) =>
      d.accion === 'contabilizar'
        ? coPaApi.contabilizar(reparto.id, reparto.version, clave)
        : coPaApi.revertir(reparto.id, reparto.version, d.motivo, clave),
    onSuccess: (r) => {
      actualizar(r);
      toast(
        r.status === 'revertido'
          ? 'Reparto revertido'
          : 'Reparto contabilizado',
      );
    },
    onError: (e) => avisar(e, recargar),
  });
  const versionValida =
    Number.isInteger(reparto.version) && reparto.version > 0;
  const puedeContabilizar =
    finanzas &&
    can('cambiarEstado') &&
    versionValida &&
    reparto.status === 'simulado';
  const puedeRevertir =
    finanzas &&
    can('anular') &&
    versionValida &&
    reparto.status === 'contabilizado';

  return (
    <div className="space-y-3 rounded-lg bg-gray-50 p-3">
      <p className="font-medium">
        {estado[reparto.status]} · {eurosCoPa(reparto.sourceCents)}
      </p>
      <dl className="space-y-1 break-all text-sm text-gray-600">
        <div>
          <dt className="inline">Reparto </dt>
          <dd className="inline font-mono">{reparto.id}</dd>
        </div>
        {reparto.journalEntryId && (
          <div>
            <dt className="inline">Asiento </dt>
            <dd className="inline font-mono">{reparto.journalEntryId}</dd>
          </div>
        )}
        {reparto.reversalEntryId && (
          <div>
            <dt className="inline">Contraasiento </dt>
            <dd className="inline font-mono">{reparto.reversalEntryId}</dd>
          </div>
        )}
      </dl>
      <ul className="space-y-1 text-sm">
        {reparto.result.map((l) => (
          <li key={`${l.driver}:${claveDestinoAbc(l)}`}>
            {etiquetasDriver[l.driver]} · {nombres.get(l.id) ?? l.id} ·{' '}
            {eurosCoPa(l.importeCentimos)}
          </li>
        ))}
      </ul>
      {puedeContabilizar && (
        <button
          type="button"
          className={btnPrimaryCls}
          disabled={cambio.isPending}
          onClick={() => {
            if (puedeContabilizar && !cambio.isPending)
              cambio.mutate({ accion: 'contabilizar' });
          }}
        >
          Contabilizar reparto
        </button>
      )}
      {puedeRevertir && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!puedeRevertir || cambio.isPending) return;
            const validado = abcRevertirSchema.safeParse({ motivo });
            if (!validado.success) {
              toast(
                validado.error.issues[0]?.message ?? 'Revisa el motivo',
                'error',
              );
              return;
            }
            cambio.mutate({ accion: 'revertir', motivo: validado.data.motivo });
          }}
        >
          <label>
            <span className={labelCls}>Motivo de reversión</span>
            <input
              className={fieldCls}
              required
              minLength={3}
              maxLength={160}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className={btnGhostCls}
            disabled={cambio.isPending}
          >
            Revertir reparto
          </button>
        </form>
      )}
    </div>
  );
}

export function PanelAbc({
  periodo,
  finanzas,
  obras,
  centros,
}: {
  periodo: string;
  finanzas: boolean;
  obras: readonly ProjectDto[];
  centros: readonly CentroCosteDto[];
}) {
  const { can } = usePermisos();
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const puedeSimular = finanzas && can('crear');
  const [clave, setClave] = useState(nuevoUuid);
  const [busqueda, setBusqueda] = useState('');
  const [repartoId, setRepartoId] = useState('');
  const [drivers, setDrivers] = useState(() => [
    nuevoDriver('COSTE_DIRECTO', 10000),
  ]);
  const usados = drivers.map((d) => d.driver);
  const siguiente = ABC_DRIVERS.find((d) => !usados.includes(d));
  const totalPuntos = drivers.reduce((total, d) => total + d.puntosBase, 0);
  const [ejercicio, mes] = periodo.split('-').map(Number);
  const { desde, hasta } = limitesPeriodo(ejercicio, mes);
  const asientos = useQuery({
    queryKey: ['co-pa', 'asientos', periodo],
    queryFn: () => contabilidadApi.asientos({ desde, hasta, limit: 100 }),
    enabled: puedeSimular,
  });
  const detalle = useQuery({
    queryKey: ['co-pa', 'abc', repartoId],
    queryFn: () => coPaApi.reparto(repartoId),
    enabled: !!repartoId,
  });
  const actualizar = (r: AbcRunDto) => {
    qc.setQueryData(['co-pa', 'abc', r.id], r);
    setRepartoId(r.id);
    setBusqueda(r.id);
    void qc.invalidateQueries({ queryKey: ['co-pa', 'cubo'] });
    void qc.invalidateQueries({ queryKey: ['co-pa', 'asientos', periodo] });
  };
  const simulacion = useMutation({
    mutationFn: (datos: AbcSimularInput) => coPaApi.simular(datos, clave),
    onSuccess: (r) => {
      actualizar(r);
      setClave(nuevoUuid());
      toast('Reparto simulado');
    },
    onError: (e) => avisar(e),
  });
  const nombres = new Map([
    ...obras.map((o) => [o.id, `${o.code} · ${o.name}`] as const),
    ...centros.map((c) => [c.id, `${c.codigo} · ${c.nombre}`] as const),
  ]);

  function simular(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!puedeSimular || simulacion.isPending) return;
    const form = new FormData(e.currentTarget);
    const datos = abcSimularSchema.safeParse({
      periodo,
      sourceLineId: String(form.get('origen') ?? '').trim(),
      drivers: drivers.map((d) => ({
        driver: d.driver,
        puntosBase: d.puntosBase,
        bases: d.bases.map((b) => ({
          tipo: b.tipo,
          id: b.id.trim(),
          base: b.base.trim().replace(',', '.'),
        })),
      })),
    });
    if (!datos.success) {
      toast(
        datos.error.issues[0]?.message ?? 'Revisa los drivers y destinatarios',
        'error',
      );
      return;
    }
    simulacion.mutate(datos.data);
  }

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="font-semibold">Reparto ABC</h2>
      {puedeSimular && (
        <form className="space-y-3" onSubmit={simular}>
          <label className="block">
            <span className={labelCls}>Línea contable de origen</span>
            <input
              name="origen"
              className={fieldCls}
              required
              list="abc-origenes"
            />
          </label>
          {asientos.isError && (
            <p className="text-sm text-gray-600">
              No se pudo cargar el diario. Puedes indicar el ID de la línea.
            </p>
          )}
          <datalist id="abc-origenes">
            {asientos.data?.items
              .filter((a) => a.estado === 'contabilizado' && !a.anulaAId)
              .flatMap((a) =>
                a.lineas
                  .filter((l) => l.cuenta.startsWith('6') && l.debe > l.haber)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {a.numero}/{a.ejercicio} · {l.cuenta} ·{' '}
                      {l.concepto ?? a.concepto}
                    </option>
                  )),
              )}
          </datalist>
          <datalist id="abc-obras">
            {obras.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} · {o.name}
              </option>
            ))}
          </datalist>
          <datalist id="abc-centros">
            {centros
              .filter((c) => c.activo)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} · {c.nombre}
                </option>
              ))}
          </datalist>
          {drivers.map((d) => (
            <EditarDriver
              key={d.key}
              driver={d}
              usados={usados}
              editar={(nuevo) =>
                setDrivers(drivers.map((x) => (x.key === d.key ? nuevo : x)))
              }
              quitar={
                drivers.length > 1
                  ? () => setDrivers(drivers.filter((x) => x.key !== d.key))
                  : undefined
              }
            />
          ))}
          <div className="flex flex-wrap items-center gap-2">
            {siguiente && (
              <button
                type="button"
                className={btnGhostCls}
                onClick={() =>
                  setDrivers([...drivers, nuevoDriver(siguiente, 0)])
                }
              >
                Añadir driver
              </button>
            )}
            <span className="text-sm text-gray-600">
              Peso total {totalPuntos} / 10000
            </span>
            <button
              type="submit"
              className={btnPrimaryCls}
              disabled={simulacion.isPending || totalPuntos !== 10000}
            >
              Simular reparto
            </button>
          </div>
        </form>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (busqueda.trim()) setRepartoId(busqueda.trim());
        }}
      >
        <label>
          <span className={labelCls}>ID de reparto</span>
          <input
            className={fieldCls}
            required
            pattern="[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </label>
        <button type="submit" className={btnGhostCls}>
          Consultar reparto
        </button>
      </form>
      {detalle.isLoading && <p role="status">Cargando reparto…</p>}
      {detalle.isError && <ErrorBanner message={textoDeError(detalle.error)} />}
      {detalle.data && (
        <DetalleAbc
          key={`${detalle.data.id}:${detalle.data.version}`}
          reparto={detalle.data}
          finanzas={finanzas}
          nombres={nombres}
          actualizar={actualizar}
          recargar={() => void detalle.refetch()}
        />
      )}
    </section>
  );
}
