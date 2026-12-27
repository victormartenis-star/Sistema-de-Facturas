import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, between, eq, isNotNull, sql } from 'drizzle-orm';
import {
  closeChecklistItems,
  ebitdaAdjustments as ajustes,
  fiscalPeriodReopenings,
  fiscalPeriods,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  monthlyAccruals,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  alertasCierre,
  calidadResultado,
  cuentaAjustable,
  diasLaborablesCierre,
  ebitdaRecurrente,
  efectoEnResultado,
  estructuraCostes,
  limitesPeriodo,
  toCents,
  transicionAjusteValida,
  type AjusteEbitdaInput,
  type AjustesEbitdaQuery,
  type AlertasCierreQuery,
  type DecisionAjusteEbitdaInput,
  type EstadoAjusteEbitda,
  type Periodo56Query,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { escribir56, exigirMesAbierto56 } from './escritura';
import {
  ajustesAprobados,
  cuotasPendientes,
  leerDevengos,
  saldosVentana,
} from './lectura';

const noAjustable = (message: string) =>
  new UnprocessableEntityException({
    code: 'EBITDA_ADJUSTMENT_INVALID',
    message,
  });

/** EBITDA recurrente, umbral, ajustes trazables y métrica del cierre. */
@Injectable()
export class ResultadoService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /** Una sola foto del mayor para todas las cifras del informe. */
  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) => {
        const { companyId, moneda } = await ambito55(this.dbs, tx);
        return dto55({ moneda, ...(await fn(tx, companyId)) });
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  ebitda(q: Periodo56Query) {
    return this.leer((tx, companyId) => this.informe(tx, companyId, q));
  }

  private async informe(
    tx: Tx,
    companyId: string,
    { ejercicio, mes }: Periodo56Query,
  ) {
    const aprobados = await ajustesAprobados(tx, companyId, ejercicio, mes);
    const ventana = async (desde: number) => {
      const saldos = await saldosVentana(tx, companyId, ejercicio, desde, mes);
      const r = ebitdaRecurrente(
        saldos,
        aprobados.filter((a) => a.mes >= desde),
      );
      return {
        ...r,
        calidad: calidadResultado({
          resultadoCentimos: r.resultadoCentimos,
          ebitdaRecurrenteCentimos: r.ebitdaRecurrenteCentimos,
          cajaGeneradaCentimos: saldos
            .filter((s) => s.codigo.startsWith('57'))
            .reduce((t, s) => t + s.netoDeudorCentimos, 0n),
        }),
      };
    };
    const acumulado = await ventana(1);
    const delMes = await ventana(mes);
    const amort = await cuotasPendientes(tx, companyId, ejercicio, mes);
    const { calculo } = await leerDevengos(
      tx,
      companyId,
      ejercicio,
      mes,
      amort.importe,
    );
    const [periodo] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      );
    const pendientes = [
      ...(amort.cuotas > 0
        ? [
            {
              concepto: 'amortizacion' as const,
              importeCentimos: amort.importe,
            },
          ]
        : []),
      ...calculo.lineas.map((l) => ({
        concepto: l.concepto,
        importeCentimos: l.importeCentimos,
      })),
    ];
    const devengado =
      pendientes.length === 0 && calculo.faltanParametros.length === 0;
    return {
      ejercicio,
      mes,
      delMes,
      acumulado,
      devengo: {
        estado: devengado ? 'devengado' : 'resultado_no_devengado',
        periodoCerrado: periodo?.status === 'cerrado',
        pendientes,
        faltanParametros: calculo.faltanParametros,
        // Sin parámetros no hay tipo que aplicar: la estimación sería falsa.
        resultadoAjustadoEstimadoCentimos: calculo.faltanParametros.length
          ? null
          : acumulado.resultadoCentimos -
            amort.importe +
            efectoEnResultado(calculo.lineas),
      },
    };
  }

  /** Alertas de un mes. Se calculan al consultar: no guardan ni notifican. */
  alertas(q: AlertasCierreQuery) {
    const { ejercicio, mes } = q;
    return this.leer(async (tx, companyId) => {
      const { devengo, delMes } = await this.informe(tx, companyId, q);
      const tareas = {
        amortizacion: 'amortizacion',
        seguros: 'devengo_seguros',
        pagas_extra: 'devengo_pagas_extra',
        impuesto: 'impuesto_devengado',
      };
      const pendientes = [
        ...new Set(
          [
            ...devengo.pendientes.map((x) => x.concepto),
            ...devengo.faltanParametros,
          ].map((c) => tareas[c]),
        ),
      ];
      const firmadas = await tx
        .select({ codigo: closeChecklistItems.taskCode })
        .from(closeChecklistItems)
        .where(
          and(
            eq(closeChecklistItems.companyId, companyId),
            eq(closeChecklistItems.year, ejercicio),
            eq(closeChecklistItems.month, mes),
            isNotNull(closeChecklistItems.status),
          ),
        );
      const [borrador] = await tx
        .select({ id: monthlyAccruals.id })
        .from(monthlyAccruals)
        .where(
          and(
            eq(monthlyAccruals.companyId, companyId),
            eq(monthlyAccruals.year, ejercicio),
            eq(monthlyAccruals.month, mes),
            eq(monthlyAccruals.status, 'borrador'),
          ),
        );
      const [reaperturas] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(fiscalPeriodReopenings)
        .where(
          and(
            eq(fiscalPeriodReopenings.companyId, companyId),
            eq(fiscalPeriodReopenings.year, ejercicio),
            eq(fiscalPeriodReopenings.month, mes),
          ),
        );
      const propuestos = await this.filas(tx, companyId, {
        ejercicio,
        mes,
        estado: 'propuesta',
      });
      return {
        ejercicio,
        mes,
        alertas: alertasCierre({
          cerrado: devengo.periodoCerrado,
          finMes: limitesPeriodo(ejercicio, mes).hasta,
          hoy: new Date().toISOString().slice(0, 10),
          pendientes,
          firmadas: firmadas.map((f) => f.codigo),
          faltanParametros: devengo.faltanParametros.length > 0,
          borradorSinAprobar: !!borrador,
          ajustesPropuestos: propuestos.length,
          noRecurrenteCentimos:
            delMes.cuentasNoRecurrentesCentimos + delMes.ajustesCentimos,
          resultadoCentimos: delMes.resultadoCentimos,
          umbralNoRecurrentesBps: BigInt(q.umbralNoRecurrentesBps),
          reaperturas: reaperturas.n,
        }),
      };
    });
  }

  umbral({ ejercicio, mes }: Periodo56Query) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      mes,
      ...estructuraCostes(
        await saldosVentana(tx, companyId, ejercicio, 1, mes),
        await ajustesAprobados(tx, companyId, ejercicio, mes),
      ),
    }));
  }

  metricas(ejercicio: number) {
    return this.leer(async (tx, companyId) => {
      const periodos = await tx
        .select()
        .from(fiscalPeriods)
        .where(
          and(
            eq(fiscalPeriods.companyId, companyId),
            eq(fiscalPeriods.year, ejercicio),
          ),
        );
      const reaperturas = new Map(
        (
          await tx
            .select({
              mes: fiscalPeriodReopenings.month,
              n: sql<number>`count(*)::int`,
            })
            .from(fiscalPeriodReopenings)
            .where(
              and(
                eq(fiscalPeriodReopenings.companyId, companyId),
                eq(fiscalPeriodReopenings.year, ejercicio),
              ),
            )
            .groupBy(fiscalPeriodReopenings.month)
        ).map((r) => [r.mes, r.n]),
      );
      return {
        ejercicio,
        meses: Array.from({ length: 12 }, (_, i) => {
          const p = periodos.find((x) => x.month === i + 1);
          const cerrado = p?.status === 'cerrado' && p.closedAt;
          return {
            mes: i + 1,
            estado: p?.status ?? 'abierto',
            diasLaborables: cerrado
              ? diasLaborablesCierre(
                  limitesPeriodo(ejercicio, i + 1).hasta,
                  cerrado.toISOString().slice(0, 10),
                )
              : null,
            reaperturas: reaperturas.get(i + 1) ?? 0,
          };
        }),
      };
    });
  }

  /* ───────────────────────── ajustes trazables ───────────────────────── */

  private async filas(
    ex: DbOrTx,
    companyId: string,
    f: Partial<AjustesEbitdaQuery> & { id?: string },
  ) {
    const rango =
      f.ejercicio === undefined
        ? undefined
        : between(
            journalEntries.entryDate,
            limitesPeriodo(f.ejercicio, f.mes ?? 1).desde,
            limitesPeriodo(f.ejercicio, f.mes ?? 12).hasta,
          );
    const filas = await ex
      .select({
        a: ajustes,
        numero: journalEntries.number,
        fecha: journalEntries.entryDate,
        estadoAsiento: journalEntries.status,
        cuenta: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        concepto: journalEntryLines.description,
      })
      .from(ajustes)
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntries.companyId, ajustes.companyId),
          eq(journalEntries.id, ajustes.entryId),
        ),
      )
      .innerJoin(
        journalEntryLines,
        and(
          eq(journalEntryLines.companyId, ajustes.companyId),
          eq(journalEntryLines.id, ajustes.entryLineId),
        ),
      )
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerAccounts.companyId, ajustes.companyId),
          eq(ledgerAccounts.id, journalEntryLines.accountId),
        ),
      )
      .where(
        and(
          eq(ajustes.companyId, companyId),
          f.id ? eq(ajustes.id, f.id) : undefined,
          f.estado ? eq(ajustes.status, f.estado) : undefined,
          rango,
        ),
      )
      .orderBy(asc(journalEntries.entryDate), asc(ajustes.createdAt));
    return filas.map(({ a, ...x }) => {
      const deudor = toCents(x.debe) > toCents(x.haber);
      return {
        id: a.id,
        version: a.version,
        estado: a.status as EstadoAjusteEbitda,
        asientoId: a.entryId,
        asientoNumero: x.numero,
        asientoAnulado: x.estadoAsiento === 'anulado',
        fecha: x.fecha,
        apunteId: a.entryLineId,
        cuenta: x.cuenta,
        concepto: x.concepto,
        importeCentimos: a.amountCents,
        /** Positivo: el ajuste aumenta el EBITDA recurrente. */
        efectoCentimos: deudor ? a.amountCents : -a.amountCents,
        motivo: a.reason,
        referencia: a.reference,
        propuestaPor: a.createdBy,
        revisadaPor: a.reviewedBy,
        fechaRevision: a.reviewedAt,
        motivoRevision: a.reviewReason,
      };
    });
  }

  listarAjustes(q: AjustesEbitdaQuery) {
    return this.leer(async (tx, companyId) => ({
      ejercicio: q.ejercicio,
      ajustes: await this.filas(tx, companyId, q),
    }));
  }

  /** El apunte sigue vivo, es ajustable y cubre el importe. */
  private async validarApunte(
    tx: Tx,
    companyId: string,
    apunteId: string,
    importe: bigint,
  ) {
    const [x] = await tx
      .select({
        entryId: journalEntries.id,
        fecha: journalEntries.entryDate,
        estado: journalEntries.status,
        origen: journalEntries.source,
        reversesId: journalEntries.reversesId,
        cuenta: ledgerAccounts.code,
        recurrente: ledgerAccounts.recurrente,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntries.companyId, journalEntryLines.companyId),
          eq(journalEntries.id, journalEntryLines.entryId),
        ),
      )
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerAccounts.companyId, journalEntryLines.companyId),
          eq(ledgerAccounts.id, journalEntryLines.accountId),
        ),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, companyId),
          eq(journalEntryLines.id, apunteId),
        ),
      )
      .for('no key update', { of: journalEntries });
    if (!x)
      throw new NotFoundException({
        code: 'JOURNAL_LINE_NOT_FOUND',
        message: 'Apunte no encontrado',
      });
    await exigirMesAbierto56(
      tx,
      this.contabilidad,
      companyId,
      Number(x.fecha.slice(0, 4)),
      Number(x.fecha.slice(5, 7)),
    );
    if (x.estado !== 'contabilizado' || x.reversesId)
      throw new ConflictException({
        code: 'EBITDA_ADJUSTMENT_ENTRY_STATE',
        message: 'El asiento está anulado o es un contra-asiento',
      });
    if (
      ['regularizacion_ejercicio', 'cierre_ejercicio'].includes(x.origen) ||
      !cuentaAjustable(x.cuenta)
    )
      throw noAjustable(
        'Solo se ajustan apuntes de explotación, sin amortización ni deterioros',
      );
    if (!x.recurrente)
      throw noAjustable(
        `La cuenta ${x.cuenta} ya está marcada como no recurrente`,
      );
    const neto = toCents(x.debe) - toCents(x.haber);
    if (importe > (neto < 0n ? -neto : neto))
      throw noAjustable('El ajuste supera el importe del apunte');
    return x.entryId;
  }

  proponer(d: AjusteEbitdaInput, clave?: string) {
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'ebitda_adjustment',
        ruta: '/analisis-financiero/ajustes-ebitda',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const importe = BigInt(d.importeCentimos);
        const entryId = await this.validarApunte(
          tx,
          companyId,
          d.apunteId,
          importe,
        );
        const [a] = await tx
          .insert(ajustes)
          .values({
            companyId,
            createdBy: userId,
            entryId,
            entryLineId: d.apunteId,
            amountCents: importe,
            reason: d.motivo,
            reference: d.referencia,
          })
          .onConflictDoNothing()
          .returning();
        if (!a)
          throw new ConflictException({
            code: 'EBITDA_ADJUSTMENT_EXISTS',
            message: 'El apunte ya tiene un ajuste vivo',
          });
        const [respuesta] = await this.filas(tx, companyId, { id: a.id });
        return { respuesta, entidadId: a.id };
      },
    );
  }

  decidir(
    id: string,
    d: DecisionAjusteEbitdaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el ajuste');
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'ebitda_adjustment',
        ruta: `/analisis-financiero/ajustes-ebitda/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [a] = await tx
          .select()
          .from(ajustes)
          .where(and(eq(ajustes.companyId, companyId), eq(ajustes.id, id)))
          .for('no key update');
        if (!a)
          throw new NotFoundException({
            code: 'EBITDA_ADJUSTMENT_NOT_FOUND',
            message: 'Ajuste no encontrado',
          });
        if (a.version !== version) throw conflictoVersion(a.version);
        if (!transicionAjusteValida(a.status as EstadoAjusteEbitda, d.estado))
          throw new ConflictException({
            code: 'EBITDA_ADJUSTMENT_STATE',
            message: `Un ajuste en estado «${a.status}» no admite esta decisión`,
          });
        const [anterior] = await this.filas(tx, companyId, { id });
        if (d.estado === 'aprobada') {
          if (a.createdBy === userId)
            throw new ForbiddenException({
              code: 'SOD_CONFLICT',
              message: 'Otra persona debe aprobar el ajuste',
            });
          await this.validarApunte(tx, companyId, a.entryLineId, a.amountCents);
        } else
          await exigirMesAbierto56(
            tx,
            this.contabilidad,
            companyId,
            Number(anterior.fecha.slice(0, 4)),
            Number(anterior.fecha.slice(5, 7)),
          );
        await cambiarEstado(
          tx,
          ajustes,
          'ebitda_adjustment',
          id,
          a.status as EstadoAjusteEbitda,
          d.estado,
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo ?? null,
          },
          version,
        );
        const [respuesta] = await this.filas(tx, companyId, { id });
        return { respuesta, anterior, entidadId: id };
      },
    );
  }
}
