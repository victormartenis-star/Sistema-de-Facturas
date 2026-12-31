import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  bankGuarantees,
  certificacionesSubcontrata,
  contacts,
  contratosSubcontrata,
  invoices,
  paymentMilestones,
  projects,
  retentionReleaseLines,
  retentionReleaseProposals,
  retentionReleases,
  subcontractChanges,
  type DbOrTx,
  type PaymentMilestone,
  type RetentionRelease,
  type RetentionReleaseProposal,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE22,
  ESTADOS_AVAL_VIVOS,
  ErrorProyecto,
  aplicarModificado,
  anularLiberacionSchema,
  anularPropuestaLiberacionSchema,
  importeAprobadoVigente,
  propuestaLiberacionSchema,
  type AnularPropuestaLiberacionInput,
  type EstadoPropuestaLiberacion,
  type PropuestaLiberacionDto,
  type PropuestaLiberacionInput,
  centsToNumeric,
  dividirVencimientoRetencion,
  esCertSubcontrataVigente,
  fromCents,
  liberacionRetencionSchema,
  modificadoSubcontrataSchema,
  mulDivRound,
  planLiberacionRetenciones,
  resumenRetencionesObra,
  reunirVencimientoRetencion,
  hoyMadrid,
  toCents,
  type AnularLiberacionInput,
  type CertSubcontrataStatus,
  type LadoRetencion,
  type LiberacionRetencionDto,
  type LiberacionRetencionInput,
  type ModificadoSubcontrataDto,
  type ModificadoSubcontrataInput,
  type RetencionesProyectoDto,
  type TipoLiberacionRetencion,
} from '@erp/shared';
import { AprobacionesService } from '../aprobaciones/aprobaciones.service';
import { AuditService, type EntradaAuditoria } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { usuarioPersistible } from '../common/request-context';
import { verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { sustituidoPorAval } from './retenciones';

function regla<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErrorProyecto) {
      throw new UnprocessableEntityException({
        code: e.codigo,
        message: e.message,
      });
    }
    throw e;
  }
}

type LiberacionParseada = ReturnType<typeof liberacionRetencionSchema.parse>;

/** Lo que guarda una propuesta para replanificar al ejecutarse. */
interface PlanPropuesta {
  vencimientoIds: string[];
  importes: { vencimientoId: string; importe: number }[];
}

function fechaNoFutura(fecha: string) {
  if (fecha > hoyMadrid()) {
    throw new UnprocessableEntityException({
      code: 'PS_RETENTION_NOT_OPEN',
      message: 'La fecha de liberación no puede ser futura',
    });
  }
}

const propuestaNoEncontrada = () =>
  new NotFoundException({
    code: 'PS_PROPOSAL_NOT_FOUND',
    message: 'Propuesta de liberación no encontrada',
  });

/** Facturas que generan retenciones vivas (mismo criterio que la interfaz). */
const FACTURAS_CONTABLES = sql.raw(`('aprobada', 'pagada', 'rectificada')`);

/**
 * Project System: retenciones de garantía de la obra (las que nos retiene el
 * cliente en sus certificaciones y las que retenemos a subcontratas), su
 * liberación por hito o por sustitución con aval bancario, y los modificados
 * del contrato de subcontrata.
 *
 * Liberar una retención adelanta su vencimiento (y guarda el anterior); el
 * cobro o pago lo hace después tesorería, así que no hay asiento propio ni
 * duplicidad. Anular la liberación devuelve el vencimiento si aún no se ha
 * cobrado o pagado nada de él.
 *
 * Liberación o sustitución **parcial** (Fase 14): el vencimiento se divide
 * en dos (el original con el resto y uno nuevo con lo liberado, a la fecha de
 * la liberación); la suma no cambia, así que la cartera no duplica nada.
 * Anularla reúne el importe en el original y deja el separado a cero.
 */
