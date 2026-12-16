import { Module } from '@nestjs/common';
import { AbcService } from '../co-pa/abc.service';
import { CoPaController } from '../co-pa/co-pa.controller';
import { MargenCoPaService } from '../co-pa/margen-co-pa.service';
import { AplicacionResultadoService } from './aplicacion-resultado.service';
import { CierreEjercicioController } from './cierre-ejercicio.controller';
import { CierreEjercicioService } from './cierre-ejercicio.service';
import { ConciliacionCierreController } from './conciliacion-cierre.controller';
import { ConciliacionCierreService } from './conciliacion-cierre.service';
import { ContabilidadController } from './contabilidad.controller';
import { ContabilidadService } from './contabilidad.service';

@Module({
  controllers: [
    ContabilidadController,
    CierreEjercicioController,
    ConciliacionCierreController,
    CoPaController,
  ],
  providers: [
    ContabilidadService,
    CierreEjercicioService,
    AplicacionResultadoService,
    ConciliacionCierreService,
    AbcService,
    MargenCoPaService,
  ],
  exports: [
    ContabilidadService,
    ConciliacionCierreService,
    AplicacionResultadoService,
  ],
})
export class ContabilidadModule {}
