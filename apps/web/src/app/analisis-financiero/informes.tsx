'use client';

import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  hoyMadrid,
  informeAFechaQuerySchema,
  informePeriodoQuerySchema,
  limitesPeriodo,
  type AvisoInformeDto,
  type FilaInformeDto,
  type InformeAFechaQuery,
  type InformePeriodoQuery,
} from '@erp/shared';
import { TableSkeleton, inputCls, labelCls, selectCls } from '@/components/ui';
import {
  ApiError,
  contabilidadApi,
  controlAnaliticoApi,
  formatDate,
  formatEur,
  informesFinancierosApi,
  projectsApi,
} from '@/lib/api';
import { refSoporte } from '@/lib/api-error';
import { MESES } from '@/lib/analisis-financiero';
import { centimosEnMoneda, pctBps } from '@/lib/importes';

export const INFORMES_ESTADOS = {
  balance: 'Balance',
  patrimonio: 'Patrimonio',
  flujos: 'Flujos',
  sensibilidad: 'Sensibilidad',
} as const;
export type InformeEstado = keyof typeof INFORMES_ESTADOS;

const campo = `${inputCls} w-full min-w-0`;
const numero = 'px-3 py-2 text-right whitespace-nowrap tabular-nums';
const importe = (v: string | null, moneda: string) =>
  v === null ? '—' : centimosEnMoneda(v, moneda);

interface Periodo {
  desde: string;
  hasta: string;
  /** Los flujos no cuentan la apertura: sus apuntes tampoco. */
  sinApertura?: 'true';
}
interface Columna {
  clave: string;
  titulo: string;
  detalle?: string;
  /** Periodo de los apuntes que explican la columna. */
  periodo?: Periodo;
}

export function InformeEstados({
  tipo,
  ambito,
}: {
  tipo: InformeEstado;
  ambito: readonly string[];
}) {
  const [hasta, setHasta] = useState(hoyMadrid);
  const [desde, setDesde] = useState(`${hoyMadrid().slice(0, 4)}-01-01`);
  const [obra, setObra] = useState('');
  const [centro, setCentro] = useState('');
  const aFecha = tipo === 'balance' || tipo === 'sensibilidad';
  const consulta = aFecha
    ? informeAFechaQuerySchema.safeParse({
        fecha: hasta,
        obra: obra || undefined,
        centro: centro || undefined,
      })
    : informePeriodoQuerySchema.safeParse({ desde, hasta });
  const q = consulta.success ? consulta.data : null;
  const obras = useQuery({
    queryKey: [...ambito, 'obras'],
    queryFn: () => projectsApi.list('', ''),
    enabled: aFecha,
    retry: false,
  });
  const centros = useQuery({
    queryKey: [...ambito, 'centros-informes'],
    queryFn: () => controlAnaliticoApi.centros(),
    enabled: aFecha,
    retry: false,
  });
  const informe = useQuery({
    queryKey: [...ambito, tipo, q],
    enabled: !!q,
    retry: false,
    queryFn: () => leer(tipo, q!),
  });
  const error = informe.error ?? obras.error ?? centros.error;

  return (
    <>
      <section
        aria-label="Filtros del informe"
        className="mb-5 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4"
      >
        {!aFecha && (
          <label className="min-w-0">
            <span className={labelCls}>Desde</span>
            <input
              type="date"
              className={campo}
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
            />
          </label>
        )}
        <label className="min-w-0">
          <span className={labelCls}>{aFecha ? 'Fecha' : 'Hasta'}</span>
          <input
            type="date"
            className={campo}
            value={hasta}
            onChange={(e) => setHasta(e.target.value)}
          />
        </label>
        {aFecha && (
          <>
            <label className="min-w-0">
              <span className={labelCls}>Obra</span>
              <select
                className={`${selectCls} block w-full min-w-0`}
                value={obra}
                onChange={(e) => {
                  setObra(e.target.value);
                  setCentro('');
                }}
              >
                <option value="">Toda la empresa</option>
                {obras.data?.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} · {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              <span className={labelCls}>Centro de coste</span>
              <select
                className={`${selectCls} block w-full min-w-0`}
                value={centro}
                onChange={(e) => {
                  setCentro(e.target.value);
                  setObra('');
                }}
              >
                <option value="">Todos los centros</option>
                {centros.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.codigo} · {c.nombre}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </section>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error instanceof ApiError && error.code && `${error.code} · `}
          {error.message} {refSoporte(error)}
        </p>
      )}
      {!consulta.success && (
        <p
          role="status"
          className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"
        >
          {aFecha
            ? 'Indica una fecha entre 2000 y 2100.'
            : 'Indica dos fechas del mismo ejercicio, en orden.'}
        </p>
      )}
      {q && informe.isLoading && <TableSkeleton rows={8} />}
      {q && informe.data && !informe.error && (
        <Resultado
          key={JSON.stringify([tipo, q])}
          titulo={INFORMES_ESTADOS[tipo]}
          datos={informe.data}
          // El mayor se consulta por cuenta, sin filtro de centro ni reparto.
          conApuntes={!obra && !centro}
          ambito={ambito}
        />
      )}
    </>
  );
}

