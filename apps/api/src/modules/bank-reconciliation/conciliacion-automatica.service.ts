import { HttpException, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  bankAccounts,
  bankReconciliationRules,
  bankTransactions,
  type BankReconciliationRule,
} from '@erp/db';
import {
  MONEDA_FUNCIONAL,
  centsToNumeric,
  conciliacionAutomaticaSchema,
  diferenciasAuditoria,
  parsearTiposCambio,
  planConciliacionAutomatica,
  reglaConciliacionCreateSchema,
  reglaConciliacionUpdateSchema,
  toCents,
  valorarPosicionDivisas,
  type ConciliacionAutomaticaInput,
  type PosicionDivisasDto,
  type PosicionDivisasQuery,
  type ReglaConciliacionCreateInput,
  type ReglaConciliacionDto,
  type ReglaConciliacionUpdateInput,
  type ResultadoConciliacionAutomaticaDto,
  type ResultadoMovimientoAuto,
  type TipoCandidatoAuto,
} from '@erp/shared';
import { AuditService } from '../../audit/audit.service';
import { errorBanca, reglaBanca } from '../../banca/comun';
import { usuarioPersistible } from '../../common/request-context';
import { conflictoVersion, verificarVersion } from '../../common/version';
import { DbService } from '../../db/db.service';
import { BankReconciliationService } from './bank-reconciliation.service';

function reglaDto(r: BankReconciliationRule): ReglaConciliacionDto {
  return {
    id: r.id,
    nombre: r.name,
    bankAccountId: r.bankAccountId,
    prioridad: r.priority,
    toleranciaImporte: Number(r.amountTolerance),
    ventanaDias: r.dateWindowDays,
    puntuacionMinima: r.minScore,
    exigirReferencia: r.requireReference,
    exigirTercero: r.requireCounterparty,
    tipos: r.kinds as TipoCandidatoAuto[],
    activa: r.isActive,
    version: r.version,
  };
}

/** Lo que la auditoría compara de una regla (antes / después). */
const valoresRegla = (r: BankReconciliationRule) => ({
  name: r.name,
  priority: r.priority,
  amountTolerance: r.amountTolerance,
  dateWindowDays: r.dateWindowDays,
  minScore: r.minScore,
  requireReference: r.requireReference,
  requireCounterparty: r.requireCounterparty,
  kinds: r.kinds,
  isActive: r.isActive,
});

/** Código y mensaje de un rechazo de la API (RFC 7807) para el informe de la ejecución. */
function rechazo(e: unknown): { errorCode: string; mensaje: string } {
  if (e instanceof HttpException) {
    const r = e.getResponse() as { code?: string; message?: string } | string;
    if (typeof r === 'object') {
      return {
        errorCode: r.code ?? 'ERROR',
        mensaje: String(r.message ?? e.message),
      };
    }
    return { errorCode: 'ERROR', mensaje: r };
  }
  throw e;
}

/**
 * Conciliación bancaria automática por reglas (SAP Bank Statement
 * Reconciliation rules / Oracle Autoreconciliation): reglas con prioridad,
 * tolerancia, ventana de fecha valor, puntuación mínima, referencia y
 * NIF/tercero. La ejecución calcula un plan puro y concilia cada
 * emparejamiento con la conciliación de siempre (su transacción, su
 * `If-Match` con la versión leída, período cerrado, comisión y diferencia de
 * cambio, auditoría); un fallo no detiene el resto y queda en el informe. Lo
 * ambiguo queda para la conciliación asistida.
 */
