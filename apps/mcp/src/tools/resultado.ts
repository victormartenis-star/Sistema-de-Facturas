import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ajusteEbitdaDtoSchema,
  ajusteEbitdaSchema,
  ajustesEbitdaDtoSchema,
  ajustesEbitdaQuerySchema,
  alertasCierreDtoSchema,
  alertasCierreQuerySchema,
  decisionAjusteEbitdaSchema,
  decisionDevengoSchema,
  devengosMesDtoSchema,
  documentoDevengoDtoSchema,
  ebitdaDtoSchema,
  ejercicio56Schema,
  metricasCierreDtoSchema,
  parametrosDevengoDtoSchema,
  periodo56QuerySchema,
  preparacionDevengosDtoSchema,
  umbralDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

// Como en liquidez: los tipos erróneos y las claves desconocidas llegan al
// contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const ejercicio = numero.describe('Ejercicio de 2000 a 2100.');
const mes = numero.describe('Mes de 1 a 12.');
const version = numero.describe('Versión vigente, entero positivo.');
const clave = texto.describe(
  'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
);
const claveValida = z.string().trim().min(1).max(255).optional();
const soloEjercicio = z.object({ ejercicio: ejercicio56Schema }).strict();
const idempotencia = (k: unknown) => ({
  'Idempotency-Key': claveValida.parse(k) ?? randomUUID(),
});

function respuesta<T extends z.ZodTypeAny>(dto: T, datos: unknown): z.infer<T> {
  const r = dto.safeParse(datos);
  if (!r.success)
    throw new ErrorApi(
      502,
      { errorCode: 'INVALID_API_RESPONSE' },
      'La API devolvió una respuesta de resultado o cierre no válida.',
    );
  return r.data;
}

const rutaMes = (q: unknown) => {
  const p = periodo56QuerySchema.parse(q);
  return `/cierre-mensual/${p.ejercicio}/${p.mes}/devengos`;
};
const consultas: {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  descripcion: string;
}[] = [
  {
    nombre: 'ebitda_recurrente',
    entrada: { ejercicio, mes },
    ruta: (q: unknown) =>
      `/analisis-financiero/ebitda${query(periodo56QuerySchema.parse(q))}`,
    dto: ebitdaDtoSchema,
    descripcion:
      'EBITDA y puente al EBITDA recurrente del mes y del acumulado: suma deterioros y retira las cuentas no recurrentes y los ajustes aprobados. Incluye la caja generada y el estado del devengo. Con resultado_no_devengado no uses el resultado contable para decidir: usa resultadoAjustadoEstimadoCentimos, que es nulo si faltan parámetros.',
  },
  {
    nombre: 'umbral_rentabilidad',
    entrada: { ejercicio, mes },
    ruta: (q: unknown) =>
      `/analisis-financiero/umbral${query(periodo56QuerySchema.parse(q))}`,
    dto: umbralDtoSchema,
    descripcion:
      'Costes fijos y variables, margen de contribución, umbral de rentabilidad y margen de seguridad acumulados hasta el mes. El umbral es nulo si hay cuentas en sinClasificar.',
  },
  {
    nombre: 'listar_ajustes_ebitda',
    entrada: {
      ejercicio,
      mes: mes.optional(),
      estado: texto.describe('propuesta, aprobada, rechazada o revertida.'),
    },
    ruta: (q: unknown) =>
      `/analisis-financiero/ajustes-ebitda${query(ajustesEbitdaQuerySchema.parse(q))}`,
    dto: ajustesEbitdaDtoSchema,
    descripcion:
      'Ajustes de EBITDA con su apunte, motivo, referencia, quién los propuso y versión. efectoCentimos positivo aumenta el EBITDA recurrente.',
  },
  {
    nombre: 'devengos_mes',
    entrada: { ejercicio, mes },
    ruta: rutaMes,
    dto: devengosMesDtoSchema,
    descripcion:
      'Seguros, pagas extra e impuesto que faltan por devengar en el mes, parámetros que faltan y documentos preparados con su versión. La amortización pendiente sale en ebitda_recurrente.',
  },
  {
    nombre: 'parametros_devengo',
    entrada: { ejercicio },
    ruta: (q: unknown) =>
      `/cierre-mensual/parametros-devengo/${soloEjercicio.parse(q).ejercicio}`,
    dto: parametrosDevengoDtoSchema,
    descripcion:
      'Tipo del impuesto en puntos básicos, coste anual de las pagas extra y norma del ejercicio. 404 ACCRUAL_PARAMETERS_NOT_FOUND si nadie los ha fijado.',
  },
  {
    nombre: 'metricas_cierre',
    entrada: { ejercicio },
    ruta: (q: unknown) =>
      `/cierre-mensual/metricas/${soloEjercicio.parse(q).ejercicio}`,
    dto: metricasCierreDtoSchema,
    descripcion:
      'Días laborables (lunes a viernes, sin festivos) hasta el cierre y reaperturas de cada mes. diasLaborables es nulo si el mes sigue abierto.',
  },
  {
    nombre: 'alertas_cierre',
    entrada: {
      ejercicio,
      mes,
      umbralNoRecurrentesBps: numero
        .optional()
        .describe(
          'Peso de lo no recurrente sobre el resultado que avisa, en puntos básicos. Por defecto 1000 (10 %).',
        ),
    },
    ruta: (q: unknown) =>
      `/cierre-mensual/alertas${query(alertasCierreQuerySchema.parse(q))}`,
    dto: alertasCierreDtoSchema,
    descripcion:
      'Alertas del cierre de un mes: devengos sin contabilizar (críticas si está cerrado), excepciones firmadas, parámetros que faltan, borradores y ajustes por decidir, peso de lo no recurrente, plazo y reapertura. Se calculan al consultar; no envían avisos.',
  },
];