interface Vista {
  moneda: string;
  columnas: Columna[];
  filas: FilaInformeDto[];
  avisos: AvisoInformeDto[];
  /** Solo donde el peso sobre la fila base dice algo. */
  vertical: boolean;
  nota: { texto: string; bien: boolean } | null;
  extra: { etiqueta: string; valores: (string | null)[] }[];
}

/** Cada informe llega con su contrato; la tabla solo conoce esta vista. */
async function leer(
  tipo: InformeEstado,
  q: InformeAFechaQuery | InformePeriodoQuery,
): Promise<Vista> {
  if ('fecha' in q && tipo === 'balance') {
    const r = await informesFinancierosApi.balance(q);
    return {
      moneda: r.moneda,
      columnas: r.columnas.map((c) => ({
        clave: c.clave,
        titulo: c.etiqueta,
        detalle: formatDate(c.hasta),
        periodo: c,
      })),
      filas: r.filas,
      avisos: r.avisos,
      vertical: true,
      nota:
        r.analitico || r.descuadreCentimos[0] === null
          ? null
          : r.descuadreCentimos[0] === '0'
            ? { texto: 'El balance cuadra.', bien: true }
            : {
                texto: `Descuadre de ${importe(r.descuadreCentimos[0], r.moneda)}`,
                bien: false,
              },
      extra: [],
    };
  }
  if ('fecha' in q) {
    const r = await informesFinancierosApi.sensibilidad(q);
    return {
      moneda: r.moneda,
      columnas: r.columnas.map((c) => ({
        clave: c.clave,
        titulo: c.etiqueta,
        detalle: c.estimacion
          ? 'Estimación, no es un dato contable'
          : `${formatDate(c.desde)} a ${formatDate(c.hasta)}`,
        periodo: c.estimacion ? undefined : c,
      })),
      filas: r.filas,
      avisos: r.avisos,
      vertical: true,
      nota: null,
      extra: [
        {
          etiqueta: 'Un punto menos de aprovisionamientos',
          valores: r.sensibilidad.map(
            (s) => s?.puntoAprovisionamientosCentimos ?? null,
          ),
        },
        {
          etiqueta: 'Un 1 % más de ventas (un 1 % menos resta lo mismo)',
          valores: r.sensibilidad.map(
            (s) => s?.ventasUnoPorCientoCentimos ?? null,
          ),
        },
      ],
    };
  }
  if (tipo === 'patrimonio') {
    const r = await informesFinancierosApi.patrimonio(q);
    return {
      moneda: r.moneda,
      columnas: r.columnas.map((c) => ({
        clave: c.clave,
        titulo: c.etiqueta,
        // Solo el saldo final es la suma de todos los apuntes de la cuenta.
        periodo:
          c.clave === 'saldoFinal'
            ? { desde: `${r.hasta.slice(0, 4)}-01-01`, hasta: r.hasta }
            : undefined,
      })),
      filas: r.filas,
      avisos: r.avisos,
      vertical: false,
      nota: {
        bien: r.cuadra,
        texto: r.cuadra
          ? 'El saldo final coincide con el patrimonio neto del balance.'
          : `El balance da ${importe(r.balanceFinalCentimos, r.moneda)}`,
      },
      extra: [],
    };
  }
  const r = await informesFinancierosApi.flujos(q);
  const periodo: Periodo = {
    desde: r.desde,
    hasta: r.hasta,
    sinApertura: 'true',
  };
  const delMes = (mes: number): Periodo => {
    const m = limitesPeriodo(Number(r.hasta.slice(0, 4)), mes);
    return {
      desde: m.desde > r.desde ? m.desde : r.desde,
      hasta: m.hasta < r.hasta ? m.hasta : r.hasta,
      sinApertura: 'true',
    };
  };
  return {
    moneda: r.moneda,
    columnas: [
      ...r.meses.map((m) => ({
        clave: String(m),
        titulo: MESES[m - 1],
        periodo: delMes(m),
      })),
      { clave: 'total', titulo: 'Total', periodo },
    ],
    filas: r.filas,
    avisos: r.avisos,
    vertical: false,
    nota: {
      bien: r.cuadra,
      texto: r.cuadra
        ? 'Los flujos explican la variación del efectivo (cuentas 57).'
        : `El balance da ${importe(r.balanceFinalCentimos, r.moneda)} de efectivo`,
    },
    extra: [
      { etiqueta: 'Efectivo inicial', valores: r.efectivoInicialCentimos },
      { etiqueta: 'Efectivo final', valores: r.efectivoFinalCentimos },
    ],
  };
}

