import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ESTADOS_NOMINA,
  anularNominaSchema,
  indicadoresPersonalDtoSchema,
  indicadoresPersonalQuerySchema,
  nominaDetalleDtoSchema,
  nominaDtoSchema,
  nominaSchema,
  nominasDtoSchema,
  nominasQuerySchema,
  plantillaMesDtoSchema,
  plantillaPeriodoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { query } from '../api';
import { registrarTabla, type Consulta, type Escritura } from './tabla';

// Como en el plan financiero: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().nullable().catch('').optional();
const numero = (d: string) =>
  z.number().nullable().catch(-1_000_000).optional().describe(d);
const listaDe = (d: string) =>
  z
    .array(z.object({}).passthrough())
    .nullable()
    .catch(null)
    .optional()
    .describe(d);
const periodo = texto.describe('Mes AAAA-MM.');
const nominaId = texto.describe('UUID de la nómina.');
const UNIDADES =
  'Importes en céntimos y horas en centésimas, como texto; FTE y ratios en puntos básicos (10.000 = 1 FTE o 100 %). Nulo es falta de dato, no un cero. Datos personales: el detalle por trabajador solo lo ve administración.';

const uuid = (v: unknown) => z.string().uuid().parse(v);
const soloRuta = (q: unknown, clave: string) => {
  const { [clave]: v, ...resto } = q as Record<string, unknown>;
  z.object({}).strict().parse(resto);
  return v;
};

const consultas: Consulta[] = [
  {
    nombre: 'plantilla_personal',
    entrada: { periodo },
    ruta: (q) => `/personal/plantilla${query(plantillaPeriodoSchema.parse(q))}`,
    dto: plantillaMesDtoSchema,
    descripcion:
      'Plantilla propia de un mes en FTE (días de alta por jornada): personas, altas, bajas y FTE por categoría, sexo, contrato y centro. Administración recibe además el detalle por trabajador; el resto, solo agregados. calculada=false si aún no se ha calculado.',
  },
  {
    nombre: 'nominas',
    entrada: {
      ejercicio: numero('Año natural.'),
      estado: texto.describe(ESTADOS_NOMINA.join(', ')),
    },
    ruta: (q) => `/personal/nominas${query(nominasQuerySchema.parse(q))}`,
    dto: nominasDtoSchema,
    descripcion:
      'Resúmenes de nómina importados (cabecera sin desglose por trabajador): devengado, Seguridad Social de empresa y trabajador, otros gastos sociales, IRPF, líquido, coste, horas pagadas y de ausencia, asiento y retención del 111.',
  },
  {
    nombre: 'nomina',
    entrada: { nominaId },
    ruta: (q) => `/personal/nominas/${uuid(soloRuta(q, 'nominaId'))}`,
    dto: nominaDetalleDtoSchema,
    descripcion:
      'Una nómina con su desglose por trabajador, notas y motivo de anulación. Son datos personales: requiere administración (403 para el resto).',
  },
  {
    nombre: 'indicadores_personal',
    entrada: { ejercicio: numero('Año natural.') },
    ruta: (q) =>
      `/personal/indicadores${query(indicadoresPersonalQuerySchema.parse(q))}`,
    dto: indicadoresPersonalDtoSchema,
    descripcion:
      'Productividad del personal por mes y del año (sobre los meses con plantilla calculada): FTE medio, coste, coste medio por FTE, ventas y resultado por FTE, Seguridad Social sobre sueldos, coste hora real, absentismo, horas imputadas a obra sobre pagadas y cuadre de las nóminas con el 640/642/649 del mayor (diferencia 0 = cuadra), con el año anterior y su variación. Solo agregados.',
  },
];

const escrituras: Escritura[] = [
  {
    nombre: 'calcular_plantilla',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/personal/plantilla/calcular',
    entrada: { periodo },
    cuerpo: plantillaPeriodoSchema,
    dto: plantillaMesDtoSchema,
    descripcion:
      'Recalcula y congela la plantilla del mes desde la ficha de los trabajadores propios (alta, baja, jornada, contrato, categoría, sexo y centro). 409 WORKFORCE_PERIOD_CLOSED si el mes está cerrado en contabilidad. Requiere administración.',
  },
  {
    nombre: 'registrar_nomina',
    metodo: 'POST',
    enRuta: [],
    ruta: () => '/personal/nominas',
    entrada: {
      periodo,
      fecha: texto.describe(
        'Fecha del asiento AAAA-MM-DD dentro del mes; por defecto, el último día.',
      ),
      referencia: texto.describe('Referencia única sin espacios.'),
      lineas: listaDe(
        'Una por trabajador propio de alta en el mes: {trabajadorId, devengadoCentimos, ssEmpresaCentimos, otrosCentimos?, ssTrabajadorCentimos, irpfCentimos, netoCentimos, horasPagadasCentesimas, horasAusenciaCentesimas?}; importes y horas en texto. Neto = devengado + otros − SS trabajador − IRPF.',
      ),
      notas: texto,
    },
    cuerpo: nominaSchema,
    dto: nominaDtoSchema,
    descripcion:
      'Registra el resumen de nómina del mes: asiento (6400, 6420 y 6490 contra 4751, 4760 y 4650) y retención del trabajo para el 111. 422 PAYROLL_UNBALANCED si una línea no cuadra; 422 PAYROLL_WORKER_INVALID si un trabajador no es propio o no está de alta; 409 PAYROLL_REFERENCE_TAKEN si la referencia ya existe; 409 TAX_PERIOD_CLOSED con el 111 cerrado. Requiere administración.',
  },
  {
    nombre: 'anular_nomina',
    metodo: 'POST',
    enRuta: ['nominaId'],
    ruta: (v) => `/personal/nominas/${uuid(v.nominaId)}/anular`,
    entrada: {
      nominaId,
      motivo: texto.describe('Motivo, 10–500 caracteres.'),
    },
    cuerpo: anularNominaSchema,
    dto: nominaDtoSchema,
    versionDe: 'la nómina',
    descripcion:
      'Anula una nómina: contra-asiento en su fecha y retención anulada. La anula otra persona que quien la registró (403 SOD_CONFLICT); 409 PAYROLL_CANCELLED si ya lo está. Su asiento y su retención no se anulan por separado. La decisión es de una persona. Requiere administración.',
  },
];

/** Fase 58: personal y productividad. */
export const registrarPersonal = (server: McpServer) =>
  registrarTabla(server, UNIDADES, consultas, escrituras);
