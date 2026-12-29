import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  caeHabilitaciones,
  complianceHoldRuns,
  compliancePaymentHolds,
  complianceWaivers,
  contactComplianceDocs,
  contacts,
  invoiceLines,
  invoices,
  paymentMilestones,
  proveedores,
  supplierPaymentHolds,
  type ComplianceHoldRun,
  type CompliancePaymentHold,
} from '@erp/db';
import {
  bloqueoCumplimientoDtoSchema,
  evaluacionCumplimientoPagoDtoSchema,
  evaluarCumplimientoPago,
  impactoBloqueoCumplimiento,
  planificarSincronizacionCumplimiento,
  sincronizacionCumplimientoDtoSchema,
  textoMotivosCumplimiento,
  toCents,
  hoyMadrid,
  type AmbitoIncumplido,
  type BloqueoCumplimientoDto,
  type ComplianceDocType,
  type EvaluacionCumplimientoPago,
  type EvaluacionCumplimientoPagoDto,
  type MotivoCumplimientoPago,
  type SincronizacionCumplimientoDto,
  type VencimientoRetenible,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado, cambiarEstadoMasivo } from '../common/cambiar-estado';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';

type Tx = Parameters<Parameters<DbService['db']['transaction']>[0]>[0];
type Origen = 'manual' | 'propuesta' | 'revision';
interface Cambio {
  bloqueoId: string;
  contactId: string;
  obraId: string | null;
  accion: 'activado' | 'resuelto' | 'actualizado';
}
interface Datos {
  nombre: string;
  evaluacion: EvaluacionCumplimientoPago;
  requiere: boolean;
}

const noEncontrado = () =>
  new NotFoundException({
    code: 'PAY_COMPLIANCE_HOLD_NOT_FOUND',
    message: 'Bloqueo por cumplimiento no encontrado',
  });

/**
 * Opción 1 — Bloqueo automático de pagos por documentación PRL/CAE caducada.
 * Evalúa la homologación del proveedor (`contact_compliance_docs`, exención)
 * y sus habilitaciones CAE por obra, y mantiene en la misma transacción los
 * `supplier_payment_holds` de tipo `cumplimiento` y su vínculo trazable
 * (`compliance_payment_holds`). Las propuestas de pago lo ejecutan antes de
 * seleccionar o remesar, así que un vencimiento no se paga con PRL/CAE
 * caducada. No contabiliza.
 */
