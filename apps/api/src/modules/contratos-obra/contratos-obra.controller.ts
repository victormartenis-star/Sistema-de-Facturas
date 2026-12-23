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
  ContratoObraAnexoCreateInput,
  ContratoObraCreateInput,
  ContratoObraEstadoFirma,
  ContratoObraUpdateInput,
  contratoObraAnexoCreateSchema,
  contratoObraCreateSchema,
  contratoObraUpdateSchema,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ContratosObraService } from './contratos-obra.service';

/**
 * Contratos de obra (cliente o subcontrata). Fase 21: un contrato es un
 * compromiso económico, así que sus mutaciones son de admin, gerente y
 * administración (`@Roles`); el jefe de obra los consulta en sus obras.
 */
@Controller('contratos-obra')
export class ContratosObraController {
  constructor(private readonly service: ContratosObraService) {}

  @Get()
  list(
    @Query('projectId') projectId?: string,
    @Query('estadoFirma') estadoFirma?: ContratoObraEstadoFirma,
  ) {
    return this.service.list(projectId, estadoFirma);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  @Post()
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  create(
    @Body(new ZodValidationPipe(contratoObraCreateSchema))
    body: ContratoObraCreateInput,
  ) {
    return this.service.create(body);
  }

  /** Actualiza el contrato; pasar `estadoFirma: 'firmado'` valida PDF + fecha + CAE. */
  @Patch(':id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(contratoObraUpdateSchema))
    body: ContratoObraUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.update(id, body, version);
  }

  @Delete(':id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  @HttpCode(204)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.remove(id, version);
  }

  @Get(':id/anexos')
  listAnexos(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.listAnexos(id);
  }

  @Post(':id/anexos')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  addAnexo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(contratoObraAnexoCreateSchema))
    body: ContratoObraAnexoCreateInput,
  ) {
    return this.service.addAnexo(id, body);
  }

  /** Ficha de homologación CAE del contacto ligado al contrato. */
  @Get(':id/cae')
  validarDocumentacionCAE(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.validarDocumentacionCAE(id);
  }
}
