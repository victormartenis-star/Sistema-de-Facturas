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
  confirmarImportacionSchema,
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  mapeoCuentaSchema,
  periodo629Schema,
  plantillaPgc53Schema,
  ROLES_ADMINISTRACION,
  ROLES_LECTURA_ADMINISTRACION,
  type CuentaAtributos53Input,
  type ImportacionHistoricaInput,
  type MapeoCuentaInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Fase53Service } from './fase53.service';

@Controller('contabilidad')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase53Controller {
  constructor(private readonly service: Fase53Service) {}

  @Get('pgc')
  catalogo() {
    return this.service.catalogo();
  }

  @Get('pgc/629')
  desglose(
    @Query(new ZodValidationPipe(periodo629Schema))
    periodo: {
      ejercicio: number;
      mes: number;
    },
  ) {
    return this.service.desglose629(periodo.ejercicio, periodo.mes);
  }

  @Get('pgc/cuentas/:id/historial')
  historial(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.historial(id);
  }

  @Post('pgc/inicializar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  inicializar(
    @Body(new ZodValidationPipe(plantillaPgc53Schema))
    body: { plantilla: 'normal' | 'pymes' },
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.inicializar(body.plantilla, clave);
  }

  @Patch('pgc/cuentas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  atributos(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cuentaAtributos53Schema))
    body: CuentaAtributos53Input,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.atributos(id, body, version, clave);
  }

  @Get('mapeos')
  @Roles(...ROLES_ADMINISTRACION)
  mapeos() {
    return this.service.mapeos();
  }

  @Post('mapeos')
  @Roles(...ROLES_ADMINISTRACION)
  crearMapeo(
    @Body(new ZodValidationPipe(mapeoCuentaSchema)) body: MapeoCuentaInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.crearMapeo(body, clave);
  }

  @Put('mapeos/:id')
  @Roles(...ROLES_ADMINISTRACION)
  actualizarMapeo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mapeoCuentaSchema)) body: MapeoCuentaInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.actualizarMapeo(id, body, version, clave);
  }

  @Get('importaciones')
  @Roles(...ROLES_ADMINISTRACION)
  importaciones() {
    return this.service.importaciones();
  }

  @Get('importaciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.detalle(id);
  }

  @Post('importaciones')
  @Roles(...ROLES_ADMINISTRACION)
  previsualizar(
    @Body(new ZodValidationPipe(importacionHistoricaSchema))
    body: ImportacionHistoricaInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.previsualizar(body, clave);
  }

  @Post('importaciones/:id/confirmar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  confirmar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(confirmarImportacionSchema))
    body: { huellaRevision?: string },
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.service.confirmar(id, version, clave, body.huellaRevision);
  }

  @Get('importaciones/:id/conciliacion')
  @Roles(...ROLES_ADMINISTRACION)
  conciliacion(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.conciliacion(id);
  }
}
