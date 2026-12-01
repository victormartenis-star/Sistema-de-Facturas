import { Module } from '@nestjs/common';
import { LaboralController } from './laboral.controller';
import { LaboralService } from './laboral.service';

@Module({
  controllers: [LaboralController],
  providers: [LaboralService],
  exports: [LaboralService],
})
export class LaboralModule {}
