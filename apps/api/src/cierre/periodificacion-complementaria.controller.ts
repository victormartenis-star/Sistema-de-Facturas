import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  complementariaAnularSchema,
  complementariaCreateSchema,
  type ComplementariaAnularInput,
  type ComplementariaCreateInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PeriodificacionComplementariaService } from './periodificacion-complementaria.service';

/**
 * Opción 2 · Tramo 3 — Periodificación complementaria (obra ejecutada no
 * certificada y servicios de subcontrata sin factura). Lectura: admin,
 * gerente, administración y lector. Preparar y anular: admin, gerente y
 * administración. Aprobar (contabiliza con reversión el día 1): admin y
 * gerente, distinto de quien la preparó.
 */
@Controller('cierre-mensual')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class PeriodificacionComplementariaController {
  constructor(private readonly service: PeriodificacionComplementariaService) {}

  @Get('complementarias/:id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Post('complementarias/:id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }

  @Post('complementarias/:id/recalcular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  recalcular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.recalcular(id, version, clave);
  }

  @Post('complementarias/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(complementariaAnularSchema))
    body: ComplementariaAnularInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, body.motivo, version, clave);
  }

  @Get(':ejercicio/:mes/complementaria/propuesta')
  propuesta(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.propuesta(ejercicio, mes);
  }

  @Get(':ejercicio/:mes/complementarias')
  listar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.listar(ejercicio, mes);
  }

  @Post(':ejercicio/:mes/complementaria')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Body(new ZodValidationPipe(complementariaCreateSchema))
    body: ComplementariaCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crear(ejercicio, mes, body, clave);
  }
}
