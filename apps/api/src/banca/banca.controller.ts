import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  configuracionLiquidezSchema,
  estadoRemesaSchema,
  lineaCreditoCreateSchema,
  lineaCreditoUpdateSchema,
  type ConfiguracionLiquidezInput,
  type EstadoRemesaInput,
  type LineaCreditoCreateInput,
  type LineaCreditoUpdateInput,
  liquidezQuerySchema,
  remesaAnularSchema,
  remesaCreateSchema,
  remesaDevolverSchema,
  remesaRemitirSchema,
  remesasQuerySchema,
  type LiquidezQuery,
  type RemesaCreateInput,
  type RemesasQuery,
  anularMovimientoPolizaSchema,
  interesesPolizaQuerySchema,
  movimientoPolizaSchema,
  type AnularMovimientoPolizaInput,
  type InteresesPolizaQuery,
  type MovimientoPolizaInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CreditoService } from './credito.service';
import { LiquidezService } from './liquidez.service';
import { RemesasService } from './remesas.service';

/**
 * Bank Accounting: remesas SEPA y previsión de liquidez. Lectura de remesas:
 * admin, gerente, administración y lector; operaciones: admin, gerente y
 * administración (`Idempotency-Key` al crear y en cada transición, `If-Match`
 * con la versión). La previsión la ve también el rol obra, solo de sus obras.
 */
@Controller('tesoreria')
@Roles('admin', 'gerente', 'administracion', 'lector')
export class BancaController {
  constructor(
    private readonly remesas: RemesasService,
    private readonly liquidez: LiquidezService,
    private readonly credito: CreditoService,
  ) {}

  @Get('remesas')
  listar(@Query(new ZodValidationPipe(remesasQuerySchema)) q: RemesasQuery) {
    return this.remesas.listar(q);
  }

  @Get('remesas/:id')
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.remesas.detalle(id);
  }

  /** Fichero SEPA XML guardado al generar (idéntico en cada descarga). */
  @Get('remesas/:id/xml')
  async xml(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { xml, nombre } = await this.remesas.xml(id);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    return xml;
  }

  @Post('remesas')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  crear(
    @Body(new ZodValidationPipe(remesaCreateSchema)) body: RemesaCreateInput,
  ) {
    return this.remesas.crear(body);
  }

  @Post('remesas/:id/generar')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  generar(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.remesas.generar(id, version);
  }

  @Post('remesas/:id/remitir')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  remitir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(remesaRemitirSchema))
    body: { fecha: string; justificacionSod?: string | null },
    @VersionEsperada() version: number | undefined,
  ) {
    return this.remesas.remitir(id, body.fecha, version, body.justificacionSod);
  }

  @Post('remesas/:id/anular')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(remesaAnularSchema)) body: { motivo: string },
    @VersionEsperada() version: number | undefined,
  ) {
    return this.remesas.anular(id, body.motivo, version);
  }

  @Post('remesas/:id/partidas/:partidaId/devolver')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  devolver(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('partidaId', ParseUUIDPipe) partidaId: string,
    @Body(new ZodValidationPipe(remesaDevolverSchema))
    body: { fecha: string; motivo: string },
    @VersionEsperada() version: number | undefined,
  ) {
    return this.remesas.devolverPartida(
      id,
      partidaId,
      body.fecha,
      body.motivo,
      version,
    );
  }

  /**
   * Informe de estado pain.002 del banco (Fase 15): rechazadas → devueltas
   * (liquidación y asiento anulados a la fecha); aceptadas → solo su estado.
   * Mismo fichero dos veces: el informe ya registrado, sin cambios.
   */
  @Post('remesas/:id/estado-banco')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  estadoBanco(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(estadoRemesaSchema)) body: EstadoRemesaInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.remesas.procesarEstado(id, body, version);
  }

  @Get('remesas/:id/informes')
  informes(@Param('id', ParseUUIDPipe) id: string) {
    return this.remesas.informes(id);
  }

  /** Previsión de liquidez por horizontes (`?horizontes=7,30,60,90`). */
  @Get('liquidez')
  @Roles('admin', 'gerente', 'administracion', 'lector', 'obra')
  prevision(
    @Query(new ZodValidationPipe(liquidezQuerySchema)) q: LiquidezQuery,
  ) {
    return this.liquidez.prevision(q);
  }

  /** Supuestos guardados de la previsión (horizontes, plazos y escenarios). */
  @Get('liquidez/configuracion')
  configuracion() {
    return this.credito.configuracion();
  }

  @Put('liquidez/configuracion')
  @Roles('admin', 'gerente', 'administracion')
  guardarConfiguracion(
    @Body(new ZodValidationPipe(configuracionLiquidezSchema))
    body: ConfiguracionLiquidezInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.credito.guardarConfiguracion(body, version);
  }

  /** Pólizas (líneas) de crédito. */
  @Get('polizas')
  polizas() {
    return this.credito.listar();
  }

  @Post('polizas')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  crearPoliza(
    @Body(new ZodValidationPipe(lineaCreditoCreateSchema))
    body: LineaCreditoCreateInput,
  ) {
    return this.credito.crear(body);
  }

  @Patch('polizas/:id')
  @Roles('admin', 'gerente', 'administracion')
  actualizarPoliza(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(lineaCreditoUpdateSchema))
    body: LineaCreditoUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.credito.actualizar(id, body, version);
  }

  /* ───── Movimientos contabilizados de la póliza (Fase 25) ───── */

  @Get('polizas/:id/movimientos')
  movimientosPoliza(@Param('id', ParseUUIDPipe) id: string) {
    return this.credito.movimientos(id);
  }

  /** Propuesta de liquidación de intereses (`?desde&hasta&base=360|365`). */
  @Get('polizas/:id/intereses')
  interesesPoliza(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(interesesPolizaQuerySchema))
    q: InteresesPolizaQuery,
  ) {
    return this.credito.intereses(id, q);
  }

  /**
   * Disposición (5720 a 5201), amortización (5201 a 5720), intereses (6623 a
   * 5720) o comisión (6260 a 5720), contabilizados a su fecha. `If-Match`
   * con la versión de la póliza.
   */
  @Post('polizas/:id/movimientos')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  registrarMovimientoPoliza(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(movimientoPolizaSchema))
    body: MovimientoPolizaInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.credito.registrarMovimiento(id, body, version);
  }

  /** Anula un movimiento (contraasiento y dispuesto revertido); `If-Match` del movimiento. */
  @Post('polizas/:id/movimientos/:movimientoId/anular')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  anularMovimientoPoliza(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('movimientoId', ParseUUIDPipe) movimientoId: string,
    @Body(new ZodValidationPipe(anularMovimientoPolizaSchema))
    body: AnularMovimientoPolizaInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.credito.anularMovimiento(id, movimientoId, body, version);
  }
}
