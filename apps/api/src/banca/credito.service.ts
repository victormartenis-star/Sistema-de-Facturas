import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import {
  bankAccounts,
  creditLines,
  liquiditySettings,
  type CreditLine,
  type DbOrTx,
  type LiquiditySettings,
} from '@erp/db';
import {
  CONFIGURACION_LIQUIDEZ_DEFECTO,
  centsToNumeric,
  diferenciasAuditoria,
  fromCents,
  lineaCreditoCreateSchema,
  lineaCreditoUpdateSchema,
  toCents,
  validarConfiguracionLiquidez,
  type ConfiguracionLiquidezDto,
  type ConfiguracionLiquidezInput,
  type LineaCreditoCreateInput,
  type LineaCreditoDto,
  type LineaCreditoUpdateInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { usuarioPersistible } from '../common/request-context';
import { conflictoVersion, verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { errorBanca, reglaBanca } from './comun';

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
          isActive: l.isActive,
        },
        newData: diferenciasAuditoria(
          {
            limitAmount: l.limitAmount,
            drawnAmount: l.drawnAmount,
            maturityDate: l.maturityDate,
            interestRatePct: l.interestRatePct,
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
