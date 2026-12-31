import { z } from 'zod';
import type { Transiciones } from './maquina-estados';
import type { CuentaPlan, TipoCuenta } from './contabilidad';

/** Anexo D del plan, sin subcuentas de reservas aún pendientes de asesoría. */
const cuentas: [string, string, TipoCuenta][] = [
  ['174', 'Acreedores por arrendamiento financiero a largo plazo', 'pasivo'],
  ['1740', 'Arrendamiento financiero a largo plazo', 'pasivo'],
  ['211', 'Construcciones', 'activo'],
  ['2110', 'Construcciones', 'activo'],
  ['215', 'Otras instalaciones', 'activo'],
  ['2150', 'Otras instalaciones', 'activo'],
  ['216', 'Mobiliario', 'activo'],
  ['2160', 'Mobiliario', 'activo'],
  ['280', 'Amortización acumulada del inmovilizado intangible', 'activo'],
  ['2800', 'Amortización acumulada del inmovilizado intangible', 'activo'],
  ['330', 'Productos en curso', 'activo'],
  ['3300', 'Productos en curso', 'activo'],
  ['350', 'Productos terminados', 'activo'],
  ['3500', 'Productos terminados', 'activo'],
  ['393', 'Deterioro de productos en curso', 'activo'],
  ['3930', 'Deterioro de productos en curso', 'activo'],
  ['395', 'Deterioro de productos terminados', 'activo'],
  ['3950', 'Deterioro de productos terminados', 'activo'],
  ['436', 'Clientes de dudoso cobro', 'activo'],
  ['4360', 'Clientes de dudoso cobro', 'activo'],
  ['490', 'Deterioro de créditos comerciales', 'activo'],
  ['4900', 'Deterioro de créditos comerciales', 'activo'],
  ['470', 'Hacienda Pública deudora', 'activo'],
  ['4700', 'Hacienda Pública deudora por IVA', 'activo'],
  ['4709', 'Hacienda Pública deudora por devolución de impuestos', 'activo'],
  ['473', 'Hacienda Pública, retenciones y pagos a cuenta', 'activo'],
  ['4730', 'Hacienda Pública, retenciones y pagos a cuenta', 'activo'],
  ['474', 'Activos por impuesto diferido', 'activo'],
  ['4740', 'Activos por diferencias temporarias deducibles', 'activo'],
  ['4742', 'Derechos por deducciones pendientes de aplicar', 'activo'],
  ['4745', 'Crédito por pérdidas a compensar del ejercicio', 'activo'],
  ['4750', 'Hacienda Pública acreedora por IVA', 'pasivo'],
  [
    '4752',
    'Hacienda Pública acreedora por impuesto sobre sociedades',
    'pasivo',
  ],
  ['479', 'Pasivos por diferencias temporarias imponibles', 'pasivo'],
  ['4790', 'Pasivos por diferencias temporarias imponibles', 'pasivo'],
  ['480', 'Gastos anticipados', 'activo'],
  ['4800', 'Gastos anticipados', 'activo'],
  ['485', 'Ingresos anticipados', 'pasivo'],
  ['4850', 'Ingresos anticipados', 'pasivo'],
  ['524', 'Acreedores por arrendamiento financiero a corto plazo', 'pasivo'],
  ['5240', 'Arrendamiento financiero a corto plazo', 'pasivo'],
  ['540', 'Inversiones a corto plazo en instrumentos de patrimonio', 'activo'],
  ['5400', 'Inversiones a corto plazo en instrumentos de patrimonio', 'activo'],
  ['541', 'Valores representativos de deuda a corto plazo', 'activo'],
  ['5410', 'Valores representativos de deuda a corto plazo', 'activo'],
  ['542', 'Créditos a corto plazo', 'activo'],
  ['5420', 'Créditos a corto plazo', 'activo'],
  ['543', 'Créditos a corto plazo por enajenación de inmovilizado', 'activo'],
  ['5430', 'Créditos a corto plazo por enajenación de inmovilizado', 'activo'],
  ['544', 'Créditos a corto plazo al personal', 'activo'],
  ['5440', 'Créditos a corto plazo al personal', 'activo'],
  ['545', 'Dividendo a cobrar', 'activo'],
  ['5450', 'Dividendo a cobrar', 'activo'],
  [
    '546',
    'Intereses a corto plazo de valores representativos de deuda',
    'activo',
  ],
  [
    '5460',
    'Intereses a corto plazo de valores representativos de deuda',
    'activo',
  ],
  ['547', 'Intereses a corto plazo de créditos', 'activo'],
  ['5470', 'Intereses a corto plazo de créditos', 'activo'],
  ['548', 'Imposiciones a corto plazo', 'activo'],
  ['5480', 'Imposiciones a corto plazo', 'activo'],
  ['551', 'Cuenta corriente con socios y administradores', 'activo'],
  ['5510', 'Cuenta corriente con socios y administradores', 'activo'],
  ['552', 'Cuenta corriente con otras personas vinculadas', 'activo'],
  ['5520', 'Cuenta corriente con otras personas vinculadas', 'activo'],
  ['5523', 'Cuenta corriente con empresas del grupo', 'activo'],
  ['5524', 'Cuenta corriente con empresas asociadas', 'activo'],
  ['601', 'Compras de materias primas', 'gasto'],
  ['6010', 'Compras de materias primas', 'gasto'],
  ['602', 'Compras de otros aprovisionamientos', 'gasto'],
  ['6020', 'Compras de otros aprovisionamientos', 'gasto'],
  ['606', 'Descuentos sobre compras por pronto pago', 'gasto'],
  ['6060', 'Descuentos sobre compras por pronto pago', 'gasto'],
  ['609', 'Rappels por compras', 'gasto'],
  ['6090', 'Rappels por compras', 'gasto'],
  ['623', 'Servicios de profesionales independientes', 'gasto'],
  ['6230', 'Servicios de profesionales independientes', 'gasto'],
  ['624', 'Transportes', 'gasto'],
  ['6240', 'Transportes', 'gasto'],
  ['625', 'Primas de seguros', 'gasto'],
  ['6250', 'Primas de seguros', 'gasto'],
  ['627', 'Publicidad y relaciones públicas', 'gasto'],
  ['6270', 'Publicidad y relaciones públicas', 'gasto'],
  ['628', 'Suministros', 'gasto'],
  ['6280', 'Suministros', 'gasto'],
  ['629', 'Otros servicios', 'gasto'],
  ['6291', 'Combustible de equipos', 'gasto'],
  ['6292', 'Telefonía y comunicaciones', 'gasto'],
  ['6293', 'Desplazamientos', 'gasto'],
  ['6294', 'Dietas', 'gasto'],
  ['6295', 'Servicios informáticos', 'gasto'],
  ['6296', 'Limpieza', 'gasto'],
  ['6297', 'Material de oficina', 'gasto'],
  ['6298', 'Servicios auxiliares de obra', 'gasto'],
  ['6299', 'Otros servicios pendientes de desglose', 'gasto'],
  ['631', 'Otros tributos', 'gasto'],
  ['6310', 'Otros tributos', 'gasto'],
  ['634', 'Ajustes negativos en la imposición indirecta', 'gasto'],
  ['6341', 'Ajustes negativos en IVA de activo corriente', 'gasto'],
  ['639', 'Ajustes positivos en la imposición indirecta', 'gasto'],
  ['6391', 'Ajustes positivos en IVA de activo corriente', 'gasto'],
  ['649', 'Otros gastos sociales', 'gasto'],
  ['6490', 'Otros gastos sociales', 'gasto'],
  ['669', 'Otros gastos financieros', 'gasto'],
  ['6690', 'Otros gastos financieros', 'gasto'],
  ['6781', 'Gastos excepcionales no recurrentes', 'gasto'],
  ['630', 'Impuesto sobre beneficios', 'gasto'],
  ['6300', 'Impuesto corriente', 'gasto'],
  ['6301', 'Impuesto diferido', 'gasto'],
  ['693', 'Pérdidas por deterioro de existencias', 'gasto'],
  ['6930', 'Pérdidas por deterioro de existencias', 'gasto'],
  ['694', 'Pérdidas por deterioro de créditos comerciales', 'gasto'],
  ['6940', 'Pérdidas por deterioro de créditos comerciales', 'gasto'],
  ['710', 'Variación de productos en curso', 'ingreso'],
  ['7100', 'Variación de productos en curso', 'ingreso'],
  ['712', 'Variación de productos terminados', 'ingreso'],
  ['7120', 'Variación de productos terminados', 'ingreso'],
  ['740', 'Subvenciones a la explotación', 'ingreso'],
  ['7400', 'Subvenciones a la explotación', 'ingreso'],
  ['746', 'Subvenciones transferidas al resultado', 'ingreso'],
  ['7460', 'Subvenciones transferidas al resultado', 'ingreso'],
  ['769', 'Otros ingresos financieros', 'ingreso'],
  ['7690', 'Otros ingresos financieros', 'ingreso'],
  ['793', 'Reversión del deterioro de existencias', 'ingreso'],
  ['7930', 'Reversión del deterioro de existencias', 'ingreso'],
  ['794', 'Reversión del deterioro de créditos comerciales', 'ingreso'],
  ['7940', 'Reversión del deterioro de créditos comerciales', 'ingreso'],
];

