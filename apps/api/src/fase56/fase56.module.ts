import { Module } from '@nestjs/common';
import { ActivosModule } from '../activos/activos.module';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { DevengosService } from './devengos.service';
import { DevengosController, ResultadoController } from './fase56.controller';
import { ResultadoService } from './resultado.service';

/** Calidad del resultado y devengos del cierre mensual. */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule, ActivosModule],
  controllers: [ResultadoController, DevengosController],
  providers: [ResultadoService, DevengosService],
})
export class Fase56Module {}
