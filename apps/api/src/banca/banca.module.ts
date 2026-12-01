import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { GrcModule } from '../grc/grc.module';
import { BancaController } from './banca.controller';
import { CreditoService } from './credito.service';
import { LiquidezService } from './liquidez.service';
import { RemesasService } from './remesas.service';

/**
 * Bank Accounting: remesas SEPA XML y previsión de liquidez (fase 5);
 * pain.002, pólizas de crédito y escenarios de liquidez (Fase 15);
 * aprobación multinivel de las remesas de transferencias (Fase 17).
 */
@Module({
  imports: [ContabilidadModule, GrcModule, AprobacionesModule],
  controllers: [BancaController],
  providers: [RemesasService, LiquidezService, CreditoService],
})
export class BancaModule {}
