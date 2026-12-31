import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  cicloCajaDtoSchema,
  cicloCajaQuerySchema,
  decisionOfertaSchema,
  morosidadDtoSchema,
  morosidadQuerySchema,
  ofertaProntoPagoDtoSchema,
  ofertaProntoPagoSchema,
  ofertasProntoPagoQuerySchema,
  periodosMediosDtoSchema,
  ratiosLiquidezDtoSchema,
  ratiosLiquidezQuerySchema,
  simulacionProntoPagoDtoSchema,
  simulacionProntoPagoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, pedirVersionado, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

// Como en analisis-financiero: los tipos erróneos y las claves desconocidas
// llegan al contrato estricto de @erp/shared para responder con errorCode.
const texto = z.string().catch('').optional();
const numero = z.number().catch(-1);
const ambito = {
  terceroId: texto.describe('UUID de un cliente o proveedor.'),
  obra: texto.describe(
    'UUID de una obra accesible. Excluye centro. El rol obra debe indicar obra o centro.',
  ),
  centro: texto.describe('UUID del centro de coste. Excluye obra.'),
};
const corte = {
  ...ambito,
  ejercicio: numero
    .optional()
    .describe('Ejercicio de 2000 a 2100. Sin fecha, corta a 31 de diciembre.'),
  fecha: texto.describe(
    'Fecha de corte AAAA-MM-DD. Obligatoria si falta ejercicio.',
  ),
};
const intervalo = {
  ...corte,
  desde: texto.describe('Inicio dentro del ejercicio. Por defecto 1 de enero.'),
  pagina: numero.optional().describe('Página del detalle. Por defecto 1.'),
  limite: numero.optional().describe('Filas del detalle, hasta 500.'),
};
const metodo = texto.describe(
  'transaccional (por defecto, factura a factura) o saldos.',
);
const descuento = {
  fechaPago: texto.describe(
    'Pago anticipado AAAA-MM-DD, antes del vencimiento.',
  ),
  descuentoBps: numero.describe('Descuento en puntos básicos. 200 es el 2 %.'),
  costeFinanciacionBps: numero.describe(
    'Coste anual de la caja empleada, en puntos básicos.',
  ),
};
const clave = texto.describe(
  'Idempotency-Key. Repetir la misma en los reintentos de una petición; caduca a las 24 horas.',
);
const claveValida = z.string().trim().min(1).max(255).optional();

function respuesta<T extends z.ZodTypeAny>(dto: T, datos: unknown): z.infer<T> {
  const r = dto.safeParse(datos);
  if (!r.success)
    throw new ErrorApi(
      502,
      { errorCode: 'INVALID_API_RESPONSE' },
      'La API devolvió una respuesta de liquidez no válida.',
    );
  return r.data;
}

const informes = [
  {
    nombre: 'ratios_liquidez',
    ruta: 'ratios',
    entrada: corte,
    filtros: ratiosLiquidezQuerySchema,
    dto: ratiosLiquidezDtoSchema,
    descripcion:
      'Fondo de maniobra, liquidez, prueba ácida, tesorería, endeudamiento, deuda financiera neta y NOF a una fecha, desde el mayor. Los ratios son nulos si la cobertura no es completa. Un múltiplo de 1 son 10000 puntos básicos. Requiere lectura de administración.',
  },
  {
    nombre: 'periodos_medios_pago',
    ruta: 'periodos-medios',
    entrada: { ...intervalo, metodo },
    filtros: cicloCajaQuerySchema,
    dto: periodosMediosDtoSchema,
    descripcion:
      'PMC y PMP factura a factura, ponderados por la base sin IVA, con ISP y retenciones de obra separados. Incluye el PMP legal (ICAC), que es nulo mientras falten justificantes, y las facturas excluidas.',
  },
  {
    nombre: 'ciclo_caja',
    ruta: 'ciclo-caja',
    entrada: { ...intervalo, metodo },
    filtros: cicloCajaQuerySchema,
    dto: cicloCajaDtoSchema,
    descripcion:
      'Periodos medios junto con los días de existencias, el ciclo de caja y la NOF. El ciclo es nulo si falta cobertura en el mayor o en la cartera.',
  },
  {
    nombre: 'morosidad_proveedores',
    ruta: 'morosidad',
    entrada: intervalo,
    filtros: morosidadQuerySchema,
    dto: morosidadDtoSchema,
    descripcion:
      'Antigüedad de la deuda con proveedores por tramos y facturas con más de 60 días, frente al plazo pactado y al máximo legal. alertaLegal nula significa que falta la fecha de entrega, no que se cumpla el plazo.',
  },
] as const;

