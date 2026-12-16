import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ajusteFiscalDtoSchema,
  ajusteFiscalSchema,
  ajustesFiscalesDtoSchema,
  cerrar200Schema,
  cerrar202Schema,
  conciliacionSociedadesDtoSchema,
  conciliacionSociedadesQuerySchema,
  decidirAjusteFiscalSchema,
  ejercicio57Schema,
  estadoSociedadesDtoSchema,
  estadoSociedadesQuerySchema,
  modelo200DtoSchema,
  modeloSociedadesDtoSchema,
  motivo62Schema,
  pagoModeloSchema,
  pagosFraccionadosDtoSchema,
  parametrosSociedadesDtoSchema,
  parametrosSociedadesSchema,
  periodoFraccionadoSchema,
  presentarModeloSchema,
  saldoFiscalDtoSchema,
  saldoFiscalSchema,
  saldosFiscalesDtoSchema,
  simulacionSociedadesDtoSchema,
  simuladorSociedadesSchema,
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
const motivo = texto.describe('De 3 a 500 caracteres.');
const periodo = texto.describe('1P, 2P o 3P.');
const clave = texto.describe(
  'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
);
const uuid = (v: unknown) => z.string().uuid().parse(v);
const soloEjercicio = z.object({ ejercicio: ejercicio57Schema }).strict();
const vacio = z.object({}).strict();
const decisiones = {
  incrementoFondosPropiosCentimos: texto.describe(
    'Incremento de fondos propios para la reserva de capitalización. Por defecto 0.',
  ),
  nivelacionCentimos: texto.describe(
    'Minoración por reserva de nivelación. Por defecto 0.',
  ),
  bonificacionesCentimos: texto.describe('Por defecto 0.'),
  activarCreditos: libre.describe(
    'Booleano. Reconoce en el mayor el crédito por la pérdida del ejercicio.',
  ),
};
const decisionesSchema = cerrar200Schema.omit({ huella: true });

/** Separa el ejercicio, que va en la ruta, del resto de la consulta. */
const conEjercicio = (q: unknown) => {
  const { ejercicio, ...resto } = z
    .object({ ejercicio: ejercicio57Schema })
    .passthrough()
    .parse(q);
  return { ejercicio, resto };
};

/** El 200 no lleva periodo y el 202 siempre. */
const rutaModelo = (e: unknown, modelo: unknown, p: unknown) => {
  const anio = ejercicio57Schema.parse(e);
  if (z.enum(['200', '202']).parse(modelo) === '202')
    return `/fiscal/${anio}/pagos-fraccionados/${periodoFraccionadoSchema.parse(p)}`;
  z.undefined().parse(p);
  return `/fiscal/${anio}/modelo-200`;
};

