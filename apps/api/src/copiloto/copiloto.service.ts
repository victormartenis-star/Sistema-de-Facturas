import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import type {
  AjusteAuditoriaDto,
  AlertasCumplimientoDto,
  ConfirmacionSaldoDto,
  CuentasFormuladasDto,
  ExpedienteValorDto,
  InteresVinculadoDto,
  LibroContratosDto,
  PartesVinculadasDto,
  ResumenVinculadasDto,
  SituacionUmbralesDto,
  SolicitudAuditoriaDto,
  AlertaCompraDto,
  BancoPreciosDto,
  CarteraObrasDto,
  IndicadoresComprasDto,
  EconomiaObraDto,
  RentabilidadObrasDto,
  RiesgoObraDto,
  IndicadoresComercialDto,
  OportunidadDetalleDto,
  ComparativaPlanDto,
  IndicadoresPersonalDto,
  PlanDetalleDto,
  PlanesFinancierosDto,
  PlantillaMesDto,
  RequisitoClasificacionDto,
  RevisionContratoDto,
} from '@erp/shared';
import { DbService } from '../db/db.service';

const DEFAULT_MODEL =
  process.env.ANTHROPIC_MODEL ?? 'claude-haiku-4-5-20251001';
const API_BASE = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';
const MAX_TURNS = 8;

export interface CopilotoMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CopilotoResponseDto {
  answer: string;
  /** Herramientas invocadas durante el razonamiento (para transparencia). */
  toolsUsed: string[];
}

/** Eventos emitidos por `queryStream()`, uno por línea SSE. */
export type CopilotoStreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string }
  | { type: 'done'; toolsUsed: string[] }
  | { type: 'error'; message: string };

