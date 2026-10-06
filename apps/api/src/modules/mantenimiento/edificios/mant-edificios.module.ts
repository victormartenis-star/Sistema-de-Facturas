import { Module } from '@nestjs/common';
import { MantEdificiosController } from './mant-edificios.controller';
import { MantEdificiosService } from './mant-edificios.service';

@Module({
  controllers: [MantEdificiosController],
  providers: [MantEdificiosService],
  exports: [MantEdificiosService],
})
export class MantEdificiosModule {}