const consultas: {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  descripcion: string;
}[] = [
  {
    nombre: 'estado_sociedades',
    entrada: {
      ejercicio,
      diasAviso: numero
        .optional()
        .describe('Antelación del aviso, de 0 a 60 días. Por defecto 15.'),
    },
    ruta: (q) => {
      const { ejercicio, resto } = conEjercicio(q);
      return `/fiscal/${ejercicio}/sociedades${query(estadoSociedadesQuerySchema.parse(resto))}`;
    },
    dto: estadoSociedadesDtoSchema,
    descripcion:
      'Estado de los tres 202 y del 200 de un ejercicio y sus alertas: plazos, modelos desfasados frente al mayor, pagos fraccionados insuficientes, ajustes sin decidir y pagos pendientes. Empieza por aquí. limite es nulo si nadie ha cargado la fecha: no la inventes.',
  },
  {
    nombre: 'parametros_sociedades',
    entrada: { ejercicio },
    ruta: (q) => `/fiscal/parametros/${soloEjercicio.parse(q).ejercicio}`,
    dto: parametrosSociedadesDtoSchema,
    descripcion:
      'Tipos, límites, umbrales y plazos del Impuesto sobre Sociedades fijados para un ejercicio, con su norma. 404 TAX_PARAMETERS_NOT_FOUND si nadie los ha fijado.',
  },
  {
    nombre: 'ajustes_sociedades',
    entrada: { ejercicio },
    ruta: (q) => `/fiscal/ajustes${query(soloEjercicio.parse(q))}`,
    dto: ajustesFiscalesDtoSchema,
    descripcion:
      'Ajustes extracontables manuales del ejercicio con su estado. Los automáticos, por el tratamiento fiscal de cada cuenta, salen en conciliacion_sociedades.',
  },
  {
    nombre: 'reservas_sociedades',
    entrada: {},
    ruta: (q) => {
      vacio.parse(q);
      return '/fiscal/reservas';
    },
    dto: saldosFiscalesDtoSchema,
    descripcion:
      'Saldos fiscales con lo pendiente: bases negativas, deducciones, nivelación, capitalización y diferencias temporarias, y el calendario de reversión de la nivelación.',
  },
  {
    nombre: 'conciliacion_sociedades',
    entrada: {
      ejercicio,
      mes: numero.optional().describe('Mes de corte, 1 a 12. Por defecto 12.'),
    },
    ruta: (q) => {
      const { ejercicio, resto } = conEjercicio(q);
      return `/fiscal/${ejercicio}/conciliacion${query(conciliacionSociedadesQuerySchema.parse(resto))}`;
    },
    dto: conciliacionSociedadesDtoSchema,
    descripcion:
      'Del resultado contable a la base y la cuota hasta un mes, con cada ajuste, y lo devengado en la 6300 frente a la provisión que corresponde.',
  },
  {
    nombre: 'modelo_200',
    entrada: { ejercicio, ...decisiones },
    ruta: (q) => {
      const { ejercicio, resto } = conEjercicio(q);
      const { activarCreditos, ...d } = decisionesSchema.parse(resto);
      return `/fiscal/${ejercicio}/modelo-200${query({ ...d, activarCreditos: String(activarCreditos) })}`;
    },
    dto: modelo200DtoSchema,
    descripcion:
      'Modelo 200 del ejercicio. Sin cerrar es un borrador calculado ahora con las decisiones pasadas; cerrado (declaracion no es nula) devuelve lo congelado e ignora las decisiones. desfasada indica que el mayor ha cambiado desde el cierre. Las casillas son orientativas hasta que las valide la asesoría.',
  },
  {
    nombre: 'pagos_fraccionados_202',
    entrada: { ejercicio },
    ruta: (q) =>
      `/fiscal/${soloEjercicio.parse(q).ejercicio}/pagos-fraccionados`,
    dto: pagosFraccionadosDtoSchema,
    descripcion:
      'Los tres pagos fraccionados (modelo 202) del ejercicio: modalidad, importe, huella, estado e insuficiencia frente al cálculo de hoy.',
  },
];

