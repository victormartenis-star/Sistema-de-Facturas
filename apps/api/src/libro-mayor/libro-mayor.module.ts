import { Module } from '@nestjs/common';
import { LibroMayorController } from './libro-mayor.controller';
import { LibroMayorService } from './libro-mayor.service';

/**
 * Opción 4 · Tramo 53.0: saldos mensuales precalculados, correlatividad del
 * mayor y libros oficiales. La numeración y los saldos se mantienen desde
 * `ContabilidadService` con las funciones de `saldos-mensuales.ts`.
 */
@Module({
  controllers: [LibroMayorController],
  providers: [LibroMayorService],
  exports: [LibroMayorService],
})
export class LibroMayorModule {}
