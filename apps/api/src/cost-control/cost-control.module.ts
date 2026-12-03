import { Module } from '@nestjs/common';
import { NotificacionesModule } from '../alerts/notificaciones.module';
import { AnaliticaEjecutivaController } from './analitica-ejecutiva.controller';
import { AnaliticaEjecutivaService } from './analitica-ejecutiva.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';
import { CostControlController } from './cost-control.controller';
import { CostControlService } from './cost-control.service';
import { EstimacionCierreService } from './estimacion-cierre.service';

@Module({
  imports: [NotificacionesModule],
  controllers: [CostControlController, AnaliticaEjecutivaController],
  providers: [
    CostControlService,
    ControlPresupuestarioService,
    EstimacionCierreService,
    AnaliticaEjecutivaService,
  ],
  // El control presupuestario lo aplican pedidos y almacén en sus transacciones.
  exports: [CostControlService, ControlPresupuestarioService],
})
export class CostControlModule {}
