import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_DIRECCION_Y_OBRA,
  ROLES_INTERNOS,
  cierreObraSchema,
  comentarioComiteSchema,
  economiaObraQuerySchema,
  perfilEconomicoObraSchema,
  periodoEconomiaSchema,
  reconocerRiesgoObraSchema,
  riesgosObraQuerySchema,
  type CierreObraInput,
  type ComentarioComiteInput,
  type EconomiaObraQuery,
  type PerfilEconomicoObraInput,
  type ReconocerRiesgoObraInput,
  type RiesgosObraQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { EconomiaObraService } from './economia.service';
import { GestionEconomiaObraService } from './gestion.service';

const vacio = new ZodValidationPipe(z.object({}).strict());
const deMes = new ZodValidationPipe(economiaObraQuerySchema);
const mes = new ZodValidationPipe(periodoEconomiaSchema);

/**
 * Rentabilidad integral por obra y comité mensual (Fase 65). El jefe de obra
 * solo ve y comenta sus obras.
 */
@Controller('obras')
@Roles(...ROLES_INTERNOS)
export class Fase65Controller {
  constructor(
    private readonly economia: EconomiaObraService,
    private readonly gestion: GestionEconomiaObraService,
  ) {}

  @Get('economia/cartera')
  cartera(@Query(deMes) q: EconomiaObraQuery) {
    return this.economia.cartera(q.periodo);
  }

  @Get('economia/rentabilidad')
  rentabilidad(@Query(deMes) q: EconomiaObraQuery) {
    return this.economia.rentabilidad(q.periodo);
  }

  @Get('economia/riesgos')
  riesgos(
    @Query(new ZodValidationPipe(riesgosObraQuerySchema)) q: RiesgosObraQuery,
  ) {
    return this.economia.riesgos(q);
  }

  @Post('economia/riesgos/evaluar')
  @Roles(...ROLES_ADMINISTRACION)
  evaluar(
    @Query(vacio) _q: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.evaluar(clave);
  }

  @Post('economia/riesgos/:id/reconocer')
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  reconocer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reconocerRiesgoObraSchema))
    d: ReconocerRiesgoObraInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.reconocer(id, d, version, clave);
  }

  @Get('economia/comite/:mes')
  comite(@Param('mes', mes) periodo: string) {
    return this.economia.comite(periodo);
  }

  @Post('economia/comite/:mes')
  @Roles(...ROLES_DIRECCION)
  congelar(
    @Param('mes', mes) periodo: string,
    @Body(vacio) _d: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.congelar(periodo, clave);
  }

  @Get(':id/economia')
  ficha(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(deMes) q: EconomiaObraQuery,
  ) {
    return this.economia.ficha(id, q.periodo);
  }

  @Put(':id/economia/perfil')
  @Roles(...ROLES_ADMINISTRACION)
  perfil(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(perfilEconomicoObraSchema))
    d: PerfilEconomicoObraInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.perfil(id, d, version, clave);
  }

  @Put(':id/economia/comite/:mes/comentario')
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  comentario(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mes', mes) periodo: string,
    @Body(new ZodValidationPipe(comentarioComiteSchema))
    d: ComentarioComiteInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.comentario(id, periodo, d, version, clave);
  }

  @Get(':id/economia/cierre')
  cierre(@Param('id', ParseUUIDPipe) id: string) {
    return this.economia.cierre(id);
  }

  @Put(':id/economia/cierre')
  @Roles(...ROLES_ADMINISTRACION)
  guardarCierre(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cierreObraSchema)) d: CierreObraInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.guardarCierre(id, d, version, clave);
  }

  @Post(':id/economia/cierre/aprobar')
  @Roles(...ROLES_DIRECCION)
  aprobarCierre(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.aprobarCierre(id, version, clave);
  }
}
