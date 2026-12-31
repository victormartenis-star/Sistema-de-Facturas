import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  acopiosSubcontrata,
  acopiosSubcontrataAplicaciones,
  budgetItems,
  budgets,
  certificacionesSubcontrata,
  changeOrderLineas,
  changeOrders,
  invoices,
  medicionesSubcontrata,
  medicionesSubcontrataLineas,
  stockArticles,
  stockLots,
  warehouses,
  type ContratoSubcontrata,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  amortizarAcopio,
  baseCertificacionMedida,
  cantidadesHistoricasEdt,
  centsToNumeric,
  evidenciaAutofacturaSchema,
  MedicionSubcontrataError,
  hoyMadrid,
  toCents,
  unidadesMedicion,
  unidadesMedicionTexto,
  valorarMedicionConSaldoInicial,
  type AcopioSubcontrataDto,
  type AcopioSubcontrataInput,
  type MedicionSubcontrataDto,
  type medicionSubcontrataSchema,
  type OrigenMedicionDto,
} from '@erp/shared';
import type { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import { verificarVersion } from '../../common/version';
import { imputacionesVigentesEdt } from './subcontratas-edt.repo';

type Acopio = typeof acopiosSubcontrata.$inferSelect;
type Contrato = ContratoSubcontrata;
type Linea = Omit<typeof medicionesSubcontrataLineas.$inferInsert, 'certId'>;
type Aplicacion = Omit<
  typeof acopiosSubcontrataAplicaciones.$inferInsert,
  'certId'
>;
type Origen = OrigenMedicionDto & {
  phaseId: string | null;
  cambioId: string | null;
  aprobado: string | null;
};
type DatosMedicion = z.output<typeof medicionSubcontrataSchema>;

const dinero = centsToNumeric;
const vigente = ['aprobada', 'pagada'] as const;
const acopioDto = (a: Acopio): AcopioSubcontrataDto => ({
  id: a.id,
  version: a.version,
  referencia: a.referencia,
  fecha: a.fecha,
  importe: dinero(a.importeCentimos),
  amortizado: dinero(a.amortizadoCentimos),
  pendiente: dinero(
    a.anuladoAt ? 0n : a.importeCentimos - a.amortizadoCentimos,
  ),
  certAltaId: a.certAltaId,
  anulado: a.anuladoAt !== null,
  budgetItemId: a.budgetItemId,
  articleId: a.articleId,
  lotId: a.lotId,
  warehouseId: a.warehouseId,
});

function medir<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof MedicionSubcontrataError)
      throw new UnprocessableEntityException({
        code: e.code,
        message: e.message,
      });
    throw e;
  }
}
function conflicto(code: string, message: string): never {
  throw new ConflictException({ code, message });
}
function datoNoValido(code: string, message: string): never {
  throw new UnprocessableEntityException({ code, message });
}

@Injectable()
export class SubcontratasMedicionService {
  constructor(private readonly audit: AuditService) {}

