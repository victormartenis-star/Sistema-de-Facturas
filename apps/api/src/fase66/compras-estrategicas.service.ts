import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  contacts,
  frameworkAgreements,
  priceBankIndices,
  priceBankItems,
  procurementExceptions,
  procurementKpisMonthly,
  projects,
  supplierEvaluations,
  type DbOrTx,
} from '@erp/db';
import {
  UMBRALES_COMPRAS,
  actualizarPrecioConIndice,
  addDays,
  addMonths,
  concentracionProveedores,
  desviacionPrecio,
  normalizarConcepto,
  precioReferencia,
  rappelDevengado,
  sumarAhorros,
  hoyMadrid,
  type AcuerdosMarcoQuery,
  type BancoPreciosQuery,
  type ExcepcionesCompraQuery,
  type TramoRappel,
} from '@erp/shared';
import { obraNoEncontrada } from '../common/acceso-obra';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { noEncontrado } from '../fase64/comun';
import { FACTURA_COMPRA_FIRME, mesDe } from './comun';
import { cargarLotes, type Lote } from './lotes';

const LIMITE_BANCO = 500;

/** Lecturas de la Fase 66: banco de precios, cuadro de compras y alertas. */
@Injectable()
export class ComprasEstrategicasService {
  constructor(private readonly dbs: DbService) {}

  /**
   * GET /compras/banco-precios. Con `serie`, cada precio se lleva al último
   * índice de esa serie; con `unidad`, se da la referencia de mercado. El
   * jefe de obra ve los precios sin obra y los de sus obras.
   */
  async banco(q: BancoPreciosQuery) {
    const companyId = this.dbs.getCompanyId();
    const accesibles = await this.dbs.getObrasAccesibles();
    if (q.projectId && accesibles !== null && !accesibles.includes(q.projectId))
      throw obraNoEncontrada();
    const t = priceBankItems;
    const filtros: SQL[] = [eq(t.companyId, companyId), isNull(t.voidedAt)];
    if (accesibles !== null)
      filtros.push(
        accesibles.length
          ? or(isNull(t.projectId), inArray(t.projectId, accesibles))!
          : isNull(t.projectId),
      );
    if (q.q)
      filtros.push(
        ilike(t.conceptKey, `%${escaparLike(normalizarConcepto(q.q))}%`),
      );
    if (q.unidad)
      filtros.push(sql`lower(${t.unit}) = ${q.unidad.toLowerCase()}`);
    if (q.familia) filtros.push(eq(t.family, q.familia));
    if (q.zona) filtros.push(eq(t.zone, q.zona));
    if (q.proveedorId) filtros.push(eq(t.contactId, q.proveedorId));
    if (q.projectId) filtros.push(eq(t.projectId, q.projectId));
    if (q.desde) filtros.push(gte(t.priceDate, q.desde));
    if (q.hasta) filtros.push(lte(t.priceDate, q.hasta));
    const filas = await this.dbs.db
      .select({
        p: t,
        proveedor: contacts.legalName,
        codigoObra: projects.code,
      })
      .from(t)
      .leftJoin(contacts, eq(contacts.id, t.contactId))
      .leftJoin(projects, eq(projects.id, t.projectId))
      .where(and(...filtros))
      .orderBy(desc(t.priceDate), asc(t.id))
      .limit(LIMITE_BANCO + 1);
    const recortado = filas.length > LIMITE_BANCO;
    const items = filas.slice(0, LIMITE_BANCO);

    let serie: {
      serie: string;
      periodo: string;
      valorMilesimas: bigint;
    } | null = null;
    let indiceDe: (fecha: string) => bigint | null = () => null;
    if (q.serie) {
      const indices = await this.dbs.db
        .select({
          period: priceBankIndices.period,
          value: priceBankIndices.valueMilli,
        })
        .from(priceBankIndices)
        .where(
          and(
            eq(priceBankIndices.companyId, companyId),
            eq(priceBankIndices.series, q.serie),
          ),
        )
        .orderBy(asc(priceBankIndices.period));
      const ultimo = indices.at(-1);
      if (ultimo)
        serie = {
          serie: q.serie,
          periodo: ultimo.period,
          valorMilesimas: ultimo.value,
        };
      // Índice del mes del precio o, si falta, del último mes anterior.
      indiceDe = (fecha) => {
        const mes = fecha.slice(0, 7);
        let v: bigint | null = null;
        for (const i of indices) if (i.period <= mes) v = i.value;
        return v;
      };
    }
    let sinIndice = 0;
    const respuesta = items.map(({ p, proveedor, codigoObra }) => {
      let actualizado: bigint | null = null;
      if (serie) {
        const origen = indiceDe(p.priceDate);
        if (origen === null) sinIndice++;
        else
          actualizado = actualizarPrecioConIndice(
            p.unitPriceCents,
            origen,
            serie.valorMilesimas,
          );
      }
      return {
        id: p.id,
        origen: p.source,
        concepto: p.concept,
        unidad: p.unit,
        familia: p.family,
        zona: p.zone,
        fecha: p.priceDate,
        precioCentimos: p.unitPriceCents,
        precioActualizadoCentimos: actualizado,
        cantidadMilesimas: p.quantityMilli,
        proveedor: p.contactId ? { id: p.contactId, nombre: proveedor } : null,
        obra: p.projectId ? { id: p.projectId, codigo: codigoObra } : null,
        version: p.version,
      };
    });
    const muestra = respuesta
      .map((x) => (serie ? x.precioActualizadoCentimos : x.precioCentimos))
      .filter((x): x is bigint => x !== null);
    return dto55({
      items: respuesta,
      recortado,
      serie,
      sinIndice,
      // Solo hay referencia si se compara lo mismo: una unidad concreta.
      referencia: q.unidad ? precioReferencia(muestra) : null,
    });
  }

