import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Body,
} from '@nestjs/common';
import {
  AccessTokenPayload,
  ContractAuditRequestInput,
  contractAuditRequestSchema,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { CurrentUser, Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ContractAiService } from './contract-ai.service';

@Controller('contract-ai')
export class ContractAiController {
  constructor(private readonly service: ContractAiService) {}

  @Post('auditar')
  @Idempotente()
  @Roles(...ROLES_ADMINISTRACION)
  auditar(
    @Body(new ZodValidationPipe(contractAuditRequestSchema))
    body: ContractAuditRequestInput,
    @CurrentUser() user: AccessTokenPayload,
  ) {
    return this.service.auditar(body, user.sub);
  }

  @Get('auditorias')
  @Roles(...ROLES_ADMINISTRACION)
  list(
    @Query('projectId', new ParseUUIDPipe({ optional: true }))
    projectId?: string,
  ) {
    return this.service.list(projectId);
  }

  @Get('auditorias/:id')
  @Roles(...ROLES_ADMINISTRACION)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
  }
}
