import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ajusteEbitdaSchema,
  ajustesEbitdaQuerySchema,
  alertasCierreQuerySchema,
  anularPolizaSeguroSchema,
  decisionAjusteEbitdaSchema,
  decisionDevengoSchema,
  ejercicio56Schema,
  parametrosDevengoSchema,
  periodo56QuerySchema,
  polizaSeguroSchema,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_LECTURA_ADMINISTRACION,
  type AjusteEbitdaInput,
  type AjustesEbitdaQuery,
  type AlertasCierreQuery,
  type AnularPolizaSeguroInput,
  type DecisionAjusteEbitdaInput,
  type DecisionDevengoInput,
  type ParametrosDevengoInput,
  type Periodo56Query,
  type PolizaSeguroInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DevengosService } from './devengos.service';
import { ResultadoService } from './resultado.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const anual = new ZodValidationPipe(ejercicio56Schema);

@Controller('analisis-financiero')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class ResultadoController {
  constructor(private readonly resultado: ResultadoService) {}

  @Get('ebitda')
  ebitda(
    @Query(new ZodValidationPipe(periodo56QuerySchema)) q: Periodo56Query,
  ) {
    return this.resultado.ebitda(q);
  }

  @Get('umbral')
  umbral(
    @Query(new ZodValidationPipe(periodo56QuerySchema)) q: Periodo56Query,
  ) {
    return this.resultado.umbral(q);
  }

  @Get('ajustes-ebitda')
  ajustes(
    @Query(new ZodValidationPipe(ajustesEbitdaQuerySchema))
    q: AjustesEbitdaQuery,
  ) {
    return this.resultado.listarAjustes(q);
  }

  @Post('ajustes-ebitda')
  @Roles(...ROLES_ADMINISTRACION)
  proponer(
    @Body(new ZodValidationPipe(ajusteEbitdaSchema)) d: AjusteEbitdaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.resultado.proponer(d, clave);
  }

  @Patch('ajustes-ebitda/:id')
  @Roles(...ROLES_DIRECCION)
  decidir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decisionAjusteEbitdaSchema))
    d: DecisionAjusteEbitdaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.resultado.decidir(id, d, version, clave);
  }
}

@Controller('cierre-mensual')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class DevengosController {
  constructor(
    private readonly devengos: DevengosService,
    private readonly resultado: ResultadoService,
  ) {}

  @Get('alertas')
  alertas(
    @Query(new ZodValidationPipe(alertasCierreQuerySchema))
    q: AlertasCierreQuery,
  ) {
    return this.resultado.alertas(q);
  }

  @Get('metricas/:ejercicio')
  metricas(@Param('ejercicio', anual) ejercicio: number) {
    return this.resultado.metricas(ejercicio);
  }

  @Get('parametros-devengo/:ejercicio')
  parametros(@Param('ejercicio', anual) ejercicio: number) {
    return this.devengos.parametros(ejercicio);
  }

  @Put('parametros-devengo/:ejercicio')
  @Roles(...ROLES_ADMINISTRACION)
  fijarParametros(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(parametrosDevengoSchema))
    d: ParametrosDevengoInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.devengos.fijarParametros(ejercicio, d, version, clave);
  }

  @Get('polizas-seguro')
  polizas() {
    return this.devengos.listarPolizas();
  }

  @Post('polizas-seguro')
  @Roles(...ROLES_ADMINISTRACION)
  crearPoliza(
    @Body(new ZodValidationPipe(polizaSeguroSchema)) d: PolizaSeguroInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.devengos.crearPoliza(d, clave);
  }

  @Patch('polizas-seguro/:id')
  @Roles(...ROLES_ADMINISTRACION)
  anularPoliza(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(anularPolizaSeguroSchema))
    d: AnularPolizaSeguroInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.devengos.anularPoliza(id, d, version, clave);
  }

  @Get(':ejercicio/:mes/devengos')
  consultar(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.devengos.consultar(ejercicio, mes);
  }

  @Post(':ejercicio/:mes/devengos')
  @Roles(...ROLES_ADMINISTRACION)
  preparar(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.devengos.preparar(ejercicio, mes, clave);
  }

  @Patch('devengos/:id')
  @Roles(...ROLES_DIRECCION)
  decidir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decisionDevengoSchema))
    d: DecisionDevengoInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.devengos.decidir(id, d, version, clave);
  }
}
