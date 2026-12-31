import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  alertasFiscalesDtoSchema,
  alertasFiscalesQuerySchema,
  calendarioFiscalDtoSchema,
  cerrarModeloSchema,
  conciliacionFiscalDtoSchema,
  datosFiscalesFacturaSchema,
  declaracionConBorradorDtoSchema,
  declaracionFiscalDtoSchema,
  ejercicio62Schema,
  estadoSiiDtoSchema,
  facturaFiscalDtoSchema,
  leerCongelada,
  libroIvaQuerySchema,
  librosIvaDtoSchema,
  modeloFiscalDtoSchema,
  modeloFiscalSchema,
  motivo62Schema,
  pagoModeloSchema,
  periodo62QuerySchema,
  periodoFiscalSchema,
  presentarModeloSchema,
  regimenFiscalDtoSchema,
  regimenFiscalSchema,
  retencionesIrpfDtoSchema,
  retencionIrpfDtoSchema,
  retencionIrpfSchema,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

// Como en resultado: los tipos erróneos y las claves desconocidas llegan al
// contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const libre = z.unknown();
const ejercicio = numero.describe('Ejercicio de 2000 a 2099.');
const periodo = texto.describe(
  'AAAA-T1 a AAAA-T4, AAAA-M01 a AAAA-M12 o AAAA.',
);
const modelo = texto.describe(
  '303, 349, 111, 115 o 123 (periódicos); 390, 347, 190, 180 o 193 (anuales).',
);
const motivo = texto.describe('De 3 a 500 caracteres.');
const version = numero.describe('Versión vigente, entero positivo.');
const clave = texto.describe(
  'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
);
const claveValida = z.string().trim().min(1).max(255).optional();
export const idempotencia = (k: unknown) => ({
  'Idempotency-Key': claveValida.parse(k) ?? randomUUID(),
});
const uuid = (v: unknown) => z.string().uuid().parse(v);
const soloEjercicio = z.object({ ejercicio: ejercicio62Schema }).strict();
const soloId = z.object({ id: z.string().uuid() }).strict();
const consultaModelo = z
  .object({
    modelo: modeloFiscalSchema,
    periodo: periodoFiscalSchema,
    devolucion: z.boolean().default(false),
  })
  .strict();
const rutaModelo = (m: unknown, p: unknown) =>
  `/fiscal/modelos/${modeloFiscalSchema.parse(m)}/${periodoFiscalSchema.parse(p)}`;

export function leer<T>(lector: (d: unknown) => T, datos: unknown): T {
  try {
    return lector(datos);
  } catch {
    throw new ErrorApi(
      502,
      { errorCode: 'INVALID_API_RESPONSE' },
      'La API devolvió una respuesta fiscal no válida.',
    );
  }
}

