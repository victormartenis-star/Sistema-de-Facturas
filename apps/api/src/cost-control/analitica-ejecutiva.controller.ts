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
  cuadroEjecutivoQuerySchema,
  escenarioWhatIfCreateSchema,
  escenarioWhatIfUpdateSchema,
  escenariosWhatIfQuerySchema,
  evmObraQuerySchema,
  type CuadroEjecutivoQuery,
  type EscenarioWhatIfCreateInput,
  type EscenarioWhatIfUpdateInput,
  type EscenariosWhatIfQuery,
  type EvmObraQuery,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AnaliticaEjecutivaService } from './analitica-ejecutiva.service';

/**
 * Fase 29 — analítica ejecutiva: EVM por obra y periodo, cuadro ejecutivo
 * multiempresa y escenarios what-if (que nunca tocan datos reales).
 * Ver [[Módulo Analítica Ejecutiva]].
 */
@Controller()
export class AnaliticaEjecutivaController {
  constructor(private readonly service: AnaliticaEjecutivaService) {}

  /** Serie EVM (PV, EV, AC, CV, SV, CPI, SPI, EAC, ETC) hasta el periodo de corte. */
  @Get('projects/:id/evm')
  @Roles(...ROLES_INTERNOS)
  evm(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(evmObraQuerySchema)) q: EvmObraQuery,
  ) {
    return this.service.evmObra(id, q.periodo);
  }

  /** Cuadro ejecutivo: márgenes, desviaciones, EVM, concentraciones y semáforos. */
  @Get('analitica-ejecutiva/cuadro')
  @Roles(...ROLES_INTERNOS)
  cuadro(
    @Query(new ZodValidationPipe(cuadroEjecutivoQuerySchema))
    q: CuadroEjecutivoQuery,
  ) {
    return this.service.cuadro(q);
  }

  @Get('analitica-ejecutiva/escenarios')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  escenarios(
    @Query(new ZodValidationPipe(escenariosWhatIfQuerySchema))
    q: EscenariosWhatIfQuery,
  ) {
    return this.service.listarEscenarios(q);
  }

  @Get('analitica-ejecutiva/escenarios/:id')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  escenario(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtenerEscenario(id);
  }

  /** Comprueba que el cálculo guardado se reproduce igual desde su instantánea. */
  @Get('analitica-ejecutiva/escenarios/:id/verificar')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  verificar(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.verificarEscenario(id);
  }

  @Post('analitica-ejecutiva/escenarios')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  crear(
    @Body(new ZodValidationPipe(escenarioWhatIfCreateSchema))
    body: EscenarioWhatIfCreateInput,
  ) {
    return this.service.crearEscenario(body);
  }

  @Patch('analitica-ejecutiva/escenarios/:id')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  actualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(escenarioWhatIfUpdateSchema))
    body: EscenarioWhatIfUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.actualizarEscenario(id, body, version);
  }

  /** Calcula sobre la foto actual de las obras y guarda la instantánea. */
  @Post('analitica-ejecutiva/escenarios/:id/calcular')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  calcular(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.calcularEscenario(id, version);
  }

  @Delete('analitica-ejecutiva/escenarios/:id')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(204)
  async eliminar(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    await this.service.eliminarEscenario(id, version);
  }
}
