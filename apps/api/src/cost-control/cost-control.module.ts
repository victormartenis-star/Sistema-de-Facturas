import { Module } from '@nestjs/common';
import { CostControlController } from './cost-control.controller';
import { ControlEconomicoService } from './control-economico.service';
import { CostControlService } from './cost-control.service';

@Module({
  controllers: [CostControlController],
  providers: [CostControlService, ControlEconomicoService],
  exports: [CostControlService],
})
export class CostControlModule {}
