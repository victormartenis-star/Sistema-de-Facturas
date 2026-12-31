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
  Put,
} from '@nestjs/common';
import {
  monedaRevaloracionSchema,
  periodoRevaloracionSchema,
  revaloracionAnularSchema,
  revaloracionCreateSchema,
  tipoCierreUpsertSchema,
  type RevaloracionAnularInput,
  type TipoCierreUpsertInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RevaloracionDivisasService } from './revaloracion-divisas.service';

const tipoParamsSchema = periodoRevaloracionSchema.merge(
  monedaRevaloracionSchema,
);

/**
 * Opción 3 · Tramo 1 (Fase 38) — Revaloración de saldos en divisa al
 * cierre. Lectura: admin, gerente, administración y lector. Tipos de cierre,
 * preparar, recalcular y anular: admin, gerente y administración. Aprobar
 * (contabiliza con reversión el día 1): admin y gerente, distinto de quien
 * la preparó. Sin perímetro de obra: el rol `obra` no accede.
 */
@Controller('revaloracion-divisas')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class RevaloracionDivisasController {
  constructor(private readonly service: RevaloracionDivisasService) {}

  @Get('periodos/:ejercicio/:mes/tipos')
  tipos(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.tipos(ejercicio, mes);
  }

  @Put('periodos/:ejercicio/:mes/tipos/:moneda')
  @Roles(...ROLES_ADMINISTRACION)
  fijarTipo(
    @Param(new ZodValidationPipe(tipoParamsSchema))
    p: { ejercicio: number; mes: number; moneda: string },
    @Body(new ZodValidationPipe(tipoCierreUpsertSchema))
    body: TipoCierreUpsertInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.fijarTipo(
      p.ejercicio,
      p.mes,
      p.moneda,
      body,
      version,
      clave,
    );
  }

  @Get('periodos/:ejercicio/:mes/propuesta')
  propuesta(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.propuesta(ejercicio, mes);
  }

  @Get('periodos/:ejercicio/:mes/revaloraciones')
  listar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.listar(ejercicio, mes);
  }

  @Post('periodos/:ejercicio/:mes/revaloraciones')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Body(new ZodValidationPipe(revaloracionCreateSchema)) _body: object,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crear(ejercicio, mes, clave);
  }

  @Get('revaloraciones/:id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Post('revaloraciones/:id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobar(id, version, clave);
  }

  @Post('revaloraciones/:id/recalcular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  recalcular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.recalcular(id, version, clave);
  }

  @Post('revaloraciones/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(revaloracionAnularSchema))
    body: RevaloracionAnularInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anular(id, body.motivo, version, clave);
  }
}
