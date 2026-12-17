import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { DocumentsModule } from '../documents/documents.module';
import { LibroMayorModule } from '../libro-mayor/libro-mayor.module';
import { AuditoriaExternaService } from './auditoria-externa.service';
import { CuentasAnualesService } from './cuentas-anuales.service';
import {
  AuditoriaExternaController,
  CuentasAnualesController,
} from './fase64.controller';

/** Cuentas anuales formuladas, depósito y soporte a la auditoría externa. */
@Module({
  imports: [
    DbModule,
    AuditModule,
    ContabilidadModule,
    DocumentsModule,
    LibroMayorModule,
  ],
  controllers: [CuentasAnualesController, AuditoriaExternaController],
  providers: [CuentasAnualesService, AuditoriaExternaService],
})
export class Fase64Module {}
