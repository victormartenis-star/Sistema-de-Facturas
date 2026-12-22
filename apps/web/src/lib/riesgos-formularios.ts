import type { z } from 'zod';
import {
  AMBITOS_RIESGO,
  CATEGORIAS_RIESGO,
  FRECUENCIAS_CONTROL,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_OBRA,
  TIPOS_SEGURO,
  TIPO_SEGURO_LABELS,
  accionRiesgoDtoSchema,
  accionRiesgoSchema,
  actualizarControlSchema,
  actualizarDependenciaSchema,
  actualizarRiesgoSchema,
  cerrarAccionSchema,
  coberturaSeguroDtoSchema,
  coberturaSeguroSchema,
  controlDtoSchema,
  controlSchema,
  dependenciaDtoSchema,
  dependenciaSchema,
  evaluacionRiesgoDtoSchema,
  evaluacionRiesgoSchema,
  informeRiesgosDtoSchema,
  informeRiesgosSchema,
  materializacionDtoSchema,
  materializacionSchema,
  motivoRiesgoSchema,
  plantillaRiesgosDtoSchema,
  plantillaRiesgosSchema,
  pruebaControlDtoSchema,
  pruebaControlSchema,
  requisitoCreadoDtoSchema,
  requisitoSeguroDtoSchema,
  requisitoSeguroSchema,
  riesgoDtoSchema,
  riesgoSchema,
  seguimientoSiniestroSchema,
  siniestroDtoSchema,
  siniestroSchema,
  type UserRole,
} from '@erp/shared';
import {
  CATEGORIA,
  FRECUENCIA,
  TIPO_DEPENDENCIA,
  type CampoFormulario,
  type Valores,
} from './riesgos';

interface Formulario {
  titulo: string;
  esquema: z.ZodTypeAny;
  dto: z.ZodTypeAny;
  roles: readonly UserRole[];
  metodo?: 'PUT';
  campos: readonly CampoFormulario[];
  aviso?: string;
}

const c = (
  n: string,
  etiqueta: string,
  tipo?: CampoFormulario['tipo'],
  extra: Partial<CampoFormulario> = {},
): CampoFormulario => ({ n, etiqueta, tipo, ...extra });
const persona = c('responsableId', 'Responsable', 'persona');
const motivo = c('motivo', 'Motivo (mínimo 10 caracteres)');
const seguro = c('tipo', 'Seguro', 'lista', {
  opciones: TIPOS_SEGURO.map((t) => [t, TIPO_SEGURO_LABELS[t]] as const),
});
const punto = (n: string, etiqueta: string) =>
  c(n, etiqueta, 'lista', {
    opciones: ['1', '2', '3', '4', '5'].map((x) => [x, x] as const),
    numerica: true,
  });
const datosRiesgo = [
  c('titulo', 'Título'),
  c('descripcion', 'Descripción', 'largo'),
  persona,
  c('alertas', 'Alertas asociadas (números, separados por comas)', 'enteros'),
  c('seguros', 'Seguros que lo cubren', 'marcas', {
    opciones: seguro.opciones,
  }),
];
const datosControl = [
  c('nombre', 'Nombre'),
  c('descripcion', 'Qué se comprueba', 'largo'),
  persona,
];
const datosDependencia = [
  punto('criticidad', 'Criticidad (1 a 5)'),
  c('plan', 'Plan si falta', 'largo'),
  persona,
  c('fechaRevision', 'Próxima revisión', 'fecha'),
];
/** Baja o cierre: solo el motivo. */
const baja = (
  titulo: string,
  dto: z.ZodTypeAny,
  roles: readonly UserRole[],
  aviso: string,
): Formulario => ({
  titulo,
  esquema: motivoRiesgoSchema,
  dto,
  roles,
  campos: [motivo],
  aviso,
});

