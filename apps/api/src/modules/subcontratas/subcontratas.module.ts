import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../../contabilidad/contabilidad.module';
import { ProjectSystemModule } from '../../project-system/project-system.module';
import { SubcontratasMedicionService } from './subcontratas-medicion.service';
import { AprobacionesModule } from '../../aprobaciones/aprobaciones.module';
import { ComplianceModule } from '../../compliance/compliance.module';
import { DbService } from '../../db/db.service';
import { InvoicesModule } from '../../invoices/invoices.module';
import { LaboralModule } from '../laboral/laboral.module';
import { ProveedoresModule } from '../proveedores/proveedores.module';
import { SubcontratasController } from './subcontratas.controller';
import { SubcontratasService } from './subcontratas.service';

/** Certificaciones de subcontrata y retención de garantía. */
@Module({
  imports: [
    ProveedoresModule,
    ContabilidadModule,
    ProjectSystemModule,
    InvoicesModule,
    ComplianceModule,
    AprobacionesModule,
    LaboralModule,
  ],
  controllers: [SubcontratasController],
  providers: [SubcontratasService, SubcontratasMedicionService, DbService],
})
export class SubcontratasModule {}
