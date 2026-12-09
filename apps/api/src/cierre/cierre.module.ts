import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { CierreMensualController } from './cierre-mensual.controller';
import { CierreMensualService } from './cierre-mensual.service';
import { CierreController } from './cierre.controller';
import { CierreService } from './cierre.service';
import { ReaperturaContableController } from './reapertura-contable.controller';

/**
 * Financial Close Cockpit: checklist, controles de integridad y cierre.
 * Opción 2: cierre mensual asistido (periodificaciones y reapertura).
 */
@Module({
  imports: [ContabilidadModule],
  controllers: [
    CierreController,
    CierreMensualController,
    ReaperturaContableController,
  ],
  providers: [CierreService, CierreMensualService],
})
export class CierreModule {}
