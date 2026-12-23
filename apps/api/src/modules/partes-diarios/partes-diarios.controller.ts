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
  ParteMaquinariaCreateInput,
  ParteMaquinariaUpdateInput,
  PartePersonalCreateInput,
  PartePersonalUpdateInput,
  parteMaquinariaCreateSchema,
  parteMaquinariaUpdateSchema,
  partePersonalCreateSchema,
  partePersonalUpdateSchema,
} from '@erp/shared';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { CurrentUser } from '../../auth/roles';
import type { AccessTokenPayload } from '@erp/shared';
import { PartesDiariosService } from './partes-diarios.service';

@Controller('partes-diarios')
export class PartesDiariosController {
  constructor(private readonly service: PartesDiariosService) {}

  @Get('personal')
  listPersonal(
    @Query('projectId') projectId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.listPersonal({ projectId, from, to });
  }

  @Post('personal')
  @Idempotente()
  createPersonal(
    @Body(new ZodValidationPipe(partePersonalCreateSchema))
    body: PartePersonalCreateInput,
  ) {
    return this.service.createPersonal(body);
  }

  /** Fase 20: If-Match obligatorio (concurrencia optimista). */
  @Patch('personal/:id')
  @Idempotente()
  updatePersonal(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(partePersonalUpdateSchema))
    body: PartePersonalUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.updatePersonal(id, body, version);
  }

  @Delete('personal/:id')
  @Idempotente()
  @HttpCode(204)
  async removePersonal(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    await this.service.removePersonal(id, version);
  }

  /** Aprobación del encargado/jefe de obra (quién y cuándo, sin firma digital). */
  @Post('personal/:id/aprobar')
  @Idempotente()
  approvePersonal(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AccessTokenPayload,
    @VersionEsperada() version?: number,
  ) {
    return this.service.approvePersonal(id, user.sub, version);
  }

  @Get('maquinaria')
  listMaquinaria(
    @Query('projectId') projectId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.listMaquinaria({ projectId, from, to });
  }

  @Post('maquinaria')
  @Idempotente()
  createMaquinaria(
    @Body(new ZodValidationPipe(parteMaquinariaCreateSchema))
    body: ParteMaquinariaCreateInput,
  ) {
    return this.service.createMaquinaria(body);
  }

  @Patch('maquinaria/:id')
  @Idempotente()
  updateMaquinaria(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(parteMaquinariaUpdateSchema))
    body: ParteMaquinariaUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.updateMaquinaria(id, body, version);
  }

  @Delete('maquinaria/:id')
  @Idempotente()
  @HttpCode(204)
  async removeMaquinaria(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    await this.service.removeMaquinaria(id, version);
  }

  @Post('maquinaria/:id/aprobar')
  @Idempotente()
  approveMaquinaria(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AccessTokenPayload,
    @VersionEsperada() version?: number,
  ) {
    return this.service.approveMaquinaria(id, user.sub, version);
  }
}
