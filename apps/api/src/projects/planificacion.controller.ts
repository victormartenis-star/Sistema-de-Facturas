import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import {
  ROLES_APROBAR_LINEA_BASE,
  ROLES_GENERAR_LINEA_BASE,
} from '@erp/shared';
import type { Response } from 'express';
import { Roles } from '../auth/roles';
import { PlanificacionService } from './planificacion.service';

@Controller('projects/:obraId/lineas-base')
export class PlanificacionController {
  constructor(private readonly servicio: PlanificacionService) {}

  @Post()
  @Roles(...ROLES_GENERAR_LINEA_BASE)
  async generar(
    @Param('obraId') obraId: string,
    @Headers('idempotency-key') clave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const resultado = await this.servicio.generar(obraId, clave);
    if (resultado.repetida) res.setHeader('Idempotent-Replayed', 'true');
    return resultado.lineaBase;
  }

  @Post(':lineaBaseId/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_APROBAR_LINEA_BASE)
  async aprobar(
    @Param('obraId') obraId: string,
    @Param('lineaBaseId') lineaBaseId: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const resultado = await this.servicio.aprobar(
      obraId,
      lineaBaseId,
      version,
      clave,
    );
    if (resultado.repetida) res.setHeader('Idempotent-Replayed', 'true');
    return resultado.lineaBase;
  }

  @Get()
  listar(@Param('obraId') obraId: string) {
    return this.servicio.listar(obraId);
  }

  @Get(':lineaBaseId')
  obtener(
    @Param('obraId') obraId: string,
    @Param('lineaBaseId') lineaBaseId: string,
  ) {
    return this.servicio.obtener(obraId, lineaBaseId);
  }

  @Get(':lineaBaseId/curva-s')
  curvaS(
    @Param('obraId') obraId: string,
    @Param('lineaBaseId') lineaBaseId: string,
  ) {
    return this.servicio.curvaS(obraId, lineaBaseId);
  }
}