  /** GET /compras/indices/:serie */
  async indices(serie: string) {
    const filas = await this.dbs.db
      .select()
      .from(priceBankIndices)
      .where(
        and(
          eq(priceBankIndices.companyId, this.dbs.getCompanyId()),
          eq(priceBankIndices.series, serie),
        ),
      )
      .orderBy(asc(priceBankIndices.period));
    return dto55(filas.map(indiceDto));
  }

  /** GET /compras/proveedores/:id/evaluaciones, la vigente primero. */
  async evaluaciones(contactId: string) {
    const companyId = this.dbs.getCompanyId();
    await exigirProveedor(this.dbs.db, companyId, contactId);
    const filas = await this.dbs.db
      .select()
      .from(supplierEvaluations)
      .where(
        and(
          eq(supplierEvaluations.companyId, companyId),
          eq(supplierEvaluations.contactId, contactId),
        ),
      )
      .orderBy(
        desc(supplierEvaluations.evaluatedOn),
        desc(supplierEvaluations.createdAt),
      );
    return dto55(filas.map(evaluacionDto));
  }

  /** GET /compras/acuerdos-marco, con el volumen y el rappel devengado hoy. */
  async acuerdos(q: AcuerdosMarcoQuery) {
    const t = frameworkAgreements;
    const filtros: SQL[] = [eq(t.companyId, this.dbs.getCompanyId())];
    if (q.estado) filtros.push(eq(t.status, q.estado));
    if (q.proveedorId) filtros.push(eq(t.contactId, q.proveedorId));
    const filas = await this.dbs.db
      .select({ a: t, proveedor: contacts.legalName })
      .from(t)
      .innerJoin(contacts, eq(contacts.id, t.contactId))
      .where(and(...filtros))
      .orderBy(asc(t.code));
    const hoy = hoyMadrid();
    const r = [];
    for (const f of filas)
      r.push(await this.conRappel(this.dbs.db, f.a, f.proveedor, hoy));
    return dto55(r);
  }

  /** GET /compras/acuerdos-marco/:id */
  async acuerdo(id: string) {
    const [f] = await this.dbs.db
      .select({ a: frameworkAgreements, proveedor: contacts.legalName })
      .from(frameworkAgreements)
      .innerJoin(contacts, eq(contacts.id, frameworkAgreements.contactId))
      .where(
        and(
          eq(frameworkAgreements.companyId, this.dbs.getCompanyId()),
          eq(frameworkAgreements.id, id),
        ),
      );
    if (!f) throw acuerdoNoEncontrado();
    return dto55(
      await this.conRappel(this.dbs.db, f.a, f.proveedor, hoyMadrid()),
    );
  }

