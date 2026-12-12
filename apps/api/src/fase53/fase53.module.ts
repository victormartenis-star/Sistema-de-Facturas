import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { Fase53Controller } from './fase53.controller';
import { Fase53Service } from './fase53.service';

@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [Fase53Controller],
  providers: [Fase53Service],
})
export class Fase53Module {}
