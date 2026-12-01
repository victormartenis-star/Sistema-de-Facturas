import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  anularDeterioroFondoComercioSchema,
  anularEliminacionIntragrupoSchema,
  aplicarEliminacionesSchema,
  deterioroFondoComercioCreateSchema,
  exportarNofcacQuerySchema,
  periodoConsolidacionSchema,
  type AnularDeterioroFondoComercioInput,
  type AnularEliminacionIntragrupoInput,
  type AplicarEliminacionesInput,
  type DeterioroFondoComercioCreateInput,
  type ExportarNofcacQuery,
  type PeriodoConsolidacion,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { GroupReportingService } from './group-reporting.service';

/**
 * Group Reporting avanzado (Fase 18). Lectura: admin, gerente,
 * administración y lector; aplicar/anular eliminaciones y deterioros: admin
 * y gerente (con `Idempotency-Key` e `If-Match`).
 */
@Controller('holding/grupos/:id')
@Roles('admin', 'gerente', 'administracion', 'lector')
export class GroupReportingController {
  constructor(private readonly service: GroupReportingService) {}

  /** Casación documento a documento con la diferencia explicada por clase. */
  @Get('intercompania/casacion')
  casacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.casacion(id, q);
  }

  @Get('intercompania/eliminaciones')
  eliminaciones(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.eliminaciones(id, q);
  }

  @Post('intercompania/eliminaciones')
  @Roles('admin', 'gerente')
  @Idempotente()
  @HttpCode(200)
  aplicar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(aplicarEliminacionesSchema))
    body: AplicarEliminacionesInput,
  ) {
    return this.service.aplicarEliminaciones(id, body);
  }

  @Post('intercompania/eliminaciones/:eliminacionId/anular')
  @Roles('admin', 'gerente')
  @Idempotente()
  @HttpCode(200)
  anularEliminacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eliminacionId', ParseUUIDPipe) eliminacionId: string,
    @Body(new ZodValidationPipe(anularEliminacionIntragrupoSchema))
    body: AnularEliminacionIntragrupoInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.anularEliminacion(id, eliminacionId, body, version);
  }

  @Get('fondo-comercio')
  fondoComercio(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.fondoComercio(id, q);
  }

  @Get('fondo-comercio/deterioros')
  deterioros(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.deterioros(id);
  }

  @Post('fondo-comercio/deterioros')
  @Roles('admin', 'gerente')
  @Idempotente()
  registrarDeterioro(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(deterioroFondoComercioCreateSchema))
    body: DeterioroFondoComercioCreateInput,
  ) {
    return this.service.registrarDeterioro(id, body);
  }

  @Post('fondo-comercio/deterioros/:deterioroId/anular')
  @Roles('admin', 'gerente')
  @Idempotente()
  @HttpCode(200)
  anularDeterioro(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deterioroId', ParseUUIDPipe) deterioroId: string,
    @Body(new ZodValidationPipe(anularDeterioroFondoComercioSchema))
    body: AnularDeterioroFondoComercioInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.anularDeterioro(id, deterioroId, body, version);
  }

  /** Balance y PyG consolidados con los epígrafes NOFCAC (RD 1159/2010). */
  @Get('nofcac')
  nofcac(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.nofcac(id, q);
  }

  @Get('nofcac/exportar')
  async exportarNofcac(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(exportarNofcacQuerySchema))
    q: ExportarNofcacQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.service.exportarNofcac(id, q);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.fileName}"`,
    );
    res.setHeader('X-Content-SHA256', out.sha256);
    return out.body;
  }
}
