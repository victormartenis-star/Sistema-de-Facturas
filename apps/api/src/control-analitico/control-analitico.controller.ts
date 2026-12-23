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
  centroCosteCreateSchema,
  centroCosteUpdateSchema,
  cicloRepartoCreateSchema,
  cicloRepartoUpdateSchema,
  escenarioCreateSchema,
  escenarioUpdateSchema,
  fotoPrevisionCreateSchema,
  periodoRepartoSchema,
  presupuestoCentroCreateSchema,
  presupuestoCentroUpdateSchema,
  presupuestoCentrosQuerySchema,
  presupuestoClaseCreateSchema,
  presupuestoClasesQuerySchema,
  presupuestoClaseUpdateSchema,
  type PresupuestoClaseCreateInput,
  type PresupuestoClasesQuery,
  type PresupuestoClaseUpdateInput,
  previsionQuerySchema,
  revertirRepartoSchema,
  segmentosCicloSchema,
  type PresupuestoCentroCreateInput,
  type PresupuestoCentroUpdateInput,
  type PresupuestoCentrosQuery,
  type SegmentosCicloInput,
  type CentroCosteCreateInput,
  type CentroCosteUpdateInput,
  type CicloRepartoCreateInput,
  type CicloRepartoUpdateInput,
  type EscenarioCreateInput,
  type EscenarioUpdateInput,
  type FotoPrevisionCreateInput,
  type PeriodoReparto,
  type PrevisionQuery,
  type RevertirRepartoInput,
  ROLES_LECTURA_ADMINISTRACION,
  ROLES_DIRECCION,
  ROLES_INTERNOS,
  ROLES_ADMINISTRACION,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { Idempotente } from '../common/idempotencia/idempotente.decorator';
import { VersionEsperada } from '../common/version';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CentrosCosteService } from './centros-coste.service';
import { ForecastService } from './forecast.service';
import { PresupuestosCentroService } from './presupuestos-centro.service';
import { PresupuestosClaseService } from './presupuestos-clase.service';
import { RepartosService } from './repartos.service';

const fechaQuery = z.object({
  hasta: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato esperado: AAAA-MM-DD'),
});
const cicloQuery = z.object({ cicloId: z.string().uuid().optional() });
const ejercicioQuery = z.object({
  ejercicio: z.coerce.number().int().min(2000).max(2100),
});
const escenarioQuery = z.object({ escenarioId: z.string().uuid().optional() });
const ejercicioCentroQuery = ejercicioQuery.extend({
  centroId: z.string().uuid().optional(),
});

/**
 * Control analítico (SAP CO / Oracle Cost Management y EPM). Lectura:
 * admin, gerente, administración y lector; el rol obra ve el coste completo,
 * la previsión y las líneas de reparto de sus obras. Maestros (centros,
 * ciclos, escenarios) y ejecución/reversión de repartos: admin y gerente.
 * Fotos de previsión: además administración.
 */
