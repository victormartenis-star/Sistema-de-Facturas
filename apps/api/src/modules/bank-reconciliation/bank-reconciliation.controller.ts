import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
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
  BANK_STATEMENT_FORMATS,
  ROLES_LECTURA_BANCA,
  movimientosBancariosQuerySchema,
  type MovimientosBancariosQuery,
  BankStatementFormat,
  ReconcileTransactionInput,
  conciliacionSchema,
  desconciliacionSchema,
  importarCamtSchema,
  reconcileTransactionSchema,
  type ConciliacionInput,
  type DesconciliacionInput,
  type ImportarCamtInput,
  conciliacionAutomaticaSchema,
  importarCamtIsoSchema,
  posicionDivisasQuerySchema,
  reglaConciliacionCreateSchema,
  reglaConciliacionUpdateSchema,
  type ConciliacionAutomaticaInput,
  type ImportarCamtIsoInput,
  type PosicionDivisasQuery,
  type ReglaConciliacionCreateInput,
  type ReglaConciliacionUpdateInput,
} from '@erp/shared';
import { Roles } from '../../auth/roles';
import { Idempotente } from '../../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../../common/version';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { BankReconciliationService } from './bank-reconciliation.service';
import { ConciliacionAutomaticaService } from './conciliacion-automatica.service';

@Controller('bank-reconciliation')
@Roles(...ROLES_LECTURA_BANCA)
export class BankReconciliationController {
  constructor(
    private readonly service: BankReconciliationService,
    private readonly automatica: ConciliacionAutomaticaService,
  ) {}

  /**
   * Extracto ISO 20022 intradía (camt.052), de cierre (camt.053) o aviso de
   * abono/adeudo (camt.054) en la moneda de la cuenta (Fase 25). En divisa
   * exige `tipoCambio` (divisa por 1 EUR). Deduplica fichero y apuntes.
   */
  @Post('importar-camt')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  importarCamtIso(
    @Body(new ZodValidationPipe(importarCamtIsoSchema))
    body: ImportarCamtIsoInput,
  ) {
    return this.service.importarCamtIso(body);
  }

  /* ───── Conciliación automática por reglas (Fase 25) ───── */

  @Get('reglas')
  reglas(@Query('bankAccountId') bankAccountId?: string) {
    return this.automatica.listarReglas(bankAccountId || undefined);
  }

  @Post('reglas')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  crearRegla(
    @Body(new ZodValidationPipe(reglaConciliacionCreateSchema))
    body: ReglaConciliacionCreateInput,
  ) {
    return this.automatica.crearRegla(body);
  }

  @Patch('reglas/:id')
  @Roles('admin', 'gerente', 'administracion')
  actualizarRegla(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reglaConciliacionUpdateSchema))
    body: ReglaConciliacionUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.automatica.actualizarRegla(id, body, version);
  }

  /** Ejecuta o simula (`simular: true`) la conciliación automática de la cuenta. */
  @Post('automatica')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  conciliacionAutomatica(
    @Body(new ZodValidationPipe(conciliacionAutomaticaSchema))
    body: ConciliacionAutomaticaInput,
  ) {
    return this.automatica.ejecutar(body);
  }

  /** Saldos en divisa, contravalor y diferencia latente (`?tipos=USD:1.08,GBP:0.85`). */
  @Get('posicion-divisas')
  posicionDivisas(
    @Query(new ZodValidationPipe(posicionDivisasQuerySchema))
    q: PosicionDivisasQuery,
  ) {
    return this.automatica.posicionDivisas(q);
  }

  /** Multipart: `file` (el extracto), `bankAccountId`, `format` (`csv`|`norma43`|`camt053`). */
  @Post('importar')
  @UseInterceptors(FileInterceptor('file'))
  @Roles('admin', 'gerente', 'administracion')
  async importar(
    @UploadedFile() file: Express.Multer.File,
    @Body('bankAccountId', ParseUUIDPipe) bankAccountId: string,
    @Body('format') format: string,
  ) {
    if (!file)
      throw new BadRequestException({
        code: 'BANK_STATEMENT_FILE_REQUIRED',
        message: 'Falta el fichero del extracto',
      });
    if (!BANK_STATEMENT_FORMATS.includes(format as BankStatementFormat)) {
      throw new BadRequestException({
        code: 'BANK_STATEMENT_FORMAT_UNSUPPORTED',
        message: `Formato no reconocido: usa ${BANK_STATEMENT_FORMATS.join(' o ')}`,
      });
    }
    return this.service.importStatement(
      bankAccountId,
      format as BankStatementFormat,
      file.buffer.toString('utf-8'),
    );
  }

  /**
   * Extracto ISO 20022 camt.053 como texto (JSON, Fase 15): para el MCP y la
   * web. El fichero grande puede ir también por `importar` con `format=camt053`.
   */
  @Post('importar-camt053')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  importarCamt(
    @Body(new ZodValidationPipe(importarCamtSchema)) body: ImportarCamtInput,
  ) {
    return this.service.importarCamt053(body.bankAccountId, body.xml);
  }

  @Get('transacciones')
  list(
    @Query(new ZodValidationPipe(movimientosBancariosQuerySchema))
    query: MovimientosBancariosQuery,
  ) {
    return this.service.list(query);
  }

  @Get('sugerencias')
  suggestions(@Query('bankAccountId', ParseUUIDPipe) bankAccountId: string) {
    return this.service.suggestions(bankAccountId);
  }

  @Post('transacciones/:id/conciliar')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  async reconcile(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(reconcileTransactionSchema))
    body: ReconcileTransactionInput,
  ) {
    await this.service.reconcile(id, body.milestoneId);
  }

  @Post('transacciones/:id/desconciliar')
  @Roles('admin', 'gerente', 'administracion')
  @HttpCode(204)
  async unreconcile(@Param('id', ParseUUIDPipe) id: string) {
    await this.service.unreconcile(id);
  }

  /* ───── Conciliación asistida (fase 5, 0069) ───── */

  /** Sugerencias puntuadas contra vencimientos, liquidaciones, remesas, devoluciones y talones. */
  @Get('asistida/sugerencias')
  sugerencias(@Query('bankAccountId', ParseUUIDPipe) bankAccountId: string) {
    return this.service.sugerencias(bankAccountId);
  }

  @Get('transacciones/:id')
  movimiento(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.movimiento(id);
  }

  @Post('transacciones/:id/conciliacion')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  conciliar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(conciliacionSchema)) body: ConciliacionInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.conciliar(id, body, version);
  }

  @Post('transacciones/:id/desconciliacion')
  @Roles('admin', 'gerente', 'administracion')
  @Idempotente()
  @HttpCode(200)
  desconciliar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(desconciliacionSchema))
    body: DesconciliacionInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.desconciliar(id, body, version);
  }
}
