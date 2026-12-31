import { Controller, Get, Query } from '@nestjs/common';
import {
  comparativaYoYQuerySchema,
  informeAFechaQuerySchema,
  informePeriodoQuerySchema,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  type ComparativaYoYQuery,
  type InformeAFechaQuery,
  type InformePeriodoQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AnalisisFinancieroService } from './analisis-financiero.service';
import { InformesFinancierosService } from './informes-financieros.service';

@Controller('analisis-financiero')
export class AnalisisFinancieroController {
  constructor(
    private readonly servicio: AnalisisFinancieroService,
    private readonly informes: InformesFinancierosService,
  ) {}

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

  @Get('balance')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  balance(
    @Query(new ZodValidationPipe(informeAFechaQuerySchema))
    q: InformeAFechaQuery,
  ) {
    return this.informes.balance(q);
  }

  @Get('patrimonio')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  patrimonio(
    @Query(new ZodValidationPipe(informePeriodoQuerySchema))
    q: InformePeriodoQuery,
  ) {
    return this.informes.patrimonio(q);
  }

  @Get('flujos')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  flujos(
    @Query(new ZodValidationPipe(informePeriodoQuerySchema))
    q: InformePeriodoQuery,
  ) {
    return this.informes.flujos(q);
  }

  @Get('sensibilidad')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  sensibilidad(
    @Query(new ZodValidationPipe(informeAFechaQuerySchema))
    q: InformeAFechaQuery,
  ) {
    return this.informes.sensibilidad(q);
  }
}
