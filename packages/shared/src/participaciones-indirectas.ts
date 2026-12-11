/**
 * Opción 3 · Fase 40.1 — Participaciones indirectas.
 *
 * Cada miembro del grupo tiene un titular directo (la dominante u otra
 * sociedad del grupo integrada globalmente) y un porcentaje directo
 * (`ownership_pct`). El porcentaje efectivo de la dominante es el producto de
 * los porcentajes directos de la cadena, calculado como fracción exacta en
 * BigInt (sin flotantes ni redondeos intermedios).
 *
 * Eliminación inversión–patrimonio neto de una participada indirecta (p. ej.
 * A → B 80 % → C 60 %): la inversión está en el balance de B (su titular), así
 * que se elimina contra el porcentaje DIRECTO (60 %): fondo de comercio y
 * socios externos a la toma de control salen de ese 60 %. La variación
 * posterior del PN de C corresponde a los socios externos según el porcentaje
 * EFECTIVO (1 − 48 % = 52 %): los externos directos (40 %) ya los reclasifica
 * `eliminacionInversionPatrimonio`; los indirectos (los externos de B en su
 * 60 % de C: 12 %) se reclasifican aquí de reservas consolidadas (1135) a
 * socios externos (1160), con el total exacto `round(52 % × variación)`.
 * El resultado del periodo se atribuye con el porcentaje efectivo en
 * `consolidarEstados` (`participacionEfectiva`).
 */
import { z } from 'zod';
import {
  CUENTA_RESERVAS_CONSOLIDADAS,
  CUENTA_SOCIOS_EXTERNOS,
  type AjusteConsolidacion,
  type MetodoConsolidacion,
} from './calculo';
import { centsToNumeric, mulDivRound, toCents, toScaled } from './dinero';

export const CODIGOS_ERROR_FASE40_1 = {
  /** La cadena de titulares vuelve sobre sí misma. */
  CICLO: 'OWNERSHIP_CHAIN_CYCLE',
  /** El titular no es la dominante ni un miembro vigente del grupo. */
  TITULAR_FUERA: 'OWNERSHIP_PARENT_NOT_MEMBER',
  /** El titular de una participación indirecta no se integra globalmente. */
  TITULAR_NO_GLOBAL: 'OWNERSHIP_PARENT_NOT_GLOBAL',
  /** Una participación indirecta solo se admite por integración global. */
  METODO_INDIRECTO: 'OWNERSHIP_INDIRECT_METHOD_UNSUPPORTED',
} as const;
export type CodigoErrorFase40_1 =
  (typeof CODIGOS_ERROR_FASE40_1)[keyof typeof CODIGOS_ERROR_FASE40_1];

/** Error de la cadena de participación, con su código y la sociedad. */
export class ErrorCadenaParticipacion extends Error {
  constructor(
    readonly codigo: CodigoErrorFase40_1,
    readonly companyId: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorCadenaParticipacion';
  }
}

/** Fracción exacta `num / den` (0 < num ≤ den). */
export interface Fraccion {
  num: bigint;
  den: bigint;
}

export interface MiembroCadena {
  companyId: string;
  /** Titular directo; null o la dominante = participación directa. */
  titularId: string | null;
  /** Porcentaje directo del titular, 0,01–100 con 2 decimales. */
  participacionPct: string | number;
  metodo: MetodoConsolidacion;
}

export interface ParticipacionEfectiva {
  companyId: string;
  /** Titular directo resuelto (la dominante si no se indicó otro). */
  titularId: string | null;
  /** 0 = dominante; 1 = directa de la dominante; 2+ = indirecta. */
  nivel: number;
  /** Ids desde la dominante hasta la sociedad, ambos incluidos. */
  cadena: string[];
  /** Porcentaje directo en centésimas de punto (10 000 = 100 %). */
  directaBps: bigint;
  efectiva: Fraccion;
}

const BPS = 10_000n;

/**
 * Porcentaje efectivo de la dominante en cada miembro. Lanza
 * `ErrorCadenaParticipacion` si hay ciclos, titulares fuera del perímetro,
 * titulares no globales o métodos no admitidos para una indirecta.
 */
export function participacionesEfectivas(p: {
  dominanteId: string;
  miembros: readonly MiembroCadena[];
}): Map<string, ParticipacionEfectiva> {
  const porId = new Map(p.miembros.map((m) => [m.companyId, m]));
  const fuera = new Map<string, ParticipacionEfectiva>();
  const enCurso = new Set<string>();
  fuera.set(p.dominanteId, {
    companyId: p.dominanteId,
    titularId: null,
    nivel: 0,
    cadena: [p.dominanteId],
    directaBps: BPS,
    efectiva: { num: 1n, den: 1n },
  });

  const resolver = (id: string): ParticipacionEfectiva => {
    const hecho = fuera.get(id);
    if (hecho) return hecho;
    const m = porId.get(id)!;
    if (enCurso.has(id)) {
      throw new ErrorCadenaParticipacion(
        CODIGOS_ERROR_FASE40_1.CICLO,
        id,
        'La cadena de participación forma un ciclo',
      );
    }
    const bps = toScaled(m.participacionPct, 2);
    if (bps <= 0n || bps > BPS) {
      throw new RangeError(`Participación no válida: ${m.participacionPct}`);
    }
    const titular =
      m.titularId === null || m.titularId === p.dominanteId
        ? p.dominanteId
        : m.titularId;
    if (titular !== p.dominanteId) {
      const t = porId.get(titular);
      if (!t) {
        throw new ErrorCadenaParticipacion(
          CODIGOS_ERROR_FASE40_1.TITULAR_FUERA,
          id,
          'El titular de la participación no está en el perímetro del grupo',
        );
      }
      if (t.metodo !== 'global') {
        throw new ErrorCadenaParticipacion(
          CODIGOS_ERROR_FASE40_1.TITULAR_NO_GLOBAL,
          id,
          'El titular de una participación indirecta debe integrarse globalmente',
        );
      }
      if (m.metodo !== 'global') {
        throw new ErrorCadenaParticipacion(
          CODIGOS_ERROR_FASE40_1.METODO_INDIRECTO,
          id,
          'Una participación indirecta solo se admite por integración global',
        );
      }
    }
    enCurso.add(id);
    const padre = resolver(titular);
    enCurso.delete(id);
    const r: ParticipacionEfectiva = {
      companyId: id,
      titularId: titular,
      nivel: padre.nivel + 1,
      cadena: [...padre.cadena, id],
      directaBps: bps,
      efectiva: simplificar({
        num: padre.efectiva.num * bps,
        den: padre.efectiva.den * BPS,
      }),
    };
    fuera.set(id, r);
    return r;
  };

  for (const m of p.miembros) {
    if (m.companyId !== p.dominanteId) resolver(m.companyId);
  }
  return fuera;
}

function mcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

function simplificar(f: Fraccion): Fraccion {
  const g = mcd(f.num, f.den);
  return g > 1n ? { num: f.num / g, den: f.den / g } : f;
}

/** Fracción → porcentaje en texto con `decimales` (redondeo half-up). */
export function fraccionAPorcentaje(f: Fraccion, decimales = 6): string {
  const escala = 10n ** BigInt(decimales);
  const v = mulDivRound(f.num, 100n * escala, f.den);
  const entero = v / escala;
  const resto = (v % escala).toString().padStart(decimales, '0');
  return decimales > 0 ? `${entero}.${resto}` : entero.toString();
}

export interface SociosExternosIndirectosCalculo {
  companyId: string;
  /** Variación del PN (100 %) desde la toma de control, en céntimos. */
  variacionCentimos: bigint;
  /** Externos totales en la variación: round((1 − efectiva) × variación). */
  totalPosterioresCentimos: bigint;
  /** Parte indirecta (total − externos directos ya reclasificados). */
  indirectosCentimos: bigint;
  ajuste: AjusteConsolidacion | null;
}

/**
 * Socios externos indirectos en la variación posterior del PN de una
 * participada indirecta. `sociosExternosPosteriores` es lo que ya reclasifica
 * `eliminacionInversionPatrimonio` con el porcentaje directo; la suma de
 * ambos es exactamente `round((1 − efectiva) × (PN cierre − PN adquisición))`.
 */
export function sociosExternosIndirectos(e: {
  companyId: string;
  nombre?: string;
  efectiva: Fraccion;
  patrimonioAdquisicion: string | number;
  patrimonioCierre: string | number;
  sociosExternosPosteriores: string | number;
}): SociosExternosIndirectosCalculo {
  const { num, den } = e.efectiva;
  if (num <= 0n || den <= 0n || num > den) {
    throw new RangeError('Participación efectiva no válida');
  }
  const variacion =
    toCents(e.patrimonioCierre) - toCents(e.patrimonioAdquisicion);
  const total = mulDivRound(variacion, den - num, den);
  const indirectos = total - toCents(e.sociosExternosPosteriores);
  const quien = e.nombre ?? e.companyId;
  const linea = (cuenta: string, deudor: bigint) =>
    deudor >= 0n
      ? { cuenta, debe: centsToNumeric(deudor), haber: '0.00' }
      : { cuenta, debe: '0.00', haber: centsToNumeric(-deudor) };
  return {
    companyId: e.companyId,
    variacionCentimos: variacion,
    totalPosterioresCentimos: total,
    indirectosCentimos: indirectos,
    ajuste:
      indirectos === 0n
        ? null
        : {
            concepto: `Socios externos indirectos en la variación del patrimonio de ${quien}`,
            origen: 'automatico',
            lineas: [
              linea(CUENTA_RESERVAS_CONSOLIDADAS, indirectos),
              linea(CUENTA_SOCIOS_EXTERNOS, -indirectos),
            ],
          },
  };
}

/* ───────────────────────────── contratos ───────────────────────────── */

const pctTexto = z.string().regex(/^\d{1,3}\.\d{2,6}$/, 'Porcentaje en texto');

export const participacionMiembroDtoSchema = z
  .object({
    companyId: z.string().uuid(),
    nombre: z.string(),
    titularCompanyId: z.string().uuid().nullable(),
    titularNombre: z.string().nullable(),
    nivel: z.number().int().min(1),
    cadena: z.array(z.string().uuid()).min(2),
    metodo: z.enum(['global', 'proporcional', 'puesta_equivalencia']),
    participacionDirectaPct: pctTexto,
    participacionEfectivaPct: pctTexto,
    sociosExternosPct: pctTexto,
    version: z.number().int().positive(),
  })
  .strict();
export type ParticipacionMiembroDto = z.infer<
  typeof participacionMiembroDtoSchema
>;

export const participacionesGrupoDtoSchema = z
  .object({
    grupoId: z.string().uuid(),
    dominanteId: z.string().uuid(),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    miembros: z.array(participacionMiembroDtoSchema),
  })
  .strict();
export type ParticipacionesGrupoDto = z.infer<
  typeof participacionesGrupoDtoSchema
>;

/** Titular directo en el alta o la edición de un miembro (null = dominante). */
export const titularMiembroSchema = z.string().uuid().nullish();
