import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import {
  reaperturaPeriodoSchema,
  type PeriodoContableDto,
  type ReaperturaPeriodoInput,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { CierreMensualService } from './cierre-mensual.service';

/**
 * Opción 2 · Bloque B: la reapertura histórica `POST /contabilidad/periodos/
 * :ejercicio/:mes/reabrir` ya no es una puerta trasera. Delega en la
 * reapertura justificada del cierre mensual (motivo ≥ 10, `If-Match` de la
 * versión del periodo, `Idempotency-Key`, SoD y traza en
 * `fiscal_period_reopenings`) y conserva su respuesta `PeriodoContableDto`.
 * Vive en este módulo para no crear una dependencia circular con
 * `ContabilidadModule`.
 */
@Controller('contabilidad/periodos')
export class ReaperturaContableController {
  constructor(
    private readonly cierreMensual: CierreMensualService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  @Post(':ejercicio/:mes/reabrir')
  @Roles(...ROLES_DIRECCION)
  @HttpCode(200)
  async reabrir(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Body(new ZodValidationPipe(reaperturaPeriodoSchema))
    body: ReaperturaPeriodoInput,
    @Headers('if-match') version: string | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ): Promise<PeriodoContableDto> {
    await this.cierreMensual.reabrir(
      ejercicio,
      mes,
      body.motivo,
      version,
      clave,
    );
    return (await this.contabilidad.periodos(ejercicio))[mes - 1];
  }
}
