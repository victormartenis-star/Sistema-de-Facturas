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
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_LECTURA_AUDITORIA,
  abrirCuentasSchema,
  aprobarCuentasSchema,
  avanzarConfirmacionSchema,
  codigoNotaSchema,
  crearAccesoAuditorSchema,
  crearAjusteAuditoriaSchema,
  crearConfirmacionSchema,
  crearSolicitudAuditoriaSchema,
  deEjercicio64Schema,
  decidirAjusteAuditoriaSchema,
  depositarCuentasSchema,
  editarNotaSchema,
  ejercicio63Schema,
  entregarSolicitudSchema,
  formularCuentasSchema,
  motivo64Schema,
  muestraAuditoriaQuerySchema,
  resolverSolicitudSchema,
  type AbrirCuentasInput,
  type AprobarCuentasInput,
  type AvanzarConfirmacionInput,
  type CodigoNota,
  type CrearAccesoAuditorInput,
  type CrearAjusteAuditoriaInput,
  type CrearConfirmacionInput,
  type CrearSolicitudAuditoriaInput,
  type DeEjercicio64Query,
  type DecidirAjusteAuditoriaInput,
  type DepositarCuentasInput,
  type EditarNotaInput,
  type EntregarSolicitudInput,
  type FormularCuentasInput,
  type Motivo64Input,
  type MuestraAuditoriaQuery,
  type ResolverSolicitudInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { rfc5987 } from '../documents/documents.controller';
import { AuditoriaExternaService } from './auditoria-externa.service';
import { CuentasAnualesService } from './cuentas-anuales.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const anual = new ZodValidationPipe(ejercicio63Schema);
const deEjercicio = new ZodValidationPipe(deEjercicio64Schema);
const motivo = new ZodValidationPipe(motivo64Schema);

@Controller('cuentas-anuales')
@Roles(...ROLES_LECTURA_AUDITORIA)
export class CuentasAnualesController {
  constructor(private readonly cuentas: CuentasAnualesService) {}

  @Get(':ejercicio')
  consultar(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(vacio) _query: unknown,
  ) {
    return this.cuentas.consultar(ejercicio);
  }

  @Get(':ejercicio/deposito')
  deposito(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(vacio) _query: unknown,
  ) {
    return this.cuentas.deposito(ejercicio);
  }

  @Get(':ejercicio/transicion')
  @Roles(...ROLES_LECTURA_ADMINISTRACION)
  transicion(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(vacio) _query: unknown,
  ) {
    return this.cuentas.transicion(ejercicio);
  }

  @Post(':ejercicio')
  @Roles(...ROLES_ADMINISTRACION)
  abrir(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(abrirCuentasSchema)) d: AbrirCuentasInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.abrir(ejercicio, d, clave);
  }

  @Put(':ejercicio/notas/:codigo')
  @Roles(...ROLES_ADMINISTRACION)
  editarNota(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('codigo', new ZodValidationPipe(codigoNotaSchema))
    codigo: CodigoNota,
    @Body(new ZodValidationPipe(editarNotaSchema)) d: EditarNotaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.editarNota(ejercicio, codigo, d, version, clave);
  }

  @Post(':ejercicio/descartar')
  @Roles(...ROLES_ADMINISTRACION)
  descartar(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(motivo) d: Motivo64Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.descartar(ejercicio, d, version, clave);
  }

  @Post(':ejercicio/formular')
  @Roles(...ROLES_DIRECCION)
  formular(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(formularCuentasSchema)) d: FormularCuentasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.formular(ejercicio, d, version, clave);
  }

  @Post(':ejercicio/aprobar')
  @Roles(...ROLES_DIRECCION)
  aprobar(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(aprobarCuentasSchema)) d: AprobarCuentasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.aprobar(ejercicio, d, version, clave);
  }

  @Post(':ejercicio/depositar')
  @Roles(...ROLES_ADMINISTRACION)
  depositar(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(depositarCuentasSchema))
    d: DepositarCuentasInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cuentas.depositar(ejercicio, d, version, clave);
  }
}