/** Fase 56: resultado recurrente, ajustes, devengos del mes y alertas. */
export function registrarResultado(server: McpServer) {
  for (const c of consultas)
    server.registerTool(
      c.nombre,
      {
        description: `${c.descripcion} Importes en céntimos como texto. Requiere lectura de administración.`,
        inputSchema: z.object(c.entrada).passthrough(),
        outputSchema: salidaConProblema(c.dto),
        annotations: { readOnlyHint: true },
      },
      async (filtros) =>
        ejecutarConSalida(async () =>
          respuesta(c.dto, await pedir(c.ruta(filtros))),
        ),
    );

  server.registerTool(
    'proponer_ajuste_ebitda',
    {
      description:
        'Propone como no recurrente todo o parte de un apunte de explotación. No cambia el mayor ni el EBITDA hasta que lo aprueba otra persona. El apunteId es el id de la línea en libro_diario. 409 CLOSE_PERIOD_CLOSED si el mes está cerrado.',
      inputSchema: z
        .object({
          apunteId: texto.describe('UUID de la línea del asiento.'),
          importeCentimos: texto.describe(
            'Parte no recurrente, en céntimos y sin signo. No puede superar el apunte.',
          ),
          motivo: texto.describe('Al menos 10 caracteres.'),
          referencia: texto.describe('Documento que lo justifica.'),
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(ajusteEbitdaDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const body = JSON.stringify(ajusteEbitdaSchema.parse(datos));
        return respuesta(
          ajusteEbitdaDtoSchema,
          await pedir('/analisis-financiero/ajustes-ebitda', {
            method: 'POST',
            body,
            headers: idempotencia(clave),
          }),
        );
      }),
  );

  server.registerTool(
    'preparar_devengos_mes',
    {
      description:
        'Contabiliza la amortización pendiente hasta el mes y deja en borrador los seguros, las pagas extra y el impuesto. Sustituye el borrador anterior. Devuelve documento nulo si no falta nada. Debe aprobarlo otra persona con decidir_devengos_mes.',
      inputSchema: z.object({ ejercicio, mes, clave }).passthrough(),
      outputSchema: salidaConProblema(preparacionDevengosDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () =>
        respuesta(
          preparacionDevengosDtoSchema,
          await pedir(rutaMes(datos), {
            method: 'POST',
            body: '{}',
            headers: idempotencia(clave),
          }),
        ),
      ),
  );

  const decisiones = [
    {
      nombre: 'decidir_ajuste_ebitda',
      entidad: 'el ajuste de EBITDA',
      ruta: '/analisis-financiero/ajustes-ebitda',
      cuerpo: decisionAjusteEbitdaSchema,
      dto: ajusteEbitdaDtoSchema,
      estados: 'aprobada, rechazada o revertida (solo si estaba aprobada).',
      descripcion:
        'Aprueba, rechaza o revierte un ajuste. No puede aprobarlo quien lo propuso (403 SOD_CONFLICT).',
    },
    {
      nombre: 'decidir_devengos_mes',
      entidad: 'los devengos del mes',
      ruta: '/cierre-mensual/devengos',
      cuerpo: decisionDevengoSchema,
      dto: documentoDevengoDtoSchema,
      estados: 'aprobada o anulada.',
      descripcion:
        'Aprueba y contabiliza los devengos de un borrador, o lo anula. No puede aprobarlo quien lo preparó ni, si hay pagas o impuesto, quien fijó los parámetros (403 SOD_CONFLICT). 409 MONTHLY_ACCRUAL_STALE si el mayor cambió: prepáralos de nuevo.',
    },
  ];
  for (const d of decisiones)
    server.registerTool(
      d.nombre,
      {
        description: `${d.descripcion} Requiere dirección y la versión leída.`,
        inputSchema: z
          .object({
            id: texto.describe('UUID del documento.'),
            version,
            estado: texto.describe(d.estados),
            motivo: texto.describe(
              'Al menos 10 caracteres. Obligatorio salvo al aprobar.',
            ),
            clave,
          })
          .passthrough(),
        outputSchema: salidaConProblema(d.dto),
        annotations: { readOnlyHint: false },
      },
      async ({ id, version, clave, ...datos }) =>
        ejecutarConSalida(async () => {
          const uuid = z.string().uuid().parse(id);
          const body = JSON.stringify(d.cuerpo.parse(datos));
          const headers = idempotencia(clave);
          return respuesta(
            d.dto,
            await pedirVersionado(
              `${d.ruta}/${uuid}`,
              { method: 'PATCH', body, headers },
              async () => version,
              d.entidad,
            ),
          );
        }),
    );
}