/** Fase 57: parámetros, ajustes, saldos, modelos 200 y 202 y simulador. */
export function registrarSociedades(server: McpServer) {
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
        ejecutarConSalida(async () => {
          const datos = await pedir(c.ruta(filtros));
          return leer((d) => c.dto.parse(d) as unknown, datos);
        }),
    );

  server.registerTool(
    'simular_sociedades',
    {
      description:
        'Compara la cuota con unas decisiones (reservas, bonificaciones) frente a no tomar ninguna. No guarda nada y no es asesoramiento fiscal. Importes en céntimos como texto. Requiere administración.',
      inputSchema: z
        .object({
          ejercicio,
          resultadoAntesImpuestosCentimos: texto.describe(
            'Sustituye al resultado del mayor, p. ej. por el previsto al cierre.',
          ),
          ...decisiones,
        })
        .passthrough(),
      outputSchema: salidaConProblema(simulacionSociedadesDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async (datos) =>
      ejecutarConSalida(async () => {
        const body = JSON.stringify(simuladorSociedadesSchema.parse(datos));
        return leer(
          (d) => simulacionSociedadesDtoSchema.parse(d),
          await pedir('/fiscal/simulador', { method: 'POST', body }),
        );
      }),
  );

  server.registerTool(
    'fijar_parametros_sociedades',
    {
      description:
        'Fija los parámetros del Impuesto sobre Sociedades de un ejercicio. Todos los tipos, límites, umbrales y plazos los aporta una persona con su norma: no los supongas. Sustituye el conjunto completo. 409 TAX_PARAMETERS_IN_USE si el 200 está cerrado. Requiere administración.',
      inputSchema: z
        .object({
          ejercicio,
          version: numero
            .optional()
            .describe('Versión leída. Solo se omite la primera vez.'),
          clave,
          tramos: libre.describe(
            'Lista de { hastaCentimos, tipoBps } creciente; el último con hastaCentimos nulo.',
          ),
          tipoDiferidoBps: libre.describe('Puntos básicos (2500 = 25 %).'),
          binLimiteBps: libre.describe(
            'Límite de compensación de bases negativas sobre la base previa.',
          ),
          binMinimoCentimos: texto.describe('Compensable en todo caso.'),
          deduccionesLimiteBps: libre.describe('Límite sobre la cuota.'),
          capitalizacionBps: libre.describe(
            'Reducción sobre el incremento de fondos propios.',
          ),
          capitalizacionLimiteBps: libre.describe('Límite sobre la base.'),
          capitalizacionAniosMantenimiento: libre,
          capitalizacionAniosPendiente: libre.describe(
            'Años para aplicar lo que exceda del límite.',
          ),
          nivelacionBps: libre.describe('Minoración máxima sobre la base.'),
          nivelacionMaximoCentimos: texto,
          nivelacionAnios: libre.describe('Años hasta la adición.'),
          umbralReducidaDimensionCentimos: texto,
          cifraNegociosAnteriorCentimos: libre.describe('Texto o nulo.'),
          umbralFraccionadoBaseCentimos: texto.describe(
            'Cifra de negocios por encima de la cual el 202 va por la base.',
          ),
          fraccionadoOpcionBase: libre.describe(
            'Booleano. Optó por la modalidad de base.',
          ),
          fraccionadoCuotaBps: libre,
          fraccionadoBaseBps: libre,
          umbralFraccionadoMinimoCentimos: texto,
          fraccionadoMinimoBps: libre,
          cuotaReferencia1PCentimos: libre.describe(
            'Solo si el 200 de referencia no está en el ERP. Texto o nulo.',
          ),
          cuotaReferenciaRestoCentimos: libre.describe(
            'Igual, para el segundo y el tercer pago.',
          ),
          calendario: libre.describe(
            'Lista de { modelo, periodo, limite }: 202 con 1P, 2P o 3P y 200 con el ejercicio.',
          ),
          norma: texto.describe('Norma que lo respalda, 3 a 240 caracteres.'),
        })
        .passthrough(),
      outputSchema: salidaConProblema(parametrosSociedadesDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/fiscal/parametros/${ejercicio57Schema.parse(ejercicio)}`;
        const init = {
          method: 'PUT',
          body: JSON.stringify(parametrosSociedadesSchema.parse(datos)),
          headers: idempotencia(clave),
        };
        return leer(
          (d) => parametrosSociedadesDtoSchema.parse(d),
          version === undefined
            ? await pedir(ruta, init)
            : await pedirVersionado(
                ruta,
                init,
                async () => version,
                'los parámetros',
              ),
        );
      }),
  );

  /** Altas y cierres: POST con su clave, sin versión previa. */
  const altas: {
    nombre: string;
    ruta: (e: Record<string, unknown>) => string;
    /** Lo que va en la ruta y no en el cuerpo. */
    enRuta: readonly string[];
    entrada: z.ZodRawShape;
    cuerpo: z.ZodTypeAny;
    dto: z.ZodTypeAny;
    descripcion: string;
  }[] = [
    {
      nombre: 'proponer_ajuste_sociedades',
      ruta: () => '/fiscal/ajustes',
      enRuta: [],
      entrada: {
        fecha: texto.describe('Fecha de devengo, AAAA-MM-DD.'),
        clase: texto.describe('permanente o temporaria.'),
        importeCentimos: texto.describe(
          'Con signo: positivo aumenta la base y negativo la reduce.',
        ),
        saldoId: libre.describe(
          'UUID del saldo temporario que revierte, de reservas_sociedades, o nulo.',
        ),
        motivo,
        referencia: texto.describe('Documento que lo respalda.'),
      },
      cuerpo: ajusteFiscalSchema,
      dto: ajusteFiscalDtoSchema,
      descripcion:
        'Propone un ajuste extracontable. No cuenta hasta que lo aprueba otra persona, y mientras esté sin decidir impide cerrar el 200.',
    },
    {
      nombre: 'registrar_reserva_sociedades',
      ruta: () => '/fiscal/reservas',
      enRuta: [],
      entrada: {
        clase: texto.describe(
          'base_negativa, deduccion, nivelacion, capitalizacion, capitalizacion_pendiente, temporaria_deducible o temporaria_imponible.',
        ),
        ejercicioOrigen: libre.describe('Entero.'),
        ejercicioLimite: libre.describe('Entero, o nulo si no caduca.'),
        importeCentimos: texto,
        diferidoCentimos: texto.describe(
          'Impuesto diferido ya reconocido en el mayor. Por defecto 0.',
        ),
        descripcion: texto.describe('De 3 a 240 caracteres.'),
      },
      cuerpo: saldoFiscalSchema,
      dto: saldoFiscalDtoSchema,
      descripcion:
        'Registra un saldo fiscal inicial o una deducción. No crea ningún asiento. Los saldos que nacen de un 200 se crean solos al cerrarlo.',
    },
    {
      nombre: 'cerrar_modelo_200',
      ruta: (e) => `${rutaModelo(e.ejercicio, '200', undefined)}/cerrar`,
      enRuta: ['ejercicio'],
      entrada: {
        ejercicio,
        huella: texto.describe('Huella devuelta por modelo_200.'),
        ...decisiones,
      },
      cuerpo: cerrar200Schema,
      dto: modeloSociedadesDtoSchema,
      descripcion:
        'Cierra (deja revisado) el borrador exacto leído con modelo_200, con las mismas decisiones: contabiliza el impuesto a 31-12 y mueve los saldos fiscales. Enseña antes el borrador a la persona. 409 TAX_DRAFT_STALE si cambió; 422 TAX_DRAFT_INVALID si tiene avisos que lo impiden.',
    },
    {
      nombre: 'cerrar_pago_fraccionado_202',
      ruta: (e) => `${rutaModelo(e.ejercicio, '202', e.periodo)}/cerrar`,
      enRuta: ['ejercicio', 'periodo'],
      entrada: {
        ejercicio,
        periodo,
        huella: texto.describe('Huella devuelta por pagos_fraccionados_202.'),
      },
      cuerpo: cerrar202Schema,
      dto: modeloSociedadesDtoSchema,
      descripcion:
        'Cierra (deja revisado) un pago fraccionado leído con pagos_fraccionados_202. Van en orden: 1P, 2P y 3P. No contabiliza nada hasta su pago. Enseña antes el importe a la persona.',
    },
  ];
  for (const a of altas)
    server.registerTool(
      a.nombre,
      {
        description: `${a.descripcion} Requiere administración.`,
        inputSchema: z.object({ ...a.entrada, clave }).passthrough(),
        outputSchema: salidaConProblema(a.dto),
        annotations: { readOnlyHint: false },
      },
      async ({ clave, ...datos }) =>
        ejecutarConSalida(async () => {
          const ruta = a.ruta(datos);
          const cuerpo = Object.fromEntries(
            Object.entries(datos).filter(([k]) => !a.enRuta.includes(k)),
          );
          return leer(
            (d) => a.dto.parse(d) as unknown,
            await pedir(ruta, {
              method: 'POST',
              body: JSON.stringify(a.cuerpo.parse(cuerpo)),
              headers: idempotencia(clave),
            }),
          );
        }),
    );

  const cambios: {
    nombre: string;
    ruta: string;
    entrada: z.ZodRawShape;
    cuerpo: z.ZodTypeAny;
    dto: z.ZodTypeAny;
    que: string;
    descripcion: string;
  }[] = [
    {
      nombre: 'decidir_ajuste_sociedades',
      ruta: '/fiscal/ajustes',
      entrada: {
        estado: texto.describe('aprobada, rechazada o anulada.'),
        motivo: texto.describe('Obligatorio al rechazar o anular.'),
      },
      cuerpo: decidirAjusteFiscalSchema,
      dto: ajusteFiscalDtoSchema,
      que: 'el ajuste',
      descripcion:
        'Aprueba, rechaza o anula un ajuste. No puede aprobarlo quien lo propuso (403 SOD_CONFLICT). La decisión la toma una persona.',
    },
    {
      nombre: 'anular_reserva_sociedades',
      ruta: '/fiscal/reservas',
      entrada: { motivo },
      cuerpo: motivo62Schema,
      dto: saldoFiscalDtoSchema,
      que: 'el saldo fiscal',
      descripcion:
        'Anula un saldo fiscal inicial. 409 si nació de un 200, si un ajuste lo revierte o si ya hay un 200 cerrado.',
    },
  ];
  for (const a of cambios)
    server.registerTool(
      a.nombre,
      {
        description: `${a.descripcion} Requiere administración y la versión leída.`,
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
          const ruta = `${a.ruta}/${uuid(id)}`;
          const body = JSON.stringify(a.cuerpo.parse(datos));
          return leer(
            (d) => a.dto.parse(d) as unknown,
            await pedirVersionado(
              ruta,
              { method: 'PATCH', body, headers: idempotencia(clave) },
              async () => version as number,
              a.que,
            ),
          );
        }),
    );

  const pasos: {
    nombre: string;
    accion: string;
    entrada: z.ZodRawShape;
    cuerpo: z.ZodTypeAny;
    descripcion: string;
  }[] = [
    {
      nombre: 'presentar_modelo_sociedades',
      accion: 'presentado',
      entrada: {
        justificante: texto.describe('Justificante de la AEAT.'),
        fecha: texto.describe('Fecha de presentación, AAAA-MM-DD.'),
      },
      cuerpo: presentarModeloSchema,
      descripcion:
        'Anota que un 200 o un 202 cerrado ya se presentó. No envía nada a la AEAT y no se puede deshacer. No puede hacerlo quien lo cerró (403 SOD_CONFLICT).',
    },
    {
      nombre: 'reabrir_modelo_sociedades',
      accion: 'reabrir',
      entrada: { motivo },
      cuerpo: motivo62Schema,
      descripcion:
        'Anula un 200 o un 202 cerrado y sin presentar, con su asiento y sus saldos. 409 TAX_RETURN_ALREADY_FILED si está presentado; 409 TAX_LATER_PERIOD_CLOSED si otro depende de él.',
    },
    {
      nombre: 'pagar_modelo_sociedades',
      accion: 'pago',
      entrada: {
        fecha: texto.describe('Fecha del pago o cobro, AAAA-MM-DD.'),
        cuenta: texto.describe('Cuenta de tesorería 57…'),
      },
      cuerpo: pagoModeloSchema,
      descripcion:
        'Contabiliza el pago, o el cobro de la devolución, de un 200 o un 202 presentado. No ordena ninguna transferencia.',
    },
  ];
  for (const p of pasos)
    server.registerTool(
      p.nombre,
      {
        description: `${p.descripcion} Requiere administración y la versión leída.`,
        inputSchema: z
          .object({
            ejercicio,
            modelo: texto.describe('200 o 202.'),
            periodo: texto.describe('1P, 2P o 3P. Solo en el 202.'),
            version,
            clave,
            ...p.entrada,
          })
          .passthrough(),
        outputSchema: salidaConProblema(modeloSociedadesDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ ejercicio, modelo, periodo, version, clave, ...datos }) =>
        ejecutarConSalida(async () => {
          const ruta = `${rutaModelo(ejercicio, modelo, periodo)}/${p.accion}`;
          const body = JSON.stringify(p.cuerpo.parse(datos));
          return leer(
            (d) => modeloSociedadesDtoSchema.parse(d),
            await pedirVersionado(
              ruta,
              { method: 'POST', body, headers: idempotencia(clave) },
              async () => version as number,
              'el modelo',
            ),
          );
        }),
    );
}
