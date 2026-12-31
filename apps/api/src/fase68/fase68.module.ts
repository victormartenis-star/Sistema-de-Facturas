import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { Fase65Module } from '../fase65/fase65.module';
import { ComercialService } from './comercial.service';
import { ComercialController } from './fase68.controller';

/** Comercial: embudo, ofertas, licitaciones y adjudicación a obra (Fase 68). */
@Module({
  imports: [DbModule, AuditModule, AprobacionesModule, Fase65Module],
  controllers: [ComercialController],
  providers: [ComercialService],
  exports: [ComercialService],
})
export class Fase68Module {}