@Injectable()
export class ProjectSystemService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly aprobaciones: AprobacionesService,
  ) {}

  private async obra(ex: DbOrTx, projectId: string) {
    const accesibles = await this.dbs.getObrasAccesibles();
    if (accesibles !== null && !accesibles.includes(projectId)) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    }
    const [p] = await ex
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.companyId, this.dbs.getCompanyId()),
          isNull(projects.deletedAt),
        ),
      );
    if (!p)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Obra no encontrada',
      });
    return p;
  }

  /** Vencimientos de retención de la obra (facturas con alguna línea de la obra). */
  private async retencionesDe(ex: DbOrTx, projectId: string, ids?: string[]) {
    const r = await ex.execute(sql`
      select pm.id, pm.direction as lado, pm.amount::text as importe,
        pm.settled_amount::text as liquidado, pm.due_date::text as vencimiento,
        pm.status, pm.version, pm.payment_instrument as instrumento,
        i.id as "invoiceId", i.invoice_number as "invoiceNumber",
        c.id as "contactId", c.legal_name as "contactName"
      from payment_milestones pm
      join invoices i on i.id = pm.invoice_id
      join contacts c on c.id = i.contact_id
      where pm.company_id = ${this.dbs.getCompanyId()} and pm.kind = 'retencion'
        and pm.amount <> 0
        and i.status in ${FACTURAS_CONTABLES} and i.deleted_at is null
        and exists (select 1 from invoice_lines il where il.invoice_id = i.id and il.project_id = ${projectId})
        ${
          ids
            ? sql`and pm.id in (${sql.join(
                ids.map((x) => sql`${x}`),
                sql`, `,
              )})`
            : sql``
        }
      order by pm.due_date, pm.id`);
    return r.rows as {
      id: string;
      lado: LadoRetencion;
      importe: string;
      liquidado: string;
      vencimiento: string;
      status: string;
      version: number;
      instrumento: PaymentMilestone['paymentInstrument'];
      invoiceId: string;
      invoiceNumber: string;
      contactId: string;
      contactName: string;
    }[];
  }

  /** Liberación vigente de cada vencimiento. */
  private async liberacionesVigentes(ex: DbOrTx, milestoneIds: string[]) {
    if (milestoneIds.length === 0)
      return new Map<
        string,
        {
          r: RetentionRelease;
          anterior: string;
          avalRef: string | null;
          origen: string | null;
        }
      >();
    const filas = await ex
      .select({
        l: retentionReleaseLines,
        r: retentionReleases,
        avalRef: bankGuarantees.reference,
      })
      .from(retentionReleaseLines)
      .innerJoin(
        retentionReleases,
        eq(retentionReleases.id, retentionReleaseLines.releaseId),
      )
      .leftJoin(
        bankGuarantees,
        eq(bankGuarantees.id, retentionReleases.guaranteeId),
      )
      .where(
        and(
          inArray(retentionReleaseLines.milestoneId, milestoneIds),
          eq(retentionReleases.status, 'vigente'),
        ),
      );
    return new Map(
      filas.map((f) => [
        f.l.milestoneId,
        {
          r: f.r,
          anterior: f.l.previousDueDate,
          avalRef: f.avalRef,
          origen: f.l.sourceMilestoneId,
        },
      ]),
    );
  }

  async retenciones(
    projectId: string,
    fecha?: string,
  ): Promise<RetencionesProyectoDto> {
    const corte = fecha ?? hoyMadrid();
    await this.obra(this.dbs.db, projectId);
    const filas = await this.retencionesDe(this.dbs.db, projectId);
    const lib = await this.liberacionesVigentes(
      this.dbs.db,
      filas.map((f) => f.id),
    );
    return {
      projectId,
      fecha: corte,
      resumen: resumenRetencionesObra(
        corte,
        filas.map((f) => ({
          lado: f.lado,
          importe: f.importe,
          liquidado: f.liquidado,
          vencimiento: f.vencimiento,
          sustituidaAval: lib.get(f.id)?.r.kind === 'aval',
          liberadaHito: lib.get(f.id)?.r.kind === 'hito',
        })),
      ),
      retenciones: filas.map((f) => {
        const l = lib.get(f.id);
        return {
          vencimientoId: f.id,
          lado: f.lado,
          invoiceId: f.invoiceId,
          invoiceNumber: f.invoiceNumber,
          contactId: f.contactId,
          contactName: f.contactName,
          importe: fromCents(toCents(f.importe)),
          liquidado: fromCents(toCents(f.liquidado)),
          pendiente: fromCents(toCents(f.importe) - toCents(f.liquidado)),
          vencimiento: f.vencimiento,
          vencimientoOriginal: l?.anterior ?? null,
          vencimientoOrigenId: l?.origen ?? null,
          liberacion: l
            ? {
                id: l.r.id,
                tipo: l.r.kind as TipoLiberacionRetencion,
                avalId: l.r.guaranteeId,
                avalReferencia: l.avalRef,
                fecha: l.r.releaseDate,
              }
            : null,
        };
      }),
    };
  }

  private async liberacionDto(
    ex: DbOrTx,
    r: RetentionRelease,
  ): Promise<LiberacionRetencionDto> {
    const lineas = await ex
      .select()
      .from(retentionReleaseLines)
      .where(eq(retentionReleaseLines.releaseId, r.id));
    return {
      id: r.id,
      tipo: r.kind as TipoLiberacionRetencion,
      lado: r.side as LadoRetencion,
      projectId: r.projectId!,
      contactId: r.contactId,
      avalId: r.guaranteeId,
      fecha: r.releaseDate,
      importe: fromCents(toCents(r.amount)),
      estado: r.status as 'vigente' | 'anulado',
      motivo: r.reason,
      motivoAnulacion: r.cancelReason,
      lineas: lineas.map((l) => ({
        vencimientoId: l.milestoneId,
        importe: fromCents(toCents(l.amount)),
        vencimientoAnterior: l.previousDueDate,
        vencimientoOrigenId: l.sourceMilestoneId,
        parcial: l.sourceMilestoneId !== null,
      })),
      parcial: lineas.some((l) => l.sourceMilestoneId !== null),
      version: r.version,
    };
  }

  async liberaciones(projectId: string): Promise<LiberacionRetencionDto[]> {
    await this.obra(this.dbs.db, projectId);
    const filas = await this.dbs.db
      .select()
      .from(retentionReleases)
      .where(
        and(
          eq(retentionReleases.companyId, this.dbs.getCompanyId()),
          eq(retentionReleases.projectId, projectId),
        ),
      )
      .orderBy(desc(retentionReleases.createdAt));
    const out: LiberacionRetencionDto[] = [];
    for (const r of filas) out.push(await this.liberacionDto(this.dbs.db, r));
    return out;
  }

  /**
   * Libera retenciones de un mismo tercero y lado de la obra por hito o por
   * sustitución con un aval: el aval es del tipo de retención, del mismo
   * tercero, vivo y con la dirección que corresponde (recibido de la
   * subcontrata para lo que le retenemos; emitido por nosotros para lo que
   * nos retiene el cliente) y cubre lo sustituido.
   */
  async liberar(
    projectId: string,
    input: LiberacionRetencionInput,
  ): Promise<LiberacionRetencionDto> {
    const id = await this.dbs.db.transaction((tx) =>
      this.liberarEnTx(tx, projectId, input),
    );
    const [r] = await this.dbs.db
      .select()
      .from(retentionReleases)
      .where(eq(retentionReleases.id, id));
    return this.liberacionDto(this.dbs.db, r);
  }

  /** Permite incluir la sustitución en el cierre atómico de la certificación. */
  async liberarEnTx(
    tx: Tx,
    projectId: string,
    input: LiberacionRetencionInput,
  ): Promise<string> {
    const d = liberacionRetencionSchema.parse(input);
    fechaNoFutura(d.fecha);
    const prep = await this.prepararLiberacion(tx, projectId, d);
    // Fase 17: por encima de un umbral no se libera directamente; se
    // propone y pasa por el circuito multinivel (`liberacion_retencion`).
    const total = centsToNumeric(toCents(prep.plan.total));
    if (
      await this.aprobaciones.umbralAlcanzado(
        tx,
        'liberacion_retencion',
        total,
        projectId,
      )
    ) {
      throw new ConflictException({
        code: 'PS_RELEASE_APPROVAL_REQUIRED',
        message: `La liberación de ${total} € alcanza un umbral de aprobación: crea una propuesta (POST /project-system/obras/${projectId}/liberaciones/propuestas)`,
        importe: Number(total),
        operacion: 'liberacion_retencion',
      });
    }
    const { relId, auditoria } = await this.aplicarLiberacion(
      tx,
      projectId,
      d,
      prep,
    );
    await this.audit.registrar(tx, auditoria);
    return relId;
  }

  /**
   * Valida y planifica una liberación sin escribir nada: obra accesible,
   * período abierto, vencimientos de la obra (bloqueados), mismo tercero y
   * lado, sin liberación vigente y aval válido. La comparten la liberación
   * directa, la propuesta y su ejecución.
   */
  private async prepararLiberacion(
    tx: Tx,
    projectId: string,
    d: LiberacionParseada,
  ) {
    const companyId = this.dbs.getCompanyId();
    await this.obra(tx, projectId);
    // Sin asiento propio, pero cambia la cartera a esa fecha: período abierto.
    await this.contabilidad.exigirPeriodoAbiertoEnTx(tx, companyId, d.fecha);
    const ids = [...new Set(d.vencimientoIds)].sort();
    // Bloqueo estable de los vencimientos (orden por id).
    await tx
      .select({ id: paymentMilestones.id })
      .from(paymentMilestones)
      .where(inArray(paymentMilestones.id, ids))
      .orderBy(paymentMilestones.id)
      .for('update');
    const filas = await this.retencionesDe(tx, projectId, ids);
    if (filas.length !== ids.length) {
      throw new UnprocessableEntityException({
        code: 'PS_RETENTION_NOT_FOUND',
        message: 'Alguna retención no es de esta obra',
      });
    }
    const lado = filas[0].lado;
    const contactId = filas[0].contactId;
    if (filas.some((f) => f.lado !== lado || f.contactId !== contactId)) {
      throw new UnprocessableEntityException({
        code: 'PS_RETENTION_MIXED',
        message: 'Libera a la vez solo retenciones del mismo tercero y lado',
      });
    }
    const ya = await this.liberacionesVigentes(tx, ids);
    if (ya.size > 0) {
      throw new ConflictException({
        code: 'PS_RETENTION_ALREADY_RELEASED',
        message: 'Alguna retención ya está liberada',
      });
    }
    let aval: { saldoVivo: string; yaSustituido: string } | null = null;
    if (d.tipo === 'aval') {
      const [g] = await tx
        .select()
        .from(bankGuarantees)
        .where(
          and(
            eq(bankGuarantees.id, d.avalId!),
            eq(bankGuarantees.companyId, companyId),
          ),
        )
        .for('update');
      const direccion = lado === 'pago' ? 'recibido' : 'emitido';
      if (
        !g ||
        g.type !== 'retencion_garantia' ||
        g.direction !== direccion ||
        g.contactId !== contactId ||
        !(ESTADOS_AVAL_VIVOS as readonly string[]).includes(g.status)
      ) {
        throw new UnprocessableEntityException({
          code: 'PS_GUARANTEE_INVALID',
          message: `El aval debe ser de retención de garantía, ${direccion}, vivo y del mismo tercero`,
        });
      }
      aval = {
        saldoVivo: g.outstandingAmount,
        yaSustituido: await sustituidoPorAval(tx, g.id),
      };
    }
    const parciales = new Map(
      (d.importes ?? []).map((p) => [p.vencimientoId, p.importe]),
    );
    const plan = regla(() =>
      planLiberacionRetenciones({
        fecha: d.fecha,
        retenciones: filas.map((f) => ({
          id: f.id,
          pendiente: centsToNumeric(toCents(f.importe) - toCents(f.liquidado)),
          vencimiento: f.vencimiento,
          importe: parciales.get(f.id) ?? null,
        })),
        aval,
      }),
    );
    return { filas, lado, contactId, plan };
  }

  /** Escribe la liberación planificada; devuelve su id y su rastro de auditoría. */
  private async aplicarLiberacion(
    tx: Tx,
    projectId: string,
    d: LiberacionParseada,
    prep: Awaited<ReturnType<ProjectSystemService['prepararLiberacion']>>,
  ): Promise<{ relId: string; auditoria: EntradaAuditoria[] }> {
    const companyId = this.dbs.getCompanyId();
    const { filas, lado, contactId, plan } = prep;
    const [rel] = await tx
      .insert(retentionReleases)
      .values({
        companyId,
        kind: d.tipo,
        side: lado,
        projectId,
        contactId,
        guaranteeId: d.avalId ?? null,
        releaseDate: d.fecha,
        amount: centsToNumeric(toCents(plan.total)),
        reason: d.motivo,
        createdBy: usuarioPersistible(),
      })
      .returning();
    const auditoria: EntradaAuditoria[] = [];
    for (const l of plan.lineas) {
      const f = filas.find((x) => x.id === l.id)!;
      if (!l.parcial) {
        // Liberación entera: se adelanta el vencimiento (como hasta ahora).
        await tx.insert(retentionReleaseLines).values({
          companyId,
          releaseId: rel.id,
          milestoneId: f.id,
          amount: centsToNumeric(toCents(l.importe)),
          previousDueDate: l.vencimientoAnterior,
        });
        await tx
          .update(paymentMilestones)
          .set({
            dueDate: d.fecha,
            version: f.version + 1,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentMilestones.id, f.id),
              eq(paymentMilestones.version, f.version),
            ),
          );
        auditoria.push({
          entityType: 'payment_milestone',
          entityId: f.id,
          action: 'update',
          oldData: { dueDate: f.vencimiento },
          newData: { dueDate: d.fecha, liberacion: rel.id },
        });
        continue;
      }
      // Liberación parcial: el vencimiento se divide; solo la parte
      // liberada adelanta su fecha. La suma no cambia (sin duplicidad).
      const div = regla(() =>
        dividirVencimientoRetencion({
          importe: f.importe,
          liquidado: f.liquidado,
          liberar: l.importe,
        }),
      );
      await tx
        .update(paymentMilestones)
        .set({
          amount: div.importeOriginal,
          version: f.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(paymentMilestones.id, f.id),
            eq(paymentMilestones.version, f.version),
          ),
        );
      const [nuevo] = await tx
        .insert(paymentMilestones)
        .values({
          companyId,
          invoiceId: f.invoiceId,
          direction: f.lado,
          kind: 'retencion',
          paymentInstrument: f.instrumento,
          dueDate: d.fecha,
          amount: div.importeLiberado,
        })
        .returning();
      await tx.insert(retentionReleaseLines).values({
        companyId,
        releaseId: rel.id,
        milestoneId: nuevo.id,
        sourceMilestoneId: f.id,
        amount: div.importeLiberado,
        previousDueDate: l.vencimientoAnterior,
      });
      auditoria.push(
        {
          entityType: 'payment_milestone',
          entityId: f.id,
          action: 'update',
          oldData: { amount: f.importe },
          newData: {
            amount: div.importeOriginal,
            liberacionParcial: rel.id,
            vencimientoSeparado: nuevo.id,
          },
        },
        {
          entityType: 'payment_milestone',
          entityId: nuevo.id,
          action: 'create',
          newData: {
            ...nuevo,
            liberacion: rel.id,
            vencimientoOrigen: f.id,
          },
        },
      );
    }
    return {
      relId: rel.id,
      auditoria: [
        {
          entityType: 'retention_release',
          entityId: rel.id,
          action: 'create',
          newData: { ...rel, lineas: plan.lineas },
        },
        ...auditoria,
      ],
    };
  }

  /* ───────────── propuestas de liberación con aprobación (Fase 17) ───────────── */

  private async propuestaDto(
    ex: DbOrTx,
    p: RetentionReleaseProposal,
  ): Promise<PropuestaLiberacionDto> {
    const [c] = await ex
      .select({ nombre: contacts.legalName })
      .from(contacts)
      .where(eq(contacts.id, p.contactId));
    const plan = p.plan as PlanPropuesta;
    return {
      id: p.id,
      tipo: p.kind as TipoLiberacionRetencion,
      lado: p.side as LadoRetencion,
      projectId: p.projectId,
      contactId: p.contactId,
      contactName: c?.nombre ?? '',
      avalId: p.guaranteeId,
      fecha: p.releaseDate,
      importe: fromCents(toCents(p.amount)),
      motivo: p.reason,
      estado: p.status as EstadoPropuestaLiberacion,
      vencimientoIds: plan.vencimientoIds,
      importes: plan.importes,
      liberacionId: p.releaseId,
      motivoAnulacion: p.cancelReason,
      creadaPor: p.createdBy,
      creadaEn: p.createdAt.toISOString(),
      version: p.version,
    };
  }

  async propuestas(projectId: string): Promise<PropuestaLiberacionDto[]> {
    await this.obra(this.dbs.db, projectId);
    const filas = await this.dbs.db
      .select()
      .from(retentionReleaseProposals)
      .where(
        and(
          eq(retentionReleaseProposals.companyId, this.dbs.getCompanyId()),
          eq(retentionReleaseProposals.projectId, projectId),
        ),
      )
      .orderBy(desc(retentionReleaseProposals.createdAt));
    const out: PropuestaLiberacionDto[] = [];
    for (const p of filas) out.push(await this.propuestaDto(this.dbs.db, p));
    return out;
  }

  /**
   * Propone una liberación o sustitución por aval: se valida y planifica igual
   * que la directa, pero no toca los vencimientos. Si alcanza un umbral, abre
   * la solicitud multinivel (avisos dirigidos) en la misma transacción.
   */
  async proponer(
    projectId: string,
    input: PropuestaLiberacionInput,
  ): Promise<PropuestaLiberacionDto> {
    const d = propuestaLiberacionSchema.parse(input);
    fechaNoFutura(d.fecha);
    const companyId = this.dbs.getCompanyId();
    const id = await this.dbs.db.transaction(async (tx) => {
      const prep = await this.prepararLiberacion(tx, projectId, d);
      const ids = prep.filas.map((f) => f.id);
      const [solapada] = await tx
        .select({ id: retentionReleaseProposals.id })
        .from(retentionReleaseProposals)
        .where(
          and(
            eq(retentionReleaseProposals.companyId, companyId),
            eq(retentionReleaseProposals.projectId, projectId),
            eq(retentionReleaseProposals.status, 'pendiente'),
            sql`${retentionReleaseProposals.plan} -> 'vencimientoIds' ?| array[${sql.join(
              ids.map((x) => sql`${x}`),
              sql`, `,
            )}]::text[]`,
          ),
        )
        .limit(1);
      if (solapada) {
        throw new ConflictException({
          code: 'PS_RETENTION_ALREADY_RELEASED',
          message: 'Alguna retención ya está en una propuesta pendiente',
          propuestaId: solapada.id,
        });
      }
      const plan: PlanPropuesta = {
        vencimientoIds: [...new Set(d.vencimientoIds)].sort(),
        importes: (d.importes ?? []).map((p) => ({
          vencimientoId: p.vencimientoId,
          importe: p.importe,
        })),
      };
      const [p] = await tx
        .insert(retentionReleaseProposals)
        .values({
          companyId,
          projectId,
          contactId: prep.contactId,
          kind: d.tipo,
          side: prep.lado,
          guaranteeId: d.avalId ?? null,
          releaseDate: d.fecha,
          amount: centsToNumeric(toCents(prep.plan.total)),
          reason: d.motivo,
          plan,
          createdBy: usuarioPersistible(),
        })
        .returning();
      // Primero el alta (deja el creador para la SoD), después la solicitud.
      await this.audit.registrar(tx, {
        entityType: 'retention_release_proposal',
        entityId: p.id,
        action: 'create',
        newData: { ...p, lineas: prep.plan.lineas },
      });
      await this.aprobaciones.solicitarSiProcede(
        tx,
        'liberacion_retencion',
        p.id,
        d.motivo,
      );
      return p.id;
    });
    return this.propuestaPorId(id);
  }

  private async propuestaPorId(id: string): Promise<PropuestaLiberacionDto> {
    const [p] = await this.dbs.db
      .select()
      .from(retentionReleaseProposals)
      .where(
        and(
          eq(retentionReleaseProposals.id, id),
          eq(retentionReleaseProposals.companyId, this.dbs.getCompanyId()),
        ),
      );
    if (!p) throw propuestaNoEncontrada();
    await this.obra(this.dbs.db, p.projectId);
    return this.propuestaDto(this.dbs.db, p);
  }

  private async bloquearPropuesta(
    tx: Tx,
    id: string,
    version: number | undefined,
  ): Promise<RetentionReleaseProposal> {
    const [p] = await tx
      .select()
      .from(retentionReleaseProposals)
      .where(
        and(
          eq(retentionReleaseProposals.id, id),
          eq(retentionReleaseProposals.companyId, this.dbs.getCompanyId()),
        ),
      )
      .for('update');
    if (!p) throw propuestaNoEncontrada();
    await this.obra(tx, p.projectId);
    verificarVersion(p.version, version);
    if (p.status !== 'pendiente') {
      throw new ConflictException({
        code: 'PS_PROPOSAL_NOT_PENDING',
        message: `La propuesta está ${p.status}`,
      });
    }
    return p;
  }

  /**
   * Ejecuta una propuesta aprobada: puerta multinivel (409 APPROVAL_*), nueva
   * planificación con los datos de hoy y exigencia de que el importe sea
   * exactamente el aprobado (409 PS_PROPOSAL_STALE); después, la misma
   * escritura que la liberación directa.
   */
  async ejecutarPropuesta(
    id: string,
    version: number | undefined,
  ): Promise<PropuestaLiberacionDto> {
    await this.dbs.db.transaction(async (tx) => {
      const p = await this.bloquearPropuesta(tx, id, version);
      // Antes de escribir nada en la auditoría (la puerta audita su bloqueo aparte).
      await this.aprobaciones.exigir(tx, 'liberacion_retencion', p.id);
      const plan = p.plan as PlanPropuesta;
      const d = liberacionRetencionSchema.parse({
        tipo: p.kind,
        fecha: p.releaseDate,
        vencimientoIds: plan.vencimientoIds,
        importes: plan.importes.length > 0 ? plan.importes : undefined,
        avalId: p.guaranteeId ?? undefined,
        motivo: p.reason,
      });
      const prep = await this.prepararLiberacion(tx, p.projectId, d);
      const vig = importeAprobadoVigente(p.amount, prep.plan.total);
      if (!vig.vigente) {
        throw new ConflictException({
          code: 'PS_PROPOSAL_STALE',
          message: `La liberación sería hoy de ${centsToNumeric(toCents(prep.plan.total))} € y se aprobó por ${p.amount} €: anula la propuesta y crea otra`,
          aprobado: Number(p.amount),
          actual: Number(centsToNumeric(toCents(prep.plan.total))),
        });
      }
      const { relId, auditoria } = await this.aplicarLiberacion(
        tx,
        p.projectId,
        d,
        prep,
      );
      await cambiarEstado(
        tx,
        retentionReleaseProposals,
        'retention_release_proposal',
        p.id,
        'pendiente',
        'ejecutada',
        { releaseId: relId },
        p.version,
      );
      await this.audit.registrar(tx, [
        {
          entityType: 'retention_release_proposal',
          entityId: p.id,
          action: 'update',
          oldData: { status: 'pendiente', releaseId: null },
          newData: { status: 'ejecutada', releaseId: relId },
        },
        ...auditoria,
      ]);
    });
    return this.propuestaPorId(id);
  }

  /** Retira una propuesta pendiente; su solicitud viva queda invalidada. */
  async anularPropuesta(
    id: string,
    input: AnularPropuestaLiberacionInput,
    version: number | undefined,
  ): Promise<PropuestaLiberacionDto> {
    const { motivo } = anularPropuestaLiberacionSchema.parse(input);
    await this.dbs.db.transaction(async (tx) => {
      const p = await this.bloquearPropuesta(tx, id, version);
      await cambiarEstado(
        tx,
        retentionReleaseProposals,
        'retention_release_proposal',
        p.id,
        'pendiente',
        'anulada',
        { cancelReason: motivo },
        p.version,
      );
      await this.aprobaciones.invalidarSiProcede(tx, {
        operacion: 'liberacion_retencion',
        entidadId: p.id,
        importeNuevo: p.amount,
        motivo: `Propuesta anulada: ${motivo}`,
        forzar: true,
      });
      await this.audit.registrar(tx, {
        entityType: 'retention_release_proposal',
        entityId: p.id,
        action: 'update',
        oldData: { status: 'pendiente' },
        newData: { status: 'anulada', motivo },
      });
    });
    return this.propuestaPorId(id);
  }

  /** Deshace una liberación si sus retenciones no se han cobrado ni pagado. */
  async anularLiberacion(
    id: string,
    input: AnularLiberacionInput,
    version: number | undefined,
  ): Promise<LiberacionRetencionDto> {
    const { motivo } = anularLiberacionSchema.parse(input);
    await this.dbs.db.transaction(async (tx) => {
      const [r] = await tx
        .select()
        .from(retentionReleases)
        .where(
          and(
            eq(retentionReleases.id, id),
            eq(retentionReleases.companyId, this.dbs.getCompanyId()),
          ),
        )
        .for('update');
      if (!r)
        throw new NotFoundException({
          code: 'PS_RELEASE_NOT_FOUND',
          message: 'Liberación no encontrada',
        });
      await this.obra(tx, r.projectId!);
      verificarVersion(r.version, version);
      if (r.status !== 'vigente') {
        throw new ConflictException({
          code: 'PS_RELEASE_ALREADY_CANCELLED',
          message: 'La liberación ya está anulada',
        });
      }
      const lineas = await tx
        .select()
        .from(retentionReleaseLines)
        .where(eq(retentionReleaseLines.releaseId, r.id));
      const implicados = [
        ...new Set(
          lineas.flatMap((l) =>
            l.sourceMilestoneId
              ? [l.milestoneId, l.sourceMilestoneId]
              : [l.milestoneId],
          ),
        ),
      ];
      const ms = await tx
        .select()
        .from(paymentMilestones)
        .where(inArray(paymentMilestones.id, implicados))
        .orderBy(paymentMilestones.id)
        .for('update');
      // Fase 22: si la factura se rectificó en total, sus vencimientos de
      // retención quedaron cerrados por lo liquidado: deshacer la liberación
      // resucitaría un importe que la rectificativa ya cubre.
      const rectificadas = await tx
        .select({ numero: invoices.invoiceNumber })
        .from(invoices)
        .where(
          and(
            inArray(
              invoices.id,
              ms.map((m) => m.invoiceId),
            ),
            eq(invoices.status, 'rectificada'),
          ),
        );
      if (rectificadas.length > 0) {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE22.LIBERACION_FACTURA_RECTIFICADA,
          message: `La factura ${rectificadas
            .map((f) => f.numero)
            .join(
              ', ',
            )} ya está rectificada: la liberación forma parte de su historia y no se deshace`,
        });
      }
      const liquidada = () =>
        new ConflictException({
          code: 'PS_RELEASE_SETTLED',
          message:
            'La retención liberada ya se ha cobrado o pagado (total o parcialmente): no se deshace',
        });
      for (const l of lineas) {
        const m = ms.find((x) => x.id === l.milestoneId)!;
        // Liquidado más allá de lo que había al liberar: ya se cobró o pagó.
        if (toCents(m.amount) - toCents(m.settledAmount) < toCents(l.amount)) {
          throw liquidada();
        }
        // La parte separada en una liberación parcial no puede tener nada liquidado.
        if (l.sourceMilestoneId && toCents(m.settledAmount) !== 0n) {
          throw liquidada();
        }
      }
      const auditoria: EntradaAuditoria[] = [];
      for (const l of lineas) {
        const m = ms.find((x) => x.id === l.milestoneId)!;
        if (!l.sourceMilestoneId) {
          await tx
            .update(paymentMilestones)
            .set({
              dueDate: l.previousDueDate,
              version: m.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(paymentMilestones.id, m.id));
          auditoria.push({
            entityType: 'payment_milestone',
            entityId: l.milestoneId,
            action: 'update',
            oldData: { dueDate: r.releaseDate },
            newData: { dueDate: l.previousDueDate },
          });
          continue;
        }
        // Liberación parcial: el importe vuelve al vencimiento original y la
        // parte separada queda a cero (cerrada, trazable en la auditoría).
        const o = ms.find((x) => x.id === l.sourceMilestoneId)!;
        const reunido = regla(() =>
          reunirVencimientoRetencion({
            importeOriginal: o.amount,
            importeDividido: m.amount,
            liquidadoDividido: m.settledAmount,
          }),
        );
        if (o.status === 'pagado') {
          // Liquidado entero entretanto: recupera pendiente y vuelve a previsto.
          await cambiarEstado(
            tx,
            paymentMilestones,
            'milestone',
            o.id,
            'pagado',
            'previsto',
            { amount: reunido.importeOriginal, paidAt: null },
            o.version,
          );
        } else {
          await tx
            .update(paymentMilestones)
            .set({
              amount: reunido.importeOriginal,
              version: o.version + 1,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(paymentMilestones.id, o.id),
                eq(paymentMilestones.version, o.version),
              ),
            );
        }
        await cambiarEstado(
          tx,
          paymentMilestones,
          'milestone',
          m.id,
          'previsto',
          'pagado',
          { amount: '0.00', paidAt: hoyMadrid() },
          m.version,
        );
        auditoria.push(
          {
            entityType: 'payment_milestone',
            entityId: o.id,
            action: 'update',
            oldData: { amount: o.amount, status: o.status },
            newData: {
              amount: reunido.importeOriginal,
              status: 'previsto',
              liberacionAnulada: r.id,
            },
          },
          {
            entityType: 'payment_milestone',
            entityId: m.id,
            action: 'update',
            oldData: { amount: m.amount, status: m.status },
            newData: {
              amount: '0.00',
              status: 'pagado',
              reunidoEn: o.id,
            },
          },
        );
      }
      await cambiarEstado(
        tx,
        retentionReleases,
        'retention_release',
        r.id,
        'vigente',
        'anulado',
        { cancelReason: motivo },
        r.version,
      );
      await this.audit.registrar(tx, [
        {
          entityType: 'retention_release',
          entityId: r.id,
          action: 'update',
          oldData: { status: 'vigente' },
          newData: { status: 'anulado', motivo },
        },
        ...auditoria,
      ]);
    });
    const [r] = await this.dbs.db
      .select()
      .from(retentionReleases)
      .where(eq(retentionReleases.id, id));
    return this.liberacionDto(this.dbs.db, r);
  }

  /* ─────────────────── modificados de subcontrata ─────────────────── */

  private async contrato(ex: DbOrTx, id: string, bloquear = false) {
    const q = ex
      .select()
      .from(contratosSubcontrata)
      .where(
        and(
          eq(contratosSubcontrata.id, id),
          eq(contratosSubcontrata.companyId, this.dbs.getCompanyId()),
          isNull(contratosSubcontrata.deletedAt),
        ),
      );
    const [c] = bloquear ? await q.for('update') : await q;
    if (!c)
      throw new NotFoundException({
        code: 'SUBCONTRACT_NOT_FOUND',
        message: 'Contrato de subcontrata no encontrado',
      });
    await this.obra(ex, c.proyectoId);
    return c;
  }

  async modificados(contratoId: string): Promise<ModificadoSubcontrataDto[]> {
    await this.contrato(this.dbs.db, contratoId);
    const filas = await this.dbs.db
      .select()
      .from(subcontractChanges)
      .where(eq(subcontractChanges.contractId, contratoId))
      .orderBy(asc(subcontractChanges.number));
    return filas.map((m) => ({
      id: m.id,
      contratoId: m.contractId,
      numero: m.number,
      fecha: m.changeDate,
      importe: fromCents(toCents(m.amount)),
      importeAnterior: fromCents(toCents(m.previousAmount)),
      importeNuevo: fromCents(toCents(m.newAmount)),
      motivo: m.reason,
    }));
  }

  /**
   * Modificado (adenda) del contrato de subcontrata: actualiza el importe
   * contratado (nunca por debajo de lo certificado a origen) y recalcula el %
   * ejecutado. Bloquea el contrato, como las certificaciones.
   */
  async crearModificado(
    contratoId: string,
    input: ModificadoSubcontrataInput,
  ): Promise<ModificadoSubcontrataDto[]> {
    const d = modificadoSubcontrataSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    await this.dbs.db.transaction(async (tx) => {
      const c = await this.contrato(tx, contratoId, true);
      const certs = await tx
        .select({
          status: certificacionesSubcontrata.status,
          origen: certificacionesSubcontrata.importeOrigen,
          numero: certificacionesSubcontrata.numero,
        })
        .from(certificacionesSubcontrata)
        .where(
          and(
            eq(certificacionesSubcontrata.contratoId, c.id),
            isNull(certificacionesSubcontrata.deletedAt),
          ),
        );
      const vigentes = certs
        .filter((x) =>
          esCertSubcontrataVigente(x.status as CertSubcontrataStatus),
        )
        .sort((a, b) => b.numero - a.numero);
      const certificado = vigentes[0]?.origen ?? '0';
      const nuevo = regla(() =>
        aplicarModificado({
          importeVigente: c.importeTotal,
          importeModificado: d.importe,
          certificadoOrigen: certificado,
        }),
      );
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(subcontractChanges)
        .where(eq(subcontractChanges.contractId, c.id));
      const nuevoTxt = centsToNumeric(toCents(nuevo));
      const ejecutado = toCents(c.importeEjecutado);
      const pct = Number(mulDivRound(ejecutado, 10_000n, toCents(nuevo))) / 100;
      const [m] = await tx
        .insert(subcontractChanges)
        .values({
          companyId,
          contractId: c.id,
          number: Number(n) + 1,
          changeDate: d.fecha,
          amount: centsToNumeric(toCents(d.importe)),
          previousAmount: c.importeTotal,
          newAmount: nuevoTxt,
          reason: d.motivo,
          createdBy: usuarioPersistible(),
        })
        .returning();
      await tx
        .update(contratosSubcontrata)
        .set({
          importeTotal: nuevoTxt,
          pctEjecutado: pct.toFixed(2),
          updatedAt: new Date(),
        })
        .where(eq(contratosSubcontrata.id, c.id));
      await this.audit.registrar(tx, [
        {
          entityType: 'subcontract_change',
          entityId: m.id,
          action: 'create',
          newData: m,
        },
        {
          entityType: 'contrato_subcontrata',
          entityId: c.id,
          action: 'update',
          oldData: {
            importeTotal: c.importeTotal,
            pctEjecutado: c.pctEjecutado,
          },
          newData: {
            importeTotal: nuevoTxt,
            pctEjecutado: pct.toFixed(2),
            modificado: m.number,
          },
        },
      ]);
    });
    return this.modificados(contratoId);
  }
}
