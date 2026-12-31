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
  efacturaAcuseSchema,
  efacturaAnularSchema,
  efacturaEnvioSchema,
  efacturasQuerySchema,
  registroFiscalCreateSchema,
  registroFiscalRespuestaSchema,
  registrosFiscalesQuerySchema,
  type EFacturaAcuseInput,
  type EFacturaAnularInput,
  type EFacturaEnvioInput,
  type EFacturasQuery,
  type RegistroFiscalCreateInput,
  type RegistroFiscalRespuestaInput,
  type RegistrosFiscalesQuery,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { EFacturaService } from './efactura.service';
import { RegistrosFiscalesService } from './registros-fiscales.service';

/**
 * Fase 28: e-factura (Facturae) con validación previa, estado de envío y
 * acuse, y libro de registros fiscales SII / VeriFactu con huella
 * encadenada, remisión, respuesta, reintento y subsanación. Las mutaciones
 * son de admin, gerente y administración; las lecturas respetan la
 * visibilidad por obra.
 */
@Controller()
export class FacturacionElectronicaController {
  constructor(
    private readonly efactura: EFacturaService,
    private readonly registros: RegistrosFiscalesService,
  ) {}

  /* ── e-factura ── */

  @Get('invoices/:id/efactura/validacion')
  validar(@Param('id', ParseUUIDPipe) id: string) {
    return this.efactura.validar(id);
  }

  /** Genera (o devuelve la viva, `reutilizada: true`) la e-factura de la factura. */
  @Post('invoices/:id/efactura')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  generar(@Param('id', ParseUUIDPipe) id: string) {
    return this.efactura.generar(id);
  }

  @Get('efacturas')
  listEFacturas(
    @Query(new ZodValidationPipe(efacturasQuerySchema)) q: EFacturasQuery,
  ) {
    return this.efactura.list(q);
  }

  @Get('efacturas/:id')
  getEFactura(@Param('id', ParseUUIDPipe) id: string) {
    return this.efactura.get(id);
  }

  @Get('efacturas/:id/xml')
  async xml(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { xml, fileName, sha256 } = await this.efactura.xml(id);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Content-SHA256', sha256);
    return xml;
  }

  @Post('efacturas/:id/envio')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  enviar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(efacturaEnvioSchema)) body: EFacturaEnvioInput,
    @VersionEsperada() version?: number,
  ) {
    return this.efactura.enviar(id, body, version);
  }

  @Post('efacturas/:id/acuse')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  acuse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(efacturaAcuseSchema)) body: EFacturaAcuseInput,
    @VersionEsperada() version?: number,
  ) {
    return this.efactura.acuse(id, body, version);
  }

  @Post('efacturas/:id/anular')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(efacturaAnularSchema))
    body: EFacturaAnularInput,
    @VersionEsperada() version?: number,
  ) {
    return this.efactura.anular(id, body, version);
  }

  /* ── registro fiscal SII / VeriFactu ── */

  @Get('registros-fiscales')
  listRegistros(
    @Query(new ZodValidationPipe(registrosFiscalesQuerySchema))
    q: RegistrosFiscalesQuery,
  ) {
    return this.registros.list(q);
  }

  /** Integridad de la cadena VeriFactu (recalcula todas las huellas). */
  @Get('registros-fiscales/verificar')
  @Roles(...ROLES_ADMINISTRACION)
  verificar() {
    return this.registros.verificar();
  }

  @Get('registros-fiscales/:id')
  getRegistro(@Param('id', ParseUUIDPipe) id: string) {
    return this.registros.get(id);
  }

  @Post('registros-fiscales')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  crearRegistro(
    @Body(new ZodValidationPipe(registroFiscalCreateSchema))
    body: RegistroFiscalCreateInput,
  ) {
    return this.registros.crear(body);
  }

  @Post('registros-fiscales/:id/remitir')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  remitir(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version?: number,
  ) {
    return this.registros.remitir(id, version);
  }

  @Post('registros-fiscales/:id/respuesta')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  @HttpCode(200)
  respuesta(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(registroFiscalRespuestaSchema))
    body: RegistroFiscalRespuestaInput,
    @VersionEsperada() version?: number,
  ) {
    return this.registros.respuesta(id, body, version);
  }

  @Post('registros-fiscales/:id/subsanar')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  subsanar(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version?: number,
  ) {
    return this.registros.subsanar(id, version);
  }
}
