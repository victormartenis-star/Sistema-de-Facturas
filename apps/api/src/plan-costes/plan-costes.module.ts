import { Module } from '@nestjs/common';
import { PlanCostesController } from './plan-costes.controller';
import { PlanCostesService } from './plan-costes.service';

/** Opción 4 · Fase 41: plan de costes por centro y clase con control preventivo. */
@Module({
  controllers: [PlanCostesController],
  providers: [PlanCostesService],
  // Pedidos de compra: control preventivo en la transacción del alta.
  exports: [PlanCostesService],
})
export class PlanCostesModule {}
