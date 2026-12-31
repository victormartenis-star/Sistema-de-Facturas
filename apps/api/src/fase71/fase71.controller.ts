import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  actualizarPosicionSchema,
  cancelarPosicionSchema,
  cierreFinancieroSchema,
  colocacionSchema,
  colocacionesQuerySchema,
  covenantSchema,
  evaluarCovenantsSchema,
  excedentesQuerySchema,
  fechaBancosQuerySchema,
  importarCirbeSchema,
  liquidarColocacionSchema,
  motivoBancosSchema,
  posicionBancariaSchema,
  type ActualizarPosicionInput,
  type CancelarPosicionInput,
  type CierreFinancieroInput,
  type ColocacionInput,
  type ColocacionesQuery,
  type CovenantInput,
  type EvaluarCovenantsInput,
  type ExcedentesQuery,
  type FechaBancosQuery,
  type ImportarCirbeInput,
  type LiquidarColocacionInput,
  type MotivoBancosInput,
  type PosicionBancariaInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { BancosService } from './bancos.service';
import { CovenantsService } from './covenants.service';

const uuid = new ParseUUIDPipe();
const fechaQ = new ZodValidationPipe(fechaBancosQuerySchema);
const motivo = new ZodValidationPipe(motivoBancosSchema);

/**
 * Financiación bancaria, pool y covenants (Fase 71). Administración registra
 * posiciones, covenants, informes CIRBE y cierres financieros, y propone
 * colocaciones; las decide otra persona aprobadora.
 */
@Controller('bancos')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase71Controller {
  constructor(
    private readonly s: BancosService,
    private readonly c: CovenantsService,
  ) {}

  @Get('pool')
  pool(@Query(fechaQ) q: FechaBancosQuery) {
    return this.s.pool(q.fecha);
  }

  @Get('pack')
  pack(@Query(fechaQ) q: FechaBancosQuery) {
    return this.s.pack(q.fecha);
  }

  @Get('alertas')
  alertas(@Query(fechaQ) q: FechaBancosQuery) {
    return this.s.alertas(q.fecha);
  }

  @Post('posiciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearPosicion(
    @Body(new ZodValidationPipe(posicionBancariaSchema))
    d: PosicionBancariaInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crearPosicion(d, clave);
  }

  @Get('posiciones/:id')
  posicion(@Param('id', uuid) id: string, @Query(fechaQ) q: FechaBancosQuery) {
    return this.s.posicion(id, q.fecha);
  }

  @Put('posiciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  actualizarPosicion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(actualizarPosicionSchema))
    d: ActualizarPosicionInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.actualizarPosicion(id, d, ifMatch, clave);
  }

  @Post('posiciones/:id/cancelar')
  @Roles(...ROLES_ADMINISTRACION)
  cancelarPosicion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelarPosicionSchema))
    d: CancelarPosicionInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.cancelarPosicion(id, d, ifMatch, clave);
  }

  /* covenants */

  @Get('covenants')
  covenants() {
    return this.c.listar();
  }

  @Post('covenants')
  @Roles(...ROLES_ADMINISTRACION)
  crearCovenant(
    @Body(new ZodValidationPipe(covenantSchema)) d: CovenantInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.c.crear(d, clave);
  }

  @Post('covenants/evaluar')
  @Roles(...ROLES_ADMINISTRACION)
  evaluarCovenants(
    @Body(new ZodValidationPipe(evaluarCovenantsSchema))
    d: EvaluarCovenantsInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.c.evaluar(d, clave);
  }

  @Get('covenants/proyeccion')
  proyeccion() {
    return this.c.proyeccion();
  }

  @Get('covenants/:id')
  covenant(@Param('id', uuid) id: string) {
    return this.c.pruebas(id);
  }

  @Post('covenants/:id/baja')
  @Roles(...ROLES_ADMINISTRACION)
  bajaCovenant(
    @Param('id', uuid) id: string,
    @Body(motivo) d: MotivoBancosInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.c.darDeBaja(id, d, ifMatch, clave);
  }

  /* CIRBE */

  @Get('cirbe')
  informesCirbe() {
    return this.s.informesCirbe();
  }

  @Post('cirbe/importar')
  @Roles(...ROLES_ADMINISTRACION)
  importarCirbe(
    @Body(new ZodValidationPipe(importarCirbeSchema)) d: ImportarCirbeInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.importarCirbe(d, clave);
  }

  @Get('cirbe/:id')
  informeCirbe(@Param('id', uuid) id: string) {
    return this.s.informeCirbe(id);
  }

  /* cierre financiero */

  @Get('cierre')
  previsionCierre(
    @Query(new ZodValidationPipe(cierreFinancieroSchema.pick({ fecha: true })))
    q: CierreFinancieroInput,
  ) {
    return this.s.previsionCierre(q);
  }

  @Post('cierre')
  @Roles(...ROLES_ADMINISTRACION)
  cierre(
    @Body(new ZodValidationPipe(cierreFinancieroSchema))
    d: CierreFinancieroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.cierre(d, clave);
  }

  /* excedentes */

  @Get('excedentes')
  excedentes(
    @Query(new ZodValidationPipe(excedentesQuerySchema)) q: ExcedentesQuery,
  ) {
    return this.s.excedentes(q);
  }

  @Get('colocaciones')
  colocaciones(
    @Query(new ZodValidationPipe(colocacionesQuerySchema)) q: ColocacionesQuery,
  ) {
    return this.s.colocaciones(q);
  }

  @Post('colocaciones')
  @Roles(...ROLES_ADMINISTRACION)
  proponer(
    @Body(new ZodValidationPipe(colocacionSchema)) d: ColocacionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.proponerColocacion(d, clave);
  }

  @Post('colocaciones/:id/aprobar')
  @Roles(...ROLES_APROBADOR)
  aprobar(
    @Param('id', uuid) id: string,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobarColocacion(id, ifMatch, clave);
  }

  @Post('colocaciones/:id/rechazar')
  @Roles(...ROLES_APROBADOR)
  rechazar(
    @Param('id', uuid) id: string,
    @Body(motivo) d: MotivoBancosInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.rechazarColocacion(id, d, ifMatch, clave);
  }

  @Post('colocaciones/:id/liquidar')
  @Roles(...ROLES_ADMINISTRACION)
  liquidar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(liquidarColocacionSchema))
    d: LiquidarColocacionInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.liquidarColocacion(id, d, ifMatch, clave);
  }

  @Post('colocaciones/:id/anular')
  @Roles(...ROLES_APROBADOR)
  anular(
    @Param('id', uuid) id: string,
    @Body(motivo) d: MotivoBancosInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.anularColocacion(id, d, ifMatch, clave);
  }
}
