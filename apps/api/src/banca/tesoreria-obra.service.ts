import { createHash } from 'node:crypto';
import type { z } from 'zod';
import {
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  lte,
  sql,
} from 'drizzle-orm';
import {
  bankAccounts,
  bankStatements,
  bankTransactions,
  contacts,
  invoiceLines,
  invoices,
  paymentMilestones,
  sepaRemittanceItems,
  sepaRemittances,
  type BankStatement,
  type SepaRemittance,
  type Tx,
} from '@erp/db';
import {
  addDays,
  centsToNumeric,
  conciliacionNorma43DtoSchema,
  conciliarMovimientosObra,
  cuentaNorma43CoincideIban,
  extractoNorma43DtoSchema,
  fromCents,
  importarNorma43Schema,
  normalizarIban,
  parseNorma43Exacto,
  previsionTesoreriaObra,
  previsionTesoreriaObraQuerySchema,
  referenciaPartida,
  remesaObraCreateSchema,
  remesaObraDtoSchema,
  repartirPorObra,
  toCents,
  hoyMadrid,
  validarVencimientosRemesaObra,
  verificarPain001,
  type CandidatoConciliacionObra,
  type ClaseFlujoObra,
  type ConciliacionNorma43Dto,
  type ExtractoNorma43Dto,
  type FlujoTesoreriaObra,
  type ImportarNorma43Input,
  type PrevisionTesoreriaObraDto,
  type PrevisionTesoreriaObraQuery,
  type RemesaObraCreateInput,
  type RemesaObraDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { getRequestContext } from '../common/request-context';
import { exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { registrarLiquidacion, type Contexto } from '../treasury/liquidaciones';
import { errorBanca, reglaBanca } from './comun';
import { RemesasService } from './remesas.service';

/** Ventana de búsqueda de vencimientos alrededor del extracto (días). */
const VENTANA_CANDIDATOS = 60;

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/**
 * Fase 36 — Tesorería por obra: previsión de cobros y pagos de la obra,
 * remesas de transferencias (`pain.001`) de una obra con aprobación separada
 * de quien las prepara, y extractos Norma 43 conciliados contra remesas y
 * vencimientos.
 */
@Injectable()
export class TesoreriaObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly remesas: RemesasService,
  ) {}

  private usuario(): string {
    return getRequestContext()!.userId;
  }

  private contexto(tx: Tx): Contexto {
    return {
      tx,
      audit: this.audit,
      companyId: this.dbs.getCompanyId(),
      userId: getRequestContext()?.userId ?? null,
    };
  }

  /** Obras de las líneas de cada factura (`null` = línea sin obra). */
  private async obrasDeFacturas(
    tx: Tx,
    facturaIds: string[],
  ): Promise<Map<string, { obraId: string | null; baseCentimos: bigint }[]>> {
    const mapa = new Map<
      string,
      { obraId: string | null; baseCentimos: bigint }[]
    >();
    if (facturaIds.length === 0) return mapa;
    const filas = await tx
      .select({
        facturaId: invoiceLines.invoiceId,
        obraId: invoiceLines.projectId,
        base: invoiceLines.baseAmount,
      })
      .from(invoiceLines)
      .where(inArray(invoiceLines.invoiceId, [...new Set(facturaIds)]));
    for (const f of filas) {
      const lista = mapa.get(f.facturaId) ?? [];
      lista.push({ obraId: f.obraId, baseCentimos: toCents(f.base) });
      mapa.set(f.facturaId, lista);
    }
    return mapa;
  }

  private obraExclusiva(
    lineas: { obraId: string | null }[] | undefined,
  ): string | null {
    const obras = [...new Set((lineas ?? []).map((l) => l.obraId))];
    return obras.length === 1 ? obras[0] : null;
  }

  /* ───────────────────────────── previsión ───────────────────────────── */

  async prevision(
    obraId: string,
    query: PrevisionTesoreriaObraQuery,
  ): Promise<PrevisionTesoreriaObraDto> {
    const q = previsionTesoreriaObraQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await exigirObraAccesible(this.dbs, obraId, { tx });
      const vencimientos = await tx
        .select({
          id: paymentMilestones.id,
          facturaId: invoices.id,
          importe: paymentMilestones.amount,
          liquidado: paymentMilestones.settledAmount,
          fecha: paymentMilestones.dueDate,
          direccion: paymentMilestones.direction,
          clase: paymentMilestones.kind,
          subcontrata: invoices.certSubcontrataId,
          ejecucion: sepaRemittances.executionDate,
        })
        .from(paymentMilestones)
        .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
        .leftJoin(
          sepaRemittanceItems,
          and(
            eq(sepaRemittanceItems.milestoneId, paymentMilestones.id),
            eq(sepaRemittanceItems.status, 'incluida'),
          ),
        )
        .leftJoin(
          sepaRemittances,
          eq(sepaRemittances.id, sepaRemittanceItems.remittanceId),
        )
        .where(
          and(
            eq(paymentMilestones.companyId, companyId),
            eq(paymentMilestones.status, 'previsto'),
            eq(invoices.companyId, companyId),
            eq(invoices.status, 'aprobada'),
            isNull(invoices.deletedAt),
            lte(paymentMilestones.dueDate, q.hasta),
            sql`exists (select 1 from ${invoiceLines} where ${invoiceLines.invoiceId} = ${invoices.id} and ${invoiceLines.projectId} = ${obraId})`,
          ),
        );
      const lineas = await this.obrasDeFacturas(
        tx,
        vencimientos.map((v) => v.facturaId),
      );
      const flujos: FlujoTesoreriaObra[] = [];
      for (const v of vencimientos) {
        const pendiente = toCents(v.importe) - toCents(v.liquidado);
        const magnitud = pendiente < 0n ? -pendiente : pendiente;
        if (magnitud === 0n) continue;
        const reparto = repartirPorObra(
          magnitud,
          (lineas.get(v.facturaId) ?? []).map((l) => ({
            obraId: l.obraId ?? '',
            baseCentimos: l.baseCentimos,
          })),
        );
        const cuota = reparto.get(obraId) ?? 0n;
        if (cuota === 0n) continue;
        const clase: ClaseFlujoObra =
          v.clase === 'retencion'
            ? v.direccion === 'cobro'
              ? 'retencion_cobrar'
              : 'retencion_pagar'
            : v.direccion === 'cobro'
              ? 'cobro'
              : v.subcontrata
                ? 'pago_subcontrata'
                : 'pago_proveedor';
        flujos.push({
          fecha: v.ejecucion ?? v.fecha,
          importeCentimos: cuota,
          clase,
        });
      }
      return reglaBanca(() =>
        previsionTesoreriaObra({
          obraId,
          desde: q.desde,
          hasta: q.hasta,
          flujos,
        }),
      );
    });
  }

  /* ─────────────────────────── remesas de obra ─────────────────────────── */

  private async bloquearRemesaObra(
    tx: Tx,
    id: string,
  ): Promise<SepaRemittance & { projectId: string }> {
    const [r] = await tx
      .select()
      .from(sepaRemittances)
      .where(
        and(
          eq(sepaRemittances.id, id),
          eq(sepaRemittances.companyId, this.dbs.getCompanyId()),
        ),
      )
      .for('update');
    if (!r || !r.projectId)
      throw errorBanca('SEPA_REMITTANCE_NOT_FOUND', 'Remesa no encontrada');
    const accesibles = await this.dbs.getObrasAccesibles(tx);
    if (accesibles !== null && !accesibles.includes(r.projectId))
      throw errorBanca('SEPA_REMITTANCE_NOT_FOUND', 'Remesa no encontrada');
    return r as SepaRemittance & { projectId: string };
  }

  private async remesaDto(tx: Tx, r: SepaRemittance): Promise<RemesaObraDto> {
    const partidas = await tx
      .select()
      .from(sepaRemittanceItems)
      .where(
        and(
          eq(sepaRemittanceItems.companyId, r.companyId),
          eq(sepaRemittanceItems.remittanceId, r.id),
        ),
      )
      .orderBy(asc(sepaRemittanceItems.position));
    return remesaObraDtoSchema.parse({
      id: r.id,
      obraId: r.projectId,
      numero: r.number,
      cuentaId: r.bankAccountId,
      estado: r.status,
      version: r.version,
      fechaEjecucion: r.executionDate,
      totalCentimos: toCents(r.totalAmount).toString(),
      numeroOperaciones: r.itemCount,
      aprobada: r.approvedAt !== null,
      aprobadaPor: r.approvedBy,
      ibanOrdenante: r.debtorIban,
      xmlHash: r.xmlHash,
      partidas: partidas.map((p) => ({
        id: p.id,
        vencimientoId: p.milestoneId,
        endToEndId: p.endToEndId,
        importeCentimos: toCents(p.amount).toString(),
        beneficiario: p.name,
        iban: p.iban,
      })),
    });
  }

  /** Últimas remesas de la obra (más recientes primero). */
  async remesasDeObra(obraId: string): Promise<RemesaObraDto[]> {
    return this.dbs.db.transaction(async (tx) => {
      await exigirObraAccesible(this.dbs, obraId, { tx });
      const filas = await tx
        .select()
        .from(sepaRemittances)
        .where(
          and(
            eq(sepaRemittances.companyId, this.dbs.getCompanyId()),
            eq(sepaRemittances.projectId, obraId),
          ),
        )
        .orderBy(desc(sepaRemittances.createdAt))
        .limit(50);
      const salida: RemesaObraDto[] = [];
      for (const r of filas) salida.push(await this.remesaDto(tx, r));
      return salida;
    });
  }

  async remesa(id: string): Promise<RemesaObraDto> {
    return this.dbs.db.transaction(async (tx) =>
      this.remesaDto(tx, await this.bloquearRemesaObra(tx, id)),
    );
  }

  async crearRemesa(
    obraId: string,
    input: RemesaObraCreateInput,
    clave?: string,
  ): Promise<RemesaObraDto> {
    const d = remesaObraCreateSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    const hoy = hoyMadrid();
    if (d.fechaEjecucion < hoy)
      throw errorBanca(
        'SEPA_DATE_INVALID',
        'La fecha de ejecución no puede ser pasada',
      );
    try {
      return await this.dbs.db.transaction(async (tx) => {
        await exigirObraAccesible(this.dbs, obraId, { tx });
        const idem = await reservarIdempotenciaTx(tx, {
          companyId,
          userId: this.usuario(),
          clave,
          ruta: `/tesoreria/obras/${obraId}/remesas`,
          metodo: 'POST',
          cuerpo: d,
          contexto: { obraId },
        });
        if (idem.repetida) return remesaObraDtoSchema.parse(idem.respuesta);
        const dto = await this.crearRemesaEnTx(tx, obraId, d);
        await completarIdempotenciaTx(tx, idem.id, 201, dto);
        return dto;
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw errorBanca(
          'SEPA_DUE_IN_REMITTANCE',
          'Algún vencimiento ya está en otra remesa viva',
        );
      throw e;
    }
  }

  /**
   * Crea la remesa de pagos de la obra dentro de una transacción abierta
   * (validación de vencimientos, numeración, partidas y auditoría). La usan
   * el alta de remesa y la materialización de propuestas de pago.
   */
  async crearRemesaEnTx(
    tx: Tx,
    obraId: string,
    d: z.output<typeof remesaObraCreateSchema>,
    meta: Record<string, unknown> = {},
  ): Promise<RemesaObraDto> {
    const companyId = this.dbs.getCompanyId();
    const hoy = hoyMadrid();
    const [cuenta] = await tx
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.id, d.bankAccountId),
          eq(bankAccounts.companyId, companyId),
        ),
      );
    if (
      !cuenta ||
      !cuenta.isActive ||
      cuenta.deletedAt ||
      cuenta.kind !== 'banco'
    )
      throw errorBanca(
        'BANK_ACCOUNT_NOT_FOUND',
        'Cuenta bancaria no encontrada o inactiva',
      );
    const filas = await tx
      .select({ m: paymentMilestones, inv: invoices, c: contacts })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .innerJoin(contacts, eq(contacts.id, invoices.contactId))
      .where(
        and(
          inArray(paymentMilestones.id, d.vencimientoIds),
          eq(paymentMilestones.companyId, companyId),
          eq(invoices.companyId, companyId),
        ),
      )
      .orderBy(asc(paymentMilestones.dueDate), asc(paymentMilestones.id))
      .for('update', { of: paymentMilestones });
    if (filas.length !== d.vencimientoIds.length)
      throw errorBanca('DUE_NOT_FOUND', 'Algún vencimiento no existe');
    const vivas = new Set(
      (
        await tx
          .select({ id: sepaRemittanceItems.milestoneId })
          .from(sepaRemittanceItems)
          .where(
            and(
              inArray(sepaRemittanceItems.milestoneId, d.vencimientoIds),
              eq(sepaRemittanceItems.status, 'incluida'),
            ),
          )
      ).map((v) => v.id),
    );
    const lineas = await this.obrasDeFacturas(
      tx,
      filas.map((f) => f.inv.id),
    );
    const pendientes = new Map(
      filas.map((f) => {
        const p = toCents(f.m.amount) - toCents(f.m.settledAmount);
        return [f.m.id, p < 0n ? -p : p];
      }),
    );
    const total = reglaBanca(() =>
      validarVencimientosRemesaObra(
        obraId,
        filas.map((f) => ({
          id: f.m.id,
          obras: [
            ...new Set((lineas.get(f.inv.id) ?? []).map((l) => l.obraId ?? '')),
          ],
          direccion: f.m.direction,
          estado: f.m.status,
          facturaAprobada: f.inv.status === 'aprobada' && !f.inv.deletedAt,
          pendienteCentimos: pendientes.get(f.m.id)!,
          enRemesaViva: vivas.has(f.m.id),
        })),
      ),
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`remesa:${companyId}`}))`,
    );
    const anio = hoy.slice(0, 4);
    const [n] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(sepaRemittances)
      .where(
        and(
          eq(sepaRemittances.companyId, companyId),
          like(sepaRemittances.number, `REM-${anio}-%`),
        ),
      );
    const numero = `REM-${anio}-${String((n?.n ?? 0) + 1).padStart(4, '0')}`;
    const [r] = await tx
      .insert(sepaRemittances)
      .values({
        companyId,
        number: numero,
        type: 'transferencia',
        bankAccountId: d.bankAccountId,
        executionDate: d.fechaEjecucion,
        memo: d.concepto ?? null,
        totalAmount: centsToNumeric(total),
        itemCount: filas.length,
        createdBy: this.usuario(),
        projectId: obraId,
      })
      .returning();
    let orden = 0;
    for (const f of filas) {
      orden++;
      await tx.insert(sepaRemittanceItems).values({
        companyId,
        remittanceId: r.id,
        position: orden,
        milestoneId: f.m.id,
        contactId: f.c.id,
        amount: centsToNumeric(pendientes.get(f.m.id)!),
        endToEndId: referenciaPartida(numero, orden),
        name: f.c.legalName.slice(0, 200),
        iban: normalizarIban(f.c.iban) || null,
        remittanceInfo:
          `Factura ${f.inv.invoiceNumber}${d.concepto ? ` ${d.concepto}` : ''}`.slice(
            0,
            140,
          ),
        projectId: obraId,
      });
    }
    const dto = await this.remesaDto(tx, r);
    await this.audit.registrar(tx, {
      entityType: 'sepa_remittance',
      entityId: r.id,
      action: 'create',
      newData: { ...r, vencimientoIds: filas.map((f) => f.m.id) },
      meta: { fase: 36, obraId, ...meta },
    });
    return dto;
  }

  async aprobarRemesa(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<RemesaObraDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la remesa');
    return this.dbs.db.transaction(async (tx) => {
      const r = await this.bloquearRemesaObra(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId: r.companyId,
        userId: this.usuario(),
        clave,
        ruta: `/tesoreria/remesas-obra/${id}/aprobar`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version, obraId: r.projectId },
      });
      if (idem.repetida) return remesaObraDtoSchema.parse(idem.respuesta);
      if (r.version !== version) throw precondicionFallida(r.version);
      if (r.status !== 'borrador' || r.approvedAt)
        throw errorBanca(
          'SEPA_INVALID_TRANSITION',
          'Solo se aprueba una remesa de obra en borrador sin aprobar',
        );
      if (r.createdBy === this.usuario())
        throw new ForbiddenException({
          code: 'SOD_CONFLICT',
          message: 'Quien prepara la remesa no puede aprobarla',
        });
      const [cuenta] = await tx
        .select({ iban: bankAccounts.iban })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, r.bankAccountId));
      const iban = normalizarIban(cuenta?.iban);
      if (!iban)
        throw errorBanca(
          'SEPA_DATA_INVALID',
          'La cuenta ordenante no tiene IBAN',
        );
      const [act] = await tx
        .update(sepaRemittances)
        .set({
          approvedBy: this.usuario(),
          approvedAt: new Date(),
          debtorIban: iban,
          version: sql`${sepaRemittances.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(sepaRemittances.id, r.id),
            eq(sepaRemittances.version, version),
          ),
        )
        .returning();
      const dto = await this.remesaDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'sepa_remittance',
        entityId: r.id,
        action: 'update',
        oldData: { approvedBy: null, approvedAt: null, version: r.version },
        newData: {
          approvedBy: act.approvedBy,
          approvedAt: act.approvedAt,
          debtorIban: iban,
          version: act.version,
        },
        meta: { fase: 36, accion: 'aprobar' },
      });
      return dto;
    });
  }

  async emitirRemesa(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<RemesaObraDto> {
    const version = exigirIfMatchPositivo(ifMatch, 'la remesa');
    return this.dbs.db.transaction(async (tx) => {
      const r = await this.bloquearRemesaObra(tx, id);
      const idem = await reservarIdempotenciaTx(tx, {
        companyId: r.companyId,
        userId: this.usuario(),
        clave,
        ruta: `/tesoreria/remesas-obra/${id}/emitir`,
        metodo: 'POST',
        cuerpo: {},
        contexto: { version, obraId: r.projectId },
      });
      if (idem.repetida) return remesaObraDtoSchema.parse(idem.respuesta);
      if (r.version !== version) throw precondicionFallida(r.version);
      const [cuenta] = await tx
        .select({ iban: bankAccounts.iban })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, r.bankAccountId));
      if (r.approvedAt && normalizarIban(cuenta?.iban) !== r.debtorIban)
        throw errorBanca(
          'TREASURY_DEBTOR_CHANGED',
          'El IBAN ordenante cambió tras la aprobación: hay que volver a aprobar',
        );
      await this.remesas.generarEnTx(tx, r);
      const [act] = await tx
        .select()
        .from(sepaRemittances)
        .where(eq(sepaRemittances.id, r.id));
      const control = reglaBanca(() => verificarPain001(act.xml ?? ''));
      if (
        control.ctrlSumCentimos !== toCents(act.totalAmount) ||
        control.numeroOperaciones !== act.itemCount ||
        control.ibanOrdenante !== act.debtorIban
      )
        throw errorBanca(
          'SEPA_CTRLSUM_MISMATCH',
          'El fichero emitido no cuadra con la remesa aprobada',
        );
      const dto = await this.remesaDto(tx, act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'sepa_remittance',
        entityId: r.id,
        action: 'update',
        oldData: { status: r.status, version: r.version, xmlHash: null },
        newData: {
          status: act.status,
          version: act.version,
          xmlHash: act.xmlHash,
          ctrlSumCentimos: control.ctrlSumCentimos.toString(),
        },
        meta: { fase: 36, accion: 'emitir', formato: 'pain.001.001.03' },
      });
      return dto;
    });
  }

  /* ───────────────────────────── Norma 43 ───────────────────────────── */

  private extractoDto(e: BankStatement): ExtractoNorma43Dto {
    return extractoNorma43DtoSchema.parse({
      id: e.id,
      cuentaId: e.bankAccountId,
      version: e.version,
      fechaInicial: e.fromDate,
      fechaFinal: e.toDate,
      saldoInicialCentimos: toCents(e.openingBalance ?? '0').toString(),
      saldoFinalCentimos: toCents(e.closingBalance ?? '0').toString(),
      totalDebeCentimos: toCents(e.debitTotal ?? '0').toString(),
      totalHaberCentimos: toCents(e.creditTotal ?? '0').toString(),
      apuntesDebe: e.debitCount ?? 0,
      apuntesHaber: e.creditCount ?? 0,
      movimientos: e.lineCount,
      importados: e.importedCount,
    });
  }

  async importarNorma43(
    input: ImportarNorma43Input,
    clave?: string,
  ): Promise<ExtractoNorma43Dto> {
    const d = importarNorma43Schema.parse(input);
    const companyId = this.dbs.getCompanyId();
    const cuentasN43 = reglaBanca(() => parseNorma43Exacto(d.contenido));
    const fileHash = createHash('sha256')
      .update(d.contenido, 'utf8')
      .digest('hex');
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId: this.usuario(),
        clave,
        ruta: '/tesoreria/extractos-norma43',
        metodo: 'POST',
        cuerpo: { bankAccountId: d.bankAccountId, fileHash },
        contexto: { bankAccountId: d.bankAccountId },
      });
      if (idem.repetida) return extractoNorma43DtoSchema.parse(idem.respuesta);
      const [cuenta] = await tx
        .select()
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.id, d.bankAccountId),
            eq(bankAccounts.companyId, companyId),
            isNull(bankAccounts.deletedAt),
          ),
        )
        .for('update');
      if (!cuenta || !cuenta.isActive || cuenta.kind !== 'banco')
        throw errorBanca(
          'BANK_ACCOUNT_NOT_FOUND',
          'Cuenta bancaria no encontrada o inactiva',
        );
      const propias = cuentasN43.filter((c) =>
        cuentaNorma43CoincideIban(c, cuenta.iban),
      );
      if (propias.length !== 1 || cuentasN43.length !== 1)
        throw errorBanca(
          'N43_ACCOUNT_MISMATCH',
          'El extracto debe contener una sola cuenta y ser la del IBAN seleccionado',
        );
      const c = propias[0];
      const [previo] = await tx
        .select({ id: bankStatements.id })
        .from(bankStatements)
        .where(
          and(
            eq(bankStatements.companyId, companyId),
            eq(bankStatements.bankAccountId, cuenta.id),
            eq(bankStatements.fileHash, fileHash),
          ),
        );
      if (previo)
        throw errorBanca(
          'BANK_STATEMENT_DUPLICATE',
          'Este extracto ya se importó en la cuenta',
          { extractoId: previo.id },
        );
      const [extracto] = await tx
        .insert(bankStatements)
        .values({
          companyId,
          bankAccountId: cuenta.id,
          format: 'norma43',
          fileHash,
          fromDate: c.fechaInicial,
          toDate: c.fechaFinal,
          lineCount: c.movimientos.length,
          importedCount: 0,
          openingBalance: centsToNumeric(c.saldoInicialCentimos),
          closingBalance: centsToNumeric(c.saldoFinalCentimos),
          debitTotal: centsToNumeric(c.totalDebeCentimos),
          creditTotal: centsToNumeric(c.totalHaberCentimos),
          debitCount: c.apuntesDebe,
          creditCount: c.apuntesHaber,
          createdBy: this.usuario(),
        })
        .returning();
      let saldo = c.saldoInicialCentimos;
      let importados = 0;
      for (const m of c.movimientos) {
        saldo += m.importeCentimos;
        const concepto = [
          m.concepto || `Movimiento ${m.conceptoComun}-${m.conceptoPropio}`,
          m.documento && `doc ${m.documento}`,
          m.referencia1 && `ref ${m.referencia1}`,
          m.referencia2 && `ref ${m.referencia2}`,
        ]
          .filter(Boolean)
          .join(' · ');
        const filas = await tx
          .insert(bankTransactions)
          .values({
            companyId,
            bankAccountId: cuenta.id,
            statementId: extracto.id,
            transactionDate: m.fechaOperacion,
            valueDate: m.fechaValor,
            amount: centsToNumeric(m.importeCentimos),
            concept: concepto,
            balanceAfter: centsToNumeric(saldo),
            bankReference: m.documento || null,
            commonConcept: m.conceptoComun,
            ownConcept: m.conceptoPropio,
            documentNumber: m.documento || null,
            reference1: m.referencia1 || null,
            reference2: m.referencia2 || null,
          })
          .onConflictDoNothing()
          .returning({ id: bankTransactions.id });
        importados += filas.length;
      }
      const [act] = await tx
        .update(bankStatements)
        .set({ importedCount: importados })
        .where(eq(bankStatements.id, extracto.id))
        .returning();
      const dto = this.extractoDto(act);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, {
        entityType: 'bank_statement',
        entityId: act.id,
        action: 'create',
        newData: { ...act },
        meta: { fase: 36, formato: 'norma43' },
      });
      return dto;
    });
  }

  async conciliarNorma43(
    id: string,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<ConciliacionNorma43Dto> {
    const version = exigirIfMatchPositivo(ifMatch, 'el extracto');
    const companyId = this.dbs.getCompanyId();
    try {
      return await this.dbs.db.transaction(async (tx) => {
        const [e] = await tx
          .select()
          .from(bankStatements)
          .where(
            and(
              eq(bankStatements.id, id),
              eq(bankStatements.companyId, companyId),
            ),
          )
          .for('update');
        if (!e || e.format !== 'norma43' || e.debitCount === null)
          throw new NotFoundException({
            code: 'BANK_STATEMENT_NOT_FOUND',
            message: 'Extracto Norma 43 no encontrado',
          });
        const idem = await reservarIdempotenciaTx(tx, {
          companyId,
          userId: this.usuario(),
          clave,
          ruta: `/tesoreria/extractos-norma43/${id}/conciliar`,
          metodo: 'POST',
          cuerpo: {},
          contexto: { version },
        });
        if (idem.repetida)
          return conciliacionNorma43DtoSchema.parse(idem.respuesta);
        if (e.version !== version) throw precondicionFallida(e.version);
        const movimientos = await tx
          .select()
          .from(bankTransactions)
          .where(
            and(
              eq(bankTransactions.companyId, companyId),
              eq(bankTransactions.statementId, e.id),
            ),
          )
          .orderBy(
            asc(bankTransactions.transactionDate),
            asc(bankTransactions.id),
          )
          .for('update');
        const candidatos = await this.candidatos(tx, e);
        const lineas = conciliarMovimientosObra(
          movimientos.map((m) => ({
            id: m.id,
            fecha: m.transactionDate,
            importeCentimos: toCents(m.amount),
            texto: [m.concept, m.documentNumber, m.reference1, m.reference2]
              .filter(Boolean)
              .join(' '),
            conciliado: m.reconciliationKind !== null,
          })),
          candidatos,
        );
        const porId = new Map(movimientos.map((m) => [m.id, m]));
        const aplicadas = new Set<string>();
        for (const l of lineas) {
          if (l.estado !== 'exacta' || !l.documentoId) continue;
          const mov = porId.get(l.movimientoId)!;
          const enlaces: Partial<typeof bankTransactions.$inferInsert> = {
            reconciliationKind: l.tipo!,
            reconciledAt: new Date(),
            reconciledBy: this.usuario(),
            projectId: l.obraId,
          };
          if (l.tipo === 'remesa') {
            enlaces.reconciledRemittanceId = l.documentoId;
          } else {
            const importe = toCents(mov.amount);
            const liq = await registrarLiquidacion(
              this.contexto(tx),
              l.documentoId,
              {
                cantidad: fromCents(importe < 0n ? -importe : importe),
                fecha: mov.transactionDate,
                bankAccountId: mov.bankAccountId,
                bankTransactionId: mov.id,
                referencia: mov.concept.slice(0, 80) || null,
              },
            );
            await this.contabilidad.contabilizarLiquidacionEnTx(
              tx,
              companyId,
              liq.id,
            );
            enlaces.reconciledMilestoneId = l.documentoId;
            enlaces.reconciledSettlementId = liq.id;
          }
          const [act] = await tx
            .update(bankTransactions)
            .set({ ...enlaces, version: sql`${bankTransactions.version} + 1` })
            .where(
              and(
                eq(bankTransactions.id, mov.id),
                eq(bankTransactions.version, mov.version),
                isNull(bankTransactions.reconciliationKind),
              ),
            )
            .returning();
          if (!act)
            throw errorBanca(
              'BANK_MOVEMENT_ALREADY_RECONCILED',
              'Un movimiento del extracto cambió durante la conciliación',
            );
          await this.audit.registrar(tx, {
            entityType: 'bank_transaction',
            entityId: mov.id,
            action: 'update',
            oldData: {
              reconciliationKind: null,
              reconciledRemittanceId: null,
              reconciledMilestoneId: null,
              projectId: mov.projectId,
              version: mov.version,
            },
            newData: {
              reconciliationKind: act.reconciliationKind,
              reconciledRemittanceId: act.reconciledRemittanceId,
              reconciledMilestoneId: act.reconciledMilestoneId,
              reconciledSettlementId: act.reconciledSettlementId,
              projectId: act.projectId,
              version: act.version,
            },
            meta: { fase: 36, conciliacion: 'norma43', extractoId: e.id },
          });
          aplicadas.add(l.movimientoId);
        }
        const [extracto] = await tx
          .update(bankStatements)
          .set({ version: sql`${bankStatements.version} + 1` })
          .where(
            and(
              eq(bankStatements.id, e.id),
              eq(bankStatements.version, version),
            ),
          )
          .returning();
        const cuenta = (estado: string) =>
          lineas.filter((l) => l.estado === estado).length;
        const dto = conciliacionNorma43DtoSchema.parse({
          extractoId: e.id,
          version: extracto.version,
          lineas: lineas.map((l) => {
            const m = porId.get(l.movimientoId)!;
            return {
              movimientoId: l.movimientoId,
              fecha: m.transactionDate,
              importeCentimos: toCents(m.amount).toString(),
              estado: l.estado,
              tipo: l.tipo,
              documentoId: l.documentoId,
              candidatos: l.candidatos,
              obraId: l.obraId ?? m.projectId,
              diferenciaCentimos: l.diferenciaCentimos.toString(),
              aplicada: aplicadas.has(l.movimientoId),
            };
          }),
          resumen: {
            exactas: cuenta('exacta'),
            conDiferencia: cuenta('diferencia'),
            ambiguas: cuenta('ambigua'),
            sinCandidato: cuenta('sin_candidato'),
            conciliadoCentimos: lineas
              .filter((l) => aplicadas.has(l.movimientoId))
              .reduce(
                (s, l) => s + toCents(porId.get(l.movimientoId)!.amount),
                0n,
              )
              .toString(),
            diferenciaCentimos: lineas
              .filter((l) => l.estado === 'diferencia')
              .reduce((s, l) => s + l.diferenciaCentimos, 0n)
              .toString(),
          },
        });
        await completarIdempotenciaTx(tx, idem.id, 200, dto);
        await this.audit.registrar(tx, {
          entityType: 'bank_statement',
          entityId: e.id,
          action: 'update',
          oldData: { version: e.version },
          newData: { version: extracto.version, resumen: dto.resumen },
          meta: { fase: 36, accion: 'conciliar_norma43' },
        });
        return dto;
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505')
        throw errorBanca(
          'BANK_RECON_TARGET_TAKEN',
          'El documento ya está conciliado con otro movimiento',
        );
      throw err;
    }
  }

  /** Remesas remitidas sin conciliar y vencimientos vivos cercanos al extracto. */
  private async candidatos(
    tx: Tx,
    e: BankStatement,
  ): Promise<CandidatoConciliacionObra[]> {
    const companyId = e.companyId;
    const remesas = await tx
      .select()
      .from(sepaRemittances)
      .where(
        and(
          eq(sepaRemittances.companyId, companyId),
          eq(sepaRemittances.bankAccountId, e.bankAccountId),
          eq(sepaRemittances.status, 'remitida'),
          eq(sepaRemittances.type, 'transferencia'),
          sql`not exists (select 1 from ${bankTransactions} where ${bankTransactions.reconciledRemittanceId} = ${sepaRemittances.id})`,
        ),
      );
    const desde = addDays(e.fromDate ?? hoyMadrid(), -VENTANA_CANDIDATOS);
    const hasta = addDays(e.toDate ?? hoyMadrid(), VENTANA_CANDIDATOS);
    const vencimientos = await tx
      .select({
        id: paymentMilestones.id,
        facturaId: invoices.id,
        numero: invoices.invoiceNumber,
        importe: paymentMilestones.amount,
        liquidado: paymentMilestones.settledAmount,
        fecha: paymentMilestones.dueDate,
        emision: invoices.issueDate,
        direccion: paymentMilestones.direction,
      })
      .from(paymentMilestones)
      .innerJoin(invoices, eq(invoices.id, paymentMilestones.invoiceId))
      .where(
        and(
          eq(paymentMilestones.companyId, companyId),
          eq(paymentMilestones.status, 'previsto'),
          eq(invoices.status, 'aprobada'),
          gte(paymentMilestones.dueDate, desde),
          lte(paymentMilestones.dueDate, hasta),
          sql`not exists (select 1 from ${sepaRemittanceItems} where ${sepaRemittanceItems.milestoneId} = ${paymentMilestones.id} and ${sepaRemittanceItems.status} = 'incluida')`,
        ),
      );
    const lineas = await this.obrasDeFacturas(
      tx,
      vencimientos.map((v) => v.facturaId),
    );
    const salida: CandidatoConciliacionObra[] = remesas.map((r) => ({
      tipo: 'remesa',
      id: r.id,
      importeCentimos: -toCents(r.totalAmount),
      fecha: r.executionDate,
      referencias: [r.number, r.number.replaceAll('-', '')],
      obraId: r.projectId,
    }));
    for (const v of vencimientos) {
      const p = toCents(v.importe) - toCents(v.liquidado);
      const magnitud = p < 0n ? -p : p;
      if (magnitud === 0n) continue;
      salida.push({
        tipo: 'vencimiento',
        id: v.id,
        importeCentimos: v.direccion === 'cobro' ? magnitud : -magnitud,
        fecha: v.fecha,
        desde: v.emision,
        referencias: [v.numero],
        obraId: this.obraExclusiva(lineas.get(v.facturaId)),
      });
    }
    return salida;
  }
}
