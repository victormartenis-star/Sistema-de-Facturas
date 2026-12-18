import type {
  AlertaCompraDto,
  EstadoAcuerdoMarco,
  EstadoExcepcionCompra,
  OrigenPrecio,
  ResultadoEvaluacion,
  TipoExcepcionCompra,
  TramoRappel,
} from '@erp/shared';
import { AMBAR, GRIS, ROJO, VERDE, type Etiquetas } from './cuentas-auditoria';
import { eurosCentimos, pctBps } from './importes';

export const ORIGEN_PRECIO: Record<OrigenPrecio, string> = {
  comparativo: 'Comparativo',
  peticion: 'Petición de ofertas',
  manual: 'Alta manual',
};

export const RESULTADO_EVALUACION: Etiquetas<ResultadoEvaluacion> = {
  homologado: { texto: 'Homologado', clase: VERDE },
  condicionado: { texto: 'Condicionado', clase: AMBAR },
  vetado: { texto: 'Vetado', clase: ROJO },
};

export const ESTADO_ACUERDO: Etiquetas<EstadoAcuerdoMarco> = {
  borrador: { texto: 'Borrador', clase: GRIS },
  vigente: { texto: 'Vigente', clase: VERDE },
  cancelado: { texto: 'Cancelado', clase: ROJO },
};

export const ESTADO_EXCEPCION: Etiquetas<EstadoExcepcionCompra> = {
  pendiente: { texto: 'Pendiente', clase: AMBAR },
  aprobada: { texto: 'Aprobada', clase: VERDE },
  rechazada: { texto: 'Rechazada', clase: ROJO },
};

export const TIPO_EXCEPCION: Record<TipoExcepcionCompra, string> = {
  pocas_ofertas: 'Menos de 3 ofertas',
  no_mas_barato: 'No es la más barata',
};

/** Importe en céntimos; nulo es que falta el dato. */
export const importe66 = (c: string | null | undefined) =>
  c == null ? '—' : eurosCentimos(c);

/** Puntos básicos como porcentaje; nulo, «—». */
export const pb66 = (pb: number | null | undefined) =>
  pb == null ? '—' : pctBps(pb);

/** Índice en milésimas → «104,235». */
export function indice66(milesimas: string): string {
  const n = BigInt(milesimas);
  return `${n / 1000n},${(n % 1000n).toString().padStart(3, '0')}`;
}

/** «104,235» → 104235; nulo si no es un índice positivo con hasta 3 decimales. */
export function milesimasDe(texto: string): number | null {
  const m = /^(\d{1,7})(?:,(\d{1,3}))?$/.exec(texto.trim());
  if (!m) return null;
  const v = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
  return v > 0 ? v : null;
}

/**
 * Euros no negativos a céntimos en texto, cero incluido: «100.000,5» o
 * «100000,50». Los puntos solo valen como separador de miles bien puesto;
 * nulo si el formato es ambiguo.
 */
export function centimosDe(texto: string): string | null {
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(
    texto.trim().replace(/\s|€/g, ''),
  );
  if (!m) return null;
  const c =
    BigInt(m[1]!.replace(/\./g, '')) * 100n +
    BigInt((m[2] ?? '').padEnd(2, '0'));
  return c.toString();
}

/**
 * Tramos de rappel escritos uno por línea, «desde euros; porcentaje»:
 * «100.000; 1» → { desdeCentimos: '10000000', pb: 100 }. El porcentaje va
 * sin miles y con coma decimal. Nulo si alguna línea no se entiende; la
 * validación de orden la hace el esquema.
 */
export function tramosDe(texto: string): TramoRappel[] | null {
  const tramos: TramoRappel[] = [];
  for (const linea of texto.split('\n')) {
    if (!linea.trim()) continue;
    const [euros, pct, ...resto] = linea.split(';');
    const desde = euros === undefined ? null : centimosDe(euros);
    const p = /^(\d{1,2})(?:,(\d{1,2}))?$/.exec(pct?.trim() ?? '');
    if (resto.length || desde === null || !p) return null;
    tramos.push({
      desdeCentimos: desde,
      pb: Number(p[1]) * 100 + Number((p[2] ?? '').padEnd(2, '0')),
    });
  }
  return tramos;
}

export const textoTramos = (t: readonly TramoRappel[]) =>
  t.map((x) => `${importe66(x.desdeCentimos)} → ${pb66(x.pb)}`).join(' · ');

/** Una línea legible por alerta. */
export function textoAlerta(a: AlertaCompraDto): string {
  switch (a.tipo) {
    case 'lote_sin_justificar':
      return `${a.obra.codigo} · ${a.titulo}: ${a.incumple.map((t) => TIPO_EXCEPCION[t]).join(' y ')} (${a.numeroOfertas} ofertas)`;
    case 'precio_fuera_de_mercado':
      return `Pedido ${a.pedido}: ${a.concepto} a ${importe66(a.precioCentimos)}/${a.unidad}, ${pb66(a.desviacionPb)} sobre la mediana de ${importe66(a.referenciaCentimos)} (${a.muestra} precios)`;
    case 'proveedor_mal_evaluado':
      return `Pedido ${a.pedido} a ${a.proveedor.nombre}, ${RESULTADO_EVALUACION[a.resultado].texto.toLowerCase()} el ${a.evaluadoEl}`;
    case 'dependencia_alta':
      return `Somos el ${pb66(a.dependenciaPb)} de la facturación de un proveedor (evaluado el ${a.evaluadoEl})`;
  }
}

export const NOMBRE_ALERTA: Record<AlertaCompraDto['tipo'], string> = {
  lote_sin_justificar: 'Lote sin justificar',
  precio_fuera_de_mercado: 'Precio fuera de mercado',
  proveedor_mal_evaluado: 'Proveedor no homologado',
  dependencia_alta: 'Dependencia alta',
};
