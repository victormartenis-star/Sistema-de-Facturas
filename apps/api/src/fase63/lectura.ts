import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  ledgerAccounts,
  ledgerBalancesMonthly,
  legalThresholds as umbrales,
  taxParameters,
  taxRegimes,
  thresholdEvaluations as evaluaciones,
  trabajadores,
  type DbOrTx,
} from '@erp/db';
import {
  CODIGOS_UMBRAL,
  MAGNITUDES,
  evaluarUmbral,
  plantillaMedia,
  proyectarCruce,
  type CifraMedida,
  type CodigoUmbral,
  type Magnitud,
  type ReglaUmbralLegal,
} from '@erp/shared';
import { leerMayorPorPersona } from '../fase60/lectura';

export type Umbral63 = typeof umbrales.$inferSelect;
export type Evaluacion63 = typeof evaluaciones.$inferSelect;

/**
 * Ejercicios que se miran hacia atrás: la situación ganada o perdida hace años
 * se mantiene mientras no haya otra racha, así que no basta con los últimos.
 */
const HISTORIA = 30;
/** Los que se enseñan. */
const VISIBLES = 7;
const DOCE = () => Array<bigint>(12).fill(0n);

/* ───────────────────────────── magnitudes ───────────────────────────── */

type PorAnio = Map<number, bigint[]>;
const anotar = (m: PorAnio, anio: number, mes: number, importe: bigint) => {
  const fila = m.get(anio) ?? DOCE();
  if (mes >= 1 && mes <= 12) fila[mes - 1] += importe;
  m.set(anio, fila);
};

/** Cifra de negocios por meses y activo a fin de cada ejercicio. */
async function leerMayor(
  ex: DbOrTx,
  companyId: string,
  hastaAnio: number,
  hoy: string,
) {
  const b = ledgerBalancesMonthly;
  const filas = await ex
    .select({
      anio: b.fiscalYear,
      mes: b.month,
      ventas:
        sql<bigint>`coalesce(sum(${b.creditCents} - ${b.debitCents}) filter (where ${ledgerAccounts.code} like '70%'), 0)`.mapWith(
          BigInt,
        ),
      activo:
        sql<bigint>`coalesce(sum(${b.debitCents} - ${b.creditCents}) filter (where ${ledgerAccounts.type} = 'activo'), 0)`.mapWith(
          BigInt,
        ),
    })
    .from(b)
    .innerJoin(
      ledgerAccounts,
      and(
        eq(ledgerAccounts.companyId, b.companyId),
        eq(ledgerAccounts.id, b.accountId),
      ),
    )
    .where(and(eq(b.companyId, companyId), lte(b.fiscalYear, hastaAnio)))
    .groupBy(b.fiscalYear, b.month)
    .orderBy(b.fiscalYear, b.month);
  const anioHoy = Number(hoy.slice(0, 4));
  const mesHoy = Number(hoy.slice(5, 7));
  const ventas: PorAnio = new Map();
  const activo = new Map<number, bigint>();
  // El activo se arrastra: el cierre (13) de un año y la apertura (0) del
  // siguiente se compensan, se haya cerrado el ejercicio o no.
  let saldo = 0n;
  for (const f of filas) {
    if (f.anio === anioHoy && f.mes > mesHoy) continue;
    saldo += f.activo;
    if (f.mes === 13) continue;
    activo.set(f.anio, saldo);
    anotar(ventas, f.anio, f.mes, f.ventas);
  }
  return { ventas, activo };
}

/**
 * Volumen de operaciones a efectos del IVA: ventas con efecto, sin cuota, por
 * su fecha de devengo. No cuentan las no sujetas ni los bienes de inversión.
 */
