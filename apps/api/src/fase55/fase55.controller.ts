import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  cicloCajaQuerySchema,
  decisionOfertaSchema,
  escenarioLiquidez55Schema,
  morosidadQuerySchema,
  ofertaProntoPagoSchema,
  ofertasProntoPagoQuerySchema,
  pactoPagoSchema,
  ratiosLiquidezQuerySchema,
  registrosLiquidezQuerySchema,
  simulacionProntoPagoSchema,
  ROLES_ADMINISTRACION,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  type CicloCajaQuery,
  type DecisionOfertaInput,
  type EscenarioLiquidez55Input,
  type MorosidadQuery,
  type OfertaProntoPagoInput,
  type OfertasProntoPagoQuery,
  type PactoPagoInput,
  type RatiosLiquidezQuery,
  type RegistrosLiquidezQuery,
  type SimulacionProntoPagoInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { GestionLiquidezService } from './gestion.service';
import { InformesLiquidezService } from './informes.service';

// El ámbito de una mutación es el documento o tercero del cuerpo. Ignorar
// filtros de lectura en la URL permitiría reproducir una respuesta de otro ámbito.
const sinFiltros = new ZodValidationPipe(z.object({}).strict());

@Controller('analisis-financiero')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class LiquidezFinancieraController {
  constructor(
    private readonly informes: InformesLiquidezService,
    private readonly gestion: GestionLiquidezService,
  ) {}
  @Get('ratios')
  ratios(
    @Query(new ZodValidationPipe(ratiosLiquidezQuerySchema))
    q: RatiosLiquidezQuery,
  ) {
    return this.informes.ratios(q);
  }
  @Get('ciclo-caja')
  @Roles(...ROLES_INTERNOS)
  ciclo(@Query(new ZodValidationPipe(cicloCajaQuerySchema)) q: CicloCajaQuery) {
    return this.informes.periodos(q, true);
  }
  @Get('periodos-medios')
  @Roles(...ROLES_INTERNOS)
  periodos(
    @Query(new ZodValidationPipe(cicloCajaQuerySchema)) q: CicloCajaQuery,
  ) {
    return this.informes.periodos(q, false);
  }
  @Get('morosidad')
  @Roles(...ROLES_INTERNOS)
  morosidad(
    @Query(new ZodValidationPipe(morosidadQuerySchema)) q: MorosidadQuery,
  ) {
    return this.informes.morosidad(q);
  }
  @Get('pactos')
  pactos(
    @Query(new ZodValidationPipe(registrosLiquidezQuerySchema))
    q: RegistrosLiquidezQuery,
  ) {
    return this.gestion.pactos(q);
  }
  @Post('pactos')
  @Roles(...ROLES_ADMINISTRACION)
  crearPacto(
    @Body(new ZodValidationPipe(pactoPagoSchema)) d: PactoPagoInput,
    @Query(sinFiltros) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.crearPacto(d, clave);
  }
  @Get('escenarios')
  escenarios(
    @Query(new ZodValidationPipe(registrosLiquidezQuerySchema))
    q: RegistrosLiquidezQuery,
  ) {
    return this.gestion.escenarios(q);
  }
  @Post('escenarios')
  @Roles(...ROLES_ADMINISTRACION)
  crearEscenario(
    @Body(new ZodValidationPipe(escenarioLiquidez55Schema))
    d: EscenarioLiquidez55Input,
    @Query(sinFiltros) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.crearEscenario(d, clave);
  }
}

@Controller('pronto-pago')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class ProntoPagoController {
  constructor(
    private readonly informes: InformesLiquidezService,
    private readonly gestion: GestionLiquidezService,
  ) {}
  @Post('simular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  simular(
    @Body(new ZodValidationPipe(simulacionProntoPagoSchema))
    p: SimulacionProntoPagoInput,
    @Query(sinFiltros) _query: unknown,
  ) {
    return this.informes.simular(p);
  }
  @Get('ofertas')
  ofertas(
    @Query(new ZodValidationPipe(ofertasProntoPagoQuerySchema))
    q: OfertasProntoPagoQuery,
  ) {
    return this.gestion.ofertas(q);
  }
  @Post('ofertas')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(ofertaProntoPagoSchema))
    d: OfertaProntoPagoInput,
    @Query(sinFiltros) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.crearOferta(d, clave);
  }
  @Patch('ofertas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  decidir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decisionOfertaSchema)) d: DecisionOfertaInput,
    @Query(sinFiltros) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.decidir(id, d, version, clave);
  }
}
