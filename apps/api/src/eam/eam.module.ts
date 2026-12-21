import { Module } from '@nestjs/common';
import { AlmacenModule } from '../almacen/almacen.module';
import { CostesOperativosService } from './costes-operativos.service';
import { EamController } from './eam.controller';
import { EquiposEamService } from './equipos-eam.service';
import { ExplotacionService } from './explotacion.service';
import { OrdenesService } from './ordenes.service';

/**
 * Enterprise Asset Management de maquinaria (fase 6); repuestos de almacén
 * en órdenes, telemetría de contadores y tarifa interna desde TCO (Fase 16);
 * preventivo automático, reservas y devoluciones de repuestos y costes
 * operativos del TCO (Fase 26). Exporta el servicio de equipos para que la
 * ingesta IoT de flota pase por la misma plausibilidad de contadores.
 */
@Module({
  imports: [AlmacenModule],
  controllers: [EamController],
  providers: [
    EquiposEamService,
    OrdenesService,
    ExplotacionService,
    CostesOperativosService,
  ],
  exports: [EquiposEamService, ExplotacionService],
})
export class EamModule {}