async function leerVolumen(
  ex: DbOrTx,
  companyId: string,
  hasta: string,
): Promise<PorAnio> {
  const r = await ex.execute(sql`
    select extract(year from x.fecha)::int as anio, extract(month from x.fecha)::int as mes,
      (sum(x.base) * 100)::bigint::text as base
    from (select i.base_amount as base,
        erp_fecha_iva(true, i.isp, i.issue_date, t.operation_date, t.registration_date) as fecha
      from invoices i
      left join invoice_tax_data t on t.company_id = i.company_id and t.invoice_id = i.id
      where i.company_id = ${companyId} and i.deleted_at is null and i.kind = 'venta'
        and i.status in ('aprobada', 'pagada', 'rectificada')
        and coalesce(t.treatment, 'sujeto') <> 'no_sujeto'
        and not coalesce(t.investment_good, false)) x
    where x.fecha <= ${hasta}
    group by 1, 2`);
  const salida: PorAnio = new Map();
  for (const f of r.rows as { anio: number; mes: number; base: string }[])
    anotar(salida, f.anio, f.mes, BigInt(f.base));
  return salida;
}

const huellaDe = (calculado: Record<Magnitud, bigint | null>) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        MAGNITUDES.map((m) => [m, calculado[m]?.toString() ?? null]),
      ),
    )
    .digest('hex');

export const evaluacionesVivas = (
  ex: DbOrTx,
  companyId: string,
  ejercicio?: number,
) =>
  ex
    .select()
    .from(evaluaciones)
    .where(
      and(
        eq(evaluaciones.companyId, companyId),
        inArray(evaluaciones.status, ['propuesta', 'aprobada']),
        ejercicio === undefined ? undefined : eq(evaluaciones.year, ejercicio),
      ),
    )
    .orderBy(desc(evaluaciones.year));

/**
 * Magnitudes de cada ejercicio: lo que calcula el ERP y, si hay una evaluación
 * aprobada, lo declarado con documento, que prevalece.
 */
