import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  alertasCumplimientoDtoSchema,
  alertasCumplimientoQuerySchema,
  calendarioGeneradoDtoSchema,
  calendarioSocietarioDtoSchema,
  calendarioSocietarioQuerySchema,
  catalogoUmbralesDtoSchema,
  codigoUmbralSchema,
  decidirEvaluacionSchema,
  editarObligacionSchema,
  ejercicio63Schema,
  evaluacionUmbralesDtoSchema,
  evaluacionUmbralesSchema,
  evaluacionesUmbralesDtoSchema,
  evidenciaObligacionSchema,
  generarCalendarioSchema,
  motivo63Schema,
  obligacionDtoSchema,
  responsablesCumplimientoDtoSchema,
  situacionUmbralesDtoSchema,
  umbralLegalDtoSchema,
  umbralLegalSchema,
  umbralesQuerySchema,
} from '@erp/shared';
import { z } from 'zod';
import { pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';
import { idempotencia, leer } from './fiscal';

// Como en fiscal: los tipos erróneos y las claves desconocidas llegan al
// contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const libre = z.unknown();
const ejercicio = numero.describe('Ejercicio de 2000 a 2099.');
const version = numero.describe('Versión vigente, entero positivo.');
const motivo = texto.describe('De 1 a 500 caracteres.');
const clave = texto.describe(
  'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
);
const uuid = (v: unknown) => z.string().uuid().parse(v);
const UNIDADES =
  'Importes en céntimos y plantilla en centésimas de persona, como texto. Nulo es falta de dato: no equivale a cero ni a «no».';

const consultas: {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  descripcion: string;
}[] = [
  {
    nombre: 'alertas_cumplimiento',
    entrada: {
      ejercicio,
      diasAviso: numero
        .optional()
        .describe('Antelación para obligaciones, de 0 a 365. Por defecto 30.'),
      mesesAviso: numero
        .optional()
        .describe('Antelación para umbrales, de 0 a 24. Por defecto 6.'),
    },
    ruta: (q) =>
      `/cumplimiento/umbrales/alertas${query(alertasCumplimientoQuerySchema.parse(q))}`,
    dto: alertasCumplimientoDtoSchema,
    descripcion:
      'Umbrales legales cruzados o previstos, obligaciones societarias vencidas o próximas sin evidencia, catálogo o calendario sin cargar y evaluaciones pendientes o desfasadas. Empieza por aquí.',
  },
  {
    nombre: 'situacion_umbrales',
    entrada: { ejercicio },
    ruta: (q) => `/cumplimiento/umbrales${query(umbralesQuerySchema.parse(q))}`,
    dto: situacionUmbralesDtoSchema,
    descripcion:
      'Situación de cada umbral legal en un ejercicio (gran empresa del IVA, pago fraccionado por base, auditoría, cuentas abreviadas…): si se supera, si se prevé, fecha de cruce estimada y si rige la consecuencia (vigente). Incluye las cifras de siete ejercicios y su huella. sinCatalogo son los umbrales sin límites cargados: no supongas sus valores.',
  },
  {
    nombre: 'catalogo_umbrales',
    entrada: { ejercicio },
    ruta: (q) =>
      `/cumplimiento/umbrales/catalogo${query(umbralesQuerySchema.parse(q))}`,
    dto: catalogoUmbralesDtoSchema,
    descripcion:
      'Límites, regla de cómputo, norma y versión de los umbrales cargados en un ejercicio.',
  },
  {
    nombre: 'evaluaciones_umbrales',
    entrada: { ejercicio },
    ruta: (q) =>
      `/cumplimiento/evaluaciones${query(umbralesQuerySchema.parse(q))}`,
    dto: evaluacionesUmbralesDtoSchema,
    descripcion:
      'Historial de cifras evaluadas de un ejercicio: calculadas, declaradas, quién las propuso y quién las decidió.',
  },
  {
    nombre: 'calendario_societario',
    entrada: {
      anio: numero.optional().describe('Año en que vencen.'),
      ejercicio: numero
        .optional()
        .describe('Ejercicio de las cuentas. Uno de los dos, no ambos.'),
      diasAviso: numero.optional().describe('De 0 a 365. Por defecto 30.'),
    },
    ruta: (q) =>
      `/cumplimiento/calendario${query(calendarioSocietarioQuerySchema.parse(q))}`,
    dto: calendarioSocietarioDtoSchema,
    descripcion:
      'Obligaciones societarias con vencimiento, responsable, semáforo y evidencia. estimado indica que el plazo cuenta desde una aprobación que aún no ha ocurrido.',
  },
  {
    nombre: 'responsables_cumplimiento',
    entrada: {},
    ruta: (q) => {
      z.object({}).strict().parse(q);
      return '/cumplimiento/responsables';
    },
    dto: responsablesCumplimientoDtoSchema,
    descripcion: 'Personas que pueden ser responsables de una obligación.',
  },
];

/** Fase 63: umbrales legales, evaluaciones y calendario societario. */
export function registrarCumplimientoLegal(server: McpServer) {
  for (const c of consultas)
    server.registerTool(
      c.nombre,
      {
        description: `${c.descripcion} ${UNIDADES} Requiere lectura de administración.`,
        inputSchema: z.object(c.entrada).passthrough(),
        outputSchema: salidaConProblema(c.dto),
        annotations: { readOnlyHint: true },
      },
      async (filtros) =>
        ejecutarConSalida(async () => {
          const datos = await pedir(c.ruta(filtros));
          return leer((d) => c.dto.parse(d) as unknown, datos);
        }),
    );

  server.registerTool(
    'fijar_umbral_legal',
    {
      description: `Fija los límites y la regla de un umbral legal en un ejercicio. Los límites, la norma y la regla los aporta una persona: no los supongas. Requiere administración. ${UNIDADES}`,
      inputSchema: z
        .object({
          ejercicio,
          codigo: texto.describe(codigoUmbralSchema.options.join(', ')),
          version: numero
            .optional()
            .describe('Versión leída. Solo se omite la primera vez.'),
          clave,
          limites: libre.describe(
            'Lista de { magnitud, valor }, hasta 3. Vacía si hay fechaExigible.',
          ),
          minimoLimites: libre.describe(
            'Cuántos límites hay que superar; 0 si hay fechaExigible.',
          ),
          ejerciciosConsecutivos: libre.describe('De 1 a 5. Por defecto 1.'),
          mide: texto.describe('anterior o propio: el ejercicio que se mide.'),
          comparador: texto.describe('mayor o mayor_igual.'),
          rige: texto.describe(
            'superado o no_superado: cuándo se aplica la consecuencia.',
          ),
          fechaExigible: libre.describe(
            'AAAA-MM-DD si la obligación depende de una fecha y no de límites.',
          ),
          consecuencia: texto,
          norma: texto,
        })
        .passthrough(),
      outputSchema: salidaConProblema(umbralLegalDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, codigo, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/cumplimiento/umbrales/${ejercicio63Schema.parse(ejercicio)}/${codigoUmbralSchema.parse(codigo)}`;
        const init = {
          method: 'PUT',
          body: JSON.stringify(umbralLegalSchema.parse(datos)),
          headers: idempotencia(clave),
        };
        return leer(
          (d) => umbralLegalDtoSchema.parse(d),
          version === undefined
            ? await pedir(ruta, init)
            : await pedirVersionado(
                ruta,
                init,
                async () => version,
                'el umbral',
              ),
        );
      }),
  );

  server.registerTool(
    'proponer_evaluacion_umbrales',
    {
      description: `Congela las cifras de un ejercicio terminado, con las que declare una persona con documento, para que otra las apruebe. Usa la huella de situacion_umbrales. Requiere administración. ${UNIDADES}`,
      inputSchema: z
        .object({
          ejercicio,
          huella: texto,
          declaradas: libre.describe(
            'Lista de { magnitud, valor } que el ERP no tiene completas.',
          ),
          referencia: texto.describe('Documento del que salen las cifras.'),
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(evaluacionUmbralesDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const body = JSON.stringify(evaluacionUmbralesSchema.parse(datos));
        return leer(
          (d) => evaluacionUmbralesDtoSchema.parse(d),
          await pedir('/cumplimiento/evaluaciones', {
            method: 'POST',
            body,
            headers: idempotencia(clave),
          }),
        );
      }),
  );

  server.registerTool(
    'generar_calendario_societario',
    {
      description:
        'Crea las obligaciones societarias de un ejercicio con su plazo en meses y su norma, que aporta una persona: no los supongas. 409 OBLIGATION_ALREADY_EXISTS si ya existe alguna. omitidas indica si no hace falta nombrar auditor. Requiere administración.',
      inputSchema: z
        .object({
          ejercicio,
          obligaciones: libre.describe(
            'Lista de { tipo, descripcion?, meses, desde: cierre|aprobacion, norma, responsableId? }. Tipos: formulacion, nombramiento_auditor, legalizacion_libros, aprobacion, deposito, decision_socio_unico.',
          ),
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(calendarioGeneradoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/cumplimiento/calendario/${ejercicio63Schema.parse(ejercicio)}`;
        const body = JSON.stringify(generarCalendarioSchema.parse(datos));
        return leer(
          (d) => calendarioGeneradoDtoSchema.parse(d),
          await pedir(ruta, {
            method: 'POST',
            body,
            headers: idempotencia(clave),
          }),
        );
      }),
  );

  const cambios: {
    nombre: string;
    metodo: 'PATCH' | 'POST';
    ruta: (id: string) => string;
    entrada: z.ZodRawShape;
    cuerpo: z.ZodTypeAny;
    dto: z.ZodTypeAny;
    que: string;
    descripcion: string;
  }[] = [
    {
      nombre: 'decidir_evaluacion_umbrales',
      metodo: 'PATCH',
      ruta: (id) => `/cumplimiento/evaluaciones/${id}`,
      entrada: {
        estado: texto.describe('aprobada, rechazada o anulada.'),
        motivo: motivo.describe('Obligatorio salvo al aprobar.'),
      },
      cuerpo: decidirEvaluacionSchema,
      dto: evaluacionUmbralesDtoSchema,
      que: 'la evaluación',
      descripcion:
        'Aprueba, rechaza o anula una evaluación. No puede aprobarla quien la propuso (403 SOD_CONFLICT). La decisión la toma una persona. Requiere administración',
    },
    {
      nombre: 'editar_obligacion_societaria',
      metodo: 'PATCH',
      ruta: (id) => `/cumplimiento/obligaciones/${id}`,
      entrada: {
        vencimiento: texto.describe('AAAA-MM-DD. Exige motivo.'),
        responsableId: libre.describe(
          'UUID de responsables_cumplimiento, o nulo.',
        ),
        motivo,
      },
      cuerpo: editarObligacionSchema,
      dto: obligacionDtoSchema,
      que: 'la obligación',
      descripcion:
        'Cambia el responsable o el vencimiento de una obligación pendiente. Requiere administración',
    },
    {
      nombre: 'aportar_evidencia_societaria',
      metodo: 'POST',
      ruta: (id) => `/cumplimiento/obligaciones/${id}/evidencia`,
      entrada: {
        documentoId: texto.describe('UUID de un documento ya subido al ERP.'),
        fecha: texto.describe('Fecha del hecho, AAAA-MM-DD.'),
        referencia: texto,
      },
      cuerpo: evidenciaObligacionSchema,
      dto: obligacionDtoSchema,
      que: 'la obligación',
      descripcion:
        'Da por cumplida una obligación con el documento que lo prueba. No presenta ni deposita nada. La aprobación exige la formulación, y el depósito, la aprobación (409 OBLIGATION_ORDER). Requiere administración',
    },
    {
      nombre: 'reabrir_obligacion_societaria',
      metodo: 'POST',
      ruta: (id) => `/cumplimiento/obligaciones/${id}/reabrir`,
      entrada: { motivo },
      cuerpo: motivo63Schema,
      dto: obligacionDtoSchema,
      que: 'la obligación',
      descripcion:
        'Devuelve a pendiente una obligación cumplida o descartada. Requiere administración',
    },
    {
      nombre: 'descartar_obligacion_societaria',
      metodo: 'POST',
      ruta: (id) => `/cumplimiento/obligaciones/${id}/no-aplica`,
      entrada: { motivo },
      cuerpo: motivo63Schema,
      dto: obligacionDtoSchema,
      que: 'la obligación',
      descripcion:
        'Marca que una obligación legal no aplica. Es decisión de una persona y requiere dirección',
    },
  ];
  for (const a of cambios)
    server.registerTool(
      a.nombre,
      {
        description: `${a.descripcion} y la versión leída.`,
        inputSchema: z
          .object({
            id: texto.describe('UUID del registro.'),
            version,
            clave,
            ...a.entrada,
          })
          .passthrough(),
        outputSchema: salidaConProblema(a.dto),
        annotations: { readOnlyHint: false },
      },
      async ({ id, version, clave, ...datos }) =>
        ejecutarConSalida(async () => {
          const ruta = a.ruta(uuid(id));
          const body = JSON.stringify(a.cuerpo.parse(datos));
          return leer(
            (d) => a.dto.parse(d) as unknown,
            await pedirVersionado(
              ruta,
              { method: a.metodo, body, headers: idempotencia(clave) },
              async () => version as number,
              a.que,
            ),
          );
        }),
    );
}
