import { and, eq, isNull, ne } from 'drizzle-orm';
import {
  categories,
  corporateTaxReturns,
  trabajadores,
  type Tx,
} from '@erp/db';
import {
  movimientoMasa,
  notaInmovilizado,
  notaPeriodoMedioPago,
  notaPlantilla,
  notaSaldos,
  notaSituacionFiscal,
  pmpIcac,
  toCents,
  type CodigoNota,
  type CuentasAnualesDto,
} from '@erp/shared';
import type { ContabilidadService } from '../contabilidad/contabilidad.service';
import type { Ambito55 } from '../fase55/ambito';
import { leerCartera } from '../fase55/cartera';
import { notaVinculadas } from '../fase60/lectura';
import { corteDe } from './comun';

/** Cuentas de balance que son instrumentos financieros. */
const FINANCIEROS_ACTIVO = ['24', '25', '26', '43', '44', '53', '54', '57'];
const FINANCIEROS_PASIVO = ['16', '17', '18', '40', '41', '51', '52', '56'];

/** Cifras de las notas, calculadas del mayor y de los módulos del ERP. */
export async function leerDatosNotas(
  tx: Tx,
  contabilidad: ContabilidadService,
  a: Ambito55,
  ejercicio: number,
  e: CuentasAnualesDto,
) {
  const corte = corteDe(ejercicio);
  const movimientos = (
    await contabilidad.movimientosPorOrigen(tx, a.companyId, ejercicio)
  ).map((m) => ({
    ...m,
    origen:
      m.origen === 'apertura' || m.origen === 'cierre'
        ? m.origen
        : ('otro' as const),
  }));
  const masa = (
    incluye: (cuenta: string) => boolean,
    naturaleza: 'deudora' | 'acreedora',
  ) => movimientoMasa(movimientos, incluye, naturaleza);
  const pmp = async (anio: number, hasta: string) =>
    pmpIcac(await leerCartera(tx, a, `${anio}-01-01`, hasta));
  const [modelo200] = await tx
    .select({ cuota: corporateTaxReturns.dueCents })
    .from(corporateTaxReturns)
    .where(
      and(
        eq(corporateTaxReturns.companyId, a.companyId),
        eq(corporateTaxReturns.model, '200'),
        eq(corporateTaxReturns.year, ejercicio),
        ne(corporateTaxReturns.status, 'anulado'),
      ),
    );
  const personal = await tx
    .select({
      alta: trabajadores.fechaAlta,
      baja: trabajadores.fechaBaja,
      sexo: trabajadores.sexo,
      categoria: categories.name,
    })
    .from(trabajadores)
    .leftJoin(
      categories,
      and(
        eq(categories.companyId, trabajadores.companyId),
        eq(categories.id, trabajadores.categoryId),
      ),
    )
    .where(
      and(
        eq(trabajadores.companyId, a.companyId),
        eq(trabajadores.tipo, 'propio'),
        isNull(trabajadores.deletedAt),
      ),
    );
  const b = e.balance;
  const activo = [...b.activoNoCorriente.cuentas, ...b.activoCorriente.cuentas];
  const pasivo = [...b.pasivoNoCorriente.cuentas, ...b.pasivoCorriente.cuentas];
  const alquileres = masa((c) => c.startsWith('621'), 'deudora');
  const avales = e.memoria.notas.find((n) => n.numero === 7)?.cifras;
  const plantilla = notaPlantilla(personal, ejercicio);
  const periodoMedioPago = notaPeriodoMedioPago(
    await pmp(ejercicio, corte),
    await pmp(ejercicio - 1, `${ejercicio - 1}-12-31`),
  );
  const datos: Partial<Record<CodigoNota, unknown>> = {
    aplicacion_resultado: e.aplicacion,
    inmovilizado: notaInmovilizado({
      coste: masa(
        (c) => c.startsWith('2') && !c.startsWith('28') && !c.startsWith('29'),
        'deudora',
      ),
      amortizacion: masa((c) => c.startsWith('28'), 'acreedora'),
    }),
    arrendamientos: { gastoCentimos: toCents(alquileres.final) },
    instrumentos_financieros: {
      activo: notaSaldos(activo, FINANCIEROS_ACTIVO),
      pasivo: notaSaldos(pasivo, FINANCIEROS_PASIVO),
    },
    existencias: notaSaldos(activo, ['3']),
    situacion_fiscal: {
      ...notaSituacionFiscal({
        resultadoAntesImpuestosCentimos: toCents(e.pyg.resultadoAntesImpuestos),
        resultadoCentimos: toCents(e.pyg.resultado),
        modelo200Centimos: modelo200?.cuota ?? null,
      }),
      saldosDeudores: notaSaldos(activo, ['47']),
      saldosAcreedores: notaSaldos(pasivo, ['47']),
    },
    periodo_medio_pago: periodoMedioPago,
    operaciones_vinculadas: await notaVinculadas(
      tx,
      a.companyId,
      ejercicio,
      corte,
    ),
    avales_garantias: avales
      ? {
          emitidosCentimos: toCents(avales.emitidosSaldoVivo ?? 0),
          recibidosCentimos: toCents(avales.recibidosSaldoVivo ?? 0),
        }
      : null,
    plantilla,
  };
  return {
    datos,
    pmpCobertura: periodoMedioPago.actual.cobertura,
    trabajadoresSinFecha: plantilla.sinFecha,
    plantillaSinSexoCentesimas: plantilla.sinSexoCentesimas,
  };
}
