import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import {
  journalEntries,
  ledgerAccounts,
  relatedPartyAccounts as cuentas,
  relatedPartyInterests as intereses,
  type Tx,
} from '@erp/db';
import {
  asientoInteresesVinculados,
  centsToNumeric,
  interesesMercadoCuentaCorriente,
  type DecidirInteresesInput,
  type EstadoInteresVinculado,
  type ProponerInteresesInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import {
  conflicto,
  leer64,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import {
  buscarCuenta,
  buscarParte,
  escribir60,
  exigirPasada,
  type Parte,
} from './comun';
import { movimientosCuenta } from './lectura';

type Interes = typeof intereses.$inferSelect;

const asientoDe = (i: Interes, cuenta: string) =>
  asientoInteresesVinculados({
    cuenta,
    cuentaGasto: i.expenseAccount,
    cuentaIngreso: i.incomeAccount,
    aFavorCentimos: i.receivableCents,
    enContraCentimos: i.payableCents,
    retencionPb: BigInt(i.withholdingBps),
  });
const dtoInteres = (i: Interes, cuenta: string) => ({
  id: i.id,
  cuentaVinculadaId: i.partyAccountId,
  cuenta,
  desde: i.periodFrom,
  hasta: i.periodTo,
  tipoPb: i.rateBps,
  baseDias: i.dayBasis,
  fundamento: i.rateBasis,
  retencionPb: i.withholdingBps,
  saldoInicialCentimos: i.openingCents,
  saldoFinalCentimos: i.closingCents,
  aFavorCentimos: i.receivableCents,
  enContraCentimos: i.payableCents,
  retencionCentimos: i.withholdingCents,
  /** Asiento propuesto o, con `asientoId`, el contabilizado. */
  apuntes: asientoDe(i, cuenta).lineas,
  estado: i.status as EstadoInteresVinculado,
  propuestoPor: i.createdBy,
  revisadoPor: i.reviewedBy,
  revisadoEn: i.reviewedAt,
  asientoId: i.journalEntryId,
  motivo: i.statusReason,
  version: i.version,
});

/** Intereses de mercado de las cuentas corrientes con socios y grupo. */
@Injectable()
export class InteresesVinculadosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  listar(ejercicio: number) {
    return leer64(this.dbs, async (tx, companyId) => ({
      ejercicio,
      intereses: (
        await tx
          .select({ i: intereses, cuenta: ledgerAccounts.code })
          .from(intereses)
          .innerJoin(
            cuentas,
            and(
              eq(cuentas.companyId, intereses.companyId),
              eq(cuentas.id, intereses.partyAccountId),
            ),
          )
          .innerJoin(
            ledgerAccounts,
            and(
              eq(ledgerAccounts.companyId, cuentas.companyId),
              eq(ledgerAccounts.id, cuentas.accountId),
            ),
          )
          .where(
            and(
              eq(intereses.companyId, companyId),
              gte(intereses.periodFrom, `${ejercicio}-01-01`),
              lte(intereses.periodTo, `${ejercicio}-12-31`),
            ),
          )
          .orderBy(asc(intereses.periodFrom), asc(intereses.createdAt))
      ).map((f) => dtoInteres(f.i, f.cuenta)),
    }));
  }

  /** La cuenta marcada, su código y su parte. */
  private async cuentaDe(tx: Tx, companyId: string, id: string) {
    const { accountId, partyId } = await buscarCuenta(tx, companyId, id);
    const [l] = await tx
      .select({ codigo: ledgerAccounts.code })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.id, accountId),
        ),
      );
    return {
      accountId,
      codigo: l.codigo,
      parte: await buscarParte(tx, companyId, partyId),
    };
  }

  private exigirVigencia(parte: Parte, desde: string, hasta: string) {
    if (
      desde < parte.validFrom ||
      (parte.validTo !== null && hasta > parte.validTo)
    )
      throw noValido(
        'RELATED_PARTY_NOT_IN_FORCE',
        'El periodo se sale de las fechas en que es parte vinculada',
      );
  }

  private async calcular(
    tx: Tx,
    companyId: string,
    accountId: string,
    d: {
      desde: string;
      hasta: string;
      tipoPb: number;
      baseDias: number;
      /** El propio asiento de intereses, que no los devenga. */
      sinAsiento?: string;
    },
  ) {
    const todos = await movimientosCuenta(
      tx,
      companyId,
      accountId,
      d.hasta,
      d.sinAsiento,
    );
    return interesesMercadoCuentaCorriente({
      desde: d.desde,
      hasta: d.hasta,
      saldoInicialCentimos: todos
        .filter((m) => m.fecha < d.desde)
        .reduce((s, m) => s + m.importeCentimos, 0n),
      movimientos: todos.filter((m) => m.fecha >= d.desde),
      tipoPb: BigInt(d.tipoPb),
      baseDias: d.baseDias as 360 | 365,
    });
  }

  proponer(d: ProponerInteresesInput, clave?: string) {
    return escribir60(
      this.dbs,
      this.audit,
      {
        entidad: 'related_party_interest',
        ruta: 'intereses',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        exigirPasada(d.hasta);
        const c = await this.cuentaDe(tx, companyId, d.cuentaVinculadaId);
        this.exigirVigencia(c.parte, d.desde, d.hasta);
        const [solapado] = await tx
          .select({ id: intereses.id })
          .from(intereses)
          .where(
            and(
              eq(intereses.companyId, companyId),
              eq(intereses.partyAccountId, d.cuentaVinculadaId),
              inArray(intereses.status, ['propuesto', 'contabilizado']),
              lte(intereses.periodFrom, d.hasta),
              gte(intereses.periodTo, d.desde),
            ),
          )
          .limit(1);
        if (solapado)
          throw conflicto(
            'INTEREST_PERIOD_OVERLAP',
            'Ya hay intereses de esa cuenta en parte del periodo',
          );
        const r = await this.calcular(tx, companyId, c.accountId, d);
        if (r.aFavorCentimos + r.enContraCentimos === 0n)
          throw noValido(
            'INTEREST_ZERO',
            'La cuenta no devenga intereses en el periodo',
          );
        if (r.enContraCentimos > 0n && !d.cuentaGasto)
          throw noValido(
            'INTEREST_ACCOUNT_REQUIRED',
            'Indica la cuenta de gasto (662) de los intereses',
          );
        if (r.aFavorCentimos > 0n && !d.cuentaIngreso)
          throw noValido(
            'INTEREST_ACCOUNT_REQUIRED',
            'Indica la cuenta de ingreso (762) de los intereses',
          );
        const { retencionCentimos } = asientoInteresesVinculados({
          cuenta: c.codigo,
          cuentaGasto: d.cuentaGasto ?? null,
          cuentaIngreso: d.cuentaIngreso ?? null,
          aFavorCentimos: r.aFavorCentimos,
          enContraCentimos: r.enContraCentimos,
          retencionPb: BigInt(d.retencionPb),
        });
        const [i] = await tx
          .insert(intereses)
          .values({
            companyId,
            createdBy: userId,
            partyAccountId: d.cuentaVinculadaId,
            periodFrom: d.desde,
            periodTo: d.hasta,
            rateBps: d.tipoPb,
            dayBasis: d.baseDias,
            rateBasis: d.fundamento,
            withholdingBps: d.retencionPb,
            expenseAccount: d.cuentaGasto ?? null,
            incomeAccount: d.cuentaIngreso ?? null,
            openingCents: r.saldoInicialCentimos,
            closingCents: r.saldoFinalCentimos,
            receivableCents: r.aFavorCentimos,
            payableCents: r.enContraCentimos,
            withholdingCents: retencionCentimos,
          })
          .returning();
        return { respuesta: dtoInteres(i, c.codigo), entidadId: i.id };
      },
    );
  }

  /** Contabiliza (otra persona) al fin del periodo, rechaza o anula. */
  decidir(
    id: string,
    d: DecidirInteresesInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la propuesta');
    return escribir60(
      this.dbs,
      this.audit,
      {
        entidad: 'related_party_interest',
        ruta: `intereses/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [i] = await tx
          .select()
          .from(intereses)
          .where(and(eq(intereses.companyId, companyId), eq(intereses.id, id)))
          .for('no key update');
        if (!i)
          throw noEncontrado(
            'RELATED_INTEREST_NOT_FOUND',
            'Propuesta de intereses no encontrada',
          );
        if (i.version !== version) throw conflictoVersion(i.version);
        if (d.estado === 'contabilizado' && i.createdBy === userId)
          throw sodConflicto(
            'Quien propone los intereses no puede contabilizarlos',
          );
        const c = await this.cuentaDe(tx, companyId, i.partyAccountId);
        const extra: Partial<typeof intereses.$inferInsert> = {
          statusReason: d.motivo ?? null,
        };
        if (i.status === 'propuesto') {
          extra.reviewedBy = userId;
          extra.reviewedAt = new Date();
        }
        if (d.estado === 'contabilizado' && i.status === 'propuesto')
          extra.journalEntryId = await this.contabilizar(tx, companyId, i, c);
        if (d.estado === 'anulado' && i.status === 'contabilizado')
          await this.anularAsiento(tx, companyId, i, d.motivo!);
        const nuevo = await cambiarEstado(
          tx,
          intereses,
          'related_party_interest',
          id,
          i.status as EstadoInteresVinculado,
          d.estado,
          extra,
          version,
        );
        return {
          respuesta: dtoInteres(nuevo, c.codigo),
          entidadId: id,
          anterior: dtoInteres(i, c.codigo),
        };
      },
    );
  }

  private async contabilizar(
    tx: Tx,
    companyId: string,
    i: Interes,
    c: { accountId: string; codigo: string; parte: Parte },
  ) {
    // La vinculación pudo cerrarse después de proponerlos.
    this.exigirVigencia(c.parte, i.periodFrom, i.periodTo);
    const concepto = `Intereses de la cuenta ${c.codigo} del ${i.periodFrom} al ${i.periodTo}`;
    const asiento = await this.contabilidad.contabilizarEnTx(tx, {
      companyId,
      fecha: i.periodTo,
      concepto,
      origen: 'interes_vinculado',
      origenId: i.id,
      lineas: asientoDe(i, c.codigo).lineas.map((l) => ({
        cuenta: l.cuenta,
        debe: centsToNumeric(l.debeCentimos),
        haber: centsToNumeric(l.haberCentimos),
        concepto,
        projectId: null,
        contactId: l.cuenta === c.codigo ? c.parte.contactId : null,
      })),
    });
    // Asentar bloquea el diario: lo que se lee ahora ya no puede cambiar.
    const r = await this.calcular(tx, companyId, c.accountId, {
      desde: i.periodFrom,
      hasta: i.periodTo,
      tipoPb: i.rateBps,
      baseDias: i.dayBasis,
      sinAsiento: asiento.id,
    });
    if (
      r.aFavorCentimos !== i.receivableCents ||
      r.enContraCentimos !== i.payableCents
    )
      throw conflicto(
        'INTEREST_STALE',
        'La cuenta ha cambiado desde la propuesta: recházala y vuelve a calcular',
      );
    return asiento.id;
  }

  /** El asiento pudo anularse ya desde el libro diario. */
  private async anularAsiento(
    tx: Tx,
    companyId: string,
    i: Interes,
    motivo: string,
  ) {
    const [e] = await tx
      .select({ estado: journalEntries.status })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.id, i.journalEntryId!),
        ),
      );
    if (e.estado === 'contabilizado')
      await this.contabilidad.anularEnTx(
        tx,
        companyId,
        i.journalEntryId!,
        motivo,
        i.periodTo,
      );
  }
}
