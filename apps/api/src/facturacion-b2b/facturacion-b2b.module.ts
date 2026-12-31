import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { FacturacionB2bController } from './facturacion-b2b.controller';
import { FacturacionB2bService } from './facturacion-b2b.service';

/** Fase 37: facturación B2B (series, ISP, retenciones, rectificativas) y transporte fiscal. */
@Module({
  imports: [ContabilidadModule, InvoicesModule],
  controllers: [FacturacionB2bController],
  providers: [FacturacionB2bService],
  exports: [FacturacionB2bService],
})
export class FacturacionB2bModule {}
