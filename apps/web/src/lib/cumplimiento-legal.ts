import {
  MAGNITUDES,
  NOMBRE_OBLIGACION,
  generarCalendarioSchema,
  umbralLegalSchema,
  type Magnitud,
  type ObligacionCalendarioDto,
  type SituacionUmbralDto,
  type TipoObligacion,
  type UmbralLegalDto,
} from '@erp/shared';
import { importeEditable, importeFiscal } from './fiscal';
import { importeOCero } from './resultado';

export const NOMBRE_MAGNITUD: Record<Magnitud, string> = {
  cifra_negocios: 'Cifra de negocios',
  activo: 'Total del activo',
  plantilla_media: 'Plantilla media',
  volumen_operaciones: 'Volumen de operaciones (IVA)',
  operaciones_vinculadas: 'Operaciones vinculadas',
};

/** Euros o, en la plantilla, personas: ambas llegan en centésimas. */
export const textoMagnitud = (m: Magnitud, v: string | null) =>
  v !== null && m === 'plantilla_media'
    ? `${importeEditable(v)} personas`
    : importeFiscal(v);

const VERDE = 'bg-emerald-100 text-emerald-800';
const AMBAR = 'bg-amber-100 text-amber-800';
const ROJO = 'bg-red-100 text-red-800';
const GRIS = 'bg-slate-100 text-slate-700';

export const SEMAFOROS: Record<
  ObligacionCalendarioDto['semaforo'],
  { texto: string; clase: string }
> = {
  cumplida: { texto: 'Cumplida', clase: VERDE },
  fuera_de_plazo: { texto: 'Cumplida fuera de plazo', clase: AMBAR },
  vencida: { texto: 'Vencida', clase: ROJO },
  proxima: { texto: 'Próxima', clase: AMBAR },
  en_plazo: { texto: 'En plazo', clase: GRIS },
  no_aplica: { texto: 'No aplica', clase: GRIS },
};
export const ESTADOS_EVALUACION = {
  propuesta: 'Propuesta',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  anulada: 'Anulada',
};

/** Si la consecuencia rige. Un nulo no es un «no». */
export const textoVigencia = (v: boolean | null) =>
  v === null ? 'Sin determinar' : v ? 'Rige' : 'No rige';

export const semaforoUmbral = (
  u: Pick<SituacionUmbralDto, 'cambia' | 'vigente' | 'vigentePrevisto'>,
) =>
  u.cambia
    ? { texto: 'Cambia', clase: AMBAR }
    : u.vigente === null && u.vigentePrevisto === null
      ? { texto: 'Sin datos', clase: GRIS }
      : { texto: 'Sin cambios', clase: VERDE };

/* ───────────────────────────── catálogo ───────────────────────────── */

export interface FormularioUmbral {
  limites: Record<Magnitud, string>;
  minimoLimites: string;
  ejerciciosConsecutivos: string;
  mide: string;
  comparador: string;
  rige: string;
  fechaExigible: string;
  consecuencia: string;
  norma: string;
}

/** Vacío si no hay umbral: ni límites ni norma se proponen. */
export const formularioUmbral = (
  u: UmbralLegalDto | undefined,
): FormularioUmbral => ({
  limites: Object.fromEntries(
    MAGNITUDES.map((m) => [
      m,
      importeEditable(u?.limites.find((l) => l.magnitud === m)?.valor ?? null),
    ]),
  ) as Record<Magnitud, string>,
  minimoLimites: String(u?.minimoLimites ?? ''),
  ejerciciosConsecutivos: String(u?.ejerciciosConsecutivos ?? ''),
  mide: u?.mide ?? '',
  comparador: u?.comparador ?? '',
  rige: u?.rige ?? '',
  fechaExigible: u?.fechaExigible ?? '',
  consecuencia: u?.consecuencia ?? '',
  norma: u?.norma ?? '',
});

const entero = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t) : NaN);

/** Cifras escritas en euros o personas; un texto no válido no se ignora. */
export const leerMagnitudes = (f: Partial<Record<Magnitud, string>>) =>
  MAGNITUDES.filter((m) => f[m]?.trim()).map((magnitud) => ({
    magnitud,
    valor: importeOCero(f[magnitud]!) ?? '',
  }));

export const validarUmbral = (f: FormularioUmbral) =>
  umbralLegalSchema.safeParse({
    ...f,
    limites: leerMagnitudes(f.limites),
    // Una obligación con fecha no se mide: no tiene límites ni años.
    minimoLimites: f.fechaExigible ? 0 : entero(f.minimoLimites),
    ejerciciosConsecutivos: f.fechaExigible
      ? 1
      : entero(f.ejerciciosConsecutivos),
    fechaExigible: f.fechaExigible || null,
  });

/* ──────────────────────────── calendario ──────────────────────────── */

export interface FilaCalendario {
  tipo: TipoObligacion;
  incluir: boolean;
  descripcion: string;
  meses: string;
  desde: string;
  norma: string;
  responsableId: string;
}
export const validarCalendario = (filas: readonly FilaCalendario[]) =>
  generarCalendarioSchema.safeParse({
    obligaciones: filas
      .filter((f) => f.incluir)
      .map((f) => ({
        tipo: f.tipo,
        descripcion: f.descripcion.trim() || null,
        meses: entero(f.meses),
        desde: f.desde,
        norma: f.norma,
        responsableId: f.responsableId || null,
      })),
  });

export const nombreObligacion = (
  o: Pick<ObligacionCalendarioDto, 'tipo' | 'descripcion'>,
) =>
  o.descripcion
    ? `${NOMBRE_OBLIGACION[o.tipo]}: ${o.descripcion}`
    : NOMBRE_OBLIGACION[o.tipo];

/** Una hoja de cálculo ejecuta lo que empieza por estos signos. */
export const celdaCsv = (v: string) =>
  `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;

export const calendarioCsv = (lista: readonly ObligacionCalendarioDto[]) =>
  [
    [
      'Obligación',
      'Ejercicio',
      'Vencimiento',
      'Estimado',
      'Situación',
      'Responsable',
      'Fecha de cumplimiento',
      'Referencia',
      'SHA-256 del documento',
      'Norma',
    ],
    ...lista.map((o) => [
      nombreObligacion(o),
      String(o.ejercicio),
      o.vencimiento,
      o.estimado ? 'Sí' : 'No',
      SEMAFOROS[o.semaforo].texto,
      o.responsable ?? '',
      o.evidencia?.fecha ?? '',
      o.evidencia?.referencia ?? '',
      o.evidencia?.sha256 ?? '',
      o.norma,
    ]),
  ]
    .map((f) => f.map(celdaCsv).join(';'))
    .join('\r\n');
