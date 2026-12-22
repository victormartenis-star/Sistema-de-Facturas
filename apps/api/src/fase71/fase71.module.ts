import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { BancosService } from './bancos.service';
import { CovenantsService } from './covenants.service';
import { Fase71Controller } from './fase71.controller';

/** Fase 71: financiación bancaria, pool bancario y covenants. */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [Fase71Controller],
  providers: [BancosService, CovenantsService],
})
export class Fase71Module {}