@Controller('control-analitico')
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class ControlAnaliticoController {
  constructor(
    private readonly centros: CentrosCosteService,
    private readonly repartos: RepartosService,
    private readonly forecast: ForecastService,
    private readonly presupuestosCentro: PresupuestosCentroService,
    private readonly presupuestosClase: PresupuestosClaseService,
  ) {}

  /* ─────────────────────────── centros de coste ─────────────────────────── */

  @Get('centros')
  listarCentros() {
    return this.centros.listar();
  }

  /** Saldo analítico por centro y cuenta: primario, recibido, repartido. */
  @Get('centros/saldos')
  saldos(
    @Query(new ZodValidationPipe(periodoRepartoSchema)) q: PeriodoReparto,
  ) {
    return this.centros.saldos(q);
  }

  @Get('centros/:id')
  centro(@Param('id', ParseUUIDPipe) id: string) {
    return this.centros.obtener(id);
  }

  @Post('centros')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearCentro(
    @Body(new ZodValidationPipe(centroCosteCreateSchema))
    body: CentroCosteCreateInput,
  ) {
    return this.centros.crear(body);
  }

  @Patch('centros/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarCentro(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(centroCosteUpdateSchema))
    body: CentroCosteUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.centros.actualizar(id, body, version);
  }

  /* ─────────────────────────── ciclos de reparto ─────────────────────────── */

  @Get('ciclos')
  ciclos() {
    return this.repartos.listar();
  }

  @Get('ciclos/:id')
  ciclo(@Param('id', ParseUUIDPipe) id: string) {
    return this.repartos.obtener(id);
  }

  @Post('ciclos')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearCiclo(
    @Body(new ZodValidationPipe(cicloRepartoCreateSchema))
    body: CicloRepartoCreateInput,
  ) {
    return this.repartos.crear(body);
  }

  @Patch('ciclos/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarCiclo(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cicloRepartoUpdateSchema))
    body: CicloRepartoUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.repartos.actualizar(id, body, version);
  }

  /**
   * Segmentos adicionales del ciclo (Fase 19): sustituye la lista; vacía =
   * ciclo simple. `If-Match` con la versión del ciclo.
   */
  @Post('ciclos/:id/segmentos')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  @HttpCode(200)
  definirSegmentos(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(segmentosCicloSchema))
    body: SegmentosCicloInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.repartos.definirSegmentos(id, body, version);
  }

  /* ─────────────────── presupuesto por centro de coste ─────────────────── */

  @Get('presupuestos')
  presupuestos(
    @Query(new ZodValidationPipe(ejercicioQuery)) q: { ejercicio: number },
  ) {
    return this.presupuestosCentro.listar(q.ejercicio);
  }

  /** Real frente a presupuesto por centro, con desviación y serie mensual. */
  @Get('presupuestos/control')
  controlPresupuesto(
    @Query(new ZodValidationPipe(presupuestoCentrosQuerySchema))
    q: PresupuestoCentrosQuery,
  ) {
    return this.presupuestosCentro.control(q);
  }

  @Post('presupuestos')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearPresupuesto(
    @Body(new ZodValidationPipe(presupuestoCentroCreateSchema))
    body: PresupuestoCentroCreateInput,
  ) {
    return this.presupuestosCentro.crear(body);
  }

  @Patch('presupuestos/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarPresupuesto(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(presupuestoCentroUpdateSchema))
    body: PresupuestoCentroUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.presupuestosCentro.actualizar(id, body, version);
  }

  /* ─────────── presupuesto por centro y clase de coste (Fase 24) ─────────── */

  @Get('presupuestos-clase')
  listarPresupuestosClase(
    @Query(new ZodValidationPipe(ejercicioCentroQuery))
    q: {
      ejercicio: number;
      centroId?: string;
    },
  ) {
    return this.presupuestosClase.listar(q.ejercicio, q.centroId);
  }

  /** Real frente a presupuesto por centro y clase, con semáforo. */
  @Get('presupuestos-clase/control')
  controlPresupuestoClases(
    @Query(new ZodValidationPipe(presupuestoClasesQuerySchema))
    q: PresupuestoClasesQuery,
  ) {
    return this.presupuestosClase.control(q);
  }

  @Post('presupuestos-clase')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearPresupuestoClase(
    @Body(new ZodValidationPipe(presupuestoClaseCreateSchema))
    body: PresupuestoClaseCreateInput,
  ) {
    return this.presupuestosClase.crear(body);
  }

  @Patch('presupuestos-clase/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarPresupuestoClase(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(presupuestoClaseUpdateSchema))
    body: PresupuestoClaseUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.presupuestosClase.actualizar(id, body, version);
  }

  /** Previsualización del reparto (no escribe nada). */
  @Post('ciclos/:id/simular')
  @HttpCode(200)
  simular(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(periodoRepartoSchema)) body: PeriodoReparto,
  ) {
    return this.repartos.simular(id, body);
  }

  @Post('ciclos/:id/ejecutar')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  ejecutar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(periodoRepartoSchema)) body: PeriodoReparto,
  ) {
    return this.repartos.ejecutar(id, body);
  }

  @Get('ejecuciones')
  ejecuciones(
    @Query(new ZodValidationPipe(cicloQuery)) q: { cicloId?: string },
  ) {
    return this.repartos.ejecuciones(q);
  }

  @Get('ejecuciones/:id')
  @Roles(...ROLES_INTERNOS)
  ejecucion(@Param('id', ParseUUIDPipe) id: string) {
    return this.repartos.ejecucion(id);
  }

  @Post('ejecuciones/:id/revertir')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  @HttpCode(200)
  revertir(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(revertirRepartoSchema))
    body: RevertirRepartoInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.repartos.revertir(id, body, version);
  }

  /* ─────────────────────── coste completo y previsión ─────────────────────── */

  @Get('coste-obras')
  @Roles(...ROLES_INTERNOS)
  costeObras(@Query(new ZodValidationPipe(fechaQuery)) q: { hasta: string }) {
    return this.forecast.costeObras(q.hasta);
  }

  @Get('escenarios')
  @Roles(...ROLES_INTERNOS)
  escenarios() {
    return this.forecast.escenarios();
  }

  @Post('escenarios')
  @Roles(...ROLES_DIRECCION)
  @Idempotente()
  crearEscenario(
    @Body(new ZodValidationPipe(escenarioCreateSchema))
    body: EscenarioCreateInput,
  ) {
    return this.forecast.crearEscenario(body);
  }

  @Post('escenarios/predeterminados')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  @HttpCode(200)
  predeterminados() {
    return this.forecast.escenariosPredeterminados();
  }

  @Patch('escenarios/:id')
  @Idempotente()
  @Roles(...ROLES_DIRECCION)
  actualizarEscenario(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(escenarioUpdateSchema))
    body: EscenarioUpdateInput,
    @VersionEsperada({ exigible: true }) version: number | undefined,
  ) {
    return this.forecast.actualizarEscenario(id, body, version);
  }

  /** Rolling forecast por escenario, con varianza frente a la línea base. */
  @Get('forecast')
  @Roles(...ROLES_INTERNOS)
  prevision(
    @Query(new ZodValidationPipe(previsionQuerySchema)) q: PrevisionQuery,
  ) {
    return this.forecast.prevision(q);
  }

  @Get('fotos')
  fotos(
    @Query(new ZodValidationPipe(escenarioQuery)) q: { escenarioId?: string },
  ) {
    return this.forecast.fotos(q.escenarioId);
  }

  @Post('fotos')
  @Roles(...ROLES_ADMINISTRACION)
  @Idempotente()
  crearFoto(
    @Body(new ZodValidationPipe(fotoPrevisionCreateSchema))
    body: FotoPrevisionCreateInput,
  ) {
    return this.forecast.crearFoto(body);
  }
}