  /** Acuerdo con lo comprado desde su inicio hasta hoy (o su fin) y su rappel. */
  async conRappel(
    ex: DbOrTx,
    a: typeof frameworkAgreements.$inferSelect,
    proveedor: string,
    hoy: string,
  ) {
    const hasta = a.endDate < hoy ? a.endDate : hoy;
    const volumen =
      a.startDate > hasta
        ? 0n
        : await volumenCompras(
            ex,
            a.companyId,
            a.contactId,
            a.startDate,
            hasta,
          );
    return {
      ...acuerdoDto(a),
      proveedor: { id: a.contactId, nombre: proveedor },
      vencido: a.endDate < hoy,
      rappel:
        a.status === 'cancelado'
          ? null
          : rappelDevengado(volumen, a.rappelTiers as TramoRappel[]),
    };
  }

  /** GET /compras/excepciones */
  async excepciones(q: ExcepcionesCompraQuery) {
    const t = procurementExceptions;
    const filtros: SQL[] = [eq(t.companyId, this.dbs.getCompanyId())];
    if (q.estado) filtros.push(eq(t.status, q.estado));
    const filas = await this.dbs.db
      .select()
      .from(t)
      .where(and(...filtros))
      .orderBy(desc(t.createdAt));
    return dto55(filas.map(excepcionDto));
  }

  /**
   * GET /compras/indicadores. Un mes cerrado devuelve lo congelado y su
   * huella; uno abierto se calcula al momento.
   */
  async indicadores(periodo?: string) {
    const m = mesDe(periodo);
    const [cerrado] = await this.dbs.db
      .select()
      .from(procurementKpisMonthly)
      .where(
        and(
          eq(procurementKpisMonthly.companyId, this.dbs.getCompanyId()),
          eq(procurementKpisMonthly.period, m.periodo),
        ),
      );
    if (cerrado)
      return {
        ...(cerrado.summary as object),
        cerrado: true,
        huella: cerrado.fingerprint,
      };
    return {
      ...dto55(await this.calcularIndicadores(this.dbs.db, m.periodo)),
      cerrado: false,
      huella: null,
    };
  }

