import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  equipoCostesOperativos,
  invoices,
  type EquipoCosteOperativo,
} from '@erp/db';
import {
  costeOperativoAnularSchema,
  costeOperativoCreateSchema,
  costesOperativosQuerySchema,
  precioLitro,
  hoyMadrid,
  type CosteOperativoAnularInput,
  type CosteOperativoCreateInput,
  type CosteOperativoDto,
  type CostesOperativosQuery,
  type RegistroCosteOperativo,
  type TipoCosteOperativo,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { getRequestContext } from '../common/request-context';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { errorEam, n2 } from './comun';
import { EquiposEamService } from './equipos-eam.service';

/**
 * Costes operativos de los equipos para el TCO (Fase 26): combustible,
 * seguro (prorrateado por su cobertura) y otros. Registro analítico, sin
 * asientos ni cargo a obra: lo contable ya entra por la factura de compra,
 * que se enlaza una sola vez por equipo y concepto (índice único), y el
 * combustible de los partes de maquinaria solo se anota en litros (no se
 * valora), así que no hay doble cargo.
 */
@Injectable()
export class CostesOperativosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly equiposEam: EquiposEamService,
  ) {}

  private dto(c: EquipoCosteOperativo): CosteOperativoDto {
    return {
      id: c.id,
      equipoId: c.equipoId,
      tipo: c.tipo as TipoCosteOperativo,
      fecha: c.fecha,
      desde: c.desde,
      hasta: c.hasta,
      importe: Number(c.importe),
      litros: n2(c.litros),
      precioLitro: precioLitro(c.importe, c.litros),
      projectId: c.projectId,
      invoiceId: c.invoiceId,
      referencia: c.referencia,
      notas: c.notas,
      anulado: c.anuladoAt !== null,
      motivoAnulacion: c.motivoAnulacion,
      version: c.version,
    };
  }

  async listar(
    equipoId: string,
    input: CostesOperativosQuery,
  ): Promise<CosteOperativoDto[]> {
    const q = costesOperativosQuerySchema.parse(input);
    await this.equiposEam.equipo(this.dbs.db, equipoId);
    const filas = await this.dbs.db
      .select()
      .from(equipoCostesOperativos)
      .where(
        and(
          eq(equipoCostesOperativos.companyId, this.dbs.getCompanyId()),
          eq(equipoCostesOperativos.equipoId, equipoId),
          ...(q.tipo ? [eq(equipoCostesOperativos.tipo, q.tipo)] : []),
          ...(q.desde ? [gte(equipoCostesOperativos.fecha, q.desde)] : []),
          ...(q.hasta ? [lte(equipoCostesOperativos.fecha, q.hasta)] : []),
        ),
      )
      .orderBy(desc(equipoCostesOperativos.fecha))
      .limit(500);
    return filas.map((c) => this.dto(c));
  }

  /**
   * Alta de un coste operativo: el equipo visible, la obra accesible (rol
   * obra) y, si se enlaza, una factura de compra de la empresa no enlazada ya
   * a este equipo y concepto (EAM_COST_INVOICE_LINKED).
   */
  async crear(
    equipoId: string,
    input: CosteOperativoCreateInput,
  ): Promise<CosteOperativoDto> {
    const d = costeOperativoCreateSchema.parse(input);
    if (d.fecha > hoyMadrid()) {
      throw errorEam('EAM_COST_INVALID', 'La fecha no puede ser futura');
    }
    const companyId = this.dbs.getCompanyId();
    const fila = await this.dbs.db.transaction(async (tx) => {
      const e = await this.equiposEam.equipo(tx, equipoId, true);
      if (d.projectId) await this.equiposEam.obraAccesible(tx, d.projectId);
      if (d.invoiceId) {
        const [f] = await tx
          .select({ id: invoices.id, kind: invoices.kind })
          .from(invoices)
          .where(
            and(
              eq(invoices.id, d.invoiceId),
              eq(invoices.companyId, companyId),
            ),
          );
        if (!f || f.kind !== 'compra') {
          throw errorEam(
            'EAM_COST_INVOICE_INVALID',
            'La factura no es una factura de compra de la empresa',
          );
        }
      }
      try {
        const [c] = await tx
          .insert(equipoCostesOperativos)
          .values({
            companyId,
            equipoId: e.id,
            tipo: d.tipo,
            fecha: d.fecha,
            desde: d.desde ?? null,
            hasta: d.hasta ?? null,
            importe: d.importe.toFixed(2),
            litros: d.litros?.toFixed(2) ?? null,
            projectId: d.projectId ?? null,
            invoiceId: d.invoiceId ?? null,
            referencia: d.referencia ?? null,
            notas: d.notas ?? null,
            createdBy: getRequestContext()?.userId ?? null,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'equipo_coste_operativo',
          entityId: c.id,
          action: 'create',
          newData: c,
        });
        return c;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw errorEam(
            'EAM_COST_INVOICE_LINKED',
            'Esa factura ya está imputada a este equipo y concepto',
          );
        }
        throw err;
      }
    });
    return this.dto(fila);
  }

  /** Anulación motivada con If-Match: deja de contar en el TCO. */
  async anular(
    id: string,
    input: CosteOperativoAnularInput,
    version: number | undefined,
  ): Promise<CosteOperativoDto> {
    const d = costeOperativoAnularSchema.parse(input);
    const fila = await this.dbs.db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(equipoCostesOperativos)
        .where(
          and(
            eq(equipoCostesOperativos.id, id),
            eq(equipoCostesOperativos.companyId, this.dbs.getCompanyId()),
          ),
        )
        .for('update');
      if (!c)
        throw errorEam('EAM_COST_NOT_FOUND', 'Coste operativo no encontrado');
      await this.equiposEam.equipo(tx, c.equipoId);
      verificarVersion(c.version, version);
      if (c.anuladoAt) {
        throw errorEam('EAM_COST_CANCELLED', 'El coste ya está anulado');
      }
      const [n] = await tx
        .update(equipoCostesOperativos)
        .set({
          anuladoAt: new Date(),
          motivoAnulacion: d.motivo,
          version: c.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(equipoCostesOperativos.id, c.id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'equipo_coste_operativo',
        entityId: c.id,
        action: 'update',
        oldData: { anulado: false, version: c.version },
        newData: { anulado: true, motivo: d.motivo, version: n.version },
      });
      return n;
    });
    return this.dto(fila);
  }

  /**
   * Registros vigentes que tocan [desde, hasta] de los equipos dados, para
   * el TCO: fecha en el periodo o cobertura que lo pisa.
   */
  async registrosPeriodo(
    equipoIds: string[],
    desde: string,
    hasta: string,
  ): Promise<
    (RegistroCosteOperativo & { equipoId: string; projectId: string | null })[]
  > {
    if (equipoIds.length === 0) return [];
    const filas = await this.dbs.db
      .select()
      .from(equipoCostesOperativos)
      .where(
        and(
          eq(equipoCostesOperativos.companyId, this.dbs.getCompanyId()),
          inArray(equipoCostesOperativos.equipoId, equipoIds),
          isNull(equipoCostesOperativos.anuladoAt),
          or(
            and(
              gte(equipoCostesOperativos.fecha, desde),
              lte(equipoCostesOperativos.fecha, hasta),
            ),
            sql`(${equipoCostesOperativos.desde} <= ${hasta} AND ${equipoCostesOperativos.hasta} >= ${desde})`,
          ),
        ),
      );
    return filas.map((c) => ({
      equipoId: c.equipoId,
      projectId: c.projectId,
      tipo: c.tipo as TipoCosteOperativo,
      fecha: c.fecha,
      desde: c.desde,
      hasta: c.hasta,
      importe: c.importe,
    }));
  }
}
