import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  controlPreventivoPlanSchema,
  planCosteComparacionQuerySchema,
  planCosteCreateSchema,
  planCosteLineasSchema,
  planCosteListQuerySchema,
  planCosteSeguimientoQuerySchema,
  reglaControlPlanCreateSchema,
  reglaControlPlanUpdateSchema,
  ROLES_DIRECCION,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_OBRA,
  type ControlPreventivoPlanInput,
  type PlanCosteCreateInput,
  type PlanCosteLineasInput,
  type PlanCosteListQuery,
  type PlanCosteSeguimientoQuery,
  type ReglaControlPlanCreateInput,
  type ReglaControlPlanUpdateInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PlanCostesService } from './plan-costes.service';

/**
 * Opción 4 · Fase 41 — Plan de costes por centro y clase con control
 * preventivo. Lectura: roles internos (el rol `obra` solo ve los centros de
 * sus obras). Planes y reglas (crear, líneas, aprobar): dirección (admin,
 * gerente). Control preventivo (consulta): roles de obra. El exceso que
 * bloquea lo autoriza un rol de `ROLES_APROBADOR` al registrar el pedido.
 */
@Controller('planes-coste')
@Roles(...ROLES_INTERNOS)
export class PlanCostesController {
  constructor(private readonly service: PlanCostesService) {}

  @Get()
  listar(
    @Query(new ZodValidationPipe(planCosteListQuerySchema))
    q: PlanCosteListQuery,
  ) {
    return this.service.listar(q);
  }

  @Post()
  @Roles(...ROLES_DIRECCION)
  crear(
    @Body(new ZodValidationPipe(planCosteCreateSchema))
    body: PlanCosteCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crear(body, clave);
  }

  @Get('reglas')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  listarReglas() {
    return this.service.listarReglas();
  }

  @Post('reglas')
  @Roles(...ROLES_DIRECCION)
  crearRegla(
    @Body(new ZodValidationPipe(reglaControlPlanCreateSchema))
    body: ReglaControlPlanCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearRegla(body, clave);
  }

  @Patch('reglas/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarRegla(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reglaControlPlanUpdateSchema))
    body: ReglaControlPlanUpdateInput,
    @Headers('if-match') version: string | undefined,
  ) {
    return this.service.actualizarRegla(id, body, version);
  }

  @Post('control-preventivo')
  @HttpCode(200)
  @Roles(...ROLES_OBRA)
  controlPreventivo(
    @Body(new ZodValidationPipe(controlPreventivoPlanSchema))
    body: ControlPreventivoPlanInput,
  ) {
    return this.service.controlPreventivo(body);
  }

  @Get(':id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Get(':id/seguimiento')
  seguimiento(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(planCosteSeguimientoQuerySchema))
    q: PlanCosteSeguimientoQuery,
  ) {
    return this.service.seguimiento(id, q);
  }

  @Get(':id/comparar')
  comparar(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(planCosteComparacionQuerySchema))
    q: { con: string },
  ) {
    return this.service.comparar(id, q.con);
  }

  @Put(':id/lineas')
  @Roles(...ROLES_DIRECCION)
  reemplazarLineas(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(planCosteLineasSchema))
    body: PlanCosteLineasInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.reemplazarLineas(id, body, version, clave);
  }

  @Post(':id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }
}
