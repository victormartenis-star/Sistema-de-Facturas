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
  alertasCumplimientoQuerySchema,
  calendarioSocietarioQuerySchema,
  codigoUmbralSchema,
  decidirEvaluacionSchema,
  editarObligacionSchema,
  ejercicio63Schema,
  evaluacionUmbralesSchema,
  evidenciaObligacionSchema,
  generarCalendarioSchema,
  motivo63Schema,
  umbralLegalSchema,
  umbralesQuerySchema,
  type AlertasCumplimientoQuery,
  type CalendarioSocietarioQuery,
  type CodigoUmbral,
  type DecidirEvaluacionInput,
  type EditarObligacionInput,
  type EvaluacionUmbralesInput,
  type EvidenciaObligacionInput,
  type GenerarCalendarioInput,
  type Motivo63Input,
  type UmbralLegalInput,
  type UmbralesQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CumplimientoService } from './cumplimiento.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const anual = new ZodValidationPipe(ejercicio63Schema);
const deEjercicio = new ZodValidationPipe(umbralesQuerySchema);
const motivo = new ZodValidationPipe(motivo63Schema);

@Controller('cumplimiento')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class CumplimientoController {
  constructor(private readonly cumplimiento: CumplimientoService) {}

  @Get('umbrales/alertas')
  alertas(
    @Query(new ZodValidationPipe(alertasCumplimientoQuerySchema))
    q: AlertasCumplimientoQuery,
  ) {
    return this.cumplimiento.alertas(q);
  }

  @Get('responsables')
  responsables(@Query(vacio) _query: unknown) {
    return this.cumplimiento.responsables();
  }

  @Get('umbrales')
  umbrales(@Query(deEjercicio) q: UmbralesQuery) {
    return this.cumplimiento.situacion(q.ejercicio);
  }

  @Get('umbrales/catalogo')
  catalogo(@Query(deEjercicio) q: UmbralesQuery) {
    return this.cumplimiento.catalogo(q.ejercicio);
  }

  @Put('umbrales/:ejercicio/:codigo')
  @Roles(...ROLES_ADMINISTRACION)
  fijarUmbral(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('codigo', new ZodValidationPipe(codigoUmbralSchema))
    codigo: CodigoUmbral,
    @Body(new ZodValidationPipe(umbralLegalSchema)) d: UmbralLegalInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.fijarUmbral(ejercicio, codigo, d, version, clave);
  }

  @Get('evaluaciones')
  evaluaciones(@Query(deEjercicio) q: UmbralesQuery) {
    return this.cumplimiento.evaluaciones(q.ejercicio);
  }

  @Post('evaluaciones')
  @Roles(...ROLES_ADMINISTRACION)
  proponer(
    @Body(new ZodValidationPipe(evaluacionUmbralesSchema))
    d: EvaluacionUmbralesInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.proponerEvaluacion(d, clave);
  }

  @Patch('evaluaciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  decidir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirEvaluacionSchema))
    d: DecidirEvaluacionInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.decidirEvaluacion(id, d, version, clave);
  }

  @Get('calendario')
  calendario(
    @Query(new ZodValidationPipe(calendarioSocietarioQuerySchema))
    q: CalendarioSocietarioQuery,
  ) {
    return this.cumplimiento.calendario(q);
  }

  @Post('calendario/:ejercicio')
  @Roles(...ROLES_ADMINISTRACION)
  generar(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(generarCalendarioSchema))
    d: GenerarCalendarioInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.generarCalendario(ejercicio, d, clave);
  }

  @Patch('obligaciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  editar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(editarObligacionSchema))
    d: EditarObligacionInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.editarObligacion(id, d, version, clave);
  }

  @Post('obligaciones/:id/evidencia')
  @Roles(...ROLES_ADMINISTRACION)
  evidencia(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(evidenciaObligacionSchema))
    d: EvidenciaObligacionInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.aportarEvidencia(id, d, version, clave);
  }

  @Post('obligaciones/:id/reabrir')
  @Roles(...ROLES_ADMINISTRACION)
  reabrir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: Motivo63Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.reabrir(id, d, version, clave);
  }

  /** Descartar una obligación legal es decisión de dirección. */
  @Post('obligaciones/:id/no-aplica')
  @Roles(...ROLES_DIRECCION)
  noAplica(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: Motivo63Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.cumplimiento.marcarNoAplica(id, d, version, clave);
  }
}