  /** El cuadro de compras de un mes: ahorro, disciplina, concentración y rappel. */
  async calcularIndicadores(ex: DbOrTx, periodo: string) {
    const companyId = this.dbs.getCompanyId();
    const m = mesDe(periodo);
    const lotes = await cargarLotes(ex, companyId, m);
    const grupo = <K>(clave: (l: Lote) => K) => {
      const g = new Map<K, Lote[]>();
      for (const l of lotes) g.set(clave(l), [...(g.get(clave(l)) ?? []), l]);
      return [...g.entries()].map(([k, ls]) => ({
        clave: k,
        lotes: ls.length,
        ahorro: sumarAhorros(ls.map((l) => l.ahorro)),
      }));
    };
    const desde12 = addMonths(m.desde, -11);
    const compras = await ex.execute<{
      contact_id: string;
      importe: string;
    }>(sql`
      SELECT contact_id, round(sum(base_amount) * 100)::bigint::text AS importe
      FROM invoices
      WHERE company_id = ${companyId} AND ${FACTURA_COMPRA_FIRME}
        AND issue_date BETWEEN ${desde12} AND ${m.hasta}
      GROUP BY contact_id`);
    const c = concentracionProveedores(
      compras.rows.map((r) => ({
        contactId: r.contact_id,
        importeCents: BigInt(r.importe),
      })),
    );
    const evaluaciones = await ultimasEvaluaciones(ex, companyId, m.hasta);
    const nombres = await nombresDe(
      ex,
      companyId,
      c.top.map((x) => x.contactId),
    );
    const acuerdos = await ex
      .select()
      .from(frameworkAgreements)
      .where(
        and(
          eq(frameworkAgreements.companyId, companyId),
          eq(frameworkAgreements.status, 'vigente'),
          lte(frameworkAgreements.startDate, m.hasta),
          gte(frameworkAgreements.endDate, m.desde),
        ),
      );
    let rappel = 0n;
    for (const a of acuerdos) {
      const hasta = a.endDate < m.hasta ? a.endDate : m.hasta;
      rappel += rappelDevengado(
        await volumenCompras(ex, companyId, a.contactId, a.startDate, hasta),
        a.rappelTiers as TramoRappel[],
      ).rappelCents;
    }
    return {
      periodo: m.periodo,
      desde: m.desde,
      hasta: m.hasta,
      lotes,
      ahorro: sumarAhorros(lotes.map((l) => l.ahorro)),
      porObra: grupo((l) => `${l.projectId}|${l.codigoObra}`).map(
        ({ clave, ...g }) => ({
          projectId: clave.split('|')[0]!,
          codigoObra: clave.split('|')[1]!,
          ...g,
        }),
      ),
      porComprador: grupo((l) => l.compradorId).map(({ clave, ...g }) => ({
        compradorId: clave,
        ...g,
      })),
      disciplina: {
        lotes: lotes.length,
        conPocasOfertas: lotes.filter(
          (l) => l.disciplina.numeroOfertas < UMBRALES_COMPRAS.minimoOfertas,
        ).length,
        noMasBarato: lotes.filter((l) => l.disciplina.noMasBarato).length,
        sinJustificar: lotes.filter((l) => l.disciplina.sinJustificar.length)
          .length,
      },
      concentracion: {
        desde: desde12,
        hasta: m.hasta,
        ...c,
        top: c.top.map((x) => {
          const e = evaluaciones.get(x.contactId);
          return {
            ...x,
            nombre: nombres.get(x.contactId) ?? null,
            familia: e?.family ?? null,
            resultado: e?.result ?? null,
            // Otros proveedores homologados de la misma familia.
            alternativas: e?.family
              ? [...evaluaciones.entries()].filter(
                  ([id, o]) =>
                    id !== x.contactId &&
                    o.family === e.family &&
                    o.result === 'homologado',
                ).length
              : null,
          };
        }),
      },
      acuerdos: { vigentes: acuerdos.length, rappelDevengadoCents: rappel },
    };
  }

