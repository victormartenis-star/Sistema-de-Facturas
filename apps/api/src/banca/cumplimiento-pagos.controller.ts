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
  bloqueosCumplimientoQuerySchema,
  evaluacionCumplimientoQuerySchema,
  sincronizarCumplimientoSchema,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CumplimientoPagosService } from './cumplimiento-pagos.service';

/**
 * Opción 1 — Bloqueo automático de pagos por documentación PRL/CAE caducada.
 * Lectura para administración y lector; sincronizar y revisar son
 * operaciones financieras (admin, gerente, administración). El rol `obra`
 * no entra.
 */
@Controller('cumplimiento-pagos')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class CumplimientoPagosController {
  constructor(private readonly service: CumplimientoPagosService) {}

  @Get('bloqueos')
  bloqueos(
    @Query(new ZodValidationPipe(bloqueosCumplimientoQuerySchema))
    q: z.output<typeof bloqueosCumplimientoQuerySchema>,
  ) {
    return this.service.bloqueos(q);
  }

  @Get('evaluacion')
  evaluacion(
    @Query(new ZodValidationPipe(evaluacionCumplimientoQuerySchema))
    q: z.output<typeof evaluacionCumplimientoQuerySchema>,
  ) {
    return this.service.evaluacion(q.contactId);
  }

  @Post('sincronizar')
  @Roles(...ROLES_ADMINISTRACION)
  sincronizar(
    @Body(new ZodValidationPipe(sincronizarCumplimientoSchema))
    body: z.output<typeof sincronizarCumplimientoSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.sincronizar(body, clave);
  }

  @Post('bloqueos/:id/revisar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  revisar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.revisar(id, version, clave);
  }
}
