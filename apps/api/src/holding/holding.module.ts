import { Module } from '@nestjs/common';
import { GroupReportingController } from './group-reporting.controller';
import { GroupReportingService } from './group-reporting.service';
import { HoldingController } from './holding.controller';
import { HoldingService } from './holding.service';
import { TiposCambioService } from './tipos-cambio.service';

/** Consolidación de grupo / holding (Group Reporting). */
@Module({
  controllers: [HoldingController, GroupReportingController],
  providers: [HoldingService, TiposCambioService, GroupReportingService],
  exports: [HoldingService],
})
export class HoldingModule {}
