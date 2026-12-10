import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DevengoInteresesPolizasModule } from '../devengo-intereses-polizas/devengo-intereses-polizas.module';
import { GrcModule } from '../grc/grc.module';
import { BancaController } from './banca.controller';
import { CreditoService } from './credito.service';
import { CumplimientoPagosController } from './cumplimiento-pagos.controller';
import { CumplimientoPagosService } from './cumplimiento-pagos.service';
import { LiquidezService } from './liquidez.service';
import { PropuestasPagoController } from './propuestas-pago.controller';
import { PropuestasPagoService } from './propuestas-pago.service';
import { RemesasService } from './remesas.service';
import { TesoreriaObraController } from './tesoreria-obra.controller';
import { TesoreriaObraService } from './tesoreria-obra.service';

/**
 * Bank Accounting: remesas SEPA XML y previsión de liquidez (fase 5);
 * pain.002, pólizas de crédito y escenarios de liquidez (Fase 15);
 * aprobación multinivel de las remesas de transferencias (Fase 17);
 * tesorería por obra, remesas de obra y Norma 43 exacta (Fase 36);
 * propuestas de pago a proveedores por obra y bloqueos de pago (Opción 1);
 * bloqueo automático de pagos por documentación PRL/CAE caducada (Opción 1).
 */
@Module({
  imports: [
    ContabilidadModule,
    GrcModule,
    AprobacionesModule,
    DevengoInteresesPolizasModule,
  ],
  controllers: [
    BancaController,
    TesoreriaObraController,
    PropuestasPagoController,
    CumplimientoPagosController,
  ],
  providers: [
    RemesasService,
    LiquidezService,
    CreditoService,
    TesoreriaObraService,
    PropuestasPagoService,
    CumplimientoPagosService,
  ],
})
export class BancaModule {}
