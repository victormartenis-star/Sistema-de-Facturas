import {
  MODELOS_FISCALES,
  periodicidadModelo,
  periodoFiscal,
  periodosDelEjercicio,
  type CalendarioFiscalDto,
  type DeclaracionFiscalDto,
  type EstadoSiiDto,
  type LibrosIvaDto,
  type ModeloFiscal,
  type RegimenFiscalDto,
  type TratamientoIva,
} from '@erp/shared';
import { eurosCentimos } from './importes';

export const MODELOS: Record<ModeloFiscal, string> = {
  '303': '303 · IVA',
  '349': '349 · Intracomunitarias',
  '111': '111 · Trabajo y profesionales',
  '115': '115 · Alquileres',
  '123': '123 · Capital mobiliario',
  '390': '390 · Resumen anual de IVA',
  '347': '347 · Operaciones con terceros',
  '190': '190 · Resumen anual del 111',
  '180': '180 · Resumen anual del 115',
  '193': '193 · Resumen anual del 123',
};
export const REGIMENES: Record<RegimenFiscalDto['regimen'], string> = {
  pyme: 'Pyme',
  gran_empresa: 'Gran empresa',
};
export const ESTADOS: Record<
  CalendarioFiscalDto['vencimientos'][number]['estado'],
  { texto: string; clase: string }
> = {
  sin_preparar: { texto: 'Sin preparar', clase: 'bg-slate-100 text-slate-700' },
  borrador: { texto: 'Borrador', clase: 'bg-slate-100 text-slate-700' },
  revisado: { texto: 'Revisado', clase: 'bg-amber-100 text-amber-800' },
  presentado: {
    texto: 'Presentado',
    clase: 'bg-emerald-100 text-emerald-800',
  },
};
export const TRATAMIENTOS: Record<TratamientoIva, string> = {
  sujeto: 'Sujeto',
  isp: 'Inversión del sujeto pasivo',
  intracomunitaria_bienes: 'Intracomunitaria de bienes',
  intracomunitaria_servicios: 'Intracomunitaria de servicios',
  exento: 'Exento',
  no_sujeto: 'No sujeto',
};
export const ESTADOS_SII: Record<
  EstadoSiiDto['facturas'][number]['estado'],
  string
> = {
  sin_registrar: 'Sin registrar',
  pendiente: 'Pendiente de remitir',
  remitido: 'Remitida',
  aceptado: 'Aceptada',
  aceptado_con_errores: 'Aceptada con errores',
  rechazado: 'Rechazada',
  error_envio: 'Error de envío',
  subsanado: 'Subsanada',
};
export const CLAVES: Record<string, string> = {
  trabajo: 'Trabajo',
  profesional: 'Profesionales',
  premio: 'Premios',
  alquiler: 'Alquileres',
  capital: 'Capital mobiliario',
};
const AVISOS: Record<string, string> = {
  importes_no_cuadran:
    'La base o la cuota de la factura no coincide con sus líneas',
  tratamiento_incoherente: 'El tratamiento de IVA contradice la factura',
  tipo_cero_sin_tratamiento:
    'Línea al 0 % sin indicar si es exenta o no sujeta',
  sin_nif: 'Tercero sin NIF',
  periodo_anterior_sin_cerrar: 'Hay un periodo anterior sin cerrar',
  facturas_sin_declarar:
    'Hay facturas anteriores al primer 303 del ERP que no están en ninguna declaración',
  periodos_sin_cerrar: 'Faltan por cerrar periodos del ejercicio',
  falta_prorrata_definitiva: 'Falta la prorrata definitiva del ejercicio',
  ejercicio_incompleto:
    'El ERP no tiene todos los periodos del ejercicio: revisa la regularización',
  no_cuadra_con_periodicos:
    'El resumen anual no cuadra con los modelos declarados',
  nominas_sin_perceptor:
    'Hay nóminas sin desglosar por perceptor: el anual queda incompleto',
};
export const textoAviso = (codigo: string) => AVISOS[codigo] ?? codigo;

export const importeFiscal = (c: string | null) =>
  c === null ? '—' : eurosCentimos(c);

/** Modelos que presenta la empresa: con SII no hay 390 ni 347. */
export const modelosAplicables = (r: Pick<RegimenFiscalDto, 'sii'>) =>
  MODELOS_FISCALES.filter((m) => !r.sii || (m !== '390' && m !== '347'));

export const periodosDeModelo = (modelo: ModeloFiscal, r: RegimenFiscalDto) =>
  periodosDelEjercicio(r.ejercicio, periodicidadModelo(modelo, r));

/** El último periodo ya terminado o, si no hay, el primero. */
export const periodoInicial = (periodos: readonly string[], hoy: string) =>
  periodos.filter((p) => periodoFiscal(p).hasta < hoy).at(-1) ?? periodos[0];

export function textoPeriodo(codigo: string): string {
  const p = periodoFiscal(codigo);
  if (p.tipo === 'anual') return `Año ${codigo}`;
  if (p.tipo === 'trimestral')
    return `${codigo.slice(-1)}.º trimestre de ${p.ejercicio}`;
  return new Intl.DateTimeFormat('es-ES', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${p.desde}T00:00:00Z`));
}

/** El pago va a la primera presentada con importe: cada una paga lo suyo. */
export const declaracionPorPagar = (
  declaraciones: readonly DeclaracionFiscalDto[],
) =>
  declaraciones.find(
    (d) =>
      d.estado === 'presentado' &&
      !d.asientoPagoId &&
      d.importeCentimos !== null &&
      d.importeCentimos !== '0',
  );

/** "303 2026-T1 2026-04-20" por línea. Lo incompleto lo rechaza el esquema. */
export const leerCalendario = (texto: string) =>
  texto
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [modelo, periodo, limite, ...resto] = l.split(/\s+/);
      return resto.length
        ? { modelo: l, periodo: '', limite: '' }
        : { modelo, periodo: periodo ?? '', limite: limite ?? '' };
    });
export const escribirCalendario = (
  c: readonly { modelo: string; periodo: string; limite: string }[],
) => c.map((x) => `${x.modelo} ${x.periodo} ${x.limite}`).join('\n');
export const leerFechas = (texto: string) =>
  texto.split(/[\s,;]+/).filter(Boolean);

/** Céntimos → "1.234,50", listo para volver a editar. */
export const importeEditable = (c: string | null) =>
  c === null ? '' : eurosCentimos(c).replace(/\s*€$/, '').replace('−', '-');

/** Tipos de una factura: "21 %" o "21 % · 10 %". */
export const tiposDe = (f: LibrosIvaDto['anotaciones'][number]) =>
  f.desglose
    .map((d) => {
      const t = BigInt(d.tipoBps);
      const resto = t % 100n;
      return `${t / 100n}${resto ? `,${resto.toString().padStart(2, '0')}` : ''} %`;
    })
    .join(' · ');

export const resumenReferencias = (
  a: { referencias: readonly string[] },
  max = 6,
) =>
  a.referencias.slice(0, max).join(', ') +
  (a.referencias.length > max ? ` y ${a.referencias.length - max} más` : '');
