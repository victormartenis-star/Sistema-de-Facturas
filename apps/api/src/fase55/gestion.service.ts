import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, isNull, lte } from 'drizzle-orm';
import {
  contacts,
  liquidityScenarios as escenarios,
  paymentTermsAgreed as pactos,
  type Tx,
} from '@erp/db';
import {
  escenarioPmp,
  periodosMediosSaldos,
  type DecisionOfertaInput,
  type EscenarioLiquidez55Input,
  type OfertaProntoPagoInput,
  type OfertasProntoPagoQuery,
  type PactoPagoInput,
  type RegistrosLiquidezQuery,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { ambito55, dto55, terceroNoEncontrado, type Ambito55 } from './ambito';
import { leerCartera } from './cartera';
import { crearOferta, decidirOferta, listarOfertas } from './ofertas';

function dtoPacto(p: typeof pactos.$inferSelect) {
  return {
    id: p.id,
    terceroId: p.contactId,
    vigenteDesde: p.effectiveFrom,
    dias: p.termDays,
    referencia: p.reference,
    version: p.version,
  };
}
function dtoEscenario(e: typeof escenarios.$inferSelect) {
  return {
    id: e.id,
    nombre: e.name,
    terceroId: e.contactId,
    fecha: e.cutoffDate,
    pmpObjetivoDias: e.targetPmpDays,
    retrasoPmcDias: e.pmcDelayDays,
    liberarRetenciones: e.releaseRetentions,
    version: e.version,
  };
}
type Cambio = { respuesta: { id: string }; anterior?: unknown };

@Injectable()
export class GestionLiquidezService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private escribir(
    entidad: string,
    ruta: string,
    cuerpo: unknown,
    clave: string | undefined,
    version: number | undefined,
    ejecutar: (tx: Tx, companyId: string, userId: string) => Promise<Cambio>,
  ) {
    if (!clave?.trim())
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Falta Idempotency-Key',
      });
    const { userId, companyId } = this.dbs.getContext();
    return this.dbs.db.transaction(async (tx) => {
      const { moneda } = await ambito55(this.dbs, tx);
      const contextoMonetario =
        entidad === 'payment_terms_agreed' ? {} : { moneda };
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta,
        cuerpo,
        metodo: version ? 'PATCH' : 'POST',
        contexto: { version: version ?? null, ...contextoMonetario },
      });
      if (idem.repetida) return idem.respuesta;
      const { respuesta, anterior } = await ejecutar(tx, companyId, userId);
      const dto = dto55({ ...respuesta, ...contextoMonetario });
      await completarIdempotenciaTx(tx, idem.id, version ? 200 : 201, dto);
      await this.audit.registrar(tx, {
        entityType: entidad,
        entityId: dto.id,
        action: version ? 'update' : 'create',
        oldData: anterior ? dto55(anterior) : undefined,
        newData: dto,
      });
      return dto;
    });
  }

  private listar<T>(
    q: OfertasProntoPagoQuery,
    fn: (tx: Tx, a: Ambito55) => Promise<T>,
  ) {
    return this.dbs.db.transaction(
      async (tx) => {
        const a = await ambito55(this.dbs, tx, q);
        return dto55(await fn(tx, a));
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  pactos(q: RegistrosLiquidezQuery) {
    return this.listar(q, async (tx, a) => {
      const rows = await tx
        .select()
        .from(pactos)
        .where(
          and(
            eq(pactos.companyId, a.companyId),
            q.terceroId ? eq(pactos.contactId, q.terceroId) : undefined,
            q.fecha ? lte(pactos.effectiveFrom, q.fecha) : undefined,
          ),
        )
        .orderBy(pactos.contactId, desc(pactos.effectiveFrom));
      return rows.map(dtoPacto);
    });
  }

  crearPacto(d: PactoPagoInput, clave?: string) {
    return this.escribir(
      'payment_terms_agreed',
      '/analisis-financiero/pactos',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        const [proveedor] = await tx
          .select({ kind: contacts.kind })
          .from(contacts)
          .where(
            and(
              eq(contacts.companyId, companyId),
              eq(contacts.id, d.terceroId),
              isNull(contacts.deletedAt),
            ),
          )
          .for('no key update');
        if (!proveedor) throw terceroNoEncontrado();
        if (proveedor.kind === 'cliente')
          throw new UnprocessableEntityException({
            code: 'SUPPLIER_REQUIRED',
            message: 'El tercero debe ser proveedor',
          });
        const [pacto] = await tx
          .insert(pactos)
          .values({
            companyId,
            createdBy: userId,
            contactId: d.terceroId,
            effectiveFrom: d.vigenteDesde,
            termDays: d.dias,
            reference: d.referencia,
          })
          .onConflictDoNothing()
          .returning();
        if (!pacto)
          throw new ConflictException({
            code: 'PAYMENT_TERMS_EXISTS',
            message: 'Ya hay un pacto para esa fecha de efecto',
          });
        return { respuesta: dtoPacto(pacto) };
      },
    );
  }

  escenarios(q: RegistrosLiquidezQuery) {
    return this.listar(q, async (tx, a) => {
      const rows = await tx
        .select()
        .from(escenarios)
        .where(
          and(
            eq(escenarios.companyId, a.companyId),
            q.terceroId ? eq(escenarios.contactId, q.terceroId) : undefined,
            q.fecha ? lte(escenarios.cutoffDate, q.fecha) : undefined,
          ),
        )
        .orderBy(desc(escenarios.cutoffDate), escenarios.id);
      return rows.map(dtoEscenario);
    });
  }

  crearEscenario(d: EscenarioLiquidez55Input, clave?: string) {
    return this.escribir(
      'liquidity_scenario',
      '/analisis-financiero/escenarios',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        const a = await ambito55(this.dbs, tx, d);
        const cartera = await leerCartera(
          tx,
          a,
          d.fecha.slice(0, 4) + '-01-01',
          d.fecha,
        );
        const saldos = periodosMediosSaldos(cartera);
        const simulacion =
          cartera.cobertura === 'completa'
            ? escenarioPmp({
                ...cartera.pendientes,
                diasPeriodo: cartera.diasPeriodo,
                comprasNetasCentimos: saldos.comprasCentimos,
                ventasNetasCentimos: saldos.ventasCentimos,
                pmpActualDias: cartera.pmp.dias,
                pmpObjetivoDias: BigInt(d.pmpObjetivoDias),
                retrasoPmcDias: BigInt(d.retrasoPmcDias),
                liberarRetenciones: d.liberarRetenciones,
              })
            : null;
        const [row] = await tx
          .insert(escenarios)
          .values({
            companyId,
            createdBy: userId,
            contactId: d.terceroId,
            name: d.nombre,
            cutoffDate: d.fecha,
            targetPmpDays: d.pmpObjetivoDias,
            pmcDelayDays: d.retrasoPmcDias,
            releaseRetentions: d.liberarRetenciones,
          })
          .returning();
        return {
          respuesta: {
            ...dtoEscenario(row),
            simulacion,
            cobertura: cartera.cobertura,
          },
        };
      },
    );
  }

  ofertas(q: OfertasProntoPagoQuery) {
    return this.listar(q, (tx, a) => listarOfertas(tx, a, q));
  }
  crearOferta(d: OfertaProntoPagoInput, clave?: string) {
    return this.escribir(
      'early_payment_offer',
      '/pronto-pago/ofertas',
      d,
      clave,
      undefined,
      (tx, companyId, userId) => crearOferta(tx, companyId, userId, d),
    );
  }
  decidir(
    id: string,
    d: DecisionOfertaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la oferta');
    return this.escribir(
      'early_payment_offer',
      '/pronto-pago/ofertas/' + id,
      d,
      clave,
      version,
      (tx, companyId, userId) =>
        decidirOferta(tx, companyId, userId, id, version, d),
    );
  }
}