@Injectable()
export class ConciliacionAutomaticaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly conciliacion: BankReconciliationService,
  ) {}

  async listarReglas(bankAccountId?: string): Promise<ReglaConciliacionDto[]> {
    const filtros = [
      eq(bankReconciliationRules.companyId, this.dbs.getCompanyId()),
    ];
    if (bankAccountId) {
      filtros.push(
        or(
          isNull(bankReconciliationRules.bankAccountId),
          eq(bankReconciliationRules.bankAccountId, bankAccountId),
        )!,
      );
    }
    const filas = await this.dbs.db
      .select()
      .from(bankReconciliationRules)
      .where(and(...filtros))
      .orderBy(
        asc(bankReconciliationRules.priority),
        asc(bankReconciliationRules.name),
      );
    return filas.map(reglaDto);
  }

  async crearRegla(
    input: ReglaConciliacionCreateInput,
  ): Promise<ReglaConciliacionDto> {
    const d = reglaConciliacionCreateSchema.parse(input);
    if (d.bankAccountId)
      await this.conciliacion.findBankAccount(d.bankAccountId);
    const companyId = this.dbs.getCompanyId();
    try {
      const fila = await this.dbs.db.transaction(async (tx) => {
        const [r] = await tx
          .insert(bankReconciliationRules)
          .values({
            companyId,
            bankAccountId: d.bankAccountId ?? null,
            name: d.nombre,
            priority: d.prioridad,
            amountTolerance: centsToNumeric(toCents(d.toleranciaImporte)),
            dateWindowDays: d.ventanaDias,
            minScore: d.puntuacionMinima,
            requireReference: d.exigirReferencia,
            requireCounterparty: d.exigirTercero,
            kinds: [...new Set(d.tipos)],
            isActive: d.activa,
            createdBy: usuarioPersistible(),
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'bank_reconciliation_rule',
          entityId: r.id,
          action: 'create',
          newData: r,
        });
        return r;
      });
      return reglaDto(fila);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw errorBanca(
          'BANK_RECON_RULE_DUPLICATE',
          `Ya hay una regla llamada «${d.nombre}»`,
        );
      }
      throw e;
    }
  }

  async actualizarRegla(
    id: string,
    input: ReglaConciliacionUpdateInput,
    version: number | undefined,
  ): Promise<ReglaConciliacionDto> {
    const d = reglaConciliacionUpdateSchema.parse(input);
    try {
      const fila = await this.dbs.db.transaction(async (tx) => {
        const [r] = await tx
          .select()
          .from(bankReconciliationRules)
          .where(
            and(
              eq(bankReconciliationRules.id, id),
              eq(bankReconciliationRules.companyId, this.dbs.getCompanyId()),
            ),
          )
          .for('update');
        if (!r) {
          throw errorBanca(
            'BANK_RECON_RULE_NOT_FOUND',
            'Regla de conciliación no encontrada',
          );
        }
        verificarVersion(r.version, version);
        const cambios = {
          ...(d.nombre !== undefined && { name: d.nombre }),
          ...(d.prioridad !== undefined && { priority: d.prioridad }),
          ...(d.toleranciaImporte !== undefined && {
            amountTolerance: centsToNumeric(toCents(d.toleranciaImporte)),
          }),
          ...(d.ventanaDias !== undefined && { dateWindowDays: d.ventanaDias }),
          ...(d.puntuacionMinima !== undefined && {
            minScore: d.puntuacionMinima,
          }),
          ...(d.exigirReferencia !== undefined && {
            requireReference: d.exigirReferencia,
          }),
          ...(d.exigirTercero !== undefined && {
            requireCounterparty: d.exigirTercero,
          }),
          ...(d.tipos !== undefined && { kinds: [...new Set(d.tipos)] }),
          ...(d.activa !== undefined && { isActive: d.activa }),
        };
        const [nueva] = await tx
          .update(bankReconciliationRules)
          .set({ ...cambios, version: r.version + 1, updatedAt: new Date() })
          .where(
            and(
              eq(bankReconciliationRules.id, r.id),
              eq(bankReconciliationRules.version, r.version),
            ),
          )
          .returning();
        if (!nueva) throw conflictoVersion(r.version);
        await this.audit.registrar(tx, {
          entityType: 'bank_reconciliation_rule',
          entityId: r.id,
          action: 'update',
          oldData: valoresRegla(r),
          newData: diferenciasAuditoria(valoresRegla(r), valoresRegla(nueva)),
        });
        return nueva;
      });
      return reglaDto(fila);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw errorBanca(
          'BANK_RECON_RULE_DUPLICATE',
          'Ya hay otra regla con ese nombre',
        );
      }
      throw e;
    }
  }

  /**
   * Ejecuta (o simula) la conciliación automática de los movimientos
   * pendientes de la cuenta con las reglas activas aplicables (de la cuenta
   * o generales), por prioridad.
   */
  async ejecutar(
    input: ConciliacionAutomaticaInput,
  ): Promise<ResultadoConciliacionAutomaticaDto> {
    const d = conciliacionAutomaticaSchema.parse(input);
    const cuenta = await this.conciliacion.findBankAccount(d.bankAccountId);
    const companyId = this.dbs.getCompanyId();
    const filtros = [
      eq(bankReconciliationRules.companyId, companyId),
      eq(bankReconciliationRules.isActive, true),
      or(
        isNull(bankReconciliationRules.bankAccountId),
        eq(bankReconciliationRules.bankAccountId, cuenta.id),
      )!,
    ];
    if (d.reglaIds?.length) {
      filtros.push(inArray(bankReconciliationRules.id, d.reglaIds));
    }
    const reglas = await this.dbs.db
      .select()
      .from(bankReconciliationRules)
      .where(and(...filtros));
    if (d.reglaIds?.length && reglas.length !== new Set(d.reglaIds).size) {
      throw errorBanca(
        'BANK_RECON_RULE_NOT_FOUND',
        'Alguna regla no existe, está inactiva o es de otra cuenta',
      );
    }
    if (reglas.length === 0) {
      throw errorBanca(
        'BANK_RECON_NO_RULES',
        'No hay reglas de conciliación activas para esta cuenta',
      );
    }
    const pendientes = (
      await this.conciliacion.list({
        bankAccountId: cuenta.id,
        reconciled: false,
      })
    ).filter((m) => !d.hasta || m.transactionDate <= d.hasta);
    const versiones = new Map(pendientes.map((m) => [m.id, m.version]));
    const candidatos = await this.conciliacion.candidatos(cuenta.id);
    const plan = reglaBanca(() =>
      planConciliacionAutomatica({
        movimientos: pendientes.map((m) => ({
          id: m.id,
          importe: m.amount,
          fecha: m.transactionDate,
          fechaValor: m.valueDate ?? null,
          concepto: m.concept,
          referencia: m.bankReference,
          nifContraparte: m.counterpartyTaxId ?? null,
          moneda: m.currency ?? null,
        })),
        candidatos,
        reglas: reglas.map((r) => ({
          id: r.id,
          nombre: r.name,
          prioridad: r.priority,
          toleranciaImporte: r.amountTolerance,
          ventanaDias: r.dateWindowDays,
          puntuacionMinima: r.minScore,
          exigirReferencia: r.requireReference,
          exigirTercero: r.requireCounterparty,
          tipos: r.kinds as TipoCandidatoAuto[],
        })),
      }),
    );
    const resultados: ResultadoMovimientoAuto[] = [];
    for (const e of plan.emparejamientos) {
      if (d.simular) {
        resultados.push({ ...e, estado: 'simulado' });
        continue;
      }
      try {
        await this.conciliacion.conciliar(
          e.movimientoId,
          {
            tipo: e.tipo,
            id: e.documentoId,
            ...(e.comision > 0 && { comision: e.comision }),
          },
          versiones.get(e.movimientoId),
        );
        resultados.push({ ...e, estado: 'conciliado' });
      } catch (err) {
        resultados.push({ ...e, estado: 'error', ...rechazo(err) });
      }
    }
    const conciliados = resultados.filter(
      (r) => r.estado === 'conciliado',
    ).length;
    const errores = resultados.filter((r) => r.estado === 'error').length;
    if (!d.simular) {
      await this.dbs.db.transaction((tx) =>
        this.audit.registrar(tx, {
          entityType: 'bank_reconciliation_run',
          entityId: cuenta.id,
          action: 'create',
          newData: {
            bankAccountId: cuenta.id,
            reglas: reglas.map((r) => r.id).sort(),
            hasta: d.hasta ?? null,
            movimientos: pendientes.length,
            conciliados,
            errores,
            asistidos: plan.asistidos.length,
            sinCandidato: plan.sinCandidato.length,
            emparejamientos: resultados.map((r) => ({
              movimientoId: r.movimientoId,
              tipo: r.tipo,
              documentoId: r.documentoId,
              reglaId: r.reglaId,
              estado: r.estado,
              errorCode: r.errorCode ?? null,
            })),
          },
        }),
      );
    }
    return {
      bankAccountId: cuenta.id,
      simulado: d.simular,
      reglas: reglas.length,
      movimientos: pendientes.length,
      conciliados,
      errores,
      resultados,
      asistidos: plan.asistidos,
      sinCandidato: plan.sinCandidato,
    };
  }

  /**
   * Posición en divisa (sin contabilizar): por cuenta en moneda extranjera,
   * el saldo de los apuntes importados en la divisa, su contravalor
   * histórico y, con el tipo indicado, el actual y la diferencia latente.
   */
  async posicionDivisas(q: PosicionDivisasQuery): Promise<PosicionDivisasDto> {
    const tipos = reglaBanca(() => parsearTiposCambio(q.tipos));
    const companyId = this.dbs.getCompanyId();
    const cuentas = await this.dbs.db
      .select({
        id: bankAccounts.id,
        nombre: bankAccounts.name,
        moneda: bankAccounts.currency,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          isNull(bankAccounts.deletedAt),
          ne(bankAccounts.currency, MONEDA_FUNCIONAL),
        ),
      );
    if (cuentas.length === 0) {
      return { cuentas: [], diferenciaLatenteTotal: 0, monedasSinTipo: [] };
    }
    const saldos = await this.dbs.db
      .select({
        cuenta: bankTransactions.bankAccountId,
        divisa: sql<string>`coalesce(sum(${bankTransactions.originalAmount}), 0)::text`,
        eur: sql<string>`coalesce(sum(${bankTransactions.amount}), 0)::text`,
      })
      .from(bankTransactions)
      .where(
        and(
          eq(bankTransactions.companyId, companyId),
          inArray(
            bankTransactions.bankAccountId,
            cuentas.map((c) => c.id),
          ),
        ),
      )
      .groupBy(bankTransactions.bankAccountId);
    const porCuenta = new Map(saldos.map((s) => [s.cuenta, s]));
    return reglaBanca(() =>
      valorarPosicionDivisas(
        cuentas.map((c) => ({
          bankAccountId: c.id,
          nombre: c.nombre,
          moneda: c.moneda,
          saldoDivisa: porCuenta.get(c.id)?.divisa ?? '0',
          saldoEurHistorico: porCuenta.get(c.id)?.eur ?? '0',
        })),
        tipos,
      ),
    );
  }
}
