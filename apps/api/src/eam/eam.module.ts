import { Module } from '@nestjs/common';
import { AlmacenModule } from '../almacen/almacen.module';
import { EamController } from './eam.controller';
import { EquiposEamService } from './equipos-eam.service';
import { ExplotacionService } from './explotacion.service';
import { OrdenesService } from './ordenes.service';

/**
 * Enterprise Asset Management de maquinaria (fase 6); repuestos de almacén
 * en órdenes, telemetría de contadores y tarifa interna desde TCO (Fase 16).
 */
@Module({
  imports: [AlmacenModule],
  controllers: [EamController],
  providers: [EquiposEamService, OrdenesService, ExplotacionService],
})
export class EamModule {}
