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
import { z } from 'zod';
import {
  facturaB2bCreateSchema,
  facturaB2bRectificarSchema,
  serieFacturacionCreateSchema,
  transporteAnularSchema,
  transporteCreateSchema,
  transporteEntregarSchema,
  transporteVincularSchema,
} from '@erp/shared';
import { Roles, ROLES_ADMINISTRACION, ROLES_OBRA } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FacturacionB2bService } from './facturacion-b2b.service';

const filtroTransportes = z.object({ obraId: z.string().uuid().optional() });

/**
 * Fase 37: facturación B2B y transporte fiscal. Lectura para administración
 * y lector; emitir, rectificar y vincular transporte con factura son
 * operaciones financieras (admin, gerente, administración). La operativa de
 * transporte (alta, expedición, entrega) la hace también el rol `obra` en sus
 * obras.
 */
@Controller('facturacion-b2b')
@Roles('admin', 'gerente', 'administracion', 'lector')
export class FacturacionB2bController {
  constructor(private readonly service: FacturacionB2bService) {}

  @Get('series')
  series() {
    return this.service.series();
  }

  @Post('series')
  @Roles(...ROLES_ADMINISTRACION)
  crearSerie(
    @Body(new ZodValidationPipe(serieFacturacionCreateSchema))
    body: z.output<typeof serieFacturacionCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearSerie(body, clave);
  }

  @Get('facturas')
  facturas() {
    return this.service.facturas();
  }

  @Get('facturas/:id')
  factura(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.factura(id);
  }

  @Post('facturas')
  @Roles(...ROLES_ADMINISTRACION)
  crearFactura(
    @Body(new ZodValidationPipe(facturaB2bCreateSchema))
    body: z.output<typeof facturaB2bCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearFactura(body, clave);
  }

  @Post('facturas/:id/emitir')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  emitir(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.emitir(id, version, clave);
  }

  @Post('facturas/:id/rectificar')
  @Roles(...ROLES_ADMINISTRACION)
  rectificar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(facturaB2bRectificarSchema))
    body: z.output<typeof facturaB2bRectificarSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.rectificar(id, body, version, clave);
  }

  @Post('facturas/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anularBorrador(id, version, clave);
  }

  @Get('transportes')
  @Roles('admin', 'gerente', 'administracion', 'lector', 'obra')
  transportes(
    @Query(new ZodValidationPipe(filtroTransportes))
    q: z.output<typeof filtroTransportes>,
  ) {
    return this.service.transportes(q.obraId);
  }

  @Get('transportes/:id')
  @Roles('admin', 'gerente', 'administracion', 'lector', 'obra')
  transporte(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.transporte(id);
  }

  @Post('transportes')
  @Roles(...ROLES_OBRA)
  crearTransporte(
    @Body(new ZodValidationPipe(transporteCreateSchema))
    body: z.output<typeof transporteCreateSchema>,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearTransporte(body, clave);
  }

  @Post('transportes/:id/expedir')
  @HttpCode(200)
  @Roles(...ROLES_OBRA)
  expedir(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.expedir(id, version, clave);
  }

  @Post('transportes/:id/entregar')
  @HttpCode(200)
  @Roles(...ROLES_OBRA)
  entregar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(transporteEntregarSchema))
    body: z.output<typeof transporteEntregarSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.entregar(id, body.fechaEntrega, version, clave);
  }

  @Post('transportes/:id/anular')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  anularTransporte(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(transporteAnularSchema))
    body: z.output<typeof transporteAnularSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.anularTransporte(id, body.motivo, version, clave);
  }

  @Post('transportes/:id/vincular-factura')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  vincular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(transporteVincularSchema))
    body: z.output<typeof transporteVincularSchema>,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.vincularFactura(id, body.facturaB2bId, version, clave);
  }
}
