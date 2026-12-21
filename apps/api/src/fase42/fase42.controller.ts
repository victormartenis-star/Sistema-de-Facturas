import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  costeEquipoQuerySchema,
  estudioCancelacionSchema,
  estudioCompraSchema,
  estudiosLeasingQuerySchema,
  fechaOpcionalQuerySchema,
  leasingSchema,
  rechazarEstudioSchema,
  vincularSeguroSchema,
  type CosteEquipoQuery,
  type EstudioCancelacionInput,
  type EstudioCompraInput,
  type EstudiosLeasingQuery,
  type FechaOpcionalQuery,
  type LeasingInput,
  type RechazarEstudioInput,
  type VincularSeguroInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { EquiposLeasingService } from './equipos-leasing.service';

const uuid = new ParseUUIDPipe();
const fechaQ = new ZodValidationPipe(fechaOpcionalQuerySchema);

/**
 * Equipos (Fase 42): leasing, estudios de compra frente a leasing y de
 * cancelación, coste total y horario, previsión de revisiones y seguros de
 * flota. Administración registra y propone; decide otra persona aprobadora.
 */
@Controller()
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase42Controller {
  constructor(private readonly s: EquiposLeasingService) {}

  @Get('leasing')
  leasings(@Query(fechaQ) q: FechaOpcionalQuery) {
    return this.s.leasings(q.fecha);
  }

  @Get('leasing/resumen')
  resumen(@Query(fechaQ) q: FechaOpcionalQuery) {
    return this.s.resumen(q.fecha);
  }

  @Get('leasing/estudios')
  estudios(
    @Query(new ZodValidationPipe(estudiosLeasingQuerySchema))
    q: EstudiosLeasingQuery,
  ) {
    return this.s.estudios(q);
  }

  @Get('leasing/estudios/:id')
  estudio(@Param('id', uuid) id: string) {
    return this.s.estudio(id);
  }

  @Post('leasing/estudios')
  @Roles(...ROLES_ADMINISTRACION)
  proponerCompra(
    @Body(new ZodValidationPipe(estudioCompraSchema)) d: EstudioCompraInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.proponerCompra(d, clave);
  }

  @Post('leasing/estudios/:id/aprobar')
  @Roles(...ROLES_APROBADOR)
  aprobar(
    @Param('id', uuid) id: string,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobar(id, ifMatch, clave);
  }

  @Post('leasing/estudios/:id/rechazar')
  @Roles(...ROLES_APROBADOR)
  rechazar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(rechazarEstudioSchema)) d: RechazarEstudioInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.rechazar(id, d, ifMatch, clave);
  }

  @Get('leasing/:id')
  leasing(@Param('id', uuid) id: string, @Query(fechaQ) q: FechaOpcionalQuery) {
    return this.s.leasing(id, q.fecha);
  }

  @Post('leasing')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(leasingSchema)) d: LeasingInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crear(d, clave);
  }

  @Post('leasing/:id/estudio-cancelacion')
  @Roles(...ROLES_ADMINISTRACION)
  proponerCancelacion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(estudioCancelacionSchema))
    d: EstudioCancelacionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.proponerCancelacion(id, d, clave);
  }

  @Get('flota/equipos/:id/coste-total')
  costeEquipo(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(costeEquipoQuerySchema)) q: CosteEquipoQuery,
  ) {
    return this.s.costeEquipo(id, q);
  }

  @Get('flota/equipos/:id/prevision')
  prevision(
    @Param('id', uuid) id: string,
    @Query(fechaQ) q: FechaOpcionalQuery,
  ) {
    return this.s.prevision(id, q.fecha);
  }

  @Get('flota/seguros')
  segurosFlota(@Query(fechaQ) q: FechaOpcionalQuery) {
    return this.s.segurosFlota(q.fecha);
  }

  @Post('flota/seguros/:id/equipo')
  @Roles(...ROLES_ADMINISTRACION)
  vincularSeguro(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(vincularSeguroSchema)) d: VincularSeguroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.vincularSeguro(id, d, ifMatch, clave);
  }
}
