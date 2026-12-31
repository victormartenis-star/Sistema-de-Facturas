'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  centsToNumeric,
  cuentaAtributos53Schema,
  type CuentaPgcDto,
  type PlantillaPgc53,
} from '@erp/shared';
import { pgcApi } from '@/lib/api';
import { usePermisos } from '@/lib/permisos';
import { eurosCentimos, pctBps } from '@/lib/importes';
import { umbralCentimos } from '@/lib/pgc';
import { useAvisarError, useToast } from '@/components/toast';
import {
  btnGhostCls,
  btnPrimaryCls,
  ErrorBanner,
  fieldCls,
  inputCls,
  Modal,
  selectCls,
  TableSkeleton,
} from '@/components/ui';
import { Paginas, SelectorMes, tamanoPagina, useClavePgc } from './pgc-comun';

const grupos = [
  [
    'masaBalance',
    'Masa de balance',
    {
      anc: 'Activo no corriente',
      existencias: 'Existencias',
      deudores: 'Deudores',
      inversiones_cp: 'Inversiones a corto plazo',
      tesoreria: 'Tesorería',
      pn: 'Patrimonio neto',
      pnc: 'Pasivo no corriente',
      pc: 'Pasivo corriente',
    },
  ],
  [
    'naturalezaCoste',
    'Naturaleza del coste',
    { fijo: 'Fijo', variable: 'Variable', semivariable: 'Semivariable' },
  ],
  [
    'tratamientoFiscal',
    'Tratamiento fiscal',
    {
      deducible: 'Deducible',
      no_deducible: 'No deducible',
      diferencia_temporaria: 'Diferencia temporaria',
    },
  ],
  [
    'tratamientoIva',
    'Tratamiento de IVA',
    {
      sujeto: 'Sujeto',
      exento: 'Exento',
      isp: 'Inversión del sujeto pasivo',
      no_sujeto: 'No sujeto',
      prorrata: 'Prorrata',
    },
  ],
  [
    'ciclo',
    'Ciclo',
    {
      cliente: 'Cliente',
      cliente_retencion: 'Retención de cliente',
      proveedor: 'Proveedor',
      acreedor: 'Acreedor',
      ninguno: 'Ninguno',
    },
  ],
] as const;
const marcas = [
  ['recurrente', 'Recurrente'],
  ['deudaFinanciera', 'Deuda financiera'],
  ['vinculada', 'Vinculada'],
  ['requiereDesglose', 'Requiere desglose'],
  ['bloqueada', 'Bloqueada'],
] as const;

