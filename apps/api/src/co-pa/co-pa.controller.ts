import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  abcRevertirSchema,
  abcSimularSchema,
  coPaConciliacionSchema,
  coPaCuboQuerySchema,
  type AbcSimularInput,
  type CuboCoPaQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AbcService } from './abc.service';
import { MargenCoPaService } from './margen-co-pa.service';

const FINANZAS = ['admin', 'gerente', 'administracion'] as const;

function exigirClave(clave: string | undefined) {
  if (!clave?.trim())
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Falta Idempotency-Key',
    });
}

@Controller('co-pa')
export class CoPaController {
  constructor(
    private readonly margen: MargenCoPaService,
    private readonly abc: AbcService,
  ) {}

  @Get('cubo')
  @Roles(...FINANZAS, 'lector', 'obra')
  cubo(
    @Query(new ZodValidationPipe(coPaCuboQuerySchema))
    q: CuboCoPaQuery,
  ) {
    return this.margen.cubo(q);
  }

  @Get('abc/:id')
  @Roles(...FINANZAS, 'lector', 'obra')
  detalle(@Param('id', ParseUUIDPipe) id: string) {
    return this.abc.obtener(id);
  }

  @Post('abc/simular')
  @Roles(...FINANZAS)
  @Idempotente()
  simular(
    @Body(new ZodValidationPipe(abcSimularSchema)) b: AbcSimularInput,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    exigirClave(clave);
    return this.abc.simular(b);
  }

  @Post('abc/:id/contabilizar')
  @Roles(...FINANZAS)
  @Idempotente()
  contabilizar(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version: number | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    exigirClave(clave);
    return this.abc.contabilizar(id, version);
  }

  @Post('abc/:id/revertir')
  @Roles(...FINANZAS)
  @Idempotente()
  revertir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(abcRevertirSchema)) b: { motivo: string },
    @VersionEsperada() version: number | undefined,
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    exigirClave(clave);
    return this.abc.revertir(id, b, version);
  }

  @Post('conciliaciones')
  @Roles(...FINANZAS)
  @Idempotente()
  conciliar(
    @Body(new ZodValidationPipe(coPaConciliacionSchema)) b: { periodo: string },
    @Headers('idempotency-key') clave: string | undefined,
  ) {
    exigirClave(clave);
    return this.margen.conciliar(b);
  }
}
