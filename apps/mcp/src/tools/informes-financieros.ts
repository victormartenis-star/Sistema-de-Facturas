import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  balanceDtoSchema,
  flujosDtoSchema,
  informeAFechaQuerySchema,
  informePeriodoQuerySchema,
  patrimonioDtoSchema,
  sensibilidadDtoSchema,
} from '@erp/shared';
import { z } from 'zod';
import { ErrorApi, pedir, query } from '../api';
import { ejecutarConSalida, salidaConProblema } from '../comun';

// Igual que en analisis-financiero: los tipos erróneos llegan como valores no
// válidos al contrato estricto, que responde con su errorCode.
const texto = z.string().catch('').optional();
const aFecha = z
  .object({
    fecha: texto.describe('Obligatoria. Fecha de corte AAAA-MM-DD.'),
    obra: texto.describe('UUID de una obra accesible. Excluye centro.'),
    centro: texto.describe('UUID del centro de coste. Excluye obra.'),
  })
  .passthrough();
const periodo = z
  .object({
    desde: texto.describe('AAAA-MM-DD. Por defecto, el 1 de enero de `hasta`.'),
    hasta: texto.describe('Obligatoria. AAAA-MM-DD, del mismo ejercicio.'),
  })
  .passthrough();

const informes = [
  {
    nombre: 'balance_por_masas',
    ruta: 'balance',
    entrada: aFecha,
    contrato: informeAFechaQuerySchema,
    salida: balanceDtoSchema,
    descripcion:
      'Balance por masas a una fecha, comparado con el cierre anterior y con la misma fecha del año anterior.',
  },
  {
    nombre: 'cambios_patrimonio_neto',
    ruta: 'patrimonio',
    entrada: periodo,
    contrato: informePeriodoQuerySchema,
    salida: patrimonioDtoSchema,
    descripcion:
      'Cambios en el patrimonio neto entre dos fechas de un ejercicio, por componente y naturaleza.',
  },
  {
    nombre: 'flujos_efectivo_mensuales',
    ruta: 'flujos',
    entrada: periodo,
    contrato: informePeriodoQuerySchema,
    salida: flujosDtoSchema,
    descripcion:
      'Estado de flujos de efectivo indirecto, mes a mes, con el total del periodo en la última columna.',
  },
  {
    nombre: 'sensibilidad_resultado',
    ruta: 'sensibilidad',
    entrada: aFecha,
    contrato: informeAFechaQuerySchema,
    salida: sensibilidadDtoSchema,
    descripcion:
      'PyG acumulada, del año anterior, de los últimos doce meses y anualizada (una estimación, no un dato contable), con el valor de un punto de aprovisionamientos y el efecto de un ±1 % en ventas.',
  },
] as const;

export function registrarInformesFinancieros(server: McpServer) {
  for (const i of informes) {
    server.registerTool(
      i.nombre,
      {
        description: `${i.descripcion} Importes en céntimos y porcentajes en puntos básicos como texto; nulo significa sin datos, no cero. Lee los avisos antes de usar las cifras. Requiere lectura de administración.`,
        inputSchema: i.entrada,
        outputSchema: salidaConProblema(i.salida),
        annotations: { readOnlyHint: true },
      },
      async (filtros: Record<string, unknown>) =>
        ejecutarConSalida(async () => {
          const q = i.contrato.parse(filtros);
          const r = i.salida.safeParse(
            await pedir(`/analisis-financiero/${i.ruta}${query(q)}`),
          );
          if (!r.success)
            throw new ErrorApi(
              502,
              { errorCode: 'INVALID_API_RESPONSE' },
              'La API devolvió un informe no válido.',
            );
          return r.data;
        }),
    );
  }
}
