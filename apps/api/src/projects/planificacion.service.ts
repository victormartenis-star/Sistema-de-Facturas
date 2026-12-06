import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
} from '@nestjs/common';
import {
  budgetItems,
  budgets,
  certifications,
  idempotencyKeys,
  lineasBasePlanificacion as lineasBase,
  mesesLineaBasePlanificacion as mesesBase,
  projectPhases,
  type Tx,
} from '@erp/db';
import {
  calcularCurvaS,
  calcularPlanificacion,
  lineaBaseParamsSchema,
  lineaBaseSchema,
  obraPlanificacionParamsSchema,
  toCents,
  versionLineaBaseSchema,
  type CurvaSDto,
  type LineaBaseDto,
  type ResumenLineaBaseDto,
} from '@erp/shared';
import { and, asc, desc, eq, isNull, lt, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService, type EntradaAuditoria } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  CODIGO_CLAVE_REUTILIZADA,
  CODIGO_EN_CURSO,
  hashCuerpo,
} from '../common/idempotencia/idempotencia.interceptor';
import { CODIGO_VERSION_CONFLICT } from '../common/version';
import { DbService } from '../db/db.service';

type Cabecera = typeof lineasBase.$inferSelect;
type Plan = ReturnType<typeof calcularPlanificacion>;

function resumenPlan(
  plan: Pick<
    Plan,
    | 'fechaInicio'
    | 'fechaFin'
    | 'presupuestoProgramadoCentimos'
    | 'presupuestoSinProgramarCentimos'
  >,
) {
  return {
    fechaInicio: plan.fechaInicio,
    fechaFin: plan.fechaFin,
    presupuestoProgramadoCentimos:
      plan.presupuestoProgramadoCentimos.toString(),
    presupuestoSinProgramarCentimos:
      plan.presupuestoSinProgramarCentimos.toString(),
  };
}

function resumenLineaBase(fila: Cabecera): ResumenLineaBaseDto {
  return {
    ...resumenPlan(fila),
    id: fila.id,
    obraId: fila.obraId,
    presupuestoId: fila.presupuestoId,
    numero: fila.numero,
    estado: fila.status,
    version: fila.version,
    creadaEn: fila.creadaEn.toISOString(),
    aprobadaEn: fila.aprobadaEn?.toISOString() ?? null,
  };
}

function serializarImportes(
  importes: ReturnType<typeof calcularCurvaS>[number]['mensual'],
) {
  return {
    pvLineaBaseCentimos: importes.pvLineaBaseCentimos.toString(),
    planVigenteCentimos: importes.planVigenteCentimos.toString(),
    avanceCertificadoCentimos: importes.avanceCertificadoCentimos.toString(),
    desviacionPlanCentimos: importes.desviacionPlanCentimos.toString(),
    desviacionAvanceCentimos: importes.desviacionAvanceCentimos.toString(),
  };
}

function versionExigida(ifMatch: string | undefined): number {
  if (ifMatch === undefined) {
    throw new HttpException(
      {
        code: 'PRECONDITION_REQUIRED',
        message: 'Falta la cabecera If-Match con la versión de la línea base',
      },
      428,
    );
  }
  const coincidencia = /^(?:"([1-9]\d*)"|([1-9]\d*))$/.exec(ifMatch.trim());
  const version = versionLineaBaseSchema.safeParse(
    Number(coincidencia?.[1] ?? coincidencia?.[2]),
  );
  if (!version.success) {
    throw new BadRequestException({
      code: 'IF_MATCH_INVALID',
      message: 'If-Match debe contener una versión entera positiva',
    });
  }
  return version.data;
}

