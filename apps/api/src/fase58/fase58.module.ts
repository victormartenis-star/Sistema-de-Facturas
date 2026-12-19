import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { PersonalController } from './fase58.controller';
import { PersonalService } from './personal.service';

/** Personal y productividad: plantilla, nóminas e indicadores (Fase 58). */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [PersonalController],
  providers: [PersonalService],
})
export class Fase58Module {}
