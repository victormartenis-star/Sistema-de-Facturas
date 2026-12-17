import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { DbModule } from '../db/db.module';
import { HoldingModule } from '../holding/holding.module';
import { CuadreVinculadasService } from './cuadre.service';
import { Fase60Controller } from './fase60.controller';
import { Fase60Service } from './fase60.service';
import { InteresesVinculadosService } from './intereses.service';

/** Operaciones vinculadas, expedientes, libro del socio único e intereses. */
@Module({
  imports: [DbModule, AuditModule, ContabilidadModule, HoldingModule],
  controllers: [Fase60Controller],
  providers: [
    Fase60Service,
    InteresesVinculadosService,
    CuadreVinculadasService,
  ],
})
export class Fase60Module {}
