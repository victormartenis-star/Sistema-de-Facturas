import { Controller, Get, Query } from '@nestjs/common';
import {
  comparativaYoYQuerySchema,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  type ComparativaYoYQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AnalisisFinancieroService } from './analisis-financiero.service';

@Controller('analisis-financiero')
export class AnalisisFinancieroController {
  constructor(private readonly servicio: AnalisisFinancieroService) {}

  @Get('yoy')
  @Roles(...ROLES_INTERNOS)
  yoy(
    @Query(new ZodValidationPipe(comparativaYoYQuerySchema))
    q: ComparativaYoYQuery,
  ) {
    return this.servicio.comparar(q, 'yoy');
  }

  @Get('pyg')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  pyg(
    @Query(new ZodValidationPipe(comparativaYoYQuerySchema))
    q: ComparativaYoYQuery,
  ) {
    return this.servicio.comparar(q, 'pyg');
  }
}
