import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../../contabilidad/contabilidad.module';
import { LaboralModule } from '../laboral/laboral.module';
import { PartesDiariosController } from './partes-diarios.controller';
import { PartesDiariosService } from './partes-diarios.service';

@Module({
  imports: [ContabilidadModule, LaboralModule],
  controllers: [PartesDiariosController],
  providers: [PartesDiariosService],
  exports: [PartesDiariosService],
})
export class PartesDiariosModule {}
