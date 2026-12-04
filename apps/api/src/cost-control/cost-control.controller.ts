import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import { csvControlEconomico } from '@erp/shared';
import { enviarArchivo } from '../common/archivos';
import { ControlEconomicoService } from './control-economico.service';
import { CostControlService } from './cost-control.service';

@Controller()
export class CostControlController {
  constructor(
    private readonly service: CostControlService,
    private readonly economico: ControlEconomicoService,
  ) {}

  /**
   * Analítica de costes en tiempo real: Coste Previsto (BAC) vs. Coste Real
   * Imputado (AC: facturas de compra aprobadas + albaranes sin facturar +
   * partes diarios) vs. Producción Certificada (EV), margen bruto actual,
   * EAC y alertas de sobrecoste por partida. Ver [[Control de Costes y Partes Diarios]].
   */
  @Get('projects/:id/cost-control')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }

  /**
   * Control económico de obra: Presupuestado vs. Comprometido vs. Ejecutado
   * por partida, contrato vigente (con modificados), margen actual,
   * presupuestado y previsto, cobros/pagos pendientes y retenciones.
   */
  @Get('projects/:id/control-economico')
  controlEconomico(@Param('id', ParseUUIDPipe) id: string) {
    return this.economico.get(id);
  }

  @Get('projects/:id/control-economico/csv')
  async controlEconomicoCsv(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const dto = await this.economico.get(id);
    enviarArchivo(
      res,
      `control-economico_${dto.projectCode}.csv`,
      'text/csv',
      csvControlEconomico(dto),
    );
  }
}
