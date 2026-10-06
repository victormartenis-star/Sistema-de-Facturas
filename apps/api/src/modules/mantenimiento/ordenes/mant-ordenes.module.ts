import { Module } from '@nestjs/common';
import { MantOrdenesController } from './mant-ordenes.controller';
import { MantOrdenesService } from './mant-ordenes.service';

@Module({
  controllers: [MantOrdenesController],
  providers: [MantOrdenesService],
  exports: [MantOrdenesService],
})
export class MantOrdenesModule {}
