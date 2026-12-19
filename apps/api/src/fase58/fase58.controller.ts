import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ROLES_ADMINISTRACION,
  ROLES_LECTURA_ADMINISTRACION,
  anularNominaSchema,
  indicadoresPersonalQuerySchema,
  nominaSchema,
  nominasQuerySchema,
  plantillaPeriodoSchema,
  type AnularNominaInput,
  type IndicadoresPersonalQuery,
  type NominaInput,
  type NominasQuery,
  type PlantillaPeriodoInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PersonalService } from './personal.service';

const uuid = new ParseUUIDPipe();

/**
 * Personal y productividad (Fase 58). Administración calcula la plantilla
 * e importa las nóminas; el lector ve solo agregados (sin datos personales).
 */
@Controller('personal')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class PersonalController {
  constructor(private readonly s: PersonalService) {}

  /** Agregados; el detalle por trabajador solo para administración. */
  @Get('plantilla')
  plantilla(
    @Query(new ZodValidationPipe(plantillaPeriodoSchema))
    q: PlantillaPeriodoInput,
  ) {
    return this.s.plantilla(q);
  }

  @Post('plantilla/calcular')
  @Roles(...ROLES_ADMINISTRACION)
  calcular(
    @Body(new ZodValidationPipe(plantillaPeriodoSchema))
    d: PlantillaPeriodoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.calcularPlantilla(d, clave);
  }

  @Get('nominas')
  nominas(@Query(new ZodValidationPipe(nominasQuerySchema)) q: NominasQuery) {
    return this.s.nominas(q);
  }

  @Post('nominas')
  @Roles(...ROLES_ADMINISTRACION)
  registrar(
    @Body(new ZodValidationPipe(nominaSchema)) d: NominaInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.registrarNomina(d, clave);
  }

  /** Con el desglose por trabajador: datos personales. */
  @Get('nominas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  nomina(@Param('id', uuid) id: string) {
    return this.s.nomina(id);
  }

  @Post('nominas/:id/anular')
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(anularNominaSchema)) d: AnularNominaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.anularNomina(id, d, ifMatch, clave);
  }

  @Get('indicadores')
  indicadores(
    @Query(new ZodValidationPipe(indicadoresPersonalQuerySchema))
    q: IndicadoresPersonalQuery,
  ) {
    return this.s.indicadores(q);
  }
}
