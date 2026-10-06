import { Controller, Get, Query } from '@nestjs/common';
import { MantCuadroMandoQuery, mantCuadroMandoQuerySchema } from '@erp/shared';
import { Roles } from '../../../auth/roles';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { MantIndicadoresService } from './mant-indicadores.service';

/** Módulo 5/5 — rentabilidad e indicadores. Información económica: solo dirección y administración. */
@Controller('mantenimiento/indicadores')
export class MantIndicadoresController {
  constructor(private readonly service: MantIndicadoresService) {}

  @Get()
  @Roles('admin', 'gerente', 'administracion')
  cuadroMando(
    @Query(new ZodValidationPipe(mantCuadroMandoQuerySchema))
    query: MantCuadroMandoQuery,
  ) {
    return this.service.cuadroMando(query);
  }
}
