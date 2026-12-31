import { HttpException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  bankAccounts,
  creditLineMovements,
  creditLines,
  liquiditySettings,
  type CreditLine,
  type CreditLineMovement,
  type DbOrTx,
  type LiquiditySettings,
  type Tx,
} from '@erp/db';
import {
  CONFIGURACION_LIQUIDEZ_DEFECTO,
  TIPO_MOVIMIENTO_POLIZA_LABELS,
  anularMovimientoPolizaSchema,
  asientoMovimientoPoliza,
  centsToNumeric,
  diferenciasAuditoria,
  dispuestoTras,
  fromCents,
  interesesPolizaQuerySchema,
  lineaCreditoCreateSchema,
  lineaCreditoUpdateSchema,
  liquidacionInteresesPoliza,
  movimientoPolizaSchema,
  toCents,
  hoyMadrid,
  validarConfiguracionLiquidez,
  type AnularMovimientoPolizaInput,
  type ConfiguracionLiquidezDto,
  type ConfiguracionLiquidezInput,
  type InteresesPolizaDto,
  type InteresesPolizaQuery,
  type LineaCreditoCreateInput,
  type LineaCreditoDto,
  type LineaCreditoUpdateInput,
  type MovimientoPolizaDto,
  type MovimientoPolizaInput,
  type TipoMovimientoPoliza,
  periodicidadIntereses,
  periodoLiquidacionPactado,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { usuarioPersistible } from '../common/request-context';
import {
  conflictoVersion,
  exigirVersionActivo,
  verificarVersion,
} from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { errorBanca, reglaBanca } from './comun';

function movimientoDto(m: CreditLineMovement): MovimientoPolizaDto {
  return {
    id: m.id,
    creditLineId: m.creditLineId,
    tipo: m.kind as TipoMovimientoPoliza,
    fecha: m.movementDate,
    importe: Number(m.amount),
    periodoDesde: m.periodFrom,
    periodoHasta: m.periodTo,
    concepto: m.concept,
    asientoId: m.entryId,
    estado: m.status as MovimientoPolizaDto['estado'],
    anuladoEl: m.cancelledOn,
    motivoAnulacion: m.cancelReason,
    dispuestoTras: Number(m.drawnAfter),
    version: m.version,
    creadoEl: m.createdAt.toISOString(),
  };
}

const pct = (v: string | null): number | null =>
  v === null ? null : Number(v);

/**
 * Pólizas de crédito y supuestos de la previsión de liquidez (Fase 15, SAP
 * Cash Management / Oracle Cash Positioning). El dispuesto lo informa
 * tesorería (no se contabiliza aquí); la previsión suma el disponible de las
 * pólizas vigentes y devuelve lo dispuesto al vencer. Lectura: admin,
 * gerente, administración y lector; cambios: admin, gerente y administración
 * (`Idempotency-Key` al crear, `If-Match` al modificar).
 */
@Injectable()
export class CreditoService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  dto(l: CreditLine): LineaCreditoDto {
    const limite = toCents(l.limitAmount);
    const dispuesto = toCents(l.drawnAmount);
    return {
      id: l.id,
      entidad: l.entity,
      referencia: l.reference,
      bankAccountId: l.bankAccountId,
      limite: fromCents(limite),
      dispuesto: fromCents(dispuesto),
      disponible: l.isActive ? fromCents(limite - dispuesto) : 0,
      inicio: l.startDate,
      vencimiento: l.maturityDate,
      tipoInteresPct: pct(l.interestRatePct),
      periodicidadIntereses: periodicidadIntereses(
        l.interestSettlementFrequency,
      ),
      activa: l.isActive,
      canceladaEl: l.cancelledOn,
      motivoCancelacion: l.cancelReason,
      version: l.version,
    };
  }

  async lineas(ex: DbOrTx = this.dbs.db): Promise<CreditLine[]> {
    return ex
      .select()
      .from(creditLines)
      .where(eq(creditLines.companyId, this.dbs.getCompanyId()))
      .orderBy(asc(creditLines.maturityDate), asc(creditLines.reference));
  }

  async listar(): Promise<LineaCreditoDto[]> {
    return (await this.lineas()).map((l) => this.dto(l));
  }

  private async cuenta(ex: DbOrTx, id: string | null | undefined) {
    if (!id) return null;
    const [c] = await ex
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, id),
          eq(bankAccounts.companyId, this.dbs.getCompanyId()),
        ),
      );
    if (!c) {
      throw errorBanca(
        'BANK_ACCOUNT_NOT_FOUND',
        'Cuenta bancaria no encontrada',
      );
    }
    return c.id;
  }

  async crear(input: LineaCreditoCreateInput): Promise<LineaCreditoDto> {
    const d = lineaCreditoCreateSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    const fila = await this.dbs.db.transaction(async (tx) => {
      const cuenta = await this.cuenta(tx, d.bankAccountId);
      let l: CreditLine;
      try {
        [l] = await tx
          .insert(creditLines)
          .values({
            companyId,
            bankAccountId: cuenta,
            entity: d.entidad,
            reference: d.referencia,
            limitAmount: centsToNumeric(toCents(d.limite)),
            drawnAmount: centsToNumeric(toCents(d.dispuesto)),
            startDate: d.inicio,
            maturityDate: d.vencimiento,
            interestRatePct:
              d.tipoInteresPct === null || d.tipoInteresPct === undefined
                ? null
                : d.tipoInteresPct.toFixed(3),
            interestSettlementFrequency: d.periodicidadIntereses ?? 'mensual',
            createdBy: usuarioPersistible(),
          })
          .returning();
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw errorBanca(
            'CREDIT_LINE_DUPLICATE',
            `Ya hay una póliza con la referencia ${d.referencia}`,
          );
        }
        throw e;
      }
      await this.audit.registrar(tx, {
        entityType: 'credit_line',
        entityId: l.id,
        action: 'create',
        newData: l,
      });
      return l;
    });
    return this.dto(fila);
  }

  /**
   * Cambia límite, dispuesto, vencimiento o tipo, o cancela la póliza (solo
   * sin dispuesto). Con `If-Match`; una cancelada no se modifica.
   */
  async actualizar(
    id: string,
    input: LineaCreditoUpdateInput,
    version: number | undefined,
  ): Promise<LineaCreditoDto> {
    const d = lineaCreditoUpdateSchema.parse(input);
    const fila = await this.dbs.db.transaction(async (tx) => {
      const [l] = await tx
        .select()
        .from(creditLines)
        .where(
          and(
            eq(creditLines.id, id),
            eq(creditLines.companyId, this.dbs.getCompanyId()),
          ),
        )
        .for('update');
      if (!l) {
        throw errorBanca(
          'CREDIT_LINE_NOT_FOUND',
          'Póliza de crédito no encontrada',
        );
      }
      verificarVersion(l.version, version);
      if (!l.isActive) {
        throw errorBanca('CREDIT_LINE_CANCELLED', 'La póliza está cancelada');
      }
      const limite =
        d.limite !== undefined ? toCents(d.limite) : toCents(l.limitAmount);
      const dispuesto =
        d.dispuesto !== undefined
          ? toCents(d.dispuesto)
          : toCents(l.drawnAmount);
      const vencimiento = d.vencimiento ?? l.maturityDate;
      if (dispuesto > limite) {
        throw errorBanca(
          'CREDIT_LINE_INVALID',
          `Lo dispuesto (${fromCents(dispuesto)}) supera el límite (${fromCents(limite)})`,
        );
      }
      if (vencimiento <= l.startDate) {
        throw errorBanca(
          'CREDIT_LINE_INVALID',
          'El vencimiento es posterior al inicio de la póliza',
        );
      }
      if (d.cancelar && dispuesto !== 0n) {
        throw errorBanca(
          'CREDIT_LINE_DRAWN',
          `La póliza tiene ${fromCents(dispuesto)} dispuestos: amortízalos antes de cancelarla`,
        );
      }
      const cambios = {
        limitAmount: centsToNumeric(limite),
        drawnAmount: centsToNumeric(dispuesto),
        maturityDate: vencimiento,
        interestRatePct:
          d.tipoInteresPct === undefined
            ? l.interestRatePct
            : d.tipoInteresPct === null
              ? null
              : d.tipoInteresPct.toFixed(3),
        // Fase 39 (0113): solo se toca si viene (la auditoría registra el cambio).
        ...(d.periodicidadIntereses !== undefined && {
          interestSettlementFrequency: d.periodicidadIntereses,
        }),
        isActive: !d.cancelar,
        cancelledOn: d.cancelar?.fecha ?? null,
        cancelReason: d.cancelar?.motivo ?? null,
      };
      const [nuevo] = await tx
        .update(creditLines)
        .set({ ...cambios, version: l.version + 1, updatedAt: new Date() })
        .where(
          and(eq(creditLines.id, l.id), eq(creditLines.version, l.version)),
        )
        .returning();
      if (!nuevo) throw conflictoVersion(l.version);
      await this.audit.registrar(tx, {
        entityType: 'credit_line',
        entityId: l.id,
        action: 'update',
        oldData: {
          limitAmount: l.limitAmount,
          drawnAmount: l.drawnAmount,
          maturityDate: l.maturityDate,
          interestRatePct: l.interestRatePct,
          ...(d.periodicidadIntereses !== undefined && {
            interestSettlementFrequency: l.interestSettlementFrequency,
          }),
          isActive: l.isActive,
        },
        newData: diferenciasAuditoria(
          {
            limitAmount: l.limitAmount,
            drawnAmount: l.drawnAmount,
            maturityDate: l.maturityDate,
            interestRatePct: l.interestRatePct,
            ...(d.periodicidadIntereses !== undefined && {
              interestSettlementFrequency: l.interestSettlementFrequency,
            }),
            isActive: l.isActive,
            cancelledOn: l.cancelledOn,
            cancelReason: l.cancelReason,
          },
          cambios,
        ),
      });
      return nuevo;
    });
    return this.dto(fila);
  }

  /* ──────────── movimientos contabilizados de la póliza (Fase 25) ──────────── */

  private async poliza(ex: DbOrTx, id: string, bloquear = false) {
    const q = ex
      .select()
      .from(creditLines)
      .where(
        and(
          eq(creditLines.id, id),
          eq(creditLines.companyId, this.dbs.getCompanyId()),
        ),
      );
    const [l] = bloquear ? await q.for('update') : await q;
    if (!l) {
      throw errorBanca(
        'CREDIT_LINE_NOT_FOUND',
        'Póliza de crédito no encontrada',
      );
    }
    return l;
  }

  async movimientos(id: string): Promise<MovimientoPolizaDto[]> {
    await this.poliza(this.dbs.db, id);
    const filas = await this.dbs.db
      .select()
      .from(creditLineMovements)
      .where(
        and(
          eq(creditLineMovements.companyId, this.dbs.getCompanyId()),
          eq(creditLineMovements.creditLineId, id),
        ),
      )
      .orderBy(
        desc(creditLineMovements.movementDate),
        desc(creditLineMovements.createdAt),
      );
    return filas.map(movimientoDto);
  }

  /** Movimientos vigentes que mueven el dispuesto (para reconstruir el saldo diario). */
  private async movimientosDispuesto(ex: DbOrTx, id: string) {
    return ex
      .select({
        fecha: creditLineMovements.movementDate,
        tipo: creditLineMovements.kind,
        importe: creditLineMovements.amount,
      })
      .from(creditLineMovements)
      .where(
        and(
          eq(creditLineMovements.companyId, this.dbs.getCompanyId()),
          eq(creditLineMovements.creditLineId, id),
          eq(creditLineMovements.status, 'vigente'),
          inArray(creditLineMovements.kind, ['disposicion', 'amortizacion']),
        ),
      );
  }

  private calcularIntereses(
    l: CreditLine,
    movs: { fecha: string; tipo: string; importe: string }[],
    desde: string,
    hasta: string,
    base: 360 | 365 | undefined,
  ): InteresesPolizaDto {
    if (l.interestRatePct === null) {
      throw errorBanca(
        'CREDIT_INTEREST_RATE_MISSING',
        'La póliza no tiene tipo de interés: indícalo o informa el importe',
      );
    }
    return reglaBanca(() =>
      liquidacionInteresesPoliza({
        dispuestoActual: l.drawnAmount,
        movimientos: movs.map((m) => ({
          fecha: m.fecha,
          tipo: m.tipo as TipoMovimientoPoliza,
          importe: m.importe,
        })),
        desde,
        hasta,
        tipoInteresPct: l.interestRatePct!,
        base,
      }),
    );
  }

  /**
   * Fase 39 — siguiente periodo pactado por liquidar: la liquidación se
   * registra el día del fin del periodo o después (el banco liquida ese día).
   */
  private async periodoPactado(tx: Tx, l: CreditLine) {
    const [ultima] = await tx
      .select({ hasta: creditLineMovements.periodTo })
      .from(creditLineMovements)
      .where(
        and(
          eq(creditLineMovements.companyId, l.companyId),
          eq(creditLineMovements.creditLineId, l.id),
          eq(creditLineMovements.kind, 'intereses'),
          eq(creditLineMovements.status, 'vigente'),
        ),
      )
      .orderBy(desc(creditLineMovements.periodTo))
      .limit(1);
    const p = periodoLiquidacionPactado({
      inicio: l.startDate,
      vencimiento: l.maturityDate,
      liquidadoHasta: ultima?.hasta ?? null,
      periodicidad: periodicidadIntereses(l.interestSettlementFrequency),
    });
    if (!p)
      throw errorBanca(
        'CREDIT_INTEREST_ALREADY_SETTLED',
        'Los intereses de la póliza están liquidados hasta el vencimiento',
      );
    return p;
  }

  /** Propuesta de liquidación de intereses del período (sin contabilizar). */
  async intereses(
    id: string,
    q: InteresesPolizaQuery,
  ): Promise<InteresesPolizaDto> {
    const d = interesesPolizaQuerySchema.parse(q);
    const l = await this.poliza(this.dbs.db, id);
    return this.calcularIntereses(
      l,
      await this.movimientosDispuesto(this.dbs.db, id),
      d.desde,
      d.hasta,
      d.base as 360 | 365 | undefined,
    );
  }

  private fechaValida(
    l: CreditLine,
    tipo: TipoMovimientoPoliza,
    fecha: string,
  ) {
    if (fecha > hoyMadrid()) {
      throw errorBanca(
        'CREDIT_MOVEMENT_DATE_INVALID',
        'La fecha del movimiento no puede ser futura',
      );
    }
    if (fecha < l.startDate) {
      throw errorBanca(
        'CREDIT_MOVEMENT_DATE_INVALID',
        `La póliza empieza el ${l.startDate}`,
      );
    }
    if (tipo === 'disposicion' && fecha >= l.maturityDate) {
      throw errorBanca(
        'CREDIT_MOVEMENT_DATE_INVALID',
        `La póliza venció el ${l.maturityDate}: no admite disposiciones`,
      );
    }
  }

  /**
   * Registra y contabiliza un movimiento de la póliza (5720 ↔ 5201, 6623 o
   * 6260) a su fecha (período cerrado → FISCAL_PERIOD_CLOSED) y actualiza el
   * dispuesto sin superar el límite. Los intereses sin importe se calculan
   * sobre el dispuesto diario del período; un período ya liquidado → 409.
   * `If-Match` con la versión de la póliza.
   */
  async registrarMovimiento(
    id: string,
    input: MovimientoPolizaInput,
    version: number | undefined,
  ): Promise<{ poliza: LineaCreditoDto; movimiento: MovimientoPolizaDto }> {
    const d = movimientoPolizaSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    try {
      return await this.dbs.db.transaction(async (tx) => {
        const l = await this.poliza(tx, id, true);
        verificarVersion(l.version, version);
        if (!l.isActive) {
          throw errorBanca('CREDIT_LINE_CANCELLED', 'La póliza está cancelada');
        }
        this.fechaValida(l, d.tipo, d.fecha);
        // Fase 39: periodo pactado (desde la última liquidación vigente hasta
        // el fin del mes/trimestre/semestre/año natural o el vencimiento).
        if (d.periodoPactado) {
          const pactado = await this.periodoPactado(tx, l);
          if (d.fecha < pactado.fechaLiquidacion)
            throw errorBanca(
              'CREDIT_INTEREST_PERIOD_OPEN',
              `El periodo pactado ${pactado.desde} a ${pactado.fechaLiquidacion} aún no ha terminado`,
              {
                periodoDesde: pactado.desde,
                periodoHasta: pactado.hasta,
                fechaLiquidacion: pactado.fechaLiquidacion,
              },
            );
          d.periodoDesde = pactado.desde;
          d.periodoHasta = pactado.hasta;
        }
        let importe: bigint;
        let calculo: InteresesPolizaDto | null = null;
        if (d.importe !== undefined) {
          importe = toCents(d.importe);
        } else {
          calculo = this.calcularIntereses(
            l,
            await this.movimientosDispuesto(tx, id),
            d.periodoDesde!,
            d.periodoHasta!,
            d.base,
          );
          importe = toCents(calculo.intereses);
          if (importe <= 0n) {
            throw errorBanca(
              'CREDIT_MOVEMENT_INVALID',
              'No hay intereses que liquidar en el período',
            );
          }
        }
        const dispuesto = reglaBanca(() =>
          dispuestoTras({
            limite: l.limitAmount,
            dispuesto: l.drawnAmount,
            tipo: d.tipo,
            importe: centsToNumeric(importe),
          }),
        );
        const concepto = [
          `${TIPO_MOVIMIENTO_POLIZA_LABELS[d.tipo]} póliza ${l.reference}`,
          d.periodoDesde ? `${d.periodoDesde} a ${d.periodoHasta}` : null,
          d.concepto || null,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 240);
        const [mov] = await tx
          .insert(creditLineMovements)
          .values({
            companyId,
            creditLineId: l.id,
            kind: d.tipo,
            movementDate: d.fecha,
            amount: centsToNumeric(importe),
            periodFrom: d.periodoDesde ?? null,
            periodTo: d.periodoHasta ?? null,
            concept: concepto,
            drawnAfter: centsToNumeric(dispuesto),
            createdBy: usuarioPersistible(),
          })
          .returning();
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha: d.fecha,
          concepto,
          origen: 'poliza_credito',
          origenId: mov.id,
          lineas: reglaBanca(() =>
            asientoMovimientoPoliza(d.tipo, centsToNumeric(importe), concepto),
          ),
        });
        const [conAsiento] = await tx
          .update(creditLineMovements)
          .set({ entryId: asiento.id })
          .where(eq(creditLineMovements.id, mov.id))
          .returning();
        const poliza = await this.moverDispuesto(tx, l, dispuesto, {
          movimiento: mov.id,
          tipo: d.tipo,
        });
        await this.audit.registrar(tx, {
          entityType: 'credit_line_movement',
          entityId: mov.id,
          action: 'create',
          newData: {
            ...conAsiento,
            calculoIntereses: calculo && {
              tramos: calculo.tramos,
              numeros: calculo.numeros,
              base: calculo.base,
              tipoInteresPct: calculo.tipoInteresPct,
            },
          },
        });
        return {
          poliza: this.dto(poliza),
          movimiento: movimientoDto(conAsiento),
        };
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw errorBanca(
          'CREDIT_INTEREST_ALREADY_SETTLED',
          `Los intereses del ${d.periodoDesde} al ${d.periodoHasta} ya están liquidados`,
        );
      }
      throw e;
    }
  }

  /** Nuevo dispuesto de la póliza (versión + 1) con su auditoría; sin cambio, la deja igual. */
  private async moverDispuesto(
    tx: Tx,
    l: CreditLine,
    dispuesto: bigint,
    meta: Record<string, unknown>,
  ): Promise<CreditLine> {
    if (dispuesto === toCents(l.drawnAmount)) return l;
    const [nueva] = await tx
      .update(creditLines)
      .set({
        drawnAmount: centsToNumeric(dispuesto),
        version: l.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(creditLines.id, l.id), eq(creditLines.version, l.version)))
      .returning();
    if (!nueva) throw conflictoVersion(l.version);
    await this.audit.registrar(tx, {
      entityType: 'credit_line',
      entityId: l.id,
      action: 'update',
      oldData: { drawnAmount: l.drawnAmount },
      newData: { drawnAmount: nueva.drawnAmount },
      meta,
    });
    return nueva;
  }

  /**
   * Anula un movimiento: contraasiento a la fecha indicada (o la del
   * movimiento; período cerrado → 409) y revierte su efecto en el dispuesto.
   * `If-Match` con la versión del movimiento.
   */
  async anularMovimiento(
    id: string,
    movimientoId: string,
    input: AnularMovimientoPolizaInput,
    version: number | undefined,
  ): Promise<{ poliza: LineaCreditoDto; movimiento: MovimientoPolizaDto }> {
    const d = anularMovimientoPolizaSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const l = await this.poliza(tx, id, true);
      const [mov] = await tx
        .select()
        .from(creditLineMovements)
        .where(
          and(
            eq(creditLineMovements.id, movimientoId),
            eq(creditLineMovements.creditLineId, l.id),
            eq(creditLineMovements.companyId, companyId),
          ),
        )
        .for('update');
      if (!mov) {
        throw errorBanca(
          'CREDIT_MOVEMENT_NOT_FOUND',
          'Movimiento de póliza no encontrado',
        );
      }
      verificarVersion(mov.version, version);
      if (mov.status !== 'vigente') {
        throw errorBanca(
          'CREDIT_MOVEMENT_CANCELLED',
          'El movimiento ya está anulado',
        );
      }
      const fecha = d.fecha ?? mov.movementDate;
      if (fecha < mov.movementDate || fecha > hoyMadrid()) {
        throw errorBanca(
          'CREDIT_MOVEMENT_DATE_INVALID',
          'La anulación va entre la fecha del movimiento y hoy',
        );
      }
      const tipo = mov.kind as TipoMovimientoPoliza;
      if (!l.isActive && tipo === 'amortizacion') {
        throw errorBanca('CREDIT_LINE_CANCELLED', 'La póliza está cancelada');
      }
      const dispuesto = reglaBanca(() =>
        dispuestoTras({
          limite: l.limitAmount,
          dispuesto: l.drawnAmount,
          tipo,
          importe: mov.amount,
          anular: true,
        }),
      );
      const motivo = `Anulación: ${d.motivo}`.slice(0, 240);
      if (mov.entryId) {
        await this.contabilidad.anularEnTx(
          tx,
          companyId,
          mov.entryId,
          motivo,
          fecha,
        );
      }
      const anulado = await cambiarEstado(
        tx,
        creditLineMovements,
        'credit_line_movement',
        mov.id,
        'vigente',
        'anulado',
        { cancelledOn: fecha, cancelReason: d.motivo },
        mov.version,
      );
      const poliza = await this.moverDispuesto(tx, l, dispuesto, {
        anulacion: mov.id,
        tipo,
      });
      await this.audit.registrar(tx, {
        entityType: 'credit_line_movement',
        entityId: mov.id,
        action: 'update',
        oldData: { status: mov.status, cancelledOn: null, cancelReason: null },
        newData: {
          status: anulado.status,
          cancelledOn: anulado.cancelledOn,
          cancelReason: anulado.cancelReason,
        },
      });
      return { poliza: this.dto(poliza), movimiento: movimientoDto(anulado) };
    });
  }

  /* ───────────────────── supuestos de la previsión ───────────────────── */

  configuracionDto(s: LiquiditySettings | undefined): ConfiguracionLiquidezDto {
    if (!s) return { ...CONFIGURACION_LIQUIDEZ_DEFECTO, version: 0 };
    return {
      horizontes: s.horizons,
      plazoCobroDias: s.collectionDays,
      plazoPagoDias: s.paymentDays,
      pesimistaCobrosPct: Number(s.pessimisticCollectionPct),
      pesimistaRetrasoDias: s.pessimisticDelayDays,
      optimistaComprasPct: Number(s.optimisticPurchasesPct),
      interesesPolizas: s.includeCreditInterest,
      version: s.version,
    };
  }

  async filaConfiguracion(
    ex: DbOrTx = this.dbs.db,
  ): Promise<LiquiditySettings | undefined> {
    const [s] = await ex
      .select()
      .from(liquiditySettings)
      .where(eq(liquiditySettings.companyId, this.dbs.getCompanyId()));
    return s;
  }

  async configuracion(): Promise<ConfiguracionLiquidezDto> {
    return this.configuracionDto(await this.filaConfiguracion());
  }

  /**
   * Guarda los supuestos (alta la primera vez, sin If-Match; después con la
   * versión leída). Los horizontes se normalizan (1–365 días, hasta 8).
   */
  async guardarConfiguracion(
    input: ConfiguracionLiquidezInput,
    version: number | undefined,
  ): Promise<ConfiguracionLiquidezDto> {
    const d = reglaBanca(() => validarConfiguracionLiquidez(input));
    const companyId = this.dbs.getCompanyId();
    const valores = {
      horizons: d.horizontes,
      collectionDays: d.plazoCobroDias,
      paymentDays: d.plazoPagoDias,
      pessimisticCollectionPct: d.pesimistaCobrosPct.toFixed(2),
      pessimisticDelayDays: d.pesimistaRetrasoDias,
      optimisticPurchasesPct: d.optimistaComprasPct.toFixed(2),
      includeCreditInterest: d.interesesPolizas ?? true,
      updatedBy: usuarioPersistible(),
    };
    const fila = await this.dbs.db.transaction(async (tx) => {
      await tx
        .select({ id: liquiditySettings.id })
        .from(liquiditySettings)
        .where(eq(liquiditySettings.companyId, companyId))
        .for('update');
      const actual = await this.filaConfiguracion(tx);
      if (!actual) {
        if (version !== undefined) throw conflictoVersion(0);
        const [s] = await tx
          .insert(liquiditySettings)
          .values({ companyId, ...valores })
          .onConflictDoNothing()
          .returning();
        if (!s) throw conflictoVersion(1);
        await this.audit.registrar(tx, {
          entityType: 'liquidity_settings',
          entityId: s.id,
          action: 'create',
          newData: s,
        });
        return s;
      }
      // Edición: If-Match obligatorio (política `EXIGIR_VERSION`); evita que un
      // cliente sin el supuesto `interesesPolizas` lo pise sin saberlo.
      if (version === undefined && exigirVersionActivo())
        throw new HttpException(
          {
            code: 'PRECONDITION_REQUIRED',
            message:
              'Falta la cabecera If-Match con la versión de la configuración de liquidez',
          },
          428,
        );
      verificarVersion(actual.version, version);
      const [s] = await tx
        .update(liquiditySettings)
        .set({ ...valores, version: actual.version + 1, updatedAt: new Date() })
        .where(
          and(
            eq(liquiditySettings.id, actual.id),
            eq(liquiditySettings.version, actual.version),
          ),
        )
        .returning();
      if (!s) throw conflictoVersion(actual.version);
      const antes = this.configuracionDto(actual);
      const despues = this.configuracionDto(s);
      await this.audit.registrar(tx, {
        entityType: 'liquidity_settings',
        entityId: s.id,
        action: 'update',
        oldData: antes,
        newData: diferenciasAuditoria(
          { ...antes, version: undefined },
          { ...despues, version: undefined },
        ),
      });
      return s;
    });
    return this.configuracionDto(fila);
  }
}
