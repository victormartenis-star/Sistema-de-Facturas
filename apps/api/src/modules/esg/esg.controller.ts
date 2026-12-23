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
  EsgFactorCreateInput,
  EsgFactorUpdateInput,
  EsgRegistroCreateInput,
  EsgRegistroUpdateInput,
  RcdValeCreateInput,
  RcdValeUpdateInput,
  esgFactorCreateSchema,
  esgFactorUpdateSchema,
  esgRegistroCreateSchema,
  esgRegistroUpdateSchema,
  rcdValeCreateSchema,
  rcdValeUpdateSchema,
  ROLES_DIRECCION,
  ROLES_OBRA,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { EsgService } from './esg.service';

@Controller('esg')
export class EsgController {
  constructor(private readonly service: EsgService) {}

  @Get('factores')
  listFactores(@Query('activo') activo?: string) {
    return this.service.listFactores(
      activo === undefined ? undefined : activo === 'true',
    );
  }

  @Post('factores')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  createFactor(
    @Body(new ZodValidationPipe(esgFactorCreateSchema))
    body: EsgFactorCreateInput,
  ) {
    return this.service.createFactor(body);
  }

  @Patch('factores/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  updateFactor(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(esgFactorUpdateSchema))
    body: EsgFactorUpdateInput,
  ) {
    return this.service.updateFactor(id, body);
  }

  @Get('registros')
  listRegistros(
    @Query('projectId') projectId?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.listRegistros({ projectId, desde, hasta });
  }

  @Post('registros')
  @Idempotente()
  createRegistro(
    @Body(new ZodValidationPipe(esgRegistroCreateSchema))
    body: EsgRegistroCreateInput,
  ) {
    return this.service.createRegistro(body);
  }

  @Patch('registros/:id')
  @Idempotente()
  updateRegistro(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(esgRegistroUpdateSchema))
    body: EsgRegistroUpdateInput,
  ) {
    return this.service.updateRegistro(id, body);
  }

  @Delete('registros/:id')
  @Idempotente()
  @HttpCode(204)
  async removeRegistro(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.removeRegistro(id);
  }

  /** Informe agregado de emisiones por obra, para BREEAM/LEED. */
  @Get('informe')
  informe(
    @Query('projectId', ParseUUIDPipe) projectId: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.informe(projectId, desde, hasta);
  }

  /* ────────────────────── vales RCD ────────────────────── */

  @Get('rcd/vales')
  listVales(
    @Query('projectId') projectId?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.listVales({ projectId, desde, hasta });
  }

  @Post('rcd/vales')
  @Idempotente()
  @Roles(...ROLES_OBRA)
  createVale(
    @Body(new ZodValidationPipe(rcdValeCreateSchema))
    body: RcdValeCreateInput,
  ) {
    return this.service.createVale(body);
  }

  @Patch('rcd/vales/:id')
  @Idempotente()
  @Roles(...ROLES_OBRA)
  updateVale(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rcdValeUpdateSchema))
    body: RcdValeUpdateInput,
  ) {
    return this.service.updateVale(id, body);
  }

  @Delete('rcd/vales/:id')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  @HttpCode(204)
  async removeVale(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.removeVale(id);
  }

  /** Informe RCD agregado por obra: totales por LER y % de valorización, para BREEAM/LEED. */
  @Get('rcd/informe')
  informeRcd(
    @Query('projectId', ParseUUIDPipe) projectId: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    return this.service.informeRcd(projectId, desde, hasta);
  }
}
