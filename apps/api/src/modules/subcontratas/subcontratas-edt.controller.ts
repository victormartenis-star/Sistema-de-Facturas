import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Put,
  Res,
} from '@nestjs/common';
import type { AsignarEdtSubcontrataInput } from '@erp/shared';
import type { Response } from 'express';
import { Roles } from '../../auth/roles';
import { SubcontratasEdtService } from './subcontratas-edt.service';
import { SubcontratasService } from './subcontratas.service';
import { ROLES_OBRA } from '@erp/shared';

@Controller()
export class SubcontratasEdtController {
  constructor(
    private readonly servicio: SubcontratasService,
    private readonly edt: SubcontratasEdtService,
  ) {}

  @Put('subcontratas/certificaciones/:id/edt')
  @Roles(...ROLES_OBRA)
  async asignarEdt(
    @Param('id') id: string,
    @Body() data: AsignarEdtSubcontrataInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { expediente, repetida } = await this.servicio.asignarEdt(
      id,
      data,
      version,
      clave,
    );
    if (repetida) res.setHeader('Idempotent-Replayed', 'true');
    return expediente;
  }

  @Get('subcontratas/certificaciones/:id/edt')
  obtenerEdt(@Param('id') id: string) {
    return this.servicio.obtenerEdt(id);
  }

  @Get('projects/:obraId/avance-edt-subcontratas')
  avance(@Param('obraId') obraId: string) {
    return this.edt.avance(obraId);
  }
}
