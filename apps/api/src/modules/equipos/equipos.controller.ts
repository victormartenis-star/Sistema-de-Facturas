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
  EquipoCreateInput,
  EquipoUpdateInput,
  MantenimientoCreateInput,
  MantenimientoUpdateInput,
  equipoCreateSchema,
  equipoUpdateSchema,
  mantenimientoCreateSchema,
  mantenimientoUpdateSchema,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { Roles } from '../../auth/roles';
import { EquiposService } from './equipos.service';

@Controller('equipos')
export class EquiposController {
  constructor(private readonly service: EquiposService) {}

  @Get()
  list(
    @Query('estado') estado?: string,
    @Query('ownership') ownership?: string,
  ) {
    return this.service.list({ estado, ownership });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post()
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  create(
    @Body(new ZodValidationPipe(equipoCreateSchema)) body: EquipoCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(equipoUpdateSchema)) body: EquipoUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Delete(':id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  @Get(':id/mantenimientos')
  listMantenimientos(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.listMantenimientos(id);
  }

  @Post('mantenimientos')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  createMantenimiento(
    @Body(new ZodValidationPipe(mantenimientoCreateSchema))
    body: MantenimientoCreateInput,
  ) {
    return this.service.createMantenimiento(body);
  }

  @Patch('mantenimientos/:id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  updateMantenimiento(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(mantenimientoUpdateSchema))
    body: MantenimientoUpdateInput,
  ) {
    return this.service.updateMantenimiento(id, body);
  }

  @Delete('mantenimientos/:id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  @HttpCode(204)
  async removeMantenimiento(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.removeMantenimiento(id);
  }
}
