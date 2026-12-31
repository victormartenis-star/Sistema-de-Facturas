import {
  NOMBRE_OPERACION_VINCULADA,
  type AmbitoLimite,
  type AvisoVinculadasDto,
  type ClasificacionVinculada,
  type ContratoSocioDto,
  type ExpedienteValorDto,
  type FinalidadLimite,
  type InteresVinculadoDto,
  type SentidoVinculada,
  type TipoParteVinculada,
} from '@erp/shared';
import { AMBAR, GRIS, ROJO, VERDE, type Etiquetas } from './cuentas-auditoria';
import { importeFiscal } from './fiscal';

export const NOMBRE_PARTE: Record<TipoParteVinculada, string> = {
  socio_unico: 'Socio único',
  administrador: 'Administrador',
  sociedad_grupo: 'Sociedad del grupo',
  asociada: 'Sociedad asociada',
  otra: 'Otra vinculación',
};
export const NOMBRE_CLASIFICACION: Record<ClasificacionVinculada, string> = {
  ...NOMBRE_OPERACION_VINCULADA,
  excluida: 'No es una operación',
};
export const NOMBRE_SENTIDO: Record<SentidoVinculada, string> = {
  ingreso: 'Ingreso',
  pago: 'Pago',
};
export const NOMBRE_METODO: Record<ExpedienteValorDto['metodo'], string> = {
  precio_libre_comparable: 'Precio libre comparable',
  coste_incrementado: 'Coste incrementado',
  precio_reventa: 'Precio de reventa',
  distribucion_resultado: 'Distribución del resultado',
  margen_neto: 'Margen neto operacional',
  otro: 'Otro método',
};
export const NOMBRE_FINALIDAD: Record<FinalidadLimite, string> = {
  informacion: 'Declarar en el modelo 232',
  documentacion: 'Documentar el valor de mercado',
};
export const NOMBRE_AMBITO: Record<AmbitoLimite, string> = {
  persona: 'Total de cada persona',
  persona_tipo: 'Cada persona y tipo de operación',
};

export const ESTADOS_EXPEDIENTE: Etiquetas<ExpedienteValorDto['estado']> = {
  borrador: { texto: 'Borrador', clase: AMBAR },
  aprobado: { texto: 'Aprobado', clase: VERDE },
  descartado: { texto: 'Descartado', clase: GRIS },
  sustituido: { texto: 'Sustituido', clase: GRIS },
};
export const ESTADOS_CONTRATO: Etiquetas<ContratoSocioDto['estado']> = {
  pendiente: { texto: 'Sin inscribir', clase: AMBAR },
  inscrito: { texto: 'Inscrito', clase: VERDE },
  anulado: { texto: 'Anulado', clase: GRIS },
};
export const ESTADOS_INTERES: Etiquetas<InteresVinculadoDto['estado']> = {
  propuesto: { texto: 'Propuesto', clase: AMBAR },
  contabilizado: { texto: 'Contabilizado', clase: VERDE },
  rechazado: { texto: 'Rechazado', clase: GRIS },
  anulado: { texto: 'Anulado', clase: GRIS },
};
export const CUADRE: Etiquetas<'si' | 'no'> = {
  si: { texto: 'Cuadra', clase: VERDE },
  no: { texto: 'No cuadra', clase: ROJO },
};

/** El saldo en palabras: el signo solo no dice quién debe a quién. */
export const textoSaldo = (centimos: string) => {
  const v = BigInt(centimos);
  if (v === 0n) return 'Sin saldo';
  return v > 0n
    ? `Nos debe ${importeFiscal(centimos)}`
    : `Le debemos ${importeFiscal((-v).toString())}`;
};

export function textoAvisoVinculadas(
  a: AvisoVinculadasDto,
  nombre: (parteId: string) => string,
): string {
  const quien = a.parteId ? nombre(a.parteId) : '';
  const importe = importeFiscal(a.importeCentimos ?? null);
  const supera = `${quien}${a.tipo ? ` (${NOMBRE_OPERACION_VINCULADA[a.tipo].toLowerCase()})` : ''}: ${importe} supera el límite de ${importeFiscal(a.limiteCentimos ?? null)}`;
  switch (a.codigo) {
    case 'sin_limites':
      return 'No hay límites cargados para este ejercicio: no se puede saber si hay que declarar o documentar.';
    case 'umbral_informacion':
      return `${supera} para declarar en el modelo 232.`;
    case 'umbral_documentacion':
      return `${supera} para documentar el valor de mercado.`;
    case 'saldo_sin_documentar':
      return `La cuenta ${a.cuenta} de ${quien} tiene saldo y no hay un expediente aprobado de préstamos.`;
    case 'cuenta_sin_parte':
      return `La cuenta ${a.cuenta} tiene saldo y no está asignada a ninguna parte vinculada.`;
    case 'contrato_sin_inscribir':
      return `Hay un contrato con ${quien} sin inscribir en el libro registro.`;
  }
}
