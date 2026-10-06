import { Module } from '@nestjs/common';
import { MantContratosModule } from './contratos/mant-contratos.module';
import { MantEdificiosModule } from './edificios/mant-edificios.module';
import { MantIndicadoresModule } from './indicadores/mant-indicadores.module';
import { MantOrdenesModule } from './ordenes/mant-ordenes.module';
import { MantPreventivoModule } from './preventivo/mant-preventivo.module';

/**
 * División de mantenimiento integral de edificios: los cinco módulos del
 * plan de empresa, todos bajo `/mantenimiento`.
 */
@Module({
  imports: [
    MantEdificiosModule,
    MantContratosModule,
    MantOrdenesModule,
    MantPreventivoModule,
    MantIndicadoresModule,
  ],
})
export class MantenimientoModule {}
