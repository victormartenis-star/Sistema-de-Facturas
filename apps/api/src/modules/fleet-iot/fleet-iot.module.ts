import { Module } from '@nestjs/common';
import { EamModule } from '../../eam/eam.module';
import { FleetIotController } from './fleet-iot.controller';
import { FleetIotService } from './fleet-iot.service';

/** IoT de flota; sus contadores pasan por la plausibilidad EAM (Fase 26). */
@Module({
  imports: [EamModule],
  controllers: [FleetIotController],
  providers: [FleetIotService],
  exports: [FleetIotService],
})
export class FleetIotModule {}
