import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { CostControlModule } from '../cost-control/cost-control.module';
import { ProveedoresModule } from '../modules/proveedores/proveedores.module';
import { PlanCostesModule } from '../plan-costes/plan-costes.module';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';

@Module({
  imports: [
    ProveedoresModule,
    CostControlModule,
    AprobacionesModule,
    PlanCostesModule,
  ],
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersService],
  // Los albaranes recalculan el estado del pedido al imputarse.
  exports: [PurchaseOrdersService],
})
export class PurchaseOrdersModule {}