const consultas: {
  nombre: string;
  entrada: z.ZodRawShape;
  ruta: (q: unknown) => string;
  dto: z.ZodTypeAny;
  lector?: (d: unknown) => unknown;
  descripcion: string;
}[] = [
  {
    nombre: 'alertas_fiscales',
    entrada: {
      ejercicio,
      diasAviso: numero
        .optional()
        .describe(
          'Antelación del aviso de vencimiento, 0 a 60. Por defecto 5.',
        ),
    },
    ruta: (q) => `/fiscal/alertas${query(alertasFiscalesQuerySchema.parse(q))}`,
    dto: alertasFiscalesDtoSchema,
    descripcion:
      'Alertas fiscales de un ejercicio: plazos vencidos o próximos, facturas fuera de plazo o rechazadas en el SII, IVA que no cuadra con 472 y 477, modelos cerrados sin presentar y rectificativas abiertas. Se calculan al consultar; no envían avisos.',
  },
  {
    nombre: 'calendario_fiscal',
    entrada: { ejercicio },
    ruta: (q) => `/fiscal/calendario/${soloEjercicio.parse(q).ejercicio}`,
    dto: calendarioFiscalDtoSchema,
    descripcion:
      'Vencimientos del ejercicio con el estado de cada modelo y los días que faltan. limite es nulo si nadie ha cargado la fecha: no la inventes.',
  },
  {
    nombre: 'regimen_fiscal',
    entrada: { ejercicio },
    ruta: (q) => `/fiscal/regimen/${soloEjercicio.parse(q).ejercicio}`,
    dto: regimenFiscalDtoSchema,
    descripcion:
      'Régimen de IVA confirmado para el ejercicio, SII, prorrata, umbrales, plazos y su norma. 404 TAX_REGIME_NOT_FOUND si nadie lo ha confirmado.',
  },
  {
    nombre: 'libros_iva',
    entrada: {
      periodo,
      libro: texto.describe('expedidas, recibidas o bienes_inversion.'),
    },
    ruta: (q) => `/fiscal/iva/libros${query(libroIvaQuerySchema.parse(q))}`,
    dto: librosIvaDtoSchema,
    descripcion:
      'Libros registro de IVA: cada factura con su tratamiento, desglose por tipo, cuota autoliquidada y avisos. Elige un periodo corto: devuelve todas las facturas.',
  },
  {
    nombre: 'modelo_fiscal',
    entrada: {
      modelo,
      periodo,
      devolucion: z
        .boolean()
        .optional()
        .describe('Solo en el 303: pide la devolución en vez de compensar.'),
    },
    ruta: (q) => {
      const { devolucion, ...m } = consultaModelo.parse(q);
      return `${rutaModelo(m.modelo, m.periodo)}${query({ devolucion })}`;
    },
    dto: modeloFiscalDtoSchema,
    descripcion:
      'Borrador calculado ahora de un modelo, con su huella, sus avisos y las declaraciones del periodo. Es un cálculo, no lo declarado: si ya está cerrado, usa declaracion_fiscal. Las facturas del 303 están en libros_iva. La casilla nula está sin confirmar por la asesoría.',
  },
  {
    nombre: 'declaracion_fiscal',
    entrada: { id: texto.describe('UUID de la declaración.') },
    ruta: (q) => `/fiscal/declaraciones/${soloId.parse(q).id}`,
    dto: declaracionConBorradorDtoSchema,
    lector: leerCongelada,
    descripcion:
      'Contenido congelado de una declaración cerrada o presentada. borrador es nulo si está reabierta.',
  },
  {
    nombre: 'estado_sii',
    entrada: { periodo },
    ruta: (q) => `/fiscal/sii/estado${query(periodo62QuerySchema.parse(q))}`,
    dto: estadoSiiDtoSchema,
    descripcion:
      'Estado de cada factura en el SII, su fecha límite y el cuadre con los libros. aplica es falso si la empresa no está en el SII. La remisión se hace con remitir_registro_fiscal.',
  },
  {
    nombre: 'conciliacion_fiscal',
    entrada: { periodo },
    ruta: (q) => `/fiscal/conciliacion${query(periodo62QuerySchema.parse(q))}`,
    dto: conciliacionFiscalDtoSchema,
    descripcion:
      'Cuentas 472, 477, 4700, 4750 y 4751 frente a los libros y las declaraciones. Importes con signo deudor positivo.',
  },
  {
    nombre: 'retenciones_irpf',
    entrada: { ejercicio },
    ruta: (q) => `/fiscal/retenciones${query(soloEjercicio.parse(q))}`,
    dto: retencionesIrpfDtoSchema,
    descripcion:
      'Retenciones de IRPF registradas en el ejercicio (modelos 111, 115 y 123). No son las retenciones de garantía de obra.',
  },
  {
    nombre: 'datos_fiscales_factura',
    entrada: { id: texto.describe('UUID de la factura.') },
    ruta: (q) => `/fiscal/facturas/${soloId.parse(q).id}`,
    dto: facturaFiscalDtoSchema,
    descripcion:
      'Tratamiento de IVA, fechas de operación y registro y fecha que sitúa la factura en un periodo. version es nula si nadie los ha guardado.',
  },
];

