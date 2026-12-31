import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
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
  ROLES_LECTURA_ADMINISTRACION,
  ajusteFiscalSchema,
  ajustesFiscalesQuerySchema,
  cerrar200Schema,
  cerrar202Schema,
  conciliacionSociedadesQuerySchema,
  decidirAjusteFiscalSchema,
  decisionesSociedadesQuerySchema,
  ejercicio57Schema,
  estadoSociedadesQuerySchema,
  motivo62Schema,
  pagoModeloSchema,
  parametrosSociedadesSchema,
  periodoFraccionadoSchema,
  presentarModeloSchema,
  saldoFiscalSchema,
  simuladorSociedadesSchema,
  type AjusteFiscalInput,
  type AjustesFiscalesQuery,
  type Cerrar200Input,
  type Cerrar202Input,
  type ConciliacionSociedadesQuery,
  type DecidirAjusteFiscalInput,
  type DecisionesSociedades,
  type EstadoSociedadesQuery,
  type Motivo62Input,
  type PagoModeloInput,
  type ParametrosSociedadesInput,
  type PeriodoFraccionado,
  type PresentarModeloInput,
  type SaldoFiscalInput,
  type SimuladorSociedadesInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SociedadesService } from './sociedades.service';

// Una escritura no admite filtros en la URL: son datos de toda la empresa.
const vacio = new ZodValidationPipe(z.object({}).strict());
const anual = new ZodValidationPipe(ejercicio57Schema);
const pago = new ZodValidationPipe(periodoFraccionadoSchema);
const motivo = new ZodValidationPipe(motivo62Schema);
const presentacion = new ZodValidationPipe(presentarModeloSchema);
const ingreso = new ZodValidationPipe(pagoModeloSchema);

const del200 = (ejercicio: number) => ({
  modelo: '200' as const,
  ejercicio,
  periodo: String(ejercicio),
});
const del202 = (ejercicio: number, periodo: PeriodoFraccionado) => ({
  modelo: '202' as const,
  ejercicio,
  periodo,
});

