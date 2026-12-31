import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AnalisisFinancieroController } from './analisis-financiero.controller';
import { AnalisisFinancieroService } from './analisis-financiero.service';
import { InformesFinancierosService } from './informes-financieros.service';

@Module({
  imports: [DbModule],
  controllers: [AnalisisFinancieroController],
  providers: [AnalisisFinancieroService, InformesFinancierosService],
})
export class AnalisisFinancieroModule {}
