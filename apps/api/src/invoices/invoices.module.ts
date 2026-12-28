import { PlanCostesModule } from '../plan-costes/plan-costes.module';
import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { ProveedoresModule } from '../modules/proveedores/proveedores.module';
import { EFacturaService } from './efactura.service';
import { FacturacionElectronicaController } from './facturacion-electronica.controller';
import { FacturaeSigningService } from './facturae-signing.service';
import { FacturaeService } from './facturae.service';
import { GrcModule } from '../grc/grc.module';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';
import { RegistrosFiscalesService } from './registros-fiscales.service';
import { VerifactuSubmissionService } from './verifactu-submission.service';

@Module({
  imports: [
    ComplianceModule,
    ProveedoresModule,
    AprobacionesModule,
    GrcModule,
    ContabilidadModule,
    PlanCostesModule,
  ],
  controllers: [InvoicesController, FacturacionElectronicaController],
  providers: [
    InvoicesService,
    FacturaeService,
    FacturaeSigningService,
    VerifactuSubmissionService,
    EFacturaService,
    RegistrosFiscalesService,
  ],
  exports: [InvoicesService],
})
export class InvoicesModule {}
