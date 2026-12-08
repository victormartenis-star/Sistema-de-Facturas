import {
  Body,
  Controller,
  Delete,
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
  CertificationCreateInput,
  CertificationInvoiceInput,
  certificationCreateSchema,
  certificationInvoiceSchema,
  csvCertificaciones,
} from '@erp/shared';
import { enviarArchivo } from '../common/archivos';
import { OperacionFinanciera } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CertificationsService } from './certifications.service';

@Controller('certifications')
export class CertificationsController {
  constructor(private readonly service: CertificationsService) {}

  @Get()
  list(@Query('projectId') projectId?: string) {
    return this.service.list(projectId || undefined);
  }

  /** Relación de certificaciones de una obra, para Excel. */
  @Get('csv')
  async csv(
    @Query('projectId', ParseUUIDPipe) projectId: string,
    @Res() res: Response,
  ) {
    const certs = await this.service.list(projectId);
    enviarArchivo(
      res,
      'certificaciones.csv',
      'text/csv',
      csvCertificaciones(certs),
    );
  }

  /** Certificación en PDF, lista para firmar por la dirección facultativa. */
  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { nombre, pdf } = await this.service.pdf(id);
    enviarArchivo(res, nombre, 'application/pdf', pdf);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(certificationCreateSchema))
    body: CertificationCreateInput,
  ) {
    return this.service.create(body);
  }

  /** Genera y aprueba la factura de venta de la certificación. */
  @Post(':id/facturar')
  @OperacionFinanciera()
  invoice(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(certificationInvoiceSchema))
    body: CertificationInvoiceInput,
  ) {
    return this.service.invoice(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }
}
