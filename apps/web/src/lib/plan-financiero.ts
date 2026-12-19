import {
  planFinancieroSchema,
  type EstadoPlan,
  type EscenarioPlan,
  type PalancasPlanDto,
  type PlanFinancieroInput,
  type TipoPlanFinanciero,
} from '@erp/shared';
import { centimos68 } from './comercial';
import { AMBAR, GRIS, VERDE, type Etiquetas } from './cuentas-auditoria';

export const ESTADO_PLAN: Etiquetas<EstadoPlan> = {
  borrador: { texto: 'Borrador', clase: AMBAR },
  aprobado: { texto: 'Aprobado (congelado)', clase: VERDE },
  sustituido: { texto: 'Sustituido', clase: GRIS },
};
export const NOMBRE_ESCENARIO: Record<EscenarioPlan, string> = {
  base: 'Base',
  pesimista: 'Pesimista',
  optimista: 'Optimista',
};
export const NOMBRE_TIPO_PLAN: Record<TipoPlanFinanciero, string> = {
  presupuesto: 'Presupuesto',
  forecast: 'Forecast',
};

/** Céntimos (texto) → «1234,56» para volver a editarlos, sin flotantes. */
export function textoEuros(c: string): string {
  const v = BigInt(c);
  const a = v < 0n ? -v : v;
  return `${v < 0n ? '-' : ''}${a / 100n},${(a % 100n).toString().padStart(2, '0')}`;
}

/**
 * Un importe por mes, uno por línea (o separados por «;»). Un solo importe
 * vale para todos los meses. Nulo si alguno no se entiende o no cuadran.
 */
export function vectorDe(texto: string, meses: number): string[] | null {
  const partes = texto
    .split(/[\n;]/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (partes.length !== 1 && partes.length !== meses) return null;
  const v = partes.map(centimos68);
  if (v.some((x) => x === null)) return null;
  return partes.length === 1
    ? Array.from({ length: meses }, () => v[0]!)
    : (v as string[]);
}

/** Si todos los meses valen lo mismo, basta un importe. */
export const textoVector = (v: readonly string[]) =>
  v.length && v.every((x) => x === v[0])
    ? textoEuros(v[0]!)
    : v.map(textoEuros).join('\n');

/** «120,5» → 12050 pb, sin tope: el máximo lo valida el contrato de la API. */
export function porcentajeDe(t: string): number | null {
  const m = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(t.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

export const diasDe = (t: string): number | null =>
  /^\d{1,3}$/.test(t.trim()) && Number(t) <= 365 ? Number(t) : null;

/** Lo que se escribe en el formulario del plan. */
export interface FormPlan {
  codigo: string;
  nombre: string;
  tipo: TipoPlanFinanciero;
  inicio: string;
  meses: string;
  ventas: string;
  costeVentas: string;
  personal: string;
  estructura: string;
  amortizacion: string;
  pmc: string;
  pmp: string;
  interes: string;
  amortizacionDeuda: string;
  cajaMinima: string;
  notas: string;
}

/** Palancas sugeridas o guardadas → campos del formulario. */
export function camposDePalancas(
  p: Pick<
    PalancasPlanDto,
    | 'ventas'
    | 'costeVentasPb'
    | 'personalMensualCentimos'
    | 'estructuraMensualCentimos'
    | 'amortizacionMensualCentimos'
    | 'pmcDias'
    | 'pmpDias'
    | 'tipoInteresPb'
    | 'amortizacionDeudaMensualCentimos'
  > & { cajaMinimaCentimos?: string },
): Partial<FormPlan> {
  const pb = (v: number) =>
    `${Math.trunc(v / 100)},${String(v % 100).padStart(2, '0')}`;
  return {
    ventas: textoVector(p.ventas),
    costeVentas: pb(p.costeVentasPb),
    personal: textoEuros(p.personalMensualCentimos),
    estructura: textoEuros(p.estructuraMensualCentimos),
    amortizacion: textoEuros(p.amortizacionMensualCentimos),
    pmc: String(p.pmcDias),
    pmp: String(p.pmpDias),
    interes: pb(p.tipoInteresPb),
    amortizacionDeuda: textoEuros(p.amortizacionDeudaMensualCentimos),
    ...(p.cajaMinimaCentimos !== undefined && {
      cajaMinima: textoEuros(p.cajaMinimaCentimos),
    }),
  };
}

/**
 * Formulario → entrada del plan, validada con el mismo contrato que la API.
 * `base` conserva las palancas que el formulario no edita (vectores extra,
 * inversiones, dividendos…) al corregir un borrador.
 */
export function entradaDeFormulario(
  f: FormPlan,
  o: {
    base?: PalancasPlanDto;
    apertura?: PlanFinancieroInput['apertura'];
  } = {},
): { datos: PlanFinancieroInput | null; error: string | null } {
  const meses = Number(f.meses);
  if (!Number.isInteger(meses))
    return { datos: null, error: 'Indica los meses del plan' };
  const ventas = vectorDe(f.ventas, meses);
  if (!ventas)
    return {
      datos: null,
      error: `Ventas: un importe para todos los meses o uno por mes (${meses})`,
    };
  const b = o.base;
  // Al ampliar el horizonte los meses nuevos van a cero; al reducirlo, no se
  // descarta en silencio ningún importe de las palancas que aquí no se ven.
  const OCULTOS = [
    'ventasExtra',
    'costeVentasExtra',
    'personalExtra',
    'inversiones',
    'dividendos',
    'nuevaDeuda',
  ] as const;
  const perdidos = b
    ? OCULTOS.filter((k) => b[k].slice(meses).some((x) => x !== '0'))
    : [];
  if (perdidos.length)
    return {
      datos: null,
      error: `Reducir el horizonte descartaría importes de ${perdidos.join(', ')}: ponlos a cero antes (por MCP o la API)`,
    };
  const ajustarVector = (v: readonly string[]) =>
    Array.from({ length: meses }, (_, i) => v[i] ?? '0');
  const r = planFinancieroSchema.safeParse({
    codigo: f.codigo,
    nombre: f.nombre,
    tipo: f.tipo,
    inicio: f.inicio,
    meses,
    apertura: o.apertura ?? null,
    notas: f.notas.trim() || null,
    palancas: {
      ventas,
      ...(b && {
        ventasExtra: ajustarVector(b.ventasExtra),
        costeVentasExtra: ajustarVector(b.costeVentasExtra),
        personalExtra: ajustarVector(b.personalExtra),
        inversiones: ajustarVector(b.inversiones),
        dividendos: ajustarVector(b.dividendos),
        nuevaDeuda: ajustarVector(b.nuevaDeuda),
        tipoImpuestoPb: b.tipoImpuestoPb,
        vidaInversionesMeses: b.vidaInversionesMeses,
      }),
      costeVentasPb: porcentajeDe(f.costeVentas),
      personalMensualCentimos: centimos68(f.personal),
      estructuraMensualCentimos: centimos68(f.estructura),
      amortizacionMensualCentimos: centimos68(f.amortizacion),
      pmcDias: diasDe(f.pmc),
      pmpDias: diasDe(f.pmp),
      tipoInteresPb: porcentajeDe(f.interes),
      amortizacionDeudaMensualCentimos: centimos68(f.amortizacionDeuda),
      cajaMinimaCentimos: centimos68(f.cajaMinima),
    },
  });
  if (r.success) return { datos: r.data, error: null };
  const i = r.error.issues[0]!;
  return {
    datos: null,
    error: `${i.path.join('.') || 'Plan'}: ${i.message}`,
  };
}
