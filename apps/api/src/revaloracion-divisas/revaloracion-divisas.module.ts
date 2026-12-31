import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { RevaloracionDivisasController } from './revaloracion-divisas.controller';
import { RevaloracionDivisasService } from './revaloracion-divisas.service';

/** Opción 3 · Tramo 1 (Fase 38): revaloración de saldos en divisa al cierre. */
@Module({
  imports: [ContabilidadModule],
  controllers: [RevaloracionDivisasController],
  providers: [RevaloracionDivisasService],
  exports: [RevaloracionDivisasService],
})
export class RevaloracionDivisasModule {}
