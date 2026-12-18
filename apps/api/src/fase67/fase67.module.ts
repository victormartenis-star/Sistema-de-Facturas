import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { ContratacionPublicaService } from './contratacion-publica.service';
import {
  ClasificacionController,
  ContratosFase67Controller,
  IndicesController,
} from './fase67.controller';
import { RevisionPreciosService } from './revision-precios.service';

/** Revisión de precios y contratación pública (Fase 67). */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule, InvoicesModule],
  controllers: [
    ContratosFase67Controller,
    IndicesController,
    ClasificacionController,
  ],
  providers: [RevisionPreciosService, ContratacionPublicaService],
})
export class Fase67Module {}