@Injectable()
export class CumplimientoPagosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  /* ─────────────────────────── evaluación ─────────────────────────── */

  /** Proveedores sujetos a control: exigen homologación, tienen CAE o un bloqueo vivo. */
  private async contactosSujetos(tx: Tx): Promise<string[]> {
    const companyId = this.dbs.getCompanyId();
    const filas = await tx.execute<{ id: string }>(sql`
      select ${contacts.id} as id from ${contacts}
       where ${contacts.companyId} = ${companyId} and ${contacts.deletedAt} is null
         and (${contacts.requiresCompliance}
              or exists (select 1 from ${proveedores} join ${caeHabilitaciones}
                           on ${caeHabilitaciones.proveedorId} = ${proveedores.id}
                          where ${proveedores.contactId} = ${contacts.id}
                            and ${caeHabilitaciones.companyId} = ${companyId}
                            and ${caeHabilitaciones.deletedAt} is null)
              or exists (select 1 from ${compliancePaymentHolds}
                          where ${compliancePaymentHolds.contactId} = ${contacts.id}
                            and ${compliancePaymentHolds.companyId} = ${companyId}
                            and ${compliancePaymentHolds.status} = 'activo'))`);
    return filas.rows.map((r) => r.id);
  }

  private async evaluar(
    tx: Tx,
    ids: string[],
    hoy: string,
  ): Promise<Map<string, Datos>> {
    const companyId = this.dbs.getCompanyId();
    const mapa = new Map<string, Datos>();
    if (ids.length === 0) return mapa;
    const [cs, docs, exenciones, cae] = await Promise.all([
      tx
        .select({
          id: contacts.id,
          nombre: contacts.legalName,
          requiere: contacts.requiresCompliance,
        })
        .from(contacts)
        .where(
          and(
            inArray(contacts.id, ids),
            eq(contacts.companyId, companyId),
            isNull(contacts.deletedAt),
          ),
        ),
      tx
        .select()
        .from(contactComplianceDocs)
        .where(
          and(
            inArray(contactComplianceDocs.contactId, ids),
            eq(contactComplianceDocs.companyId, companyId),
            isNull(contactComplianceDocs.deletedAt),
          ),
        ),
      tx
        .select()
        .from(complianceWaivers)
        .where(
          and(
            inArray(complianceWaivers.contactId, ids),
            eq(complianceWaivers.companyId, companyId),
            isNull(complianceWaivers.revokedAt),
          ),
        ),
      tx
        .select({
          contactId: proveedores.contactId,
          obraId: caeHabilitaciones.projectId,
          estado: caeHabilitaciones.estado,
          hasta: caeHabilitaciones.fechaHasta,
        })
        .from(caeHabilitaciones)
        .innerJoin(
          proveedores,
          eq(proveedores.id, caeHabilitaciones.proveedorId),
        )
        .where(
          and(
            inArray(proveedores.contactId, ids),
            eq(caeHabilitaciones.companyId, companyId),
            isNull(caeHabilitaciones.deletedAt),
          ),
        ),
    ]);
    for (const c of cs) {
      const exencion = exenciones
        .filter((w) => w.contactId === c.id)
        .map((w) => w.validUntil)
        .sort()
        .at(-1);
      mapa.set(c.id, {
        nombre: c.nombre,
        requiere: c.requiere,
        evaluacion: evaluarCumplimientoPago({
          hoy,
          requiere: c.requiere,
          documentos: docs
            .filter((d) => d.contactId === c.id)
            .map((d) => ({
              tipo: d.docType as ComplianceDocType,
              rechazado: d.rejected,
              caduca: d.expiresAt,
            })),
          exencionHasta: exencion ?? null,
          cae: cae
            .filter((h) => h.contactId === c.id)
            .map((h) => ({
              obraId: h.obraId,
              estado: h.estado === 'suspendida' ? 'suspendida' : 'habilitada',
              hasta: h.hasta,
            })),
        }),
      });
    }
    return mapa;
  }

  /** Vencimientos de pago pendientes de compras aprobadas de esos proveedores. */
  private async pendientes(
    tx: Tx,
    contactIds: string[],
  ): Promise<VencimientoRetenible[]> {
    if (contactIds.length === 0) return [];
    const companyId = this.dbs.getCompanyId();
    const filas = await tx
      .select({
        id: paymentMilestones.id,
        facturaId: invoices.id,
        contactId: invoices.contactId,
        amount: paymentMilestones.amount,
        settled: paymentMilestones.settledAmount,
      })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(
        and(
          eq(paymentMilestones.companyId, companyId),
          eq(invoices.companyId, companyId),
          inArray(invoices.contactId, contactIds),
          eq(invoices.kind, 'compra'),
          eq(invoices.status, 'aprobada'),
          isNull(invoices.deletedAt),
          eq(paymentMilestones.direction, 'pago'),
          eq(paymentMilestones.status, 'previsto'),
        ),
      );
    if (filas.length === 0) return [];
    const lineas = await tx
      .select({ f: invoiceLines.invoiceId, p: invoiceLines.projectId })
      .from(invoiceLines)
      .where(
        inArray(invoiceLines.invoiceId, [
          ...new Set(filas.map((f) => f.facturaId)),
        ]),
      );
    return filas.map((f) => ({
      id: f.id,
      contactId: f.contactId!,
      obras: [
        ...new Set(
          lineas.filter((l) => l.f === f.facturaId && l.p).map((l) => l.p!),
        ),
      ],
      pendiente: toCents(f.amount) - toCents(f.settled),
    }));
  }

  /* ───────────────────────── sincronización ───────────────────────── */

  /**
   * Sincroniza en la transacción del llamante los bloqueos por cumplimiento
   * de los proveedores indicados (todos los sujetos si `contactIds` es null).
   * Serializa por proveedor con *advisory locks* en orden estable.
   */
  async sincronizarEnTx(
    tx: Tx,
    opciones: {
      origen: Origen;
      contactIds: string[] | null;
      obraId?: string | null;
      contactoFiltro?: string | null;
      registrarSiempre?: boolean;
    },
  ): Promise<{ run: ComplianceHoldRun | null; cambios: Cambio[] }> {
    const companyId = this.dbs.getCompanyId();
    const hoy = hoyMadrid();
    const ids = [
      ...new Set(opciones.contactIds ?? (await this.contactosSujetos(tx))),
    ].sort();
    for (const id of ids)
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`cumplimiento-pago:${companyId}:${id}`}))`,
      );
    const datos = await this.evaluar(tx, ids, hoy);
    const vivos = ids.length
      ? await tx
          .select()
          .from(compliancePaymentHolds)
          .where(
            and(
              eq(compliancePaymentHolds.companyId, companyId),
              inArray(compliancePaymentHolds.contactId, ids),
              eq(compliancePaymentHolds.status, 'activo'),
            ),
          )
          .orderBy(asc(compliancePaymentHolds.id))
          .for('update')
      : [];
    let run: ComplianceHoldRun | null = null;
    const ejecucion = async () => {
      if (!run)
        [run] = await tx
          .insert(complianceHoldRuns)
          .values({
            companyId,
            origin: opciones.origen,
            contactId: opciones.contactoFiltro ?? null,
            projectId: opciones.obraId ?? null,
            referenceDate: hoy,
            executedBy: this.usuario(),
          })
          .returning();
      return run!;
    };
    if (opciones.registrarSiempre) await ejecucion();
    const cambios: Cambio[] = [];
    const activados: { contactId: string; obraId: string | null }[] = [];
    const auditoria: Parameters<AuditService['registrar']>[1] = [];
    for (const contactId of ids) {
      const d = datos.get(contactId);
      if (!d) continue;
      const propios = vivos.filter((v) => v.contactId === contactId);
      const plan = planificarSincronizacionCumplimiento(
        d.evaluacion,
        propios.map((v) => ({
          id: v.id,
          obraId: v.projectId,
          motivos: v.reasons as MotivoCumplimientoPago[],
        })),
      );
      for (const a of plan.activar) {
        const r = await ejecucion();
        const c = await this.activar(tx, r, contactId, a);
        cambios.push(c);
        activados.push({ contactId, obraId: a.obraId });
        auditoria.push(
          {
            entityType: 'supplier_payment_hold',
            entityId: c.holdId,
            action: 'create',
            newData: {
              contactId,
              obraId: a.obraId,
              tipo: 'cumplimiento',
              motivos: a.motivos,
            },
            meta: this.meta(opciones.origen, r.id, 'activar'),
          },
          {
            entityType: 'compliance_payment_hold',
            entityId: c.bloqueoId,
            action: 'create',
            newData: { ambito: a.ambito, obraId: a.obraId, motivos: a.motivos },
            meta: this.meta(opciones.origen, r.id, 'activar'),
          },
        );
      }
      for (const u of plan.actualizar) {
        const r = await ejecucion();
        const v = propios.find((x) => x.id === u.id)!;
        await tx
          .update(compliancePaymentHolds)
          .set({
            reasons: u.motivos,
            version: v.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(compliancePaymentHolds.id, v.id));
        await tx
          .update(supplierPaymentHolds)
          .set({
            reason: textoMotivosCumplimiento(u.motivos),
            version: sql`${supplierPaymentHolds.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(supplierPaymentHolds.id, v.holdId));
        cambios.push({
          bloqueoId: v.id,
          contactId,
          obraId: v.projectId,
          accion: 'actualizado',
        });
        auditoria.push({
          entityType: 'compliance_payment_hold',
          entityId: v.id,
          action: 'update',
          oldData: { motivos: v.reasons, version: v.version },
          newData: { motivos: u.motivos, version: v.version + 1 },
          meta: this.meta(opciones.origen, r.id, 'actualizar'),
        });
      }
      for (const s of plan.resolver) {
        const r = await ejecucion();
        const v = propios.find((x) => x.id === s.id)!;
        const ahora = new Date();
        // Fila leída FOR UPDATE y en 'activo': la versión no puede haber cambiado.
        await cambiarEstado(
          tx,
          compliancePaymentHolds,
          'compliance_payment_hold',
          v.id,
          'activo',
          'resuelto',
          {
            resolution: s.resolucion,
            resolvedAt: ahora,
            resolvedRunId: r.id,
          },
          v.version,
        );
        // Masivo (0 filas no es error): el bloqueo de pago puede no seguir activo.
        await cambiarEstadoMasivo(
          tx,
          supplierPaymentHolds,
          'supplier_payment_hold',
          eq(supplierPaymentHolds.id, v.holdId),
          'activo',
          'levantado',
          {
            releasedAt: ahora,
            releasedBy: this.usuario(),
            releaseReason: `PRL/CAE ${s.resolucion === 'regularizada' ? 'regularizada' : s.resolucion === 'exencion' ? 'con exención vigente' : 'ya no exigida'} (automático)`,
          },
        );
        cambios.push({
          bloqueoId: v.id,
          contactId,
          obraId: v.projectId,
          accion: 'resuelto',
        });
        auditoria.push({
          entityType: 'compliance_payment_hold',
          entityId: v.id,
          action: 'update',
          oldData: { estado: 'activo', version: v.version },
          newData: {
            estado: 'resuelto',
            resolucion: s.resolucion,
            version: v.version + 1,
          },
          meta: this.meta(opciones.origen, r.id, 'resolver'),
        });
      }
    }
    if (run) {
      const r: ComplianceHoldRun = run;
      const retenido = impactoBloqueoCumplimiento(
        await this.pendientes(
          tx,
          activados.map((a) => a.contactId),
        ),
        activados,
      ).retenido;
      [run] = await tx
        .update(complianceHoldRuns)
        .set({
          activatedCount: cambios.filter((c) => c.accion === 'activado').length,
          resolvedCount: cambios.filter((c) => c.accion === 'resuelto').length,
          updatedCount: cambios.filter((c) => c.accion === 'actualizado')
            .length,
          retainedCents: retenido,
        })
        .where(eq(complianceHoldRuns.id, r.id))
        .returning();
      auditoria.push({
        entityType: 'compliance_hold_run',
        entityId: r.id,
        action: 'create',
        newData: {
          origen: opciones.origen,
          activados: run!.activatedCount,
          resueltos: run!.resolvedCount,
          actualizados: run!.updatedCount,
          retenidoCentimos: retenido.toString(),
        },
        meta: { opcion: 1, automatico: true, origen: opciones.origen },
      });
    }
    await this.audit.registrar(tx, auditoria);
    return { run, cambios };
  }

  private meta(origen: Origen, runId: string, accion: string) {
    return { opcion: 1, automatico: true, origen, runId, accion };
  }

  private async activar(
    tx: Tx,
    run: ComplianceHoldRun,
    contactId: string,
    a: AmbitoIncumplido,
  ): Promise<Cambio & { holdId: string }> {
    const companyId = this.dbs.getCompanyId();
    const [hold] = await tx
      .insert(supplierPaymentHolds)
      .values({
        companyId,
        contactId,
        projectId: a.obraId,
        reasonKind: 'cumplimiento',
        reason: textoMotivosCumplimiento(a.motivos),
        createdBy: this.usuario(),
      })
      .returning();
    const [v] = await tx
      .insert(compliancePaymentHolds)
      .values({
        companyId,
        contactId,
        projectId: a.obraId,
        scope: a.ambito,
        holdId: hold.id,
        reasons: a.motivos,
        activatedRunId: run.id,
      })
      .returning();
    return {
      bloqueoId: v.id,
      holdId: hold.id,
      contactId,
      obraId: a.obraId,
      accion: 'activado',
    };
  }

  /** Proveedores con vencimientos de pago pendientes que imputan a la obra. */
  async sincronizarObraEnTx(tx: Tx, obraId: string) {
    const companyId = this.dbs.getCompanyId();
    const filas = await tx
      .selectDistinct({ id: invoices.contactId })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(
        and(
          eq(paymentMilestones.companyId, companyId),
          eq(invoices.companyId, companyId),
          eq(invoices.kind, 'compra'),
          eq(invoices.status, 'aprobada'),
          isNull(invoices.deletedAt),
          eq(paymentMilestones.direction, 'pago'),
          eq(paymentMilestones.status, 'previsto'),
          sql`exists (select 1 from ${invoiceLines} where ${invoiceLines.invoiceId} = ${invoices.id} and ${invoiceLines.projectId} = ${obraId})`,
        ),
      );
    return this.sincronizarEnTx(tx, {
      origen: 'propuesta',
      contactIds: filas.map((f) => f.id!).filter(Boolean),
      obraId,
    });
  }

  /* ─────────────────────────── API pública ─────────────────────────── */

  private visible(obraId: string | null, allowed: string[] | null) {
    return allowed === null || obraId === null || allowed.includes(obraId);
  }

  private async contactoVisible(tx: Tx, contactId: string) {
    const [c] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, contactId),
          eq(contacts.companyId, this.dbs.getCompanyId()),
          isNull(contacts.deletedAt),
        ),
      );
    if (!c)
      throw new NotFoundException({
        code: 'CONTACT_NOT_FOUND',
        message: 'Contacto no encontrado',
      });
  }

  private async dtos(
    tx: Tx,
    filas: CompliancePaymentHold[],
  ): Promise<BloqueoCumplimientoDto[]> {
    if (filas.length === 0) return [];
    const nombres = new Map(
      (
        await tx
          .select({ id: contacts.id, n: contacts.legalName })
          .from(contacts)
          .where(
            inArray(contacts.id, [...new Set(filas.map((f) => f.contactId))]),
          )
      ).map((c) => [c.id, c.n]),
    );
    return filas.map((f) => {
      const motivos = f.reasons as MotivoCumplimientoPago[];
      return bloqueoCumplimientoDtoSchema.parse({
        id: f.id,
        contactId: f.contactId,
        proveedor: nombres.get(f.contactId) ?? '',
        obraId: f.projectId,
        ambito: f.scope,
        bloqueoPagoId: f.holdId,
        estado: f.status,
        motivos,
        texto: textoMotivosCumplimiento(motivos),
        detectadoEn: f.createdAt.toISOString(),
        resueltoEn: f.resolvedAt?.toISOString() ?? null,
        resolucion: f.resolution,
        revisadoEn: f.reviewedAt?.toISOString() ?? null,
        version: f.version,
      });
    });
  }

  async bloqueos(f: {
    contactId?: string;
    estado?: 'activo' | 'resuelto';
  }): Promise<BloqueoCumplimientoDto[]> {
    const allowed = await this.dbs.getObrasAccesibles();
    const filas = await this.dbs.db
      .select()
      .from(compliancePaymentHolds)
      .where(
        and(
          eq(compliancePaymentHolds.companyId, this.dbs.getCompanyId()),
          f.contactId
            ? eq(compliancePaymentHolds.contactId, f.contactId)
            : undefined,
          f.estado ? eq(compliancePaymentHolds.status, f.estado) : undefined,
        ),
      )
      .orderBy(desc(compliancePaymentHolds.createdAt))
      .limit(500);
    return this.dtos(
      this.dbs.db as unknown as Tx,
      filas.filter((b) => this.visible(b.projectId, allowed)),
    );
  }

  /** Vista previa sin escribir: qué se bloquearía hoy y cuánto retendría. */
  async evaluacion(
    contactId?: string,
  ): Promise<EvaluacionCumplimientoPagoDto[]> {
    return this.dbs.db.transaction(async (tx) => {
      if (contactId) await this.contactoVisible(tx, contactId);
      const allowed = await this.dbs.getObrasAccesibles(tx);
      const ids = contactId ? [contactId] : await this.contactosSujetos(tx);
      const datos = await this.evaluar(tx, ids, hoyMadrid());
      const pendientes = (await this.pendientes(tx, ids)).filter(
        (v) => allowed === null || v.obras.some((o) => allowed.includes(o)),
      );
      const activos = ids.length
        ? await tx
            .select({
              contactId: compliancePaymentHolds.contactId,
              obraId: compliancePaymentHolds.projectId,
            })
            .from(compliancePaymentHolds)
            .where(
              and(
                eq(compliancePaymentHolds.companyId, this.dbs.getCompanyId()),
                inArray(compliancePaymentHolds.contactId, ids),
                eq(compliancePaymentHolds.status, 'activo'),
              ),
            )
        : [];
      return [...datos.entries()]
        .sort(([, a], [, b]) => a.nombre.localeCompare(b.nombre))
        .map(([id, d]) => {
          const ambitos = d.evaluacion.ambitos.filter((a) =>
            this.visible(a.obraId, allowed),
          );
          const impacto = impactoBloqueoCumplimiento(
            pendientes.filter((v) => v.contactId === id),
            ambitos.map((a) => ({ contactId: id, obraId: a.obraId })),
          );
          return evaluacionCumplimientoPagoDtoSchema.parse({
            contactId: id,
            proveedor: d.nombre,
            requiere: d.requiere,
            exento: d.evaluacion.exento,
            ambitos,
            bloqueosActivos: activos.filter(
              (a) => a.contactId === id && this.visible(a.obraId, allowed),
            ).length,
            vencimientosAfectados: impacto.afectados.length,
            retenidoCentimos: impacto.retenido.toString(),
          });
        });
    });
  }

  private runDto(
    run: ComplianceHoldRun,
    cambios: Cambio[],
    allowed: string[] | null,
  ): SincronizacionCumplimientoDto {
    const visibles = cambios.filter((c) => this.visible(c.obraId, allowed));
    return sincronizacionCumplimientoDtoSchema.parse({
      id: run.id,
      origen: run.origin,
      contactId: run.contactId,
      fechaReferencia: run.referenceDate,
      activados: visibles.filter((c) => c.accion === 'activado').length,
      resueltos: visibles.filter((c) => c.accion === 'resuelto').length,
      actualizados: visibles.filter((c) => c.accion === 'actualizado').length,
      retenidoCentimos:
        visibles.length === cambios.length ? run.retainedCents.toString() : '0',
      cambios: visibles.map(({ bloqueoId, contactId, obraId, accion }) => ({
        bloqueoId,
        contactId,
        obraId,
        accion,
      })),
      version: run.version,
    });
  }

  /** Disparo explícito (toda la empresa o un proveedor), idempotente. */
  async sincronizar(
    d: { contactId?: string },
    clave?: string,
  ): Promise<SincronizacionCumplimientoDto> {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/cumplimiento-pagos/sincronizar',
        metodo: 'POST',
        cuerpo: d,
        contexto: { contactId: d.contactId ?? null },
      });
      if (idem.repetida)
        return sincronizacionCumplimientoDtoSchema.parse(idem.respuesta);
      if (d.contactId) await this.contactoVisible(tx, d.contactId);
      const { run, cambios } = await this.sincronizarEnTx(tx, {
        origen: 'manual',
        contactIds: d.contactId ? [d.contactId] : null,
        contactoFiltro: d.contactId ?? null,
        registrarSiempre: true,
      });
      const dto = this.runDto(
        run!,
        cambios,
        await this.dbs.getObrasAccesibles(tx),
      );
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      return dto;
    });
  }

  /**
   * Revisión de un bloqueo concreto: reevalúa al proveedor y lo resuelve si
   * ya cumple (o actualiza motivos). Deja constancia de quién lo revisó.
   */
  async revisar(
    id: string,
    ifMatch?: string,
    clave?: string,
  ): Promise<BloqueoCumplimientoDto> {
    const version = exigirIfMatchPositivo(
      ifMatch,
      'el bloqueo por cumplimiento',
    );
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const leer = async () => {
        const [b] = await tx
          .select()
          .from(compliancePaymentHolds)
          .where(
            and(
              eq(compliancePaymentHolds.id, id),
              eq(compliancePaymentHolds.companyId, companyId),
            ),
          );
        return b;
      };
      const b = await leer();
      if (
        !b ||
        !this.visible(b.projectId, await this.dbs.getObrasAccesibles(tx))
      )
        throw noEncontrado();
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: `/cumplimiento-pagos/bloqueos/${id}/revisar`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version },
      });
      if (idem.repetida)
        return bloqueoCumplimientoDtoSchema.parse(idem.respuesta);
      // Serializa con la sincronización del proveedor antes de comparar versión.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`cumplimiento-pago:${companyId}:${b.contactId}`}))`,
      );
      const [bloqueado] = await tx
        .select()
        .from(compliancePaymentHolds)
        .where(eq(compliancePaymentHolds.id, id))
        .for('update');
      if (bloqueado.version !== version)
        throw new HttpException(
          { code: 'VERSION_CONFLICT', versionActual: bloqueado.version },
          412,
        );
      if (bloqueado.status !== 'activo')
        throw new ConflictException({
          code: 'PAY_COMPLIANCE_HOLD_RESOLVED',
          message: 'El bloqueo por cumplimiento ya está resuelto',
        });
      const { cambios } = await this.sincronizarEnTx(tx, {
        origen: 'revision',
        contactIds: [b.contactId],
        contactoFiltro: b.contactId,
        registrarSiempre: true,
      });
      const tocado = cambios.some((c) => c.bloqueoId === id);
      const [act] = await tx
        .update(compliancePaymentHolds)
        .set({
          reviewedAt: new Date(),
          reviewedBy: this.usuario(),
          ...(tocado ? {} : { version: bloqueado.version + 1 }),
          updatedAt: new Date(),
        })
        .where(eq(compliancePaymentHolds.id, id))
        .returning();
      const [dto] = await this.dtos(tx, [act]);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'compliance_payment_hold',
        entityId: id,
        action: 'update',
        oldData: { estado: bloqueado.status, version: bloqueado.version },
        newData: {
          estado: dto.estado,
          resolucion: dto.resolucion,
          version: dto.version,
        },
        meta: { opcion: 1, accion: 'revisar' },
      });
      return dto;
    });
  }

  /** ¿Es automático (de cumplimiento) este bloqueo de pago? */
  async esAutomaticoEnTx(tx: Tx, holdId: string): Promise<boolean> {
    const [v] = await tx
      .select({ id: compliancePaymentHolds.id })
      .from(compliancePaymentHolds)
      .where(
        and(
          eq(compliancePaymentHolds.holdId, holdId),
          eq(compliancePaymentHolds.status, 'activo'),
        ),
      );
    return !!v;
  }
}