/** Fase 55: liquidez, periodos medios, morosidad y ofertas de pronto pago. */
export function registrarLiquidez(server: McpServer) {
  for (const i of informes) {
    server.registerTool(
      i.nombre,
      {
        description: `${i.descripcion} Importes en céntimos y días como texto.`,
        inputSchema: z.object(i.entrada).passthrough(),
        outputSchema: salidaConProblema(i.dto),
        annotations: { readOnlyHint: true },
      },
      async (filtros) =>
        ejecutarConSalida(async () =>
          respuesta(
            i.dto,
            await pedir(
              `/analisis-financiero/${i.ruta}${query(i.filtros.parse(filtros))}`,
            ),
          ),
        ),
    );
  }

  server.registerTool(
    'simular_pronto_pago',
    {
      description:
        'Calcula el descuento, el neto, el ahorro y la rentabilidad anual simple (ACT/365) de adelantar un pago. No guarda nada, por lo que no lleva Idempotency-Key. Para registrar la propuesta usa crear_oferta_pronto_pago.',
      inputSchema: z
        .object({
          nominalCentimos: texto.describe('Importe en céntimos, como texto.'),
          fechaVencimiento: texto.describe('Vencimiento AAAA-MM-DD.'),
          ...descuento,
        })
        .passthrough(),
      outputSchema: salidaConProblema(simulacionProntoPagoDtoSchema),
      annotations: { readOnlyHint: true },
    },
    async (datos) =>
      ejecutarConSalida(async () =>
        respuesta(
          simulacionProntoPagoDtoSchema,
          await pedir('/pronto-pago/simular', {
            method: 'POST',
            body: JSON.stringify(simulacionProntoPagoSchema.parse(datos)),
          }),
        ),
      ),
  );

  server.registerTool(
    'listar_ofertas_pronto_pago',
    {
      description:
        'Lista las ofertas de pronto pago con su simulación, estado, creador y versión. Con obra o centro solo salen las facturas imputadas por completo a ese ámbito.',
      inputSchema: z
        .object({
          ...ambito,
          estado: texto.describe('propuesta, aceptada, rechazada o anulada.'),
        })
        .passthrough(),
      outputSchema: salidaConProblema(
        z.object({ items: z.array(ofertaProntoPagoDtoSchema) }),
      ),
      annotations: { readOnlyHint: true },
    },
    async (filtros) =>
      ejecutarConSalida(async () =>
        respuesta(
          z.array(ofertaProntoPagoDtoSchema),
          await pedir(
            `/pronto-pago/ofertas${query(ofertasProntoPagoQuerySchema.parse(filtros))}`,
          ),
        ),
      ),
  );

  server.registerTool(
    'crear_oferta_pronto_pago',
    {
      description:
        'Registra una oferta de pronto pago sobre un vencimiento de compra pendiente. La API toma el importe del vencimiento. No paga ni contabiliza.',
      inputSchema: z
        .object({
          vencimientoId: texto.describe(
            'UUID del vencimiento, como en el detalle de periodos_medios_pago.',
          ),
          ...descuento,
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(ofertaProntoPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const cuerpo = ofertaProntoPagoSchema.parse(datos);
        const k = claveValida.parse(clave) ?? randomUUID();
        return respuesta(
          ofertaProntoPagoDtoSchema,
          await pedir('/pronto-pago/ofertas', {
            method: 'POST',
            body: JSON.stringify(cuerpo),
            headers: { 'Idempotency-Key': k },
          }),
        );
      }),
  );

  server.registerTool(
    'decidir_oferta_pronto_pago',
    {
      description:
        'Acepta, rechaza o anula una oferta con la versión leída en el listado. No puede aceptarla quien la creó (403 SOD_CONFLICT). Aceptarla no ejecuta el pago ni genera el asiento.',
      inputSchema: z
        .object({
          ofertaId: texto.describe('UUID de la oferta.'),
          version: numero.describe('Versión vigente, entero positivo.'),
          estado: texto.describe('aceptada, rechazada o anulada.'),
          clave,
        })
        .passthrough(),
      outputSchema: salidaConProblema(ofertaProntoPagoDtoSchema),
      annotations: { readOnlyHint: false },
    },
    async ({ ofertaId, version, clave, ...datos }) =>
      ejecutarConSalida(async () => {
        const id = z.string().uuid().parse(ofertaId);
        const cuerpo = decisionOfertaSchema.parse(datos);
        const k = claveValida.parse(clave) ?? randomUUID();
        return respuesta(
          ofertaProntoPagoDtoSchema,
          await pedirVersionado(
            `/pronto-pago/ofertas/${id}`,
            {
              method: 'PATCH',
              body: JSON.stringify(cuerpo),
              headers: { 'Idempotency-Key': k },
            },
            async () => version,
            'la oferta de pronto pago',
          ),
        );
      }),
  );
}
