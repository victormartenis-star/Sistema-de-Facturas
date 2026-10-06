import { z } from 'zod';
import { daysBetween, round2 } from './calculo';
import type { MantEdificioOrigen } from './mantenimiento-edificios';

/**
 * Mantenimiento integral — módulo 5/5: rentabilidad e indicadores.
 *
 * Panel de la división: margen por contrato, edificio y técnico, los
 * indicadores operativos del plan (tiempo de respuesta, avisos repetidos,
 * coste por m², cobros pendientes, NPS) y la evaluación automática de los
 * criterios de paso entre fases, que es lo que frena crecer más rápido de
 * lo que la división puede gestionar.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato de fecha esperado: AAAA-MM-DD');

export const mantCuadroMandoQuerySchema = z
  .object({ desde: isoDate, hasta: isoDate })
  .refine((q) => q.hasta >= q.desde, {
    message: 'La fecha final debe ser igual o posterior a la inicial',
    path: ['hasta'],
  });
export type MantCuadroMandoQuery = z.input<typeof mantCuadroMandoQuerySchema>;

/* ───────────────────────────── cálculo puro ───────────────────────────── */

export interface Margen {
  margen: number;
  /** `null` sin ingresos (el % no tiene sentido). */
  margenPct: number | null;
}

/** Margen bruto y % sobre ingresos, redondeado a un decimal. */
export function computeMargen(ingresos: number, costes: number): Margen {
  const margen = round2(ingresos - costes);
  return {
    margen,
    margenPct:
      ingresos > 0 ? Math.round((margen / ingresos) * 1000) / 10 : null,
  };
}

/** Coste de mantenimiento por m² (`null` sin superficie conocida). */
export function computeCostePorM2(
  costes: number,
  superficieM2: number | null,
): number | null {
  if (!superficieM2 || superficieM2 <= 0) return null;
  return round2(costes / superficieM2);
}

/** Trimestre natural de una fecha ISO, `AAAA-Tn`. */
export function trimestreDe(iso: string): string {
  const mes = Number(iso.slice(5, 7));
  return `${iso.slice(0, 4)}-T${Math.ceil(mes / 3)}`;
}

export interface IngresoCliente {
  clienteId: string | null;
  origen: MantEdificioOrigen;
  importe: number;
}

export interface Concentracion {
  /** % del mayor cliente sobre el total; `null` sin ingresos. */
  maxPct: number | null;
  clienteId: string | null;
  /** % de ingresos de edificios que no salen de obras propias. */
  pctExternos: number | null;
}

/**
 * Concentración de la cartera. Los ingresos sin cliente asignado se
 * agrupan bajo `null`, como si fueran un único cliente (criterio
 * conservador: no esconde dependencia por no haber rellenado la ficha).
 */
export function computeConcentracion(
  ingresos: IngresoCliente[],
): Concentracion {
  const total = ingresos.reduce((s, i) => s + i.importe, 0);
  if (total <= 0) return { maxPct: null, clienteId: null, pctExternos: null };
  const porCliente = new Map<string | null, number>();
  let externos = 0;
  for (const i of ingresos) {
    porCliente.set(i.clienteId, (porCliente.get(i.clienteId) ?? 0) + i.importe);
    if (i.origen === 'externo') externos += i.importe;
  }
  let clienteId: string | null = null;
  let max = -1;
  for (const [id, importe] of porCliente) {
    if (importe > max) {
      max = importe;
      clienteId = id;
    }
  }
  const pct = (n: number) => Math.round((n / total) * 1000) / 10;
  return { maxPct: pct(max), clienteId, pctExternos: pct(externos) };
}

export interface AvisoRef {
  id: string;
  edificioId: string;
  instalacionId: string | null;
  fecha: string;
}

/**
 * Avisos repetidos: correctivos sobre la misma instalación de un edificio
 * dentro de `ventanaDias` desde el anterior. Indica reparaciones que no
 * resolvieron la causa. Avisos sin instalación no cuentan (no se puede
 * saber si es "lo mismo").
 */
export function contarAvisosRepetidos(
  avisos: AvisoRef[],
  ventanaDias = 30,
): number {
  const ultimos = new Map<string, string>();
  let repetidos = 0;
  const ordenados = [...avisos]
    .filter((a) => a.instalacionId !== null)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  for (const a of ordenados) {
    const clave = `${a.edificioId}|${a.instalacionId}`;
    const anterior = ultimos.get(clave);
    if (anterior && daysBetween(anterior, a.fecha) <= ventanaDias)
      repetidos += 1;
    ultimos.set(clave, a.fecha);
  }
  return repetidos;
}

/** Trimestres consecutivos con margen positivo, contando hacia atrás desde el último. */
export function trimestresRentablesSeguidos(
  trimestres: { trimestre: string; margen: number }[],
): number {
  const ordenados = [...trimestres].sort((a, b) =>
    a.trimestre.localeCompare(b.trimestre),
  );
  let n = 0;
  for (let i = ordenados.length - 1; i >= 0; i -= 1) {
    if (ordenados[i].margen > 0) n += 1;
    else break;
  }
  return n;
}

