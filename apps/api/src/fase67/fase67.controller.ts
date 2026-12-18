import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ROLES_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_INTERNOS,
  ROLES_LECTURA_ADMINISTRACION,
  anularSchema,
  calcularRevisionSchema,
  clasificacionSchema,
  cobrarDemoraSchema,
  facturarRevisionSchema,
  formulaRevisionSchema,
  importarIndicesSchema,
  indicesQuerySchema,
  reclamacionDemoraSchema,
  requisitoClasificacionQuerySchema,
  trasladoRevisionSchema,
  type AnularFase67Input,
  type CalcularRevisionInput,
  type ClasificacionInput,
  type CobrarDemoraInput,
  type FacturarRevisionInput,
  type FormulaRevisionInput,
  type ImportarIndicesInput,
  type IndicesQuery,
  type ReclamacionDemoraInput,
  type RequisitoClasificacionQuery,
  type TrasladoRevisionInput,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ContratacionPublicaService } from './contratacion-publica.service';
import { RevisionPreciosService } from './revision-precios.service';

const vacio = new ZodValidationPipe(z.object({}).strict());
const uuid = new ParseUUIDPipe();

/**
 * Revisión de precios por contrato con el cliente (Fase 67), su traslado a
 * subcontratas, garantías e intereses de demora. El jefe de obra consulta
 * las de sus obras; administración calcula y factura; dirección activa y
 * anula fórmulas.
 */
@Controller('contratos')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class ContratosFase67Controller {
  constructor(
    private readonly revision: RevisionPreciosService,
    private readonly publica: ContratacionPublicaService,
  ) {}

  @Get(':id/revision-precios')
  @Roles(...ROLES_INTERNOS)
  listar(@Param('id', uuid) id: string) {
    return this.revision.listar(id);
  }

  @Post(':id/revision-precios')
  @Roles(...ROLES_ADMINISTRACION)
  crear(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(formulaRevisionSchema)) d: FormulaRevisionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.crear(id, d, clave);
  }

  @Post(':id/revision-precios/calcular')
  @Roles(...ROLES_ADMINISTRACION)
  calcular(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(calcularRevisionSchema))
    d: CalcularRevisionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.calcular(id, d, clave);
  }

  @Post(':id/revision-precios/revisiones/:revId/facturar')
  @Roles(...ROLES_ADMINISTRACION)
  facturar(
    @Param('id', uuid) id: string,
    @Param('revId', uuid) revId: string,
    @Body(new ZodValidationPipe(facturarRevisionSchema))
    d: FacturarRevisionInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.facturar(id, revId, d, version, clave);
  }

  @Post(':id/revision-precios/revisiones/:revId/anular')
  @Roles(...ROLES_ADMINISTRACION)
  anularRevision(
    @Param('id', uuid) id: string,
    @Param('revId', uuid) revId: string,
    @Body(new ZodValidationPipe(anularSchema)) d: AnularFase67Input,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.anularRevision(id, revId, d, version, clave);
  }

  @Put(':id/revision-precios/:formulaId')
  @Roles(...ROLES_ADMINISTRACION)
  editar(
    @Param('id', uuid) id: string,
    @Param('formulaId', uuid) formulaId: string,
    @Body(new ZodValidationPipe(formulaRevisionSchema)) d: FormulaRevisionInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.editar(id, formulaId, d, version, clave);
  }

  @Post(':id/revision-precios/:formulaId/activar')
  @Roles(...ROLES_DIRECCION)
  activar(
    @Param('id', uuid) id: string,
    @Param('formulaId', uuid) formulaId: string,
    @Body(vacio) _d: unknown,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.activar(id, formulaId, version, clave);
  }

  @Post(':id/revision-precios/:formulaId/anular')
  @Roles(...ROLES_DIRECCION)
  anularFormula(
    @Param('id', uuid) id: string,
    @Param('formulaId', uuid) formulaId: string,
    @Body(new ZodValidationPipe(anularSchema)) d: AnularFase67Input,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.anularFormula(id, formulaId, d, version, clave);
  }

  @Post(':id/revision-precios/:formulaId/traslados')
  @Roles(...ROLES_ADMINISTRACION)
  trasladar(
    @Param('id', uuid) id: string,
    @Param('formulaId', uuid) formulaId: string,
    @Body(new ZodValidationPipe(trasladoRevisionSchema))
    d: TrasladoRevisionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.revision.trasladar(id, formulaId, d, clave);
  }

  @Get(':id/garantias')
  garantias(@Param('id', uuid) id: string) {
    return this.publica.garantias(id);
  }

  @Get(':id/intereses-demora')
  reclamaciones(@Param('id', uuid) id: string) {
    return this.publica.reclamaciones(id);
  }

  @Post(':id/intereses-demora')
  @Roles(...ROLES_ADMINISTRACION)
  reclamar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reclamacionDemoraSchema))
    d: ReclamacionDemoraInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.publica.reclamar(id, d, clave);
  }

  @Post(':id/intereses-demora/:claimId/cobrar')
  @Roles(...ROLES_ADMINISTRACION)
  cobrar(
    @Param('id', uuid) id: string,
    @Param('claimId', uuid) claimId: string,
    @Body(new ZodValidationPipe(cobrarDemoraSchema)) d: CobrarDemoraInput,
    @Headers('if-match') version?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.publica.cobrar(id, claimId, d, version, clave);
  }
}

/** Índices oficiales de precios (Fase 67). */
@Controller('indices')
@Roles(...ROLES_INTERNOS)
export class IndicesController {
  constructor(private readonly publica: ContratacionPublicaService) {}

  @Get()
  listar(@Query(new ZodValidationPipe(indicesQuerySchema)) q: IndicesQuery) {
    return this.publica.indices(q);
  }

  @Post('importar')
  @Roles(...ROLES_ADMINISTRACION)
  importar(
    @Body(new ZodValidationPipe(importarIndicesSchema)) d: ImportarIndicesInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.publica.importar(d, clave);
  }
}

/** Clasificación de contratista (Fase 67). */
@Controller('clasificacion-contratista')
@Roles(...ROLES_INTERNOS)
export class ClasificacionController {
  constructor(private readonly publica: ContratacionPublicaService) {}

  @Get()
  listar() {
    return this.publica.clasificaciones();
  }

  @Get('requisito')
  requisito(
    @Query(new ZodValidationPipe(requisitoClasificacionQuerySchema))
    q: RequisitoClasificacionQuery,
  ) {
    return this.publica.requisito(q);
  }

  @Post()
  @Roles(...ROLES_DIRECCION)
  registrar(
    @Body(new ZodValidationPipe(clasificacionSchema)) d: ClasificacionInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.publica.registrarClasificacion(d, clave);
  }
}