/** Fase 62: régimen, libros de IVA, modelos, retenciones, SII y conciliación. */
export function registrarFiscal(server: McpServer) {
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
          return leer(c.lector ?? ((d) => c.dto.parse(d) as unknown), datos);
        }),
    );

  /** Alta sin versión o, con ella, cambio de lo que ya existe. */
  const guardar = (
    ruta: string,
    body: string,
    version: number | undefined,
    clave: unknown,
    entidad: string,
  ) => {
    const init = { method: 'PUT', body, headers: idempotencia(clave) };
    return version === undefined
      ? pedir(ruta, init)
      : pedirVersionado(ruta, init, async () => version, entidad);
  };
  const versionOpcional = numero
    .optional()
    .describe('Versión leída. Solo se omite la primera vez.');

  server.registerTool(
    'fijar_regimen_fiscal',
    {
      description:
        'Confirma el régimen fiscal de un ejercicio. Todos los umbrales, plazos y festivos los aporta una persona con su norma: no los supongas. 409 TAX_REGIME_IN_USE si ya hay modelos cerrados. Requiere administración.',
      inputSchema: z
        .object({
          ejercicio,
          version: versionOpcional,
          clave,
          regimen: texto.describe('pyme o gran_empresa.'),
          sii: libre.describe('Verdadero si la empresa está en el SII.'),
          devolucionMensual: libre.describe('Booleano. Exige SII.'),
          prorrataBps: libre.describe('Puntos básicos; 10000 sin prorrata.'),
          prorrataDefinitivaBps: libre.describe('Puntos básicos o nulo.'),
          compensacionInicialCentimos: texto.describe(
            'Saldo a compensar anterior al primer 303 del ERP.',
          ),
          umbralGranEmpresaCentimos: texto,
          volumenAnteriorCentimos: libre.describe('Céntimos en texto o nulo.'),
          umbral347Centimos: texto,
          siiDiasHabiles: libre.describe('Días hábiles para remitir, 1 a 60.'),
          siiDiaTope: libre.describe('Día tope del mes siguiente, 1 a 28.'),
          festivos: libre.describe('Lista de fechas AAAA-MM-DD.'),
          calendario: libre.describe('Lista de { modelo, periodo, limite }.'),
          norma: texto.describe(
            'Norma que lo respalda, de 3 a 240 caracteres.',
          ),
        })
        .passthrough(),
      outputSchema: salidaConProblema(regimenFiscalDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ejercicio, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/fiscal/regimen/${ejercicio62Schema.parse(ejercicio)}`;
        const body = JSON.stringify(regimenFiscalSchema.parse(datos));
        return leer(
          (d) => regimenFiscalDtoSchema.parse(d),
          await guardar(ruta, body, version, clave, 'el régimen fiscal'),
        );
      }),
  );

  server.registerTool(
    'guardar_datos_fiscales_factura',
    {
      description:
        'Fija el tratamiento de IVA y las fechas de una factura. 409 TAX_PERIOD_CLOSED si su 303 está cerrado. Requiere administración.',
      inputSchema: z
        .object({
          id: texto.describe('UUID de la factura.'),
          version: versionOpcional,
          clave,
          tratamiento: texto.describe(
            'sujeto, isp, intracomunitaria_bienes, intracomunitaria_servicios, exento o no_sujeto.',
          ),
          fechaOperacion: libre.describe('AAAA-MM-DD o nulo.'),
          fechaRegistro: libre.describe('AAAA-MM-DD o nulo.'),
          bienInversion: libre.describe('Booleano. Solo en recibidas.'),
        })
        .passthrough(),
      outputSchema: salidaConProblema(facturaFiscalDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ id, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/fiscal/facturas/${uuid(id)}`;
        const body = JSON.stringify(datosFiscalesFacturaSchema.parse(datos));
        return leer(
          (d) => facturaFiscalDtoSchema.parse(d),
          await guardar(ruta, body, version, clave, 'los datos fiscales'),
        );
      }),
  );

  server.registerTool(
    'registrar_retencion_irpf',
    {
      description:
        'Registra una retención de IRPF para el 111, 115 o 123. No crea el asiento de la 4751 ni cambia el vencimiento de la factura. Requiere administración.',
      inputSchema: z
        .object({
          clave: texto.describe(
            '111: trabajo, profesional o premio; 115: alquiler; 123: capital.',
          ),
          modelo: texto.describe('111, 115 o 123.'),
          fecha: texto.describe('AAAA-MM-DD.'),
          facturaId: libre.describe('UUID o nulo. Exige tercero.'),
          terceroId: libre.describe('UUID; nulo solo en un resumen de nómina.'),
          perceptores: libre.describe('Entero. Uno si hay tercero.'),
          baseCentimos: texto,
          retencionCentimos: texto,
          referencia: texto.describe('Documento, de 3 a 240 caracteres.'),
          claveIdempotencia: clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(retencionIrpfDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ claveIdempotencia, ...datos }) =>
      ejecutarConSalida(async () => {
        const body = JSON.stringify(retencionIrpfSchema.parse(datos));
        return leer(
          (d) => retencionIrpfDtoSchema.parse(d),
          await pedir('/fiscal/retenciones', {
            method: 'POST',
            body,
            headers: idempotencia(claveIdempotencia),
          }),
        );
      }),
  );

  server.registerTool(
    'anular_retencion_irpf',
    {
      description:
        'Anula una retención de IRPF. 409 TAX_PERIOD_CLOSED si su modelo está cerrado. Requiere administración y la versión leída.',
      inputSchema: z
        .object({
          id: texto.describe('UUID de la retención.'),
          version,
          motivo,
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(retencionIrpfDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ id, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `/fiscal/retenciones/${uuid(id)}`;
        const body = JSON.stringify(motivo62Schema.parse(datos));
        return leer(
          (d) => retencionIrpfDtoSchema.parse(d),
          await pedirVersionado(
            ruta,
            { method: 'PATCH', body, headers: idempotencia(clave) },
            async () => version,
            'la retención',
          ),
        );
      }),
  );

  server.registerTool(
    'cerrar_modelo_fiscal',
    {
      description:
        'Cierra (deja revisado) el borrador exacto que se ha leído con modelo_fiscal y, en el 303, contabiliza la liquidación y bloquea el periodo. Enseña antes el borrador a la persona. 409 TAX_DRAFT_STALE si cambió; 409 TAX_LEDGER_MISMATCH si no cuadra con 472 y 477. Requiere administración.',
      inputSchema: z
        .object({
          modelo,
          periodo,
          huella: texto.describe('Huella devuelta por modelo_fiscal.'),
          devolucion: libre.describe('El mismo valor usado al leerlo.'),
          fechaAsiento: texto.describe(
            'AAAA-MM-DD. Por defecto, el fin del periodo.',
          ),
          motivoDescuadre: texto.describe(
            'Explicación de la diferencia con el mayor. La aporta una persona.',
          ),
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(declaracionFiscalDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ modelo, periodo, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const ruta = `${rutaModelo(modelo, periodo)}/cerrar`;
        const body = JSON.stringify(cerrarModeloSchema.parse(datos));
        return leer(
          (d) => declaracionFiscalDtoSchema.parse(d),
          await pedir(ruta, {
            method: 'POST',
            body,
            headers: idempotencia(clave),
          }),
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
      nombre: 'presentar_modelo_fiscal',
      accion: 'presentado',
      entrada: {
        justificante: texto.describe('Justificante de la AEAT.'),
        fecha: texto.describe('Fecha de presentación, AAAA-MM-DD.'),
      },
      cuerpo: presentarModeloSchema,
      descripcion:
        'Anota que un modelo cerrado ya se presentó, con su justificante. No envía nada a la AEAT. No puede hacerlo quien lo cerró (403 SOD_CONFLICT).',
    },
    {
      nombre: 'reabrir_modelo_fiscal',
      accion: 'reabrir',
      entrada: { motivo },
      cuerpo: motivo62Schema,
      descripcion:
        'Reabre un modelo cerrado y anula su asiento. Si ya está presentado, abre una rectificativa que solo contabilizará la diferencia. 409 TAX_LATER_PERIOD_CLOSED si otro modelo cerrado depende de él.',
    },
    {
      nombre: 'pagar_modelo_fiscal',
      accion: 'pago',
      entrada: {
        fecha: texto.describe('Fecha del pago o cobro, AAAA-MM-DD.'),
        cuenta: texto.describe('Cuenta de tesorería 57…'),
      },
      cuerpo: pagoModeloSchema,
      descripcion:
        'Contabiliza el pago, o el cobro de la devolución, de un modelo presentado. No ordena ninguna transferencia.',
    },
  ];
  for (const p of pasos)
    server.registerTool(
      p.nombre,
      {
        description: `${p.descripcion} Requiere administración y la versión leída de la declaración.`,
        inputSchema: z
          .object({ modelo, periodo, version, clave, ...p.entrada })
          .passthrough(),
        outputSchema: salidaConProblema(declaracionFiscalDtoSchema),
        annotations: { readOnlyHint: false },
      },
      async ({ modelo, periodo, version, clave, ...datos }) =>
        ejecutarConSalida(async () => {
          const ruta = `${rutaModelo(modelo, periodo)}/${p.accion}`;
          const body = JSON.stringify(p.cuerpo.parse(datos));
          return leer(
            (d) => declaracionFiscalDtoSchema.parse(d),
            await pedirVersionado(
              ruta,
              { method: 'POST', body, headers: idempotencia(clave) },
              async () => version as number,
              'la declaración',
            ),
          );
        }),
    );
}
