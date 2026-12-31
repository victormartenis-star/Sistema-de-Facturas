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
  ROLES_LECTURA_ADMINISTRACION,
  adjudicarOfertaSchema,
  competidorSchema,
  importarBc3OfertaSchema,
  indicadoresComercialQuerySchema,
  licitacionSchema,
  motivoSchema,
  ofertaSchema,
  oportunidadSchema,
  oportunidadesQuerySchema,
  parametrosComercialSchema,
  perderSchema,
  type AdjudicarOfertaInput,
  type CompetidorInput,
  type ImportarBc3OfertaInput,
  type IndicadoresComercialQuery,
  type LicitacionInput,
  type MotivoFase68Input,
  type OfertaInput,
  type OportunidadInput,
  type OportunidadesQuery,
  type ParametrosComercialInput,
  type PerderOportunidadInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ComercialService } from './comercial.service';

const vacio = new ZodValidationPipe(z.object({}).strict());
const uuid = new ParseUUIDPipe();

/**
 * Comercial (Fase 68). Administración prepara oportunidades, estudios y
 * ofertas; dirección aprueba el margen bajo mínimo, adjudica (crea la obra)
 * y fija los parámetros.
 */
@Controller('comercial')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class ComercialController {
  constructor(private readonly s: ComercialService) {}

  @Get('oportunidades')
  listar(
    @Query(new ZodValidationPipe(oportunidadesQuerySchema))
    q: OportunidadesQuery,
  ) {
    return this.s.listar(q);
  }

  @Post('oportunidades')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(oportunidadSchema)) d: OportunidadInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crear(d, clave);
  }

  @Get('oportunidades/:id')
  detalle(@Param('id', uuid) id: string) {
    return this.s.detalle(id);
  }

  @Put('oportunidades/:id')
  @Roles(...ROLES_ADMINISTRACION)
  editar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(oportunidadSchema)) d: OportunidadInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.editar(id, d, ifMatch, clave);
  }

  @Post('oportunidades/:id/descartar')
  @Roles(...ROLES_ADMINISTRACION)
  descartar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoSchema)) d: MotivoFase68Input,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.descartar(id, d, ifMatch, clave);
  }

  @Post('oportunidades/:id/perder')
  @Roles(...ROLES_ADMINISTRACION)
  perder(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(perderSchema)) d: PerderOportunidadInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.perder(id, d, ifMatch, clave);
  }

  @Post('oportunidades/:id/ofertas')
  @Roles(...ROLES_ADMINISTRACION)
  crearOferta(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ofertaSchema)) d: OfertaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crearOferta(id, d, ifMatch, clave);
  }

  @Put('ofertas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  editarOferta(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ofertaSchema)) d: OfertaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.editarOferta(id, d, ifMatch, clave);
  }

  @Post('ofertas/:id/bc3')
  @Roles(...ROLES_ADMINISTRACION)
  importarBc3(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(importarBc3OfertaSchema))
    d: ImportarBc3OfertaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.importarBc3(id, d, ifMatch, clave);
  }

  @Post('ofertas/:id/aprobar-margen')
  @Roles(...ROLES_DIRECCION)
  aprobarMargen(
    @Param('id', uuid) id: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobarMargen(id, ifMatch, clave);
  }

  @Post('ofertas/:id/presentar')
  @Roles(...ROLES_ADMINISTRACION)
  presentar(
    @Param('id', uuid) id: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.presentar(id, ifMatch, clave);
  }

  @Post('ofertas/:id/competidores')
  @Roles(...ROLES_ADMINISTRACION)
  competidor(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(competidorSchema)) d: CompetidorInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.competidor(id, d, clave);
  }

  @Post('ofertas/:id/adjudicar')
  @Roles(...ROLES_DIRECCION)
  adjudicar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(adjudicarOfertaSchema)) d: AdjudicarOfertaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.adjudicar(id, d, ifMatch, clave);
  }

  @Get('licitaciones')
  licitaciones() {
    return this.s.licitaciones();
  }

  @Post('licitaciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearLicitacion(
    @Body(new ZodValidationPipe(licitacionSchema)) d: LicitacionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crearLicitacion(d, clave);
  }

  @Post('licitaciones/:id/descartar')
  @Roles(...ROLES_ADMINISTRACION)
  descartarLicitacion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoSchema)) d: MotivoFase68Input,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.descartarLicitacion(id, d, ifMatch, clave);
  }

  @Get('parametros')
  parametros() {
    return this.s.parametros();
  }

  @Put('parametros')
  @Roles(...ROLES_DIRECCION)
  guardarParametros(
    @Body(new ZodValidationPipe(parametrosComercialSchema))
    d: ParametrosComercialInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.guardarParametros(d, ifMatch, clave);
  }

  @Get('indicadores')
  indicadores(
    @Query(new ZodValidationPipe(indicadoresComercialQuerySchema))
    q: IndicadoresComercialQuery,
  ) {
    return this.s.indicadores(q);
  }
}
