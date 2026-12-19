import {
  nominaSchema,
  type EstadoNomina,
  type NominaInput,
  type TipoContrato,
} from '@erp/shared';
import { centimosDe } from './compra-estrategica';
import { AMBAR, GRIS, VERDE, type Etiquetas } from './cuentas-auditoria';

export const ESTADO_NOMINA: Etiquetas<EstadoNomina> = {
  registrada: { texto: 'Registrada', clase: VERDE },
  anulada: { texto: 'Anulada', clase: GRIS },
};
export const AVISO_CUADRE = { texto: 'No cuadra con el mayor', clase: AMBAR };

/** Entero en texto dividido por 10^n con coma decimal, sin flotantes. */
function decimal(v: string | number, escala: bigint, decimales: number) {
  const n = BigInt(v);
  const a = n < 0n ? -n : n;
  const frac = (a % escala).toString().padStart(decimales, '0');
  const ent = (a / escala).toLocaleString('es-ES');
  return `${n < 0n ? '-' : ''}${ent},${frac.slice(0, 2)}`;
}

/** FTE en pb (10.000 = 1) → «1,25». */
export const fteTexto = (pb: string | number) => decimal(pb, 10_000n, 4);
/** pb → «32,00 %»; nulo, «—». */
export const pctTexto = (pb: string | null | undefined) =>
  pb == null ? '—' : `${decimal(pb, 100n, 2)} %`;
/** Centésimas de hora → «160,00 h». */
export const horasTexto = (c: string) => `${decimal(c, 100n, 2)} h`;

/** «8,5» o «160» horas → centésimas en texto; nulo si no se entiende. */
export function centesimasDe(texto: string): string | null {
  const m = /^(\d{1,7})(?:,(\d{1,2}))?$/.exec(texto.trim());
  if (!m) return null;
  return (
    BigInt(m[1]!) * 100n +
    BigInt((m[2] ?? '').padEnd(2, '0'))
  ).toString();
}

export const NOMBRE_CONTRATO: Record<TipoContrato, string> = {
  indefinido: 'Indefinido',
  temporal: 'Temporal',
  fijo_discontinuo: 'Fijo discontinuo',
  formacion: 'Formación o prácticas',
};

/** Una fila del formulario de nómina, en euros y horas como se escriben. */
export interface FilaNomina {
  trabajadorId: string;
  devengado: string;
  ssEmpresa: string;
  otros: string;
  ssTrabajador: string;
  irpf: string;
  horasPagadas: string;
  horasAusencia: string;
}

export const filaVacia = (trabajadorId: string): FilaNomina => ({
  trabajadorId,
  devengado: '',
  ssEmpresa: '',
  otros: '0',
  ssTrabajador: '',
  irpf: '0',
  horasPagadas: '',
  horasAusencia: '0',
});

/**
 * Líquido de la fila en céntimos (devengado + otros − SS trabajador − IRPF),
 * o nulo si falta o no se entiende algún importe. Lo calcula la pantalla
 * para que la nómina cuadre por construcción.
 */
export function netoDeFila(f: FilaNomina): string | null {
  const v = [f.devengado, f.otros, f.ssTrabajador, f.irpf].map(centimosDe);
  if (v.some((x) => x === null)) return null;
  const [d, o, s, i] = v.map((x) => BigInt(x!)) as [
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  return (d + o - s - i).toString();
}

export interface FormNomina {
  periodo: string;
  referencia: string;
  fecha: string;
  notas: string;
}

/**
 * Formulario → cuerpo de la API. Las filas sin devengado se omiten; si
 * alguna con importes no se entiende o da un líquido negativo, se dice cuál.
 */
export function entradaNomina(
  f: FormNomina,
  filas: readonly FilaNomina[],
  nombre: (id: string) => string,
): { datos: NominaInput | null; error: string | null } {
  const lineas = [];
  for (const fila of filas) {
    if (!fila.devengado.trim()) continue;
    const c = (t: string) => centimosDe(t);
    const valores = {
      devengadoCentimos: c(fila.devengado),
      ssEmpresaCentimos: c(fila.ssEmpresa),
      otrosCentimos: c(fila.otros || '0'),
      ssTrabajadorCentimos: c(fila.ssTrabajador),
      irpfCentimos: c(fila.irpf || '0'),
      horasPagadasCentesimas: centesimasDe(fila.horasPagadas),
      horasAusenciaCentesimas: centesimasDe(fila.horasAusencia || '0'),
    };
    const neto = netoDeFila({
      ...fila,
      otros: fila.otros || '0',
      irpf: fila.irpf || '0',
    });
    if (Object.values(valores).some((v) => v === null) || neto === null)
      return {
        datos: null,
        error: `Revisa los importes y horas de ${nombre(fila.trabajadorId)}`,
      };
    if (BigInt(neto) < 0n)
      return {
        datos: null,
        error: `El líquido de ${nombre(fila.trabajadorId)} sale negativo`,
      };
    lineas.push({
      trabajadorId: fila.trabajadorId,
      ...(valores as Record<keyof typeof valores, string>),
      netoCentimos: neto,
    });
  }
  if (!lineas.length)
    return { datos: null, error: 'Escribe el devengado de algún trabajador' };
  const r = nominaSchema.safeParse({
    periodo: f.periodo,
    referencia: f.referencia,
    ...(f.fecha ? { fecha: f.fecha } : {}),
    notas: f.notas.trim() || null,
    lineas,
  });
  return r.success
    ? { datos: r.data, error: null }
    : {
        datos: null,
        error: r.error.issues[0]?.message ?? 'Datos no válidos',
      };
}
