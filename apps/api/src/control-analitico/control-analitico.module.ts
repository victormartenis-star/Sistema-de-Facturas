import { Module } from '@nestjs/common';
import { CostControlModule } from '../cost-control/cost-control.module';
import { CentrosCosteService } from './centros-coste.service';
import { ControlAnaliticoController } from './control-analitico.controller';
import { ForecastService } from './forecast.service';
import { PresupuestosCentroService } from './presupuestos-centro.service';
import { PresupuestosClaseService } from './presupuestos-clase.service';
import { RepartosService } from './repartos.service';

/**
 * Control analítico: centros de coste, repartos (multi-segmento y
 * recíprocos), rolling forecast y presupuesto por centro y clase de coste.
 */
@Module({
  imports: [CostControlModule],
  controllers: [ControlAnaliticoController],
  providers: [
    CentrosCosteService,
    RepartosService,
    ForecastService,
    PresupuestosCentroService,
    PresupuestosClaseService,
  ],
})
export class ControlAnaliticoModule {}
