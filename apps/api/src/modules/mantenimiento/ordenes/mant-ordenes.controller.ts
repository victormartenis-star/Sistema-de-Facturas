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
  MantOrdenCreateInput,
  MantOrdenTransicionInput,
  MantOrdenUpdateInput,
  MantOtLineaCreateInput,
  mantOrdenCreateSchema,
  mantOrdenTransicionSchema,
  mantOrdenUpdateSchema,
  mantOtLineaCreateSchema,
} from '@erp/shared';
import { Roles } from '../../../auth/roles';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { MantOrdenesService } from './mant-ordenes.service';

/**
 * Módulo 3/5 — avisos y órdenes de trabajo. Operativa de campo: además de
 * dirección y administración, el rol `obra` (coordinador y técnicos).
 */
@Controller('mantenimiento/ordenes')
export class MantOrdenesController {
  constructor(private readonly service: MantOrdenesService) {}

  @Get()
  list(
    @Query('edificioId') edificioId?: string,
    @Query('contratoId') contratoId?: string,
    @Query('estado') estado?: string,
    @Query('prioridad') prioridad?: string,
    @Query('tecnicoId') tecnicoId?: string,
    @Query('abiertas') abiertas?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.list({
      edificioId,
      contratoId,
      estado,
      prioridad,
      tecnicoId,
      abiertas: abiertas === 'true',
      desde,
      hasta,
    });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post()
  @Roles('admin', 'gerente', 'administracion', 'obra')
  create(
    @Body(new ZodValidationPipe(mantOrdenCreateSchema))
    body: MantOrdenCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantOrdenUpdateSchema))
    body: MantOrdenUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Post(':id/estado')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  transicion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantOrdenTransicionSchema))
    body: MantOrdenTransicionInput,
  ) {
    return this.service.transicion(id, body);
  }

  @Delete(':id')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  @Post(':id/lineas')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  addLinea(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantOtLineaCreateSchema))
    body: MantOtLineaCreateInput,
  ) {
    return this.service.addLinea(id, body);
  }

  @Delete('lineas/:lineaId')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  @HttpCode(204)
  async removeLinea(@Param('lineaId', ParseUUIDPipe) lineaId: string) {
    await this.service.removeLinea(lineaId);
  }
}
