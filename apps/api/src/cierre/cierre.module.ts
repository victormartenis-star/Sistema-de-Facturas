import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { CostControlModule } from '../cost-control/cost-control.module';
import { DevengoInteresesPolizasModule } from '../devengo-intereses-polizas/devengo-intereses-polizas.module';
import { RevaloracionDivisasModule } from '../revaloracion-divisas/revaloracion-divisas.module';
import { CierreMensualController } from './cierre-mensual.controller';
import { CierreMensualService } from './cierre-mensual.service';
import { CierreController } from './cierre.controller';
import { CierreService } from './cierre.service';
import { PeriodificacionComplementariaController } from './periodificacion-complementaria.controller';
import { PeriodificacionComplementariaService } from './periodificacion-complementaria.service';
import { ReaperturaContableController } from './reapertura-contable.controller';

/**
 * Financial Close Cockpit: checklist, controles de integridad y cierre.
 * Opción 2: cierre mensual asistido (periodificaciones y reapertura).
 */
@Module({
  imports: [
    ContabilidadModule,
    CostControlModule,
    RevaloracionDivisasModule,
    DevengoInteresesPolizasModule,
  ],
  controllers: [
    CierreController,
    CierreMensualController,
    ReaperturaContableController,
    PeriodificacionComplementariaController,
  ],
  providers: [
    CierreService,
    CierreMensualService,
    PeriodificacionComplementariaService,
  ],
})
export class CierreModule {}
