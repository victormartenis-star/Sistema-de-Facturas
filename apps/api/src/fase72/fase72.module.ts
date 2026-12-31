import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { GrcModule } from '../grc/grc.module';
import { Fase72Controller } from './fase72.controller';
import { RiesgosService } from './riesgos.service';
import { SegurosService } from './seguros.service';

/** Fase 72: riesgos, controles, seguros y continuidad. */
@Module({
  imports: [DbModule, AuditModule, GrcModule],
  controllers: [Fase72Controller],
  providers: [RiesgosService, SegurosService],
})
export class Fase72Module {}
