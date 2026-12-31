/**
 * Opción 2 · Tramo 3 (cierre de la Opción 2) — Analítica ejecutiva CO-PA por
 * obra, reparto presupuestario por capítulo y periodificaciones
 * complementarias. Reglas puras y deterministas en céntimos `BigInt`.
 *
 * Periodificación complementaria (a fin de mes, revertida el día 1):
 *  - producción: ejecutado a origen declarado − certificado a origen al corte
 *    (> 0 y ejecutado ≤ vigente) → 4309 / 7050 por obra. Complementa la obra
 *    en curso (WIP), que regulariza lo certificado y aún no facturado.
 *  - servicios: certificaciones de subcontrata aprobadas sin factura
 *    aprobada al corte → 6070 / 4009 por obra.
 *
 * Desglose por capítulo: el coste de cada fase se reparte entre los capítulos
 * de las partidas del presupuesto activo de esa fase en proporción a su
 * importe (mayor resto, la suma se conserva); sin fase, sin partidas o de
 * subcontratas → fila «sin capítulo». La suma de filas iguala el control de
 * la obra (`calcularControlObra`).
 *
 * CO-PA: ingresos devengados = certificado a origen + producción no
 * certificada; costes devengados = real + periodificado (incluye servicios);
 * margen devengado y en caja (cobrado − pagado en base) y desviación frente
 * al vigente.
 */
import { z } from 'zod';
import type { LineaPropuesta } from './contabilidad';
import {
  nivelConsumo,
  type CapituloVigente,
  type NivelControlObra,
} from './control-presupuestario-obra';
import { NIVELES_CONTROL_OBRA } from './control-presupuestario-obra';
import { centsToNumeric, mulDivRound } from './dinero';

/* ─────────────────────────── constantes ─────────────────────────── */

export const CUENTAS_COMPLEMENTARIA = {
  /** Clientes, producción ejecutada pendiente de facturar. */
  produccionPendiente: '4309',
  /** Ejecución de obra. */
  ingresoObra: '7050',
  /** Trabajos realizados por subcontratas. */
  servicios: '6070',
  /** Proveedores, facturas pendientes de recibir o formalizar. */
  pendientesRecibir: '4009',
} as const;

export const TIPOS_LINEA_COMPLEMENTARIA = ['produccion', 'servicio'] as const;
export type TipoLineaComplementaria =
  (typeof TIPOS_LINEA_COMPLEMENTARIA)[number];

export const ESTADOS_COMPLEMENTARIA = [
  'borrador',
  'aprobada',
  'anulada',
] as const;
export type EstadoComplementaria = (typeof ESTADOS_COMPLEMENTARIA)[number];

export const CODIGOS_ERROR_ANALITICA_OBRA = [
  'COMPLEMENTARY_NOT_FOUND',
  'COMPLEMENTARY_EXISTS',
  'COMPLEMENTARY_NOT_DRAFT',
  'COMPLEMENTARY_EMPTY',
  'COMPLEMENTARY_STALE',
  'COMPLEMENTARY_UNBALANCED',
  'COMPLEMENTARY_DUPLICATE_PROJECT',
  'COMPLEMENTARY_PRODUCTION_NOT_POSITIVE',
  'COMPLEMENTARY_PRODUCTION_EXCEEDS_BUDGET',
  'COPA_CLOSE_EXISTS',
  'COPA_NO_PROJECTS',
  'SOD_CONFLICT',
] as const;
export type CodigoErrorAnaliticaObra =
  (typeof CODIGOS_ERROR_ANALITICA_OBRA)[number];

/** Códigos que la API traduce a 409 (el resto 403, 404 o 422). */
export const CODIGOS_CONFLICTO_ANALITICA_OBRA: readonly CodigoErrorAnaliticaObra[] =
  [
    'COMPLEMENTARY_EXISTS',
    'COMPLEMENTARY_NOT_DRAFT',
    'COMPLEMENTARY_STALE',
    'COPA_CLOSE_EXISTS',
  ];