@Controller('fiscal')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class SociedadesController {
  constructor(private readonly sociedades: SociedadesService) {}

  @Get('parametros/:ejercicio')
  parametros(@Param('ejercicio', anual) ejercicio: number) {
    return this.sociedades.parametros(ejercicio);
  }

  @Put('parametros/:ejercicio')
  @Roles(...ROLES_ADMINISTRACION)
  fijarParametros(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(parametrosSociedadesSchema))
    d: ParametrosSociedadesInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.fijarParametros(ejercicio, d, version, clave);
  }

  @Get('ajustes')
  ajustes(
    @Query(new ZodValidationPipe(ajustesFiscalesQuerySchema))
    q: AjustesFiscalesQuery,
  ) {
    return this.sociedades.listarAjustes(q.ejercicio);
  }

  @Post('ajustes')
  @Roles(...ROLES_ADMINISTRACION)
  crearAjuste(
    @Body(new ZodValidationPipe(ajusteFiscalSchema)) d: AjusteFiscalInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.crearAjuste(d, clave);
  }

  @Patch('ajustes/:id')
  @Roles(...ROLES_ADMINISTRACION)
  decidirAjuste(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decidirAjusteFiscalSchema))
    d: DecidirAjusteFiscalInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.decidirAjuste(id, d, version, clave);
  }

  @Get('reservas')
  reservas() {
    return this.sociedades.listarSaldos();
  }

  @Post('reservas')
  @Roles(...ROLES_ADMINISTRACION)
  crearReserva(
    @Body(new ZodValidationPipe(saldoFiscalSchema)) d: SaldoFiscalInput,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.crearSaldo(d, clave);
  }

  @Patch('reservas/:id')
  @Roles(...ROLES_ADMINISTRACION)
  anularReserva(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(motivo) d: Motivo62Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.anularSaldo(id, d, version, clave);
  }

  /** Cálculo sin escritura: por eso no pide Idempotency-Key. */
  @Post('simulador')
  @HttpCode(200)
  @Roles(...ROLES_ADMINISTRACION)
  simular(
    @Body(new ZodValidationPipe(simuladorSociedadesSchema))
    d: SimuladorSociedadesInput,
    @Query(vacio) _query: unknown,
  ) {
    return this.sociedades.simular(d);
  }

  /** Estado de los 202 y el 200 con sus alertas. */
  @Get(':ejercicio/sociedades')
  estado(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(new ZodValidationPipe(estadoSociedadesQuerySchema))
    q: EstadoSociedadesQuery,
  ) {
    return this.sociedades.estado(ejercicio, q.diasAviso);
  }

  @Get(':ejercicio/conciliacion')
  conciliacion(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(new ZodValidationPipe(conciliacionSociedadesQuerySchema))
    q: ConciliacionSociedadesQuery,
  ) {
    return this.sociedades.conciliacion(ejercicio, q.mes);
  }

  @Get(':ejercicio/modelo-200')
  modelo200(
    @Param('ejercicio', anual) ejercicio: number,
    @Query(new ZodValidationPipe(decisionesSociedadesQuerySchema))
    q: DecisionesSociedades,
  ) {
    return this.sociedades.modelo200(ejercicio, q);
  }

  @Post(':ejercicio/modelo-200/cerrar')
  @Roles(...ROLES_ADMINISTRACION)
  cerrar200(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(new ZodValidationPipe(cerrar200Schema)) d: Cerrar200Input,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.cerrar200(ejercicio, d, clave);
  }

  @Post(':ejercicio/modelo-200/presentado')
  @Roles(...ROLES_ADMINISTRACION)
  presentar200(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(presentacion) d: PresentarModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.presentar(del200(ejercicio), d, version, clave);
  }

  @Post(':ejercicio/modelo-200/reabrir')
  @Roles(...ROLES_ADMINISTRACION)
  reabrir200(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(motivo) d: Motivo62Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.reabrir(del200(ejercicio), d, version, clave);
  }

  @Post(':ejercicio/modelo-200/pago')
  @Roles(...ROLES_ADMINISTRACION)
  pagar200(
    @Param('ejercicio', anual) ejercicio: number,
    @Body(ingreso) d: PagoModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.pagar(del200(ejercicio), d, version, clave);
  }

  @Get(':ejercicio/pagos-fraccionados')
  fraccionados(@Param('ejercicio', anual) ejercicio: number) {
    return this.sociedades.fraccionados(ejercicio);
  }

  @Post(':ejercicio/pagos-fraccionados/:periodo/cerrar')
  @Roles(...ROLES_ADMINISTRACION)
  cerrar202(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('periodo', pago) periodo: PeriodoFraccionado,
    @Body(new ZodValidationPipe(cerrar202Schema)) d: Cerrar202Input,
    @Query(vacio) _query: unknown,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.cerrar202(ejercicio, periodo, d, clave);
  }

  @Post(':ejercicio/pagos-fraccionados/:periodo/presentado')
  @Roles(...ROLES_ADMINISTRACION)
  presentar202(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('periodo', pago) periodo: PeriodoFraccionado,
    @Body(presentacion) d: PresentarModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.presentar(
      del202(ejercicio, periodo),
      d,
      version,
      clave,
    );
  }

  @Post(':ejercicio/pagos-fraccionados/:periodo/reabrir')
  @Roles(...ROLES_ADMINISTRACION)
  reabrir202(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('periodo', pago) periodo: PeriodoFraccionado,
    @Body(motivo) d: Motivo62Input,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.reabrir(
      del202(ejercicio, periodo),
      d,
      version,
      clave,
    );
  }

  @Post(':ejercicio/pagos-fraccionados/:periodo/pago')
  @Roles(...ROLES_ADMINISTRACION)
  pagar202(
    @Param('ejercicio', anual) ejercicio: number,
    @Param('periodo', pago) periodo: PeriodoFraccionado,
    @Body(ingreso) d: PagoModeloInput,
    @Query(vacio) _query: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.sociedades.pagar(del202(ejercicio, periodo), d, version, clave);
  }
}