/** Herramientas disponibles para el copiloto (subset de las MCP). */
const TOOLS: Anthropic.Tool[] = [
  {
    name: 'resumen_empresa',
    description:
      'KPIs globales de la empresa: obras en curso, contratado, certificado, tesorería, pedidos y facturas.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'listar_obras',
    description:
      'Lista todas las obras de la empresa con su estado y datos económicos básicos.',
    input_schema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Texto a buscar en nombre o código',
        },
        status: {
          type: 'string',
          enum: [
            'oferta',
            'adjudicada',
            'en_curso',
            'pausada',
            'finalizada',
            'garantia',
            'cerrada',
          ],
          description: 'Filtrar por estado',
        },
      },
    },
  },
  {
    name: 'resumen_obra',
    description:
      'Ficha económica completa de una obra: contrato, certificaciones, % ejecutado, retención y desvío por fase.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'UUID de la obra' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'listar_certificaciones',
    description:
      'Lista certificaciones de una obra con importe de periodo y retención.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description: 'UUID de la obra (opcional)',
        },
      },
    },
  },
  {
    name: 'resumen_tesoreria',
    description:
      'Vencimientos de cobro y pago pendientes, con importes vencidos y cashflow próximo.',
    input_schema: {
      type: 'object',
      properties: {
        dias: {
          type: 'number',
          description: 'Horizonte en días (default 90)',
        },
      },
    },
  },
  {
    name: 'umbrales_legales',
    description:
      'Umbrales legales y alertas de cumplimiento de un ejercicio: si toca auditoría, gran empresa del IVA, pago fraccionado por base o cuentas abreviadas, si se prevé y cuándo. Sirve para «¿estamos obligados a auditar?» o «¿cuándo pasamos a gran empresa?». vigente indica si la consecuencia rige. Importes en céntimos y plantilla en centésimas de persona. Nulo es falta de dato, no un «no», y sinCatalogo son umbrales sin límites cargados: dilo y no supongas valores legales.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: {
          type: 'number',
          description: 'Ejercicio en el que se aplica el umbral',
        },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'calendario_societario',
    description:
      'Obligaciones societarias que vencen en un año (formulación, aprobación, depósito, legalización de libros…), con vencimiento, responsable, semáforo y evidencia.',
    input_schema: {
      type: 'object',
      properties: {
        anio: { type: 'number', description: 'Año en que vencen' },
      },
      required: ['anio'],
    },
  },
  {
    name: 'estado_cuentas_anuales',
    description:
      'Cuentas anuales de un ejercicio: ediciones con su estado (borrador, formulada, aprobada, depositada), qué impide formular, avisos y notas de la memoria sin escribir. Sirve para «¿están aprobadas las cuentas de 2025?» o «¿qué falta para formular?». Solo informa: formular, aprobar y depositar lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: { type: 'number', description: 'Ejercicio de las cuentas' },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'auditoria_externa',
    description:
      'Situación de la auditoría externa de un ejercicio: solicitudes del auditor con su vencimiento y estado, confirmaciones de saldo con sus diferencias y ajustes propuestos. Importes en céntimos. Nulo es falta de dato, no un cero.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: { type: 'number', description: 'Ejercicio auditado' },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'operaciones_vinculadas',
    description:
      'Operaciones con partes vinculadas de un ejercicio (socio único, administradores, sociedades del grupo): importes por persona y tipo, saldos de sus cuentas (positivo: nos deben), límites superados y avisos. Sirve para «¿hay que presentar el modelo 232?» o «¿cuánto nos debe el socio?». Importes en céntimos. El aviso sin_limites es que la empresa no ha cargado los límites: dilo y no supongas valores legales.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: { type: 'number', description: 'Ejercicio a consultar' },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'documentacion_vinculadas',
    description:
      'Documentación de las partes vinculadas en un ejercicio: expedientes de valor de mercado, intereses propuestos o contabilizados de sus cuentas corrientes y libro completo de contratos con el socio único. Importes en céntimos y tipos en puntos básicos. Solo informa: aprobar, contabilizar e inscribir lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: { type: 'number', description: 'Ejercicio a consultar' },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'rentabilidad_obra',
    description:
      'Margen de una obra al cierre de un mes: cascada (estudio, contratado, objetivo, real y fin de obra), producción ejecutada, certificada, facturada y cobrada, cartera pendiente, CPI/SPI, provisión por pérdidas y avisos. Sirve para «¿cómo va el margen de la obra?» o «¿qué le queda por ejecutar?». Importes en céntimos, márgenes en puntos básicos, CPI y SPI ×10 000. Los modificados aprobados no suman al contrato.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'UUID de la obra' },
        periodo: {
          type: 'string',
          description: 'Mes AAAA-MM; el actual si se omite',
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'cartera_y_riesgos_obras',
    description:
      'Vista de todas las obras: cartera pendiente y meses de cartera, margen a fin de obra por tipología y cliente, y avisos de riesgo abiertos o reconocidos. Sirve para preparar el comité mensual o «¿qué obras pierden dinero?». Importes en céntimos, márgenes en puntos básicos y mesesCartera en centésimas de mes (480 = 4,8 meses). La cartera es del mes pedido; los avisos (avisosHoy) son los vigentes hoy. Solo informa: reconocer avisos, congelar el comité o aprobar un cierre lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        periodo: {
          type: 'string',
          description: 'Mes AAAA-MM; el actual si se omite',
        },
      },
    },
  },
  {
    name: 'precio_de_mercado',
    description:
      'Precios del banco propio para un concepto: los adjudicados en comparativos y peticiones de ofertas y las altas manuales, con su mediana, mínimo y máximo si se da la unidad, y actualizados con una serie de índices si se da. Sirve para «¿a cuánto compramos el m3 de hormigón?» o «¿es caro este precio?». Importes en céntimos. Solo informa: dar de alta o anular precios lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Texto del concepto' },
        unidad: {
          type: 'string',
          description:
            'Unidad exacta (m3, m2, ud, h…); sin ella no hay referencia',
        },
        serie: {
          type: 'string',
          description: 'Serie de índices para llevar los precios a hoy',
        },
      },
      required: ['q'],
    },
  },
  {
    name: 'cuadro_compras',
    description:
      'Cuadro de compras de un mes y alertas de hoy: ahorro de contratación (presupuesto de coste menos lo adjudicado) por obra y en total, disciplina de ofertas (al menos 3 y la más barata, o excepción aprobada), concentración de proveedores a 12 meses con HHI y rappel devengado de los acuerdos marco; alertas de lotes sin justificar, precios fuera de mercado, proveedores no homologados y dependencia alta. Importes en céntimos; ahorro, cuotas y HHI en puntos básicos. Solo informa: aprobar excepciones, firmar acuerdos o cerrar el mes lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        periodo: {
          type: 'string',
          description: 'Mes AAAA-MM; el actual si se omite',
        },
      },
    },
  },
  {
    name: 'listar_pedidos',
    description: 'Lista pedidos de compra con estado, importe y proveedor.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description: 'Filtrar por obra (opcional)',
        },
        status: {
          type: 'string',
          enum: [
            'emitido',
            'servido_parcial',
            'servido',
            'facturado',
            'cerrado',
            'anulado',
          ],
        },
      },
    },
  },
  {
    name: 'listar_contactos',
    description: 'Lista proveedores y clientes con su estado de homologación.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['proveedor', 'cliente', 'ambos'] },
        search: { type: 'string' },
      },
    },
  },
  {
    name: 'crear_incidencia_prl',
    description:
      'Da de alta una incidencia de seguridad PRL en una obra (andamios, acopios, EPIs, señalización…). Solo crea — nunca la cierra ni la modifica.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'UUID de la obra' },
        fecha: { type: 'string', description: 'Fecha AAAA-MM-DD' },
        puntoInspeccion: {
          type: 'string',
          description: 'Qué se ha inspeccionado (ej: "Andamio fachada norte")',
        },
        descripcion: { type: 'string', description: 'Qué se ha encontrado' },
        gravedad: {
          type: 'string',
          enum: ['leve', 'grave', 'muy_grave'],
          description: 'Por defecto leve si no se indica',
        },
        responsableSubsanacion: {
          type: 'string',
          description: 'Quién debe subsanarlo (opcional)',
        },
        fechaLimiteSubsanacion: {
          type: 'string',
          description: 'Fecha límite AAAA-MM-DD (opcional)',
        },
      },
      required: ['projectId', 'fecha', 'puntoInspeccion', 'descripcion'],
    },
  },
  {
    name: 'crear_fichaje',
    description:
      'Registra un fichaje de entrada o salida de un trabajador en una obra. Solo crea el fichaje, no consulta ni modifica otros.',
    input_schema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'UUID de la obra' },
        workerName: { type: 'string', description: 'Nombre del trabajador' },
        type: {
          type: 'string',
          enum: ['entrada', 'salida'],
          description: 'Tipo de fichaje',
        },
        occurredAt: {
          type: 'string',
          description:
            'Fecha/hora ISO del fichaje; si no se indica, se usa el momento actual',
        },
      },
      required: ['projectId', 'workerName', 'type'],
    },
  },
  {
    name: 'marcar_notificacion_leida',
    description:
      'Marca una notificación de la bandeja de alertas como leída. Solo cambia su estado de lectura — no la elimina ni modifica su contenido.',
    input_schema: {
      type: 'object',
      properties: {
        notificationId: {
          type: 'string',
          description: 'UUID de la notificación',
        },
      },
      required: ['notificationId'],
    },
  },
  {
    name: 'revision_precios_contrato',
    description:
      'Revisión de precios de un contrato con el cliente: fórmula vigente, coeficiente Kt e importe revisado de cada certificación (calculado, facturado o anulado, y si es provisional por índices no definitivos) y certificaciones todavía sin revisión. Los totales calculado y facturado son solo del cliente (ingreso); lo trasladado a subcontratas (coste) va aparte. Importes en céntimos; Kt en millonésimas. Solo informa: crear o activar fórmulas, calcular y facturar revisiones lo hace una persona.',
    input_schema: {
      type: 'object',
      properties: {
        contratoId: {
          type: 'string',
          description: 'UUID del contrato de obra con el cliente',
        },
      },
      required: ['contratoId'],
    },
  },
  {
    name: 'requisito_clasificacion',
    description:
      'Antes de licitar una obra pública: si se exige clasificación de contratista, la categoría que pide la anualidad media y si la clasificación propia vigente la cubre. Sirve para «¿podemos presentarnos a esta licitación?». Importes en céntimos. Solo informa.',
    input_schema: {
      type: 'object',
      properties: {
        grupo: { type: 'string', description: 'Grupo de la A a la K' },
        subgrupo: { type: 'number', description: 'Subgrupo del 1 al 9' },
        valorEstimadoCentimos: {
          type: 'string',
          description: 'Valor estimado sin IVA en céntimos',
        },
        plazoMeses: {
          type: 'number',
          description: 'Plazo de ejecución en meses',
        },
      },
      required: ['grupo', 'subgrupo', 'valorEstimadoCentimos', 'plazoMeses'],
    },
  },
  {
    name: 'embudo_comercial',
    description:
      'Situación comercial de la empresa: oportunidades e importe por etapa del embudo, embudo ponderado por probabilidad, tasa de éxito (número e importe) por tipología, previsión de ventas por mes, margen ofertado frente al real de las obras adjudicadas y cartera contratada. Importes en céntimos (texto) y porcentajes en puntos básicos.',
    input_schema: {
      type: 'object',
      properties: {
        desde: {
          type: 'string',
          description: 'Ofertas decididas desde (AAAA-MM-DD), opcional',
        },
        hasta: {
          type: 'string',
          description: 'Ofertas decididas hasta (AAAA-MM-DD), opcional',
        },
      },
    },
  },
  {
    name: 'oportunidad_comercial',
    description:
      'Ficha de una oportunidad comercial: etapa, probabilidad, versiones de la oferta con coste, venta y margen, si falta la aprobación de margen, competidores y licitación. Importes en céntimos (texto) y márgenes en puntos básicos.',
    input_schema: {
      type: 'object',
      properties: {
        oportunidadId: {
          type: 'string',
          description: 'UUID de la oportunidad',
        },
      },
      required: ['oportunidadId'],
    },
  },
  {
    name: 'planes_financieros',
    description:
      'Planes financieros de la empresa (presupuestos y forecasts a 12–36 meses): escenario, estado (borrador, aprobado o sustituido) y resumen del último cálculo con ventas, EBITDA, resultado, caja final, caja mínima y meses de caja. Importes en céntimos (texto).',
    input_schema: {
      type: 'object',
      properties: {
        tipo: {
          type: 'string',
          description: 'presupuesto o forecast, opcional',
        },
      },
    },
  },
  {
    name: 'plan_financiero',
    description:
      'Un plan financiero: resumen del cálculo, escenarios pesimista y optimista, última reestimación y comparativa presupuesto/forecast/real con la desviación del real mes a mes y si hay una reestimación pendiente tras un cierre. Importes en céntimos (texto).',
    input_schema: {
      type: 'object',
      properties: {
        planId: { type: 'string', description: 'UUID del plan' },
      },
      required: ['planId'],
    },
  },
  {
    name: 'indicadores_personal',
    description:
      'Productividad del personal de un ejercicio (solo agregados, sin datos de ningún trabajador): FTE medio, coste, coste medio por FTE, ventas y resultado por FTE, Seguridad Social sobre sueldos, coste hora real, absentismo, horas imputadas a obra sobre pagadas, cuadre de las nóminas con el mayor y variación frente al año anterior. Importes en céntimos y FTE y ratios en puntos básicos (10.000 = 1 FTE o 100 %), como texto; nulo = sin dato.',
    input_schema: {
      type: 'object',
      properties: {
        ejercicio: { type: 'number', description: 'Año natural' },
      },
      required: ['ejercicio'],
    },
  },
  {
    name: 'plantilla_personal',
    description:
      'Plantilla propia de un mes en FTE (solo agregados): personas, altas, bajas y FTE por categoría, sexo, contrato y centro. FTE en puntos básicos (10.000 = 1 FTE).',
    input_schema: {
      type: 'object',
      properties: {
        periodo: { type: 'string', description: 'Mes AAAA-MM' },
      },
      required: ['periodo'],
    },
  },
  ...[
    [
      'deterioros',
      'Expedientes de deterioro y estado. Importes en céntimos como texto.',
    ],
    [
      'dudoso_cobro',
      'Dudoso cobro, pendientes y gestiones. Importes en céntimos como texto.',
    ],
    [
      'retenciones_obra',
      'Retenciones, antigüedad y previsión de liberación de las obras accesibles. Importes en céntimos como texto.',
    ],
    [
      'revision_activos',
      'Revisión trimestral de activos, alertas y estado de firma. Solo lectura.',
    ],
  ].map(([name, description]) => ({
    name: name!,
    description: description!,
    input_schema: {
      type: 'object' as const,
      properties:
        name === 'revision_activos'
          ? {
              trimestre: {
                type: 'string' as const,
                description: 'AAAA-T1..T4',
              },
            }
          : name === 'deterioros'
            ? {}
            : { fecha: { type: 'string' as const, description: 'AAAA-MM-DD' } },
      required: name === 'revision_activos' ? ['trimestre'] : [],
    },
  })),
  // Fase 42: flota y leasing (solo lectura).
  {
    name: 'leasing_flota',
    description:
      'Leasing vivo de los equipos a una fecha (corto y largo plazo) frente al mayor 1740/5240 e intereses 6623. Importes en céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'coste_hora_equipo',
    description:
      'Coste total de un equipo en un periodo (TCO + intereses del leasing), coste por hora y tarifa con margen para obras y ofertas. Céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        equipoId: { type: 'string' as const, description: 'UUID del equipo' },
        desde: { type: 'string' as const, description: 'AAAA-MM-DD' },
        hasta: { type: 'string' as const, description: 'AAAA-MM-DD' },
        margenPb: {
          type: 'number' as const,
          description: 'Margen en puntos básicos (1000 = 10 %)',
        },
      },
      required: ['equipoId', 'desde', 'hasta'],
    },
  },
  {
    name: 'prevision_revisiones',
    description:
      'Próxima revisión de cada plan de mantenimiento de un equipo por ritmo de uso y calendario.',
    input_schema: {
      type: 'object' as const,
      properties: {
        equipoId: { type: 'string' as const, description: 'UUID del equipo' },
      },
      required: ['equipoId'],
    },
  },
  {
    name: 'seguros_flota',
    description:
      'Equipos en servicio con sus pólizas de flota vigentes y los que no tienen ninguna.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  // Fase 70: riesgo de clientes y cobros (solo lectura).
  {
    name: 'riesgo_clientes',
    description:
      'Riesgo de crédito de todos los clientes: exposición total, vencido, límite, uso y scoring A–E. Importes en céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'riesgo_cliente',
    description:
      'Ficha de riesgo de un cliente: exposición, límite, scoring, vencimientos, cartas y seguro de crédito. Con importe simula una operación nueva frente a su límite. Céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        clienteId: { type: 'string' as const, description: 'UUID del cliente' },
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
        importe: {
          type: 'string' as const,
          description: 'Céntimos enteros de la operación a simular',
        },
      },
      required: ['clienteId'],
    },
  },
  {
    name: 'prevision_cobros',
    description:
      'Previsión de cobros por mes y cliente, ponderada por el historial de pago. Céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
        meses: { type: 'number' as const, description: 'De 1 a 12' },
      },
      required: [],
    },
  },
  {
    name: 'alertas_cobros',
    description:
      'Alertas de cobro: límite superado, revisión vencida, scoring que empeora y cobro esperado no producido.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'reclamaciones_cobro',
    description:
      'Reclamaciones de cobro ejecutadas con sus cartas, intereses de demora e indemnización.',
    input_schema: {
      type: 'object' as const,
      properties: {
        desde: { type: 'string' as const, description: 'AAAA-MM-DD' },
        hasta: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  // Fase 71: financiación bancaria (solo lectura).
  {
    name: 'pool_bancario',
    description:
      'Pool bancario por entidad: límite, dispuesto, disponible, corto y largo plazo, coste efectivo y cuadre con el mayor. Importes en céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'posicion_bancaria',
    description:
      'Detalle de una posición bancaria registrada; en un préstamo, su cuadro con corto y largo plazo.',
    input_schema: {
      type: 'object' as const,
      properties: {
        posicionId: {
          type: 'string' as const,
          description: 'UUID de la posición',
        },
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: ['posicionId'],
    },
  },
  {
    name: 'covenants_bancarios',
    description:
      'Covenants con los bancos: última prueba, holgura y meses sin evaluar. Umbral y valor en puntos básicos del cociente (30000 = 3,00 veces); en fondos_propios, en céntimos.',
    input_schema: {
      type: 'object' as const,
      properties: {},
      required: [],
    },
  },
  {
    name: 'proyeccion_covenants',
    description:
      'Covenants proyectados mes a mes con el plan financiero aprobado.',
    input_schema: {
      type: 'object' as const,
      properties: {},
      required: [],
    },
  },
  {
    name: 'conciliacion_cirbe',
    description:
      'Informes de la CIRBE importados; con informeId, su conciliación con el pool por entidad.',
    input_schema: {
      type: 'object' as const,
      properties: {
        informeId: {
          type: 'string' as const,
          description: 'UUID del informe',
        },
      },
      required: [],
    },
  },
  {
    name: 'excedentes_tesoreria',
    description:
      'Caja que excede del colchón, colocaciones vivas con su rendimiento y ofertas de pronto pago. Céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
        colchonCentimos: {
          type: 'string' as const,
          description: 'Céntimos enteros que se quieren conservar',
        },
      },
      required: [],
    },
  },
  {
    name: 'alertas_bancos',
    description:
      'Alertas bancarias: covenants en riesgo o sin evaluar, líneas que vencen en 90 días y CIRBE descuadrada.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  // Fase 72: riesgos, controles, seguros y continuidad (solo lectura).
  {
    name: 'mapa_riesgos',
    description:
      'Registro de riesgos con dueño, inherente y residual (1 a 25), controles, plan de acción y pólizas. El jefe de obra ve solo los de sus obras.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'ficha_riesgo',
    description:
      'Un riesgo con sus evaluaciones y las veces que se ha materializado.',
    input_schema: {
      type: 'object' as const,
      properties: {
        riesgoId: { type: 'string' as const, description: 'UUID del riesgo' },
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: ['riesgoId'],
    },
  },
  {
    name: 'alertas_riesgos',
    description:
      'Alertas de riesgos: obra sin el seguro exigido, póliza que vence en 30 días, control sin probar y riesgo alto sin plan.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'controles_internos',
    description:
      'Controles clave con su última prueba, plazo y situación, y la matriz de segregación de funciones.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'seguros_empresa',
    description:
      'Pólizas con coberturas, sumas, franquicias, prima pendiente y siniestros. Importes en céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: [],
    },
  },
  {
    name: 'seguros_obra',
    description:
      'Seguros que exige el contrato de una obra y si están cubiertos. Céntimos como texto.',
    input_schema: {
      type: 'object' as const,
      properties: {
        obraId: { type: 'string' as const, description: 'UUID de la obra' },
        fecha: { type: 'string' as const, description: 'AAAA-MM-DD' },
      },
      required: ['obraId'],
    },
  },
  {
    name: 'continuidad_negocio',
    description:
      'Dependencias críticas (proveedores, personas y sistemas) con su plan y próxima revisión.',
    input_schema: {
      type: 'object' as const,
      properties: {},
      required: [],
    },
  },
  {
    name: 'informe_riesgos',
    description:
      'Informes trimestrales de riesgos emitidos; con informeId, su contenido.',
    input_schema: {
      type: 'object' as const,
      properties: {
        informeId: { type: 'string' as const, description: 'UUID del informe' },
      },
      required: [],
    },
  },
];

@Injectable()
export class CopilotoService {
  private readonly logger = new Logger(CopilotoService.name);
  private client: Anthropic | null = null;

  constructor(private readonly dbs: DbService) {}

  get enabled(): boolean {
    return Boolean(process.env.ANTHROPIC_API_KEY);
  }

  private getClient(): Anthropic {
    if (!this.client) {
      this.client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    }
    return this.client;
  }

  /** Llama a la API interna usando el token JWT del usuario actual. */
  private async callApi(path: string, accessToken: string): Promise<unknown> {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`API ${path} → ${res.status}: ${text}`);
    }
    return res.json();
  }

  /**
   * Igual que `callApi` pero para las herramientas de escritura: usa el
   * mismo JWT del usuario que pregunta, así que nunca puede hacer más de lo
   * que ese usuario ya podría hacer a mano (mismo RBAC del endpoint real).
   */
  private async callApiMutate(
    path: string,
    method: 'POST' | 'PATCH',
    accessToken: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`API ${method} ${path} → ${res.status}: ${text}`);
    }
    if (res.status === 204) return { ok: true };
    return res.json();
  }

  private async executeTool(
    name: string,
    input: Record<string, unknown>,
    accessToken: string,
  ): Promise<unknown> {
    switch (name) {
      case 'resumen_empresa':
        return this.callApi('/dashboard/resumen', accessToken);

      case 'listar_obras': {
        const params = new URLSearchParams();
        if (input.search) params.set('search', String(input.search));
        if (input.status) params.set('status', String(input.status));
        const qs = params.toString();
        return this.callApi(`/projects${qs ? `?${qs}` : ''}`, accessToken);
      }

      case 'resumen_obra': {
        const id = String(input.projectId);
        const [obra, certs, desvio] = await Promise.all([
          this.callApi(`/projects/${id}`, accessToken),
          this.callApi(`/certifications?projectId=${id}`, accessToken),
          this.callApi(`/projects/${id}/desvio`, accessToken),
        ]);
        return { obra, certs, desvio };
      }

      case 'listar_certificaciones': {
        const qs = input.projectId ? `?projectId=${input.projectId}` : '';
        return this.callApi(`/certifications${qs}`, accessToken);
      }

      case 'resumen_tesoreria': {
        const dias = Number(input.dias ?? 90);
        const from = new Date().toISOString().slice(0, 10);
        const to = new Date(Date.now() + dias * 86400_000)
          .toISOString()
          .slice(0, 10);
        const [milestones, cashflow] = await Promise.all([
          this.callApi(
            `/treasury/milestones?status=previsto&from=${from}&to=${to}`,
            accessToken,
          ),
          this.callApi(
            `/treasury/cashflow?groupBy=mes&from=${from}&to=${to}`,
            accessToken,
          ),
        ]);
        return { milestones, cashflow };
      }

      case 'listar_pedidos': {
        const params = new URLSearchParams();
        if (input.projectId) params.set('projectId', String(input.projectId));
        if (input.status) params.set('status', String(input.status));
        const qs = params.toString();
        return this.callApi(
          `/purchase-orders${qs ? `?${qs}` : ''}`,
          accessToken,
        );
      }

      case 'listar_contactos': {
        const params = new URLSearchParams();
        if (input.kind) params.set('kind', String(input.kind));
        if (input.search) params.set('search', String(input.search));
        const qs = params.toString();
        return this.callApi(`/contacts${qs ? `?${qs}` : ''}`, accessToken);
      }

      case 'crear_incidencia_prl': {
        return this.callApiMutate('/incidencias-prl', 'POST', accessToken, {
          projectId: input.projectId,
          fecha: input.fecha,
          puntoInspeccion: input.puntoInspeccion,
          descripcion: input.descripcion,
          gravedad: input.gravedad ?? 'leve',
          responsableSubsanacion: input.responsableSubsanacion ?? null,
          fechaLimiteSubsanacion: input.fechaLimiteSubsanacion ?? null,
        });
      }

      case 'crear_fichaje': {
        return this.callApiMutate('/fichajes', 'POST', accessToken, {
          projectId: input.projectId,
          workerName: input.workerName,
          type: input.type,
          occurredAt: input.occurredAt ?? new Date().toISOString(),
        });
      }

      case 'marcar_notificacion_leida': {
        await this.callApiMutate(
          `/alerts/notifications/${input.notificationId}/leer`,
          'PATCH',
          accessToken,
        );
        return { ok: true };
      }

      case 'umbrales_legales': {
        const qs = new URLSearchParams({ ejercicio: String(input.ejercicio) });
        const [situacion, avisos] = (await Promise.all([
          this.callApi(`/cumplimiento/umbrales?${qs}`, accessToken),
          this.callApi(`/cumplimiento/umbrales/alertas?${qs}`, accessToken),
        ])) as [SituacionUmbralesDto, AlertasCumplimientoDto];
        // Las cifras que deciden ya van en cada umbral.
        const { ejercicio, fecha, umbrales, sinCatalogo } = situacion;
        return {
          ejercicio,
          fecha,
          umbrales,
          sinCatalogo,
          alertas: avisos.alertas,
        };
      }

      case 'calendario_societario': {
        const qs = new URLSearchParams({ anio: String(input.anio) });
        return this.callApi(`/cumplimiento/calendario?${qs}`, accessToken);
      }

      case 'estado_cuentas_anuales': {
        const c = (await this.callApi(
          `/cuentas-anuales/${encodeURIComponent(String(input.ejercicio))}`,
          accessToken,
        )) as CuentasFormuladasDto;
        // Sin los estados ni los textos: ocupan mucho y están en la pantalla.
        return {
          ejercicio: c.ejercicio,
          modeloPropuesto: c.modeloPropuesto,
          ediciones: c.ediciones.map((e) => ({
            edicion: e.edicion,
            modelo: e.modelo,
            estado: e.estado,
            formulada: e.formulacion?.fecha ?? null,
            aprobada: e.aprobacion?.fecha ?? null,
            depositada: e.deposito?.fecha ?? null,
          })),
          vigente: c.formulada?.vigente ?? null,
          borrador: c.borrador && {
            impedimentos: c.borrador.impedimentos,
            avisos: c.borrador.avisos,
            notasSinTexto: c.borrador.notas
              .filter((n) => !n.texto.trim())
              .map((n) => n.titulo),
          },
        };
      }

      case 'auditoria_externa': {
        const qs = new URLSearchParams({ ejercicio: String(input.ejercicio) });
        const pedir = (que: string) =>
          this.callApi(`/auditoria-externa/${que}?${qs}`, accessToken);
        const [s, c, a] = (await Promise.all([
          pedir('solicitudes'),
          pedir('confirmaciones'),
          pedir('ajustes'),
        ])) as [
          { solicitudes: SolicitudAuditoriaDto[] },
          { confirmaciones: ConfirmacionSaldoDto[] },
          { ajustes: AjusteAuditoriaDto[] },
        ];
        return {
          ejercicio: input.ejercicio,
          solicitudes: s.solicitudes.map((x) => ({
            tipo: x.tipo,
            descripcion: x.descripcion,
            vencimiento: x.vencimiento,
            estado: x.estado,
          })),
          confirmaciones: c.confirmaciones.map((x) => ({
            tipo: x.tipo,
            destinatario: x.destinatario,
            estado: x.estado,
            librosCentimos: x.librosCentimos,
            confirmadoCentimos: x.confirmadoCentimos,
            sinExplicarCentimos: x.diferencia?.sinExplicarCentimos ?? null,
          })),
          ajustes: a.ajustes.map((x) => ({
            tipo: x.tipo,
            referencia: x.referencia,
            descripcion: x.descripcion,
            efectoResultadoCentimos: x.efectoResultadoCentimos,
            estado: x.estado,
          })),
        };
      }

      case 'operaciones_vinculadas': {
        const qs = new URLSearchParams({ ejercicio: String(input.ejercicio) });
        const r = (await this.callApi(
          `/vinculadas/resumen?${qs}`,
          accessToken,
        )) as ResumenVinculadasDto;
        // El modelo habla de personas, no de identificadores.
        const nombres = new Map(r.partes.map((p) => [p.id, p.nombre]));
        const nombre = (id?: string | null) => (id && nombres.get(id)) || null;
        return {
          ejercicio: r.ejercicio,
          corte: r.corte,
          partes: r.partes.map((p) => ({
            nombre: p.nombre,
            tipo: p.tipo,
            operaciones: p.operaciones,
            totalCentimos: p.totalCentimos,
          })),
          saldos: r.saldos.map((x) => ({
            cuenta: x.cuenta,
            parte: nombre(x.parteId),
            saldoCentimos: x.saldoCentimos,
          })),
          limites: r.limites.map((l) => ({
            finalidad: l.finalidad,
            ambito: l.ambito,
            limiteCentimos: l.limiteCentimos,
            baseLegal: l.baseLegal,
          })),
          avisos: r.avisos.map(({ parteId, contratoId: _id, ...a }) => ({
            ...a,
            parte: nombre(parteId),
          })),
        };
      }

      case 'documentacion_vinculadas': {
        const qs = new URLSearchParams({ ejercicio: String(input.ejercicio) });
        const pedir = (que: string) =>
          this.callApi(`/vinculadas/${que}`, accessToken);
        const [p, e, i, l] = (await Promise.all([
          pedir('partes'),
          pedir(`expedientes?${qs}`),
          pedir(`intereses?${qs}`),
          pedir('libro-contratos'),
        ])) as [
          PartesVinculadasDto,
          { expedientes: ExpedienteValorDto[] },
          { intereses: InteresVinculadoDto[] },
          LibroContratosDto,
        ];
        const nombres = new Map(p.partes.map((x) => [x.id, x.nombre]));
        return {
          ejercicio: input.ejercicio,
          expedientes: e.expedientes.map((x) => ({
            parte: nombres.get(x.parteId) ?? null,
            tipo: x.tipo,
            metodo: x.metodo,
            estado: x.estado,
          })),
          intereses: i.intereses.map((x) => ({
            cuenta: x.cuenta,
            desde: x.desde,
            hasta: x.hasta,
            tipoPb: x.tipoPb,
            aFavorCentimos: x.aFavorCentimos,
            enContraCentimos: x.enContraCentimos,
            retencionCentimos: x.retencionCentimos,
            estado: x.estado,
          })),
          contratosSocioUnico: l.contratos.map((x) => ({
            numero: x.numero,
            fecha: x.fecha,
            objeto: x.objeto,
            importeCentimos: x.importeCentimos,
            estado: x.estado,
          })),
          decisionesSocioUnico: l.decisiones.map((x) => ({
            descripcion: x.descripcion,
            vencimiento: x.vencimiento,
            estado: x.estado,
          })),
        };
      }

      case 'rentabilidad_obra': {
        const qs = input.periodo
          ? `?${new URLSearchParams({ periodo: String(input.periodo) })}`
          : '';
        const f = (await this.callApi(
          `/obras/${encodeURIComponent(String(input.projectId))}/economia${qs}`,
          accessToken,
        )) as EconomiaObraDto;
        // Sin las curvas mes a mes: el modelo necesita el último punto.
        return {
          obra: {
            codigo: f.obra.codigo,
            nombre: f.obra.nombre,
            estado: f.obra.estado,
          },
          periodo: f.periodo,
          corte: f.corte,
          tipologia: f.perfil?.tipologia ?? null,
          magnitudes: f.magnitudes,
          cascada: f.cascada,
          margenFinObra: f.margenFinObra,
          cartera: {
            pendiente: f.cartera.pendiente,
            margenPendiente: f.cartera.margenPendiente,
          },
          produccionDoceMeses: f.produccionDoceMeses,
          evm: f.evm,
          provision: f.provision,
          avisos: f.avisos,
          modificadosAprobados: f.modificadosAprobados,
          notas: f.notas,
        };
      }

      case 'cartera_y_riesgos_obras': {
        const qs = input.periodo
          ? `?${new URLSearchParams({ periodo: String(input.periodo) })}`
          : '';
        const [c, r, avisos] = (await Promise.all([
          this.callApi(`/obras/economia/cartera${qs}`, accessToken),
          this.callApi(`/obras/economia/rentabilidad${qs}`, accessToken),
          this.callApi('/obras/economia/riesgos', accessToken),
        ])) as [CarteraObrasDto, RentabilidadObrasDto, RiesgoObraDto[]];
        return {
          periodo: c.periodo,
          corte: c.corte,
          total: { ...c.total, calendario: undefined },
          obras: c.obras.map((o) => ({
            codigo: o.obra.codigo,
            nombre: o.obra.nombre,
            contrato: o.contrato,
            cartera: o.cartera.pendiente,
            margenFinObra: o.margenFinObra,
          })),
          porTipologia: r.porTipologia,
          porCliente: r.porCliente.map(({ clave: _c, ...g }) => g),
          avisosHoy: avisos
            .filter((a) => a.estado !== 'resuelta')
            .map((a) => ({
              obra: a.codigo,
              tipo: a.tipo,
              severidad: a.severidad,
              estado: a.estado,
              valor: a.valor,
              umbral: a.umbral,
            })),
        };
      }

      case 'precio_de_mercado': {
        const p: Record<string, string> = { q: String(input.q ?? '') };
        if (input.unidad) p.unidad = String(input.unidad);
        if (input.serie) p.serie = String(input.serie);
        const b = (await this.callApi(
          `/compras/banco-precios?${new URLSearchParams(p)}`,
          accessToken,
        )) as BancoPreciosDto;
        return {
          referencia: b.referencia,
          serie: b.serie,
          sinIndice: b.sinIndice,
          precios: b.items.length,
          recortado: b.recortado,
          // Los 20 más recientes bastan para citar ejemplos.
          ultimos: b.items.slice(0, 20).map((i) => ({
            concepto: i.concepto,
            unidad: i.unidad,
            fecha: i.fecha,
            origen: i.origen,
            precio: i.precioCentimos,
            actualizado: i.precioActualizadoCentimos,
            proveedor: i.proveedor?.nombre ?? null,
            obra: i.obra?.codigo ?? null,
          })),
        };
      }

      case 'cuadro_compras': {
        const qs = input.periodo
          ? `?${new URLSearchParams({ periodo: String(input.periodo) })}`
          : '';
        const [k, alertas] = (await Promise.all([
          this.callApi(`/compras/indicadores${qs}`, accessToken),
          this.callApi('/compras/alertas', accessToken),
        ])) as [IndicadoresComprasDto, AlertaCompraDto[]];
        return {
          periodo: k.periodo,
          cerrado: k.cerrado,
          ahorro: k.ahorro,
          porObra: k.porObra,
          disciplina: k.disciplina,
          lotesSinJustificar: k.lotes
            .filter((l) => l.disciplina.sinJustificar.length)
            .map((l) => ({
              obra: l.codigoObra,
              titulo: l.titulo,
              ofertas: l.disciplina.numeroOfertas,
              incumple: l.disciplina.sinJustificar,
            })),
          concentracion: {
            totalCents: k.concentracion.totalCents,
            hhi: k.concentracion.hhi,
            top10Pb: k.concentracion.top10Pb,
            top: k.concentracion.top.map(({ contactId: _c, ...t }) => t),
          },
          acuerdos: k.acuerdos,
          alertasHoy: alertas,
        };
      }

      case 'revision_precios_contrato': {
        const r = (await this.callApi(
          `/contratos/${encodeURIComponent(String(input.contratoId ?? ''))}/revision-precios`,
          accessToken,
        )) as RevisionContratoDto;
        const vivas = r.revisiones.filter((v) => v.status !== 'anulada');
        // Lo del cliente es ingreso; lo trasladado a subcontratas, coste.
        const suma = (filtro: (v: (typeof vivas)[number]) => boolean) =>
          vivas
            .filter(filtro)
            .reduce((t, v) => t + BigInt(v.amountCents), 0n)
            .toString();
        const cliente = (estado: string) => (v: (typeof vivas)[number]) =>
          v.certificationId !== null && v.status === estado;
        const vigente = r.formulas.find(
          (f) => f.status === 'vigente' && f.contratoSubcontrataId === null,
        );
        return {
          formula: vigente
            ? {
                referencia: vigente.reference,
                tipo: vigente.kind,
                periodoBase: vigente.basePeriod,
                decimalesKt: vigente.ktDecimals,
                traslados: r.formulas.filter(
                  (f) =>
                    f.parentFormulaId === vigente.id && f.status !== 'anulada',
                ).length,
              }
            : null,
          borradores: r.formulas.filter((f) => f.status === 'borrador').length,
          calculadoCents: suma(cliente('calculada')),
          facturadoCents: suma(cliente('facturada')),
          trasladadoSubcontratasCents: suma(
            (v) => v.certSubcontrataId !== null,
          ),
          provisionales: vivas.filter((v) => v.provisional).length,
          revisiones: vivas.map((v) => ({
            periodo: v.period,
            ktMicro: v.ktMicro,
            importe: v.amountCents,
            aplica: v.applies,
            motivo: v.reason,
            estado: v.status,
            provisional: v.provisional,
            subcontrata: v.certSubcontrataId !== null,
          })),
          sinRevisar: r.pendientes.map((c) => ({
            seq: c.seq,
            fecha: c.certDate,
          })),
        };
      }

      case 'requisito_clasificacion': {
        const p = new URLSearchParams({
          grupo: String(input.grupo ?? ''),
          subgrupo: String(input.subgrupo ?? ''),
          valorEstimadoCentimos: String(input.valorEstimadoCentimos ?? ''),
          plazoMeses: String(input.plazoMeses ?? ''),
        });
        return (await this.callApi(
          `/clasificacion-contratista/requisito?${p}`,
          accessToken,
        )) as RequisitoClasificacionDto;
      }

      case 'embudo_comercial': {
        const p = new URLSearchParams();
        if (input.desde) p.set('desde', String(input.desde));
        if (input.hasta) p.set('hasta', String(input.hasta));
        const q = p.size ? `?${p}` : '';
        const r = (await this.callApi(
          `/comercial/indicadores${q}`,
          accessToken,
        )) as IndicadoresComercialDto;
        return {
          embudo: r.embudo,
          embudoPonderadoCents: r.embudoPonderadoCentimos,
          tasaExito: {
            total: r.tasaExito.total,
            porTipologia: r.tasaExito.porTipologia,
          },
          estudiosEnCurso: r.cargaEstudios.borradores,
          prevision: r.prevision.meses
            .filter((m) => m.oportunidades > 0)
            .map((m) => ({
              periodo: m.periodo,
              ponderado: m.ponderadoCentimos,
            })),
          decisionesVencidas: r.prevision.vencidas.oportunidades,
          margenOfertadoVsReal: r.margenOfertadoVsReal.total,
          carteraContratada: r.carteraContratada,
        };
      }

      case 'oportunidad_comercial': {
        const r = (await this.callApi(
          `/comercial/oportunidades/${encodeURIComponent(String(input.oportunidadId ?? ''))}`,
          accessToken,
        )) as OportunidadDetalleDto;
        return {
          codigo: r.code,
          titulo: r.title,
          cliente: r.clienteNombre,
          etapa: r.stage,
          probabilidadPb: r.probabilityBps,
          fechaDecision: r.decisionDate,
          margenMinimoPb: r.margenMinimoPb,
          licitacion: r.licitacion
            ? {
                expediente: r.licitacion.reference,
                limite: r.licitacion.deadline,
              }
            : null,
          ofertas: r.ofertas.map((o) => ({
            version: o.number,
            estado: o.status,
            costeCents: o.costCents,
            ventaCents: o.saleCents,
            margenPb: o.marginBps,
            lineasSinCoste: o.unpricedLines,
            faltaAprobacionMargen: o.requiereAprobacionMargen,
            competidores: o.competidores.map((c) => ({
              nombre: c.name,
              importe: c.amountCents,
              ganador: c.winner,
            })),
          })),
          motivoCierre: r.closeReason,
          ganador: r.winnerName,
        };
      }

      case 'planes_financieros': {
        const tipo =
          input.tipo === 'presupuesto' || input.tipo === 'forecast'
            ? `?tipo=${input.tipo}`
            : '';
        const r = (await this.callApi(
          `/plan-financiero${tipo}`,
          accessToken,
        )) as PlanesFinancierosDto;
        return r.map((p) => ({
          id: p.id,
          codigo: p.code,
          nombre: p.name,
          tipo: p.kind,
          escenario: p.scenario,
          estado: p.status,
          inicio: p.startMonth,
          meses: p.months,
          resumen: p.resumen && {
            ventas: p.resumen.ventas,
            ebitda: p.resumen.ebitda,
            resultado: p.resumen.resultado,
            cajaFinal: p.resumen.cajaFinal,
            cajaMinima: p.resumen.cajaMinima,
            mesesDeCaja: p.resumen.mesesDeCaja,
          },
        }));
      }

      case 'plan_financiero': {
        const id = encodeURIComponent(String(input.planId ?? ''));
        const d = (await this.callApi(
          `/plan-financiero/${id}`,
          accessToken,
        )) as PlanDetalleDto;
        const c = d.calculo
          ? ((await this.callApi(
              `/plan-financiero/${id}/comparativa`,
              accessToken,
            )) as ComparativaPlanDto)
          : null;
        return {
          codigo: d.plan.code,
          nombre: d.plan.name,
          tipo: d.plan.kind,
          escenario: d.plan.scenario,
          estado: d.plan.status,
          inicio: d.plan.startMonth,
          meses: d.plan.months,
          resumen: d.calculo?.resumen ?? null,
          calculoAlDia: d.calculo?.actualizado ?? false,
          escenarios: d.escenarios.map((e) => ({
            escenario: e.escenario,
            codigo: e.codigo,
            resultado: e.resumen?.resultado ?? null,
            cajaMinima: e.resumen?.cajaMinima ?? null,
            mesesDeCaja: e.resumen?.mesesDeCaja ?? null,
          })),
          ultimaReestimacion: d.ultimaReestimacion
            ? {
                cierre: d.ultimaReestimacion.cierre,
                resultado: d.ultimaReestimacion.resumen.resultado,
                cajaFinal: d.ultimaReestimacion.resumen.cajaFinal,
              }
            : null,
          comparativa: c && {
            ultimoMesCerrado: c.ultimoMesCerrado,
            reestimacionPendiente: c.reestimacionPendiente,
            totales: c.totales,
            desviacionReal: c.meses
              .filter((m) => m.desviacionReal)
              .map((m) => ({ periodo: m.periodo, ...m.desviacionReal })),
          },
        };
      }

      // Datos personales (RGPD): el copiloto solo maneja agregados, también
      // con administración; el detalle por trabajador no sale hacia el modelo.
      case 'indicadores_personal': {
        const r = (await this.callApi(
          `/personal/indicadores?ejercicio=${encodeURIComponent(String(input.ejercicio ?? ''))}`,
          accessToken,
        )) as IndicadoresPersonalDto;
        return {
          ejercicio: r.ejercicio,
          anual: r.anual,
          anterior: r.anterior,
          variacion: r.variacion,
          meses: r.meses.filter((m) => m.plantillaCalculada || m.nominas),
        };
      }

      case 'plantilla_personal': {
        const { trabajadores: _detalle, ...agregados } = (await this.callApi(
          `/personal/plantilla?periodo=${encodeURIComponent(String(input.periodo ?? ''))}`,
          accessToken,
        )) as PlantillaMesDto;
        return agregados;
      }

      case 'deterioros':
        return this.callApi('/deterioros', accessToken);
      case 'dudoso_cobro':
      case 'retenciones_obra': {
        const ruta =
          name === 'dudoso_cobro' ? '/dudoso-cobro' : '/retenciones-obra';
        return this.callApi(
          `${ruta}${input.fecha ? `?fecha=${encodeURIComponent(String(input.fecha))}` : ''}`,
          accessToken,
        );
      }
      case 'revision_activos':
        return this.callApi(
          `/deterioros/revision?trimestre=${encodeURIComponent(String(input.trimestre ?? ''))}`,
          accessToken,
        );
      case 'leasing_flota':
      case 'seguros_flota': {
        const ruta =
          name === 'leasing_flota' ? '/leasing/resumen' : '/flota/seguros';
        return this.callApi(
          `${ruta}${input.fecha ? `?fecha=${encodeURIComponent(String(input.fecha))}` : ''}`,
          accessToken,
        );
      }
      case 'coste_hora_equipo':
      case 'prevision_revisiones': {
        const equipoId = String(input.equipoId ?? '');
        if (
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            equipoId,
          )
        )
          return { error: 'equipoId debe ser un UUID' };
        if (name === 'prevision_revisiones')
          return this.callApi(
            `/flota/equipos/${equipoId}/prevision`,
            accessToken,
          );
        const q = new URLSearchParams({
          desde: String(input.desde ?? ''),
          hasta: String(input.hasta ?? ''),
          ...(input.margenPb !== undefined
            ? { margenPb: String(input.margenPb) }
            : {}),
        });
        return this.callApi(
          `/flota/equipos/${equipoId}/coste-total?${q.toString()}`,
          accessToken,
        );
      }
      case 'mapa_riesgos':
      case 'ficha_riesgo':
      case 'alertas_riesgos':
      case 'controles_internos':
      case 'seguros_empresa':
      case 'seguros_obra':
      case 'continuidad_negocio':
      case 'informe_riesgos': {
        const campo = {
          ficha_riesgo: 'riesgoId',
          seguros_obra: 'obraId',
          informe_riesgos: 'informeId',
        }[name as string];
        const id = String((campo && input[campo]) ?? '');
        if (
          (id || name === 'ficha_riesgo' || name === 'seguros_obra') &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          )
        )
          return { error: `${campo} debe ser un UUID` };
        const ruta = {
          mapa_riesgos: '/riesgos',
          ficha_riesgo: `/riesgos/${id}`,
          alertas_riesgos: '/riesgos/alertas',
          controles_internos: '/controles',
          seguros_empresa: '/seguros',
          seguros_obra: `/obras/${id}/seguros`,
          continuidad_negocio: '/continuidad',
          informe_riesgos: `/riesgos/informes${id && `/${id}`}`,
        }[name];
        const conFecha =
          name !== 'continuidad_negocio' && name !== 'informe_riesgos';
        const fecha = conFecha && input.fecha ? String(input.fecha) : '';
        return this.callApi(
          `${ruta}${fecha && `?${new URLSearchParams({ fecha })}`}`,
          accessToken,
        );
      }
      case 'pool_bancario':
      case 'posicion_bancaria':
      case 'covenants_bancarios':
      case 'proyeccion_covenants':
      case 'conciliacion_cirbe':
      case 'excedentes_tesoreria':
      case 'alertas_bancos': {
        const campo = {
          posicion_bancaria: 'posicionId',
          conciliacion_cirbe: 'informeId',
        }[name as string];
        const id = String((campo && input[campo]) ?? '');
        if (
          (id || name === 'posicion_bancaria') &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          )
        )
          return { error: `${campo} debe ser un UUID` };
        const [ruta, filtros] = {
          pool_bancario: ['/bancos/pool', ['fecha']],
          posicion_bancaria: [`/bancos/posiciones/${id}`, ['fecha']],
          covenants_bancarios: ['/bancos/covenants', []],
          proyeccion_covenants: ['/bancos/covenants/proyeccion', []],
          conciliacion_cirbe: [`/bancos/cirbe${id && `/${id}`}`, []],
          excedentes_tesoreria: [
            '/bancos/excedentes',
            ['fecha', 'colchonCentimos'],
          ],
          alertas_bancos: ['/bancos/alertas', ['fecha']],
        }[name] as [string, string[]];
        const q = new URLSearchParams(
          filtros
            .filter((f) => input[f] !== undefined && input[f] !== '')
            .map((f) => [f, String(input[f])]),
        ).toString();
        return this.callApi(`${ruta}${q ? `?${q}` : ''}`, accessToken);
      }
      case 'riesgo_clientes':
      case 'riesgo_cliente':
      case 'prevision_cobros':
      case 'alertas_cobros':
      case 'reclamaciones_cobro': {
        const clienteId = String(input.clienteId ?? '');
        if (
          name === 'riesgo_cliente' &&
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            clienteId,
          )
        )
          return { error: 'clienteId debe ser un UUID' };
        const [ruta, filtros] = {
          riesgo_clientes: ['/clientes/riesgo', ['fecha']],
          riesgo_cliente: [
            `/clientes/${clienteId}/riesgo`,
            ['fecha', 'importe'],
          ],
          prevision_cobros: ['/cobros/prevision', ['fecha', 'meses']],
          alertas_cobros: ['/cobros/alertas', ['fecha']],
          reclamaciones_cobro: ['/cobros/reclamaciones', ['desde', 'hasta']],
        }[name] as [string, string[]];
        const q = new URLSearchParams(
          filtros
            .filter((f) => input[f] !== undefined && input[f] !== '')
            .map((f) => [f, String(input[f])]),
        ).toString();
        return this.callApi(`${ruta}${q ? `?${q}` : ''}`, accessToken);
      }
      default:
        return { error: `Herramienta desconocida: ${name}` };
    }
  }

  private buildSystemPrompt(): string {
    return `Eres el copiloto inteligente del ERP Dintel, un sistema de gestión para empresas de construcción española.

Tu objetivo es responder preguntas sobre el estado económico y operativo de la empresa usando las herramientas disponibles. Reglas:
- Responde siempre en español, de forma concisa y directa.
- Los importes en euros con separador de miles (ej: 1.250.000 €).
- Los porcentajes con 1 decimal (ej: 73,4 %).
- Las fechas en formato DD/MM/AAAA.
- Si no tienes suficiente información, usa las herramientas para obtenerla antes de responder.
- Cuando consultes una obra específica por nombre, primero usa listar_obras para encontrar su UUID.
- Sé preciso con los números; no redondees a menos que el usuario lo pida.
- Si algo no está disponible en los datos, dilo claramente en lugar de inventar.
- Además de consultar, puedes crear incidencias PRL, fichajes y marcar notificaciones como leídas. Son las únicas escrituras que puedes hacer: nunca apruebes, pagues, anules ni borres nada, aunque el usuario lo pida — explica que esa acción hay que hacerla desde la aplicación.
- Antes de crear algo, confirma con el usuario los datos que vas a usar si no los ha dado todos explícitamente (obra, fecha, descripción…) — no rellenes campos importantes por tu cuenta.
- Después de ejecutar una herramienta de escritura, confirma siempre en tu respuesta qué se ha creado o modificado de verdad (aunque el resultado sea obvio) — nunca una escritura silenciosa que no quede reflejada en lo que le dices al usuario.`;
  }

  async query(
    question: string,
    history: CopilotoMessage[],
    accessToken: string,
  ): Promise<CopilotoResponseDto> {
    if (!this.enabled) {
      return {
        answer:
          'El copiloto no está disponible: configura `ANTHROPIC_API_KEY` en el fichero `.env` de la API.',
        toolsUsed: [],
      };
    }

    const client = this.getClient();
    const toolsUsed: string[] = [];
    const systemPrompt = this.buildSystemPrompt();

    const messages: Anthropic.MessageParam[] = [
      ...history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: question },
    ];

    let turn = 0;
    while (turn < MAX_TURNS) {
      turn++;
      const response = await client.messages.create({
        model: DEFAULT_MODEL,
        max_tokens: 2048,
        system: systemPrompt,
        tools: TOOLS,
        messages,
      });

      if (response.stop_reason === 'end_turn') {
        const text = response.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('');
        return { answer: text, toolsUsed };
      }

      if (response.stop_reason === 'tool_use') {
        // Añadir la respuesta del asistente (con los tool_use blocks)
        messages.push({ role: 'assistant', content: response.content });

        // Ejecutar las herramientas en paralelo
        const toolUseBlocks = response.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
        );

        const toolResults = await Promise.all(
          toolUseBlocks.map(async (block) => {
            if (!toolsUsed.includes(block.name)) toolsUsed.push(block.name);
            this.logger.debug(`Tool: ${block.name}`, block.input);
            try {
              const result = await this.executeTool(
                block.name,
                block.input as Record<string, unknown>,
                accessToken,
              );
              return {
                type: 'tool_result' as const,
                tool_use_id: block.id,
                content: JSON.stringify(result),
              };
            } catch (err) {
              this.logger.warn(`Tool ${block.name} error:`, err);
              return {
                type: 'tool_result' as const,
                tool_use_id: block.id,
                content: JSON.stringify({ error: String(err) }),
                is_error: true,
              };
            }
          }),
        );

        messages.push({ role: 'user', content: toolResults });
        continue;
      }

      // stop_reason desconocido — devolver lo que tengamos
      break;
    }

    return {
      answer:
        'No he podido completar la consulta tras varios intentos. Prueba con una pregunta más concreta.',
      toolsUsed,
    };
  }

  /**
   * Igual que `query()` pero emitiendo el texto de la respuesta según llega,
   * vía `client.messages.stream()` del SDK, en vez de esperar al mensaje
   * completo. Mismo bucle de `tool_use` que `query()` (una llamada `.stream()`
   * por turno) — las herramientas no soportan streaming, así que su
   * ejecución sigue siendo una espera normal entre el turno que las pide y
   * el que retoma el texto.
   */
  async queryStream(
    question: string,
    history: CopilotoMessage[],
    accessToken: string,
    onEvent: (event: CopilotoStreamEvent) => void,
  ): Promise<void> {
    if (!this.enabled) {
      onEvent({
        type: 'text',
        delta:
          'El copiloto no está disponible: configura `ANTHROPIC_API_KEY` en el fichero `.env` de la API.',
      });
      onEvent({ type: 'done', toolsUsed: [] });
      return;
    }

    const client = this.getClient();
    const toolsUsed: string[] = [];
    const systemPrompt = this.buildSystemPrompt();

    const messages: Anthropic.MessageParam[] = [
      ...history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: question },
    ];

    try {
      let turn = 0;
      while (turn < MAX_TURNS) {
        turn++;
        const stream = client.messages.stream({
          model: DEFAULT_MODEL,
          max_tokens: 2048,
          system: systemPrompt,
          tools: TOOLS,
          messages,
        });
        stream.on('text', (delta) => onEvent({ type: 'text', delta }));
        const response = await stream.finalMessage();

        if (response.stop_reason === 'end_turn') {
          onEvent({ type: 'done', toolsUsed });
          return;
        }

        if (response.stop_reason === 'tool_use') {
          messages.push({ role: 'assistant', content: response.content });

          const toolUseBlocks = response.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
          );

          const toolResults = await Promise.all(
            toolUseBlocks.map(async (block) => {
              if (!toolsUsed.includes(block.name)) {
                toolsUsed.push(block.name);
                onEvent({ type: 'tool', name: block.name });
              }
              this.logger.debug(`Tool: ${block.name}`, block.input);
              try {
                const result = await this.executeTool(
                  block.name,
                  block.input as Record<string, unknown>,
                  accessToken,
                );
                return {
                  type: 'tool_result' as const,
                  tool_use_id: block.id,
                  content: JSON.stringify(result),
                };
              } catch (err) {
                this.logger.warn(`Tool ${block.name} error:`, err);
                return {
                  type: 'tool_result' as const,
                  tool_use_id: block.id,
                  content: JSON.stringify({ error: String(err) }),
                  is_error: true,
                };
              }
            }),
          );

          messages.push({ role: 'user', content: toolResults });
          continue;
        }

        break;
      }

      onEvent({
        type: 'text',
        delta:
          'No he podido completar la consulta tras varios intentos. Prueba con una pregunta más concreta.',
      });
      onEvent({ type: 'done', toolsUsed });
    } catch (err) {
      this.logger.warn('Error en queryStream:', err);
      onEvent({ type: 'error', message: String(err) });
    }
  }
}
