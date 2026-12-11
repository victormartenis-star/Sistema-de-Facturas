import { Module } from '@nestjs/common';
import { NotificacionesModule } from '../alerts/notificaciones.module';
import { AnaliticaEjecutivaController } from './analitica-ejecutiva.controller';
import { AnaliticaEjecutivaService } from './analitica-ejecutiva.service';
import { ControlObraController } from './control-obra.controller';
import { ControlObraService } from './control-obra.service';
import { CopaObraController } from './copa-obra.controller';
import { CopaObraService } from './copa-obra.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';
import { CostControlController } from './cost-control.controller';
import { CostControlService } from './cost-control.service';
import { EstimacionCierreService } from './estimacion-cierre.service';

@Module({
  imports: [NotificacionesModule],
  controllers: [
    CostControlController,
    AnaliticaEjecutivaController,
    ControlObraController,
    CopaObraController,
  ],
  providers: [
    CostControlService,
    ControlPresupuestarioService,
    EstimacionCierreService,
    AnaliticaEjecutivaService,
    ControlObraService,
    CopaObraService,
  ],
  // El control presupuestario lo aplican pedidos y almacén en sus transacciones.
  exports: [CostControlService, ControlPresupuestarioService, CopaObraService],
})
export class CostControlModule {}