  async catalogo(db: DbOrTx, c: Contrato): Promise<Origen[]> {
    const base = await db
      .select({
        id: budgetItems.id,
        descripcion: budgetItems.name,
        unidad: budgetItems.unit,
        cantidad: budgetItems.quantity,
        precioUnitario: budgetItems.unitPrice,
        phaseId: budgetItems.phaseId,
      })
      .from(budgetItems)
      .innerJoin(budgets, eq(budgets.id, budgetItems.budgetId))
      .where(
        and(
          eq(budgets.companyId, c.companyId),
          eq(budgets.projectId, c.proyectoId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
          sql`${budgetItems.quantity} > 0 AND ${budgetItems.unitPrice} > 0`,
        ),
      );
    const cambios = await db
      .select({
        id: changeOrderLineas.id,
        descripcion: changeOrderLineas.descripcion,
        unidad: changeOrderLineas.unidad,
        cantidad: changeOrderLineas.cantidad,
        precioUnitario: changeOrderLineas.precioUnitario,
        phaseId: sql<
          string | null
        >`coalesce(${budgetItems.phaseId}, ${changeOrders.phaseId})`,
        clase: changeOrders.tipo,
        cambioId: changeOrders.id,
        aprobado: changeOrders.importeAprobado,
      })
      .from(changeOrderLineas)
      .innerJoin(
        changeOrders,
        eq(changeOrders.id, changeOrderLineas.changeOrderId),
      )
      .leftJoin(budgetItems, eq(budgetItems.id, changeOrderLineas.budgetItemId))
      .where(
        and(
          eq(changeOrders.companyId, c.companyId),
          eq(changeOrders.projectId, c.proyectoId),
          eq(changeOrders.estado, 'aprobado'),
          isNull(changeOrders.deletedAt),
          sql`${changeOrderLineas.cantidad} > 0 AND ${changeOrderLineas.precioUnitario} > 0`,
        ),
      );
    return [
      ...base.map(({ id, ...b }): Origen => ({
        ...b,
        origen: 'presupuesto',
        origenId: id,
        clase: 'presupuesto',
        cambioId: null,
        aprobado: null,
      })),
      ...cambios.map(({ id, ...m }): Origen => ({
        ...m,
        origen: 'cambio',
        origenId: id,
      })),
    ];
  }

  private filtroAcopios(c: Contrato) {
    return and(
      eq(acopiosSubcontrata.companyId, c.companyId),
      eq(acopiosSubcontrata.contractId, c.id),
    );
  }

  async listarAcopios(db: DbOrTx, c: Contrato) {
    return (
      await db
        .select()
        .from(acopiosSubcontrata)
        .where(this.filtroAcopios(c))
        .orderBy(desc(acopiosSubcontrata.fecha), desc(acopiosSubcontrata.id))
    ).map(acopioDto);
  }

  async registrarAcopio(tx: Tx, c: Contrato, d: AcopioSubcontrataInput) {
    if (d.fecha < c.fechaInicio || d.fecha > hoyMadrid()) {
      datoNoValido(
        'SUB_STOCK_DATE_INVALID',
        'Fecha del acopio fuera de la vigencia operativa',
      );
    }
    const empresa = c.companyId;
    if (
      d.budgetItemId &&
      !(await this.catalogo(tx, c)).some(
        (o) => o.origen === 'presupuesto' && o.origenId === d.budgetItemId,
      )
    ) {
      datoNoValido(
        'SUB_STOCK_BUDGET_INVALID',
        'La partida no pertenece al presupuesto activo de la obra',
      );
    }
    if (d.articleId) {
      const [articulo] = await tx
        .select({ id: stockArticles.id })
        .from(stockArticles)
        .where(
          and(
            eq(stockArticles.id, d.articleId),
            eq(stockArticles.companyId, empresa),
          ),
        );
      if (!articulo)
        datoNoValido(
          'SUB_STOCK_ARTICLE_INVALID',
          'Artículo fuera de la sociedad',
        );
    }
    if (d.lotId && d.articleId) {
      const [lote] = await tx
        .select({ id: stockLots.id })
        .from(stockLots)
        .where(
          and(
            eq(stockLots.id, d.lotId),
            eq(stockLots.companyId, empresa),
            eq(stockLots.articleId, d.articleId),
          ),
        );
      if (!lote)
        datoNoValido(
          'SUB_STOCK_LOT_INVALID',
          'Lote fuera del artículo o la sociedad',
        );
    }
    if (d.warehouseId) {
      const [almacen] = await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(
          and(
            eq(warehouses.id, d.warehouseId),
            eq(warehouses.companyId, empresa),
            or(
              isNull(warehouses.projectId),
              eq(warehouses.projectId, c.proyectoId),
            ),
          ),
        );
      if (!almacen)
        datoNoValido(
          'SUB_STOCK_WAREHOUSE_INVALID',
          'Almacén fuera de la obra o sociedad',
        );
    }
    const [a] = await tx
      .insert(acopiosSubcontrata)
      .values({
        companyId: empresa,
        contractId: c.id,
        projectId: c.proyectoId,
        fecha: d.fecha,
        referencia: d.referencia,
        importeCentimos: toCents(d.importe),
        budgetItemId: d.budgetItemId,
        articleId: d.articleId,
        lotId: d.lotId,
        warehouseId: d.warehouseId,
      })
      .onConflictDoNothing({
        target: [
          acopiosSubcontrata.companyId,
          acopiosSubcontrata.contractId,
          acopiosSubcontrata.referencia,
        ],
      })
      .returning();
    if (!a)
      conflicto(
        'SUB_STOCK_REFERENCE_USED',
        'Ya existe un acopio con esa referencia en el contrato',
      );
    const dto = acopioDto(a);
    await this.audit.registrar(tx, {
      entityType: 'acopio_subcontrata',
      entityId: a.id,
      action: 'create',
      newData: dto,
    });
    return dto;
  }

  async anularAcopio(
    tx: Tx,
    c: Contrato,
    id: string,
    motivo: string,
    version?: number,
  ) {
    const [a] = await tx
      .select()
      .from(acopiosSubcontrata)
      .where(and(this.filtroAcopios(c), eq(acopiosSubcontrata.id, id)))
      .for('update');
    if (!a)
      throw new NotFoundException({
        code: 'SUB_STOCK_NOT_FOUND',
        message: 'Acopio no encontrado',
      });
    verificarVersion(a.version, version);
    if (a.certAltaId || a.anuladoAt)
      conflicto(
        'SUB_STOCK_NOT_CANCELLABLE',
        'Solo se anula un acopio pendiente de certificar',
      );
    const [despues] = await tx
      .update(acopiosSubcontrata)
      .set({ anuladoAt: new Date(), version: a.version + 1 })
      .where(eq(acopiosSubcontrata.id, a.id))
      .returning();
    const dto = acopioDto(despues);
    await this.audit.registrar(tx, {
      entityType: 'acopio_subcontrata',
      entityId: id,
      action: 'update',
      oldData: acopioDto(a),
      newData: dto,
      meta: { motivo },
    });
    return dto;
  }

  async preparar(tx: Tx, c: Contrato, d: DatosMedicion) {
    const catalogo = await this.catalogo(tx, c);
    const historicas = d.lineas.some((l) => l.origen === 'presupuesto')
      ? cantidadesHistoricasEdt(
          (await imputacionesVigentesEdt(tx, c.companyId, c.proyectoId)).filter(
            (fila) => fila.contratoId === c.id,
          ),
        )
      : new Map<string, bigint>();
    const lineas: Linea[] = [];
    let obra = 0n;
    for (const l of d.lineas) {
      const o = catalogo.find(
        (x) => x.origen === l.origen && x.origenId === l.origenId,
      );
      if (!o)
        datoNoValido(
          'SUB_MEASUREMENT_SOURCE_INVALID',
          'La partida debe pertenecer al presupuesto activo o a un cambio aprobado de la obra',
        );
      const [previa] = await tx
        .select({
          cantidad: medicionesSubcontrataLineas.cantidadOrigen,
          precio: medicionesSubcontrataLineas.precio,
          importe: medicionesSubcontrataLineas.origenCentimos,
        })
        .from(medicionesSubcontrataLineas)
        .innerJoin(
          certificacionesSubcontrata,
          eq(certificacionesSubcontrata.id, medicionesSubcontrataLineas.certId),
        )
        .where(
          and(
            eq(medicionesSubcontrataLineas.companyId, c.companyId),
            eq(medicionesSubcontrataLineas.origenId, l.origenId),
            eq(certificacionesSubcontrata.contratoId, c.id),
            inArray(certificacionesSubcontrata.status, [...vigente]),
            isNull(certificacionesSubcontrata.deletedAt),
          ),
        )
        .orderBy(desc(certificacionesSubcontrata.numero))
        .limit(1);
      const precio = unidadesMedicion(o.precioUnitario);
      if (previa && previa.precio !== precio)
        conflicto(
          'SUB_MEASUREMENT_PRICE_CHANGED',
          'La partida ya tiene un precio certificado; registra un cambio aprobado',
        );
      const cantidadOrigen = unidadesMedicion(l.cantidadOrigen);
      const cantidadLimite = unidadesMedicion(o.cantidad);
      const inicial = historicas.get(l.origenId) ?? 0n;
      const v = medir(() =>
        valorarMedicionConSaldoInicial(
          cantidadOrigen,
          previa?.cantidad ?? inicial,
          cantidadLimite,
          precio,
          previa?.importe ?? 0n,
          inicial,
        ),
      );
      obra += v.importePeriodo;
      lineas.push({
        companyId: c.companyId,
        origenId: l.origenId,
        budgetItemId: l.origen === 'presupuesto' ? l.origenId : null,
        cambioLineaId: l.origen === 'cambio' ? l.origenId : null,
        clase: o.clase,
        descripcion: o.descripcion,
        unidad: o.unidad,
        phaseId: o.phaseId,
        precio,
        cantidadLimite,
        cantidadOrigen,
        cantidadPeriodo: v.cantidadPeriodo,
        origenCentimos: v.importeOrigen,
        periodoCentimos: v.importePeriodo,
      });
    }
    const ids = [
      ...(d.altasAcopio ?? []),
      ...d.amortizaciones.map((a) => a.acopioId),
    ];
    const acopios = ids.length
      ? await tx
          .select()
          .from(acopiosSubcontrata)
          .where(
            and(this.filtroAcopios(c), inArray(acopiosSubcontrata.id, ids)),
          )
      : [];
    const aplicaciones: Aplicacion[] = [];
    let altas = 0n;
    let amortizado = 0n;
    for (const id of ids) {
      const a = acopios.find((x) => x.id === id);
      if (!a || a.anuladoAt || a.fecha > d.periodoHasta)
        datoNoValido(
          'SUB_STOCK_UNAVAILABLE',
          'El acopio debe estar vigente en el contrato y el periodo',
        );
      const novedad = d.altasAcopio?.includes(id) ?? false;
      if (novedad === (a.certAltaId !== null))
        conflicto(
          'SUB_STOCK_STATE_INVALID',
          'El alta exige un acopio pendiente y la amortización exige un alta certificada',
        );
      let importeCentimos = a.importeCentimos;
      if (!novedad) {
        const regla = d.amortizaciones.find((x) => x.acopioId === id)!.regla;
        importeCentimos = medir(() =>
          amortizarAcopio(
            a.importeCentimos - a.amortizadoCentimos,
            obra,
            regla.tipo === 'importe'
              ? { importe: toCents(regla.importe) }
              : regla,
          ),
        );
        amortizado += importeCentimos;
      } else {
        altas += importeCentimos;
      }
      aplicaciones.push({
        companyId: c.companyId,
        acopioId: id,
        tipo: novedad ? 'alta' : 'amortizacion',
        importeCentimos,
        versionAcopio: a.version,
      });
    }
    const base = medir(() => baseCertificacionMedida(obra, altas, amortizado));
    return { obra, altas, amortizado, base, lineas, aplicaciones };
  }

  async guardar(
    tx: Tx,
    c: Contrato,
    certId: string,
    datos: Awaited<ReturnType<SubcontratasMedicionService['preparar']>>,
  ) {
    await tx.insert(medicionesSubcontrata).values({
      certId,
      companyId: c.companyId,
      contractId: c.id,
      projectId: c.proyectoId,
      obraCentimos: datos.obra,
      altasCentimos: datos.altas,
      amortizadoCentimos: datos.amortizado,
    });
    if (datos.lineas.length)
      await tx
        .insert(medicionesSubcontrataLineas)
        .values(datos.lineas.map((l) => ({ ...l, certId })));
    if (datos.aplicaciones.length)
      await tx
        .insert(acopiosSubcontrataAplicaciones)
        .values(datos.aplicaciones.map((a) => ({ ...a, certId })));
    await this.audit.registrar(tx, {
      entityType: 'medicion_subcontrata',
      entityId: certId,
      action: 'create',
      newData: await this.dto(tx, c.companyId, certId),
    });
  }

  async fila(db: DbOrTx, companyId: string, certId: string) {
    const [m] = await db
      .select()
      .from(medicionesSubcontrata)
      .where(
        and(
          eq(medicionesSubcontrata.companyId, companyId),
          eq(medicionesSubcontrata.certId, certId),
        ),
      );
    return m;
  }

  private lineas(db: DbOrTx, companyId: string, certId: string) {
    return db
      .select()
      .from(medicionesSubcontrataLineas)
      .where(
        and(
          eq(medicionesSubcontrataLineas.companyId, companyId),
          eq(medicionesSubcontrataLineas.certId, certId),
        ),
      )
      .orderBy(medicionesSubcontrataLineas.origenId);
  }
  private aplicaciones(db: DbOrTx, companyId: string, certId: string) {
    return db
      .select()
      .from(acopiosSubcontrataAplicaciones)
      .where(
        and(
          eq(acopiosSubcontrataAplicaciones.companyId, companyId),
          eq(acopiosSubcontrataAplicaciones.certId, certId),
        ),
      )
      .orderBy(acopiosSubcontrataAplicaciones.acopioId);
  }

  async dto(
    db: DbOrTx,
    companyId: string,
    certId: string,
  ): Promise<MedicionSubcontrataDto | null> {
    const m = await this.fila(db, companyId, certId);
    if (!m) return null;
    const lineas = await this.lineas(db, companyId, certId);
    const apps = await this.aplicaciones(db, companyId, certId);
    return {
      certId,
      obra: dinero(m.obraCentimos),
      altasAcopio: dinero(m.altasCentimos),
      amortizacion: dinero(m.amortizadoCentimos),
      base: dinero(m.obraCentimos + m.altasCentimos - m.amortizadoCentimos),
      facturaId: m.facturaId,
      asientoId: m.asientoId,
      liberacionId: m.liberacionId,
      autofactura: m.autofactura
        ? evidenciaAutofacturaSchema.parse(m.autofactura)
        : null,
      lineas: lineas.map((l) => ({
        lineaMedicionId: l.id,
        phaseId: l.phaseId,
        origen: l.cambioLineaId ? 'cambio' : 'presupuesto',
        origenId: l.origenId,
        clase: l.clase,
        descripcion: l.descripcion,
        unidad: l.unidad,
        cantidad: unidadesMedicionTexto(l.cantidadLimite),
        precioUnitario: unidadesMedicionTexto(l.precio),
        cantidadOrigen: unidadesMedicionTexto(l.cantidadOrigen),
        cantidadPeriodo: unidadesMedicionTexto(l.cantidadPeriodo),
        importeOrigen: dinero(l.origenCentimos),
        importePeriodo: dinero(l.periodoCentimos),
      })),
      acopios: apps.map((a) => ({
        acopioId: a.acopioId,
        tipo: a.tipo,
        importe: dinero(a.importeCentimos),
      })),
    };
  }

  /** Serializa el consumo de cambios aprobados entre contratos de una obra. */
  async validarFuentes(tx: Tx, c: Contrato, certId: string) {
    const lineas = await this.lineas(tx, c.companyId, certId);
    if (lineas.length === 0) return;
    const catalogo = await this.catalogo(tx, c);
    const cambios = new Map<string, typeof lineas>();
    for (const l of lineas) {
      const o = catalogo.find((x) => x.origenId === l.origenId);
      if (
        !o ||
        unidadesMedicion(o.precioUnitario) !== l.precio ||
        unidadesMedicion(o.cantidad) < l.cantidadOrigen
      )
        conflicto(
          'SUB_MEASUREMENT_SOURCE_CHANGED',
          'La partida cambió desde el borrador; vuelve a medir',
        );
      if (o.cambioId) {
        const grupo = cambios.get(o.cambioId) ?? [];
        grupo.push(l);
        cambios.set(o.cambioId, grupo);
      }
    }
    const bases = lineas.filter((l) => l.budgetItemId !== null);
    if (bases.length > 0) {
      const ids = bases.map((l) => l.origenId);
      const partidas = await tx
        .select({
          id: budgetItems.id,
          cantidad: budgetItems.quantity,
          precio: budgetItems.unitPrice,
        })
        .from(budgetItems)
        .where(inArray(budgetItems.id, ids))
        .orderBy(budgetItems.id)
        .for('update');
      const consumo = await tx
        .select({
          id: medicionesSubcontrataLineas.origenId,
          cantidad: sql<string>`sum(${medicionesSubcontrataLineas.cantidadPeriodo})::text`,
        })
        .from(medicionesSubcontrataLineas)
        .innerJoin(
          certificacionesSubcontrata,
          eq(certificacionesSubcontrata.id, medicionesSubcontrataLineas.certId),
        )
        .where(
          and(
            eq(medicionesSubcontrataLineas.companyId, c.companyId),
            inArray(medicionesSubcontrataLineas.origenId, ids),
            inArray(certificacionesSubcontrata.status, [...vigente]),
            isNull(certificacionesSubcontrata.deletedAt),
          ),
        )
        .groupBy(medicionesSubcontrataLineas.origenId);
      const porPartida = new Map(
        consumo.map((l) => [l.id, BigInt(l.cantidad)]),
      );
      const historicas = cantidadesHistoricasEdt(
        await imputacionesVigentesEdt(tx, c.companyId, c.proyectoId),
      );
      for (const l of bases) {
        const actual = partidas.find((p) => p.id === l.origenId);
        if (!actual || unidadesMedicion(actual.precio) !== l.precio)
          conflicto(
            'SUB_MEASUREMENT_SOURCE_CHANGED',
            'La partida cambió desde el borrador; vuelve a medir',
          );
        if (
          (historicas.get(l.origenId) ?? 0n) +
            (porPartida.get(l.origenId) ?? 0n) +
            l.cantidadPeriodo >
          unidadesMedicion(actual.cantidad)
        )
          datoNoValido(
            'SUB_MEASUREMENT_EXCESS',
            'Las unidades de presupuesto ya se han consumido en la obra',
          );
      }
    }
    for (const [cambioId, grupo] of [...cambios].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const [cambio] = await tx
        .select({ aprobado: changeOrders.importeAprobado })
        .from(changeOrders)
        .where(
          and(
            eq(changeOrders.id, cambioId),
            eq(changeOrders.companyId, c.companyId),
            eq(changeOrders.projectId, c.proyectoId),
            eq(changeOrders.estado, 'aprobado'),
            isNull(changeOrders.deletedAt),
          ),
        )
        .for('update');
      if (!cambio || cambio.aprobado === null)
        conflicto(
          'SUB_MEASUREMENT_SOURCE_CHANGED',
          'El cambio debe seguir aprobado y tener un importe autorizado',
        );
      const actuales = await tx
        .select({
          id: changeOrderLineas.id,
          cantidad: changeOrderLineas.cantidad,
          precio: changeOrderLineas.precioUnitario,
        })
        .from(changeOrderLineas)
        .where(
          and(
            eq(changeOrderLineas.changeOrderId, cambioId),
            inArray(
              changeOrderLineas.id,
              grupo.map((l) => l.origenId),
            ),
          ),
        )
        .orderBy(changeOrderLineas.id)
        .for('share');
      const consumo = await tx
        .select({
          id: medicionesSubcontrataLineas.origenId,
          cantidad: sql<string>`sum(${medicionesSubcontrataLineas.cantidadPeriodo})::text`,
          importe: sql<string>`sum(${medicionesSubcontrataLineas.periodoCentimos})::text`,
        })
        .from(medicionesSubcontrataLineas)
        .innerJoin(
          certificacionesSubcontrata,
          eq(certificacionesSubcontrata.id, medicionesSubcontrataLineas.certId),
        )
        .innerJoin(
          changeOrderLineas,
          eq(changeOrderLineas.id, medicionesSubcontrataLineas.cambioLineaId),
        )
        .where(
          and(
            eq(medicionesSubcontrataLineas.companyId, c.companyId),
            eq(changeOrderLineas.changeOrderId, cambioId),
            inArray(certificacionesSubcontrata.status, [...vigente]),
            isNull(certificacionesSubcontrata.deletedAt),
          ),
        )
        .groupBy(medicionesSubcontrataLineas.origenId);
      const total = consumo.reduce(
        (suma, l) => suma + BigInt(l.importe),
        grupo.reduce((suma, l) => suma + l.periodoCentimos, 0n),
      );
      if (total > toCents(cambio.aprobado))
        datoNoValido(
          'SUB_CHANGE_BUDGET_EXHAUSTED',
          'La valoración acumulada supera el importe aprobado del cambio',
        );
      for (const l of grupo) {
        const actual = actuales.find((p) => p.id === l.origenId);
        if (
          !actual ||
          unidadesMedicion(actual.precio) !== l.precio ||
          unidadesMedicion(actual.cantidad) < l.cantidadOrigen
        )
          conflicto(
            'SUB_MEASUREMENT_SOURCE_CHANGED',
            'La partida cambió desde el borrador; vuelve a medir',
          );
        const cantidad = BigInt(
          consumo.find((x) => x.id === l.origenId)?.cantidad ?? '0',
        );
        if (cantidad + l.cantidadPeriodo > unidadesMedicion(actual.cantidad))
          datoNoValido(
            'SUB_MEASUREMENT_EXCESS',
            'Las unidades aprobadas del cambio ya se han consumido',
          );
      }
    }
  }

  async aplicarAcopios(tx: Tx, c: Contrato, certId: string, revertir = false) {
    for (const movimiento of await this.aplicaciones(tx, c.companyId, certId)) {
      const [a] = await tx
        .select()
        .from(acopiosSubcontrata)
        .where(
          and(
            this.filtroAcopios(c),
            eq(acopiosSubcontrata.id, movimiento.acopioId),
          ),
        )
        .for('update');
      if (
        !a ||
        a.anuladoAt ||
        (!revertir && a.version !== movimiento.versionAcopio)
      )
        conflicto(
          'SUB_STOCK_VERSION_CONFLICT',
          'El acopio cambió desde que se preparó la certificación',
        );
      const alta = movimiento.tipo === 'alta';
      if (
        alta &&
        (revertir
          ? a.certAltaId !== certId || a.amortizadoCentimos !== 0n
          : a.certAltaId !== null)
      )
        conflicto(
          'SUB_STOCK_STATE_INVALID',
          'El acopio no se encuentra en el estado esperado',
        );
      if (!alta && !revertir) {
        const [facturada] = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, c.companyId),
              eq(invoices.certSubcontrataId, a.certAltaId!),
              inArray(invoices.status, [...vigente]),
              isNull(invoices.deletedAt),
            ),
          );
        if (!facturada)
          conflicto(
            'SUB_STOCK_NOT_BILLED',
            'Contabiliza primero la factura que reconoce el acopio',
          );
      }
      const amortizadoCentimos =
        a.amortizadoCentimos +
        (alta ? 0n : (revertir ? -1n : 1n) * movimiento.importeCentimos);
      if (amortizadoCentimos < 0n || amortizadoCentimos > a.importeCentimos)
        conflicto(
          'SUB_STOCK_BALANCE_CHANGED',
          'El movimiento supera el saldo disponible',
        );
      const [despues] = await tx
        .update(acopiosSubcontrata)
        .set({
          certAltaId: alta ? (revertir ? null : certId) : a.certAltaId,
          amortizadoCentimos,
          version: a.version + 1,
        })
        .where(eq(acopiosSubcontrata.id, a.id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'acopio_subcontrata',
        entityId: a.id,
        action: 'update',
        oldData: acopioDto(a),
        newData: acopioDto(despues),
        meta: { certId, tipo: movimiento.tipo, revertir },
      });
    }
  }

  async lineasFactura(
    db: DbOrTx,
    companyId: string,
    certId: string,
    proyecto: string,
    vatPct: number,
  ) {
    const medida = await this.fila(db, companyId, certId);
    if (!medida) return null;
    const lineas = (await this.lineas(db, companyId, certId))
      .filter((l) => l.periodoCentimos > 0n)
      .map((l) => ({
        description: l.descripcion.slice(0, 300),
        baseAmount: Number(dinero(l.periodoCentimos)),
        vatPct,
        projectId: proyecto as string | null,
        phaseId: l.phaseId,
      }));
    if (lineas.length === 0)
      lineas.push({
        description: 'Acopio de la obra',
        baseAmount: 0,
        vatPct,
        projectId: proyecto,
        phaseId: null,
      });
    const netoAcopio = medida.altasCentimos - medida.amortizadoCentimos;
    if (netoAcopio !== 0n)
      lineas.push({
        description: 'Acopios reconocidos menos amortización del periodo',
        baseAmount: Number(dinero(netoAcopio)),
        vatPct,
        projectId: null,
        phaseId: null,
      });
    return lineas;
  }
}