export const FORMULARIOS = {
  plantilla: {
    titulo: 'Cargar los nueve riesgos del informe',
    esquema: plantillaRiesgosSchema,
    dto: plantillaRiesgosDtoSchema,
    roles: ROLES_DIRECCION,
    campos: [
      c('responsableId', 'Dueño de los riesgos', 'persona'),
      c('responsableControlesId', 'Responsable de los controles', 'persona'),
    ],
    aviso:
      'No toca los que ya existen. Quedan sin evaluar: la puntuación la pone la gerencia.',
  },
  riesgo: {
    titulo: 'Registrar riesgo',
    esquema: riesgoSchema,
    dto: riesgoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('codigo', 'Código'),
      c('ambito', 'Ámbito', 'lista', {
        opciones: AMBITOS_RIESGO.map(
          (a) =>
            [
              a,
              { empresa: 'Empresa', obra: 'Obra', proceso: 'Proceso' }[a],
            ] as const,
        ),
      }),
      c('obraId', 'Obra', 'obra', { si: (v) => v.ambito === 'obra' }),
      c('proceso', 'Proceso', 'texto', { si: (v) => v.ambito === 'proceso' }),
      c('categoria', 'Categoría', 'lista', {
        opciones: CATEGORIAS_RIESGO.map((x) => [x, CATEGORIA[x]] as const),
      }),
      ...datosRiesgo,
    ],
  },
  editarRiesgo: {
    titulo: 'Editar riesgo',
    esquema: actualizarRiesgoSchema,
    dto: riesgoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    metodo: 'PUT',
    campos: datosRiesgo,
  },
  cerrarRiesgo: baja(
    'Cerrar riesgo',
    riesgoDtoSchema,
    ROLES_DIRECCION,
    'No se puede reabrir. Antes hay que terminar sus acciones y dar de baja sus controles.',
  ),
  evaluar: {
    titulo: 'Evaluar riesgo',
    esquema: evaluacionRiesgoSchema,
    dto: evaluacionRiesgoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('fecha', 'Fecha', 'fecha'),
      punto('probabilidad', 'Probabilidad (1 a 5)'),
      punto('impacto', 'Impacto (1 a 5)'),
      c('justificacion', 'Justificación', 'largo'),
    ],
    aviso:
      'El residual se calcula con los controles probados. La evaluación no se puede cambiar.',
  },
  accion: {
    titulo: 'Añadir acción',
    esquema: accionRiesgoSchema,
    dto: accionRiesgoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('descripcion', 'Acción', 'largo'),
      persona,
      c('fechaLimite', 'Fecha límite', 'fecha'),
    ],
  },
  cerrarAccion: {
    titulo: 'Terminar acción',
    esquema: cerrarAccionSchema,
    dto: accionRiesgoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('estado', 'Estado', 'lista', {
        opciones: [
          ['hecha', 'Hecha'],
          ['cancelada', 'Cancelada'],
        ],
      }),
      c('resultado', 'Resultado (mínimo 10 caracteres)'),
    ],
  },
  materializar: {
    titulo: 'Registrar que ha ocurrido',
    esquema: materializacionSchema,
    dto: materializacionDtoSchema,
    roles: ROLES_OBRA,
    campos: [
      c('fecha', 'Fecha', 'fecha'),
      c('impactoCentimos', 'Impacto (€)', 'euros'),
      c('alerta', 'Número de alerta (opcional)', 'entero'),
      c('descripcion', 'Qué ha pasado', 'largo'),
    ],
    aviso: 'No se puede cambiar después.',
  },
  control: {
    titulo: 'Crear control',
    esquema: controlSchema,
    dto: controlDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('codigo', 'Código'),
      ...datosControl,
      c('frecuencia', 'Frecuencia', 'lista', {
        opciones: FRECUENCIAS_CONTROL.map((f) => [f, FRECUENCIA[f]] as const),
      }),
      c('mitigacionPb', 'Mitigación (%, hasta 90)', 'porcentaje'),
      c('fechaInicio', 'Desde', 'fecha'),
    ],
    aviso:
      'Solo baja el riesgo cuando otra persona lo prueba con resultado eficaz y en plazo.',
  },
  editarControl: {
    titulo: 'Editar control',
    esquema: actualizarControlSchema,
    dto: controlDtoSchema,
    roles: ROLES_ADMINISTRACION,
    metodo: 'PUT',
    campos: datosControl,
    aviso:
      'Si el nuevo responsable fue quien lo probó, esa prueba deja de contar.',
  },
  bajaControl: baja(
    'Dar de baja el control',
    controlDtoSchema,
    ROLES_DIRECCION,
    'Deja de mitigar el riesgo. Sus pruebas se conservan.',
  ),
  probar: {
    titulo: 'Probar control',
    esquema: pruebaControlSchema,
    dto: pruebaControlDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('fecha', 'Fecha', 'fecha'),
      c('resultado', 'Resultado', 'lista', {
        opciones: [
          ['eficaz', 'Eficaz'],
          ['ineficaz', 'Ineficaz'],
        ],
      }),
      c('evidencia', 'Evidencia', 'largo'),
    ],
    aviso: 'La prueba no se puede cambiar.',
  },
  cobertura: {
    titulo: 'Añadir cobertura',
    esquema: coberturaSeguroSchema,
    dto: coberturaSeguroDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      seguro,
      c('obraId', 'Obra (vacío: todas)', 'obra'),
      c('sumaCentimos', 'Suma asegurada (€)', 'euros'),
      c('franquiciaCentimos', 'Franquicia (€)', 'euros'),
    ],
  },
  bajaCobertura: baja(
    'Dar de baja la cobertura',
    coberturaSeguroDtoSchema,
    ROLES_ADMINISTRACION,
    'Una obra en curso puede quedar sin el seguro exigido.',
  ),
  siniestro: {
    titulo: 'Abrir siniestro',
    esquema: siniestroSchema,
    dto: siniestroDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('referencia', 'Referencia'),
      c('obraId', 'Obra (opcional)', 'obra'),
      c('fechaSiniestro', 'Fecha del siniestro', 'fecha'),
      c('fechaParte', 'Fecha del parte', 'fecha'),
      c('descripcion', 'Descripción', 'largo'),
      c('reclamadoCentimos', 'Reclamado (€)', 'euros'),
    ],
  },
  seguimiento: {
    titulo: 'Seguimiento del siniestro',
    esquema: seguimientoSiniestroSchema,
    dto: siniestroDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('estado', 'Estado', 'lista', {
        opciones: [
          ['en_tramite', 'En trámite'],
          ['cerrado', 'Cerrado'],
          ['rechazado', 'Rechazado'],
        ],
      }),
      c('indemnizacionCentimos', 'Indemnización (€)', 'euros', {
        si: (v) => v.estado === 'cerrado',
      }),
      c('nota', 'Nota', 'largo'),
    ],
    aviso: 'Cerrado y rechazado son definitivos.',
  },
  requisito: {
    titulo: 'Exigir seguro a la obra',
    esquema: requisitoSeguroSchema,
    dto: requisitoCreadoDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      seguro,
      c('minimoCentimos', 'Suma mínima (€)', 'euros'),
      c('origen', 'Cláusula del contrato'),
    ],
    aviso: 'Sin este seguro, la obra no podrá pasar a en curso.',
  },
  bajaRequisito: baja(
    'Quitar el seguro exigido',
    requisitoSeguroDtoSchema,
    ROLES_DIRECCION,
    'La obra podrá empezar sin este seguro.',
  ),
  dependencia: {
    titulo: 'Registrar dependencia crítica',
    esquema: dependenciaSchema,
    dto: dependenciaDtoSchema,
    roles: ROLES_ADMINISTRACION,
    campos: [
      c('tipo', 'Tipo', 'lista', {
        opciones: Object.entries(TIPO_DEPENDENCIA),
      }),
      c('nombre', 'Nombre'),
      ...datosDependencia,
    ],
  },
  editarDependencia: {
    titulo: 'Editar dependencia crítica',
    esquema: actualizarDependenciaSchema,
    dto: dependenciaDtoSchema,
    roles: ROLES_ADMINISTRACION,
    metodo: 'PUT',
    campos: datosDependencia,
  },
  bajaDependencia: baja(
    'Dar de baja la dependencia',
    dependenciaDtoSchema,
    ROLES_DIRECCION,
    'Deja de figurar en el informe trimestral.',
  ),
  informe: {
    titulo: 'Emitir informe trimestral',
    esquema: informeRiesgosSchema,
    dto: informeRiesgosDtoSchema,
    roles: ROLES_DIRECCION,
    campos: [
      c('ejercicio', 'Ejercicio', 'entero'),
      c('trimestre', 'Trimestre', 'lista', {
        opciones: ['1', '2', '3', '4'].map((x) => [x, x] as const),
        numerica: true,
      }),
      c('comentarios', 'Comentarios (opcional)', 'largo'),
    ],
    aviso:
      'Guarda la situación de hoy y lo ocurrido en el trimestre. No se puede cambiar; repetirlo crea otra edición.',
  },
} satisfies Record<string, Formulario>;

export type AccionRiesgos = keyof typeof FORMULARIOS;
export interface Operacion {
  accion: AccionRiesgos;
  ruta: string;
  /** Versión leída: solo si cambia algo que ya existe. */
  version?: number;
  /** Sobre qué se actúa, para que se vea antes de confirmar. */
  sobre?: string;
  inicial?: Valores;
  /** Datos del cuerpo que no se preguntan. */
  fijo?: Record<string, string>;
}
export const formularioDe = (a: AccionRiesgos): Formulario => FORMULARIOS[a];
