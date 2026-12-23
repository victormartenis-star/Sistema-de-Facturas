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
  IncidenciaPRLCreateInput,
  IncidenciaPRLEstado,
  IncidenciaPRLUpdateInput,
  incidenciaPRLCreateSchema,
  incidenciaPRLUpdateSchema,
  ROLES_OBRA,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { IncidenciasPRLService } from './incidencias-prl.service';

/**
 * Incidencias de seguridad en obra. Fase 21: el jefe de obra las da de alta
 * y las subsana en sus obras (operativa propia); borrarlas queda para admin
 * y gerente, porque elimina la traza de un riesgo detectado.
 */
@Controller('incidencias-prl')
export class IncidenciasPRLController {
  constructor(private readonly service: IncidenciasPRLService) {}

  @Get()
  list(
    @Query('projectId') projectId?: string,
    @Query('estado') estado?: IncidenciaPRLEstado,
  ) {
    return this.service.list(projectId, estado);
  }

  /** Incidencias abiertas o en subsanación cuyo plazo ya venció. */
  @Get('fuera-de-plazo')
  fueraDePlazo(@Query('projectId') projectId?: string) {
    return this.service.fueraDePlazo(projectId);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post()
  @Roles(...ROLES_OBRA)
  @Idempotente()
  create(
    @Body(new ZodValidationPipe(incidenciaPRLCreateSchema))
    body: IncidenciaPRLCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  @Idempotente()
  @Roles(...ROLES_OBRA)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(incidenciaPRLUpdateSchema))
    body: IncidenciaPRLUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.update(id, body, version);
  }

  @Delete(':id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  @HttpCode(204)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.remove(id, version);
  }
}
