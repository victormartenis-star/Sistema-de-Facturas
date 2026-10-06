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
  MantContratoCreateInput,
  MantContratoUpdateInput,
  MantCuotaEstadoInput,
  MantGenerarCuotasInput,
  MantRevisionIpcInput,
  mantContratoCreateSchema,
  mantContratoUpdateSchema,
  mantCuotaEstadoSchema,
  mantGenerarCuotasSchema,
  mantRevisionIpcSchema,
} from '@erp/shared';
import { Roles } from '../../../auth/roles';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { MantContratosService } from './mant-contratos.service';

/** Módulo 2/5 — contratos y facturación recurrente. Solo dirección y administración. */
@Controller('mantenimiento')
export class MantContratosController {
  constructor(private readonly service: MantContratosService) {}

  @Get('contratos')
  list(
    @Query('edificioId') edificioId?: string,
    @Query('estado') estado?: string,
  ) {
    return this.service.list({ edificioId, estado });
  }

  @Get('contratos/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post('contratos')
  @Roles('admin', 'gerente', 'administracion')
  create(
    @Body(new ZodValidationPipe(mantContratoCreateSchema))
    body: MantContratoCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch('contratos/:id')
  @Roles('admin', 'gerente', 'administracion')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantContratoUpdateSchema))
    body: MantContratoUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Delete('contratos/:id')
  @Roles('admin', 'gerente')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  @Post('contratos/:id/revision-ipc')
  @Roles('admin', 'gerente', 'administracion')
  revisionIpc(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantRevisionIpcSchema))
    body: MantRevisionIpcInput,
  ) {
    return this.service.revisionIpc(id, body);
  }

  /* ────────────────────── cuotas ────────────────────── */

  @Get('cuotas')
  @Roles('admin', 'gerente', 'administracion')
  listCuotas(
    @Query('contratoId') contratoId?: string,
    @Query('periodo') periodo?: string,
    @Query('estado') estado?: string,
  ) {
    return this.service.listCuotas({ contratoId, periodo, estado });
  }

  @Post('cuotas/generar')
  @Roles('admin', 'gerente', 'administracion')
  generar(
    @Body(new ZodValidationPipe(mantGenerarCuotasSchema))
    body: MantGenerarCuotasInput,
  ) {
    return this.service.generarCuotas(body);
  }

  @Patch('cuotas/:id/estado')
  @Roles('admin', 'gerente', 'administracion')
  updateCuotaEstado(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantCuotaEstadoSchema))
    body: MantCuotaEstadoInput,
  ) {
    return this.service.updateCuotaEstado(id, body);
  }
}