  /**
   * GET /compras/alertas: lotes sin justificar del último año, pedidos
   * recientes caros o a proveedores mal evaluados y dependencia alta.
   */
  async alertas() {
    const companyId = this.dbs.getCompanyId();
    const ex = this.dbs.db;
    const hoy = hoyMadrid();
    const desdePedidos = addDays(hoy, -UMBRALES_COMPRAS.diasAlertasPedidos);
    const alertas: Record<string, unknown>[] = [];

    for (const l of await cargarLotes(ex, companyId, {
      desde: addMonths(hoy, -12),
      hasta: hoy,
    }))
      if (l.disciplina.sinJustificar.length)
        alertas.push({
          tipo: 'lote_sin_justificar',
          lote: l.lote,
          loteId: l.id,
          obra: { id: l.projectId, codigo: l.codigoObra },
          titulo: l.titulo,
          fecha: l.fecha,
          numeroOfertas: l.disciplina.numeroOfertas,
          incumple: l.disciplina.sinJustificar,
        });

    const lineas = await ex.execute<{
      id: string;
      pedido: string;
      fecha: string;
      contact_id: string;
      unidad: string;
      descripcion: string;
      precio: string;
      quote: string | null;
    }>(sql`
      SELECT l.id, po.order_number AS pedido, po.order_date::text AS fecha, po.contact_id,
        l.unit AS unidad, l.description AS descripcion,
        round(l.unit_price * 100)::bigint::text AS precio, l.rfq_quote_id::text AS quote
      FROM purchase_order_lines l
      JOIN purchase_orders po ON po.id = l.order_id
      WHERE po.company_id = ${companyId} AND po.deleted_at IS NULL AND po.status <> 'anulado'
        AND po.order_date >= ${desdePedidos}
      ORDER BY po.order_date, po.order_number, l.line_no`);
    const conClave = lineas.rows.map((l) => ({
      ...l,
      clave: `${l.unidad.toLowerCase()}|${normalizarConcepto(l.descripcion)}`,
    }));
    if (conClave.length) {
      const muestras = await ex
        .select({
          unit: priceBankItems.unit,
          key: priceBankItems.conceptKey,
          ref: priceBankItems.sourceRef,
          precio: priceBankItems.unitPriceCents,
        })
        .from(priceBankItems)
        .where(
          and(
            eq(priceBankItems.companyId, companyId),
            isNull(priceBankItems.voidedAt),
            inArray(priceBankItems.conceptKey, [
              ...new Set(
                conClave.map((l) => l.clave.split('|').slice(1).join('|')),
              ),
            ]),
          ),
        );
      for (const l of conClave) {
        // El precio del propio pedido no cuenta como mercado.
        const precios = muestras
          .filter(
            (m) =>
              `${m.unit.toLowerCase()}|${m.key}` === l.clave &&
              m.ref !== l.quote,
          )
          .map((m) => m.precio);
        if (precios.length < UMBRALES_COMPRAS.muestraMinima) continue;
        const ref = precioReferencia(precios).medianaCents!;
        const pb = desviacionPrecio(BigInt(l.precio), ref);
        if (pb !== null && pb > UMBRALES_COMPRAS.desviacionPrecioPb)
          alertas.push({
            tipo: 'precio_fuera_de_mercado',
            pedido: l.pedido,
            fecha: l.fecha,
            proveedorId: l.contact_id,
            concepto: l.descripcion,
            unidad: l.unidad,
            precioCentimos: l.precio,
            referenciaCentimos: ref.toString(),
            muestra: precios.length,
            desviacionPb: pb,
          });
      }
    }

    const malEvaluados = await ex.execute<{
      pedido: string;
      fecha: string;
      contact_id: string;
      nombre: string;
      result: string;
      evaluated_on: string;
    }>(sql`
      SELECT po.order_number AS pedido, po.order_date::text AS fecha, po.contact_id,
        c.legal_name AS nombre, e.result, e.evaluated_on::text AS evaluated_on
      FROM purchase_orders po
      JOIN contacts c ON c.id = po.contact_id
      JOIN LATERAL (
        SELECT result, evaluated_on FROM supplier_evaluations e
        WHERE e.company_id = po.company_id AND e.contact_id = po.contact_id
          AND e.evaluated_on <= po.order_date
        ORDER BY e.evaluated_on DESC, e.created_at DESC LIMIT 1) e ON true
      WHERE po.company_id = ${companyId} AND po.deleted_at IS NULL AND po.status <> 'anulado'
        AND po.order_date >= ${desdePedidos} AND e.result <> 'homologado'
      ORDER BY po.order_date, po.order_number`);
    for (const p of malEvaluados.rows)
      alertas.push({
        tipo: 'proveedor_mal_evaluado',
        pedido: p.pedido,
        fecha: p.fecha,
        proveedor: { id: p.contact_id, nombre: p.nombre },
        resultado: p.result,
        evaluadoEl: p.evaluated_on,
      });

    for (const [contactId, e] of await ultimasEvaluaciones(ex, companyId, hoy))
      if (
        e.dependencyBp !== null &&
        e.dependencyBp >= UMBRALES_COMPRAS.dependenciaPb
      )
        alertas.push({
          tipo: 'dependencia_alta',
          proveedorId: contactId,
          dependenciaPb: e.dependencyBp,
          evaluadoEl: e.evaluatedOn,
        });
    return alertas;
  }
}

export const acuerdoNoEncontrado = () =>
  noEncontrado('FRAMEWORK_AGREEMENT_NOT_FOUND', 'Acuerdo marco no encontrado');

/** El proveedor tiene que ser un contacto de la empresa. */
export async function exigirProveedor(
  ex: DbOrTx,
  companyId: string,
  contactId: string,
) {
  const [c] = await ex
    .select({ id: contacts.id, nombre: contacts.legalName })
    .from(contacts)
    .where(and(eq(contacts.companyId, companyId), eq(contacts.id, contactId)));
  if (!c) throw noEncontrado('CONTACT_NOT_FOUND', 'Proveedor no encontrado');
  return c;
}

