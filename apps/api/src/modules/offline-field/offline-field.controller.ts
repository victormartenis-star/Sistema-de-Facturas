import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  FichajeCreateInput,
  PrlChecklistCreateInput,
  fichajeCreateSchema,
  prlChecklistCreateSchema,
  ROLES_OBRA,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { OfflineFieldService } from './offline-field.service';

@Controller()
export class OfflineFieldController {
  constructor(private readonly service: OfflineFieldService) {}

  @Get('fichajes')
  listFichajes(@Query('projectId') projectId?: string) {
    return this.service.listFichajes(projectId);
  }

  @Post('fichajes')
  @Idempotente()
  @Roles(...ROLES_OBRA)
  createFichaje(
    @Body(new ZodValidationPipe(fichajeCreateSchema)) body: FichajeCreateInput,
  ) {
    return this.service.createFichaje(body);
  }

  @Get('checklist-prl')
  listChecklists(@Query('projectId') projectId?: string) {
    return this.service.listChecklists(projectId);
  }

  @Post('checklist-prl')
  @Idempotente()
  @Roles(...ROLES_OBRA)
  createChecklist(
    @Body(new ZodValidationPipe(prlChecklistCreateSchema))
    body: PrlChecklistCreateInput,
  ) {
    return this.service.createChecklist(body);
  }
}
