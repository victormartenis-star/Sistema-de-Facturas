import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ejecucionLiquidacionAutoSchema,
  reglaLiquidacionAutoCreateSchema,
  reglaLiquidacionAutoUpdateSchema,
  type EjecucionLiquidacionAutoInput,
  type ReglaLiquidacionAutoCreateInput,
  type ReglaLiquidacionAutoUpdateInput,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LiquidacionAutomaticaService } from './liquidacion-automatica.service';

/**
 * Cobros y pagos automatizados (Fase 28). Segregación: las reglas son de
 * admin y gerente; simular y ejecutar, también de administración (tesorería).
 * El rol obra no ve ni ejecuta nada de aquí.
 */
@Controller('treasury/liquidacion-automatica')
@Roles(...ROLES_ADMINISTRACION)
export class LiquidacionAutomaticaController {
  constructor(private readonly service: LiquidacionAutomaticaService) {}

  @Get('reglas')
  listReglas() {
    return this.service.listReglas();
  }

  @Post('reglas')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearRegla(
    @Body(new ZodValidationPipe(reglaLiquidacionAutoCreateSchema))
    body: ReglaLiquidacionAutoCreateInput,
  ) {
    return this.service.crearRegla(body);
  }

  @Patch('reglas/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarRegla(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reglaLiquidacionAutoUpdateSchema))
    body: ReglaLiquidacionAutoUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.actualizarRegla(id, body, version);
  }

  /** Qué liquidaría la regla en esa fecha (sin efectos). */
  @Get('reglas/:id/simulacion')
  simular(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ejecucionLiquidacionAutoSchema))
    q: EjecucionLiquidacionAutoInput,
  ) {
    return this.service.simular(id, q);
  }

  @Post('reglas/:id/ejecutar')
  @Idempotente()
  @HttpCode(201)
  ejecutar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ejecucionLiquidacionAutoSchema))
    body: EjecucionLiquidacionAutoInput,
    @VersionEsperada() version?: number,
  ) {
    return this.service.ejecutar(id, body, version);
  }

  @Get('ejecuciones')
  listEjecuciones(
    @Query('reglaId', new ParseUUIDPipe({ optional: true })) reglaId?: string,
  ) {
    return this.service.listEjecuciones(reglaId);
  }

  @Get('ejecuciones/:id')
  getEjecucion(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getEjecucion(id);
  }
}
