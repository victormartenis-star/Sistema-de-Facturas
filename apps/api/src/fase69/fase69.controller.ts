import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_LECTURA_ADMINISTRACION,
  comparativaPlanQuerySchema,
  escenarioPlanSchema,
  fuentesPlanQuerySchema,
  planFinancieroSchema,
  planesFinancierosQuerySchema,
  reestimarPlanSchema,
  simularPlanSchema,
  type ComparativaPlanQuery,
  type EscenarioPlanInput,
  type FuentesPlanQuery,
  type PlanFinancieroInput,
  type PlanesFinancierosQuery,
  type ReestimarPlanInput,
  type SimularPlanInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PlanFinancieroService } from './plan-financiero.service';

const vacio = new ZodValidationPipe(z.object({}).strict());
const uuid = new ParseUUIDPipe();

/**
 * Plan financiero (Fase 69). Administración prepara planes, escenarios y
 * reestimaciones y simula decisiones; dirección aprueba el presupuesto.
 */
@Controller('plan-financiero')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class PlanFinancieroController {
  constructor(private readonly s: PlanFinancieroService) {}

  @Get()
  listar(
    @Query(new ZodValidationPipe(planesFinancierosQuerySchema))
    q: PlanesFinancierosQuery,
  ) {
    return this.s.listar(q);
  }

  @Get('fuentes')
  @Roles(...ROLES_ADMINISTRACION)
  fuentes(
    @Query(new ZodValidationPipe(fuentesPlanQuerySchema)) q: FuentesPlanQuery,
  ) {
    return this.s.fuentes(q);
  }

  @Post()
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(planFinancieroSchema)) d: PlanFinancieroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crear(d, clave);
  }

  @Get(':id')
  detalle(@Param('id', uuid) id: string) {
    return this.s.detalle(id);
  }

  @Put(':id')
  @Roles(...ROLES_ADMINISTRACION)
  editar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(planFinancieroSchema)) d: PlanFinancieroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.editar(id, d, ifMatch, clave);
  }

  @Post(':id/escenarios')
  @Roles(...ROLES_ADMINISTRACION)
  escenario(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(escenarioPlanSchema)) d: EscenarioPlanInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.escenario(id, d, clave);
  }

  @Post(':id/aprobar')
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', uuid) id: string,
    @Body(vacio) _d: Record<string, never>,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobar(id, ifMatch, clave);
  }

  @Post(':id/reestimar')
  @Roles(...ROLES_ADMINISTRACION)
  reestimar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reestimarPlanSchema)) d: ReestimarPlanInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.reestimar(id, d, clave);
  }

  /** Solo calcula: no guarda nada. */
  @Post(':id/simular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  simular(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(simularPlanSchema)) d: SimularPlanInput,
  ) {
    return this.s.simular(id, d);
  }

  @Get(':id/comparativa')
  comparativa(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(comparativaPlanQuerySchema))
    q: ComparativaPlanQuery,
  ) {
    return this.s.comparativa(id, q);
  }
}
