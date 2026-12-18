import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { ComprasEstrategicasService } from './compras-estrategicas.service';
import { Fase66Controller } from './fase66.controller';
import { GestionComprasService } from './gestion-compras.service';

/** Compra estratégica de obra y subcontratación (Fase 66). */
@Module({
  imports: [DbModule, AuditModule],
  controllers: [Fase66Controller],
  providers: [ComprasEstrategicasService, GestionComprasService],
})
export class Fase66Module {}
