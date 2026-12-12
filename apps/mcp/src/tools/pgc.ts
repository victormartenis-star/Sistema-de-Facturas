import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  confirmarImportacionSchema,
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  mapeoCuentaSchema,
  periodo629Schema,
  plantillaPgc53Schema,
  type ConciliacionImportacionDto,
  type CuentaPgcDto,
  type Desglose629Dto,
  type DetalleImportacionDto,
  type MapeoCuentaDto,
  type PrevisualizacionImportacionDto,
  type ResumenImportacionDto,
  type VersionCuentaPgcDto,
} from '@erp/shared';
import { pedir, pedirVersionado, query } from '../api';
import { ejecutar } from '../comun';

const base = '/contabilidad';
const lectura = { readOnlyHint: true };
const escritura = { readOnlyHint: false, idempotentHint: true };
// Los valores de reserva son inválidos en el dominio. Así la validación dentro de
// ejecutar devuelve errorCode también cuando el cliente envía otro tipo JSON.
const texto = z.string().catch('');
const numero = z.number().catch(0);
const clave = texto
  .optional()
  .describe(
    'Reutiliza la misma clave para reintentar la misma petición durante 24 h.',
  );
const id = texto.describe('UUID de la entidad en la empresa actual.');
const uuid = z.string().uuid();
const version = numero.describe(
  'Versión entera positiva obtenida al consultar la entidad.',
);
const pagina = {
  desde: z
    .number()
    .catch(-1)
    .optional()
    .describe('Posición inicial, desde cero.'),
  limite: numero.optional().describe('Máximo de filas, de 1 a 100.'),
};

function paginar({ desde, limite }: { desde?: number; limite?: number }) {
  const inicio = z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .parse(desde ?? 0);
  const tamano = z
    .number()
    .int()
    .min(1)
    .max(100)
    .parse(limite ?? 50);
  return <T>(filas: T[]) => ({
    total: filas.length,
    desde: inicio,
    items: filas.slice(inicio, inicio + tamano),
  });
}

function mutacion(
  method: 'POST' | 'PUT' | 'PATCH',
  datos: unknown,
  key?: string,
): RequestInit {
  const k = z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[\x20-\x7e]+$/)
    .parse(key ?? randomUUID());
  return {
    method,
    headers: { 'Idempotency-Key': k },
    body: JSON.stringify(datos),
  };
}

function versionada(
  ruta: string,
  init: RequestInit,
  v: number,
  entidad: string,
) {
  const leida = z.number().int().positive().max(2147483647).parse(v);
  return pedirVersionado(ruta, init, async () => leida, entidad);
}

const entrada = {
  ejercicio: numero.describe('Ejercicio de 2024 a 2026.'),
  mes: numero.describe('Mes natural, de 1 a 12.'),
  filas: z
    .array(
      z.object({
        cuentaExterna: z.string(),
        debe: z.string(),
        haber: z.string(),
      }),
    )
    .catch([])
    .describe(
      'De 2 a 5.000 filas normalizadas. Importes en euros como texto con punto y dos decimales. Un lado positivo por fila.',
    ),
};

