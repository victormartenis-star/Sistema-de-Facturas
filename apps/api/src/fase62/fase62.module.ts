import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { FiscalController } from './fase62.controller';
import { FiscalService } from './fiscal.service';

/** IVA, SII y retenciones: libros, modelos y conciliación con el mayor. */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [FiscalController],
  providers: [FiscalService],
})
export class Fase62Module {}
