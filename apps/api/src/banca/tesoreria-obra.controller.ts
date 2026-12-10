import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  importarNorma43Schema,
  previsionTesoreriaObraQuerySchema,
  remesaObraCreateSchema,
  type ImportarNorma43Input,
  type PrevisionTesoreriaObraQuery,
  type RemesaObraCreateInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_INTERNOS,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TesoreriaObraService } from './tesoreria-obra.service';

/** Fase 36: tesorería por obra, remesas pain.001 de obra y Norma 43. */
@Controller('tesoreria')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class TesoreriaObraController {
  constructor(private readonly service: TesoreriaObraService) {}

  @Get('obras/:obraId/prevision')
  @Roles(...ROLES_INTERNOS)
  prevision(
    @Param('obraId', ParseUUIDPipe) obraId: string,
    @Query(new ZodValidationPipe(previsionTesoreriaObraQuerySchema))
    query: PrevisionTesoreriaObraQuery,
  ) {
    return this.service.prevision(obraId, query);
  }

  @Post('obras/:obraId/remesas')
  @Roles(...ROLES_ADMINISTRACION)
  crearRemesa(
    @Param('obraId', ParseUUIDPipe) obraId: string,
    @Body(new ZodValidationPipe(remesaObraCreateSchema))
    body: RemesaObraCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearRemesa(obraId, body, clave);
  }

  @Get('obras/:obraId/remesas')
  remesas(@Param('obraId', ParseUUIDPipe) obraId: string) {
    return this.service.remesasDeObra(obraId);
  }

  @Get('remesas-obra/:id')
  remesa(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remesa(id);
  }

  @Post('remesas-obra/:id/aprobar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.aprobarRemesa(id, version, clave);
  }

  @Post('remesas-obra/:id/emitir')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  emitir(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.emitirRemesa(id, version, clave);
  }

  @Post('extractos-norma43')
  @Roles(...ROLES_ADMINISTRACION)
  importar(
    @Body(new ZodValidationPipe(importarNorma43Schema))
    body: ImportarNorma43Input,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.importarNorma43(body, clave);
  }

  @Post('extractos-norma43/:id/conciliar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  conciliar(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.conciliarNorma43(id, version, clave);
  }
}
