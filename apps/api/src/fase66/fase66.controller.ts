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
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  acuerdoMarcoSchema,
  acuerdosMarcoQuerySchema,
  anularPrecioSchema,
  bancoPreciosQuerySchema,
  decidirExcepcionSchema,
  evaluacionProveedorSchema,
  excepcionCompraSchema,
  excepcionesCompraQuerySchema,
  indicadoresComprasQuerySchema,
  indicePrecioSchema,
  periodoComprasSchema,
  precioManualSchema,
  serieIndiceSchema,
  type AcuerdoMarcoInput,
  type AcuerdosMarcoQuery,
  type AnularPrecioInput,
  type BancoPreciosQuery,
  type DecidirExcepcionInput,
  type EvaluacionProveedorInput,
  type ExcepcionCompraInput,
  type ExcepcionesCompraQuery,
  type IndicadoresComprasQuery,
  type IndicePrecioInput,
  type PrecioManualInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ComprasEstrategicasService } from './compras-estrategicas.service';
import { GestionComprasService } from './gestion-compras.service';

const vacio = new ZodValidationPipe(z.object({}).strict());
const mes = new ZodValidationPipe(periodoComprasSchema);
const serie = new ZodValidationPipe(serieIndiceSchema);

/**
 * Compra estratégica (Fase 66): banco de precios, cuadro de compras,
 * evaluación de proveedores, acuerdos marco y excepciones a la disciplina de
 * ofertas. El banco de precios lo consulta también el jefe de obra; el resto
 * es de administración y dirección.
 */
@Controller('compras')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class Fase66Controller {
  constructor(
    private readonly lectura: ComprasEstrategicasService,
    private readonly gestion: GestionComprasService,
  ) {}

  @Get('banco-precios')
  @Roles(...ROLES_INTERNOS)
  banco(
    @Query(new ZodValidationPipe(bancoPreciosQuerySchema)) q: BancoPreciosQuery,
  ) {
    return this.lectura.banco(q);
  }

  @Post('banco-precios')
  @Roles(...ROLES_ADMINISTRACION)
  precioManual(
    @Body(new ZodValidationPipe(precioManualSchema)) d: PrecioManualInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.precioManual(d, clave);
  }

  @Post('banco-precios/sincronizar')
  @Roles(...ROLES_ADMINISTRACION)
  sincronizar(
    @Body(vacio) _d: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.sincronizar(clave);
  }

  @Post('banco-precios/:id/anular')
  @Roles(...ROLES_ADMINISTRACION)
  anularPrecio(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(anularPrecioSchema)) d: AnularPrecioInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.anularPrecio(id, d, version, clave);
  }

  @Get('indices/:serie')
  @Roles(...ROLES_INTERNOS)
  indices(@Param('serie', serie) s: string) {
    return this.lectura.indices(s);
  }

  @Put('indices/:serie/:mes')
  @Roles(...ROLES_ADMINISTRACION)
  fijarIndice(
    @Param('serie', serie) s: string,
    @Param('mes', mes) periodo: string,
    @Body(new ZodValidationPipe(indicePrecioSchema)) d: IndicePrecioInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.fijarIndice(s, periodo, d, version, clave);
  }

  @Get('indicadores')
  indicadores(
    @Query(new ZodValidationPipe(indicadoresComprasQuerySchema))
    q: IndicadoresComprasQuery,
  ) {
    return this.lectura.indicadores(q.periodo);
  }

  @Post('indicadores/:mes/cerrar')
  @Roles(...ROLES_DIRECCION)
  cerrarIndicadores(
    @Param('mes', mes) periodo: string,
    @Body(vacio) _d: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.cerrarIndicadores(periodo, clave);
  }

  @Get('alertas')
  alertas() {
    return this.lectura.alertas();
  }

  @Get('proveedores/:id/evaluaciones')
  evaluaciones(@Param('id', ParseUUIDPipe) id: string) {
    return this.lectura.evaluaciones(id);
  }

  @Post('proveedores/:id/evaluaciones')
  @Roles(...ROLES_ADMINISTRACION)
  evaluar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(evaluacionProveedorSchema))
    d: EvaluacionProveedorInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.evaluar(id, d, clave);
  }

  @Get('acuerdos-marco')
  acuerdos(
    @Query(new ZodValidationPipe(acuerdosMarcoQuerySchema))
    q: AcuerdosMarcoQuery,
  ) {
    return this.lectura.acuerdos(q);
  }

  @Get('acuerdos-marco/:id')
  acuerdo(@Param('id', ParseUUIDPipe) id: string) {
    return this.lectura.acuerdo(id);
  }

  @Post('acuerdos-marco')
  @Roles(...ROLES_ADMINISTRACION)
  crearAcuerdo(
    @Body(new ZodValidationPipe(acuerdoMarcoSchema)) d: AcuerdoMarcoInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.crearAcuerdo(d, clave);
  }

  @Put('acuerdos-marco/:id')
  @Roles(...ROLES_ADMINISTRACION)
  editarAcuerdo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(acuerdoMarcoSchema)) d: AcuerdoMarcoInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.editarAcuerdo(id, d, version, clave);
  }

  @Post('acuerdos-marco/:id/activar')
  @Roles(...ROLES_DIRECCION)
  activarAcuerdo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.activarAcuerdo(id, version, clave);
  }

  @Post('acuerdos-marco/:id/cancelar')
  @Roles(...ROLES_DIRECCION)
  cancelarAcuerdo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.cancelarAcuerdo(id, version, clave);
  }

  @Get('excepciones')
  excepciones(
    @Query(new ZodValidationPipe(excepcionesCompraQuerySchema))
    q: ExcepcionesCompraQuery,
  ) {
    return this.lectura.excepciones(q);
  }

  @Post('excepciones')
  @Roles(...ROLES_ADMINISTRACION)
  pedirExcepcion(
    @Body(new ZodValidationPipe(excepcionCompraSchema)) d: ExcepcionCompraInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.pedirExcepcion(d, clave);
  }

  @Post('excepciones/:id/decidir')
  @Roles(...ROLES_DIRECCION)
  decidirExcepcion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirExcepcionSchema))
    d: DecidirExcepcionInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.gestion.decidirExcepcion(id, d, version, clave);
  }
}
