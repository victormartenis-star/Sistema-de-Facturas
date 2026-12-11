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
  ejercicioLibroQuerySchema,
  libroOficialEstadoSchema,
  libroOficialGenerarSchema,
  libroOficialListQuerySchema,
  saldosMensualesQuerySchema,
  saldosVerificarSchema,
  ROLES_ADMINISTRACION,
  ROLES_LECTURA_ADMINISTRACION,
  type EjercicioLibroQuery,
  type LibroOficialEstadoInput,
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
