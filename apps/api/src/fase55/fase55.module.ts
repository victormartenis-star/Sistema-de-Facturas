import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import {
  LiquidezFinancieraController,
  ProntoPagoController,
} from './fase55.controller';
import { GestionLiquidezService } from './gestion.service';
import { InformesLiquidezService } from './informes.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [LiquidezFinancieraController, ProntoPagoController],
  providers: [InformesLiquidezService, GestionLiquidezService],
})
export class Fase55Module {}
