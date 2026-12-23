import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  Bc3ImportResultDto,
  BudgetCreateInput,
  BudgetDetailDto,
  BudgetDto,
  BudgetDuplicateInput,
  BudgetItemCreateInput,
  BudgetItemDto,
  BudgetItemUpdateInput,
  BudgetStatus,
  BudgetUpdateInput,
  BUDGET_STATUSES,
  PaginaDto,
  esModoPaginado,
  normalizarPaginacion,
  paginacionQuerySchema,
  type PaginacionQuery,
} from '@erp/shared';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { BudgetsService } from './budgets.service';

@Controller()
export class BudgetsController {
  constructor(private readonly svc: BudgetsService) {}

  // ── Presupuestos por obra ─────────────────────────────────────────────────

  /** GET /projects/:projectId/budgets */
  @Get('projects/:projectId/budgets')
  listByProject(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query('status') status?: string,
    @Query(new ZodValidationPipe(paginacionQuerySchema))
    paginacion: PaginacionQuery = {},
  ): Promise<BudgetDto[] | PaginaDto<BudgetDto>> {
    const validStatus = BUDGET_STATUSES.includes(status as BudgetStatus)
      ? (status as BudgetStatus)
      : undefined;
    return this.svc.listByProject(
      projectId,
      validStatus,
      esModoPaginado(paginacion) ? normalizarPaginacion(paginacion) : undefined,
    );
  }

  /** POST /projects/:projectId/budgets — crear presupuesto manual */
  @Post('projects/:projectId/budgets')
  @Idempotente()
  createForProject(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() body: BudgetCreateInput,
  ): Promise<BudgetDto> {
    return this.svc.create(projectId, body);
  }

  /**
   * POST /projects/:projectId/budgets/import/bc3
   * Importa un archivo .bc3 (FIEBDC-3) como nuevo presupuesto.
   * Multipart: campo `file` (el .bc3) + campo `name` (nombre del presupuesto).
   */
  @Post('projects/:projectId/budgets/import/bc3')
  @Idempotente()
  @UseInterceptors(FileInterceptor('file'))
  async importBc3(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('name') name?: string,
  ): Promise<Bc3ImportResultDto> {
    if (!file) {
      throw new BadRequestException({
        code: 'BC3_FILE_REQUIRED',
        message: 'Se requiere el archivo .bc3',
      });
    }
    // BC3 suele ser Latin-1; intentamos decodificarlo correctamente
    const content = decodeFileContent(file.buffer);
    const budgetName = name?.trim() || file.originalname.replace(/\.bc3$/i, '');
    return this.svc.importBc3(projectId, budgetName, content);
  }

  // ── Presupuesto individual ────────────────────────────────────────────────

  /** GET /budgets/:id — detalle con todas las partidas */
  @Get('budgets/:id')
  getDetail(@Param('id', ParseUUIDPipe) id: string): Promise<BudgetDetailDto> {
    return this.svc.getDetail(id);
  }

  /** PATCH /budgets/:id — actualizar nombre, estado o notas */
  @Patch('budgets/:id')
  @Idempotente()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BudgetUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ): Promise<BudgetDto> {
    return this.svc.update(id, body, version);
  }

  /**
   * POST /budgets/:id/duplicar — nueva versión (borrador) con las mismas
   * partidas. Es la forma de corregir un presupuesto activo o cerrado.
   */
  @Post('budgets/:id/duplicar')
  @Idempotente()
  duplicate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BudgetDuplicateInput,
  ): Promise<BudgetDto> {
    return this.svc.duplicate(id, body ?? {});
  }

  /** DELETE /budgets/:id → 204 */
  @Delete('budgets/:id')
  @Idempotente()
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ): Promise<void> {
    return this.svc.remove(id, version);
  }

  // ── Partidas ──────────────────────────────────────────────────────────────

  /** POST /budgets/:budgetId/items — añadir partida manualmente */
  @Post('budgets/:budgetId/items')
  @Idempotente()
  createItem(
    @Param('budgetId', ParseUUIDPipe) budgetId: string,
    @Body() body: BudgetItemCreateInput,
  ): Promise<BudgetItemDto> {
    return this.svc.createItem(budgetId, body);
  }

  /** PATCH /budget-items/:id */
  @Patch('budget-items/:id')
  @Idempotente()
  updateItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: BudgetItemUpdateInput,
    @VersionEsperada({ exigible: true }) version?: number,
  ): Promise<BudgetItemDto> {
    return this.svc.updateItem(id, body, version);
  }

  /** DELETE /budget-items/:id → 204 */
  @Delete('budget-items/:id')
  @Idempotente()
  @HttpCode(HttpStatus.NO_CONTENT)
  removeItem(
    @Param('id', ParseUUIDPipe) id: string,
    @VersionEsperada({ exigible: true }) version?: number,
  ): Promise<void> {
    return this.svc.removeItem(id, version);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Intenta decodificar el buffer como UTF-8; si falla por caracteres inválidos
 * recurre a Latin-1 (ISO-8859-1), que es el encoding habitual de BC3 antiguo.
 */
function decodeFileContent(buffer: Buffer): string {
  const utf8 = buffer.toString('utf-8');
  // Heurística: si contiene el marcador de sustitución Unicode, probablemente era Latin-1
  if (utf8.includes('�')) {
    return buffer.toString('latin1');
  }
  return utf8;
}