export async function leerMagnitudes(
  ex: DbOrTx,
  companyId: string,
  ejercicios: readonly number[],
  hoy: string,
) {
  const anioHoy = Number(hoy.slice(0, 4));
  const hasta = Math.min(Math.max(...ejercicios), anioHoy);
  const mayor = await leerMayor(ex, companyId, hasta, hoy);
  const volumen = await leerVolumen(
    ex,
    companyId,
    hasta === anioHoy ? hoy : `${hasta}-12-31`,
  );
  const personal = await ex
    .select({ alta: trabajadores.fechaAlta, baja: trabajadores.fechaBaja })
    .from(trabajadores)
    .where(
      and(
        eq(trabajadores.companyId, companyId),
        eq(trabajadores.tipo, 'propio'),
        isNull(trabajadores.deletedAt),
      ),
    );
  const vinculadas = await leerMayorPorPersona(ex, companyId, ejercicios, hoy);
  const vivas = new Map(
    (await evaluacionesVivas(ex, companyId)).map((e) => [e.year, e]),
  );
  const suma = (x: bigint[] | undefined) =>
    x ? x.reduce((t, v) => t + v, 0n) : null;

  return ejercicios.map((ejercicio) => {
    const terminado = ejercicio < anioHoy;
    const empezado = ejercicio <= anioHoy;
    const mensual: Partial<Record<Magnitud, PorAnio>> = {
      cifra_negocios: mayor.ventas,
      volumen_operaciones: volumen,
    };
    const plantilla = plantillaMedia(personal, ejercicio);
    const calculado: Record<Magnitud, bigint | null> = {
      cifra_negocios: suma(mayor.ventas.get(ejercicio)),
      activo: mayor.activo.get(ejercicio) ?? null,
      // Sin personal propio en el ERP no se sabe: no es una plantilla de cero.
      plantilla_media:
        empezado && personal.length > plantilla.sinFecha
          ? plantilla.centesimas
          : null,
      volumen_operaciones: suma(volumen.get(ejercicio)),
      // Lo mayor con una sola persona; sin partes marcadas no se sabe.
      operaciones_vinculadas: vinculadas.get(ejercicio) ?? null,
    };
    const huella = huellaDe(calculado);
    const evaluacion = vivas.get(ejercicio) ?? null;
    const declarado = (m: Magnitud) => {
      if (evaluacion?.status !== 'aprobada') return null;
      const v = evaluacion.figures.find((f) => f.magnitud === m)?.declarado;
      return v == null ? null : BigInt(v);
    };
    /** Previsión y fecha de cruce de lo que se acumula por meses. */
    const proyectar = (
      m: Magnitud,
      limite: bigint | null,
      comparador: ReglaUmbralLegal['comparador'],
    ) => {
      const serie = mensual[m];
      // Sin nada registrado este año no hay ritmo que proyectar.
      if (terminado || !empezado || !serie?.has(ejercicio)) return null;
      const previa = vivas.get(ejercicio - 1);
      // Si el año anterior se declaró a mano, sus meses no están completos.
      const incompleto =
        previa?.status === 'aprobada' &&
        previa.figures.some((f) => f.magnitud === m && f.declarado !== null);
      return proyectarCruce({
        ejercicio,
        hoy,
        mensual: serie.get(ejercicio)!,
        anterior: incompleto ? null : (serie.get(ejercicio - 1) ?? null),
        limite,
        comparador,
      });
    };
    const cifras = Object.fromEntries(
      MAGNITUDES.map((m) => {
        const d = declarado(m);
        const valor = d ?? calculado[m];
        const p = proyectar(m, null, 'mayor');
        return [
          m,
          {
            calculado: calculado[m],
            declarado: d,
            valor,
            // Activo y plantilla: si nada cambia, acaban como están hoy.
            proyectado: p ? p.proyectado : valor,
          },
        ];
      }),
    ) as Record<
      Magnitud,
      CifraMedida & { calculado: bigint | null; declarado: bigint | null }
    >;
    return {
      ejercicio,
      terminado,
      huella,
      calculado,
      cifras,
      trabajadoresSinFecha: plantilla.sinFecha,
      evaluacion,
      proyectar,
    };
  });
}
type Magnitudes63 = Awaited<ReturnType<typeof leerMagnitudes>>[number];

/* ───────────────────────────── situación ───────────────────────────── */

export const reglaDe = (u: Umbral63): ReglaUmbralLegal => ({
  limites: u.limits.map((l) => ({
    magnitud: l.magnitud as Magnitud,
    valor: BigInt(l.valor),
  })),
  minimoLimites: u.minimumLimits,
  ejerciciosConsecutivos: u.consecutiveYears,
  comparador: u.comparison as ReglaUmbralLegal['comparador'],
});

/** El mismo límite guardado para el IVA o el IS debe decir lo mismo. */
async function limitesFiscales(ex: DbOrTx, companyId: string, anio: number) {
  const [regimen] = await ex
    .select({ v: taxRegimes.largeCompanyThresholdCents })
    .from(taxRegimes)
    .where(and(eq(taxRegimes.companyId, companyId), eq(taxRegimes.year, anio)));
  const [is] = await ex
    .select({
      base: taxParameters.installmentThresholdCents,
      reducida: taxParameters.smallCompanyThresholdCents,
    })
    .from(taxParameters)
    .where(
      and(eq(taxParameters.companyId, companyId), eq(taxParameters.year, anio)),
    );
  const salida: Partial<Record<CodigoUmbral, bigint>> = {};
  if (regimen) salida.gran_empresa_iva = regimen.v;
  if (is) {
    salida.fraccionado_base = is.base;
    salida.reducida_dimension = is.reducida;
  }
  return salida;
}

