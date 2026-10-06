import { Module } from '@nestjs/common';
import { MantContratosController } from './mant-contratos.controller';
import { MantContratosService } from './mant-contratos.service';

@Module({
  controllers: [MantContratosController],
  providers: [MantContratosService],
  exports: [MantContratosService],
})
export class MantContratosModule {}
