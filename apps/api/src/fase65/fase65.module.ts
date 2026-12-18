import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { CostControlModule } from '../cost-control/cost-control.module';
import { DbModule } from '../db/db.module';
import { CalculoEconomiaObraService } from './calculo.service';
import { EconomiaObraService } from './economia.service';
import { Fase65Controller } from './fase65.controller';
import { GestionEconomiaObraService } from './gestion.service';

/** Rentabilidad integral por obra, cartera, avisos de riesgo, comité y cierre. */
@Module({
  imports: [DbModule, AuditModule, CostControlModule],
  controllers: [Fase65Controller],
  providers: [
    CalculoEconomiaObraService,
    EconomiaObraService,
    GestionEconomiaObraService,
  ],
  exports: [EconomiaObraService],
})
export class Fase65Module {}
