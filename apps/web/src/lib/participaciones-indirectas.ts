import type {
  GrupoDto,
  InversionPatrimonioDto,
  ParticipacionesGrupoDto,
} from '@erp/shared';

/** Valor del selector de titular en la edición: «sin cambios» y «la dominante». */
export const TITULAR_SIN_CAMBIOS = '';
export const TITULAR_DOMINANTE = '__dominante';

/**
 * Sociedades que pueden ser titular directo de `companyId`: la dominante y los
 * miembros vigentes integrados globalmente (la API valida el resto de la
 * cadena: ciclos y titular fuera del grupo).
 */
export function opcionesTitular(
  grupo: GrupoDto,
  companyId: string | null,
): Array<{ id: string; nombre: string }> {
  return grupo.miembros
    .filter(
      (m) =>
        !m.fechaBaja &&
        m.companyId !== companyId &&
        m.companyId !== grupo.matrizId &&
        m.metodo === 'global',
    )
    .map((m) => ({ id: m.companyId, nombre: m.nombre }));
}

/** Valor del selector → campo `titularCompanyId` (undefined = no se envía). */
export function titularDeSeleccion(valor: string): string | null | undefined {
  if (valor === TITULAR_SIN_CAMBIOS) return undefined;
  if (valor === TITULAR_DOMINANTE) return null;
  return valor;
}

/** `"48.000000"` → `"48,0000 %"` (texto exacto, sin flotantes). */
export function pctTexto(pct: string, decimales = 4): string {
  const [ent, dec = ''] = pct.split('.');
  const d = dec.padEnd(decimales, '0').slice(0, decimales);
  return `${ent}${d ? `,${d}` : ''} %`;
}

/** Céntimos en texto → `"1.234,56 €"` exacto en BigInt. */
export function eurDeCentimos(centimos: string): string {
  const n = BigInt(centimos);
  const a = n < 0n ? -n : n;
  const ent = (a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = (a % 100n).toString().padStart(2, '0');
  return `${n < 0n ? '-' : ''}${ent},${dec} €`;
}

export interface FilaParticipacion {
  companyId: string;
  nombre: string;
  titular: string;
  cadena: string;
  nivel: number;
  directa: string;
  efectiva: string;
  sociosExternos: string;
  /** Socios externos indirectos (céntimos en texto) o null si no aplica. */
  sociosExternosIndirectosCentimos: string | null;
}

/**
 * Une la cadena de participaciones con el importe de socios externos
 * indirectos de la eliminación inversión–PN del periodo (si la hay).
 */
export function filasParticipacion(
  dto: ParticipacionesGrupoDto,
  inversiones: InversionPatrimonioDto[] = [],
): FilaParticipacion[] {
  const nombres = new Map(dto.miembros.map((m) => [m.companyId, m.nombre]));
  const indirectos = new Map(
    inversiones.map((i) => [i.companyId, i.sociosExternosIndirectosCentimos]),
  );
  return dto.miembros.map((m) => ({
    companyId: m.companyId,
    nombre: m.nombre,
    titular: m.titularNombre ?? 'Dominante',
    cadena: m.cadena
      .map((id) => (id === dto.dominanteId ? 'Dominante' : nombres.get(id)))
      .map((n) => n ?? '—')
      .join(' → '),
    nivel: m.nivel,
    directa: pctTexto(m.participacionDirectaPct),
    efectiva: pctTexto(m.participacionEfectivaPct),
    sociosExternos: pctTexto(m.sociosExternosPct),
    sociosExternosIndirectosCentimos: indirectos.get(m.companyId) ?? null,
  }));
}
