import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_PLAN,
  MASAS_BALANCE,
  TIPOS_PLAN_FINANCIERO,
  comparativaPlanDtoSchema,
  comparativaPlanQuerySchema,
  escenarioPlanSchema,
  fuentesPlanDtoSchema,
  fuentesPlanQuerySchema,
  planCalculadoDtoSchema,
  planDetalleDtoSchema,
  planFinancieroDtoSchema,
  planFinancieroSchema,
  planesFinancierosDtoSchema,
  planesFinancierosQuerySchema,
  reestimacionPlanDtoSchema,
  reestimarPlanSchema,
  simulacionPlanDtoSchema,
  simularPlanSchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en comercial: los tipos erróneos y las claves desconocidas llegan al
// contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().nullable().catch('').optional();
const numero = (d: string) =>
  z.number().nullable().catch(-1_000_000).optional().describe(d);
const objeto = (d: string) =>
  z.object({}).passthrough().nullable().catch(null).optional().describe(d);
const listaDe = (d: string) =>
  z
    .array(z.object({}).passthrough())
    .nullable()
    .catch(null)
    .optional()
    .describe(d);
const periodo = (d: string) => texto.describe(`${d} AAAA-MM.`);
const planId = texto.describe('UUID del plan financiero.');
const UNIDADES =
  'Importes en céntimos como texto; plazos en días; tipos y porcentajes en puntos básicos (10.000 = 100 %). Nulo es falta de dato, no un cero.';

const uuid = (v: unknown) => z.string().uuid().parse(v);
const vacio = z.object({}).strict();
const soloRuta = (q: unknown, clave: string) => {
  const { [clave]: v, ...resto } = q as Record<string, unknown>;
  vacio.parse(resto);
  return v;
};

const plan = {
  codigo: texto.describe('Código propio sin espacios, 1–30 caracteres.'),
  nombre: texto,
  tipo: texto.describe(TIPOS_PLAN_FINANCIERO.join(', ')),
  inicio: periodo('Primer mes del plan,'),
  meses: numero('Horizonte en meses (12–36).'),
  apertura: objeto(
    `Balance de partida en céntimos (texto) por masas: ${MASAS_BALANCE.join(', ')}; activo = pasivo + patrimonio. Nulo: el del mayor al cierre del mes anterior.`,
  ),
  palancas: objeto(
    'ventas (un importe por mes), costeVentasPb, personalMensualCentimos, estructuraMensualCentimos, amortizacionMensualCentimos, pmcDias, pmpDias, tipoInteresPb, amortizacionDeudaMensualCentimos y, opcionales, ventasExtra, costeVentasExtra, personalExtra, inversiones, dividendos, nuevaDeuda (un importe por mes), tipoImpuestoPb, vidaInversionesMeses y cajaMinimaCentimos. fuentes_plan_financiero las sugiere.',
  ),
  notas: texto,
};

