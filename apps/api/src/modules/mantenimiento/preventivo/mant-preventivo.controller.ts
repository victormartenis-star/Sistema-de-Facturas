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
  MantGenerarOrdenesInput,
  MantPlanReglamentarioInput,
  MantTareaCreateInput,
  MantTareaUpdateInput,
  mantGenerarOrdenesSchema,
  mantPlanReglamentarioSchema,
  mantTareaCreateSchema,
  mantTareaUpdateSchema,
} from '@erp/shared';
import { Roles } from '../../../auth/roles';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { MantPreventivoService } from './mant-preventivo.service';

/** Módulo 4/5 — plan preventivo y revisiones reglamentarias. */
@Controller('mantenimiento/preventivo')
export class MantPreventivoController {
  constructor(private readonly service: MantPreventivoService) {}

  @Get('tareas')
  list(
    @Query('edificioId') edificioId?: string,
    @Query('vencimiento') vencimiento?: string,
    @Query('tipo') tipo?: string,
  ) {
    return this.service.list({ edificioId, vencimiento, tipo });
  }

  @Get('vencimientos')
  vencimientos(@Query('dias') dias?: string) {
    const n = Number(dias ?? 30);
    return this.service.vencimientos(
      Number.isFinite(n) ? Math.min(Math.max(n, 0), 365) : 30,
    );
  }

  @Get('calendario')
  calendario(
    @Query('desde') desde: string,
    @Query('hasta') hasta: string,
    @Query('edificioId') edificioId?: string,
  ) {
    return this.service.calendario(desde, hasta, edificioId);
  }

  @Get('tareas/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post('tareas')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  create(
    @Body(new ZodValidationPipe(mantTareaCreateSchema))
    body: MantTareaCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch('tareas/:id')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantTareaUpdateSchema))
    body: MantTareaUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Delete('tareas/:id')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  @Post('edificios/:edificioId/plan-reglamentario')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  planReglamentario(
    @Param('edificioId', ParseUUIDPipe) edificioId: string,
    @Body(new ZodValidationPipe(mantPlanReglamentarioSchema))
    body: MantPlanReglamentarioInput,
  ) {
    return this.service.planReglamentario(edificioId, body);
  }

  @Post('generar-ordenes')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  generarOrdenes(
    @Body(new ZodValidationPipe(mantGenerarOrdenesSchema))
    body: MantGenerarOrdenesInput,
  ) {
    return this.service.generarOrdenes(body);
  }
}