@Injectable()
export class PlanificacionService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  async generar(obraId: string, idempotencyKey?: string) {
    obraPlanificacionParamsSchema.parse({ obraId });
    return this.mutar(
      obraId,
      idempotencyKey,
      null,
      null,
      async (tx, companyId) => {
        const { presupuestoId, plan } = await this.cargarPlan(
          tx,
          companyId,
          obraId,
        );
        if (!presupuestoId) {
          throw new ConflictException({
            code: 'PLANIFICACION_SIN_PRESUPUESTO_ACTIVO',
            message:
              'La obra necesita un presupuesto activo para generar su línea base',
          });
        }
        // La fila de obra está bloqueada, también frente a otra generación.
        const [ultima] = await tx
          .select({ numero: lineasBase.numero })
          .from(lineasBase)
          .where(
            and(
              eq(lineasBase.companyId, companyId),
              eq(lineasBase.obraId, obraId),
            ),
          )
          .orderBy(desc(lineasBase.numero))
          .limit(1);
        const { meses, ...totales } = plan;
        const [fila] = await tx
          .insert(lineasBase)
          .values({
            ...totales,
            companyId,
            obraId,
            presupuestoId,
            numero: (ultima?.numero ?? 0) + 1,
          })
          .returning();
        const desglose = [...meses];
        // Acota los parámetros SQL aunque el calendario abarque muchos meses.
        const tamanoLote = 5000;
        for (let inicio = 0; inicio < desglose.length; inicio += tamanoLote) {
          await tx.insert(mesesBase).values(
            desglose
              .slice(inicio, inicio + tamanoLote)
              .map(([mes, pvCentimos]) => ({
                companyId,
                lineaBaseId: fila.id,
                mes,
                pvCentimos,
              })),
          );
        }
        return { anterior: null, lineaBase: await this.detalle(tx, fila) };
      },
    );
  }

  async aprobar(
    obraId: string,
    lineaBaseId: string,
    ifMatch: string | undefined,
    idempotencyKey?: string,
  ) {
    lineaBaseParamsSchema.parse({ obraId, lineaBaseId });
    const version = versionExigida(ifMatch);
    return this.mutar(
      obraId,
      idempotencyKey,
      lineaBaseId,
      version,
      async (tx, companyId) => {
        const fila = await this.cabecera(tx, companyId, obraId, lineaBaseId);
        if (fila.version !== version) {
          throw new PreconditionFailedException({
            code: CODIGO_VERSION_CONFLICT,
            versionActual: fila.version,
            message: 'La versión de la línea base ha cambiado',
          });
        }
        const anterior = await this.detalle(tx, fila);
        const aprobada = await cambiarEstado(
          tx,
          lineasBase,
          'linea_base_planificacion',
          fila.id,
          fila.status,
          'aprobada',
          { aprobadaEn: sql`now()` },
          version,
        );
        return {
          anterior,
          lineaBase: { ...anterior, ...resumenLineaBase(aprobada) },
        };
      },
    );
  }

  async listar(obraId: string): Promise<ResumenLineaBaseDto[]> {
    obraPlanificacionParamsSchema.parse({ obraId });
    await exigirObraAccesible(this.dbs, obraId);
    const filas = await this.dbs.db
      .select()
      .from(lineasBase)
      .where(
        and(
          eq(lineasBase.companyId, this.dbs.getCompanyId()),
          eq(lineasBase.obraId, obraId),
        ),
      )
      .orderBy(desc(lineasBase.numero));
    return filas.map(resumenLineaBase);
  }

  async obtener(obraId: string, lineaBaseId: string): Promise<LineaBaseDto> {
    lineaBaseParamsSchema.parse({ obraId, lineaBaseId });
    return this.dbs.db.transaction(
      async (tx) => {
        await exigirObraAccesible(this.dbs, obraId, { tx });
        return this.detalle(
          tx,
          await this.cabecera(tx, this.dbs.getCompanyId(), obraId, lineaBaseId),
        );
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async curvaS(obraId: string, lineaBaseId: string): Promise<CurvaSDto> {
    lineaBaseParamsSchema.parse({ obraId, lineaBaseId });
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(
      async (tx) => {
        await exigirObraAccesible(this.dbs, obraId, { tx });
        const fila = await this.cabecera(tx, companyId, obraId, lineaBaseId);
        if (fila.status !== 'aprobada') {
          throw new ConflictException({
            code: 'LINEA_BASE_NO_APROBADA',
            message: 'La Curva S requiere una línea base aprobada',
          });
        }
        const lineaBase = await this.cargarMeses(tx, fila);
        const { presupuestoId, plan } = await this.cargarPlan(
          tx,
          companyId,
          obraId,
        );
        const mes = sql<string>`to_char(${certifications.certDate}, 'YYYY-MM')`;
        const certificado = await tx
          .select({
            mes,
            importe: sql<string>`sum(${certifications.periodAmount})`,
          })
          .from(certifications)
          .where(
            and(
              eq(certifications.companyId, companyId),
              eq(certifications.projectId, obraId),
              eq(certifications.status, 'facturada'),
              isNull(certifications.deletedAt),
            ),
          )
          .groupBy(mes);
        const puntos = calcularCurvaS(
          lineaBase,
          plan.meses,
          new Map(
            certificado.map(({ mes, importe }) => [mes, toCents(importe)]),
          ),
        );
        return {
          lineaBase: resumenLineaBase(fila),
          planVigente: { ...resumenPlan(plan), presupuestoId },
          puntos: puntos.map(({ mes, mensual, acumulado }) => ({
            mes,
            mensual: serializarImportes(mensual),
            acumulado: serializarImportes(acumulado),
          })),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async cargarPlan(tx: Tx, companyId: string, obraId: string) {
    const hija = alias(budgetItems, 'partida_hija');
    const presupuesto = tx
      .select({ id: budgets.id })
      .from(budgets)
      .where(
        and(
          eq(budgets.companyId, companyId),
          eq(budgets.projectId, obraId),
          eq(budgets.status, 'activo'),
          isNull(budgets.deletedAt),
        ),
      )
      .orderBy(desc(budgets.createdAt), desc(budgets.id))
      .limit(1)
      .as('presupuesto_activo');
    // Presupuesto, partidas y fechas se leen en la misma instantánea SQL.
    const partidas = await tx
      .select({
        presupuestoId: presupuesto.id,
        importe: budgetItems.totalAmount,
        fechaInicio: projectPhases.plannedStartDate,
        fechaFin: projectPhases.plannedEndDate,
      })
      .from(presupuesto)
      .leftJoin(
        budgetItems,
        and(
          eq(budgetItems.budgetId, presupuesto.id),
          notExists(
            tx
              .select({ id: hija.id })
              .from(hija)
              .where(
                and(
                  eq(hija.budgetId, budgetItems.budgetId),
                  eq(hija.parentCode, budgetItems.code),
                ),
              ),
          ),
        ),
      )
      .leftJoin(
        projectPhases,
        and(
          eq(projectPhases.id, budgetItems.phaseId),
          eq(projectPhases.companyId, companyId),
          eq(projectPhases.projectId, obraId),
          isNull(projectPhases.deletedAt),
        ),
      );
    return {
      presupuestoId: partidas[0]?.presupuestoId ?? null,
      plan: calcularPlanificacion(
        partidas.flatMap(({ importe, fechaInicio, fechaFin }) =>
          importe === null
            ? []
            : [{ importeCentimos: toCents(importe), fechaInicio, fechaFin }],
        ),
      ),
    };
  }

  private async cabecera(
    tx: Tx,
    companyId: string,
    obraId: string,
    lineaBaseId: string,
  ) {
    const [fila] = await tx
      .select()
      .from(lineasBase)
      .where(
        and(
          eq(lineasBase.companyId, companyId),
          eq(lineasBase.obraId, obraId),
          eq(lineasBase.id, lineaBaseId),
        ),
      )
      .limit(1);
    if (!fila)
      throw new NotFoundException({
        code: 'LINEA_BASE_NO_ENCONTRADA',
        message: 'Línea base no encontrada',
      });
    return fila;
  }

  private async cargarMeses(tx: Tx, fila: Cabecera) {
    const meses = await tx
      .select({ mes: mesesBase.mes, pv: mesesBase.pvCentimos })
      .from(mesesBase)
      .where(
        and(
          eq(mesesBase.companyId, fila.companyId),
          eq(mesesBase.lineaBaseId, fila.id),
        ),
      )
      .orderBy(asc(mesesBase.mes));
    return new Map(meses.map(({ mes, pv }) => [mes, pv]));
  }

  private async detalle(tx: Tx, fila: Cabecera): Promise<LineaBaseDto> {
    const meses = await this.cargarMeses(tx, fila);
    return {
      ...resumenLineaBase(fila),
      meses: [...meses].map(([mes, pv]) => ({
        mes,
        pvLineaBaseCentimos: pv.toString(),
      })),
    };
  }

  private async mutar(
    obraId: string,
    idempotencyKey: string | undefined,
    lineaBaseId: string | null,
    version: number | null,
    ejecutar: (
      tx: Tx,
      companyId: string,
    ) => Promise<{ anterior: LineaBaseDto | null; lineaBase: LineaBaseDto }>,
  ) {
    const { companyId, userId } = this.dbs.getContext();
    const clave = idempotencyKey?.trim();
    if (
      clave !== undefined &&
      (!clave || clave.length > 255 || /\p{Cc}/u.test(clave))
    ) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key debe tener entre 1 y 255 caracteres válidos',
      });
    }
    const ruta = `/projects/${obraId}/lineas-base${lineaBaseId ? `/${lineaBaseId}/aprobar` : ''}`;

    return this.dbs.db.transaction(async (tx) => {
      await exigirObraAccesible(this.dbs, obraId, { tx, bloquear: true });
      let registroId: string | undefined;
      if (clave) {
        const reserva = {
          userId,
          method: 'POST',
          path: ruta,
          requestHash: hashCuerpo(null),
          requestContextHash: hashCuerpo({
            userId,
            obraId,
            lineaBaseId,
            version,
          }),
          status: 'procesando',
          expiresAt: sql`now() + interval '24 hours'`,
          responseStatus: null,
          responseBody: null,
          lockedUntil: null,
        };
        const [registro] = await tx
          .insert(idempotencyKeys)
          .values({ ...reserva, companyId, key: clave })
          .onConflictDoUpdate({
            target: [idempotencyKeys.companyId, idempotencyKeys.key],
            set: reserva,
            setWhere: lt(idempotencyKeys.expiresAt, sql`now()`),
          })
          .returning({ id: idempotencyKeys.id });
        if (!registro) {
          const [existente] = await tx
            .select()
            .from(idempotencyKeys)
            .where(
              and(
                eq(idempotencyKeys.companyId, companyId),
                eq(idempotencyKeys.key, clave),
              ),
            );
          if (
            existente.userId !== userId ||
            existente.method !== 'POST' ||
            existente.path !== ruta ||
            existente.requestHash !== reserva.requestHash ||
            existente.requestContextHash !== reserva.requestContextHash
          ) {
            throw new ConflictException({
              code: CODIGO_CLAVE_REUTILIZADA,
              message: 'La Idempotency-Key ya se usó con otra petición',
            });
          }
          if (existente.status !== 'completada') {
            throw new ConflictException({
              code: CODIGO_EN_CURSO,
              message: 'La petición con esta Idempotency-Key está en curso',
            });
          }
          return {
            lineaBase: lineaBaseSchema.parse(existente.responseBody),
            repetida: true,
          };
        }
        registroId = registro.id;
      }

      const { anterior, lineaBase } = await ejecutar(tx, companyId);
      if (registroId) {
        const respuesta = {
          status: 'completada',
          responseStatus: anterior ? 200 : 201,
          responseBody: lineaBase,
        };
        await tx
          .update(idempotencyKeys)
          .set(respuesta)
          .where(eq(idempotencyKeys.id, registroId));
      }
      const evento: EntradaAuditoria = {
        entityType: 'linea_base_planificacion',
        entityId: lineaBase.id,
        action: anterior ? 'update' : 'create',
        oldData: anterior,
        newData: lineaBase,
      };
      await this.audit.registrar(tx, evento);
      return { lineaBase, repetida: false };
    });
  }
}
