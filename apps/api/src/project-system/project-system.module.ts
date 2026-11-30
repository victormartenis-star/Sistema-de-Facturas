import { Module } from '@nestjs/common';
import { ContabilidadModule } from '../contabilidad/contabilidad.module';
import { ProjectSystemController } from './project-system.controller';
import { ProjectSystemService } from './project-system.service';

/** Project System: retenciones, sustitución por aval y modificados de subcontrata. */
@Module({
  imports: [ContabilidadModule],
  controllers: [ProjectSystemController],
  providers: [ProjectSystemService],
})
export class ProjectSystemModule {}
