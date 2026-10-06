import { Module } from '@nestjs/common';
import { MantIndicadoresController } from './mant-indicadores.controller';
import { MantIndicadoresService } from './mant-indicadores.service';

@Module({
  controllers: [MantIndicadoresController],
  providers: [MantIndicadoresService],
  exports: [MantIndicadoresService],
})
export class MantIndicadoresModule {}
