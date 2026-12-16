import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { CumplimientoService } from './cumplimiento.service';
import { CumplimientoController } from './fase63.controller';

/** Umbrales legales, calendario societario y su evidencia. */
@Module({
  imports: [DbModule, AuditModule],
  controllers: [CumplimientoController],
  providers: [CumplimientoService],
})
export class Fase63Module {}
