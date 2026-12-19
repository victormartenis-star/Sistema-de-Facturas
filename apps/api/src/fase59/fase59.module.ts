import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { CalidadActivosService } from './calidad-activos.service';
import { CalidadActivosController } from './fase59.controller';

/** Calidad de activos: deterioros, dudoso cobro y retenciones de obra (Fase 59). */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [CalidadActivosController],
  providers: [CalidadActivosService],
})
export class Fase59Module {}
