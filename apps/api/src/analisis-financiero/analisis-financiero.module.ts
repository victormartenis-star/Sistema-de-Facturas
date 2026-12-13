import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AnalisisFinancieroController } from './analisis-financiero.controller';
import { AnalisisFinancieroService } from './analisis-financiero.service';

@Module({
  imports: [DbModule],
  controllers: [AnalisisFinancieroController],
  providers: [AnalisisFinancieroService],
})
export class AnalisisFinancieroModule {}