export class ErrorAnaliticaObra extends Error {
  constructor(
    readonly code: CodigoErrorAnaliticaObra,
    message: string,
    readonly detalle?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ErrorAnaliticaObra';
  }
}

/* ─────────────────────────── utilidades ─────────────────────────── */

/** Puntos básicos de `parte` sobre `base` (half-up simétrico); null sin base. */
export function bpsSobre(parte: bigint, base: bigint): bigint | null {
  return base > 0n ? mulDivRound(parte, 10_000n, base) : null;
}

/**
 * Reparto exacto de `total` en proporción a `pesos` (≥ 0, suma > 0) por el
 * método del mayor resto: la suma de las partes es exactamente `total`; los
 * empates de resto se resuelven por orden de entrada.
 */
export function repartoExacto(
  total: bigint,
  pesos: readonly bigint[],
): bigint[] {
  const suma = pesos.reduce((s, p) => s + p, 0n);
  if (pesos.some((p) => p < 0n) || suma <= 0n)
    throw new RangeError('Pesos de reparto no válidos');
  const signo = total < 0n ? -1n : 1n;
  const abs = total * signo;
  const partes = pesos.map((p) => (abs * p) / suma);
  let resto = abs - partes.reduce((s, p) => s + p, 0n);
  const orden = pesos
    .map((p, i) => ({ i, r: (abs * p) % suma }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of orden) {
    if (resto === 0n) break;
    partes[i] += 1n;
    resto -= 1n;
  }
  return partes.map((p) => p * signo);
}

const noNegativo = (v: bigint) => (v > 0n ? v : 0n);

/* ─────────────────── periodificación complementaria ─────────────────── */

export interface ProduccionDeclarada {
  projectId: string;
  capitulo: string | null;
  ejecutadoOrigen: bigint;
  descripcion?: string | null;
}

export interface DatosProduccionObra {
  certificadoOrigen: bigint;
  vigente: bigint;
}

export interface ServicioDevengado {
  certId: string;
  projectId: string;
  proveedorId: string | null;
  importe: bigint;
  descripcion: string;
}

export interface LineaComplementaria {
  posicion: number;
  tipo: TipoLineaComplementaria;
  projectId: string;
  capitulo: string | null;
  certId: string | null;
  proveedorId: string | null;
  descripcion: string;
  ejecutadoOrigen: bigint | null;
  certificadoOrigen: bigint | null;
  importe: bigint;
  cuenta: string;
}

export interface CalculoComplementaria {
  lineas: LineaComplementaria[];
  produccion: bigint;
  servicios: bigint;
  total: bigint;
}

const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function calcularComplementaria(p: {
  produccion: readonly ProduccionDeclarada[];
  datos: ReadonlyMap<string, DatosProduccionObra>;
  servicios: readonly ServicioDevengado[];
}): CalculoComplementaria {
  const vistas = new Set<string>();
  const lineas: LineaComplementaria[] = [];
  let produccion = 0n;
  for (const d of p.produccion) {
    if (vistas.has(d.projectId))
      throw new ErrorAnaliticaObra(
        'COMPLEMENTARY_DUPLICATE_PROJECT',
        'Cada obra se declara una sola vez por periodificación',
        { projectId: d.projectId },
      );
    vistas.add(d.projectId);
    const datos = p.datos.get(d.projectId) ?? {
      certificadoOrigen: 0n,
      vigente: 0n,
    };
    const importe = d.ejecutadoOrigen - datos.certificadoOrigen;
    if (importe <= 0n)
      throw new ErrorAnaliticaObra(
        'COMPLEMENTARY_PRODUCTION_NOT_POSITIVE',
        'El ejecutado a origen debe superar lo certificado a origen al corte',
        {
          projectId: d.projectId,
          certificadoOrigenCentimos: datos.certificadoOrigen.toString(),
        },
      );
    if (d.ejecutadoOrigen > datos.vigente)
      throw new ErrorAnaliticaObra(
        'COMPLEMENTARY_PRODUCTION_EXCEEDS_BUDGET',
        'El ejecutado a origen no puede superar el presupuesto vigente de la obra',
        { projectId: d.projectId, vigenteCentimos: datos.vigente.toString() },
      );
    produccion += importe;
    lineas.push({
      posicion: 0,
      tipo: 'produccion',
      projectId: d.projectId,
      capitulo: d.capitulo,
      certId: null,
      proveedorId: null,
      descripcion:
        d.descripcion?.trim() || 'Obra ejecutada pendiente de certificar',
      ejecutadoOrigen: d.ejecutadoOrigen,
      certificadoOrigen: datos.certificadoOrigen,
      importe,
      cuenta: CUENTAS_COMPLEMENTARIA.ingresoObra,
    });
  }
  let servicios = 0n;
  for (const s of [...p.servicios].sort(
    (a, b) =>
      porTexto(a.projectId, b.projectId) || porTexto(a.certId, b.certId),
  )) {
    if (s.importe <= 0n) continue;
    servicios += s.importe;
    lineas.push({
      posicion: 0,
      tipo: 'servicio',
      projectId: s.projectId,
      capitulo: null,
      certId: s.certId,
      proveedorId: s.proveedorId,
      descripcion: s.descripcion,
      ejecutadoOrigen: null,
      certificadoOrigen: null,
      importe: s.importe,
      cuenta: CUENTAS_COMPLEMENTARIA.servicios,
    });
  }
  if (lineas.length === 0)
    throw new ErrorAnaliticaObra(
      'COMPLEMENTARY_EMPTY',
      'No hay producción declarada ni servicios devengados que periodificar',
    );
  lineas.forEach((l, i) => (l.posicion = i + 1));
  return { lineas, produccion, servicios, total: produccion + servicios };
}

/**
 * Asiento de la periodificación complementaria agrupado por obra:
 * producción 4309 / 7050 y servicios 6070 / 4009.
 */
export function asientoComplementaria(
  lineas: readonly Pick<
    LineaComplementaria,
    'tipo' | 'projectId' | 'importe'
  >[],
  concepto: string,
): LineaPropuesta[] {
  const grupos = new Map<
    string,
    { tipo: TipoLineaComplementaria; projectId: string; importe: bigint }
  >();
  for (const l of lineas) {
    const k = `${l.tipo}|${l.projectId}`;
    const g = grupos.get(k);
    if (g) g.importe += l.importe;
    else
      grupos.set(k, {
        tipo: l.tipo,
        projectId: l.projectId,
        importe: l.importe,
      });
  }
  const salida: LineaPropuesta[] = [];
  for (const g of [...grupos.values()].sort(
    (a, b) => porTexto(a.tipo, b.tipo) || porTexto(a.projectId, b.projectId),
  )) {
    const importe = centsToNumeric(g.importe);
    const [debe, haber] =
      g.tipo === 'produccion'
        ? [
            CUENTAS_COMPLEMENTARIA.produccionPendiente,
            CUENTAS_COMPLEMENTARIA.ingresoObra,
          ]
        : [
            CUENTAS_COMPLEMENTARIA.servicios,
            CUENTAS_COMPLEMENTARIA.pendientesRecibir,
          ];
    salida.push(
      {
        cuenta: debe,
        debe: importe,
        haber: '0.00',
        projectId: g.projectId,
        concepto,
      },
      {
        cuenta: haber,
        debe: '0.00',
        haber: importe,
        projectId: g.projectId,
        concepto,
      },
    );
  }
  return salida;
}

export function validarAprobacionComplementaria(p: {
  estado: EstadoComplementaria;
  preparadaPor: string;
  usuario: string;
  cuadra: boolean;
}): void {
  if (p.estado !== 'borrador')
    throw new ErrorAnaliticaObra(
      'COMPLEMENTARY_NOT_DRAFT',
      'Solo se aprueba una periodificación complementaria en borrador',
    );
  if (p.preparadaPor === p.usuario)
    throw new ErrorAnaliticaObra(
      'SOD_CONFLICT',
      'Quien prepara la periodificación complementaria no puede aprobarla',
    );
  if (!p.cuadra)
    throw new ErrorAnaliticaObra(
      'COMPLEMENTARY_UNBALANCED',
      'El asiento de la periodificación complementaria no cuadra',
    );
}

/* ─────────────────────── desglose por capítulo ─────────────────────── */

export interface EntradaDesgloseCapitulos {
  /** Vigente por capítulo (`vigentePorCapitulo`). */
  vigente: readonly CapituloVigente[];
  /** Partidas del presupuesto activo: fase, capítulo e importe (peso). */
  partidas: readonly {
    phaseId: string | null;
    capitulo: string;
    importe: bigint;
  }[];
  pedidos: readonly {
    pedidoId: string;
    phaseId: string | null;
    importe: bigint;
    ejecutado: bigint;
  }[];
  subcontratas: readonly { importe: bigint; ejecutado: bigint }[];
  realPorFase: readonly { phaseId: string | null; importe: bigint }[];
  periodificado: readonly {
    pedidoId: string | null;
    phaseId: string | null;
    importe: bigint;
  }[];
  umbrales: { avisoBps: number; criticoBps: number };
}

export interface FilaDesgloseCapitulo {
  /** null = sin capítulo (sin fase, fase sin partidas o subcontratas). */
  capitulo: string | null;
  vigente: bigint;
  comprometido: bigint;
  costeReal: bigint;
  periodificado: bigint;
  total: bigint;
  disponible: bigint;
  desviacion: bigint;
  desviacionBps: bigint | null;
  consumoBps: bigint | null;
  nivel: NivelControlObra;
}

type Magnitud = 'comprometido' | 'costeReal' | 'periodificado';

export function desgloseCapitulos(e: EntradaDesgloseCapitulos): {
  capitulos: FilaDesgloseCapitulo[];
  totales: FilaDesgloseCapitulo;
} {
  // Fase → capítulos con peso (importe de sus partidas).
  const fases = new Map<string, Map<string, bigint>>();
  for (const p of e.partidas) {
    if (!p.phaseId || p.importe <= 0n) continue;
    const m = fases.get(p.phaseId) ?? new Map<string, bigint>();
    m.set(p.capitulo, (m.get(p.capitulo) ?? 0n) + p.importe);
    fases.set(p.phaseId, m);
  }
  const SIN = '\u0000';
  const acum = new Map<string, Record<Magnitud, bigint>>();
  const fila = (k: string) => {
    let f = acum.get(k);
    if (!f) {
      f = { comprometido: 0n, costeReal: 0n, periodificado: 0n };
      acum.set(k, f);
    }
    return f;
  };
  const imputar = (phaseId: string | null, mag: Magnitud, importe: bigint) => {
    if (importe === 0n) return;
    const caps = phaseId ? fases.get(phaseId) : undefined;
    if (!caps) {
      fila(SIN)[mag] += importe;
      return;
    }
    const claves = [...caps.keys()].sort(porTexto);
    const partes = repartoExacto(
      importe,
      claves.map((c) => caps.get(c)!),
    );
    claves.forEach((c, i) => (fila(c)[mag] += partes[i]));
  };

  const pedidoFase = new Map(e.pedidos.map((p) => [p.pedidoId, p.phaseId]));
  const periodificadoPorPedido = new Map<string, bigint>();
  for (const l of e.periodificado) {
    const fase =
      l.pedidoId && pedidoFase.has(l.pedidoId)
        ? pedidoFase.get(l.pedidoId)!
        : l.phaseId;
    imputar(fase, 'periodificado', l.importe);
    if (l.pedidoId)
      periodificadoPorPedido.set(
        l.pedidoId,
        (periodificadoPorPedido.get(l.pedidoId) ?? 0n) + l.importe,
      );
  }
  for (const p of e.pedidos)
    imputar(
      p.phaseId,
      'comprometido',
      noNegativo(
        p.importe -
          p.ejecutado -
          (periodificadoPorPedido.get(p.pedidoId) ?? 0n),
      ),
    );
  for (const s of e.subcontratas)
    imputar(null, 'comprometido', noNegativo(s.importe - s.ejecutado));
  for (const r of e.realPorFase) imputar(r.phaseId, 'costeReal', r.importe);

  const construir = (
    capitulo: string | null,
    vigente: bigint,
    m: Record<Magnitud, bigint>,
  ): FilaDesgloseCapitulo => {
    const total = m.comprometido + m.costeReal + m.periodificado;
    const desviacion = total - vigente;
    const consumoBps = bpsSobre(total, vigente);
    return {
      capitulo,
      vigente,
      ...m,
      total,
      disponible: vigente - total,
      desviacion,
      desviacionBps: bpsSobre(desviacion, vigente),
      consumoBps,
      nivel: nivelConsumo(consumoBps, e.umbrales),
    };
  };
  const vigentes = new Map(e.vigente.map((c) => [c.capitulo, c.vigente]));
  const claves = [
    ...new Set([
      ...vigentes.keys(),
      ...[...acum.keys()].filter((k) => k !== SIN),
    ]),
  ].sort(porTexto);
  const capitulos = claves.map((c) =>
    construir(
      c,
      vigentes.get(c) ?? 0n,
      acum.get(c) ?? { comprometido: 0n, costeReal: 0n, periodificado: 0n },
    ),
  );
  const sin = acum.get(SIN);
  if (
    sin &&
    (sin.comprometido !== 0n ||
      sin.costeReal !== 0n ||
      sin.periodificado !== 0n)
  )
    capitulos.push(construir(null, 0n, sin));
  const suma = (k: Magnitud) => capitulos.reduce((s, f) => s + f[k], 0n);
  const totales = construir(
    null,
    capitulos.reduce((s, f) => s + f.vigente, 0n),
    {
      comprometido: suma('comprometido'),
      costeReal: suma('costeReal'),
      periodificado: suma('periodificado'),
    },
  );
  return { capitulos, totales };
}

/* ─────────────────────────── CO-PA ejecutivo ─────────────────────────── */

export interface EntradaCopaObra {
  projectId: string;
  vigente: bigint;
  certificado: bigint;
  produccionNoCertificada: bigint;
  costeReal: bigint;
  periodificado: bigint;
  cobrado: bigint;
  pagado: bigint;
}

export interface CopaObra extends EntradaCopaObra {
  ingresos: bigint;
  costes: bigint;
  margen: bigint;
  margenBps: bigint | null;
  margenCaja: bigint;
  desviacion: bigint;
  desviacionBps: bigint | null;
}

export function copaObra(e: EntradaCopaObra): CopaObra {
  if (e.produccionNoCertificada < 0n || e.periodificado < 0n)
    throw new RangeError(
      'Producción no certificada y periodificado no negativos',
    );
  const ingresos = e.certificado + e.produccionNoCertificada;
  const costes = e.costeReal + e.periodificado;
  const margen = ingresos - costes;
  const desviacion = costes - e.vigente;
  return {
    ...e,
    ingresos,
    costes,
    margen,
    margenBps: bpsSobre(margen, ingresos),
    margenCaja: e.cobrado - e.pagado,
    desviacion,
    desviacionBps: bpsSobre(desviacion, e.vigente),
  };
}

/** Consolidado por empresa: totales sumados y pb recalculados sobre ellos. */
export function consolidarCopa(obras: readonly EntradaCopaObra[]): {
  obras: CopaObra[];
  totales: Omit<CopaObra, 'projectId'>;
} {
  const filas = obras.map(copaObra);
  const s = (k: keyof EntradaCopaObra) =>
    filas.reduce((a, f) => a + (f[k] as bigint), 0n);
  const { projectId: _id, ...totales } = copaObra({
    projectId: '',
    vigente: s('vigente'),
    certificado: s('certificado'),
    produccionNoCertificada: s('produccionNoCertificada'),
    costeReal: s('costeReal'),
    periodificado: s('periodificado'),
    cobrado: s('cobrado'),
    pagado: s('pagado'),
  });
  return { obras: filas, totales };
}

/* ─────────────────────────── contratos ─────────────────────────── */

const centimos = z.string().regex(/^(0|[1-9]\d*)$/);
const centimosConSigno = z.string().regex(/^(0|-?[1-9]\d*)$/);
const centimosPositivo = z
  .string()
  .regex(/^[1-9]\d*$/, 'Importe en céntimos positivo')
  .refine((v) => v.length <= 15, 'Importe fuera de rango');
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instante = z.string().datetime({ offset: true });
const ejercicio = z.coerce.number().int().min(2000).max(2100);
const mes = z.coerce.number().int().min(1).max(12);

export const periodoAnaliticaSchema = z.object({ ejercicio, mes });
export type PeriodoAnaliticaInput = z.infer<typeof periodoAnaliticaSchema>;

export const complementariaCreateSchema = z
  .object({
    produccion: z
      .array(
        z.object({
          projectId: z.string().uuid(),
          capitulo: z.string().trim().min(1).max(20).optional(),
          ejecutadoOrigenCentimos: centimosPositivo,
          descripcion: z.string().trim().min(1).max(240).optional(),
        }),
      )
      .max(500)
      .default([]),
    incluirServicios: z.boolean().default(true),
  })
  .strict();
export type ComplementariaCreateInput = z.input<
  typeof complementariaCreateSchema
>;

export const complementariaAnularSchema = z.object({
  motivo: z.string().trim().min(5).max(500),
});
export type ComplementariaAnularInput = z.infer<
  typeof complementariaAnularSchema
>;

export const lineaComplementariaDtoSchema = z.object({
  posicion: z.number().int().positive(),
  tipo: z.enum(TIPOS_LINEA_COMPLEMENTARIA),
  projectId: z.string().uuid(),
  capitulo: z.string().nullable(),
  certificacionSubcontrataId: z.string().uuid().nullable(),
  proveedorId: z.string().uuid().nullable(),
  descripcion: z.string(),
  ejecutadoOrigenCentimos: centimos.nullable(),
  certificadoOrigenCentimos: centimos.nullable(),
  importeCentimos: centimosPositivo,
  cuenta: z.string(),
});

export const complementariaDtoSchema = z.object({
  id: z.string().uuid(),
  ejercicio: z.number().int(),
  mes: z.number().int(),
  estado: z.enum(ESTADOS_COMPLEMENTARIA),
  fechaCorte: fecha,
  fechaReversion: fecha,
  produccionCentimos: centimos,
  serviciosCentimos: centimos,
  totalCentimos: centimosPositivo,
  lineas: z.array(lineaComplementariaDtoSchema),
  preparadaPor: z.string().uuid(),
  aprobadaPor: z.string().uuid().nullable(),
  aprobadaEn: instante.nullable(),
  asientoId: z.string().uuid().nullable(),
  asientoReversionId: z.string().uuid().nullable(),
  motivoAnulacion: z.string().nullable(),
  version: z.number().int().positive(),
});
export type ComplementariaDto = z.infer<typeof complementariaDtoSchema>;

export const propuestaComplementariaDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  fechaCorte: fecha,
  fechaReversion: fecha,
  obras: z.array(
    z.object({
      projectId: z.string().uuid(),
      codigo: z.string(),
      nombre: z.string(),
      vigenteCentimos: centimosConSigno,
      certificadoOrigenCentimos: centimosConSigno,
    }),
  ),
  servicios: z.array(
    z.object({
      certificacionSubcontrataId: z.string().uuid(),
      projectId: z.string().uuid(),
      proveedorId: z.string().uuid().nullable(),
      descripcion: z.string(),
      importeCentimos: centimosPositivo,
    }),
  ),
  serviciosCentimos: centimos,
});
export type PropuestaComplementariaDto = z.infer<
  typeof propuestaComplementariaDtoSchema
