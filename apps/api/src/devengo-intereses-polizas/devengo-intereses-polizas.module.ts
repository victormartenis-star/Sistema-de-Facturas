import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DevengoInteresesPolizasController } from './devengo-intereses-polizas.controller';
import { DevengoInteresesPolizasService } from './devengo-intereses-polizas.service';

/** Opción 3 · Fase 38.1: devengo de intereses de pólizas al cierre y previsión. */
@Module({
  imports: [ContabilidadModule],
  controllers: [DevengoInteresesPolizasController],
  providers: [DevengoInteresesPolizasService],
  exports: [DevengoInteresesPolizasService],
})
export class DevengoInteresesPolizasModule {}
