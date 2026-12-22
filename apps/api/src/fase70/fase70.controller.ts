import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ESTADOS_LIMITE,
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  ejecutarReclamacionesSchema,
  fechaRiesgoQuerySchema,
  limiteRiesgoSchema,
  previsionCobrosQuerySchema,
  rechazarLimiteSchema,
  reclamacionesQuerySchema,
  riesgoClienteQuerySchema,
  seguroCreditoSchema,
  type EjecutarReclamacionesInput,
  type FechaRiesgoQuery,
  type LimiteRiesgoInput,
  type PrevisionCobrosQuery,
  type RechazarLimiteInput,
  type ReclamacionesQuery,
  type RiesgoClienteQuery,
  type SeguroCreditoInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RiesgoClientesService } from './riesgo-clientes.service';

const uuid = new ParseUUIDPipe();
const fechaQ = new ZodValidationPipe(fechaRiesgoQuerySchema);
const limitesQ = new ZodValidationPipe(
  z.object({ estado: z.enum(ESTADOS_LIMITE).optional() }),
);

/**
 * Riesgo de crédito de clientes y gestión del cobro (Fase 70). Administración
 * propone límites, reclama y registra seguros; decide los límites otra
 * persona aprobadora.
 */
@Controller()
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase70Controller {
  constructor(private readonly s: RiesgoClientesService) {}

  @Get('clientes/riesgo')
  riesgos(@Query(fechaQ) q: FechaRiesgoQuery) {
    return this.s.riesgos(q.fecha);
  }

  @Get('clientes/limites')
  limites(@Query(limitesQ) q: { estado?: string }) {
    return this.s.limites(q.estado);
  }

  @Post('clientes/limites/:id/aprobar')
  @Roles(...ROLES_APROBADOR)
  aprobar(
    @Param('id', uuid) id: string,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobarLimite(id, ifMatch, clave);
  }

  @Post('clientes/limites/:id/rechazar')
  @Roles(...ROLES_APROBADOR)
  rechazar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(rechazarLimiteSchema)) d: RechazarLimiteInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.rechazarLimite(id, d, ifMatch, clave);
  }

  @Get('clientes/:id/riesgo')
  riesgo(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(riesgoClienteQuerySchema))
    q: RiesgoClienteQuery,
  ) {
    return this.s.riesgo(id, q.fecha, q.importe);
  }

  @Put('clientes/:id/limite')
  @Roles(...ROLES_ADMINISTRACION)
  proponerLimite(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(limiteRiesgoSchema)) d: LimiteRiesgoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.proponerLimite(id, d, clave);
  }

  @Post('cobros/reclamaciones/ejecutar')
  @Roles(...ROLES_ADMINISTRACION)
  ejecutar(
    @Body(new ZodValidationPipe(ejecutarReclamacionesSchema))
    d: EjecutarReclamacionesInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.ejecutarReclamaciones(d, clave);
  }

  @Get('cobros/reclamaciones')
  reclamaciones(
    @Query(new ZodValidationPipe(reclamacionesQuerySchema))
    q: ReclamacionesQuery,
  ) {
    return this.s.reclamaciones(q);
  }

  @Get('cobros/prevision')
  prevision(
    @Query(new ZodValidationPipe(previsionCobrosQuerySchema))
    q: PrevisionCobrosQuery,
  ) {
    return this.s.prevision(q);
  }

  @Get('cobros/alertas')
  alertas(@Query(fechaQ) q: FechaRiesgoQuery) {
    return this.s.alertas(q.fecha);
  }

  @Get('cobros/seguros-credito')
  seguros(@Query(fechaQ) q: FechaRiesgoQuery) {
    return this.s.seguros(q.fecha);
  }

  @Post('cobros/seguros-credito')
  @Roles(...ROLES_ADMINISTRACION)
  registrarSeguro(
    @Body(new ZodValidationPipe(seguroCreditoSchema)) d: SeguroCreditoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.registrarSeguro(d, clave);
  }
}
