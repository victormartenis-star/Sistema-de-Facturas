import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  bankAccounts,
  contacts,
  invoiceLines,
  invoices,
  paymentMilestones,
  paymentProposalLines,
  paymentProposals,
  sepaRemittanceItems,
  supplierPaymentHolds,
  type PaymentProposal,
  type SupplierPaymentHold,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_CONFLICTO_PROPUESTA_PAGO,
  ErrorPropuestaPago,
  bloqueoPagoDtoSchema,
  generarPropuestaPago,
  ibanValido,
  propuestaPagoDtoSchema,
  revisarPropuestaPago,
  todayIso,
  toCents,
  validarMaterializacionPago,
  type BloqueoPagoDto,
  type LineaPropuestaPago,
  type MotivoExclusionPago,
  type PropuestaPagoCreate,
  type PropuestaPagoDto,
  type TipoBloqueoPago,
  type VencimientoPagable,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { CumplimientoPagosService } from './cumplimiento-pagos.service';
import { TesoreriaObraService } from './tesoreria-obra.service';

const CONFLICTOS = new Set<string>(CODIGOS_CONFLICTO_PROPUESTA_PAGO);
const PROPUESTA_VIVA = ['borrador', 'aprobada'];

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** `ErrorPropuestaPago` → RFC 7807 (404 / 409 / 422). */
function errorPropuesta(
  code: string,
  message: string,
  detalle?: Record<string, unknown>,
): HttpException {
  const cuerpo = { code, message, ...detalle };
  if (code.endsWith('_NOT_FOUND')) return new NotFoundException(cuerpo);
  return CONFLICTOS.has(code)
    ? new ConflictException(cuerpo)
    : new UnprocessableEntityException(cuerpo);
}

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorPropuestaPago)
      throw errorPropuesta(e.code, e.message, e.detalle);
    throw e;
  }
}

interface Candidato extends VencimientoPagable {
  facturaId: string;
  contactId: string;
}

/**
 * Opción 1 — Propuestas de pago a proveedores por obra y su materialización
 * en la remesa de pagos de la obra (Fase 36). La propuesta no contabiliza:
 * el asiento llega con la emisión y liquidación de la remesa.
 */
