import { Module } from '@nestjs/common';
import { AprobacionesModule } from '../aprobaciones/aprobaciones.module';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { ProjectSystemController } from './project-system.controller';
import { ProjectSystemService } from './project-system.service';

/**
 * Project System: retenciones, sustitución por aval y modificados de
 * subcontrata; propuestas de liberación con aprobación multinivel (Fase 17).
 */
@Module({
  imports: [ContabilidadModule, AprobacionesModule],
  controllers: [ProjectSystemController],
  providers: [ProjectSystemService],
  exports: [ProjectSystemService],
})
export class ProjectSystemModule {}