/** Base imponible de las facturas de compra firmes de un proveedor. */
export async function volumenCompras(
  ex: DbOrTx,
  companyId: string,
  contactId: string,
  desde: string,
  hasta: string,
): Promise<bigint> {
  const { rows } = await ex.execute<{ v: string }>(sql`
    SELECT coalesce(round(sum(base_amount) * 100), 0)::bigint::text AS v
    FROM invoices
    WHERE company_id = ${companyId} AND contact_id = ${contactId} AND ${FACTURA_COMPRA_FIRME}
      AND issue_date BETWEEN ${desde} AND ${hasta}`);
  return BigInt(rows[0]!.v);
}

/** La evaluación vigente de cada proveedor a una fecha. */
async function ultimasEvaluaciones(
  ex: DbOrTx,
  companyId: string,
  fecha: string,
) {
  const filas = await ex
    .selectDistinctOn([supplierEvaluations.contactId])
    .from(supplierEvaluations)
    .where(
      and(
        eq(supplierEvaluations.companyId, companyId),
        lte(supplierEvaluations.evaluatedOn, fecha),
      ),
    )
    .orderBy(
      supplierEvaluations.contactId,
      desc(supplierEvaluations.evaluatedOn),
      desc(supplierEvaluations.createdAt),
    );
  return new Map(filas.map((f) => [f.contactId, f]));
}

async function nombresDe(ex: DbOrTx, companyId: string, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const filas = await ex
    .select({ id: contacts.id, nombre: contacts.legalName })
    .from(contacts)
    .where(and(eq(contacts.companyId, companyId), inArray(contacts.id, ids)));
  return new Map(filas.map((f) => [f.id, f.nombre]));
}

const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function indiceDto(i: typeof priceBankIndices.$inferSelect) {
  return {
    id: i.id,
    serie: i.series,
    periodo: i.period,
    valorMilesimas: i.valueMilli,
    fuente: i.source,
    version: i.version,
  };
}

export function precioDto(p: typeof priceBankItems.$inferSelect) {
  return {
    id: p.id,
    origen: p.source,
    concepto: p.concept,
    unidad: p.unit,
    familia: p.family,
    zona: p.zone,
    fecha: p.priceDate,
    precioCentimos: p.unitPriceCents,
    proveedorId: p.contactId,
    projectId: p.projectId,
    anulado: p.voidedAt
      ? { por: p.voidedBy, el: p.voidedAt, motivo: p.voidReason }
      : null,
    version: p.version,
  };
}

export function evaluacionDto(e: typeof supplierEvaluations.$inferSelect) {
  return {
    id: e.id,
    proveedorId: e.contactId,
    projectId: e.projectId,
    familia: e.family,
    fecha: e.evaluatedOn,
    notas: {
      calidad: e.quality,
      plazo: e.deadline,
      prl: e.prl,
      incidencias: e.incidents,
      postventa: e.aftersales,
    },
    facturacionProveedorCentimos: e.supplierTurnoverCents,
    comprasCentimos: e.purchasesCents,
    dependenciaPb: e.dependencyBp,
    puntuacionPb: e.scoreBp,
    resultado: e.result,
    motivoVeto: e.vetoReason,
    observaciones: e.notes,
    evaluadoPor: e.createdBy,
  };
}

export function acuerdoDto(a: typeof frameworkAgreements.$inferSelect) {
  return {
    id: a.id,
    codigo: a.code,
    proveedorId: a.contactId,
    familia: a.family,
    desde: a.startDate,
    hasta: a.endDate,
    plazoPagoDias: a.paymentDays,
    tramos: a.rappelTiers as TramoRappel[],
    estado: a.status,
    notas: a.notes,
    creadoPor: a.createdBy,
    modificadoPor: a.updatedBy,
    aprobadoPor: a.approvedBy,
    aprobadoEl: a.approvedAt,
    canceladoPor: a.cancelledBy,
    canceladoEl: a.cancelledAt,
    version: a.version,
  };
}

export function excepcionDto(e: typeof procurementExceptions.$inferSelect) {
  return {
    id: e.id,
    lote: e.lotKind,
    loteId: e.lotId,
    tipo: e.kind,
    motivo: e.reason,
    estado: e.status,
    pedidaPor: e.createdBy,
    decididaPor: e.decidedBy,
    decididaEl: e.decidedAt,
    nota: e.decisionNote,
    version: e.version,
  };
}
