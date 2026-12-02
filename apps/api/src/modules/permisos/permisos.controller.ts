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
  PermisoCreateInput,
  PermisoStatus,
  PermisoUpdateInput,
  permisoCreateSchema,
  permisoUpdateSchema,
} from '@erp/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { PermisosService } from './permisos.service';

@Controller('permisos')
export class PermisosController {
  constructor(private readonly service: PermisosService) {}

  /** Lista permisos, opcionalmente filtrados por obra y/o estado. */
  @Get()
  list(
    @Query('projectId') projectId?: string,
    @Query('status') status?: PermisoStatus,
  ) {
    return this.service.list(projectId, status);
  }

  /** Permisos concedidos vencidos o próximos a caducar. */
  @Get('alertas')
  alertas(@Query('projectId') projectId?: string) {
    return this.service.alertas(projectId);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  /** Fase 21: el jefe de obra tramita los permisos de sus obras; borrar es de dirección. */
  @Post()
  @Roles('admin', 'gerente', 'administracion', 'obra')
  @Idempotente()
  create(
    @Body(new ZodValidationPipe(permisoCreateSchema))
    body: PermisoCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(permisoUpdateSchema))
    body: PermisoUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.update(id, body, version);
  }

  @Delete(':id')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.remove(id, version);
  }
}