>;

const filaCapitulo = z.object({
  capitulo: z.string().nullable(),
  vigenteCentimos: centimosConSigno,
  comprometidoCentimos: centimos,
  costeRealCentimos: centimosConSigno,
  periodificadoCentimos: centimos,
  totalCentimos: centimosConSigno,
  disponibleCentimos: centimosConSigno,
  desviacionCentimos: centimosConSigno,
  desviacionBps: centimosConSigno.nullable(),
  consumoBps: centimosConSigno.nullable(),
  nivel: z.enum(NIVELES_CONTROL_OBRA),
});
export const desgloseCapitulosDtoSchema = z.object({
  projectId: z.string().uuid(),
  fechaCorte: fecha,
  periodo: z
    .object({ ejercicio: z.number().int(), mes: z.number().int() })
    .nullable(),
  capitulos: z.array(filaCapitulo),
  totales: filaCapitulo,
});
export type DesgloseCapitulosDto = z.infer<typeof desgloseCapitulosDtoSchema>;

const cifrasCopa = {
  vigenteCentimos: centimosConSigno,
  certificadoCentimos: centimosConSigno,
  produccionNoCertificadaCentimos: centimos,
  ingresosCentimos: centimosConSigno,
  costeRealCentimos: centimosConSigno,
  periodificadoCentimos: centimos,
  costesCentimos: centimosConSigno,
  margenCentimos: centimosConSigno,
  margenBps: centimosConSigno.nullable(),
  cobradoCentimos: centimosConSigno,
  pagadoCentimos: centimosConSigno,
  margenCajaCentimos: centimosConSigno,
  desviacionCentimos: centimosConSigno,
  desviacionBps: centimosConSigno.nullable(),
};
export const copaObraDtoSchema = z.object({
  projectId: z.string().uuid(),
  codigo: z.string(),
  nombre: z.string(),
  ...cifrasCopa,
});
export const copaDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  fechaCorte: fecha,
  obras: z.array(copaObraDtoSchema),
  totales: z.object(cifrasCopa),
});
export type CopaDto = z.infer<typeof copaDtoSchema>;

