import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { EamModule } from '../eam/eam.module';
import { EquiposLeasingService } from './equipos-leasing.service';
import { Fase42Controller } from './fase42.controller';

/** Equipos: leasing frente a compra, coste total y seguros de flota (Fase 42). */
@Module({
  imports: [DbModule, AuditModule, EamModule],
  controllers: [Fase42Controller],
  providers: [EquiposLeasingService],
})
export class Fase42Module {}
