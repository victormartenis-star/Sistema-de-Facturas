import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { Fase65Module } from '../fase65/fase65.module';
import { Fase68Module } from '../fase68/fase68.module';
import { PlanFinancieroController } from './fase69.controller';
import { PlanFinancieroService } from './plan-financiero.service';

/** Plan financiero integrado a 12–36 meses (Fase 69). */
@Module({
  imports: [DbModule, AuditModule, Fase65Module, Fase68Module],
  controllers: [PlanFinancieroController],
  providers: [PlanFinancieroService],
})
export class Fase69Module {}
