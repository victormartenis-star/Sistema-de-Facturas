import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ComparativoAdjudicarInput,
  ComparativoCreateInput,
  ComparativoOfertaCreateInput,
  ComparativoOfertaUpdateInput,
  ComparativoUpdateInput,
  SavingsResumenInput,
  comparativoAdjudicarSchema,
  comparativoCreateSchema,
  comparativoOfertaCreateSchema,
  comparativoOfertaUpdateSchema,
  comparativoUpdateSchema,
  savingsResumenSchema,
  csvComparativo,
} from '@erp/shared';
import { enviarArchivo } from '../../common/archivos';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ComparativosService } from './comparativos.service';
import { Accion } from '../../auth/roles';

@Controller('comparativos')
export class ComparativosController {
  constructor(private readonly service: ComparativosService) {}

  @Get()
  list(@Query('projectId') projectId?: string) {
    return this.service.list(projectId || undefined);
  }

  @Get(':id/matriz')
  matriz(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.matriz(id);
  }

  /** Matriz del comparativo para Excel: partidas × ofertas, con totales. */
  @Get(':id/matriz/csv')
  async matrizCsv(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const m = await this.service.matriz(id);
    enviarArchivo(
      res,
      `comparativo_${m.phaseCode}_${m.title}.csv`,
      'text/csv',
      csvComparativo(m),
    );
  }

  /** Oportunidades de ahorro detectadas entre obras/proveedores — cálculo puro, sin IA. */
  @Get('ahorro')
  ahorro() {
    return this.service.ahorro();
  }

  /** Resumen narrativo opcional sobre una lista de oportunidades ya calculada. */
  @Post('ahorro/resumen')
  // Cálculo de resumen: no persiste nada.
  @Accion('leer')
  resumenAhorro(
    @Body(new ZodValidationPipe(savingsResumenSchema))
    body: SavingsResumenInput,
  ) {
    return this.service.resumenAhorro(body.opportunities);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(comparativoCreateSchema))
    body: ComparativoCreateInput,
  ) {
    return this.service.create(body);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(comparativoUpdateSchema))
    body: ComparativoUpdateInput,
  ) {
    return this.service.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(id);
  }

  @Post(':id/ofertas')
  addOferta(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(comparativoOfertaCreateSchema))
    body: ComparativoOfertaCreateInput,
  ) {
    return this.service.addOferta(id, body);
  }

  @Patch(':id/ofertas/:ofertaId')
  updateOferta(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ofertaId', ParseUUIDPipe) ofertaId: string,
    @Body(new ZodValidationPipe(comparativoOfertaUpdateSchema))
    body: ComparativoOfertaUpdateInput,
  ) {
    return this.service.updateOferta(id, ofertaId, body);
  }

  @Delete(':id/ofertas/:ofertaId')
  // Quitar una oferta es editar el comparativo, no borrar un registro crítico.
  @Accion('editar')
  @HttpCode(204)
  async removeOferta(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ofertaId', ParseUUIDPipe) ofertaId: string,
  ) {
    await this.service.removeOferta(id, ofertaId);
  }

  /** Formaliza la adjudicación y genera el borrador de subcontrata (pedido). */
  @Post(':id/adjudicar')
  adjudicar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(comparativoAdjudicarSchema))
    body: ComparativoAdjudicarInput,
  ) {
    return this.service.adjudicar(id, body);
  }
}
