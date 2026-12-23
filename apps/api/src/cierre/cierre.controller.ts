import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  firmaTareaCierreSchema,
  politicaCierreSchema,
  type FirmaTareaCierreInput,
  type PoliticaCierreInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_SOLO_ADMIN,
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CierreService } from './cierre.service';

/**
 * Financial Close Cockpit. Lectura: admin, gerente, administración y lector.
 * Firmar tareas: admin, gerente y administración (el visto bueno de
 * dirección, solo admin y gerente). Verificar la cadena de auditoría: admin.
 * Cerrar el periodo: admin y gerente (como el cierre de periodos).
 */
@Controller('cierre')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class CierreController {
  constructor(private readonly service: CierreService) {}

  /**
   * Política del cierre técnico directo (compatible o estricto). Se declara
   * antes de `:ejercicio` para que «politica» no se lea como un número.
   */
  @Get('politica')
  politica() {
    return this.service.politica();
  }

  @Put('politica')
  @Idempotente()
  @Roles(...ROLES_SOLO_ADMIN)
  fijarPolitica(
    @Body(new ZodValidationPipe(politicaCierreSchema))
    body: PoliticaCierreInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.fijarPolitica(body, version);
  }

  /** Estado de los 12 meses del ejercicio y firmas por mes. */
  @Get(':ejercicio')
  resumen(@Param('ejercicio', ParseIntPipe) ejercicio: number) {
    return this.service.resumen(ejercicio);
  }

  /** Checklist del mes con los controles calculados en vivo. */
  @Get(':ejercicio/:mes')
  cockpit(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.cockpit(ejercicio, mes);
  }

  /** Firma (o excepción justificada) de una tarea; `pendiente` la retira. */
  @Put(':ejercicio/:mes/tareas/:codigo')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  firmar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
    @Param('codigo') codigo: string,
    @Body(new ZodValidationPipe(firmaTareaCierreSchema))
    body: FirmaTareaCierreInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.firmar(ejercicio, mes, codigo, body, version);
  }

  @Post(':ejercicio/:mes/verificar')
  @Roles(...ROLES_SOLO_ADMIN)
  @Idempotente()
  @HttpCode(200)
  verificar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.verificar(ejercicio, mes);
  }

  @Post(':ejercicio/:mes/cerrar')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  @HttpCode(200)
  cerrar(
    @Param('ejercicio', ParseIntPipe) ejercicio: number,
    @Param('mes', ParseIntPipe) mes: number,
  ) {
    return this.service.cerrar(ejercicio, mes);
  }
}
