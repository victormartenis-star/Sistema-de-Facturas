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
  ROLES_DIRECCION,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_OBRA,
  accionRiesgoSchema,
  actualizarControlSchema,
  actualizarDependenciaSchema,
  actualizarRiesgoSchema,
  cerrarAccionSchema,
  coberturaSeguroSchema,
  controlSchema,
  dependenciaSchema,
  evaluacionRiesgoSchema,
  fechaRiesgosQuerySchema,
  informeRiesgosSchema,
  materializacionSchema,
  motivoRiesgoSchema,
  plantillaRiesgosSchema,
  pruebaControlSchema,
  requisitoSeguroSchema,
  riesgoSchema,
  seguimientoSiniestroSchema,
  siniestroSchema,
  type AccionRiesgoInput,
  type ActualizarControlInput,
  type ActualizarDependenciaInput,
  type ActualizarRiesgoInput,
  type CerrarAccionInput,
  type CoberturaSeguroInput,
  type ControlInput,
  type DependenciaInput,
  type EvaluacionRiesgoInput,
  type FechaRiesgosQuery,
  type InformeRiesgosInput,
  type MaterializacionInput,
  type MotivoRiesgoInput,
  type PlantillaRiesgosInput,
  type PruebaControlInput,
  type RequisitoSeguroInput,
  type RiesgoInput,
  type SeguimientoSiniestroInput,
  type SiniestroInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RiesgosService } from './riesgos.service';
import { SegurosService } from './seguros.service';

const uuid = new ParseUUIDPipe();
const fechaQ = new ZodValidationPipe(fechaRiesgosQuerySchema);

/**
 * Riesgos, controles, seguros y continuidad (Fase 72). Administración lleva el
 * registro; dirección carga el mapa, da de baja y emite el informe. El jefe de
 * obra ve los riesgos y seguros de sus obras y registra materializaciones.
 */
