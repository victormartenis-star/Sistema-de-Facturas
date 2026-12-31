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
  periodificacionAnularSchema,
  reaperturaPeriodoSchema,
  type PeriodificacionAnularInput,
  type ReaperturaPeriodoInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CierreMensualService } from './cierre-mensual.service';

/**
 * Opción 2 · Cierre mensual asistido. Lectura: admin, gerente,
 * administración y lector. Preparar, recalcular y anular periodificaciones:
 * admin, gerente y administración. Aprobar (contabiliza) y reabrir el mes:
 * admin y gerente, con segregación de funciones.
 */
@Controller('cierre-mensual')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class CierreMensualController {
  constructor(private readonly service: CierreMensualService) {}

  @Get('periodificaciones/:id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Post('periodificaciones/:id/recalcular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  recalcular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.recalcular(id, version, clave);
  }

  @Post('periodificaciones/:id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }

  @Post('periodificaciones/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(periodificacionAnularSchema))
    body: PeriodificacionAnularInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, body.motivo, version, clave);
  }

  /** Propuesta en vivo: albaranes devengados sin factura y desviación. */
  @Get(':ejercicio/:mes/periodificacion/propuesta')
  propuesta(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.propuesta(ejercicio, mes);
  }

  @Get(':ejercicio/:mes/periodificaciones')
  listar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.listar(ejercicio, mes);
  }

  @Post(':ejercicio/:mes/periodificacion')
  @Roles(...ROLES_ADMINISTRACION)
  preparar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.preparar(ejercicio, mes, clave);
  }

  @Get(':ejercicio/:mes/reaperturas')
  reaperturas(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.reaperturas(ejercicio, mes);
  }

  @Post(':ejercicio/:mes/reabrir')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  reabrir(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Body(new ZodValidationPipe(reaperturaPeriodoSchema))
    body: ReaperturaPeriodoInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.reabrir(ejercicio, mes, body.motivo, version, clave);
  }
}
