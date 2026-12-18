import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import {
  bidCompetitors,
  bids,
  budgetItems,
  budgets,
  commercialSettings,
  contacts,
  opportunities,
  priceBankItems,
  projectEconomicProfiles,
  projects,
  tenders,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE68 as E,
  ETAPAS_ABIERTAS,
  ETAPAS_OPORTUNIDAD,
  PARAMETROS_COMERCIAL,
  centsToNumeric,
  costeEstudio,
  costeLinea,
  importePonderado,
  margenOfertadoVsReal,
  margenPb,
  normalizarConcepto,
  precioPorMargen,
  precioReferencia,
  previsionVentas,
  projectCreateSchema,
  requiereAprobacionMargen,
  tasaExito,
  toScaled,
  transicion,
  type AdjudicarOfertaInput,
  type AuditEntityType,
  type CompetidorInput,
  type EtapaOportunidad,
  type ImportarBc3OfertaInput,
  type IndicadoresComercialQuery,
  type LicitacionInput,
  type LineaEstudio,
  type LineaEstudioInput,
  type MotivoFase68Input,
  type OfertaDecidida,
  type OfertaInput,
  type OportunidadInput,
  type OportunidadesQuery,
  type ParametrosComercialInput,
  type PerderOportunidadInput,
} from '@erp/shared';
import { AprobacionesService } from '../aprobaciones/aprobaciones.service';
import { AuditService } from '../audit/audit.service';
import { parseBc3 } from '../budgets/bc3-parser';
import { cambiarEstado } from '../common/cambiar-estado';
import { exigirIfMatchPositivo, verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { EconomiaObraService } from '../fase65/economia.service';
import { escribir67 } from '../fase67/comun';

type Oportunidad = typeof opportunities.$inferSelect;
type Oferta = typeof bids.$inferSelect;
/** Línea del estudio tal como se guarda: enteros en texto. */
type LineaGuardada = LineaEstudioInput;

const opNoEncontrada = () =>
  noEncontrado(E.OPORTUNIDAD_NO_ENCONTRADA, 'Oportunidad no encontrada');
const ofertaNoEncontrada = () =>
  noEncontrado(E.OFERTA_NO_ENCONTRADA, 'Oferta no encontrada');
const licitacionNoEncontrada = () =>
  noEncontrado(E.LICITACION_NO_ENCONTRADA, 'Licitación no encontrada');
const hoy = () => new Date().toISOString().slice(0, 10);
const VIVAS = ['borrador', 'presentada'] as const;
/** `numeric(14,2)` del presupuesto y del contrato de la obra. */
const TOPE_CENTIMOS = 10n ** 14n;

function aLineas(lineas: readonly LineaGuardada[]): LineaEstudio[] {
  return lineas.map((l) => ({
    codigo: l.codigo,
    concepto: l.concepto,
    unidad: l.unidad,
    cantidadMilesimas: BigInt(l.cantidadMilesimas),
    costeUnitarioCentimos:
      l.costeUnitarioCentimos === null ? null : BigInt(l.costeUnitarioCentimos),
  }));
}

/** Milésimas → texto decimal para `numeric(14,4)`. */
const milesimasANumeric = (m: bigint) =>
  `${m / 1000n}.${(m % 1000n).toString().padStart(3, '0')}`;

/**
 * Comercial (Fase 68): embudo de oportunidades, ofertas con estudio de
 * costes, competidores, licitaciones, adjudicación a obra e indicadores.
 * Es información de toda la empresa: quien solo ve algunas obras no entra.
 */
@Injectable()
export class ComercialService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly aprobaciones: AprobacionesService,
    private readonly economia: EconomiaObraService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  private async ambitoEmpresa() {
    if ((await this.dbs.getObrasAccesibles()) !== null)
      throw new ForbiddenException({
        code: 'COMMERCIAL_SCOPE_RESTRICTED',
        message:
          'El área comercial abarca toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private async escribir<T>(
    o: {
      entidad: AuditEntityType;
      ruta: string;
      metodo: 'POST' | 'PUT';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      { ...o, ruta: `comercial/${o.ruta}`, fase: 68 },
      ejecutar,
    );
  }

  private async oportunidad(tx: Tx, companyId: string, id: string) {
    const [o] = await tx
      .select()
      .from(opportunities)
      .where(
        and(eq(opportunities.id, id), eq(opportunities.companyId, companyId)),
      )
      .for('no key update');
    if (!o) throw opNoEncontrada();
    return o;
  }

  /** Bloquea la oportunidad y después la oferta (siempre en este orden). */
  private async ofertaBloqueada(tx: Tx, companyId: string, id: string) {
    const [ref] = await tx
      .select({ opportunityId: bids.opportunityId })
      .from(bids)
      .where(and(eq(bids.id, id), eq(bids.companyId, companyId)));
    if (!ref) throw ofertaNoEncontrada();
    const op = await this.oportunidad(tx, companyId, ref.opportunityId);
    const [b] = await tx
      .select()
      .from(bids)
      .where(eq(bids.id, id))
      .for('no key update');
    return { op, b: b! };
  }

  private abierta(op: Oportunidad) {
    if (!ETAPAS_ABIERTAS.includes(op.stage as EtapaOportunidad))
      throw conflicto(
        E.OPORTUNIDAD_CERRADA,
        `La oportunidad está ${op.stage} y ya no cambia`,
      );
  }

  private borrador(b: Oferta) {
    if (b.status !== 'borrador')
      throw conflicto(
        E.OFERTA_NO_BORRADOR,
        `La oferta v${b.number} está ${b.status}: crea una versión nueva`,
      );
  }

  private async margenMinimo(tx: Tx | DbService['db'], companyId: string) {
    const [p] = await tx
      .select({ m: commercialSettings.minMarginBps })
      .from(commercialSettings)
      .where(eq(commercialSettings.companyId, companyId));
    return p?.m ?? PARAMETROS_COMERCIAL.margenMinimoPb;
  }

  /** Coste, venta y margen de un estudio. */
  private cifras(
    lineas: readonly LineaGuardada[],
    margenObjetivoPb: number | null,
    ventaCentimos: bigint | null,
  ) {
    const estudio = aLineas(lineas);
    const { costeCentimos, sinCoste } = costeEstudio(estudio);
    const venta =
      ventaCentimos ?? precioPorMargen(costeCentimos, margenObjetivoPb ?? 0);
    if (
      costeCentimos >= TOPE_CENTIMOS ||
      venta >= TOPE_CENTIMOS ||
      estudio.some((l) => (costeLinea(l) ?? 0n) >= TOPE_CENTIMOS)
    )
      throw noValido(
        'BID_AMOUNT_OUT_OF_RANGE',
        'Importes fuera de rango: el presupuesto y el contrato admiten hasta 999.999.999.999,99 €',
      );
    const margen = margenPb(venta - costeCentimos, venta);
    if (margen !== null && margen < -1_000_000)
      throw noValido(
        'BID_MARGIN_OUT_OF_RANGE',
        'El precio de venta no cubre ni la centésima parte del coste',
      );
    return {
      lines: lineas,
      costCents: costeCentimos,
      unpricedLines: sinCoste,
      targetMarginBps: margenObjetivoPb,
      saleCents: venta,
      marginBps: margen,
    };
  }

  private async exigirCliente(tx: Tx, companyId: string, id?: string | null) {
    if (!id) return;
    const [c] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, id),
          eq(contacts.companyId, companyId),
          isNull(contacts.deletedAt),
        ),
      );
    if (!c) throw noValido(E.CLIENTE_NO_VALIDO, 'El cliente no existe');
  }

  private async exigirLicitacionLibre(
    tx: Tx,
    companyId: string,
    tenderId: string | null | undefined,
    oportunidadId?: string,
  ) {
    if (!tenderId) return;
    const [t] = await tx
      .select()
      .from(tenders)
      .where(and(eq(tenders.id, tenderId), eq(tenders.companyId, companyId)))
      .for('no key update');
    if (!t) throw licitacionNoEncontrada();
    if (t.status !== 'abierta')
      throw conflicto(E.LICITACION_CERRADA, 'La licitación está descartada');
    const [otra] = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.companyId, companyId),
          eq(opportunities.tenderId, tenderId),
        ),
      );
    if (otra && otra.id !== oportunidadId)
      throw conflicto(
        E.LICITACION_DUPLICADA,
        'La licitación ya tiene su oportunidad',
      );
  }

  private async codigoLibre(
    tx: Tx,
    companyId: string,
    codigo: string,
    id?: string,
  ) {
    const [o] = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.companyId, companyId),
          eq(opportunities.code, codigo),
        ),
      );
    if (o && o.id !== id)
      throw conflicto(E.CODIGO_DUPLICADO, `El código ${codigo} ya existe`);
  }

  private columnasOportunidad(d: OportunidadInput) {
    return {
      code: d.codigo,
      title: d.titulo,
      clientId: d.clienteId ?? null,
      typology: d.tipologia,
      procurement: d.contratacion,
      tenderId: d.licitacionId ?? null,
      estimatedAmountCents:
        d.importeEstimadoCentimos == null
          ? null
          : BigInt(d.importeEstimadoCentimos),
      probabilityBps: d.probabilidadPb,
      decisionDate: d.fechaDecision ?? null,
      notes: d.notas ?? null,
    };
  }

  /** La oportunidad ya está bloqueada y con su versión comprobada. */
  private async moverEtapa(
    tx: Tx,
    op: Oportunidad,
    a: EtapaOportunidad,
    extra: Partial<typeof opportunities.$inferInsert> = {},
  ) {
    transicion('opportunity', op.stage as EtapaOportunidad, a);
    const [n] = await tx
      .update(opportunities)
      .set({
        ...extra,
        stage: a,
        version: sql`${opportunities.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(opportunities.id, op.id))
      .returning();
    return n!;
  }

  /** Cambio de etapa auditado aparte (la entrada principal es la de la oferta). */
  private async etapa(
    tx: Tx,
    op: Oportunidad,
    a: EtapaOportunidad,
    extra: Partial<typeof opportunities.$inferInsert> = {},
  ) {
    if (op.stage === a) return op;
    const nueva = await this.moverEtapa(tx, op, a, extra);
    await this.audit.registrar(tx, {
      entityType: 'opportunity',
      entityId: op.id,
      action: 'update',
      oldData: dto55(op),
      newData: dto55(nueva),
      meta: { fase: 68 },
    });
    return nueva;
  }

  /* ─────────────────────────── oportunidades ─────────────────────────── */

  /**
   * GET /comercial/oportunidades: con la oferta viva (o la decidida, si la
   * oportunidad está cerrada) y su importe ponderado.
   */
  async listar(q: OportunidadesQuery) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const filtros = [eq(opportunities.companyId, companyId)];
    if (q.etapa) filtros.push(eq(opportunities.stage, q.etapa));
    if (q.clienteId) filtros.push(eq(opportunities.clientId, q.clienteId));
    const filas = await this.dbs.db
      .select({ o: opportunities, b: bids, cliente: contacts.legalName })
      .from(opportunities)
      .leftJoin(
        bids,
        and(
          eq(bids.opportunityId, opportunities.id),
          inArray(bids.status, [...VIVAS, 'adjudicada', 'perdida']),
        ),
      )
      .leftJoin(contacts, eq(contacts.id, opportunities.clientId))
      .where(and(...filtros))
      .orderBy(desc(opportunities.createdAt));
    return dto55(
      filas.map(({ o, b, cliente }) => {
        const importe = b?.saleCents ?? o.estimatedAmountCents ?? 0n;
        return {
          ...o,
          clienteNombre: cliente,
          oferta: b
            ? {
                id: b.id,
                numero: b.number,
                estado: b.status,
                ventaCentimos: b.saleCents,
                margenPb: b.marginBps,
                version: b.version,
              }
            : null,
          importeCentimos: importe,
          ponderadoCentimos: importePonderado(importe, o.probabilityBps),
        };
      }),
    );
  }

  /** GET /comercial/oportunidades/:id: ficha con versiones y competidores. */
  async detalle(id: string) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const [o] = await this.dbs.db
      .select({ o: opportunities, cliente: contacts.legalName })
      .from(opportunities)
      .leftJoin(contacts, eq(contacts.id, opportunities.clientId))
      .where(
        and(eq(opportunities.id, id), eq(opportunities.companyId, companyId)),
      );
    if (!o) throw opNoEncontrada();
    const versiones = await this.dbs.db
      .select()
      .from(bids)
      .where(eq(bids.opportunityId, id))
      .orderBy(desc(bids.number));
    const competidores = versiones.length
      ? await this.dbs.db
          .select()
          .from(bidCompetitors)
          .where(
            inArray(
              bidCompetitors.bidId,
              versiones.map((v) => v.id),
            ),
          )
          .orderBy(asc(bidCompetitors.createdAt))
      : [];
    const [licitacion] = o.o.tenderId
      ? await this.dbs.db
          .select()
          .from(tenders)
          .where(eq(tenders.id, o.o.tenderId))
      : [];
    const minimo = await this.margenMinimo(this.dbs.db, companyId);
    return dto55({
      ...o.o,
      clienteNombre: o.cliente,
      licitacion: licitacion ?? null,
      margenMinimoPb: minimo,
      ofertas: versiones.map((v) => ({
        ...v,
        requiereAprobacionMargen:
          requiereAprobacionMargen(v.marginBps, minimo) &&
          v.marginApprovedBy === null,
        competidores: competidores.filter((c) => c.bidId === v.id),
      })),
    });
  }

  /** POST /comercial/oportunidades */
  crear(d: OportunidadInput, clave: string | undefined) {
    return this.escribir(
      {
        entidad: 'opportunity',
        ruta: 'oportunidades',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'oportunidades',
      },
      async (tx, companyId, userId) => {
        await this.codigoLibre(tx, companyId, d.codigo);
        await this.exigirCliente(tx, companyId, d.clienteId);
        await this.exigirLicitacionLibre(tx, companyId, d.licitacionId);
        const [o] = await tx
          .insert(opportunities)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            ...this.columnasOportunidad(d),
          })
          .returning();
        return { respuesta: o!, entidadId: o!.id };
      },
    );
  }

  /** PUT /comercial/oportunidades/:id: datos del embudo, mientras esté abierta. */
  editar(
    id: string,
    d: OportunidadInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oportunidad');
    return this.escribir(
      {
        entidad: 'opportunity',
        ruta: `oportunidades/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'oportunidades',
      },
      async (tx, companyId, userId) => {
        const antes = await this.oportunidad(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.abierta(antes);
        await this.codigoLibre(tx, companyId, d.codigo, id);
        await this.exigirCliente(tx, companyId, d.clienteId);
        if (d.licitacionId !== antes.tenderId)
          await this.exigirLicitacionLibre(tx, companyId, d.licitacionId, id);
        const [o] = await tx
          .update(opportunities)
          .set({
            ...this.columnasOportunidad(d),
            updatedBy: userId,
            version: sql`${opportunities.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(opportunities.id, id))
          .returning();
        return { respuesta: o!, entidadId: id, anterior: antes };
      },
    );
  }

  /** POST /comercial/oportunidades/:id/descartar: se retira la oferta viva. */
  descartar(
    id: string,
    d: MotivoFase68Input,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oportunidad');
    return this.escribir(
      {
        entidad: 'opportunity',
        ruta: `oportunidades/${id}/descartar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `oportunidad:${id}`,
      },
      async (tx, companyId, userId) => {
        const antes = await this.oportunidad(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.abierta(antes);
        await this.sustituirViva(tx, id, null);
        const o = await this.moverEtapa(tx, antes, 'descartada', {
          closedBy: userId,
          closedAt: new Date(),
          closeReason: d.motivo,
        });
        return { respuesta: o, entidadId: id, anterior: antes };
      },
    );
  }

  /** POST /comercial/oportunidades/:id/perder: la oferta presentada no se adjudica. */
  perder(
    id: string,
    d: PerderOportunidadInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oportunidad');
    return this.escribir(
      {
        entidad: 'opportunity',
        ruta: `oportunidades/${id}/perder`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `oportunidad:${id}`,
      },
      async (tx, companyId, userId) => {
        const antes = await this.oportunidad(tx, companyId, id);
        verificarVersion(antes.version, version);
        if (antes.stage !== 'presentada')
          throw conflicto(
            E.OFERTA_NO_PRESENTADA,
            'Solo se pierde una oportunidad con la oferta presentada',
          );
        const [b] = await tx
          .select()
          .from(bids)
          .where(and(eq(bids.opportunityId, id), eq(bids.status, 'presentada')))
          .for('no key update');
        const ahora = new Date();
        const oferta = await cambiarEstado(
          tx,
          bids,
          'bid',
          b!.id,
          'presentada',
          'perdida',
          { decidedBy: userId, decidedAt: ahora, decisionDate: hoy() },
        );
        await this.audit.registrar(tx, {
          entityType: 'bid',
          entityId: oferta.id,
          action: 'update',
          oldData: dto55(b),
          newData: dto55(oferta),
          meta: { fase: 68 },
        });
        const o = await this.moverEtapa(tx, antes, 'perdida', {
          closedBy: userId,
          closedAt: ahora,
          closeReason: d.motivo,
          winnerName: d.ganador ?? null,
          winnerAmountCents:
            d.importeGanadorCentimos == null
              ? null
              : BigInt(d.importeGanadorCentimos),
        });
        return { respuesta: o, entidadId: id, anterior: antes };
      },
    );
  }

  /** La oferta viva (borrador o presentada) de la oportunidad queda sustituida. */
  private async sustituirViva(
    tx: Tx,
    opportunityId: string,
    /** Con oferta viva, la versión que el usuario vio (If-Match). */
    ifMatch?: string | null,
  ) {
    const [viva] = await tx
      .select()
      .from(bids)
      .where(
        and(
          eq(bids.opportunityId, opportunityId),
          inArray(bids.status, [...VIVAS]),
        ),
      )
      .for('no key update');
    if (!viva) return;
    if (ifMatch !== null)
      verificarVersion(
        viva.version,
        exigirIfMatchPositivo(
          ifMatch,
          `la oferta v${viva.number}, que se sustituye`,
        ),
      );
    const s = await cambiarEstado(
      tx,
      bids,
      'bid',
      viva.id,
      viva.status as (typeof VIVAS)[number],
      'sustituida',
    );
    await this.audit.registrar(tx, {
      entityType: 'bid',
      entityId: viva.id,
      action: 'update',
      oldData: dto55(viva),
      newData: dto55(s),
      meta: { fase: 68 },
    });
  }

  /* ─────────────────────────── ofertas ─────────────────────────── */

  /** POST /comercial/oportunidades/:id/ofertas: versión nueva; la anterior queda sustituida. */
  crearOferta(
    id: string,
    d: OfertaInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `oportunidades/${id}/ofertas`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `oportunidad:${id}`,
      },
      async (tx, companyId, userId) => {
        const op = await this.oportunidad(tx, companyId, id);
        this.abierta(op);
        await this.sustituirViva(tx, id, ifMatch);
        const [{ n }] = await tx
          .select({ n: sql<number>`coalesce(max(${bids.number}), 0)::int` })
          .from(bids)
          .where(eq(bids.opportunityId, id));
        const [b] = await tx
          .insert(bids)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            opportunityId: id,
            number: n + 1,
            ...this.cifras(
              d.lineas,
              d.margenObjetivoPb ?? null,
              d.ventaCentimos == null ? null : BigInt(d.ventaCentimos),
            ),
            validUntil: d.validaHasta ?? null,
            notes: d.notas ?? null,
          })
          .returning();
        await this.etapa(tx, op, 'estudio');
        return { respuesta: b!, entidadId: b!.id };
      },
    );
  }

  /** PUT /comercial/ofertas/:id: corrige el borrador; la aprobación de margen decae. */
  editarOferta(
    id: string,
    d: OfertaInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `ofertas/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { b: antes } = await this.ofertaBloqueada(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        const cifras = this.cifras(
          d.lineas,
          d.margenObjetivoPb ?? null,
          d.ventaCentimos == null ? null : BigInt(d.ventaCentimos),
        );
        return this.guardarBorrador(tx, antes, userId, {
          ...cifras,
          validUntil: d.validaHasta ?? null,
          notes: d.notas ?? null,
        });
      },
    );
  }

  /** POST /comercial/ofertas/:id/bc3: sustituye las líneas por las partidas del BC3. */
  importarBc3(
    id: string,
    d: ImportarBc3OfertaInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `ofertas/${id}/bc3`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { b: antes } = await this.ofertaBloqueada(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        const lineas = this.lineasBc3(d.contenido);
        if (d.usarBanco) await this.completarConBanco(tx, companyId, lineas);
        const cifras = this.cifras(
          lineas,
          antes.targetMarginBps,
          antes.targetMarginBps === null ? antes.saleCents : null,
        );
        return this.guardarBorrador(tx, antes, userId, cifras, {
          partidas: lineas.length,
          delBanco: lineas.filter((l) => l.origen === 'banco').length,
        });
      },
    );
  }

  private lineasBc3(contenido: string): LineaGuardada[] {
    let r: ReturnType<typeof parseBc3>;
    try {
      r = parseBc3(contenido);
    } catch {
      throw noValido(E.BC3_VACIO, 'El fichero no es un BC3 legible');
    }
    const padres = new Set(r.items.map((i) => i.parentCode).filter(Boolean));
    const usados = new Map<string, number>();
    const lineas: LineaGuardada[] = [];
    for (const i of r.items) {
      if (padres.has(i.code)) continue; // capítulo
      const n = (usados.get(i.code) ?? 0) + 1;
      usados.set(i.code, n);
      // String(n): la representación decimal más corta, sin el ruido binario
      // que añadiría toFixed.
      const coste = toScaled(String(i.unitPrice), 2);
      lineas.push({
        codigo: (n > 1 ? `${i.code}#${n}` : i.code).slice(0, 40),
        concepto: (i.name || i.code).slice(0, 500),
        unidad: i.unit.slice(0, 10),
        cantidadMilesimas: toScaled(String(i.quantity), 3).toString(),
        costeUnitarioCentimos: coste > 0n ? coste.toString() : null,
        origen: coste > 0n ? 'bc3' : 'manual',
      });
    }
    if (
      lineas.length === 0 ||
      lineas.length > PARAMETROS_COMERCIAL.maxLineasEstudio
    )
      throw noValido(
        E.BC3_VACIO,
        lineas.length === 0
          ? 'El BC3 no trae partidas'
          : `El BC3 trae más de ${PARAMETROS_COMERCIAL.maxLineasEstudio} partidas`,
      );
    if (
      lineas.some(
        (l) =>
          BigInt(l.cantidadMilesimas) < 0n ||
          l.cantidadMilesimas.length > 13 ||
          (l.costeUnitarioCentimos?.length ?? 0) > 12,
      )
    )
      throw noValido(
        E.BC3_VACIO,
        'El BC3 trae mediciones o precios fuera de rango',
      );
    return lineas;
  }

  /** Coste que falta = mediana del banco de precios (Fase 66) por unidad y concepto. */
  private async completarConBanco(
    tx: Tx,
    companyId: string,
    lineas: LineaGuardada[],
  ) {
    const faltan = lineas.filter((l) => l.costeUnitarioCentimos === null);
    if (faltan.length === 0) return;
    const clave = (unidad: string, concepto: string) =>
      `${unidad.toLowerCase()}|${normalizarConcepto(concepto)}`;
    const filas = await tx
      .select({
        unidad: priceBankItems.unit,
        concepto: priceBankItems.conceptKey,
        precio: priceBankItems.unitPriceCents,
      })
      .from(priceBankItems)
      .where(
        and(
          eq(priceBankItems.companyId, companyId),
          isNull(priceBankItems.voidedAt),
          inArray(priceBankItems.conceptKey, [
            ...new Set(faltan.map((l) => normalizarConcepto(l.concepto))),
          ]),
        ),
      );
    const muestras = new Map<string, bigint[]>();
    for (const f of filas) {
      const k = `${f.unidad.toLowerCase()}|${f.concepto}`;
      muestras.set(k, [...(muestras.get(k) ?? []), f.precio]);
    }
    for (const l of faltan) {
      const m = muestras.get(clave(l.unidad, l.concepto));
      const mediana = m ? precioReferencia(m).medianaCents : null;
      if (mediana !== null && mediana > 0n) {
        l.costeUnitarioCentimos = mediana.toString();
        l.origen = 'banco';
      }
    }
  }

  private async guardarBorrador(
    tx: Tx,
    antes: Oferta,
    userId: string,
    cambios: Partial<typeof bids.$inferInsert>,
    meta?: Record<string, unknown>,
  ) {
    const [b] = await tx
      .update(bids)
      .set({
        ...cambios,
        marginApprovedBy: null,
        marginApprovedAt: null,
        updatedBy: userId,
        version: sql`${bids.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(bids.id, antes.id))
      .returning();
    await this.aprobaciones.invalidarSiProcede(tx, {
      operacion: 'oferta',
      entidadId: antes.id,
      importeNuevo: centsToNumeric(b!.saleCents),
      motivo: 'Oferta corregida',
      forzar: true,
    });
    return { respuesta: b!, entidadId: b!.id, anterior: antes, meta };
  }

  /** POST /comercial/ofertas/:id/aprobar-margen: dirección, que no la preparó. */
  aprobarMargen(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `ofertas/${id}/aprobar-margen`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { b: antes } = await this.ofertaBloqueada(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        const minimo = await this.margenMinimo(tx, companyId);
        if (!requiereAprobacionMargen(antes.marginBps, minimo))
          throw conflicto(
            E.MARGEN_SUFICIENTE,
            'El margen alcanza el mínimo: no necesita aprobación',
          );
        if (antes.marginApprovedBy)
          throw conflicto(E.MARGEN_SUFICIENTE, 'El margen ya está aprobado');
        if (antes.createdBy === userId || antes.updatedBy === userId)
          throw sodConflicto('El margen lo aprueba quien no preparó la oferta');
        const [b] = await tx
          .update(bids)
          .set({
            marginApprovedBy: userId,
            marginApprovedAt: new Date(),
            version: sql`${bids.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(bids.id, id))
          .returning();
        return {
          respuesta: b!,
          entidadId: id,
          anterior: antes,
          meta: { margenPb: antes.marginBps, margenMinimoPb: minimo },
        };
      },
    );
  }

  /**
   * POST /comercial/ofertas/:id/presentar: estudio completo, margen mínimo o
   * aprobado y, si hay regla de importe, la aprobación del módulo general.
   */
  presentar(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `ofertas/${id}/presentar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { op, b: antes } = await this.ofertaBloqueada(tx, companyId, id);
        verificarVersion(antes.version, version);
        this.borrador(antes);
        this.abierta(op);
        const lineas = antes.lines as LineaGuardada[];
        if (
          lineas.length === 0 ||
          antes.unpricedLines > 0 ||
          antes.saleCents <= 0n
        )
          throw conflicto(
            E.OFERTA_SIN_ESTUDIO,
            antes.unpricedLines > 0
              ? `Faltan ${antes.unpricedLines} costes unitarios en el estudio`
              : 'El estudio no tiene líneas ni precio de venta',
          );
        const minimo = await this.margenMinimo(tx, companyId);
        if (
          requiereAprobacionMargen(antes.marginBps, minimo) &&
          !antes.marginApprovedBy
        )
          throw conflicto(
            E.APROBACION_MARGEN,
            'El margen está por debajo del mínimo: necesita la aprobación de dirección',
          );
        await this.aprobaciones.exigir(tx, 'oferta', id);
        const b = await cambiarEstado(
          tx,
          bids,
          'bid',
          id,
          'borrador',
          'presentada',
          { submittedBy: userId, submittedAt: new Date() },
          version,
        );
        await this.etapa(tx, op, 'presentada');
        return { respuesta: b, entidadId: id, anterior: antes };
      },
    );
  }

  /** POST /comercial/ofertas/:id/competidores: solo se añaden; un único ganador. */
  competidor(id: string, d: CompetidorInput, clave: string | undefined) {
    return this.escribir(
      {
        entidad: 'bid_competitor',
        ruta: `ofertas/${id}/competidores`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { b } = await this.ofertaBloqueada(tx, companyId, id);
        if (b.status !== 'presentada' && b.status !== 'perdida')
          throw conflicto(
            E.OFERTA_NO_PRESENTADA,
            'Los competidores se anotan en una oferta presentada o perdida',
          );
        if (d.ganador) {
          const [g] = await tx
            .select({ id: bidCompetitors.id })
            .from(bidCompetitors)
            .where(
              and(
                eq(bidCompetitors.bidId, id),
                eq(bidCompetitors.winner, true),
              ),
            );
          if (g)
            throw conflicto(E.GANADOR_DUPLICADO, 'La oferta ya tiene ganador');
        }
        const [c] = await tx
          .insert(bidCompetitors)
          .values({
            companyId,
            createdBy: userId,
            bidId: id,
            name: d.nombre,
            amountCents:
              d.importeCentimos == null ? null : BigInt(d.importeCentimos),
            winner: d.ganador,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: c!, entidadId: c!.id };
      },
    );
  }

  /**
   * POST /comercial/ofertas/:id/adjudicar: dirección. Crea la obra
   * (adjudicada, contrato = venta), su presupuesto de coste activo con las
   * líneas del estudio y el perfil económico de la Fase 65.
   */
  adjudicar(
    id: string,
    d: AdjudicarOfertaInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      {
        entidad: 'bid',
        ruta: `ofertas/${id}/adjudicar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `oferta:${id}`,
      },
      async (tx, companyId, userId) => {
        const { op, b: antes } = await this.ofertaBloqueada(tx, companyId, id);
        verificarVersion(antes.version, version);
        if (antes.status !== 'presentada' || op.stage !== 'presentada')
          throw conflicto(
            E.OFERTA_NO_PRESENTADA,
            'Solo se adjudica la oferta presentada',
          );
        const [dup] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.companyId, companyId),
              eq(projects.code, d.codigoObra),
            ),
          );
        if (dup)
          throw conflicto(
            'PROJECT_CODE_DUPLICATED',
            `Ya existe una obra con el código "${d.codigoObra}"`,
          );
        const datos = projectCreateSchema.parse({
          code: d.codigoObra,
          name: d.nombreObra ?? op.title,
          status: 'adjudicada',
          startDate: d.fechaInicio ?? null,
          expectedEnd: d.fechaFin ?? null,
          notes: `Adjudicada desde la oferta ${op.code} v${antes.number}`,
        });
        const [obra] = await tx
          .insert(projects)
          .values({
            companyId,
            code: datos.code,
            name: datos.name,
            status: 'adjudicada',
            startDate: datos.startDate ?? null,
            expectedEnd: datos.expectedEnd ?? null,
            contractAmount: centsToNumeric(antes.saleCents),
            retentionPct: datos.retentionPct.toFixed(2),
            notes: datos.notes ?? null,
          })
          .returning();
        const lineas = antes.lines as LineaGuardada[];
        const [presupuesto] = await tx
          .insert(budgets)
          .values({
            companyId,
            projectId: obra!.id,
            name: `Estudio de la oferta ${op.code} v${antes.number}`,
            status: 'activo',
            source: lineas.some((l) => l.origen === 'bc3') ? 'bc3' : 'manual',
            notes: 'Presupuesto de coste del estudio de la oferta adjudicada',
          })
          .returning();
        const partidas = aLineas(lineas).map((l, i) => ({
          budgetId: presupuesto!.id,
          code: l.codigo,
          name: l.concepto,
          unit: l.unidad,
          unitPrice: centsToNumeric(l.costeUnitarioCentimos ?? 0n),
          quantity: milesimasANumeric(l.cantidadMilesimas),
          totalAmount: centsToNumeric(costeLinea(l) ?? 0n),
          level: 3,
          sortOrder: i,
        }));
        for (let i = 0; i < partidas.length; i += 500)
          await tx.insert(budgetItems).values(partidas.slice(i, i + 500));
        const objetivo = antes.targetMarginBps ?? antes.marginBps;
        await tx.insert(projectEconomicProfiles).values({
          companyId,
          createdBy: userId,
          updatedBy: userId,
          projectId: obra!.id,
          typology: op.typology,
          clientId: op.clientId,
          bidSaleCents: antes.saleCents,
          bidCostCents: antes.costCents,
          targetMarginBp:
            objetivo !== null && objetivo >= -10_000 && objetivo <= 10_000
              ? objetivo
              : null,
          source: `Oferta ${op.code} v${antes.number}`,
        });
        await this.audit.registrar(tx, {
          entityType: 'project',
          entityId: obra!.id,
          action: 'create',
          newData: dto55(obra),
          meta: { fase: 68, ofertaId: id, presupuestoId: presupuesto!.id },
        });
        const b = await cambiarEstado(
          tx,
          bids,
          'bid',
          id,
          'presentada',
          'adjudicada',
          {
            decidedBy: userId,
            decidedAt: new Date(),
            decisionDate: d.fechaAdjudicacion,
            projectId: obra!.id,
            budgetId: presupuesto!.id,
          },
          version,
        );
        await this.etapa(tx, op, 'adjudicada', {
          projectId: obra!.id,
          closedBy: userId,
          closedAt: new Date(),
        });
        return {
          respuesta: { ...b, obra: obra!, presupuestoId: presupuesto!.id },
          entidadId: id,
          anterior: antes,
          meta: { obraId: obra!.id },
        };
      },
    );
  }

  /* ─────────────────────────── licitaciones ─────────────────────────── */

  /** GET /comercial/licitaciones: con el resultado de su oportunidad. */
  async licitaciones() {
    await this.ambitoEmpresa();
    const filas = await this.dbs.db
      .select({
        t: tenders,
        oportunidadId: opportunities.id,
        etapa: opportunities.stage,
      })
      .from(tenders)
      .leftJoin(opportunities, eq(opportunities.tenderId, tenders.id))
      .where(eq(tenders.companyId, this.dbs.getCompanyId()))
      .orderBy(asc(tenders.deadline));
    return dto55(
      filas.map((f) => ({
        ...f.t,
        oportunidadId: f.oportunidadId,
        resultado: f.etapa,
      })),
    );
  }

  /** POST /comercial/licitaciones */
  crearLicitacion(d: LicitacionInput, clave: string | undefined) {
    return this.escribir(
      {
        entidad: 'tender',
        ruta: 'licitaciones',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'licitaciones',
      },
      async (tx, companyId, userId) => {
        const [dup] = await tx
          .select({ id: tenders.id })
          .from(tenders)
          .where(
            and(
              eq(tenders.companyId, companyId),
              eq(tenders.reference, d.expediente),
            ),
          );
        if (dup)
          throw conflicto(
            E.LICITACION_DUPLICADA,
            `El expediente ${d.expediente} ya está registrado`,
          );
        const [t] = await tx
          .insert(tenders)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            reference: d.expediente,
            organism: d.organismo,
            title: d.titulo,
            typology: d.tipologia,
            estimatedValueCents: BigInt(d.valorEstimadoCentimos),
            durationMonths: d.plazoMeses,
            deadline: d.fechaLimite,
            openingDate: d.fechaApertura ?? null,
            requiredGroup: d.grupo ?? null,
            requiredSubgroup: d.subgrupo ?? null,
            provisionalGuaranteeCents:
              d.garantiaProvisionalCentimos == null
                ? null
                : BigInt(d.garantiaProvisionalCentimos),
            solvency: d.solvencia ?? null,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: t!, entidadId: t!.id };
      },
    );
  }

  /** POST /comercial/licitaciones/:id/descartar: sin oportunidad abierta. */
  descartarLicitacion(
    id: string,
    d: MotivoFase68Input,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la licitación');
    return this.escribir(
      {
        entidad: 'tender',
        ruta: `licitaciones/${id}/descartar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'licitaciones',
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(tenders)
          .where(and(eq(tenders.id, id), eq(tenders.companyId, companyId)))
          .for('no key update');
        if (!antes) throw licitacionNoEncontrada();
        verificarVersion(antes.version, version);
        if (antes.status !== 'abierta')
          throw conflicto(
            E.LICITACION_CERRADA,
            'La licitación ya está descartada',
          );
        const [op] = await tx
          .select({ etapa: opportunities.stage })
          .from(opportunities)
          .where(eq(opportunities.tenderId, id));
        if (op && ETAPAS_ABIERTAS.includes(op.etapa as EtapaOportunidad))
          throw conflicto(
            E.LICITACION_CERRADA,
            'Descarta antes la oportunidad abierta de esta licitación',
          );
        const [t] = await tx
          .update(tenders)
          .set({
            status: 'descartada',
            discardedBy: userId,
            discardedAt: new Date(),
            discardReason: d.motivo,
            updatedBy: userId,
            version: sql`${tenders.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(tenders.id, id))
          .returning();
        return { respuesta: t!, entidadId: id, anterior: antes };
      },
    );
  }

  /* ─────────────────────────── parámetros ─────────────────────────── */

  /** GET /comercial/parametros */
  async parametros() {
    await this.ambitoEmpresa();
    const [p] = await this.dbs.db
      .select()
      .from(commercialSettings)
      .where(eq(commercialSettings.companyId, this.dbs.getCompanyId()));
    return dto55({
      margenMinimoPb: p?.minMarginBps ?? PARAMETROS_COMERCIAL.margenMinimoPb,
      porDefecto: !p,
      version: p?.version ?? null,
    });
  }

  /** PUT /comercial/parametros: dirección; If-Match una vez creados. */
  guardarParametros(
    d: ParametrosComercialInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'los parámetros');
    return this.escribir(
      {
        entidad: 'commercial_settings',
        ruta: 'parametros',
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'parametros',
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(commercialSettings)
          .where(eq(commercialSettings.companyId, companyId))
          .for('no key update');
        if (antes) {
          if (version === undefined)
            exigirIfMatchPositivo(undefined, 'los parámetros');
          verificarVersion(antes.version, version);
          const [p] = await tx
            .update(commercialSettings)
            .set({
              minMarginBps: d.margenMinimoPb,
              updatedBy: userId,
              version: sql`${commercialSettings.version} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(commercialSettings.id, antes.id))
            .returning();
          return { respuesta: p!, entidadId: p!.id, anterior: antes };
        }
        const [p] = await tx
          .insert(commercialSettings)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            minMarginBps: d.margenMinimoPb,
          })
          .returning();
        return { respuesta: p!, entidadId: p!.id };
      },
    );
  }

  /* ─────────────────────────── indicadores ─────────────────────────── */

  /**
   * GET /comercial/indicadores: embudo ponderado, tasa de éxito (número e
   * importe, por tipología y cliente), carga de estudios, previsión de
   * ventas, margen ofertado frente al real (Fase 65) y cartera contratada.
   */
  async indicadores(q: IndicadoresComercialQuery) {
    await this.ambitoEmpresa();
    const companyId = this.dbs.getCompanyId();
    const db = this.dbs.db;
    const ops = await db
      .select({ o: opportunities, venta: bids.saleCents, estado: bids.status })
      .from(opportunities)
      .leftJoin(
        bids,
        and(
          eq(bids.opportunityId, opportunities.id),
          inArray(bids.status, [...VIVAS, 'adjudicada', 'perdida']),
        ),
      )
      .where(eq(opportunities.companyId, companyId));
    const importe = (f: (typeof ops)[number]) =>
      f.venta ?? f.o.estimatedAmountCents ?? 0n;

    const embudo = ETAPAS_OPORTUNIDAD.map((etapa) => {
      const de = ops.filter((f) => f.o.stage === etapa);
      const abierta = ETAPAS_ABIERTAS.includes(etapa);
      return {
        etapa,
        oportunidades: de.length,
        importeCentimos: de.reduce((a, f) => a + importe(f), 0n),
        ponderadoCentimos: abierta
          ? de.reduce(
              (a, f) => a + importePonderado(importe(f), f.o.probabilityBps),
              0n,
            )
          : null,
      };
    });

    const filtros = [
      eq(bids.companyId, companyId),
      inArray(bids.status, ['adjudicada', 'perdida']),
    ];
    if (q.desde) filtros.push(gte(bids.decisionDate, q.desde));
    if (q.hasta) filtros.push(lte(bids.decisionDate, q.hasta));
    const decididas = await db
      .select({
        b: bids,
        tipologia: opportunities.typology,
        clienteId: opportunities.clientId,
        cliente: contacts.legalName,
      })
      .from(bids)
      .innerJoin(opportunities, eq(opportunities.id, bids.opportunityId))
      .leftJoin(contacts, eq(contacts.id, opportunities.clientId))
      .where(and(...filtros));
    const agrupar = (clave: (d: (typeof decididas)[number]) => string) => {
      const g = new Map<string, OfertaDecidida[]>();
      for (const d of decididas)
        g.set(clave(d), [
          ...(g.get(clave(d)) ?? []),
          {
            importeCentimos: d.b.saleCents,
            adjudicada: d.b.status === 'adjudicada',
          },
        ]);
      return [...g].map(([k, v]) => ({ clave: k, ...tasaExito(v) }));
    };
    const nombres = new Map(
      decididas.map((d) => [d.clienteId ?? 'sin_cliente', d.cliente]),
    );

    const borradores = await db
      .select({ creador: bids.createdBy, coste: bids.costCents })
      .from(bids)
      .where(and(eq(bids.companyId, companyId), eq(bids.status, 'borrador')));
    const porResponsable = new Map<string, number>();
    for (const b of borradores)
      porResponsable.set(b.creador, (porResponsable.get(b.creador) ?? 0) + 1);

    const abiertas = ops.filter((f) =>
      ETAPAS_ABIERTAS.includes(f.o.stage as EtapaOportunidad),
    );
    const prevision = previsionVentas(
      abiertas.map((f) => ({
        importeCentimos: importe(f),
        probabilidadPb: f.o.probabilityBps,
        fechaDecision: f.o.decisionDate,
      })),
      q.periodo ?? hoy().slice(0, 7),
      q.meses ?? PARAMETROS_COMERCIAL.mesesPrevision,
    );

    const cartera = (await this.economia.cartera()) as unknown as {
      obras: {
        obra: { id: string; codigo: string; nombre: string };
        contrato: string | null;
        margenFinObra: string | null;
      }[];
      total: Record<string, unknown>;
    };
    const fichas = new Map(cartera.obras.map((o) => [o.obra.id, o]));
    const adjudicadas = await db
      .select({ b: bids, codigo: opportunities.code })
      .from(bids)
      .innerJoin(opportunities, eq(opportunities.id, bids.opportunityId))
      .where(and(eq(bids.companyId, companyId), eq(bids.status, 'adjudicada')))
      .orderBy(desc(bids.decidedAt));
    let venta = 0n;
    let coste = 0n;
    let contrato = 0n;
    let margenReal = 0n;
    const porObra = adjudicadas.map(({ b, codigo }) => {
      const f = fichas.get(b.projectId!);
      const real = {
        contratoCentimos: f?.contrato == null ? null : BigInt(f.contrato),
        margenFinObraCentimos:
          f?.margenFinObra == null ? null : BigInt(f.margenFinObra),
      };
      const m = margenOfertadoVsReal(
        { ventaCentimos: b.saleCents, costeCentimos: b.costCents },
        real,
      );
      if (m.realPb !== null) {
        venta += b.saleCents;
        coste += b.costCents;
        contrato += real.contratoCentimos!;
        margenReal += real.margenFinObraCentimos!;
      }
      return {
        ofertaId: b.id,
        oportunidad: codigo,
        obra: f?.obra ?? { id: b.projectId },
        ...m,
      };
    });

    return dto55({
      embudo,
      embudoPonderadoCentimos: prevision.totalPonderadoCentimos,
      tasaExito: {
        desde: q.desde ?? null,
        hasta: q.hasta ?? null,
        total: tasaExito(
          decididas.map((d) => ({
            importeCentimos: d.b.saleCents,
            adjudicada: d.b.status === 'adjudicada',
          })),
        ),
        porTipologia: agrupar((d) => d.tipologia),
        porCliente: agrupar((d) => d.clienteId ?? 'sin_cliente').map((g) => ({
          ...g,
          nombre: nombres.get(g.clave) ?? null,
        })),
      },
      cargaEstudios: {
        enEstudio: ops.filter((f) => f.o.stage === 'estudio').length,
        borradores: borradores.length,
        costeEnEstudioCentimos: borradores.reduce((a, b) => a + b.coste, 0n),
        porResponsable: [...porResponsable].map(([usuarioId, estudios]) => ({
          usuarioId,
          estudios,
        })),
      },
      prevision,
      margenOfertadoVsReal: {
        obras: porObra,
        total: margenOfertadoVsReal(
          { ventaCentimos: venta, costeCentimos: coste },
          { contratoCentimos: contrato, margenFinObraCentimos: margenReal },
        ),
      },
      carteraContratada: cartera.total,
    });
  }
}
