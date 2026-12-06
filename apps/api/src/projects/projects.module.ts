import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { PlanificacionService } from './planificacion.service';
import { PlanificacionController } from './planificacion.controller';

@Module({
  controllers: [ProjectsController, PlanificacionController],
  providers: [ProjectsService, PlanificacionService],
  exports: [ProjectsService, PlanificacionService],
})
export class ProjectsModule {}