export function PlanContable({ ambito }: { ambito: string }) {
  const { can } = usePermisos();
  const crea = can('crear', 'contabilidad');
  const edita = can('editar', 'contabilidad');
  const [buscar, setBuscar] = useState('');
  const [pagina, setPagina] = useState(0);
  const [plantilla, setPlantilla] = useState<PlantillaPgc53>('normal');
  const [seleccion, setSeleccion] = useState<CuentaPgcDto>();
  const clave = useClavePgc();
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const cuentas = useQuery({
    queryKey: ['pgc', ambito, 'catalogo'],
    queryFn: pgcApi.catalogo,
  });
  const completar = useMutation({
    mutationFn: () => pgcApi.inicializar(plantilla, clave(plantilla)),
    onSuccess: ({ creadas }) => {
      toast(
        creadas
          ? `${creadas} cuentas añadidas`
          : 'El catálogo ya está completo',
        'success',
      );
      void qc.invalidateQueries({ queryKey: ['pgc', ambito] });
      void qc.invalidateQueries({ queryKey: ['contabilidad'] });
    },
    onError: (e) => avisar(e),
  });
  const q = buscar.trim().toLowerCase();
  const filtradas = (cuentas.data ?? []).filter(
    (c) => c.code.startsWith(q) || c.name.toLowerCase().includes(q),
  );
  const inicio = pagina * tamanoPagina;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            Plan General de Contabilidad
          </h2>
          <p className="text-sm text-gray-600">
            Consulta las cuentas de la empresa y el historial de sus atributos.
          </p>
        </div>
        {crea && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-gray-600">
              Plantilla
              <select
                className={selectCls}
                value={plantilla}
                disabled={completar.isPending}
                onChange={(e) => setPlantilla(e.target.value as PlantillaPgc53)}
              >
                <option value="normal">PGC normal</option>
                <option value="pymes">PGC pymes</option>
              </select>
            </label>
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={completar.isPending}
              onClick={() => completar.mutate()}
            >
              Completar catálogo
            </button>
          </div>
        )}
      </div>
      {crea && (
        <p className="text-xs text-gray-600">
          La primera elección fija la plantilla de la empresa. Se conservan las
          cuentas existentes.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          className={`${inputCls} w-full sm:max-w-sm`}
          aria-label="Buscar cuenta"
          placeholder="Código o nombre de cuenta"
          value={buscar}
          onChange={(e) => {
            setBuscar(e.target.value);
            setPagina(0);
          }}
        />
        <span className="text-sm text-gray-500" aria-live="polite">
          {filtradas.length} cuentas
        </span>
      </div>
      {cuentas.isLoading && <TableSkeleton />}
      {cuentas.error && <ErrorBanner message={cuentas.error.message} />}
      {cuentas.data &&
        (filtradas.length ? (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs text-gray-600">
                <tr>
                  {[
                    'Código',
                    'Cuenta',
                    'Tipo',
                    'Estado',
                    'Versión',
                    'Ficha',
                  ].map((col) => (
                    <th key={col} className="p-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtradas.slice(inicio, inicio + tamanoPagina).map((c) => (
                  <tr key={c.id} className="hover:bg-gray-50">
                    <td className="px-3 py-2 font-mono">{c.code}</td>
                    <td className="px-3 py-2">
                      {c.name}
                      {c.requiereDesglose && (
                        <span className="ml-2 text-xs text-amber-800">
                          Requiere desglose
                        </span>
                      )}
                    </td>
                    <td className="p-3 capitalize">{c.type}</td>
                    <td className="px-3">
                      {c.bloqueada
                        ? 'Bloqueada'
                        : !c.isActive
                          ? 'Inactiva'
                          : c.postable
                            ? 'Imputable'
                            : 'Agrupación'}
                    </td>
                    <td className="px-3">{c.version}</td>
                    <td>
                      <button
                        className={btnGhostCls}
                        type="button"
                        aria-label={`Abrir cuenta ${c.code}`}
                        onClick={() => setSeleccion(c)}
                      >
                        {edita ? 'Editar' : 'Consultar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Paginas
              total={filtradas.length}
              pagina={pagina}
              cambiar={setPagina}
            />
          </div>
        ) : (
          <p className="rounded-xl border border-gray-200 p-5 text-sm">
            {q
              ? 'No hay resultados para esa búsqueda.'
              : 'La empresa todavía no tiene cuentas.'}
          </p>
        ))}
      {seleccion && (
        <FichaCuenta
          ambito={ambito}
          cuenta={seleccion}
          edita={edita}
          cerrar={() => setSeleccion(undefined)}
        />
      )}
    </section>
  );
}

function FichaCuenta({
  ambito,
  cuenta,
  edita,
  cerrar,
}: {
  ambito: string;
  cuenta: CuentaPgcDto;
  edita: boolean;
  cerrar: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const avisar = useAvisarError();
  const clave = useClavePgc();
  const [bloqueada, setBloqueada] = useState(cuenta.bloqueada);
  const historial = useQuery({
    queryKey: ['pgc', ambito, 'historial', cuenta.id],
    queryFn: () => pgcApi.historial(cuenta.id),
  });
  const guardar = useMutation({
    mutationFn: (form: FormData) => {
      const texto = (k: string) => String(form.get(k) ?? '').trim();
      const datos = cuentaAtributos53Schema.parse({
        fechaEfecto: texto('fechaEfecto'),
        ...Object.fromEntries(grupos.map(([k]) => [k, texto(k) || null])),
        ...Object.fromEntries(marcas.map(([k]) => [k, form.has(k)])),
        partidaPygDetalle: texto('partidaPygDetalle') || null,
        porcentajeVariable: texto('porcentajeVariable')
          ? Number(texto('porcentajeVariable'))
          : null,
        umbralDesgloseCentimos: umbralCentimos(texto('umbral')),
        motivoBloqueo: bloqueada ? texto('motivoBloqueo') : null,
      });
      return pgcApi.atributos(cuenta.id, cuenta.version, datos, clave(datos));
    },
    onSuccess: () => {
      toast('Atributos guardados', 'success');
      void qc.invalidateQueries({ queryKey: ['pgc', ambito] });
      void qc.invalidateQueries({ queryKey: ['contabilidad'] });
      cerrar();
    },
    onError: (e) =>
      avisar(e, () => {
        void qc.invalidateQueries({ queryKey: ['pgc', ambito] });
        cerrar();
      }),
  });
  return (
    <Modal open wide title={`${cuenta.code} · ${cuenta.name}`} onClose={cerrar}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (edita && !guardar.isPending)
            guardar.mutate(new FormData(e.currentTarget));
        }}
      >
        <fieldset
          disabled={!edita || guardar.isPending}
          className="grid gap-3 text-sm sm:grid-cols-2"
        >
          {grupos.map(([k, titulo, opciones]) => (
            <label key={k}>
              {titulo}
              <select
                className={fieldCls}
                name={k}
                defaultValue={cuenta[k] ?? ''}
              >
                <option value="">Sin asignar</option>
                {Object.entries(opciones).map(([v, nombre]) => (
                  <option key={v} value={v}>
                    {nombre}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Partida de pérdidas y ganancias
            <input
              className={fieldCls}
              name="partidaPygDetalle"
              maxLength={80}
              defaultValue={cuenta.partidaPygDetalle ?? ''}
            />
          </label>
          <label>
            Porcentaje variable
            <input
              className={fieldCls}
              type="number"
              min={0}
              max={100}
              step={1}
              name="porcentajeVariable"
              defaultValue={cuenta.porcentajeVariable ?? ''}
            />
          </label>
          <label>
            Umbral de desglose (€)
            <input
              className={fieldCls}
              inputMode="decimal"
              name="umbral"
              defaultValue={
                cuenta.umbralDesgloseCentimos === null
                  ? ''
                  : centsToNumeric(
                      BigInt(cuenta.umbralDesgloseCentimos),
                    ).replace('.', ',')
              }
            />
          </label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {marcas.map(([k, nombre]) => (
              <label className="flex items-center gap-1" key={k}>
                <input
                  type="checkbox"
                  name={k}
                  defaultChecked={cuenta[k]}
                  onChange={
                    k === 'bloqueada'
                      ? (e) => setBloqueada(e.target.checked)
                      : undefined
                  }
                />
                {nombre}
              </label>
            ))}
          </div>
          {bloqueada && (
            <label>
              Motivo del bloqueo
              <input
                name="motivoBloqueo"
                className={fieldCls}
                required
                pattern=".*\S.*"
                maxLength={240}
                defaultValue={cuenta.motivoBloqueo ?? ''}
              />
            </label>
          )}
          {edita && (
            <label>
              Fecha de efecto
              <input
                className={fieldCls}
                name="fechaEfecto"
                type="date"
                required
                defaultValue={new Date().toLocaleDateString('sv-SE')}
              />
            </label>
          )}
        </fieldset>
        {guardar.error && (
          <p className="mt-2 text-sm text-red-700" role="alert">
            {guardar.error.message}
          </p>
        )}
        <div className="my-4 flex justify-end gap-2">
          <button type="button" className={btnGhostCls} onClick={cerrar}>
            Cerrar
          </button>
          {edita && (
            <button className={btnPrimaryCls} disabled={guardar.isPending}>
              Guardar atributos
            </button>
          )}
        </div>
      </form>
      <h3 className="border-t border-gray-200 pt-4 text-sm font-semibold">
        Historial de atributos
      </h3>
      {historial.error && <ErrorBanner message={historial.error.message} />}
      {historial.isLoading && <TableSkeleton rows={1} />}
      {historial.data?.length === 0 && (
        <p className="mt-1 text-sm text-gray-500">Sin cambios registrados.</p>
      )}
      {historial.data?.map(({ version, fechaEfecto, cuenta: c }) => (
        <details className="mt-2 text-sm" key={version}>
          <summary className="cursor-pointer">
            Versión {version} · {fechaEfecto}
          </summary>
          <dl className="grid grid-cols-2 gap-1 p-2 text-xs">
            {grupos.map(([k, titulo, opciones]) => (
              <div key={k}>
                <dt className="text-gray-500">{titulo}</dt>
                <dd>
                  {Object.entries(opciones).find(([v]) => v === c[k])?.[1] ??
                    '—'}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-gray-500">Partida</dt>
              <dd>{c.partidaPygDetalle ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Porcentaje variable</dt>
              <dd>{c.porcentajeVariable ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-gray-500">Umbral</dt>
              <dd>
                {c.umbralDesgloseCentimos === null
                  ? '—'
                  : eurosCentimos(c.umbralDesgloseCentimos)}
              </dd>
            </div>
            {marcas.map(([k, nombre]) => (
              <div key={k}>
                <dt className="text-gray-500">{nombre}</dt>
                <dd>{c[k] ? 'Sí' : 'No'}</dd>
              </div>
            ))}
            {c.motivoBloqueo && (
              <div>
                <dt className="text-gray-500">Motivo</dt>
                <dd>{c.motivoBloqueo}</dd>
              </div>
            )}
          </dl>
        </details>
      ))}
    </Modal>
  );
}

export function Desglose629({ ambito }: { ambito: string }) {
  const [ejercicio, setEjercicio] = useState(new Date().getFullYear());
  const [mes, setMes] = useState(new Date().getMonth() + 1);
  const desglose = useQuery({
    queryKey: ['pgc', ambito, '629', ejercicio, mes],
    queryFn: () => pgcApi.desglose(ejercicio, mes),
  });
  const datos = desglose.data;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Otros servicios · 6291–6299</h2>
          <p className="text-sm text-gray-600">
            Clasificación provisional pendiente de validación por asesoría.
          </p>
        </div>
        <div className="flex gap-2">
          <SelectorMes
            ejercicio={ejercicio}
            mes={mes}
            ejercicios={Array.from({ length: 101 }, (_, i) => 2000 + i)}
            cambiar={(y, m) => {
              setEjercicio(y);
              setMes(m);
            }}
          />
        </div>
      </div>
      {desglose.error && <ErrorBanner message={desglose.error.message} />}
      {desglose.isLoading && <TableSkeleton />}
      {datos &&
        (datos.cuentas.length === 0 ? (
          <p className="rounded-xl border border-gray-200 p-4 text-sm">
            Completa el catálogo en Plan contable para consultar el desglose.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <div className="flex flex-wrap gap-x-8 gap-y-2 border-b border-gray-200 p-4 text-sm">
              <div>
                Debe del grupo 62{' '}
                <strong className="ml-1 tabular-nums">
                  {eurosCentimos(datos.grupo62DebeCentimos)}
                </strong>
              </div>
              <div>
                Peso de 6299 sobre el debe del grupo{' '}
                <strong className="ml-1 tabular-nums">
                  {pctBps(datos.peso6299Bps)}
                </strong>
              </div>
            </div>
            <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
              <thead className="bg-gray-50 text-xs text-gray-600">
                <tr>
                  <th className="p-3 text-left">Subcuenta</th>
                  {['Debe', 'Haber', 'Saldo', 'Umbral'].map((col) => (
                    <th key={col} className="p-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {datos.cuentas.map((c) => {
                  const supera =
                    c.requiereDesglose &&
                    c.umbralDesgloseCentimos !== null &&
                    BigInt(c.debeCentimos) > BigInt(c.umbralDesgloseCentimos);
                  return (
                    <tr key={c.codigo} className={supera ? 'bg-amber-50' : ''}>
                      <th scope="row" className="p-3 text-left font-normal">
                        <span className="mr-3 font-mono">{c.codigo}</span>
                        {c.nombre}
                        {supera && (
                          <span className="ml-2 text-xs text-amber-800">
                            Supera el umbral
                          </span>
                        )}
                      </th>
                      <td className="p-3">{eurosCentimos(c.debeCentimos)}</td>
                      <td className="p-3">{eurosCentimos(c.haberCentimos)}</td>
                      <td className="p-3 font-medium">
                        {eurosCentimos(c.saldoCentimos)}
                      </td>
                      <td className="p-3">
                        {c.umbralDesgloseCentimos === null
                          ? '—'
                          : eurosCentimos(c.umbralDesgloseCentimos)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
