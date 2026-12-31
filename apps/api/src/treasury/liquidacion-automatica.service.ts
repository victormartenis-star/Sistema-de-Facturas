import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lte } from 'drizzle-orm';
import {
  bankAccounts,
  ejecucionesLiquidacionAuto,
  invoiceLines,
  invoices,
  paymentMilestones,
  projects,
  reglasLiquidacionAuto,
  type EjecucionLiquidacionAuto,
  type ReglaLiquidacionAutoRow,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE28,
  addDays,
  centsToNumeric,
  ejecucionLiquidacionAutoSchema,
  fechaEjecucionInvalida,
  fromCents,
  reglaLiquidacionAutoCreateSchema,
  reglaLiquidacionAutoUpdateSchema,
  seleccionarVencimientosAuto,
  toCents,
  hoyMadrid,
  type EjecucionLiquidacionAutoDto,
  type EjecucionLiquidacionAutoInput,
  type EstadoEjecucionLiqAuto,
  type MilestoneDirection,
  type PartidaLiquidacionAutoDto,
  type PaymentInstrument,
  type ReglaLiquidacionAuto,
  type ReglaLiquidacionAutoCreateInput,
  type ReglaLiquidacionAutoDto,
  type ReglaLiquidacionAutoUpdateInput,
  type SimulacionLiquidacionAutoDto,
  type VencimientoCandidato,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { getRequestContext } from '../common/request-context';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../common/version';
import { ComplianceService } from '../compliance/compliance.service';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { GrcService } from '../grc/grc.service';
import { registrarLiquidacion } from './liquidaciones';

function esUnicaViolada(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}

type Omitido = { milestoneId: string; codigo: string; motivo: string };

function reglaNoEncontrada(): NotFoundException {
  return new NotFoundException({
    code: CODIGOS_ERROR_FASE28.LIQ_REGLA_NO_ENCONTRADA,
    message: 'Regla de liquidación automática no encontrada',
  });
}

function reglaPura(r: ReglaLiquidacionAutoRow): ReglaLiquidacionAuto {
  return {
    direccion: r.direccion as MilestoneDirection,
    paymentInstrument: r.paymentInstrument as PaymentInstrument | null,
    importeMaximoCentimos:
      r.importeMaximo === null ? null : toCents(r.importeMaximo),
    horizonteDias: r.horizonteDias,
    incluirRetenciones: r.incluirRetenciones,
    projectId: r.projectId,
  };
}

function reglaDto(
  r: ReglaLiquidacionAutoRow,
  bankAccountName: string | null,
): ReglaLiquidacionAutoDto {
  return {
    id: r.id,
    nombre: r.nombre,
    direccion: r.direccion as MilestoneDirection,
    paymentInstrument: r.paymentInstrument as PaymentInstrument | null,
    bankAccountId: r.bankAccountId,
    bankAccountName,
    projectId: r.projectId,
    importeMaximo: r.importeMaximo === null ? null : Number(r.importeMaximo),
    horizonteDias: r.horizonteDias,
    incluirRetenciones: r.incluirRetenciones,
    activa: r.activa,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function reglaAuditable(r: ReglaLiquidacionAutoRow) {
  return {
    nombre: r.nombre,
    direccion: r.direccion,
    paymentInstrument: r.paymentInstrument,
    bankAccountId: r.bankAccountId,
    projectId: r.projectId,
    importeMaximo: r.importeMaximo,
    horizonteDias: r.horizonteDias,
    incluirRetenciones: r.incluirRetenciones,
    activa: r.activa,
    version: r.version,
  };
}

function ejecucionDto(
  e: EjecucionLiquidacionAuto,
  reglaNombre: string | null,
): EjecucionLiquidacionAutoDto {
  return {
    id: e.id,
    reglaId: e.reglaId,
    reglaNombre,
    fecha: e.fecha,
    estado: e.estado as EstadoEjecucionLiqAuto,
    liquidadas: e.liquidadas,
    omitidas: e.omitidas,
    importeTotal: Number(e.importeTotal),
    partidas: e.partidas as PartidaLiquidacionAutoDto[],
    omitidos: e.omitidos as Omitido[],
    createdAt: e.createdAt.toISOString(),
    finalizadaAt: e.finalizadaAt?.toISOString() ?? null,
    version: e.version,
  };
}

/** Código y mensaje de un rechazo (RFC 7807) para dejarlo como omitido. */
function motivoDe(e: unknown): { codigo: string; motivo: string } {
  if (e instanceof HttpException) {
    const r = e.getResponse() as { code?: string; message?: unknown };
    return {
      codigo: r.code ?? `HTTP_${e.getStatus()}`,
      motivo: typeof r.message === 'string' ? r.message : e.message,
    };
  }
  return { codigo: 'ERROR', motivo: (e as Error)?.message ?? String(e) };
}

/**
 * Cobros y pagos automatizados de vencimientos (Fase 28).
 *
 * Una regla fija dirección, medio, cuenta, horizonte, importe máximo y obra;
 * `simular` muestra qué liquidaría y `ejecutar` lo hace en una fecha:
 *  - una sola ejecución por regla y fecha (índice único → 409 al repetir;
 *    con la misma `Idempotency-Key` se devuelve la respuesta guardada);
 *  - período contable abierto en la fecha (`FISCAL_PERIOD_CLOSED`);
 *  - cada vencimiento se liquida en su propia transacción con el núcleo de
 *    tesorería (`registrarLiquidacion`: bloqueo factura → vencimiento, sin
 *    sobrepago) y las mismas comprobaciones que el pago manual (homologación
 *    del proveedor y SoD aprobador ≠ pagador). Lo que falla queda omitido con
 *    su código, nunca a medias, y un reintento no liquida dos veces.
 */
@Injectable()
export class LiquidacionAutomaticaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly compliance: ComplianceService,
    private readonly grc: GrcService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /* ───────────── reglas ───────────── */

  async listReglas(): Promise<ReglaLiquidacionAutoDto[]> {
    const rows = await this.dbs.db
      .select({ r: reglasLiquidacionAuto, cuenta: bankAccounts.name })
      .from(reglasLiquidacionAuto)
      .leftJoin(
        bankAccounts,
        eq(bankAccounts.id, reglasLiquidacionAuto.bankAccountId),
      )
      .where(eq(reglasLiquidacionAuto.companyId, this.dbs.getCompanyId()))
      .orderBy(reglasLiquidacionAuto.nombre);
    return rows.map((x) => reglaDto(x.r, x.cuenta));
  }

  private async getRegla(id: string): Promise<ReglaLiquidacionAutoDto> {
    const [x] = await this.dbs.db
      .select({ r: reglasLiquidacionAuto, cuenta: bankAccounts.name })
      .from(reglasLiquidacionAuto)
      .leftJoin(
        bankAccounts,
        eq(bankAccounts.id, reglasLiquidacionAuto.bankAccountId),
      )
      .where(
        and(
          eq(reglasLiquidacionAuto.id, id),
          eq(reglasLiquidacionAuto.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!x) throw reglaNoEncontrada();
    return reglaDto(x.r, x.cuenta);
  }

  private async validarReferencias(
    companyId: string,
    bankAccountId: string | undefined,
    projectId: string | null | undefined,
  ): Promise<void> {
    if (bankAccountId) {
      const [c] = await this.dbs.db
        .select({ id: bankAccounts.id })
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.id, bankAccountId),
            eq(bankAccounts.companyId, companyId),
            eq(bankAccounts.isActive, true),
          ),
        )
        .limit(1);
      if (!c) {
        throw new UnprocessableEntityException({
          code: CODIGOS_ERROR_FASE28.LIQ_CUENTA_INVALIDA,
          message: 'La cuenta bancaria no existe o está inactiva',
        });
      }
    }
    if (projectId) {
      const [p] = await this.dbs.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(eq(projects.id, projectId), eq(projects.companyId, companyId)),
        )
        .limit(1);
      if (!p) {
        throw new NotFoundException({
          code: 'PROJECT_NOT_FOUND',
          message: 'Obra no encontrada',
        });
      }
    }
  }

  async crearRegla(
    input: ReglaLiquidacionAutoCreateInput,
  ): Promise<ReglaLiquidacionAutoDto> {
    const d = reglaLiquidacionAutoCreateSchema.parse(input);
    const ctx = this.dbs.getContext();
    await this.validarReferencias(ctx.companyId, d.bankAccountId, d.projectId);
    try {
      const id = await this.dbs.db.transaction(async (tx) => {
        const [r] = await tx
          .insert(reglasLiquidacionAuto)
          .values({
            companyId: ctx.companyId,
            nombre: d.nombre,
            direccion: d.direccion,
            paymentInstrument: d.paymentInstrument ?? null,
            bankAccountId: d.bankAccountId,
            projectId: d.projectId ?? null,
            importeMaximo:
              d.importeMaximo == null
                ? null
                : centsToNumeric(toCents(d.importeMaximo)),
            horizonteDias: d.horizonteDias,
            incluirRetenciones: d.incluirRetenciones,
            activa: d.activa,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'regla_liquidacion_auto',
          entityId: r!.id,
          action: 'create',
          newData: reglaAuditable(r!),
        });
        return r!.id;
      });
      return this.getRegla(id);
    } catch (e) {
      if (esUnicaViolada(e)) {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE28.LIQ_REGLA_DUPLICADA,
          message: `Ya existe una regla llamada «${d.nombre}»`,
        });
      }
      throw e;
    }
  }

  async actualizarRegla(
    id: string,
    input: ReglaLiquidacionAutoUpdateInput,
    versionEsperada?: number,
  ): Promise<ReglaLiquidacionAutoDto> {
    const d = reglaLiquidacionAutoUpdateSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    await this.validarReferencias(companyId, d.bankAccountId, d.projectId);
    try {
      await this.dbs.db.transaction(async (tx) => {
        const [previa] = await tx
          .select()
          .from(reglasLiquidacionAuto)
          .where(
            and(
              eq(reglasLiquidacionAuto.id, id),
              eq(reglasLiquidacionAuto.companyId, companyId),
            ),
          )
          .for('update');
        if (!previa) throw reglaNoEncontrada();
        verificarVersion(previa.version, versionEsperada);
        const [row] = await tx
          .update(reglasLiquidacionAuto)
          .set({
            ...(d.nombre !== undefined ? { nombre: d.nombre } : {}),
            ...(d.paymentInstrument !== undefined
              ? { paymentInstrument: d.paymentInstrument }
              : {}),
            ...(d.bankAccountId !== undefined
              ? { bankAccountId: d.bankAccountId }
              : {}),
            ...(d.projectId !== undefined ? { projectId: d.projectId } : {}),
            ...(d.importeMaximo !== undefined
              ? {
                  importeMaximo:
                    d.importeMaximo === null
                      ? null
                      : centsToNumeric(toCents(d.importeMaximo)),
                }
              : {}),
            ...(d.horizonteDias !== undefined
              ? { horizonteDias: d.horizonteDias }
              : {}),
            ...(d.incluirRetenciones !== undefined
              ? { incluirRetenciones: d.incluirRetenciones }
              : {}),
            ...(d.activa !== undefined ? { activa: d.activa } : {}),
            updatedAt: new Date(),
            version: incrementarVersion(reglasLiquidacionAuto),
          })
          .where(
            and(
              eq(reglasLiquidacionAuto.id, id),
              condicionVersion(reglasLiquidacionAuto, versionEsperada),
            ),
          )
          .returning();
        if (!row) {
          return falloActualizacion(
            tx,
            reglasLiquidacionAuto,
            id,
            versionEsperada,
            reglaNoEncontrada,
          );
        }
        await this.audit.registrar(tx, {
          entityType: 'regla_liquidacion_auto',
          entityId: id,
          action: 'update',
          oldData: reglaAuditable(previa),
          newData: reglaAuditable(row),
        });
      });
    } catch (e) {
      if (esUnicaViolada(e)) {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE28.LIQ_REGLA_DUPLICADA,
          message: 'Ya existe una regla con ese nombre',
        });
      }
      throw e;
    }
    return this.getRegla(id);
  }

  /* ───────────── selección ───────────── */

  private async cargarRegla(id: string): Promise<ReglaLiquidacionAutoRow> {
    const [r] = await this.dbs.db
      .select()
      .from(reglasLiquidacionAuto)
      .where(
        and(
          eq(reglasLiquidacionAuto.id, id),
          eq(reglasLiquidacionAuto.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!r) throw reglaNoEncontrada();
    return r;
  }

  /** Vencimientos vivos de la dirección hasta el horizonte, con sus obras. */
  private async candidatos(
    regla: ReglaLiquidacionAutoRow,
    fecha: string,
  ): Promise<VencimientoCandidato[]> {
    const rows = await this.dbs.db
      .select({
        m: paymentMilestones,
        invoiceStatus: invoices.status,
      })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(
        and(
          eq(paymentMilestones.companyId, this.dbs.getCompanyId()),
          eq(
            paymentMilestones.direction,
            regla.direccion as MilestoneDirection,
          ),
          eq(paymentMilestones.status, 'previsto'),
          lte(paymentMilestones.dueDate, addDays(fecha, regla.horizonteDias)),
          lte(invoices.issueDate, fecha),
          isNull(invoices.deletedAt),
        ),
      );
    const ids = [...new Set(rows.map((r) => r.m.invoiceId))];
    const lineas = ids.length
      ? await this.dbs.db
          .select({
            invoiceId: invoiceLines.invoiceId,
            projectId: invoiceLines.projectId,
          })
          .from(invoiceLines)
          .where(inArray(invoiceLines.invoiceId, ids))
      : [];
    const obras = new Map<string, (string | null)[]>();
    for (const l of lineas) {
      obras.set(l.invoiceId, [...(obras.get(l.invoiceId) ?? []), l.projectId]);
    }
    return rows.map(({ m, invoiceStatus }) => ({
      id: m.id,
      invoiceId: m.invoiceId,
      direction: m.direction as MilestoneDirection,
      kind: m.kind,
      paymentInstrument: m.paymentInstrument,
      dueDate: m.dueDate,
      amount: m.amount,
      settledAmount: m.settledAmount,
      status: m.status,
      invoiceStatus,
      projectIds: obras.get(m.invoiceId) ?? [],
    }));
  }

  private async seleccion(regla: ReglaLiquidacionAutoRow, fecha: string) {
    return seleccionarVencimientosAuto(
      await this.candidatos(regla, fecha),
      reglaPura(regla),
      { fecha, obrasAccesibles: await this.dbs.getObrasAccesibles() },
    );
  }

  private exigirFecha(fecha: string): void {
    const invalida = fechaEjecucionInvalida(fecha, hoyMadrid());
    if (invalida) {
      throw new UnprocessableEntityException({
        code: invalida.codigo,
        message: invalida.mensaje,
      });
    }
  }

  /** Qué liquidaría la regla en `fecha`, sin tocar nada. */
  async simular(
    id: string,
    input: EjecucionLiquidacionAutoInput,
  ): Promise<SimulacionLiquidacionAutoDto> {
    const { fecha } = ejecucionLiquidacionAutoSchema.parse(input);
    this.exigirFecha(fecha);
    const regla = await this.cargarRegla(id);
    const s = await this.seleccion(regla, fecha);
    return {
      reglaId: id,
      fecha,
      fechaLimite: s.fechaLimite,
      seleccionados: s.seleccionados.map((x) => ({
        milestoneId: x.milestoneId,
        invoiceId: x.invoiceId,
        dueDate: x.dueDate,
        importe: fromCents(x.importeCentimos),
      })),
      omitidos: s.omitidos,
      total: fromCents(s.totalCentimos),
    };
  }

  /* ───────────── ejecución ───────────── */

  async ejecutar(
    id: string,
    input: EjecucionLiquidacionAutoInput,
    versionEsperada?: number,
  ): Promise<EjecucionLiquidacionAutoDto> {
    const { fecha } = ejecucionLiquidacionAutoSchema.parse(input);
    this.exigirFecha(fecha);
    const ctx = this.dbs.getContext();

    // 1) Reserva de la ejecución: regla bloqueada, período abierto y una sola
    //    ejecución por regla y fecha (índice único).
    let regla: ReglaLiquidacionAutoRow;
    let ejecucion: EjecucionLiquidacionAuto;
    try {
      ({ regla, ejecucion } = await this.dbs.db.transaction(async (tx) => {
        const [r] = await tx
          .select()
          .from(reglasLiquidacionAuto)
          .where(
            and(
              eq(reglasLiquidacionAuto.id, id),
              eq(reglasLiquidacionAuto.companyId, ctx.companyId),
            ),
          )
          .for('update');
        if (!r) throw reglaNoEncontrada();
        verificarVersion(r.version, versionEsperada);
        if (!r.activa) {
          throw new ConflictException({
            code: CODIGOS_ERROR_FASE28.LIQ_REGLA_INACTIVA,
            message: `La regla «${r.nombre}» está inactiva`,
          });
        }
        await this.contabilidad.exigirPeriodoAbiertoEnTx(
          tx,
          ctx.companyId,
          fecha,
        );
        const [e] = await tx
          .insert(ejecucionesLiquidacionAuto)
          .values({
            companyId: ctx.companyId,
            reglaId: id,
            fecha,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'ejecucion_liquidacion_auto',
          entityId: e!.id,
          action: 'create',
          newData: { reglaId: id, fecha, estado: e!.estado },
        });
        return { regla: r, ejecucion: e! };
      }));
    } catch (e) {
      if (esUnicaViolada(e)) {
        const [previa] = await this.dbs.db
          .select({ id: ejecucionesLiquidacionAuto.id })
          .from(ejecucionesLiquidacionAuto)
          .where(
            and(
              eq(ejecucionesLiquidacionAuto.companyId, ctx.companyId),
              eq(ejecucionesLiquidacionAuto.reglaId, id),
              eq(ejecucionesLiquidacionAuto.fecha, fecha),
            ),
          )
          .limit(1);
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE28.LIQ_YA_EJECUTADA,
          message: `La regla ya se ejecutó el ${fecha}`,
          ejecucionId: previa?.id ?? null,
        });
      }
      throw e;
    }

    // 2) Selección determinista y liquidación vencimiento a vencimiento.
    const s = await this.seleccion(regla, fecha);
    const partidas: PartidaLiquidacionAutoDto[] = [];
    const omitidos: Omitido[] = [...s.omitidos];
    let total = 0n;
    const referencia = `LIQ-AUTO ${ejecucion.id.slice(0, 8)}`;
    for (const sel of s.seleccionados) {
      try {
        const liquidacion = await this.dbs.db.transaction(async (tx) => {
          const [f] = await tx
            .select({
              contactId: invoices.contactId,
              numero: invoices.invoiceNumber,
            })
            .from(invoices)
            .where(eq(invoices.id, sel.invoiceId))
            .limit(1);
          if (regla.direccion === 'pago' && f) {
            await this.compliance.assertCanTransact(
              f.contactId,
              'liquidar el pago automático',
            );
            await this.grc.verificarAprobadorPaga(tx, [sel.invoiceId], {
              operacion: 'pago_factura',
              entidadId: sel.milestoneId,
              referencia: f.numero,
            });
          }
          return registrarLiquidacion(
            {
              tx,
              audit: this.audit,
              companyId: ctx.companyId,
              userId: getRequestContext()?.userId ?? null,
            },
            sel.milestoneId,
            {
              cantidad: fromCents(sel.importeCentimos),
              fecha,
              bankAccountId: regla.bankAccountId,
              paymentInstrument:
                (regla.paymentInstrument as PaymentInstrument | null) ??
                undefined,
              referencia,
              notas: `Regla «${regla.nombre}»`,
            },
          );
        });
        total += sel.importeCentimos;
        partidas.push({
          milestoneId: sel.milestoneId,
          invoiceId: sel.invoiceId,
          dueDate: sel.dueDate,
          importe: fromCents(sel.importeCentimos),
          settlementId: liquidacion.id,
        });
      } catch (e) {
        omitidos.push({ milestoneId: sel.milestoneId, ...motivoDe(e) });
      }
    }

    // 3) Cierre de la ejecución con su resultado (auditado antes/después).
    const final = await this.dbs.db.transaction(async (tx) => {
      const estado: EstadoEjecucionLiqAuto =
        omitidos.length === 0 ? 'completada' : 'con_omisiones';
      const [row] = await tx
        .update(ejecucionesLiquidacionAuto)
        .set({
          estado,
          liquidadas: partidas.length,
          omitidas: omitidos.length,
          importeTotal: centsToNumeric(total),
          partidas,
          omitidos,
          finalizadaAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(ejecucionesLiquidacionAuto),
        })
        .where(eq(ejecucionesLiquidacionAuto.id, ejecucion.id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'ejecucion_liquidacion_auto',
        entityId: ejecucion.id,
        action: 'update',
        oldData: { estado: ejecucion.estado, liquidadas: 0, importeTotal: '0' },
        newData: {
          estado,
          liquidadas: partidas.length,
          omitidas: omitidos.length,
          importeTotal: centsToNumeric(total),
          settlementIds: partidas.map((p) => p.settlementId),
        },
      });
      return row!;
    });
    return ejecucionDto(final, regla.nombre);
  }

  async listEjecuciones(
    reglaId?: string,
  ): Promise<EjecucionLiquidacionAutoDto[]> {
    const rows = await this.dbs.db
      .select({
        e: ejecucionesLiquidacionAuto,
        nombre: reglasLiquidacionAuto.nombre,
      })
      .from(ejecucionesLiquidacionAuto)
      .innerJoin(
        reglasLiquidacionAuto,
        eq(reglasLiquidacionAuto.id, ejecucionesLiquidacionAuto.reglaId),
      )
      .where(
        and(
          eq(ejecucionesLiquidacionAuto.companyId, this.dbs.getCompanyId()),
          reglaId ? eq(ejecucionesLiquidacionAuto.reglaId, reglaId) : undefined,
        ),
      )
      .orderBy(desc(ejecucionesLiquidacionAuto.createdAt))
      .limit(100);
    return rows.map((x) => ejecucionDto(x.e, x.nombre));
  }

  async getEjecucion(id: string): Promise<EjecucionLiquidacionAutoDto> {
    const [x] = await this.dbs.db
      .select({
        e: ejecucionesLiquidacionAuto,
        nombre: reglasLiquidacionAuto.nombre,
      })
      .from(ejecucionesLiquidacionAuto)
      .innerJoin(
        reglasLiquidacionAuto,
        eq(reglasLiquidacionAuto.id, ejecucionesLiquidacionAuto.reglaId),
      )
      .where(
        and(
          eq(ejecucionesLiquidacionAuto.id, id),
          eq(ejecucionesLiquidacionAuto.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!x) {
      throw new NotFoundException({
        code: CODIGOS_ERROR_FASE28.LIQ_EJECUCION_NO_ENCONTRADA,
        message: 'Ejecución de liquidación no encontrada',
      });
    }
    return ejecucionDto(x.e, x.nombre);
  }
}
