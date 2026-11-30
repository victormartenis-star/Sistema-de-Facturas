import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { CierreController } from './cierre.controller';
import { CierreService } from './cierre.service';

/** Financial Close Cockpit: checklist, controles de integridad y cierre. */
@Module({
  imports: [ContabilidadModule],
  controllers: [CierreController],
  providers: [CierreService],
})
export class CierreModule {}
