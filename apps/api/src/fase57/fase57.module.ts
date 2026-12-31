import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { SociedadesController } from './fase57.controller';
import { SociedadesService } from './sociedades.service';

/** Impuesto sobre Sociedades: base, cuota, modelos 200 y 202 y su asiento. */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule],
  controllers: [SociedadesController],
  providers: [SociedadesService],
})
export class Fase57Module {}