export interface CriteriosFaseInput {
  /** Edificios en estado comercial `piloto` o `cliente`. */
  clientesPiloto: number;
  /** Margen % de cada contrato con ingresos en el periodo. */
  margenesContrato: number[];
  nps: number | null;
  trimestresRentables: number;
  concentracionMaxPct: number | null;
  pctIngresosExternos: number | null;
}

export interface CriterioFaseDto {
  fase: string;
  criterio: string;
  valor: string;
  cumple: boolean;
}

/** Criterios de paso entre fases del plan de empresa de la división. */
export function evaluarCriteriosFase(
  input: CriteriosFaseInput,
): CriterioFaseDto[] {
  const contratosConMargen = input.margenesContrato.filter((m) => m >= 20);
  const mayoria =
    input.margenesContrato.length > 0 &&
    contratosConMargen.length > input.margenesContrato.length / 2;
  const fmtPct = (v: number | null) => (v === null ? 'sin datos' : `${v} %`);
  return [
    {
      fase: 'Fase 0 → 1 (Preparación → Piloto)',
      criterio: 'Al menos 3 clientes dispuestos a firmar un piloto',
      valor: `${input.clientesPiloto} edificios en piloto o cliente`,
      cumple: input.clientesPiloto >= 3,
    },
    {
      fase: 'Fase 1 → 2 (Piloto → Consolidación)',
      criterio: 'Margen bruto ≥ 20 % en la mayoría de contratos',
      valor: `${contratosConMargen.length} de ${input.margenesContrato.length} contratos`,
      cumple: mayoria,
    },
    {
      fase: 'Fase 1 → 2 (Piloto → Consolidación)',
      criterio: 'NPS positivo',
      valor: input.nps === null ? 'sin encuestas' : `NPS ${input.nps}`,
      cumple: input.nps !== null && input.nps > 0,
    },
    {
      fase: 'Fase 2 → 3 (Consolidación → Expansión)',
      criterio: 'Rentabilidad estable 2-3 trimestres seguidos',
      valor: `${input.trimestresRentables} trimestres seguidos con margen positivo`,
      cumple: input.trimestresRentables >= 2,
    },
    {
      fase: 'Fase 3 → 4 (Expansión → Escala)',
      criterio: 'Ningún cliente por encima del 20 % de la facturación',
      valor: `Mayor cliente: ${fmtPct(input.concentracionMaxPct)}`,
      cumple:
        input.concentracionMaxPct !== null && input.concentracionMaxPct <= 20,
    },
    {
      fase: 'Fase 3 → 4 (Expansión → Escala)',
      criterio:
        'Al menos 40 % de ingresos de clientes no vinculados a obras propias',
      valor: `Externos: ${fmtPct(input.pctIngresosExternos)}`,
      cumple:
        input.pctIngresosExternos !== null && input.pctIngresosExternos >= 40,
    },
  ];
}

/* ─────────────────────────────── DTOs ─────────────────────────────── */

export interface MantResumenDto {
  ingresos: number;
  costes: number;
  margen: number;
  margenPct: number | null;
  /** Coste de avisos en garantía de obra: lo soporta la constructora, no los contratos. */
  costeGarantiaObra: number;
  numOrdenes: number;
  ordenesAbiertas: number;
  slaCumplidoPct: number | null;
  tiempoMedioRespuestaHoras: number | null;
  avisosRepetidos: number;
  nps: number | null;
  /** Cuotas emitidas y aún no cobradas (incluye impagadas). */
  cobrosPendientes: number;
  impagados: number;
  concentracionMaxPct: number | null;
  concentracionClienteNombre: string | null;
  pctIngresosExternos: number | null;
}

export interface MantRentabilidadContratoDto {
  contratoId: string;
  codigo: string;
  edificioNombre: string;
  clienteNombre: string | null;
  ingresos: number;
  costes: number;
  margen: number;
  margenPct: number | null;
  horasConsumidas: number;
  numOrdenes: number;
}

export interface MantRentabilidadEdificioDto {
  edificioId: string;
  nombre: string;
  origen: MantEdificioOrigen;
  superficieM2: number | null;
  ingresos: number;
  costes: number;
  margen: number;
  costePorM2: number | null;
  numOrdenes: number;
}

export interface MantRendimientoTecnicoDto {
  trabajadorId: string;
  nombre: string;
  horas: number;
  coste: number;
  numOrdenes: number;
}

export interface MantTrimestreDto {
  trimestre: string;
  ingresos: number;
  costes: number;
  margen: number;
}

export interface MantCuadroMandoDto {
  desde: string;
  hasta: string;
  resumen: MantResumenDto;
  porContrato: MantRentabilidadContratoDto[];
  porEdificio: MantRentabilidadEdificioDto[];
  porTecnico: MantRendimientoTecnicoDto[];
  trimestres: MantTrimestreDto[];
  criteriosFase: CriterioFaseDto[];
}
