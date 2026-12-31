import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  ajusteConsolidacionCreateSchema,
  anularAjusteSchema,
  grupoCreateSchema,
  grupoUpdateSchema,
  miembroCreateSchema,
  miembroUpdateSchema,
  periodoConsolidacionSchema,
  permisoConsolidacionSchema,
  sociedadCreateSchema,
  sociedadUpdateSchema,
  tipoCambioCreateSchema,
  tipoCambioUpdateSchema,
  type AjusteConsolidacionCreateInput,
  type AnularAjusteInput,
  type GrupoCreateInput,
  type GrupoUpdateInput,
  type MiembroCreateInput,
  type MiembroUpdateInput,
  type PeriodoConsolidacion,
  type PermisoConsolidacionInput,
  type SociedadCreateInput,
  type SociedadUpdateInput,
  type TipoCambioCreateInput,
  type TipoCambioUpdateInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_SOLO_ADMIN,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { HoldingService } from './holding.service';
import { TiposCambioService } from './tipos-cambio.service';

const cierreSchema = periodoConsolidacionSchema.and(
  z.object({ forzar: z.boolean().optional() }),
);
const fechaQuery = z.object({
  hasta: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD'),
});

/**
 * Consolidación de grupo / holding. Lectura: admin, gerente, administración y
 * lector (información financiera de grupo, nunca el rol obra). Grupos,
 * miembros, ajustes y cierres: admin y gerente. Permisos de consolidación
 * de la propia sociedad: solo su admin. El acceso a cada sociedad integrada
 * se comprueba en el servicio (`HOLDING_COMPANY_ACCESS_DENIED`). Alta y
 * edición de sociedades: solo admin. Tipos de cambio: admin y gerente.
 */
@Controller('holding')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class HoldingController {
  constructor(
    private readonly service: HoldingService,
    private readonly tiposCambio: TiposCambioService,
  ) {}

  @Get('sociedades')
  sociedades() {
    return this.service.sociedadesAccesibles();
  }

  /** La propia sociedad y las dadas de alta por ella. */
  @Get('sociedades/gestionadas')
  @Roles(...ROLES_DIRECCION)
  sociedadesGestionadas() {
    return this.service.sociedadesGestionadas();
  }

  @Post('sociedades')
  @Roles(...ROLES_SOLO_ADMIN)
  @Idempotente()
  crearSociedad(
    @Body(new ZodValidationPipe(sociedadCreateSchema))
    body: SociedadCreateInput,
  ) {
    return this.service.crearSociedad(body);
  }

  @Patch('sociedades/:id')
  @Idempotente()
  @Roles(...ROLES_SOLO_ADMIN)
  actualizarSociedad(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(sociedadUpdateSchema))
    body: SociedadUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.service.actualizarSociedad(id, body, version);
  }

  @Get('grupos/:id/tipos-cambio')
  tiposCambioGrupo(@Param('id', ParseUUIDPipe) id: string) {
    return this.tiposCambio.listar(id);
  }

  @Post('grupos/:id/tipos-cambio')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearTipoCambio(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(tipoCambioCreateSchema))
    body: TipoCambioCreateInput,
  ) {
    return this.tiposCambio.crear(id, body);
  }

  @Patch('grupos/:id/tipos-cambio/:tipoId')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarTipoCambio(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tipoId', ParseUUIDPipe) tipoId: string,
    @Body(new ZodValidationPipe(tipoCambioUpdateSchema))
    body: TipoCambioUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.tiposCambio.actualizar(id, tipoId, body, version);
  }

  @Get('permisos')
  @Roles(...ROLES_SOLO_ADMIN)
  permisos() {
    return this.service.permisos();
  }

  @Post('permisos')
  @Roles(...ROLES_SOLO_ADMIN)
  @Idempotente()
  conceder(
    @Body(new ZodValidationPipe(permisoConsolidacionSchema))
    body: PermisoConsolidacionInput,
  ) {
    return this.service.conceder(body);
  }

  @Post('permisos/:id/revocar')
  @Idempotente()
  @Roles(...ROLES_SOLO_ADMIN)
  @HttpCode(200)
  revocar(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.revocar(id);
  }

  @Get('grupos')
  grupos() {
    return this.service.grupos();
  }

  @Post('grupos')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearGrupo(
    @Body(new ZodValidationPipe(grupoCreateSchema)) body: GrupoCreateInput,
  ) {
    return this.service.crearGrupo(body);
  }

  @Get('grupos/:id')
  grupo(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.grupo(id);
  }

  @Patch('grupos/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarGrupo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(grupoUpdateSchema)) body: GrupoUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.service.actualizarGrupo(id, body, version);
  }

  @Post('grupos/:id/miembros')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  integrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(miembroCreateSchema)) body: MiembroCreateInput,
  ) {
    return this.service.integrarSociedad(id, body);
  }

  @Patch('grupos/:id/miembros/:miembroId')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarMiembro(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('miembroId', ParseUUIDPipe) miembroId: string,
    @Body(new ZodValidationPipe(miembroUpdateSchema)) body: MiembroUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.service.actualizarMiembro(id, miembroId, body, version);
  }

  /** Balance y PyG consolidados del periodo (`desde`–`hasta`). */
  @Get('grupos/:id/estados')
  estados(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.estados(id, q);
  }

  @Get('grupos/:id/intercompania')
  intercompania(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(periodoConsolidacionSchema))
    q: PeriodoConsolidacion,
  ) {
    return this.service.intercompania(id, q);
  }

  /** Liquidez, cartera de cobros y pagos externos y obras del grupo a una fecha. */
  /** Fase 40.1: cadena de titulares y porcentaje efectivo a `hasta`. */
  @Get('grupos/:id/participaciones')
  participaciones(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(fechaQuery)) q: { hasta: string },
  ) {
    return this.service.participaciones(id, q.hasta);
  }

  @Get('grupos/:id/tesoreria')
  tesoreria(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(fechaQuery)) q: { hasta: string },
  ) {
    return this.service.tesoreria(id, q.hasta);
  }

  @Get('grupos/:id/ajustes')
  ajustes(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.ajustes(id);
  }

  @Post('grupos/:id/ajustes')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearAjuste(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ajusteConsolidacionCreateSchema))
    body: AjusteConsolidacionCreateInput,
  ) {
    return this.service.crearAjuste(id, body);
  }

  @Post('grupos/:id/ajustes/:ajusteId/anular')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  @HttpCode(200)
  anularAjuste(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ajusteId', ParseUUIDPipe) ajusteId: string,
    @Body(new ZodValidationPipe(anularAjusteSchema)) body: AnularAjusteInput,
    @VersionEsperada() version: number | undefined,
  ) {
    return this.service.anularAjuste(id, ajusteId, body, version);
  }

  @Get('grupos/:id/cierres')
  cierres(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.cierres(id);
  }

  @Post('grupos/:id/cierres')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  cerrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cierreSchema))
    body: PeriodoConsolidacion & { forzar?: boolean },
  ) {
    return this.service.cerrar(id, body);
  }
}