@Controller('auditoria-externa')
@Roles(...ROLES_LECTURA_AUDITORIA)
export class AuditoriaExternaController {
  constructor(private readonly auditoria: AuditoriaExternaService) {}

  @Get('ejercicios')
  ejercicios(@Query(vacio) _query: unknown) {
    return this.auditoria.misEjercicios();
  }

  @Get('solicitudes')
  solicitudes(@Query(deEjercicio) q: DeEjercicio64Query) {
    return this.auditoria.solicitudes(q.ejercicio);
  }

  @Get('solicitudes/:id/entrega')
  entrega(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(vacio) _query: unknown,
  ) {
    return this.auditoria.entrega(id);
  }

  /** El documento entregado: el auditor no tiene acceso a `/documents`. */
  @Get('solicitudes/:id/documento')
  async documento(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(vacio) _query: unknown,
  ) {
    const { nombre, tipo, stream } = await this.auditoria.documento(id);
    return new StreamableFile(stream, {
      type: tipo,
      disposition: `attachment; filename*=UTF-8''${rfc5987(nombre)}`,
    });
  }

  @Post('solicitudes')
  @Roles(...ROLES_ADMINISTRACION)
  crearSolicitud(
    @Body(new ZodValidationPipe(crearSolicitudAuditoriaSchema))
    d: CrearSolicitudAuditoriaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.crearSolicitud(d, clave);
  }

  @Post('solicitudes/:id/entregar')
  @Roles(...ROLES_ADMINISTRACION)
  entregar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(entregarSolicitudSchema))
    d: EntregarSolicitudInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.entregar(id, d, version, clave);
  }

  @Patch('solicitudes/:id')
  @Roles(...ROLES_ADMINISTRACION)
  resolver(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resolverSolicitudSchema))
    d: ResolverSolicitudInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.resolverSolicitud(id, d, version, clave);
  }

  @Get('muestra')
  muestra(
    @Query(new ZodValidationPipe(muestraAuditoriaQuerySchema))
    q: MuestraAuditoriaQuery,
  ) {
    return this.auditoria.muestra(q);
  }

  @Get('confirmaciones')
  confirmaciones(@Query(deEjercicio) q: DeEjercicio64Query) {
    return this.auditoria.confirmaciones(q.ejercicio);
  }

  @Post('confirmaciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearConfirmacion(
    @Body(new ZodValidationPipe(crearConfirmacionSchema))
    d: CrearConfirmacionInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.crearConfirmacion(d, clave);
  }

  @Patch('confirmaciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  avanzarConfirmacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(avanzarConfirmacionSchema))
    d: AvanzarConfirmacionInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.avanzarConfirmacion(id, d, version, clave);
  }

  @Get('ajustes')
  ajustes(@Query(deEjercicio) q: DeEjercicio64Query) {
    return this.auditoria.ajustes(q.ejercicio);
  }

  @Post('ajustes')
  @Roles(...ROLES_ADMINISTRACION)
  crearAjuste(
    @Body(new ZodValidationPipe(crearAjusteAuditoriaSchema))
    d: CrearAjusteAuditoriaInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.crearAjuste(d, clave);
  }

  @Patch('ajustes/:id')
  @Roles(...ROLES_DIRECCION)
  decidirAjuste(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirAjusteAuditoriaSchema))
    d: DecidirAjusteAuditoriaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.decidirAjuste(id, d, version, clave);
  }

  @Get('accesos')
  @Roles(...ROLES_DIRECCION)
  accesos(@Query(vacio) _query: unknown) {
    return this.auditoria.accesos();
  }

  @Post('accesos')
  @Roles(...ROLES_DIRECCION)
  darAcceso(
    @Body(new ZodValidationPipe(crearAccesoAuditorSchema))
    d: CrearAccesoAuditorInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.darAcceso(d, clave);
  }

  @Post('accesos/:id/revocar')
  @Roles(...ROLES_DIRECCION)
  revocar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: Motivo64Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.auditoria.revocarAcceso(id, d, version, clave);
  }
}
