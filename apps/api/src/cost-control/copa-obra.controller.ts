import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';
import {
  periodoAnaliticaSchema,
  type PeriodoAnaliticaInput,
  ROLES_INTERNOS,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CopaObraService } from './copa-obra.service';

/**
 * Opción 2 · Tramo 3 — CO-PA ejecutivo por obra y consolidado. Lectura:
 * admin, gerente, administración, lector y jefe de obra (solo sus obras).
 * Cierre ejecutivo del mes: admin, gerente y administración.
 */
@Controller('control-presupuestario/copa')
@Roles(...ROLES_INTERNOS)
export class CopaObraController {
  constructor(private readonly service: CopaObraService) {}

  @Get()
  consultar(
    @Query(new ZodValidationPipe(periodoAnaliticaSchema))
    q: PeriodoAnaliticaInput,
  ) {
    return this.service.consultar(q);
  }

  @Get('cierres')
  cierres(
    @Query(new ZodValidationPipe(periodoAnaliticaSchema))
    q: PeriodoAnaliticaInput,
  ) {
    return this.service.cierres(q);
  }

  @Post('cierres')
  @Roles(...ROLES_ADMINISTRACION)
  cerrar(
    @Body(new ZodValidationPipe(periodoAnaliticaSchema))
    body: PeriodoAnaliticaInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.cerrar(body, clave);
  }
}