function situacionConFecha(u: Umbral63, hoy: string) {
  const cierre = `${u.year}-12-31`;
  const previsto = u.effectiveDate! <= cierre;
  // Hasta que llega la fecha no es exigible, aunque caiga en el ejercicio.
  // De un ejercicio sin empezar solo hay previsión, como en las cifras.
  const superado =
    `${u.year}-01-01` > hoy ? null : previsto && u.effectiveDate! <= hoy;
  const anterior = u.effectiveDate! <= `${u.year - 1}-12-31`;
  return {
    limites: [],
    ejercicios: [],
    superado,
    previsto,
    anterior,
    cambia: previsto !== anterior,
    fechaCruce: u.effectiveDate,
  };
}

/** Situación de cada umbral del catálogo en un ejercicio. */
export async function situacionUmbrales(
  ex: DbOrTx,
  companyId: string,
  ejercicio: number,
  hoy: string,
) {
  const catalogo = await ex
    .select()
    .from(umbrales)
    .where(
      and(eq(umbrales.companyId, companyId), lte(umbrales.year, ejercicio)),
    );
  const deAnio = new Map(catalogo.map((u) => [`${u.code}|${u.year}`, u]));
  const anios = Array.from(
    { length: HISTORIA + 2 },
    (_, i) => ejercicio - HISTORIA - 1 + i,
  );
  const magnitudes = new Map<number, Magnitudes63>(
    (await leerMagnitudes(ex, companyId, anios, hoy)).map((m) => [
      m.ejercicio,
      m,
    ]),
  );
  const fiscales = await limitesFiscales(ex, companyId, ejercicio);

  const filas = CODIGOS_UMBRAL.flatMap((codigo) => {
    const u = deAnio.get(`${codigo}|${ejercicio}`);
    if (!u) return [];
    const medido = ejercicio - u.yearLag;
    const serie = anios
      .filter((a) => a <= medido && a >= medido - HISTORIA)
      .map((a) => {
        const m = magnitudes.get(a)!;
        const propia = deAnio.get(`${codigo}|${a + u.yearLag}`);
        return {
          ejercicio: a,
          terminado: m.terminado,
          // Cada año, con sus límites; si no están cargados, con los de este.
          regla: reglaDe(propia && propia.limits.length > 0 ? propia : u),
          cifras: m.cifras,
        };
      });
    let s;
    if (u.effectiveDate) s = situacionConFecha(u, hoy);
    else {
      const regla = reglaDe(u);
      const e = evaluarUmbral(serie);
      const limites = e.limites.map((l) => ({
        ...l,
        fechaCruce:
          magnitudes
            .get(medido)!
            .proyectar(l.magnitud, l.limite, regla.comparador)?.fechaCruce ??
          null,
      }));
      // Con varios límites o varios años no hay una única fecha de cruce.
      const unico = limites.length === 1 && regla.ejerciciosConsecutivos === 1;
      s = {
        ...e,
        ejercicios: e.ejercicios.slice(-VISIBLES),
        limites,
        fechaCruce: unico ? limites[0].fechaCruce : null,
      };
    }
    const rige = (superado: boolean | null) =>
      superado === null ? null : superado === (u.appliesWhen === 'superado');
    const fiscal = fiscales[codigo];
    return [
      {
        id: u.id,
        codigo,
        ejercicioMedido: medido,
        ...s,
        /** Si la consecuencia rige hoy y si se prevé que rija. */
        vigente: rige(s.superado),
        vigentePrevisto: rige(s.previsto),
        consecuencia: u.consequence,
        norma: u.legalBasis,
        avisos:
          fiscal !== undefined &&
          u.limits.length === 1 &&
          BigInt(u.limits[0].valor) !== fiscal
            ? ['DISTINTO_DE_PARAMETROS_FISCALES']
            : [],
        version: u.version,
      },
    ];
  });
  return {
    umbrales: filas,
    sinCatalogo: CODIGOS_UMBRAL.filter((c) => !deAnio.has(`${c}|${ejercicio}`)),
    magnitudes: anios.slice(-VISIBLES).map((a) => magnitudes.get(a)!),
  };
}
