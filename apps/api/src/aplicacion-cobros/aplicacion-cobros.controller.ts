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
  ESTADOS_COBRO_RECIBIDO,
  cobroRecibidoCreateSchema,
  cobroRecibidoRevertirSchema,
  propuestaAplicacionQuerySchema,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AplicacionCobrosService } from './aplicacion-cobros.service';

const filtroCobros = z.object({
  estado: z.enum(ESTADOS_COBRO_RECIBIDO).optional(),
  obraId: z.string().uuid().optional(),
});

/**
 * Opción 1 — Aplicación de cobros a vencimientos y facturas por obra.
 * Lectura para administración y lector; registrar, aplicar, revertir y
 * anular son operaciones financieras (admin, gerente, administración).
 */
@Controller('aplicacion-cobros')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class AplicacionCobrosController {
  constructor(private readonly service: AplicacionCobrosService) {}

  @Get()
  cobros(
    @Query(new ZodValidationPipe(filtroCobros))
    q: z.output<typeof filtroCobros>,
  ) {
    return this.service.cobros(q);
  }

  @Get('propuesta')
  propuesta(
    @Query(new ZodValidationPipe(propuestaAplicacionQuerySchema))
    q: z.output<typeof propuestaAplicacionQuerySchema>,
  ) {
    return this.service.propuesta(q);
  }

  @Get(':id')
  cobro(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.cobro(id);
  }

  @Post()
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(cobroRecibidoCreateSchema))
    body: z.output<typeof cobroRecibidoCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crear(body, clave);
  }

  @Post(':id/aplicar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  aplicar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aplicar(id, version, clave);
  }

  @Post(':id/revertir')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  revertir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cobroRecibidoRevertirSchema))
    body: z.output<typeof cobroRecibidoRevertirSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.revertir(id, body.motivo, version, clave);
  }

  @Post(':id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, version, clave);
  }
}
