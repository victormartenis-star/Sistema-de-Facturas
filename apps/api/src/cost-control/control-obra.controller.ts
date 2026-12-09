import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  consultaControlObraSchema,
  decisionModificacionSchema,
  evaluarControlObraSchema,
  modificacionPresupuestoCreateSchema,
  reconocerAlertaSchema,
  rechazoModificacionSchema,
  umbralesObraSchema,
  type ConsultaControlObraInput,
  type DecisionModificacionInput,
  type EvaluarControlObraInput,
  type ModificacionPresupuestoCreateInput,
  type RechazoModificacionInput,
  type ReconocerAlertaInput,
  type UmbralesObraInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ControlObraService } from './control-obra.service';

/**
 * Opción 2 · Tramo 2 — Control presupuestario por obra. Lectura: admin,
 * gerente, administración, lector y jefe de obra (solo sus obras, 404 en
 * las demás). Preparar o anular modificaciones, evaluar el mes y reconocer
 * alertas: admin, gerente y administración. Aprobar o rechazar
 * modificaciones y fijar umbrales: admin y gerente (con SoD al decidir).
 */
@Controller('control-presupuestario')
@Roles('admin', 'gerente', 'administracion', 'lector', 'obra')
export class ControlObraController {
  constructor(private readonly service: ControlObraService) {}

  @Get('obras/:id')
  consultar(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(consultaControlObraSchema))
    q: ConsultaControlObraInput,
  ) {
    return this.service.consultar(id, q);
  }

  /** Opción 2 · Tramo 3: desglose por capítulo (en vivo o a fin de mes). */
  @Get('obras/:id/capitulos')
  capitulos(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(consultaControlObraSchema))
    q: ConsultaControlObraInput,
  ) {
    return this.service.desglose(id, q);
  }

  @Get('obras/:id/umbrales')
  umbrales(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.umbrales(id);
  }

  @Put('obras/:id/umbrales')
  @Roles('admin', 'gerente')
  fijarUmbrales(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(umbralesObraSchema)) body: UmbralesObraInput,
    @Headers('if-match') version: string | undefined,
  ) {
    return this.service.fijarUmbrales(id, body, version);
  }

  @Get('obras/:id/modificaciones')
  modificaciones(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.modificaciones(id);
  }

  @Post('obras/:id/modificaciones')
  @Roles('admin', 'gerente', 'administracion')
  crearModificacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(modificacionPresupuestoCreateSchema))
    body: ModificacionPresupuestoCreateInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.crearModificacion(id, body, clave);
  }

  @Get('modificaciones/:id')
  modificacion(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.modificacion(id);
  }

  @Post('modificaciones/:id/aprobar')
  @HttpCode(200)
  @Roles('admin', 'gerente')
  aprobar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decisionModificacionSchema))
    body: DecisionModificacionInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.decidirModificacion(
      id,
      'aprobar',
      body.motivo,
      version,
      clave,
    );
  }

  @Post('modificaciones/:id/rechazar')
  @HttpCode(200)
  @Roles('admin', 'gerente')
  rechazar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rechazoModificacionSchema))
    body: RechazoModificacionInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.decidirModificacion(
      id,
      'rechazar',
      body.motivo,
      version,
      clave,
    );
  }

  @Post('modificaciones/:id/anular')
  @HttpCode(200)
  @Roles('admin', 'gerente', 'administracion')
  anular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rechazoModificacionSchema))
    body: RechazoModificacionInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.decidirModificacion(
      id,
      'anular',
      body.motivo,
      version,
      clave,
    );
  }

  @Get('obras/:id/fotos')
  fotos(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.fotos(id);
  }

  @Post('obras/:id/evaluar')
  @Roles('admin', 'gerente', 'administracion')
  evaluar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(evaluarControlObraSchema))
    body: EvaluarControlObraInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.evaluar(id, body, clave);
  }

  @Get('obras/:id/alertas')
  alertas(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.alertas(id);
  }

  @Post('alertas/:id/reconocer')
  @HttpCode(200)
  @Roles('admin', 'gerente', 'administracion')
  reconocer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reconocerAlertaSchema))
    body: ReconocerAlertaInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    return this.service.reconocerAlerta(id, body.nota, version, clave);
  }
}
