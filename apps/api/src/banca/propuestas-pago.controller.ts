import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  bloqueoPagoCreateSchema,
  bloqueoPagoLevantarSchema,
  propuestaPagoAnularSchema,
  propuestaPagoCreateSchema,
  propuestaPagoRevisarSchema,
  propuestasPagoQuerySchema,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PropuestasPagoService } from './propuestas-pago.service';

const filtroBloqueos = z.object({
  contactId: z.string().uuid().optional(),
  estado: z.enum(['activo', 'levantado']).optional(),
});

/**
 * Opción 1 — Propuestas de pago a proveedores por obra y bloqueos de pago.
 * Lectura para administración y lector; generar, revisar, aprobar (con
 * segregación: no aprueba quien genera), remesar, anular y bloquear son
 * operaciones financieras (admin, gerente, administración).
 */
@Controller('propuestas-pago')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class PropuestasPagoController {
  constructor(private readonly service: PropuestasPagoService) {}

  @Get('bloqueos')
  bloqueos(
    @Query(new ZodValidationPipe(filtroBloqueos))
    q: z.output<typeof filtroBloqueos>,
  ) {
    return this.service.bloqueos(q);
  }

  @Post('bloqueos')
  @Roles(...ROLES_ADMINISTRACION)
  crearBloqueo(
    @Body(new ZodValidationPipe(bloqueoPagoCreateSchema))
    body: z.output<typeof bloqueoPagoCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearBloqueo(body, clave);
  }

  @Post('bloqueos/:id/levantar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  levantarBloqueo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(bloqueoPagoLevantarSchema))
    body: z.output<typeof bloqueoPagoLevantarSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.levantarBloqueo(id, body.motivo, version, clave);
  }

  @Get()
  propuestas(
    @Query(new ZodValidationPipe(propuestasPagoQuerySchema))
    q: z.output<typeof propuestasPagoQuerySchema>,
  ) {
    return this.service.propuestas(q);
  }

  @Get(':id')
  propuesta(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.propuesta(id);
  }

  @Post()
  @Roles(...ROLES_ADMINISTRACION)
  generar(
    @Body(new ZodValidationPipe(propuestaPagoCreateSchema))
    body: z.output<typeof propuestaPagoCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.generar(body, clave);
  }

  @Post(':id/revisar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  revisar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(propuestaPagoRevisarSchema))
    body: z.output<typeof propuestaPagoRevisarSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.revisar(id, body.cambios, version, clave);
  }

  @Post(':id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }

  @Post(':id/remesar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  remesar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.remesar(id, version, clave);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(propuestaPagoAnularSchema))
    body: z.output<typeof propuestaPagoAnularSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, body.motivo, version, clave);
  }
}
