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
} from '@nestjs/common';
import {
  type AsignacionObraCreateInput,
  type AsignacionObraFinalizarInput,
  type CaeHabilitacionCreateInput,
  type CaeHabilitacionUpdateInput,
  type ControlPrlCaeObraInput,
  type RequisitoPrlCreateInput,
  type RequisitoPrlUpdateInput,
  asignacionObraCreateSchema,
  asignacionObraFinalizarSchema,
  caeHabilitacionCreateSchema,
  caeHabilitacionUpdateSchema,
  controlPrlCaeObraSchema,
  estadoPrlCaeQuerySchema,
  requisitoPrlCreateSchema,
  requisitoPrlUpdateSchema,
  type AlertaPrlCaeRevisarInput,
  type AlertasPrlCaeQuery,
  type ConfigPrlCaeUpdateInput,
  type ImputacionLaboralQuery,
  alertaPrlCaeRevisarSchema,
  alertasPrlCaeQuerySchema,
  configPrlCaeUpdateSchema,
  imputacionLaboralQuerySchema,
  ROLES_DIRECCION_Y_OBRA,
  ROLES_DIRECCION,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { LaboralService } from './laboral.service';

/**
 * Gestión laboral de obra, PRL por trabajador y CAE de subcontratas (Fase 20).
 *
 * Segregación: el personal de obra gestiona requisitos PRL y asignaciones de
 * sus obras; habilitar/suspender subcontratas (CAE) y activar el control
 * bloqueante de una obra queda para admin/gerente.
 */
@Controller('laboral')
export class LaboralController {
  constructor(private readonly service: LaboralService) {}

  /* ── requisitos PRL del trabajador ── */

  @Get('trabajadores/:id/prl')
  listRequisitos(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(estadoPrlCaeQuerySchema))
    q: { fecha?: string },
  ) {
    return this.service.listRequisitos(id, q.fecha);
  }

  @Post('trabajadores/:id/prl')
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  @Idempotente()
  createRequisito(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(requisitoPrlCreateSchema))
    body: RequisitoPrlCreateInput,
  ) {
    return this.service.createRequisito(id, body);
  }

  @Patch('prl/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  updateRequisito(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(requisitoPrlUpdateSchema))
    body: RequisitoPrlUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.updateRequisito(id, body, version);
  }

  @Delete('prl/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  @HttpCode(204)
  async removeRequisito(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    await this.service.removeRequisito(id, version);
  }

  /* ── asignaciones de personal a obra ── */

  @Get('obras/:projectId/asignaciones')
  listAsignaciones(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.listAsignaciones(projectId);
  }

  @Post('obras/:projectId/asignaciones')
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  @Idempotente()
  createAsignacion(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(asignacionObraCreateSchema))
    body: AsignacionObraCreateInput,
  ) {
    return this.service.createAsignacion(projectId, body);
  }

  @Post('asignaciones/:id/finalizar')
  @Roles(...ROLES_DIRECCION_Y_OBRA)
  @Idempotente()
  @HttpCode(200)
  finalizarAsignacion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(asignacionObraFinalizarSchema))
    body: AsignacionObraFinalizarInput,
    @VersionEsperada() version?: number,
  ) {
    return this.service.finalizarAsignacion(id, body, version);
  }

  /* ── habilitación CAE de subcontratas ── */

  @Get('obras/:projectId/cae')
  listCae(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.service.listCae(projectId);
  }

  @Post('obras/:projectId/cae')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  createCae(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(caeHabilitacionCreateSchema))
    body: CaeHabilitacionCreateInput,
  ) {
    return this.service.createCae(projectId, body);
  }

  @Patch('cae/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  updateCae(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(caeHabilitacionUpdateSchema))
    body: CaeHabilitacionUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.updateCae(id, body, version);
  }

  /* ── obra: control bloqueante y panel ── */

  @Patch('obras/:projectId/control')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  setControl(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodValidationPipe(controlPrlCaeObraSchema))
    body: ControlPrlCaeObraInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ) {
    return this.service.setControlObra(projectId, body.activo, version);
  }

  @Get('obras/:projectId/estado')
  estado(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query(new ZodValidationPipe(estadoPrlCaeQuerySchema))
    q: { fecha?: string },
  ) {
    return this.service.estadoObra(projectId, q.fecha);
  }

  /* ── Fase 27: imputación laboral, configuración y alertas ── */

  /** Horas y coste por aprobación, origen, partida y subcontrata. */
  @Get('obras/:projectId/imputacion')
  imputacion(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query(new ZodValidationPipe(imputacionLaboralQuerySchema))
    q: ImputacionLaboralQuery,
  ) {
    return this.service.imputacionObra(projectId, q);
  }

  @Get('configuracion')
  getConfiguracion() {
    return this.service.getConfiguracion();
  }

  /** Modo de bloqueo PRL/CAE por acción: admin/gerente; If-Match si ya existe. */
  @Patch('configuracion')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  updateConfiguracion(
    @Body(new ZodValidationPipe(configPrlCaeUpdateSchema))
    body: ConfigPrlCaeUpdateInput,
    @VersionEsperada() version?: number,
  ) {
    return this.service.updateConfiguracion(body, version);
  }

  @Get('alertas')
  listAlertas(
    @Query(new ZodValidationPipe(alertasPrlCaeQuerySchema))
    q: AlertasPrlCaeQuery,
  ) {
    return this.service.listAlertas(q);
  }

  @Post('alertas/:id/revisar')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  @HttpCode(200)
  revisarAlerta(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(alertaPrlCaeRevisarSchema))
    body: AlertaPrlCaeRevisarInput,
    @VersionEsperada() version?: number,
  ) {
    return this.service.revisarAlerta(id, body, version);
  }
}
