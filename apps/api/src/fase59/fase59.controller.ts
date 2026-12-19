import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ROLES_ADMINISTRACION,
  ROLES_APROBADOR,
  ROLES_LECTURA_ADMINISTRACION,
  bajaDeterioroSchema,
  deterioroSchema,
  deteriorosQuerySchema,
  dudosoCobroQuerySchema,
  gestionCobroSchema,
  previsionRetencionSchema,
  rechazarDeterioroSchema,
  retencionesObraQuerySchema,
  revertirDeterioroSchema,
  revisionActivosSchema,
  trimestreQuerySchema,
  type BajaDeterioroInput,
  type DeterioroInput,
  type DeteriorosQuery,
  type DudosoCobroQuery,
  type GestionCobroInput,
  type PrevisionRetencionInput,
  type RechazarDeterioroInput,
  type RetencionesObraQuery,
  type RevertirDeterioroInput,
  type RevisionActivosInput,
  type TrimestreQuery,
} from '@erp/shared';
import { Roles } from '../auth/roles';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CalidadActivosService } from './calidad-activos.service';

const uuid = new ParseUUIDPipe();

/**
 * Calidad de activos (Fase 59). Administración propone expedientes y anota
 * gestiones; los aprueba, revierte o da de baja otra persona aprobadora
 * (SoD). Las retenciones de obra las ve también el jefe de obra, de sus obras.
 */
@Controller()
@Roles(...ROLES_LECTURA_ADMINISTRACION)
export class CalidadActivosController {
  constructor(private readonly s: CalidadActivosService) {}

  @Get('deterioros')
  deterioros(
    @Query(new ZodValidationPipe(deteriorosQuerySchema)) q: DeteriorosQuery,
  ) {
    return this.s.deterioros(q);
  }

  @Get('deterioros/revision')
  revision(
    @Query(new ZodValidationPipe(trimestreQuerySchema)) q: TrimestreQuery,
  ) {
    return this.s.revision(q);
  }

  @Post('deterioros/revision')
  @Roles(...ROLES_APROBADOR)
  firmarRevision(
    @Body(new ZodValidationPipe(revisionActivosSchema)) d: RevisionActivosInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.firmarRevision(d, clave);
  }

  @Get('deterioros/:id')
  deterioro(@Param('id', uuid) id: string) {
    return this.s.deterioro(id);
  }

  @Post('deterioros')
  @Roles(...ROLES_ADMINISTRACION)
  proponer(
    @Body(new ZodValidationPipe(deterioroSchema)) d: DeterioroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.proponer(d, clave);
  }

  @Post('deterioros/:id/aprobar')
  @Roles(...ROLES_APROBADOR)
  aprobar(
    @Param('id', uuid) id: string,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.aprobar(id, ifMatch, clave);
  }

  @Post('deterioros/:id/rechazar')
  @Roles(...ROLES_APROBADOR)
  rechazar(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(rechazarDeterioroSchema))
    d: RechazarDeterioroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.rechazar(id, d, ifMatch, clave);
  }

  @Post('deterioros/:id/revertir')
  @Roles(...ROLES_APROBADOR)
  revertir(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(revertirDeterioroSchema))
    d: RevertirDeterioroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.revertir(id, d, ifMatch, clave);
  }

  @Post('deterioros/:id/baja')
  @Roles(...ROLES_APROBADOR)
  baja(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(bajaDeterioroSchema)) d: BajaDeterioroInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.baja(id, d, ifMatch, clave);
  }

  @Get('dudoso-cobro')
  dudosoCobro(
    @Query(new ZodValidationPipe(dudosoCobroQuerySchema)) q: DudosoCobroQuery,
  ) {
    return this.s.dudosoCobro(q);
  }

  @Post('dudoso-cobro/:id/gestiones')
  @Roles(...ROLES_ADMINISTRACION)
  gestion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(gestionCobroSchema)) d: GestionCobroInput,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.registrarGestion(id, d, clave);
  }

  @Get('retenciones-obra')
  @Roles(...ROLES_LECTURA_ADMINISTRACION, 'obra')
  retenciones(
    @Query(new ZodValidationPipe(retencionesObraQuerySchema))
    q: RetencionesObraQuery,
  ) {
    return this.s.retencionesObra(q);
  }

  @Post('retenciones-obra/:id/prevision')
  @Roles(...ROLES_ADMINISTRACION)
  prevision(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(previsionRetencionSchema))
    d: PrevisionRetencionInput,
    @Headers('if-match') ifMatch?: string,
    @Headers('idempotency-key') clave?: string,
  ) {
    return this.s.prevision(id, d, ifMatch, clave);
  }
}