@Injectable()
export class PropuestasPagoService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly tesoreriaObra: TesoreriaObraService,
    private readonly cumplimiento: CumplimientoPagosService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  /** Serializa propuestas y materializaciones de una obra. */
  private async bloquearObra(tx: Tx, obraId: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`propuesta-pago:${this.dbs.getCompanyId()}:${obraId}`}))`,
    );
  }

  /* ─────────────────────────── candidatos ─────────────────────────── */

  /**
   * Vencimientos de pago pendientes de facturas de compra aprobadas que
   * imputan a la obra, con su situación (remesa, propuesta, bloqueo, IBAN).
   */
  private async candidatos(
    tx: Tx,
    obraId: string,
    filtro: { fechaCorte?: string; ids?: string[]; excluirPropuesta?: string },
  ): Promise<Map<string, Candidato>> {
    const companyId = this.dbs.getCompanyId();
    const condiciones = [
      eq(paymentMilestones.companyId, companyId),
      eq(invoices.companyId, companyId),
      eq(invoices.kind, 'compra'),
      eq(invoices.status, 'aprobada'),
      isNull(invoices.deletedAt),
      eq(paymentMilestones.direction, 'pago'),
      eq(paymentMilestones.status, 'previsto'),
      sql`exists (select 1 from ${invoiceLines} where ${invoiceLines.invoiceId} = ${invoices.id} and ${invoiceLines.projectId} = ${obraId})`,
    ];
    if (filtro.fechaCorte)
      condiciones.push(lte(paymentMilestones.dueDate, filtro.fechaCorte));
    if (filtro.ids) condiciones.push(inArray(paymentMilestones.id, filtro.ids));
    const filas = await tx
      .select({ m: paymentMilestones, inv: invoices, c: contacts })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .innerJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(and(...condiciones))
      .orderBy(asc(paymentMilestones.dueDate), asc(paymentMilestones.id))
      .for('update', { of: paymentMilestones });
    const mapa = new Map<string, Candidato>();
    if (filas.length === 0) return mapa;
    const ids = filas.map((f) => f.m.id);
    const facturaIds = [...new Set(filas.map((f) => f.inv.id))];
    const lineas = await tx
      .select({ f: invoiceLines.invoiceId, p: invoiceLines.projectId })
      .from(invoiceLines)
      .where(inArray(invoiceLines.invoiceId, facturaIds));
    const remesados = new Set(
      (
        await tx
          .select({ id: sepaRemittanceItems.milestoneId })
          .from(sepaRemittanceItems)
          .where(
            and(
              inArray(sepaRemittanceItems.milestoneId, ids),
              eq(sepaRemittanceItems.status, 'incluida'),
            ),
          )
      ).map((r) => r.id),
    );
    const enPropuesta = new Set(
      (
        await tx
          .select({ id: paymentProposalLines.milestoneId })
          .from(paymentProposalLines)
          .innerJoin(
            paymentProposals,
            eq(paymentProposals.id, paymentProposalLines.proposalId),
          )
          .where(
            and(
              inArray(paymentProposalLines.milestoneId, ids),
              eq(paymentProposalLines.included, true),
              inArray(paymentProposals.status, PROPUESTA_VIVA),
              filtro.excluirPropuesta
                ? ne(paymentProposals.id, filtro.excluirPropuesta)
                : undefined,
            ),
          )
      ).map((r) => r.id),
    );
    const bloqueos = await tx
      .select()
      .from(supplierPaymentHolds)
      .where(
        and(
          eq(supplierPaymentHolds.companyId, companyId),
          eq(supplierPaymentHolds.status, 'activo'),
          inArray(supplierPaymentHolds.contactId, [
            ...new Set(filas.map((f) => f.c.id)),
          ]),
          or(
            isNull(supplierPaymentHolds.projectId),
            eq(supplierPaymentHolds.projectId, obraId),
          ),
        ),
      )
      .orderBy(
        asc(supplierPaymentHolds.createdAt),
        asc(supplierPaymentHolds.id),
      );
    for (const { m, inv, c } of filas) {
      const pendiente = toCents(m.amount) - toCents(m.settledAmount);
      const bloqueo = bloqueos.find(
        (b) => b.contactId === c.id && (!b.invoiceId || b.invoiceId === inv.id),
      );
      mapa.set(m.id, {
        id: m.id,
        facturaId: inv.id,
        contactId: c.id,
        obras: [
          ...new Set(lineas.filter((l) => l.f === inv.id).map((l) => l.p)),
        ],
        fechaVencimiento: m.dueDate,
        pendiente,
        enRemesaViva: remesados.has(m.id),
        enPropuestaViva: enPropuesta.has(m.id),
        bloqueoId: bloqueo?.id ?? null,
        ibanValido: ibanValido(c.iban),
      });
    }
    return mapa;
  }

  /* ───────────────────────────── lectura ───────────────────────────── */

  private async leer(
    db: Tx | DbService['db'],
    id: string,
    bloquear = false,
  ): Promise<PaymentProposal> {
    const consulta = db
      .select()
      .from(paymentProposals)
      .where(
        and(
          eq(paymentProposals.id, id),
          eq(paymentProposals.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [p] = bloquear ? await consulta.for('update') : await consulta;
    const allowed = await this.dbs.getObrasAccesibles(
      bloquear ? (db as Tx) : undefined,
    );
    if (!p || (allowed !== null && !allowed.includes(p.projectId)))
      throw errorPropuesta('PAY_PROP_NOT_FOUND', 'Propuesta no encontrada');
    return p;
  }

  async propuestas(f: {
    obraId?: string;
    estado?: string;
  }): Promise<PropuestaPagoDto[]> {
    if (f.obraId) await exigirObraAccesible(this.dbs, f.obraId);
    const allowed = await this.dbs.getObrasAccesibles();
    if (allowed !== null && allowed.length === 0) return [];
    const filas = await this.dbs.db
      .select()
      .from(paymentProposals)
      .where(
        and(
          eq(paymentProposals.companyId, this.dbs.getCompanyId()),
          f.obraId ? eq(paymentProposals.projectId, f.obraId) : undefined,
          f.estado ? eq(paymentProposals.status, f.estado) : undefined,
          allowed !== null
            ? inArray(paymentProposals.projectId, allowed)
            : undefined,
        ),
      )
      .orderBy(desc(paymentProposals.createdAt))
      .limit(200);
    const out: PropuestaPagoDto[] = [];
    for (const p of filas) out.push(await this.dto(this.dbs.db, p));
    return out;
  }

  async propuesta(id: string): Promise<PropuestaPagoDto> {
    return this.dto(this.dbs.db, await this.leer(this.dbs.db, id));
  }

  private async dto(
    db: Tx | DbService['db'],
    p: PaymentProposal,
  ): Promise<PropuestaPagoDto> {
    const lineas = await db
      .select({ l: paymentProposalLines, inv: invoices, c: contacts })
      .from(paymentProposalLines)
      .innerJoin(invoices, eq(invoices.id, paymentProposalLines.invoiceId))
      .innerJoin(contacts, eq(contacts.id, paymentProposalLines.contactId))
      .where(eq(paymentProposalLines.proposalId, p.id))
      .orderBy(asc(paymentProposalLines.position));
    return propuestaPagoDtoSchema.parse({
      id: p.id,
      numero: p.number,
      obraId: p.projectId,
      bankAccountId: p.bankAccountId,
      fechaCorte: p.cutoffDate,
      fechaEjecucion: p.executionDate,
      criterio: p.criterion,
      limiteCentimos: p.limitCents?.toString() ?? null,
      seleccionadoCentimos: p.selectedCents.toString(),
      seleccionados: p.selectedCount,
      estado: p.status,
      remesaId: p.remittanceId,
      concepto: p.memo,
      creadaPor: p.createdBy,
      aprobadaPor: p.approvedBy,
      aprobadaEn: p.approvedAt?.toISOString() ?? null,
      remesadaEn: p.remittedAt?.toISOString() ?? null,
      motivoAnulacion: p.cancelReason,
      lineas: lineas.map(({ l, inv, c }) => ({
        posicion: l.position,
        vencimientoId: l.milestoneId,
        facturaId: l.invoiceId,
        numeroFactura: inv.invoiceNumber,
        proveedorId: c.id,
        proveedor: c.legalName,
        fechaVencimiento: l.dueDate,
        pendienteCentimos: l.pendingCents.toString(),
        incluido: l.included,
        motivoExclusion: l.exclusionReason,
        bloqueoId: l.holdId,
      })),
      version: p.version,
    });
  }

  /* ───────────────────────────── generar ───────────────────────────── */

  async generar(
    d: PropuestaPagoCreate,
    clave?: string,
  ): Promise<PropuestaPagoDto> {
    const companyId = this.dbs.getCompanyId();
    const hoy = todayIso();
    if (d.fechaEjecucion < hoy)
      throw errorPropuesta(
        'PAY_PROP_DATE_INVALID',
        'La fecha de ejecución no puede ser pasada',
      );
    return this.dbs.db.transaction(async (tx) => {
      await exigirObraAccesible(this.dbs, d.obraId, { tx });
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/propuestas-pago',
        metodo: 'POST',
        cuerpo: d,
        contexto: { obraId: d.obraId },
      });
      if (idem.repetida) return propuestaPagoDtoSchema.parse(idem.respuesta);
      const [cuenta] = await tx
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.id, d.bankAccountId),
            eq(bankAccounts.companyId, companyId),
            eq(bankAccounts.isActive, true),
            eq(bankAccounts.kind, 'banco'),
            isNull(bankAccounts.deletedAt),
          ),
        );
      if (!cuenta)
        throw errorPropuesta(
          'BANK_ACCOUNT_NOT_FOUND',
          'Cuenta bancaria no encontrada o inactiva',
        );
      await this.bloquearObra(tx, d.obraId);
      // PRL/CAE caducada: bloqueos automáticos al día antes de seleccionar.
      await this.cumplimiento.sincronizarObraEnTx(tx, d.obraId);
      const candidatos = await this.candidatos(tx, d.obraId, {
        fechaCorte: d.fechaCorte,
      });
      const limite = d.limiteCentimos ? BigInt(d.limiteCentimos) : null;
      const r = regla(() =>
        generarPropuestaPago({
          obraId: d.obraId,
          criterio: d.criterio,
          limite,
          vencimientos: [...candidatos.values()],
        }),
      );
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`propuesta-pago-numero:${companyId}`}))`,
      );
      const anio = hoy.slice(0, 4);
      const [n] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(paymentProposals)
        .where(
          and(
            eq(paymentProposals.companyId, companyId),
            sql`${paymentProposals.number} like ${`PP-${anio}-%`}`,
          ),
        );
      const [p] = await tx
        .insert(paymentProposals)
        .values({
          companyId,
          projectId: d.obraId,
          number: `PP-${anio}-${String((n?.n ?? 0) + 1).padStart(4, '0')}`,
          bankAccountId: d.bankAccountId,
          cutoffDate: d.fechaCorte,
          executionDate: d.fechaEjecucion,
          criterion: d.criterio,
          limitCents: limite,
          selectedCents: r.seleccionado,
          selectedCount: r.seleccionados,
          memo: d.concepto ?? null,
          createdBy: this.usuario(),
        })
        .returning();
      await this.insertarLineas(tx, p.id, r.lineas, candidatos);
      const dto = await this.dto(tx, p);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'payment_proposal',
        entityId: p.id,
        action: 'create',
        newData: {
          ...dto,
          lineas: dto.lineas.map((l) => ({
            vencimientoId: l.vencimientoId,
            incluido: l.incluido,
            motivo: l.motivoExclusion,
          })),
        },
        meta: { opcion: 1, accion: 'generar', obraId: d.obraId },
      });
      return dto;
    });
  }

  private async insertarLineas(
    tx: Tx,
    proposalId: string,
    lineas: readonly LineaPropuestaPago[],
    candidatos: ReadonlyMap<string, Candidato>,
  ) {
    if (lineas.length === 0) return;
    await tx.insert(paymentProposalLines).values(
      lineas.map((l, i) => {
        const c = candidatos.get(l.vencimientoId)!;
        return {
          companyId: this.dbs.getCompanyId(),
          proposalId,
          position: i + 1,
          milestoneId: c.id,
          invoiceId: c.facturaId,
          contactId: c.contactId,
          dueDate: c.fechaVencimiento,
          pendingCents: l.pendiente,
          included: l.incluido,
          exclusionReason: l.motivo,
          holdId: l.bloqueoId,
        };
      }),
    );
  }

  /* ───────────────────────────── acciones ───────────────────────────── */

  private accion(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
    nombre: 'revisar' | 'aprobar' | 'remesar' | 'anular',
    cuerpo: object,
    hacer: (tx: Tx, p: PaymentProposal) => Promise<PaymentProposal>,
  ): Promise<PropuestaPagoDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la propuesta de pago');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const p = await this.leer(tx, id, true);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/propuestas-pago/${id}/${nombre}`,
        metodo: 'POST',
        cuerpo,
        contexto: { version },
      });
      if (idem.repetida) return propuestaPagoDtoSchema.parse(idem.respuesta);
      if (p.version !== version) throw precondicionFallida(p.version);
      await this.bloquearObra(tx, p.projectId);
      if (nombre === 'revisar' || nombre === 'remesar')
        await this.cumplimiento.sincronizarObraEnTx(tx, p.projectId);
      const antes = {
        estado: p.status,
        seleccionadoCentimos: p.selectedCents.toString(),
        seleccionados: p.selectedCount,
        remesaId: p.remittanceId,
        version: p.version,
      };
      const act = await hacer(tx, p);
      const dto = await this.dto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'payment_proposal',
        entityId: p.id,
        action: 'update',
        oldData: antes,
        newData: {
          estado: dto.estado,
          seleccionadoCentimos: dto.seleccionadoCentimos,
          seleccionados: dto.seleccionados,
          remesaId: dto.remesaId,
          version: dto.version,
          ...cuerpo,
        },
        meta: { opcion: 1, accion: nombre, obraId: p.projectId },
      });
      return dto;
    });
  }

  private async guardar(
    tx: Tx,
    p: PaymentProposal,
    cambios: Partial<typeof paymentProposals.$inferInsert>,
  ): Promise<PaymentProposal> {
    const [act] = await tx
      .update(paymentProposals)
      .set({
        ...cambios,
        version: sql`${paymentProposals.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(paymentProposals.id, p.id),
          eq(paymentProposals.version, p.version),
        ),
      )
      .returning();
    if (!act) throw precondicionFallida(p.version);
    return act;
  }

  private async lineasDe(tx: Tx, proposalId: string) {
    return tx
      .select()
      .from(paymentProposalLines)
      .where(eq(paymentProposalLines.proposalId, proposalId))
      .orderBy(asc(paymentProposalLines.position));
  }

  /** Incluye o excluye a mano líneas revisables (solo en borrador). */
  revisar(
    id: string,
    cambios: { vencimientoId: string; incluir: boolean }[],
    ifMatch?: string,
    clave?: string,
  ) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'revisar',
      { cambios },
      async (tx, p) => {
        if (p.status !== 'borrador')
          throw errorPropuesta(
            'PAY_PROP_NOT_DRAFT',
            'Solo se revisa una propuesta en borrador',
          );
        const actuales = await this.lineasDe(tx, p.id);
        const r = regla(() =>
          revisarPropuestaPago({
            limite: p.limitCents,
            lineas: actuales.map((l) => ({
              vencimientoId: l.milestoneId,
              pendiente: l.pendingCents,
              incluido: l.included,
              motivo: l.exclusionReason as MotivoExclusionPago | null,
              bloqueoId: l.holdId,
            })),
            cambios,
          }),
        );
        // Incluir a mano exige que el vencimiento no esté en otra propuesta viva.
        const nuevos = r.lineas
          .filter(
            (l) =>
              l.incluido &&
              !actuales.find((a) => a.milestoneId === l.vencimientoId)!
                .included,
          )
          .map((l) => l.vencimientoId);
        if (nuevos.length) {
          const vivos = await this.candidatos(tx, p.projectId, {
            ids: nuevos,
            excluirPropuesta: p.id,
          });
          const ocupados = nuevos.filter(
            (n) =>
              !vivos.get(n) ||
              vivos.get(n)!.enPropuestaViva ||
              vivos.get(n)!.bloqueoId !== null,
          );
          if (ocupados.length)
            throw errorPropuesta(
              'PAY_PROP_LINE_LOCKED',
              'El vencimiento ya no es pagable o está en otra propuesta viva',
              { vencimientoIds: ocupados },
            );
        }
        for (const l of r.lineas) {
          const a = actuales.find((x) => x.milestoneId === l.vencimientoId)!;
          if (a.included === l.incluido) continue;
          await tx
            .update(paymentProposalLines)
            .set({
              included: l.incluido,
              exclusionReason: l.motivo,
              holdId: null,
            })
            .where(eq(paymentProposalLines.id, a.id));
        }
        return this.guardar(tx, p, {
          selectedCents: r.seleccionado,
          selectedCount: r.seleccionados,
        });
      },
    );
  }

  /** Aprueba la propuesta; segregación: no la aprueba quien la generó. */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'aprobar', {}, async (tx, p) => {
      if (p.status !== 'borrador')
        throw errorPropuesta(
          'PAY_PROP_NOT_DRAFT',
          'Solo se aprueba una propuesta en borrador',
        );
      if (p.createdBy === this.usuario())
        throw new ForbiddenException({
          code: 'SOD_CONFLICT',
          message: 'Quien genera la propuesta de pago no puede aprobarla',
        });
      if (p.selectedCount === 0)
        throw errorPropuesta(
          'PAY_PROP_EMPTY',
          'La propuesta no tiene vencimientos incluidos',
        );
      return this.guardar(tx, p, {
        status: 'aprobada',
        approvedBy: this.usuario(),
        approvedAt: new Date(),
      });
    });
  }

  /**
   * Materializa la propuesta aprobada en la remesa de pagos de la obra
   * (Fase 36) en la misma transacción, tras revalidar cada vencimiento.
   */
  remesar(id: string, ifMatch?: string, clave?: string) {
    return this.accion(id, ifMatch, clave, 'remesar', {}, async (tx, p) => {
      if (p.status !== 'aprobada')
        throw errorPropuesta(
          'PAY_PROP_NOT_APPROVED',
          'Solo se remesa una propuesta aprobada',
        );
      if (p.executionDate < todayIso())
        throw errorPropuesta(
          'PAY_PROP_DATE_INVALID',
          'La fecha de ejecución ya ha pasado: anula y regenera la propuesta',
        );
      const incluidas = (await this.lineasDe(tx, p.id)).filter(
        (l) => l.included,
      );
      const actuales = await this.candidatos(tx, p.projectId, {
        ids: incluidas.map((l) => l.milestoneId),
        excluirPropuesta: p.id,
      });
      regla(() =>
        validarMaterializacionPago({
          obraId: p.projectId,
          incluidos: incluidas.map((l) => ({
            vencimientoId: l.milestoneId,
            pendiente: l.pendingCents,
          })),
          actuales,
        }),
      );
      const remesa = await this.tesoreriaObra.crearRemesaEnTx(
        tx,
        p.projectId,
        {
          bankAccountId: p.bankAccountId,
          fechaEjecucion: p.executionDate,
          vencimientoIds: incluidas.map((l) => l.milestoneId),
          concepto: p.memo ?? undefined,
        },
        { opcion: 1, propuestaId: p.id },
      );
      return this.guardar(tx, p, {
        status: 'remesada',
        remittanceId: remesa.id,
        remittedAt: new Date(),
      });
    });
  }

  anular(id: string, motivo: string, ifMatch?: string, clave?: string) {
    return this.accion(
      id,
      ifMatch,
      clave,
      'anular',
      { motivo },
      async (tx, p) => {
        if (!PROPUESTA_VIVA.includes(p.status))
          throw errorPropuesta(
            'PAY_PROP_NOT_DRAFT',
            'Una propuesta remesada no se anula: gestiona su remesa',
          );
        return this.guardar(tx, p, { status: 'anulada', cancelReason: motivo });
      },
    );
  }

  /* ───────────────────────────── bloqueos ───────────────────────────── */

  private bloqueoDto(b: SupplierPaymentHold): BloqueoPagoDto {
    return bloqueoPagoDtoSchema.parse({
      id: b.id,
      contactId: b.contactId,
      projectId: b.projectId,
      invoiceId: b.invoiceId,
      tipo: b.reasonKind,
      motivo: b.reason,
      estado: b.status,
      levantadoEn: b.releasedAt?.toISOString() ?? null,
      motivoLevantamiento: b.releaseReason,
      version: b.version,
    });
  }

  /** Con obras restringidas: globales del proveedor o de obras accesibles. */
  private visibleBloqueo(b: SupplierPaymentHold, allowed: string[] | null) {
    return allowed === null || !b.projectId || allowed.includes(b.projectId);
  }

  async bloqueos(f: { contactId?: string; estado?: string }) {
    const allowed = await this.dbs.getObrasAccesibles();
    const filas = await this.dbs.db
      .select()
      .from(supplierPaymentHolds)
      .where(
        and(
          eq(supplierPaymentHolds.companyId, this.dbs.getCompanyId()),
          f.contactId
            ? eq(supplierPaymentHolds.contactId, f.contactId)
            : undefined,
          f.estado ? eq(supplierPaymentHolds.status, f.estado) : undefined,
        ),
      )
      .orderBy(desc(supplierPaymentHolds.createdAt))
      .limit(500);
    return filas
      .filter((b) => this.visibleBloqueo(b, allowed))
      .map((b) => this.bloqueoDto(b));
  }

  async crearBloqueo(
    d: {
      contactId: string;
      projectId?: string | null;
      invoiceId?: string | null;
      tipo: TipoBloqueoPago;
      motivo: string;
    },
    clave?: string,
  ): Promise<BloqueoPagoDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/propuestas-pago/bloqueos',
        metodo: 'POST',
        cuerpo: d,
        contexto: {},
      });
      if (idem.repetida) return bloqueoPagoDtoSchema.parse(idem.respuesta);
      const [c] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            eq(contacts.id, d.contactId),
            eq(contacts.companyId, companyId),
            isNull(contacts.deletedAt),
          ),
        );
      if (!c)
        throw new NotFoundException({
          code: 'CONTACT_NOT_FOUND',
          message: 'Contacto no encontrado',
        });
      if (d.projectId) await exigirObraAccesible(this.dbs, d.projectId, { tx });
      if (d.invoiceId) {
        const [inv] = await tx
          .select({ id: invoices.id, contactId: invoices.contactId })
          .from(invoices)
          .where(
            and(
              eq(invoices.id, d.invoiceId),
              eq(invoices.companyId, companyId),
            ),
          );
        const allowed = await this.dbs.getObrasAccesibles(tx);
        const obras = inv
          ? await tx
              .select({ p: invoiceLines.projectId })
              .from(invoiceLines)
              .where(eq(invoiceLines.invoiceId, inv.id))
          : [];
        if (
          !inv ||
          (allowed !== null && !obras.some((o) => o.p && allowed.includes(o.p)))
        )
          throw new NotFoundException({
            code: 'INVOICE_NOT_FOUND',
            message: 'Factura no encontrada',
          });
        if (inv.contactId !== d.contactId)
          throw errorPropuesta(
            'PAY_HOLD_INVOICE_OTHER_CONTACT',
            'La factura es de otro proveedor',
          );
      }
      const [b] = await tx
        .insert(supplierPaymentHolds)
        .values({
          companyId,
          contactId: d.contactId,
          projectId: d.projectId ?? null,
          invoiceId: d.invoiceId ?? null,
          reasonKind: d.tipo,
          reason: d.motivo,
          createdBy: this.usuario(),
        })
        .returning();
      const dto = this.bloqueoDto(b);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'supplier_payment_hold',
        entityId: b.id,
        action: 'create',
        newData: dto,
        meta: { opcion: 1, accion: 'bloquear' },
      });
      return dto;
    });
  }

  async levantarBloqueo(
    id: string,
    motivo: string,
    ifMatch?: string,
    clave?: string,
  ): Promise<BloqueoPagoDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el bloqueo de pago');
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const [b] = await tx
        .select()
        .from(supplierPaymentHolds)
        .where(
          and(
            eq(supplierPaymentHolds.id, id),
            eq(supplierPaymentHolds.companyId, companyId),
          ),
        )
        .for('update');
      const allowed = await this.dbs.getObrasAccesibles(tx);
      if (!b || !this.visibleBloqueo(b, allowed))
        throw errorPropuesta('PAY_HOLD_NOT_FOUND', 'Bloqueo no encontrado');
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/propuestas-pago/bloqueos/${id}/levantar`,
        metodo: 'POST',
        cuerpo: { motivo },
        contexto: { version },
      });
      if (idem.repetida) return bloqueoPagoDtoSchema.parse(idem.respuesta);
      if (b.version !== version) throw precondicionFallida(b.version);
      if (b.status !== 'activo')
        throw errorPropuesta(
          'PAY_HOLD_NOT_ACTIVE',
          'El bloqueo ya está levantado',
        );
      if (await this.cumplimiento.esAutomaticoEnTx(tx, b.id))
        throw errorPropuesta(
          'PAY_HOLD_AUTOMATIC',
          'Bloqueo automático por PRL/CAE: se levanta al regularizar la documentación o con una exención',
        );
      const [act] = await tx
        .update(supplierPaymentHolds)
        .set({
          status: 'levantado',
          releasedAt: new Date(),
          releasedBy: this.usuario(),
          releaseReason: motivo,
          version: sql`${supplierPaymentHolds.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(supplierPaymentHolds.id, b.id),
            eq(supplierPaymentHolds.version, b.version),
          ),
        )
        .returning();
      const dto = this.bloqueoDto(act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'supplier_payment_hold',
        entityId: b.id,
        action: 'update',
        oldData: { estado: b.status, version: b.version },
        newData: { estado: act.status, version: act.version, motivo },
        meta: { opcion: 1, accion: 'levantar' },
      });
      return dto;
    });
  }
}
