import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { Fase70Controller } from './fase70.controller';
import { ReclamacionesSchedulerService } from './reclamaciones-scheduler.service';
import { RiesgoClientesService } from './riesgo-clientes.service';

/** Fase 70: riesgo de crédito de clientes y gestión del cobro. */
@Module({
  imports: [DbModule, AuditModule],
  controllers: [Fase70Controller],
  providers: [RiesgoClientesService, ReclamacionesSchedulerService],
  exports: [RiesgoClientesService],
})
export class Fase70Module {}
