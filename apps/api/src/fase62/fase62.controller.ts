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
  alertasFiscalesQuerySchema,
  cerrarModeloSchema,
  consultaModeloSchema,
  datosFiscalesFacturaSchema,
  ejercicio62Schema,
  libroIvaQuerySchema,
  modeloFiscalSchema,
  motivo62Schema,
  pagoModeloSchema,
  periodo62QuerySchema,
  periodoFiscalSchema,
  presentarModeloSchema,
  regimenFiscalSchema,
  retencionIrpfSchema,
  retencionesQuerySchema,
  ROLES_ADMINISTRACION,
  ROLES_LECTURA_ADMINISTRACION,
  type AlertasFiscalesQuery,
  type CerrarModeloInput,
  type ConsultaModelo,
  type DatosFiscalesFacturaInput,
  type LibroIvaQuery,
  type ModeloFiscal,
  type Motivo62Input,
  type PagoModeloInput,
  type Periodo62Query,
  type PresentarModeloInput,
  type RegimenFiscalInput,
  type RetencionIrpfInput,
  type RetencionesQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FiscalService } from './fiscal.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const anual = new ZodValidationPipe(ejercicio62Schema);
const modelo = new ZodValidationPipe(modeloFiscalSchema);
const periodo = new ZodValidationPipe(periodoFiscalSchema);

@Controller('fiscal')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class FiscalController {
  constructor(private readonly fiscal: FiscalService) {}

  @Get('regimen/:ejercicio')
  regimen(@Param('ejercicio', anual) ejercicio: number) {
    return this.fiscal.regimen(ejercicio);
  }

  @Put('regimen/:ejercicio')
  @Roles(...ROLES_ADMINISTRACION)
  fijarRegimen(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(regimenFiscalSchema)) d: RegimenFiscalInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.fijarRegimen(ejercicio, d, version, clave);
  }

  @Get('calendario/:ejercicio')
  calendario(@Param('ejercicio', anual) ejercicio: number) {
    return this.fiscal.calendario(ejercicio);
  }

  @Get('alertas')
  alertas(
    @Query(new ZodValidationPipe(alertasFiscalesQuerySchema))
    q: AlertasFiscalesQuery,
  ) {
    return this.fiscal.alertas(q);
  }

  @Get('iva/libros')
  libros(@Query(new ZodValidationPipe(libroIvaQuerySchema)) q: LibroIvaQuery) {
    return this.fiscal.libros(q);
  }

  @Get('facturas/:id')
  datosDeFactura(@Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.datosDeFactura(id);
  }

  @Put('facturas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  guardarDatosFactura(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(datosFiscalesFacturaSchema))
    d: DatosFiscalesFacturaInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.guardarDatosFactura(id, d, version, clave);
  }

  @Get('retenciones')
  retenciones(
    @Query(new ZodValidationPipe(retencionesQuerySchema)) q: RetencionesQuery,
  ) {
    return this.fiscal.listarRetenciones(q.ejercicio);
  }

  @Post('retenciones')
  @Roles(...ROLES_ADMINISTRACION)
  crearRetencion(
    @Body(new ZodValidationPipe(retencionIrpfSchema)) d: RetencionIrpfInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.crearRetencion(d, clave);
  }

  @Patch('retenciones/:id')
  @Roles(...ROLES_ADMINISTRACION)
  anularRetencion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(motivo62Schema)) d: Motivo62Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.anularRetencion(id, d, version, clave);
  }

  @Get('sii/estado')
  sii(@Query(new ZodValidationPipe(periodo62QuerySchema)) q: Periodo62Query) {
    return this.fiscal.sii(q.periodo);
  }

  @Get('conciliacion')
  conciliacion(
    @Query(new ZodValidationPipe(periodo62QuerySchema)) q: Periodo62Query,
  ) {
    return this.fiscal.conciliacion(q.periodo);
  }

  @Get('declaraciones/:id')
  declaracion(@Param('id', ParseUUIDPipe) id: string) {
    return this.fiscal.declaracion(id);
  }

  @Get('modelos/:modelo/:periodo')
  borrador(
    @Param('modelo', modelo) m: ModeloFiscal,
    @Param('periodo', periodo) p: string,
    @Query(new ZodValidationPipe(consultaModeloSchema)) q: ConsultaModelo,
  ) {
    return this.fiscal.modelo(m, p, q.devolucion);
  }

  @Post('modelos/:modelo/:periodo/cerrar')
  @Roles(...ROLES_ADMINISTRACION)
  cerrar(
    @Param('modelo', modelo) m: ModeloFiscal,
    @Param('periodo', periodo) p: string,
    @Body(new ZodValidationPipe(cerrarModeloSchema)) d: CerrarModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.cerrar(m, p, d, clave);
  }

  @Post('modelos/:modelo/:periodo/presentado')
  @Roles(...ROLES_ADMINISTRACION)
  presentar(
    @Param('modelo', modelo) m: ModeloFiscal,
    @Param('periodo', periodo) p: string,
    @Body(new ZodValidationPipe(presentarModeloSchema)) d: PresentarModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.presentar(m, p, d, version, clave);
  }

  @Post('modelos/:modelo/:periodo/reabrir')
  @Roles(...ROLES_ADMINISTRACION)
  reabrir(
    @Param('modelo', modelo) m: ModeloFiscal,
    @Param('periodo', periodo) p: string,
    @Body(new ZodValidationPipe(motivo62Schema)) d: Motivo62Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.reabrir(m, p, d, version, clave);
  }

  @Post('modelos/:modelo/:periodo/pago')
  @Roles(...ROLES_ADMINISTRACION)
  pagar(
    @Param('modelo', modelo) m: ModeloFiscal,
    @Param('periodo', periodo) p: string,
    @Body(new ZodValidationPipe(pagoModeloSchema)) d: PagoModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.fiscal.pagar(m, p, d, version, clave);
  }
}
