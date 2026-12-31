import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { AplicacionCobrosController } from './aplicacion-cobros.controller';
import { AplicacionCobrosService } from './aplicacion-cobros.service';

/** Opción 1: aplicación de cobros (cash application) a vencimientos por obra. */
@Module({
  imports: [ContabilidadModule],
  controllers: [AplicacionCobrosController],
  providers: [AplicacionCobrosService],
  exports: [AplicacionCobrosService],
})
export class AplicacionCobrosModule {}