function Resultado({
  titulo,
  datos,
  conApuntes,
  ambito,
}: {
  titulo: string;
  datos: Vista;
  conApuntes: boolean;
  ambito: readonly string[];
}) {
  const [abiertas, setAbiertas] = useState<readonly string[]>([]);
  const [elegida, setElegida] = useState<({ cuenta: string } & Periodo) | null>(
    null,
  );
  const { columnas, filas, vertical, nota } = datos;
  const euros = (v: string | null) => importe(v, datos.moneda);
  const alternar = (k: string) =>
    setAbiertas((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]));
  return (
    <>
      {datos.avisos.map((a) => (
        <p
          key={a.mensaje}
          role="status"
          className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {a.mensaje}
        </p>
      ))}
      <section
        aria-label={titulo}
        className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{titulo}</caption>
          <thead className="border-b border-slate-200 text-slate-600">
            <tr>
              <th scope="col" className="px-3 py-2 text-left">
                Partida
              </th>
              {columnas.map((c) => (
                <th key={c.clave} scope="col" className="px-3 py-2 text-right">
                  {c.titulo}
                  {c.detalle && (
                    <span className="block text-xs font-normal">
                      {c.detalle}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filas
              .filter(
                (f) =>
                  f.tipo !== 'cuentas' || f.valores.some((v) => v && v !== '0'),
              )
              .map((f) => (
                <Fragment key={f.clave}>
                  <tr
                    className={
                      f.tipo === 'subtotal' ? 'bg-slate-50 font-semibold' : ''
                    }
                  >
                    <th
                      scope="row"
                      className="px-3 py-2 text-left font-[inherit]"
                    >
                      {f.cuentas.length ? (
                        <button
                          type="button"
                          aria-expanded={abiertas.includes(f.clave)}
                          className="pl-3 text-left underline decoration-dotted underline-offset-4"
                          onClick={() => alternar(f.clave)}
                        >
                          {f.etiqueta}
                        </button>
                      ) : (
                        f.etiqueta
                      )}
                    </th>
                    {f.valores.map((v, i) => (
                      <td key={columnas[i].clave} className={numero}>
                        {euros(v)}
                        {vertical && f.verticalBps[i] !== null && (
                          <span className="block text-xs font-normal text-slate-600">
                            {pctBps(f.verticalBps[i])}
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                  {abiertas.includes(f.clave) &&
                    f.cuentas.map((c) => (
                      <tr key={c.codigo} className="text-slate-600">
                        <th
                          scope="row"
                          className="py-1.5 pr-3 pl-10 text-left font-normal"
                        >
                          {c.codigo} · {c.nombre}
                        </th>
                        {c.valores.map((v, i) => {
                          const { clave, titulo, periodo } = columnas[i];
                          return (
                            <td key={clave} className={numero}>
                              {/* Una línea calculada no es una cuenta del plan. */}
                              {conApuntes &&
                              periodo &&
                              v !== null &&
                              /^\d+$/.test(c.codigo) ? (
                                <button
                                  type="button"
                                  aria-label={`Apuntes de ${c.codigo}, ${titulo}: ${euros(v)}`}
                                  className="underline decoration-dotted underline-offset-4"
                                  onClick={() =>
                                    setElegida({
                                      cuenta: c.codigo,
                                      desde: periodo.desde,
                                      hasta: periodo.hasta,
                                      sinApertura: periodo.sinApertura,
                                    })
                                  }
                                >
                                  {euros(v)}
                                </button>
                              ) : (
                                euros(v)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            {datos.extra.map((x) => (
              <tr key={x.etiqueta} className="bg-sky-50/60">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {x.etiqueta}
                </th>
                {x.valores.map((v, i) => (
                  <td key={columnas[i].clave} className={numero}>
                    {euros(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {nota && (
        <p
          role="status"
          className={`mt-3 text-sm ${nota.bien ? 'text-emerald-800' : 'text-red-800'}`}
        >
          {nota.texto}
        </p>
      )}
      {elegida && (
        <Apuntes
          {...elegida}
          moneda={datos.moneda}
          ambito={ambito}
          cerrar={() => setElegida(null)}
        />
      )}
    </>
  );
}

function Apuntes({
  cuenta,
  desde,
  hasta,
  sinApertura,
  moneda,
  ambito,
  cerrar,
}: Periodo & {
  cuenta: string;
  moneda: string;
  ambito: readonly string[];
  cerrar: () => void;
}) {
  const mayor = useQuery({
    queryKey: [...ambito, 'apuntes', cuenta, desde, hasta, sinApertura],
    queryFn: () =>
      contabilidadApi.mayor(cuenta, desde, hasta, {
        sinCierre: 'true',
        sinApertura,
      }),
    retry: false,
  });
  return (
    <section
      aria-label={`Apuntes de la cuenta ${cuenta}`}
      className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-900">
          Apuntes de la {cuenta}, del {formatDate(desde)} al {formatDate(hasta)}
        </h2>
        <button
          type="button"
          className="rounded-lg px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100"
          onClick={cerrar}
        >
          Cerrar
        </button>
      </div>
      {mayor.isLoading && <TableSkeleton rows={3} />}
      {mayor.error && (
        <p role="alert" className="text-sm text-red-800">
          {mayor.error.message} {refSoporte(mayor.error)}
        </p>
      )}
      {mayor.data && (
        <table className="w-full text-sm">
          <thead className="text-slate-600">
            <tr>
              <th className="px-3 py-1.5 text-left">Fecha</th>
              <th className="px-3 py-1.5 text-left">Asiento</th>
              <th className="px-3 py-1.5 text-left">Concepto</th>
              <th className="px-3 py-1.5 text-right">Debe</th>
              <th className="px-3 py-1.5 text-right">Haber</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {mayor.data.movimientos.map((m, i) => (
              <tr key={i}>
                <td className="px-3 py-1.5">{formatDate(m.fecha)}</td>
                <td className="px-3 py-1.5">{m.numero}</td>
                <td className="px-3 py-1.5">{m.concepto}</td>
                <td className={numero}>
                  {formatEur(m.debe).replace(
                    '€',
                    moneda === 'EUR' ? '€' : moneda,
                  )}
                </td>
                <td className={numero}>
                  {formatEur(m.haber).replace(
                    '€',
                    moneda === 'EUR' ? '€' : moneda,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {mayor.data?.truncado && (
        <p className="mt-2 text-sm text-amber-900">
          Hay más apuntes: consulta el libro mayor en Contabilidad.
        </p>
      )}
    </section>
  );
}
