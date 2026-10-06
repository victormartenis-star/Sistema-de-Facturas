import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  MantEdificioCreateInput,
  MantEdificioUpdateInput,
  MantInstalacionCreateInput,
  MantInstalacionUpdateInput,
  mantEdificioCreateSchema,
  mantEdificioUpdateSchema,
  mantInstalacionCreateSchema,
  mantInstalacionUpdateSchema,
} from '@erp/shared';
import { Roles } from '../../../auth/roles';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { MantEdificiosService } from './mant-edificios.service';

/** Módulo 1/5 — edificios y cartera. Alta y baja comercial: dirección y administración. */
@Controller('mantenimiento')
export class MantEdificiosController {
  constructor(private readonly service: MantEdificiosService) {}

  @Get('edificios')
  list(
    @Query('estadoComercial') estadoComercial?: string,
    @Query('origen') origen?: string,
  ) {
    return this.service.list({ estadoComercial, origen });
  }

  @Get('edificios/obras-sin-ficha')
  obrasSinFicha() {
    return this.service.obrasSinFicha();
  }

  @Get('edificios/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post('edificios')
  @Roles('admin', 'gerente', 'administracion')
  create(
    @Body(new ZodValidationPipe(mantEdificioCreateSchema))
    body: MantEdificioCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch('edificios/:id')
  @Roles('admin', 'gerente', 'administracion')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantEdificioUpdateSchema))
    body: MantEdificioUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Delete('edificios/:id')
  @Roles('admin', 'gerente')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  /* ────────────────────── instalaciones ────────────────────── */

  @Get('edificios/:id/instalaciones')
  listInstalaciones(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.listInstalaciones(id);
  }

  @Post('instalaciones')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  createInstalacion(
    @Body(new ZodValidationPipe(mantInstalacionCreateSchema))
    body: MantInstalacionCreateInput,
  ) {
    return this.service.createInstalacion(body);
  }

  @Patch('instalaciones/:id')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  updateInstalacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantInstalacionUpdateSchema))
    body: MantInstalacionUpdateInput,
  ) {
    return this.service.updateInstalacion(id, body);
  }

  @Delete('instalaciones/:id')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  async removeInstalacion(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.removeInstalacion(id);
  }
}
