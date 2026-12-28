import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  BankAccountCreateInput,
  BankAccountUpdateInput,
  CASHFLOW_GROUPINGS,
  CashflowGrouping,
  ESTADOS_LIQUIDACION,
  EstadoLiquidacion,
  FechaOperacionInput,
  fechaOperacionSchema,
  SettlementCancelInput,
  SettlementCreateInput,
  settlementCancelSchema,
  settlementCreateSchema,
  MILESTONE_DIRECTIONS,
  MILESTONE_STATUSES,
  MilestoneDirection,
  MilestoneStatus,
  SetPaymentInstrumentInput,
  bankAccountCreateSchema,
  bankAccountUpdateSchema,
  setPaymentInstrumentSchema,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TreasuryService } from './treasury.service';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

@Controller('treasury')
export class TreasuryController {
  constructor(private readonly service: TreasuryService) {}

  /** Calendario de vencimientos (cobros y pagos). */
  @Get('milestones')
  milestones(
    @Query('direction') direction?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('liquidacion') liquidacion?: string,
  ) {
    return this.service.milestones({
      settlementState: ESTADOS_LIQUIDACION.includes(
        liquidacion as EstadoLiquidacion,
      )
        ? (liquidacion as EstadoLiquidacion)
        : undefined,
      direction: MILESTONE_DIRECTIONS.includes(direction as MilestoneDirection)
        ? (direction as MilestoneDirection)
        : undefined,
      status: MILESTONE_STATUSES.includes(status as MilestoneStatus)
        ? (status as MilestoneStatus)
        : undefined,
      from: ISO_DATE.test(from ?? '') ? from : undefined,
      to: ISO_DATE.test(to ?? '') ? to : undefined,
    });
  }

  /** Detalle del vencimiento: importe, liquidado, pendiente e historial de liquidaciones. */
  @Get('milestones/:id')
  milestone(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.milestoneDetail(id);
  }

  /** Cobro o pago, total o parcial (Idempotency-Key; If-Match opcional con la versión del vencimiento). */
  @Post('milestones/:id/liquidaciones')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  settle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(settlementCreateSchema))
    body: SettlementCreateInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.settle(id, body, version);
  }

  /** Anula una liquidación (con motivo); el vencimiento recupera ese saldo vivo. */
  @Post('liquidaciones/:id/anular')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  cancelSettlement(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(settlementCancelSchema))
    body: SettlementCancelInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.cancelSettlement(id, body, version);
  }

  /** Liquida todo el saldo vivo a `fecha` (opcional; por defecto, hoy en Madrid). */
  @Post('milestones/:id/pagar')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(204)
  async pay(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(fechaOperacionSchema))
    body: FechaOperacionInput,
    @Body(
      'justificacionSod',
      new ZodValidationPipe(settlementCreateSchema.shape.justificacionSod),
    )
    justificacionSod?: string | null,
  ) {
    await this.service.setStatus(id, 'pagado', body?.fecha, justificacionSod);
  }

  /** Anula todas las liquidaciones vigentes del vencimiento. */
  @Post('milestones/:id/reabrir')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(204)
  async reopen(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.setStatus(id, 'previsto');
  }

  /** Marca a mano el instrumento de cobro/pago (transferencia/confirming/pagaré…) de un vencimiento. */
  @Patch('milestones/:id/instrumento')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  @HttpCode(204)
  async setPaymentInstrument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setPaymentInstrumentSchema))
    body: SetPaymentInstrumentInput,
  ) {
    await this.service.setPaymentInstrument(id, body);
  }

  /** Cruce de vencimientos: cobros por certificación vs. otros, pagos por confirming/pagaré vs. otros. */
  @Get('vencimientos-cruzados')
  crossedMaturities(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.crossedMaturities(
      ISO_DATE.test(from ?? '') ? from : undefined,
      ISO_DATE.test(to ?? '') ? to : undefined,
    );
  }

  /** Previsión de flujo de caja agrupada por semanas o meses. */
  @Get('cashflow')
  cashflow(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('groupBy') groupBy?: string,
  ) {
    return this.service.cashflow(
      ISO_DATE.test(from ?? '') ? from : undefined,
      ISO_DATE.test(to ?? '') ? to : undefined,
      CASHFLOW_GROUPINGS.includes(groupBy as CashflowGrouping)
        ? (groupBy as CashflowGrouping)
        : 'semana',
    );
  }

  /** Proyección de iliquidez a 30/60/90 días a partir del saldo bancario actual. */
  @Get('iliquidez')
  illiquidity(@Query('from') from?: string) {
    return this.service.illiquidityProjection(
      ISO_DATE.test(from ?? '') ? from : undefined,
    );
  }

  @Get('cuentas')
  listBankAccounts(@Query('activa') activa?: string) {
    return this.service.listBankAccounts(
      activa === undefined ? undefined : activa === 'true',
    );
  }

  @Post('cuentas')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  createBankAccount(
    @Body(new ZodValidationPipe(bankAccountCreateSchema))
    body: BankAccountCreateInput,
  ) {
    return this.service.createBankAccount(body);
  }

  @Patch('cuentas/:id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  updateBankAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(bankAccountUpdateSchema))
    body: BankAccountUpdateInput,
  ) {
    return this.service.updateBankAccount(id, body);
  }
}
