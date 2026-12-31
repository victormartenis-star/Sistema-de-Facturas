import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  TelemetriaIngestInput,
  alertaCerrarSchema,
  telemetriaIngestSchema,
} from '@erp/shared';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { FleetIotService } from './fleet-iot.service';

@Controller('fleet-iot')
export class FleetIotController {
  constructor(private readonly service: FleetIotService) {}

  /**
   * Ingesta de telemetría del dispositivo IoT instalado en el equipo: sus
   * contadores pasan por la plausibilidad EAM y un reenvío con la misma
   * `referencia` (o la misma `Idempotency-Key`) no duplica (Fase 26).
   */
  @Post('telemetria')
  @Idempotente()
  ingest(
    @Body(new ZodValidationPipe(telemetriaIngestSchema))
    body: TelemetriaIngestInput,
  ) {
    return this.service.ingestTelemetria(body);
  }

  @Get('equipos/:equipoId/telemetria')
  listLecturas(@Param('equipoId', ParseUUIDPipe) equipoId: string) {
    return this.service.listLecturas(equipoId);
  }

  @Get('alertas')
  listAlertas(
    @Query('estado') estado?: string,
    @Query('equipoId') equipoId?: string,
  ) {
    return this.service.listAlertas({ estado, equipoId });
  }

  /** Recalcula alertas de mantenimiento vencido sobre el maestro de equipos. */
  @Get('alertas/revisar-vencimientos')
  revisarVencimientos() {
    return this.service.revisarVencimientos();
  }

  @Patch('alertas/:id/reconocer')
  @Idempotente()
  reconocer(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.reconocerAlerta(id, version);
  }

  @Patch('alertas/:id/cerrar')
  @Idempotente()
  cerrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(alertaCerrarSchema))
    body: { notas?: string | null },
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.cerrarAlerta(id, body, version);
  }
}