export function registrarPgc(server: McpServer) {
  server.registerTool(
    'catalogo_pgc',
    {
      description:
        'Consulta cuentas, atributos y versiones del plan contable. Filtra por código o nombre.',
      inputSchema: { buscar: z.string().optional(), ...pagina },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(async () => {
        const cortar = paginar(f);
        const q = z
          .string()
          .trim()
          .max(160)
          .parse(f.buscar ?? '')
          .toLowerCase();
        const cuentas = await pedir<CuentaPgcDto[]>(`${base}/pgc`);
        return cortar(
          cuentas.filter(
            (c) => c.code.startsWith(q) || c.name.toLowerCase().includes(q),
          ),
        );
      }),
  );

  server.registerTool(
    'inicializar_pgc',
    {
      description:
        'Completa el plan de la empresa con la plantilla normal o pymes. Conserva cuentas existentes.',
      inputSchema: { plantilla: texto.describe('normal o pymes'), clave },
      annotations: escritura,
    },
    async ({ plantilla, clave: k }) =>
      ejecutar(() =>
        pedir(
          `${base}/pgc/inicializar`,
          mutacion('POST', plantillaPgc53Schema.parse({ plantilla }), k),
        ),
      ),
  );

  server.registerTool(
    'actualizar_cuenta_pgc',
    {
      description:
        'Modifica atributos de una cuenta con fecha de efecto. Indica el umbral como texto en céntimos.',
      inputSchema: {
        id,
        version,
        clave,
        atributos: cuentaAtributos53Schema
          .innerType()
          .strict()
          .catch({ fechaEfecto: '' }),
      },
      annotations: escritura,
    },
    async (f) =>
      ejecutar(() =>
        versionada(
          `${base}/pgc/cuentas/${uuid.parse(f.id)}`,
          mutacion(
            'PATCH',
            cuentaAtributos53Schema.parse(f.atributos),
            f.clave,
          ),
          f.version,
          'plan de cuentas',
        ),
      ),
  );

  server.registerTool(
    'historial_cuenta_pgc',
    {
      description:
        'Versiones de atributos con sus fechas de efecto, de más reciente a más antigua.',
      inputSchema: { id, ...pagina },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(async () => {
        const cortar = paginar(f);
        return cortar(
          await pedir<VersionCuentaPgcDto[]>(
            `${base}/pgc/cuentas/${uuid.parse(f.id)}/historial`,
          ),
        );
      }),
  );

  server.registerTool(
    'desglose_629',
    {
      description:
        'Saldos mensuales 6291–6299 en céntimos y peso del debe de 6299 sobre el grupo 62 en puntos básicos. Clasificación provisional.',
      inputSchema: { ejercicio: numero, mes: numero },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(() =>
        pedir<Desglose629Dto>(
          `${base}/pgc/629${query(periodo629Schema.parse(f))}`,
        ),
      ),
  );

  server.registerTool(
    'listar_mapeos',
    {
      description:
        'Equivalencias manuales de subcuentas externas a cuentas imputables y sus versiones.',
      inputSchema: { ...pagina },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(async () => {
        const cortar = paginar(f);
        return cortar(await pedir<MapeoCuentaDto[]>(`${base}/mapeos`));
      }),
  );

  const mapeo = { cuentaExterna: texto, cuentaInterna: texto, clave };
  server.registerTool(
    'crear_mapeo',
    {
      description:
        'Guarda una equivalencia de cuenta externa para futuras importaciones.',
      inputSchema: mapeo,
      annotations: escritura,
    },
    async ({ clave: k, ...f }) =>
      ejecutar(() =>
        pedir(
          `${base}/mapeos`,
          mutacion('POST', mapeoCuentaSchema.parse(f), k),
        ),
      ),
  );

  server.registerTool(
    'actualizar_mapeo',
    {
      description:
        'Cambia una equivalencia por su UUID y la versión consultada.',
      inputSchema: { ...mapeo, id, version },
      annotations: escritura,
    },
    async ({ clave: k, id: ref, version: v, ...f }) =>
      ejecutar(() =>
        versionada(
          `${base}/mapeos/${uuid.parse(ref)}`,
          mutacion('PUT', mapeoCuentaSchema.parse(f), k),
          v,
          'mapeo',
        ),
      ),
  );

  server.registerTool(
    'previsualizar_importacion',
    {
      description:
        'Simula un mes sin escribir. Devuelve cuadre, huella SHA-256, cuentas pendientes y diferencias en céntimos.',
      inputSchema: entrada,
      annotations: lectura,
    },
    async (f) =>
      ejecutar(() =>
        pedir<PrevisualizacionImportacionDto>(`${base}/importaciones`, {
          method: 'POST',
          body: JSON.stringify(
            importacionHistoricaSchema.parse({ ...f, dryRun: true }),
          ),
        }),
      ),
  );

  server.registerTool(
    'preparar_importacion',
    {
      description:
        'Guarda un borrador mensual idempotente para revisión por otra persona. Aún no se genera asiento.',
      inputSchema: { ...entrada, clave },
      annotations: escritura,
    },
    async ({ clave: k, ...f }) =>
      ejecutar(() =>
        pedir<PrevisualizacionImportacionDto>(
          `${base}/importaciones`,
          mutacion(
            'POST',
            importacionHistoricaSchema.parse({ ...f, dryRun: false }),
            k,
          ),
        ),
      ),
  );

  server.registerTool(
    'listar_importaciones',
    {
      description:
        'Estado, versión y hash de las importaciones mensuales de 2024–2026 de la empresa.',
      inputSchema: {},
      annotations: lectura,
    },
    async () =>
      ejecutar(() => pedir<ResumenImportacionDto[]>(`${base}/importaciones`)),
  );

  server.registerTool(
    'estado_importacion',
    {
      description:
        'Revisa totales, destinos y filas de una importación. Conserva versión y huellaRevision para confirmar.',
      inputSchema: { id, ...pagina },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(async () => {
        const cortar = paginar(f);
        const { filas, ...detalle } = await pedir<DetalleImportacionDto>(
          `${base}/importaciones/${uuid.parse(f.id)}`,
        );
        return { ...detalle, ...cortar(filas) };
      }),
  );

  server.registerTool(
    'confirmar_importacion',
    {
      description:
        'Contabiliza un borrador revisado por una persona distinta de quien lo preparó. Requiere la huella de estado_importacion.',
      inputSchema: { id, version, clave, huellaRevision: texto },
      annotations: escritura,
    },
    async (f) =>
      ejecutar(() =>
        versionada(
          `${base}/importaciones/${uuid.parse(f.id)}/confirmar`,
          mutacion(
            'POST',
            confirmarImportacionSchema.parse({
              huellaRevision: f.huellaRevision,
            }),
            f.clave,
          ),
          f.version,
          'borrador',
        ),
      ),
  );

  server.registerTool(
    'conciliar_importacion',
    {
      description:
        'Compara los saldos mensuales con el origen. Diferencia en céntimos igual a ERP menos importación.',
      inputSchema: { id },
      annotations: lectura,
    },
    async (f) =>
      ejecutar(() =>
        pedir<ConciliacionImportacionDto>(
          `${base}/importaciones/${uuid.parse(f.id)}/conciliacion`,
        ),
      ),
  );
}
