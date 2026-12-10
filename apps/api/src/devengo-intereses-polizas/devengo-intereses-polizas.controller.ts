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
  Query,
} from '@nestjs/common';
import {
  devengoInteresesAnularSchema,
  devengoInteresesCreateSchema,
  previsionInteresesQuerySchema,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_LECTURA_ADMINISTRACION,
  propuestaDevengoInteresesQuerySchema,
  type BaseDevengoIntereses,
  type DevengoInteresesAnularInput,
  type DevengoInteresesCreateInput,
  type PrevisionInteresesQuery,
  type PropuestaDevengoInteresesQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DevengoInteresesPolizasService } from './devengo-intereses-polizas.service';

/**
 * Opción 3 · Fase 38.1 — Intereses de pólizas de crédito: devengo al cierre y
 * previsión. Lectura: admin, gerente, administración y lector. Preparar,
 * recalcular y anular: admin, gerente y administración. Aprobar (contabiliza
 * con reversión el día 1): admin y gerente, distinto de quien lo preparó.
 * Sin perímetro de obra: el rol `obra` no accede.
 */
@Controller('devengo-intereses-polizas')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class DevengoInteresesPolizasController {
  constructor(private readonly service: DevengoInteresesPolizasService) {}

  @Get('prevision')
  prevision(
    @Query(new ZodValidationPipe(previsionInteresesQuerySchema))
    q: PrevisionInteresesQuery,
  ) {
    return this.service.prevision(q);
  }

  @Get('periodos/:ejercicio/:mes/propuesta')
  propuesta(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Query(new ZodValidationPipe(propuestaDevengoInteresesQuerySchema))
    q: PropuestaDevengoInteresesQuery,
  ) {
    return this.service.propuesta(
      ejercicio,
      mes,
      q.base as BaseDevengoIntereses | undefined,
    );
  }

  @Get('periodos/:ejercicio/:mes/devengos')
  listar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.listar(ejercicio, mes);
  }

  @Post('periodos/:ejercicio/:mes/devengos')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Body(new ZodValidationPipe(devengoInteresesCreateSchema))
    body: DevengoInteresesCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crear(
      ejercicio,
      mes,
      body.base as BaseDevengoIntereses | undefined,
      clave,
    );
  }

  @Get('devengos/:id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Post('devengos/:id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }

  @Post('devengos/:id/recalcular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  recalcular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.recalcular(id, version, clave);
  }

  @Post('devengos/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(devengoInteresesAnularSchema))
    body: DevengoInteresesAnularInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, body.motivo, version, clave);
  }
}