@Controller()
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase72Controller {
  constructor(
    private readonly r: RiesgosService,
    private readonly s: SegurosService,
  ) {}

  @Get('riesgos')
  @Roles(...ROLES_INTERNOS)
  listar(@Query(fechaQ) q: FechaRiesgosQuery) {
    return this.r.listar(q.fecha);
  }

  @Post('riesgos')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Body(new ZodValidationPipe(riesgoSchema)) d: RiesgoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.crear(d, clave);
  }

  @Post('riesgos/plantilla')
  @Roles(...ROLES_DIRECCION)
  cargarInforme(
    @Body(new ZodValidationPipe(plantillaRiesgosSchema))
    d: PlantillaRiesgosInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.cargarInforme(d, clave);
  }

  @Get('riesgos/responsables')
  responsables() {
    return this.r.responsables();
  }

  @Get('riesgos/alertas')
  @Roles(...ROLES_INTERNOS)
  alertas(@Query(fechaQ) q: FechaRiesgosQuery) {
    return this.s.alertas(q.fecha);
  }

  @Get('riesgos/informes')
  informes() {
    return this.s.informes();
  }

  @Post('riesgos/informes')
  @Roles(...ROLES_DIRECCION)
  emitirInforme(
    @Body(new ZodValidationPipe(informeRiesgosSchema)) d: InformeRiesgosInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.emitirInforme(d, clave);
  }

  @Get('riesgos/informes/:id')
  informe(@Param('id', uuid) id: string) {
    return this.s.informe(id);
  }

  @Post('riesgos/acciones/:id/cerrar')
  @Roles(...ROLES_ADMINISTRACION)
  cerrarAccion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cerrarAccionSchema)) d: CerrarAccionInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.cerrarAccion(id, d, ifMatch, clave);
  }

  @Get('riesgos/:id')
  @Roles(...ROLES_INTERNOS)
  ficha(@Param('id', uuid) id: string, @Query(fechaQ) q: FechaRiesgosQuery) {
    return this.r.ficha(id, q.fecha);
  }

  @Put('riesgos/:id')
  @Roles(...ROLES_ADMINISTRACION)
  actualizar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(actualizarRiesgoSchema))
    d: ActualizarRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.actualizar(id, d, ifMatch, clave);
  }

  @Post('riesgos/:id/cerrar')
  @Roles(...ROLES_DIRECCION)
  cerrar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoRiesgoSchema)) d: MotivoRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.cerrar(id, d, ifMatch, clave);
  }

  @Post('riesgos/:id/evaluaciones')
  @Roles(...ROLES_ADMINISTRACION)
  evaluar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(evaluacionRiesgoSchema))
    d: EvaluacionRiesgoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.evaluar(id, d, clave);
  }

  @Post('riesgos/:id/acciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearAccion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(accionRiesgoSchema)) d: AccionRiesgoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.crearAccion(id, d, clave);
  }

  @Post('riesgos/:id/materializaciones')
  @Roles(...ROLES_OBRA)
  materializar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(materializacionSchema)) d: MaterializacionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.materializar(id, d, clave);
  }

  @Get('controles')
  controles(@Query(fechaQ) q: FechaRiesgosQuery) {
    return this.r.controles(q.fecha);
  }

  @Post('controles')
  @Roles(...ROLES_ADMINISTRACION)
  crearControl(
    @Body(new ZodValidationPipe(controlSchema)) d: ControlInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.crearControl(d, clave);
  }

  @Put('controles/:id')
  @Roles(...ROLES_ADMINISTRACION)
  actualizarControl(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(actualizarControlSchema))
    d: ActualizarControlInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.actualizarControl(id, d, ifMatch, clave);
  }

  @Post('controles/:id/baja')
  @Roles(...ROLES_DIRECCION)
  bajaControl(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoRiesgoSchema)) d: MotivoRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.bajaControl(id, d, ifMatch, clave);
  }

  @Get('controles/:id/pruebas')
  pruebas(@Param('id', uuid) id: string, @Query(fechaQ) q: FechaRiesgosQuery) {
    return this.r.pruebas(id, q.fecha);
  }

  @Post('controles/:id/pruebas')
  @Roles(...ROLES_ADMINISTRACION)
  probar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(pruebaControlSchema)) d: PruebaControlInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.r.probar(id, d, clave);
  }

  @Get('seguros')
  polizas(@Query(fechaQ) q: FechaRiesgosQuery) {
    return this.s.listar(q.fecha);
  }

  @Post('seguros')
  @Roles(...ROLES_ADMINISTRACION)
  crearCobertura(
    @Body(new ZodValidationPipe(coberturaSeguroSchema)) d: CoberturaSeguroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crearCobertura(d, clave);
  }

  @Post('seguros/coberturas/:id/baja')
  @Roles(...ROLES_ADMINISTRACION)
  bajaCobertura(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoRiesgoSchema)) d: MotivoRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.bajaCobertura(id, d, ifMatch, clave);
  }

  @Post('seguros/siniestros')
  @Roles(...ROLES_ADMINISTRACION)
  abrirSiniestro(
    @Body(new ZodValidationPipe(siniestroSchema)) d: SiniestroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.abrirSiniestro(d, clave);
  }

  @Post('seguros/siniestros/:id/seguimiento')
  @Roles(...ROLES_ADMINISTRACION)
  seguirSiniestro(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(seguimientoSiniestroSchema))
    d: SeguimientoSiniestroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.seguirSiniestro(id, d, ifMatch, clave);
  }

  @Get('obras/:id/seguros')
  @Roles(...ROLES_INTERNOS)
  obra(@Param('id', uuid) id: string, @Query(fechaQ) q: FechaRiesgosQuery) {
    return this.s.obra(id, q.fecha);
  }

  @Post('obras/:id/seguros')
  @Roles(...ROLES_ADMINISTRACION)
  exigir(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(requisitoSeguroSchema)) d: RequisitoSeguroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.exigir(id, d, clave);
  }

  @Post('obras/:id/seguros/:requisitoId/baja')
  @Roles(...ROLES_DIRECCION)
  bajaRequisito(
    @Param('id', uuid) id: string,
    @Param('requisitoId', uuid) requisitoId: string,
    @Body(new ZodValidationPipe(motivoRiesgoSchema)) d: MotivoRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.bajaRequisito(id, requisitoId, d, ifMatch, clave);
  }

  @Get('continuidad')
  dependencias() {
    return this.s.dependencias();
  }

  @Post('continuidad')
  @Roles(...ROLES_ADMINISTRACION)
  crearDependencia(
    @Body(new ZodValidationPipe(dependenciaSchema)) d: DependenciaInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.crearDependencia(d, clave);
  }

  @Put('continuidad/:id')
  @Roles(...ROLES_ADMINISTRACION)
  actualizarDependencia(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(actualizarDependenciaSchema))
    d: ActualizarDependenciaInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.actualizarDependencia(id, d, ifMatch, clave);
  }

  @Post('continuidad/:id/baja')
  @Roles(...ROLES_DIRECCION)
  bajaDependencia(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(motivoRiesgoSchema)) d: MotivoRiesgoInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.bajaDependencia(id, d, ifMatch, clave);
  }
}