export const PLANTILLAS_PGC_53 = ['normal', 'pymes'] as const;
export type PlantillaPgc53 = (typeof PLANTILLAS_PGC_53)[number];
export const plantillaPgc53Schema = z.object({
  plantilla: z.enum(PLANTILLAS_PGC_53).default('normal'),
});

export function planContableFase53(_plantilla: PlantillaPgc53): CuentaPlan[] {
  return cuentas.map(([codigo, nombre, tipo]) => ({
    codigo,
    nombre,
    tipo,
    imputable: codigo.length >= 4,
  }));
}

const importe = z.string().regex(/^(?:0|[1-9]\d{0,11})\.\d{2}$/);
const codigo = z.string().regex(/^\d{3,12}$/);
export const periodo629Schema = z.object({
  ejercicio: z.coerce.number().int().min(2000).max(2100),
  mes: z.coerce.number().int().min(1).max(12),
});
export const confirmarImportacionSchema = z
  .object({
    huellaRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
export const importacionHistoricaSchema = z.object({
  ejercicio: z.number().int().min(2024).max(2026),
  mes: z.number().int().min(1).max(12),
  dryRun: z.boolean().default(true),
  filas: z
    .array(
      z
        .object({
          cuentaExterna: codigo,
          debe: importe,
          haber: importe,
        })
        .refine(
          (fila) => (fila.debe !== '0.00') !== (fila.haber !== '0.00'),
          'Cada fila necesita un único lado positivo',
        ),
    )
    .min(2)
    .max(5000),
});
export type ImportacionHistoricaInput = z.input<
  typeof importacionHistoricaSchema
>;
export type FilaHistorica = z.output<
  typeof importacionHistoricaSchema
>['filas'][number];

export const mapeoCuentaSchema = z.object({
  cuentaExterna: codigo,
  cuentaInterna: codigo,
});
export type MapeoCuentaInput = z.infer<typeof mapeoCuentaSchema>;

export const cuentaAtributos53Schema = z
  .object({
    masaBalance: z
      .enum([
        'anc',
        'existencias',
        'deudores',
        'inversiones_cp',
        'tesoreria',
        'pn',
        'pnc',
        'pc',
      ])
      .nullable()
      .optional(),
    partidaPygDetalle: z.string().max(80).nullable().optional(),
    naturalezaCoste: z
      .enum(['fijo', 'variable', 'semivariable'])
      .nullable()
      .optional(),
    porcentajeVariable: z.number().int().min(0).max(100).nullable().optional(),
    recurrente: z.boolean().optional(),
    tratamientoFiscal: z
      .enum(['deducible', 'no_deducible', 'diferencia_temporaria'])
      .nullable()
      .optional(),
    tratamientoIva: z
      .enum(['sujeto', 'exento', 'isp', 'no_sujeto', 'prorrata'])
      .nullable()
      .optional(),
    ciclo: z
      .enum([
        'cliente',
        'cliente_retencion',
        'proveedor',
        'acreedor',
        'ninguno',
      ])
      .nullable()
      .optional(),
    deudaFinanciera: z.boolean().optional(),
    requiereDesglose: z.boolean().optional(),
    umbralDesgloseCentimos: z
      .string()
      .regex(/^\d{1,19}$/)
      .refine(
        (v) => /^\d{1,19}$/.test(v) && BigInt(v) <= 9223372036854775807n,
        'El umbral excede el máximo en céntimos',
      )
      .nullable()
      .optional(),
    vinculada: z.boolean().optional(),
    bloqueada: z.boolean().optional(),
    motivoBloqueo: z.string().max(240).nullable().optional(),
    fechaEfecto: z.string().date(),
  })
  .refine(
    (v) => Object.keys(v).some((k) => k !== 'fechaEfecto'),
    'Sin cambios',
  );
export type CuentaAtributos53Input = z.infer<typeof cuentaAtributos53Schema>;

export interface CuentaPgcDto extends Required<
  Omit<CuentaAtributos53Input, 'fechaEfecto'>
> {
  id: string;
  code: string;
  name: string;
  type: TipoCuenta;
  isActive: boolean;
  postable: boolean;
  version: number;
}

export interface VersionCuentaPgcDto {
  version: number;
  fechaEfecto: string;
  cuenta: CuentaPgcDto;
}

export interface Desglose629Dto {
  ejercicio: number;
  mes: number;
  grupo62DebeCentimos: string;
  peso6299Bps: string;
  cuentas: {
    codigo: string;
    nombre: string;
    debeCentimos: string;
    haberCentimos: string;
    saldoCentimos: string;
    requiereDesglose: boolean;
    umbralDesgloseCentimos: string | null;
  }[];
}

export interface MapeoCuentaDto {
  id: string;
  externa: string;
  interna: string;
  version: number;
}

export interface ResumenImportacionDto {
  id: string;
  ejercicio: number;
  mes: number;
  version: number;
  estado: 'borrador' | 'confirmado';
  hash: string;
  asientoId: string | null;
  propio: boolean;
}

export interface ConciliacionImportacionDto {
  id: string;
  estado: ResumenImportacionDto['estado'];
  pendientes: string[];
  diferencias: { cuenta: string; diferenciaCentimos: string }[];
}

interface TotalesImportacion {
  debeCentimos: string;
  haberCentimos: string;
  cuadra: boolean;
}

export interface PrevisualizacionImportacionDto
  extends
    TotalesImportacion,
    Pick<ConciliacionImportacionDto, 'diferencias' | 'pendientes'> {
  destinos?: Record<string, string | null>;
  id: string | null;
  version: number | null;
  dryRun: boolean;
  hash: string;
  ejercicio: number;
  mes: number;
}

export interface DetalleImportacionDto
  extends ResumenImportacionDto, TotalesImportacion {
  huellaRevision: string;
  pendientes: string[];
  filas: (FilaHistorica & { cuenta: string | null })[];
}

export function centimosHistoricos(valor: string): bigint {
  if (!importe.safeParse(valor).success)
    throw new RangeError('Importe decimal inválido');
  const [unidades, decimales] = valor.split('.');
  return BigInt(unidades) * 100n + BigInt(decimales);
}

export function validarSumasYSaldos(filas: readonly FilaHistorica[]) {
  let debe = 0n;
  let haber = 0n;
  for (const fila of filas) {
    const d = centimosHistoricos(fila.debe);
    const h = centimosHistoricos(fila.haber);
    if (d > 0n === h > 0n)
      throw new RangeError('Cada fila necesita un único lado positivo');
    debe += d;
    haber += h;
  }
  return { debeCentimos: debe, haberCentimos: haber, cuadra: debe === haber };
}

export function mapearCuentaExterna(
  externa: string,
  codigosImputables: ReadonlySet<string>,
  mapeos: ReadonlyMap<string, string>,
): string | null {
  const manual = mapeos.get(externa);
  if (manual) return codigosImputables.has(manual) ? manual : null;
  if (externa.startsWith('6290') || externa === '629') return null;
  for (let longitud = Math.min(externa.length, 12); longitud >= 4; longitud--) {
    const prefijo = externa.slice(0, longitud);
    if (codigosImputables.has(prefijo)) return prefijo;
  }
  return null;
}

export function conciliarImportacion(
  esperado: ReadonlyMap<string, bigint>,
  real: ReadonlyMap<string, bigint>,
) {
  return [...new Set([...esperado.keys(), ...real.keys()])]
    .sort()
    .map((cuenta) => ({
      cuenta,
      diferenciaCentimos:
        (real.get(cuenta) ?? 0n) - (esperado.get(cuenta) ?? 0n),
    }))
    .filter((fila) => fila.diferenciaCentimos !== 0n);
}

/** Peso en puntos básicos; el cociente se trunca hacia cero. */
export function pesoCuentaCajon(
  cajonCentimos: bigint,
  grupo62Centimos: bigint,
): bigint {
  if (cajonCentimos < 0n || grupo62Centimos < 0n)
    throw new RangeError('Saldos negativos');
  return grupo62Centimos === 0n
    ? 0n
    : (cajonCentimos * 10_000n) / grupo62Centimos;
}

/** Importación histórica: el borrador se confirma una vez. */
export const ESTADOS_IMPORTACION_HISTORICA = [
  'borrador',
  'confirmado',
] as const;
export type EstadoImportacionHistorica =
  (typeof ESTADOS_IMPORTACION_HISTORICA)[number];
export const IMPORTACION_HISTORICA_TRANSITIONS: Transiciones<EstadoImportacionHistorica> =
  {
    borrador: ['confirmado'],
    confirmado: [],
  };
