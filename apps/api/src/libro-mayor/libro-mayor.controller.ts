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
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ejercicioLibroQuerySchema,
  libroOficialEstadoSchema,
  libroOficialExportQuerySchema,
  libroOficialGenerarSchema,
  libroOficialListQuerySchema,
  saldosMensualesQuerySchema,
  saldosVerificarSchema,
  ROLES_ADMINISTRACION,
  ROLES_LECTURA_ADMINISTRACION,
  type EjercicioLibroQuery,
  type LibroOficialEstadoInput,
  type LibroOficialExportQuery,
  type LibroOficialGenerarInput,
  type LibroOficialListQuery,
  type SaldosMensualesQuery,
  type SaldosVerificarInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { LibroMayorService } from './libro-mayor.service';

/**
 * Opción 4 · Tramo 53.0 — saldos mensuales precalculados, correlatividad del
 * mayor y libros oficiales. Lectura: administración y lector; generar,
 * verificar y legalizar: administración (admin, gerente, administracion).
 */
@Controller('contabilidad')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class LibroMayorController {
  constructor(private readonly service: LibroMayorService) {}

  @Get('saldos')
  saldos(
    @Query(new ZodValidationPipe(saldosMensualesQuerySchema))
    q: SaldosMensualesQuery,
  ) {
    return this.service.saldos(q);
  }

  @Post('saldos/verificar')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  verificarSaldos(
    @Body(new ZodValidationPipe(saldosVerificarSchema))
    body: SaldosVerificarInput,
  ) {
    return this.service.verificarSaldos(body.ejercicio);
  }

  @Get('correlatividad')
  correlatividad(
    @Query(new ZodValidationPipe(ejercicioLibroQuerySchema))
    q: EjercicioLibroQuery,
  ) {
    return this.service.correlatividad(q.ejercicio);
  }

  @Get('libros')
  listar(
    @Query(new ZodValidationPipe(libroOficialListQuerySchema))
    q: LibroOficialListQuery,
  ) {
    return this.service.listar(q);
  }

  @Post('libros')
  @Roles(...ROLES_ADMINISTRACION)
  generar(
    @Body(new ZodValidationPipe(libroOficialGenerarSchema))
    body: LibroOficialGenerarInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.generar(body, clave);
  }

  @Get('libros/:id')
  obtener(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.obtener(id);
  }

  @Get('libros/:id/integridad')
  integridad(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.verificarIntegridad(id);
  }

  @Get('libros/:id/exportar')
  async exportar(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(libroOficialExportQuerySchema))
    q: LibroOficialExportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const archivo = await this.service.exportar(id, q.formato);
    res.setHeader('Content-Type', archivo.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${archivo.fileName}"`,
    );
    res.setHeader('X-Content-SHA256', archivo.sha256);
    res.setHeader('X-Book-SHA256', archivo.bookHash);
    return new StreamableFile(archivo.stream);
  }

  @Post('libros/:id/estado')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  cambiarEstado(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(libroOficialEstadoSchema))
    body: LibroOficialEstadoInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.cambiarEstadoLibro(id, body, version, clave);
  }
}
