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
  ActaRecepcionCreateInput,
  ActaRecepcionTipo,
  ActaRecepcionUpdateInput,
  RepasoCreateInput,
  RepasoUpdateInput,
  actaRecepcionCreateSchema,
  actaRecepcionUpdateSchema,
  repasoCreateSchema,
  repasoUpdateSchema,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ActasRecepcionService } from './actas-recepcion.service';

/**
 * Actas de recepción. Fase 21: el jefe de obra prepara el acta y gestiona
 * los repasos de sus obras; firmarla (recepción contractual, arranca la
 * garantía) y borrarla quedan para admin y gerente.
 */
@Controller('actas-recepcion')
export class ActasRecepcionController {
  constructor(private readonly service: ActasRecepcionService) {}

  @Get()
  list(
    @Query('projectId') projectId?: string,
    @Query('tipo') tipo?: ActaRecepcionTipo,
  ) {
    return this.service.list(projectId, tipo);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post()
  @Roles('admin', 'gerente', 'administracion', 'obra')
  @Idempotente()
  create(
    @Body(new ZodValidationPipe(actaRecepcionCreateSchema))
    body: ActaRecepcionCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(actaRecepcionUpdateSchema))
    body: ActaRecepcionUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.update(id, body, version);
  }

  @Delete(':id')
  @Roles('admin', 'gerente')
  @HttpCode(204)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.remove(id, version);
  }

  @Get(':id/repasos')
  listRepasos(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.listRepasos(id);
  }

  @Get(':id/progreso')
  progreso(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.progresoRepasos(id);
  }

  @Post(':id/repasos')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  @Idempotente()
  addRepaso(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(repasoCreateSchema)) body: RepasoCreateInput,
  ) {
    return this.service.addRepaso(id, body);
  }

  @Patch('repasos/:repasoId')
  @Roles('admin', 'gerente', 'administracion', 'obra')
  updateRepaso(
    @Param('repasoId', ParseUUIDPipe) repasoId: string,
    @Body(new ZodValidationPipe(repasoUpdateSchema)) body: RepasoUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.updateRepaso(repasoId, body, version);
  }

  /** Firma el acta: sin reservas si no quedan repasos pendientes. */
  @Post(':id/firmar')
  @Roles('admin', 'gerente')
  @Idempotente()
  firmar(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version?: number,
  ) {
    return this.service.firmar(id, version);
  }
}
