import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_LECTURA_ADMINISTRACION,
  cerrarParteVinculadaSchema,
  clasificarOperacionVinculadaSchema,
  crearContratoSocioSchema,
  crearExpedienteValorSchema,
  crearOperacionVinculadaSchema,
  crearParteVinculadaSchema,
  cuadreVinculadasQuerySchema,
  decidirContratoSocioSchema,
  decidirExpedienteValorSchema,
  decidirInteresesSchema,
  fijarLimiteVinculadasSchema,
  marcarCuentaVinculadaSchema,
  motivoVinculadasSchema,
  operacionesVinculadasQuerySchema,
  proponerInteresesSchema,
  vinculadasQuerySchema,
  type CerrarParteVinculadaInput,
  type ClasificarOperacionVinculadaInput,
  type CrearContratoSocioInput,
  type CrearExpedienteValorInput,
  type CrearOperacionVinculadaInput,
  type CrearParteVinculadaInput,
  type CuadreVinculadasQuery,
  type DecidirContratoSocioInput,
  type DecidirExpedienteValorInput,
  type DecidirInteresesInput,
  type FijarLimiteVinculadasInput,
  type MarcarCuentaVinculadaInput,
  type MotivoVinculadasInput,
  type OperacionesVinculadasQuery,
  type ProponerInteresesInput,
  type VinculadasQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CuadreVinculadasService } from './cuadre.service';
import { Fase60Service } from './fase60.service';
import { InteresesVinculadosService } from './intereses.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const deEjercicio = new ZodValidationPipe(vinculadasQuerySchema);
const motivo = new ZodValidationPipe(motivoVinculadasSchema);

/** Operaciones vinculadas y socio único (Fase 60). */
@Controller('vinculadas')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase60Controller {
  constructor(
    private readonly vinculadas: Fase60Service,
    private readonly interesesVinculados: InteresesVinculadosService,
    private readonly cuadres: CuadreVinculadasService,
  ) {}

  @Get('partes')
  partes(@Query(vacio) _query: unknown) {
    return this.vinculadas.partes();
  }

  @Post('partes')
  @Roles(...ROLES_ADMINISTRACION)
  crearParte(
    @Body(new ZodValidationPipe(crearParteVinculadaSchema))
    d: CrearParteVinculadaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.crearParte(d, clave);
  }

  @Patch('partes/:id')
  @Roles(...ROLES_ADMINISTRACION)
  cerrarParte(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cerrarParteVinculadaSchema))
    d: CerrarParteVinculadaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.cerrarParte(id, d, version, clave);
  }

  @Post('cuentas')
  @Roles(...ROLES_ADMINISTRACION)
  marcarCuenta(
    @Body(new ZodValidationPipe(marcarCuentaVinculadaSchema))
    d: MarcarCuentaVinculadaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.marcarCuenta(d, clave);
  }

  @Patch('cuentas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  retirarCuenta(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: MotivoVinculadasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.retirarCuenta(id, d, version, clave);
  }

  @Get('operaciones')
  operaciones(
    @Query(new ZodValidationPipe(operacionesVinculadasQuerySchema))
    q: OperacionesVinculadasQuery,
  ) {
    return this.vinculadas.operaciones(q);
  }

  @Post('operaciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearOperacion(
    @Body(new ZodValidationPipe(crearOperacionVinculadaSchema))
    d: CrearOperacionVinculadaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.crearOperacion(d, clave);
  }

  @Put('operaciones/clasificacion')
  @Roles(...ROLES_ADMINISTRACION)
  clasificar(
    @Body(new ZodValidationPipe(clasificarOperacionVinculadaSchema))
    d: ClasificarOperacionVinculadaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.clasificar(d, version, clave);
  }

  @Patch('operaciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  anularOperacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: MotivoVinculadasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.anularOperacion(id, d, version, clave);
  }

  @Get('resumen')
  resumen(@Query(deEjercicio) q: VinculadasQuery) {
    return this.vinculadas.resumen(q.ejercicio);
  }

  @Get('alertas')
  alertas(@Query(deEjercicio) q: VinculadasQuery) {
    return this.vinculadas.alertas(q.ejercicio);
  }

  @Get('cuadre')
  cuadre(
    @Query(new ZodValidationPipe(cuadreVinculadasQuerySchema))
    q: CuadreVinculadasQuery,
  ) {
    return this.cuadres.cuadre(q);
  }

  @Get('limites')
  limites(@Query(deEjercicio) q: VinculadasQuery) {
    return this.vinculadas.limites(q.ejercicio);
  }

  @Put('limites')
  @Roles(...ROLES_ADMINISTRACION)
  fijarLimite(
    @Body(new ZodValidationPipe(fijarLimiteVinculadasSchema))
    d: FijarLimiteVinculadasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.fijarLimite(d, version, clave);
  }

  @Get('expedientes')
  expedientes(@Query(deEjercicio) q: VinculadasQuery) {
    return this.vinculadas.expedientes(q.ejercicio);
  }

  @Post('expedientes')
  @Roles(...ROLES_ADMINISTRACION)
  crearExpediente(
    @Body(new ZodValidationPipe(crearExpedienteValorSchema))
    d: CrearExpedienteValorInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.crearExpediente(d, clave);
  }

  @Patch('expedientes/:id')
  @Roles(...ROLES_DIRECCION)
  decidirExpediente(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirExpedienteValorSchema))
    d: DecidirExpedienteValorInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.decidirExpediente(id, d, version, clave);
  }

  @Get('libro-contratos')
  libroContratos(@Query(vacio) _query: unknown) {
    return this.vinculadas.libroContratos();
  }

  @Post('libro-contratos')
  @Roles(...ROLES_ADMINISTRACION)
  crearContrato(
    @Body(new ZodValidationPipe(crearContratoSocioSchema))
    d: CrearContratoSocioInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.crearContrato(d, clave);
  }

  @Patch('libro-contratos/:id')
  @Roles(...ROLES_ADMINISTRACION)
  decidirContrato(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirContratoSocioSchema))
    d: DecidirContratoSocioInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.vinculadas.decidirContrato(id, d, version, clave);
  }

  @Get('intereses')
  intereses(@Query(deEjercicio) q: VinculadasQuery) {
    return this.interesesVinculados.listar(q.ejercicio);
  }

  @Post('intereses')
  @Roles(...ROLES_ADMINISTRACION)
  proponerIntereses(
    @Body(new ZodValidationPipe(proponerInteresesSchema))
    d: ProponerInteresesInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.interesesVinculados.proponer(d, clave);
  }

  @Patch('intereses/:id')
  @Roles(...ROLES_DIRECCION)
  decidirIntereses(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirInteresesSchema))
    d: DecidirInteresesInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.interesesVinculados.decidir(id, d, version, clave);
  }
}
