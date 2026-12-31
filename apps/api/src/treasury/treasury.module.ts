import { Module } from '@nestjs/common';
import { ComplianceModule } from '../compliance/compliance.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { GrcModule } from '../grc/grc.module';
import { LiquidacionAutomaticaController } from './liquidacion-automatica.controller';
import { LiquidacionAutomaticaService } from './liquidacion-automatica.service';
import { TreasuryController } from './treasury.controller';
import { TreasuryService } from './treasury.service';

@Module({
  imports: [ComplianceModule, GrcModule, ContabilidadModule],
  controllers: [TreasuryController, LiquidacionAutomaticaController],
  providers: [TreasuryService, LiquidacionAutomaticaService],
  exports: [TreasuryService],
})
export class TreasuryModule {}