const consultas: Consulta[] = [
  {
    nombre: 'planes_financieros',
    entrada: {
      tipo: texto.describe(TIPOS_PLAN_FINANCIERO.join(', ')),
      estado: texto.describe(ESTADOS_PLAN.join(', ')),
    },
    ruta: (q) =>
      `/plan-financiero${query(planesFinancierosQuerySchema.parse(q))}`,
    dto: z.object({ items: planesFinancierosDtoSchema }),
    adaptar: (d) => ({ items: d }),
    descripcion:
      'Planes financieros (presupuestos y forecasts a 12–36 meses) con su escenario, estado y el resumen del último cálculo: ventas, EBITDA, resultado, caja final, caja mínima y meses de caja.',
  },
  {
    nombre: 'plan_financiero',
    entrada: { planId },
    ruta: (q) => `/plan-financiero/${uuid(soloRuta(q, 'planId'))}`,
    dto: planDetalleDtoSchema,
    descripcion:
      'Ficha de un plan: palancas, último cálculo con PyG, balance y tesorería por mes (cuadrados), última reestimación y escenarios pesimista y optimista.',
  },
  {
    nombre: 'comparativa_plan_financiero',
    entrada: {
      planId,
      real: texto.describe("'1' (por defecto) incluye el real del mayor."),
    },
    ruta: (q) => {
      const { planId: id, ...resto } = q as Record<string, unknown>;
      return `/plan-financiero/${uuid(id)}/comparativa${query(comparativaPlanQuerySchema.parse(resto))}`;
    },
    dto: comparativaPlanDtoSchema,
    descripcion:
      'Presupuesto (el congelado al aprobar o el último cálculo), forecast (la última reestimación) y real del mayor hasta el último mes cerrado, mes a mes, con la desviación del real y si hay una reestimación pendiente.',
  },
  {
    nombre: 'fuentes_plan_financiero',
    entrada: {
      inicio: periodo('Primer mes del plan,'),
      meses: numero('Horizonte en meses (12–36).'),
    },
    ruta: (q) =>
      `/plan-financiero/fuentes${query(fuentesPlanQuerySchema.parse(q))}`,
    dto: fuentesPlanDtoSchema,
    descripcion:
      'Palancas sugeridas desde el ERP: ventas de la cartera contratada más el embudo ponderado, coste, personal, estructura, plazos y tipo de los últimos 12 meses del mayor, y la apertura al cierre del mes anterior. Requiere administración.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'crear_plan_financiero',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/plan-financiero',
    entrada: plan,
    cuerpo: planFinancieroSchema,
    dto: planCalculadoDtoSchema,
    descripcion:
      'Crea un plan en borrador (escenario base) y lo calcula. 409 FINANCIAL_PLAN_CODE_TAKEN si el código existe; 422 FINANCIAL_PLAN_OPENING_UNBALANCED si el balance del mayor no cuadra. Requiere administración.',
  },
  {
    nombre: 'editar_plan_financiero',
    metodo: 'PUT',
    enRuta: ['planId'],
    ruta: (v) => `/plan-financiero/${uuid(v.planId)}`,
    entrada: { planId, ...plan },
    cuerpo: planFinancieroSchema,
    dto: planCalculadoDtoSchema,
    versionDe: 'el plan',
    descripcion:
      'Corrige las palancas de un plan en borrador y lo recalcula. 409 FINANCIAL_PLAN_NOT_DRAFT si ya está aprobado. Requiere administración.',
  },
  {
    nombre: 'crear_escenario_plan',
    metodo: 'POST',
    enRuta: ['planId'],
    ruta: (v) => `/plan-financiero/${uuid(v.planId)}/escenarios`,
    entrada: {
      planId: texto.describe('UUID del plan base.'),
      escenario: texto.describe('pesimista u optimista.'),
      codigo: texto.describe('Código del escenario, sin espacios.'),
      ajustes: objeto(
        'ventasPb, costeVentasPb, plantillaPb y tipoInteresPb en pb; pmcDias y pmpDias en días. Sin ellos, los ajustes por defecto del escenario.',
      ),
    },
    cuerpo: escenarioPlanSchema,
    dto: planCalculadoDtoSchema,
    descripcion:
      'Deriva del plan base un escenario pesimista u optimista y lo calcula. 409 FINANCIAL_PLAN_SCENARIO_EXISTS si ya lo tiene. Requiere administración.',
  },
  {
    nombre: 'aprobar_plan_financiero',
    metodo: 'POST',
    enRuta: ['planId'],
    ruta: (v) => `/plan-financiero/${uuid(v.planId)}/aprobar`,
    entrada: { planId },
    cuerpo: vacio,
    dto: planFinancieroDtoSchema,
    versionDe: 'el plan',
    descripcion:
      'Aprueba el presupuesto (base) y congela su cálculo; el aprobado anterior del ejercicio queda sustituido. No puede aprobarlo quien lo preparó (403 SOD_CONFLICT); 409 FINANCIAL_PLAN_NOT_APPROVABLE si no es un presupuesto base. La decisión es de una persona. Requiere dirección.',
  },
  {
    nombre: 'reestimar_plan_financiero',
    metodo: 'POST',
    enRuta: ['planId'],
    ruta: (v) => `/plan-financiero/${uuid(v.planId)}/reestimar`,
    entrada: {
      planId,
      cierre: periodo(
        'Último mes cerrado que pasa a real; por defecto el último cierre,',
      ),
    },
    cuerpo: reestimarPlanSchema,
    dto: reestimacionPlanDtoSchema,
    descripcion:
      'Rolling forecast tras un cierre: los meses cerrados toman la PyG real y el resto se reproyecta desde el balance real. No cambia el plan. 409 FINANCIAL_PLAN_NO_CLOSED_MONTH sin cierres; 409 FINANCIAL_PLAN_MONTH_NOT_CLOSED con meses abiertos. Requiere administración.',
  },
  {
    nombre: 'simular_plan_financiero',
    metodo: 'POST',
    enRuta: ['planId'],
    ruta: (v) => `/plan-financiero/${uuid(v.planId)}/simular`,
    entrada: {
      planId,
      decisiones: listaDe(
        'Hasta 10: {tipo:"dividendo",importeCentimos,periodo} · {tipo:"inversion",importeCentimos,periodo,financiadaCentimos?} · {tipo:"plazo_pago",dias} · {tipo:"contratacion",costeMensualCentimos,desde} · {tipo:"licitacion",importeCentimos,desde,meses,margenPb}.',
      ),
      tensiones: listaDe(
        'Hasta 5: {tipo:"caida_ventas",pb} · {tipo:"impago_cliente",importeCentimos,periodo} · {tipo:"sin_financiacion_proveedores"}.',
      ),
      dividendo: objeto(
        'Capacidad de dividendo: {periodo, cajaMinimaCentimos, limitePatrimonioCentimos?}.',
      ),
    },
    cuerpo: simularPlanSchema,
    dto: simulacionPlanDtoSchema,
    descripcion:
      'Simula decisiones, pruebas de tensión y la capacidad de dividendo sobre el plan, sin guardar nada: efecto en caja final, caja mínima, resultado y meses de caja. Requiere administración.',
  },
];

/** Fase 69: plan financiero integrado a 12–36 meses. */
export const registrarPlanFinanciero = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