export const cierreCopaDtoSchema = z.object({
  ejercicio: z.number().int(),
  mes: z.number().int(),
  fechaCorte: fecha,
  cierres: z.array(
    copaObraDtoSchema.extend({
      id: z.string().uuid(),
      creadoPor: z.string().uuid(),
      creadoEn: instante,
    }),
  ),
});
export type CierreCopaDto = z.infer<typeof cierreCopaDtoSchema>;

/* ─────────────────────────── mapeos a texto ─────────────────────────── */

const t = (v: bigint | null) => (v === null ? null : v.toString());

export function filaCapituloTexto(f: FilaDesgloseCapitulo) {
  return {
    capitulo: f.capitulo,
    vigenteCentimos: t(f.vigente)!,
    comprometidoCentimos: t(f.comprometido)!,
    costeRealCentimos: t(f.costeReal)!,
    periodificadoCentimos: t(f.periodificado)!,
    totalCentimos: t(f.total)!,
    disponibleCentimos: t(f.disponible)!,
    desviacionCentimos: t(f.desviacion)!,
    desviacionBps: t(f.desviacionBps),
    consumoBps: t(f.consumoBps),
    nivel: f.nivel,
  };
}

export function cifrasCopaTexto(c: Omit<CopaObra, 'projectId'>) {
  return {
    vigenteCentimos: t(c.vigente)!,
    certificadoCentimos: t(c.certificado)!,
    produccionNoCertificadaCentimos: t(c.produccionNoCertificada)!,
    ingresosCentimos: t(c.ingresos)!,
    costeRealCentimos: t(c.costeReal)!,
    periodificadoCentimos: t(c.periodificado)!,
    costesCentimos: t(c.costes)!,
    margenCentimos: t(c.margen)!,
    margenBps: t(c.margenBps),
    cobradoCentimos: t(c.cobrado)!,
    pagadoCentimos: t(c.pagado)!,
    margenCajaCentimos: t(c.margenCaja)!,
    desviacionCentimos: t(c.desviacion)!,
    desviacionBps: t(c.desviacionBps),
  };
}
