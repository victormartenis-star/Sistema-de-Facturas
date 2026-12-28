import { randomUUID } from 'node:crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  assetReviews,
  collectionActions,
  documents,
  impairmentFiles,
  ledgerAccounts,
  paymentMilestones,
  projects,
  taxAdjustments,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE59 as E,
  CUENTAS_FASE59,
  DIAS_SIN_GESTION,
  antiguedadRetenciones,
  asientoBaja,
  asientoDeterioro,
  asientoReversion,
  centsToNumeric,
  deterioroPropuesto,
  diasSinGestion,
  limitesTrimestre,
  previsionLiberacion,
  requisitosDeducibilidadDeterioro,
  toCents,
  hoyMadrid,
  type BajaDeterioroInput,
  type DeterioroInput,
  type DeteriorosQuery,
  type DudosoCobroQuery,
  type GestionCobroInput,
  type LineaAsiento59,
  type PrevisionRetencionInput,
  type RechazarDeterioroInput,
  type RetencionesObraQuery,
  type RevertirDeterioroInput,
  type RevisionActivosInput,
  type TrimestreQuery,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
} from '../contabilidad/contabilidad.service';
import { liquidacionEnVigorA } from '../contabilidad/conciliacion-cierre.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';

type Expediente = typeof impairmentFiles.$inferSelect;
type Gestion = typeof collectionActions.$inferSelect;

const expedienteNoEncontrado = () =>
  noEncontrado(E.NO_ENCONTRADO, 'Expediente de deterioro no encontrado');
const FACTURAS_CONTABLES = sql.raw(`('aprobada', 'pagada', 'rectificada')`);

const dtoExpediente = (x: Expediente) => ({
  id: x.id,
  referencia: x.reference,
  tipo: x.kind,
  cuenta: x.account,
  historico: x.historical,
  projectId: x.projectId,
  invoiceId: x.invoiceId,
  contactId: x.contactId,
  fecha: x.accrualDate,
  motivo: x.reason,
  valorContableCentimos: x.bookValueCents,
  valorRecuperableCentimos: x.recoverableCents,
  importeCentimos: x.amountCents,
  reclasificadoCentimos: x.reclassCents,
  revertidoCentimos: x.reversedCents,
  recuperadoCentimos: x.recoveredCents,
  vigenteCentimos: x.amountCents - x.reversedCents,
  documentos: x.documentIds,
  deudorPublico: x.publicDebtor,
  deudorVinculado: x.relatedDebtor,
  estado: x.status,
  propuestoPor: x.createdBy,
  propuestoEn: x.createdAt,
  revisadoPor: x.reviewedBy,
  revisadoEn: x.reviewedAt,
  motivoRevision: x.reviewReason,
  deducible: x.taxDeductible,
  requisitosFiscales: x.taxRequirements,
  ajusteFiscalId: x.taxAdjustmentId,
  asientoId: x.entryId,
  bajaEn: x.writtenOffOn,
  asientoBajaId: x.writeOffEntryId,
  version: x.version,
});

const dtoGestion = (g: Gestion) => ({
  id: g.id,
  expedienteId: g.impairmentFileId,
  fecha: g.actionDate,
  tipo: g.kind,
  resultado: g.result,
  proximaAccion: g.nextAction,
  proximaFecha: g.nextDate,
  creadaPor: g.createdBy,
  creadaEn: g.createdAt,
});

/**
 * Calidad de activos (Fase 59): expedientes de deterioro con su circuito de
 * propuesta y aprobación (SoD), dudoso cobro con gestiones de recobro,
 * retenciones de obra con su fecha prevista de liberación y la revisión
 * trimestral de activos.
 */
@Injectable()
export class CalidadActivosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  /** Deterioros, dudosos y revisión abarcan toda la empresa. */
  private async ambitoEmpresa(tx?: Tx) {
    if ((await this.dbs.getObrasAccesibles(tx)) !== null)
      throw new ForbiddenException({
        code: E.ALCANCE,
        message:
          'Los deterioros y el dudoso cobro abarcan toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private leer<T>(
    fn: (tx: Tx, companyId: string) => Promise<T>,
    empresa = true,
  ) {
    return this.dbs.db.transaction(
      async (tx) => {
        if (empresa) await this.ambitoEmpresa(tx);
        return dto55(await fn(tx, this.dbs.getCompanyId()));
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async escribir<T>(
    o: {
      entidad:
        | 'impairment_file'
        | 'collection_action'
        | 'asset_review'
        | 'payment_milestone';
      ruta: string;
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
    empresa = true,
  ) {
    if (empresa) await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      { ...o, metodo: 'POST', fase: 59 },
      ejecutar,
    );
  }

  private exigirFecha(fecha: string, minima?: string) {
    if (fecha > hoyMadrid())
      throw noValido(E.IMPORTE, 'La fecha no puede ser futura');
    if (minima && fecha < minima)
      throw noValido(
        E.IMPORTE,
        `La fecha no puede ser anterior a la del expediente (${minima})`,
      );
  }

  private async buscar(
    tx: Tx,
    companyId: string,
    id: string,
    bloquear = false,
  ) {
    const q = tx
      .select()
      .from(impairmentFiles)
      .where(
        and(
          eq(impairmentFiles.companyId, companyId),
          eq(impairmentFiles.id, id),
        ),
      );
    const [x] = bloquear ? await q.for('no key update') : await q;
    if (!x) throw expedienteNoEncontrado();
    return x;
  }

  /** Cuentas de la fase (PGC): se dan de alta si faltan. */
  private async asegurarCuentas(tx: Tx, companyId: string) {
    await tx
      .insert(ledgerAccounts)
      .values(
        CUENTAS_FASE59.map(([code, name, type]) => ({
          companyId,
          code,
          name,
          type,
          postable: code.length >= 4,
        })),
      )
      .onConflictDoNothing();
  }

  private async contabilizar(
    tx: Tx,
    x: Expediente,
    fecha: string,
    concepto: string,
    lineas: LineaAsiento59[],
    // Un asiento vivo por origen: la aprobación usa el id del expediente y
    // cada reversión o baja, el suyo propio.
    origenId: string = x.id,
  ) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(x.companyId, Number(fecha.slice(0, 4)))}))`,
    );
    await this.asegurarCuentas(tx, x.companyId);
    const a = await this.contabilidad.contabilizarEnTx(tx, {
      companyId: x.companyId,
      fecha,
      concepto,
      origen: 'deterioro',
      origenId,
      lineas: lineas.map((l) => ({
        cuenta: l.cuenta,
        debe: centsToNumeric(l.debeCentimos),
        haber: centsToNumeric(l.haberCentimos),
        concepto,
        projectId: x.projectId,
      })),
    });
    return a.id;
  }

  /** Ajuste extracontable propuesto a la Fase 57 (diferencia temporaria). */
  private async ajusteFiscal(
    tx: Tx,
    x: Expediente,
    userId: string,
    fecha: string,
    importe: bigint,
    razon: string,
  ) {
    const [a] = await tx
      .insert(taxAdjustments)
      .values({
        companyId: x.companyId,
        createdBy: userId,
        accrualDate: fecha,
        kind: 'temporaria',
        amountCents: importe,
        reason: razon,
        reference: `Deterioro ${x.reference}`,
      })
      .returning({ id: taxAdjustments.id });
    return a!.id;
  }

  /**
   * Factura de cliente contable con su pendiente ordinario (sin la retención
   * de garantía, que va a 4301) a la fecha y su primer vencimiento abierto.
   */
  private async pendienteFactura(
    tx: Tx,
    companyId: string,
    invoiceId: string,
    fecha: string,
    bloquear = false,
  ) {
    // Mismo cerrojo que las liquidaciones de tesorería (la fila de la factura):
    // el pendiente no cambia mientras se decide sobre él.
    if (bloquear)
      await tx.execute(
        sql`select id from invoices where company_id = ${companyId} and id = ${invoiceId} for update`,
      );
    const r = await tx.execute(sql`
      select i.contact_id as "contactId", i.issue_date::text as emision,
        (select il.project_id from invoice_lines il where il.invoice_id = i.id
          and il.project_id is not null order by il.project_id limit 1) as "projectId",
        coalesce(sum(v.pendiente), 0)::text as pendiente,
        -- El vencimiento pendiente más antiguo (los plazos saldados no cuentan).
        (min(v.due_date) filter (where v.pendiente > 0))::text as vencimiento
      from invoices i
      left join lateral (select pm.due_date, pm.amount - coalesce((select sum(ps.amount)
          from payment_settlements ps where ps.milestone_id = pm.id
            and ${liquidacionEnVigorA(fecha)} and ps.settled_on <= ${fecha}), 0) as pendiente
        from payment_milestones pm where pm.invoice_id = i.id and pm.company_id = i.company_id
          and pm.kind = 'ordinario' and pm.direction = 'cobro') v on true
      where i.company_id = ${companyId} and i.id = ${invoiceId} and i.kind = 'venta'
        and i.status in ${FACTURAS_CONTABLES} and i.deleted_at is null
        and i.issue_date <= ${fecha}
        -- Solo un crédito que ya está en el mayor (la interfaz contabilizó la factura).
        and exists (select 1 from journal_entries je where je.company_id = i.company_id
          and je.source = 'factura_venta' and je.source_id = i.id
          and je.status = 'contabilizado' and je.entry_date <= ${fecha})
      group by i.id`);
    const f = r.rows[0] as
      | {
          contactId: string;
          emision: string;
          projectId: string | null;
          pendiente: string;
          vencimiento: string | null;
        }
      | undefined;
    if (!f)
      throw noValido(
        E.FACTURA,
        'La factura no es una factura de cliente contabilizada a esa fecha',
      );
    return { ...f, pendiente: toCents(f.pendiente) };
  }

  private async gestionesHasta(tx: Tx, x: Expediente, fecha: string) {
    return tx
      .select()
      .from(collectionActions)
      .where(
        and(
          eq(collectionActions.companyId, x.companyId),
          eq(collectionActions.impairmentFileId, x.id),
          lte(collectionActions.actionDate, fecha),
        ),
      )
      .orderBy(
        asc(collectionActions.actionDate),
        asc(collectionActions.createdAt),
      );
  }

  private async requisitos(tx: Tx, x: Expediente, fecha: string) {
    const gestiones = await this.gestionesHasta(tx, x, fecha);
    const vencimiento =
      x.kind === 'credito'
        ? (await this.pendienteFactura(tx, x.companyId, x.invoiceId!, fecha))
            .vencimiento
        : null;
    return requisitosDeducibilidadDeterioro({
      tipo: x.kind as 'existencias' | 'credito',
      fecha,
      vencimiento,
      concurso: gestiones.some((g) => g.kind === 'concurso'),
      liquidacionConcursal: gestiones.some(
        (g) => g.kind === 'concurso_liquidacion',
      ),
      reclamacionJudicial: gestiones.some(
        (g) => g.kind === 'reclamacion_judicial',
      ),
      litigioExistencia: gestiones.some((g) => g.kind === 'litigio_existencia'),
      deudorPublico: x.publicDebtor,
      deudorVinculado: x.relatedDebtor,
    });
  }

  /* ─────────────────────────── expedientes ─────────────────────────── */

  deterioros(q: DeteriorosQuery) {
    return this.leer(async (tx, companyId) => {
      const filas = await tx
        .select()
        .from(impairmentFiles)
        .where(
          and(
            eq(impairmentFiles.companyId, companyId),
            q.estado ? eq(impairmentFiles.status, q.estado) : undefined,
            q.tipo ? eq(impairmentFiles.kind, q.tipo) : undefined,
          ),
        )
        .orderBy(
          desc(impairmentFiles.accrualDate),
          asc(impairmentFiles.reference),
        );
      return { items: filas.map(dtoExpediente) };
    });
  }

  deterioro(id: string) {
    return this.leer(async (tx, companyId) => {
      const x = await this.buscar(tx, companyId, id);
      const gestiones = await tx
        .select()
        .from(collectionActions)
        .where(
          and(
            eq(collectionActions.companyId, companyId),
            eq(collectionActions.impairmentFileId, id),
          ),
        )
        .orderBy(
          asc(collectionActions.actionDate),
          asc(collectionActions.createdAt),
        );
      return { ...dtoExpediente(x), gestiones: gestiones.map(dtoGestion) };
    });
  }

  /**
   * Propone un expediente. En un crédito el valor contable es el pendiente
   * ordinario de la factura a la fecha; el deterioro, lo que no se espera
   * recuperar. Quien propone no puede aprobar.
   */
  proponer(d: DeterioroInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'impairment_file',
        ruta: 'deterioros',
        cuerpo: d,
        clave,
        cerrojo: `deterioro:${d.referencia}`,
      },
      async (tx, companyId, userId) => {
        this.exigirFecha(d.fecha);
        const [repetida] = await tx
          .select({ id: impairmentFiles.id })
          .from(impairmentFiles)
          .where(
            and(
              eq(impairmentFiles.companyId, companyId),
              eq(impairmentFiles.reference, d.referencia),
            ),
          );
        if (repetida)
          throw conflicto(
            E.REFERENCIA,
            `Ya hay un expediente con la referencia ${d.referencia}`,
          );
        if (d.documentos.length) {
          const validos = await tx
            .select({ id: documents.id })
            .from(documents)
            .where(
              and(
                eq(documents.companyId, companyId),
                inArray(documents.id, d.documentos),
                isNull(documents.deletedAt),
              ),
            );
          if (validos.length !== d.documentos.length)
            throw noValido(
              E.DOCUMENTO,
              'Algún documento indicado no existe en tu empresa',
            );
        }
        const recuperable = BigInt(d.valorRecuperableCentimos);
        let valores: {
          account: string;
          projectId: string | null;
          invoiceId: string | null;
          contactId: string | null;
          bookValueCents: bigint;
        };
        if (d.tipo === 'existencias') {
          const [obra] = await tx
            .select({ id: projects.id })
            .from(projects)
            .where(
              and(
                eq(projects.companyId, companyId),
                eq(projects.id, d.projectId!),
              ),
            );
          if (!obra) throw noValido(E.OBRA, 'La obra no existe en tu empresa');
          valores = {
            account: d.cuenta!,
            projectId: d.projectId!,
            invoiceId: null,
            contactId: null,
            bookValueCents: BigInt(d.valorContableCentimos!),
          };
        } else {
          const f = await this.pendienteFactura(
            tx,
            companyId,
            d.invoiceId!,
            d.fecha,
          );
          if (f.pendiente <= 0n)
            throw conflicto(
              E.SIN_PENDIENTE,
              'La factura no tiene importe ordinario pendiente de cobro a esa fecha',
            );
          const [abierto] = await tx
            .select({
              ref: impairmentFiles.reference,
              estado: impairmentFiles.status,
            })
            .from(impairmentFiles)
            .where(
              and(
                eq(impairmentFiles.companyId, companyId),
                eq(impairmentFiles.invoiceId, d.invoiceId!),
                // Un crédito dado de baja ya está fuera del mayor: no se deteriora otra vez.
                inArray(impairmentFiles.status, [
                  'propuesto',
                  'aprobado',
                  'baja',
                ]),
              ),
            );
          if (abierto)
            throw conflicto(
              E.ESTADO,
              `La factura ya tiene el expediente ${abierto.ref} (${abierto.estado})`,
            );
          valores = {
            account: '4900',
            projectId: f.projectId,
            invoiceId: d.invoiceId!,
            contactId: f.contactId,
            bookValueCents: f.pendiente,
          };
        }
        const importe = deterioroPropuesto(valores.bookValueCents, recuperable);
        if (importe <= 0n)
          throw noValido(
            E.IMPORTE,
            'El valor recuperable no deja deterioro: no hay expediente que proponer',
          );
        const [x] = await tx
          .insert(impairmentFiles)
          .values({
            companyId,
            createdBy: userId,
            reference: d.referencia,
            kind: d.tipo,
            historical: d.historico,
            accrualDate: d.fecha,
            reason: d.motivo,
            recoverableCents: recuperable,
            amountCents: importe,
            documentIds: d.documentos,
            publicDebtor: d.deudorPublico,
            relatedDebtor: d.deudorVinculado,
            ...valores,
          })
          .returning();
        return { respuesta: dtoExpediente(x!), entidadId: x!.id };
      },
    );
  }

  /** Lee el expediente bloqueado y comprueba versión y estado. */
  private async paraRevisar(
    tx: Tx,
    companyId: string,
    id: string,
    version: number,
    estado: 'propuesto' | 'aprobado',
  ) {
    const x = await this.buscar(tx, companyId, id, true);
    if (x.version !== version) throw conflictoVersion(x.version);
    if (x.status !== estado)
      throw conflicto(
        E.ESTADO,
        `El expediente está ${x.status}: la operación exige que esté ${estado}`,
      );
    return x;
  }

  /**
   * Aprueba (otra persona que quien propuso): contabiliza el deterioro (salvo
   * el histórico, que ya está en el mayor), evalúa la deducibilidad y, si no
   * es deducible, propone a la Fase 57 el ajuste temporario.
   */
  aprobar(id: string, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el expediente');
    return this.escribir(
      {
        entidad: 'impairment_file',
        ruta: `deterioros/${id}/aprobar`,
        cuerpo: {},
        clave,
        version,
        cerrojo: `deterioro-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraRevisar(
          tx,
          companyId,
          id,
          version,
          'propuesto',
        );
        if (x.createdBy === userId)
          throw sodConflicto(
            'Quien propuso el expediente no puede aprobarlo: lo hace otra persona',
          );
        let reclasificado = 0n;
        if (x.kind === 'credito') {
          const f = await this.pendienteFactura(
            tx,
            companyId,
            x.invoiceId!,
            x.accrualDate,
            true,
          );
          if (f.pendiente !== x.bookValueCents)
            throw conflicto(
              E.SIN_PENDIENTE,
              'El pendiente de la factura ha cambiado desde la propuesta: recházala y vuelve a proponer',
            );
          reclasificado = f.pendiente;
        }
        const req = await this.requisitos(tx, x, x.accrualDate);
        const concepto = `Deterioro ${x.reference}`;
        const entryId = x.historical
          ? null
          : await this.contabilizar(
              tx,
              x,
              x.accrualDate,
              concepto,
              asientoDeterioro({
                tipo: x.kind as 'existencias' | 'credito',
                cuenta: x.account,
                importe: x.amountCents,
                reclasificado,
              }),
            );
        const ajuste =
          !req.deducible && !x.historical
            ? await this.ajusteFiscal(
                tx,
                x,
                userId,
                x.accrualDate,
                x.amountCents,
                `Deterioro no deducible (art. 13.1 LIS): ${req.faltan.join('; ')}`.slice(
                  0,
                  500,
                ),
              )
            : null;
        const n = await cambiarEstado(
          tx,
          impairmentFiles,
          'impairment_file',
          id,
          'propuesto',
          'aprobado',
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reclassCents: reclasificado,
            entryId,
            taxDeductible: req.deducible,
            taxRequirements: { cumplidos: req.cumplidos, faltan: req.faltan },
            taxAdjustmentId: ajuste,
          },
          x.version,
        );
        return {
          respuesta: dtoExpediente(n!),
          entidadId: id,
          anterior: dtoExpediente(x),
        };
      },
    );
  }

  rechazar(
    id: string,
    d: RechazarDeterioroInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el expediente');
    return this.escribir(
      {
        entidad: 'impairment_file',
        ruta: `deterioros/${id}/rechazar`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `deterioro-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraRevisar(
          tx,
          companyId,
          id,
          version,
          'propuesto',
        );
        if (x.createdBy === userId)
          throw sodConflicto(
            'Quien propuso el expediente no puede decidir sobre él: lo hace otra persona',
          );
        const n = await cambiarEstado(
          tx,
          impairmentFiles,
          'impairment_file',
          id,
          'propuesto',
          'rechazado',
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
          },
          x.version,
        );
        return {
          respuesta: dtoExpediente(n!),
          entidadId: id,
          anterior: dtoExpediente(x),
        };
      },
    );
  }

  /**
   * Reversión total o parcial (793/794). En un crédito, lo cobrado vuelve de
   * 4360 a 4300. Si el deterioro no se dedujo, la reversión tampoco tributa:
   * se propone el ajuste negativo a la Fase 57.
   */
  revertir(
    id: string,
    d: RevertirDeterioroInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el expediente');
    return this.escribir(
      {
        entidad: 'impairment_file',
        ruta: `deterioros/${id}/revertir`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `deterioro-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraRevisar(
          tx,
          companyId,
          id,
          version,
          'aprobado',
        );
        if (x.createdBy === userId)
          throw sodConflicto('Quien propuso el expediente no puede revertirlo');
        this.exigirFecha(d.fecha, x.accrualDate);
        const importe = BigInt(d.importeCentimos);
        const cobrado = BigInt(d.cobradoCentimos);
        if (importe > x.amountCents - x.reversedCents)
          throw noValido(E.IMPORTE, 'La reversión supera el deterioro vigente');
        if (x.kind === 'existencias' && importe === 0n)
          throw noValido(E.IMPORTE, 'Indica el deterioro que revierte');
        if (
          x.kind === 'existencias'
            ? cobrado > 0n
            : cobrado > x.reclassCents - x.recoveredCents
        )
          throw noValido(
            E.IMPORTE,
            'Lo cobrado supera lo que queda en dudoso cobro (4360) de este expediente',
          );
        // Solo vuelve a 4300 lo que tesorería ya ha cobrado: lo que quede en
        // 4360 no puede ser menor que el pendiente de la cartera.
        if (cobrado > 0n) {
          const f = await this.pendienteFactura(
            tx,
            companyId,
            x.invoiceId!,
            d.fecha,
            true,
          );
          if (x.reclassCents - x.recoveredCents - cobrado < f.pendiente)
            throw noValido(
              E.IMPORTE,
              'Lo cobrado indicado supera los cobros registrados en tesorería para esta factura',
            );
        }
        const entryId = await this.contabilizar(
          tx,
          x,
          d.fecha,
          `Reversión del deterioro ${x.reference}`,
          asientoReversion({
            tipo: x.kind as 'existencias' | 'credito',
            cuenta: x.account,
            importe,
            cobrado,
          }),
          randomUUID(),
        );
        if (x.taxDeductible === false && !x.historical && importe > 0n)
          await this.ajusteFiscal(
            tx,
            x,
            userId,
            d.fecha,
            -importe,
            `Reversión de un deterioro que no se dedujo: ${d.motivo}`.slice(
              0,
              500,
            ),
          );
        const revertido = x.reversedCents + importe;
        const recuperado = x.recoveredCents + cobrado;
        // Una reversión parcial no cambia el estado: solo mueve los contadores.
        const cambios = {
          reversedCents: revertido,
          recoveredCents: recuperado,
        };
        const completa =
          revertido === x.amountCents && recuperado === x.reclassCents;
        const [n] = completa
          ? [
              await cambiarEstado(
                tx,
                impairmentFiles,
                'impairment_file',
                id,
                'aprobado',
                'revertido',
                cambios,
                x.version,
              ),
            ]
          : await tx
              .update(impairmentFiles)
              .set({ ...cambios, version: x.version + 1 })
              .where(
                and(
                  eq(impairmentFiles.companyId, companyId),
                  eq(impairmentFiles.id, id),
                ),
              )
              .returning();
        return {
          respuesta: { ...dtoExpediente(n!), asientoReversionId: entryId },
          entidadId: id,
          anterior: dtoExpediente(x),
        };
      },
    );
  }

  /**
   * Baja definitiva de un crédito incobrable: cancela lo que queda en 4360
   * contra el deterioro (490) y, si no alcanza, contra 650. La pérdida ya es
   * definitiva: si el deterioro no se dedujo, se propone el ajuste negativo.
   */
  baja(id: string, d: BajaDeterioroInput, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el expediente');
    return this.escribir(
      {
        entidad: 'impairment_file',
        ruta: `deterioros/${id}/baja`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `deterioro-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.paraRevisar(
          tx,
          companyId,
          id,
          version,
          'aprobado',
        );
        if (x.createdBy === userId)
          throw sodConflicto(
            'Quien propuso el expediente no puede darlo de baja',
          );
        if (x.kind !== 'credito')
          throw conflicto(E.ESTADO, 'La baja definitiva es solo de créditos');
        this.exigirFecha(d.fecha, x.accrualDate);
        const vigente = x.amountCents - x.reversedCents;
        const pendiente = x.reclassCents - x.recoveredCents;
        if (vigente <= 0n && pendiente <= 0n)
          throw conflicto(E.SIN_PENDIENTE, 'No queda nada que dar de baja');
        // Lo que se da de baja tiene que ser lo que de verdad queda por cobrar.
        const cartera = await this.pendienteFactura(
          tx,
          companyId,
          x.invoiceId!,
          d.fecha,
          true,
        );
        if (cartera.pendiente !== pendiente)
          throw conflicto(
            E.SIN_PENDIENTE,
            'El pendiente de la cartera no coincide con el dudoso de este expediente: registra antes con una reversión los cobros de la factura',
          );
        const entryId = await this.contabilizar(
          tx,
          x,
          d.fecha,
          `Baja definitiva ${x.reference}`,
          asientoBaja({ deterioroVigente: vigente, pendiente4360: pendiente }),
          randomUUID(),
        );
        if (x.taxDeductible === false && !x.historical && vigente > 0n)
          await this.ajusteFiscal(
            tx,
            x,
            userId,
            d.fecha,
            -vigente,
            `Baja definitiva de un crédito cuyo deterioro no se dedujo: ${d.motivo}`.slice(
              0,
              500,
            ),
          );
        const n = await cambiarEstado(
          tx,
          impairmentFiles,
          'impairment_file',
          id,
          'aprobado',
          'baja',
          { writtenOffOn: d.fecha, writeOffEntryId: entryId },
          x.version,
        );
        return {
          respuesta: dtoExpediente(n!),
          entidadId: id,
          anterior: dtoExpediente(x),
        };
      },
    );
  }

  /* ─────────────────────────── dudoso cobro ─────────────────────────── */

  dudosoCobro(q: DudosoCobroQuery) {
    const fecha = q.fecha ?? hoyMadrid();
    return this.leer(async (tx, companyId) => {
      const r = await tx.execute(sql`
        select f.id, i.invoice_number as factura, c.legal_name as cliente
        from impairment_files f
        join invoices i on i.id = f.invoice_id
        join contacts c on c.id = f.contact_id
        where f.company_id = ${companyId} and f.kind = 'credito'
          and f.accrual_date <= ${fecha}
          -- Los dados de baja después de la fecha seguían abiertos entonces.
          and (f.status in ('propuesto', 'aprobado')
            or (f.status = 'baja' and f.written_off_on > ${fecha}))`);
      const nombres = new Map(
        (r.rows as { id: string; factura: string; cliente: string }[]).map(
          (x) => [x.id, x],
        ),
      );
      const ids = [...nombres.keys()];
      if (!ids.length)
        return {
          fecha,
          items: [],
          pendienteCentimos: 0n,
          deterioroCentimos: 0n,
          sinGestion: 0,
        };
      const expedientes = await tx
        .select()
        .from(impairmentFiles)
        .where(
          and(
            eq(impairmentFiles.companyId, companyId),
            inArray(impairmentFiles.id, ids),
          ),
        )
        .orderBy(
          asc(impairmentFiles.accrualDate),
          asc(impairmentFiles.reference),
        );
      const items = [];
      for (const x of expedientes) {
        const gestiones = await this.gestionesHasta(tx, x, fecha);
        const ultima = gestiones.at(-1);
        const desde =
          ultima?.actionDate ??
          (x.reviewedAt ?? x.createdAt).toISOString().slice(0, 10);
        const dias = diasSinGestion(desde, fecha);
        const req = await this.requisitos(tx, x, fecha);
        items.push({
          ...dtoExpediente(x),
          factura: nombres.get(x.id)!.factura,
          cliente: nombres.get(x.id)!.cliente,
          pendienteDudosoCentimos:
            x.status === 'propuesto'
              ? x.bookValueCents
              : x.reclassCents - x.recoveredCents,
          gestiones: gestiones.length,
          ultimaGestion: ultima?.actionDate ?? null,
          proximaAccion: ultima?.nextAction ?? null,
          proximaFecha: ultima?.nextDate ?? null,
          diasSinGestion: dias,
          sinGestion: dias > DIAS_SIN_GESTION,
          requisitosHoy: req,
        });
      }
      return {
        fecha,
        items,
        pendienteCentimos: items.reduce(
          (s, x) => s + x.pendienteDudosoCentimos,
          0n,
        ),
        deterioroCentimos: items.reduce((s, x) => s + x.vigenteCentimos, 0n),
        sinGestion: items.filter((x) => x.sinGestion).length,
      };
    });
  }

  registrarGestion(id: string, d: GestionCobroInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'collection_action',
        ruta: `dudoso-cobro/${id}/gestiones`,
        cuerpo: d,
        clave,
        cerrojo: `deterioro-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const x = await this.buscar(tx, companyId, id, true);
        if (
          x.kind !== 'credito' ||
          !['propuesto', 'aprobado'].includes(x.status)
        )
          throw conflicto(
            E.ESTADO,
            'Las gestiones de recobro son de créditos con el expediente abierto',
          );
        this.exigirFecha(d.fecha);
        const [g] = await tx
          .insert(collectionActions)
          .values({
            companyId,
            createdBy: userId,
            impairmentFileId: id,
            actionDate: d.fecha,
            kind: d.tipo,
            result: d.resultado,
            nextAction: d.proximaAccion ?? null,
            nextDate: d.proximaFecha ?? null,
          })
          .returning();
        return { respuesta: dtoGestion(g!), entidadId: g!.id };
      },
    );
  }

  /* ─────────────────────────── retenciones de obra ─────────────────────────── */

  /**
   * Retenciones de garantía de clientes (4301) pendientes a la fecha, con su
   * antigüedad y su fecha prevista de liberación (a mano, liberación vigente,
   * acta de recepción definitiva o fin de la garantía tras la provisional).
   * Respeta las obras accesibles del usuario.
   */
  retencionesObra(q: RetencionesObraQuery) {
    const fecha = q.fecha ?? hoyMadrid();
    return this.leer(async (tx, companyId) => {
      const accesibles = await this.dbs.getObrasAccesibles(tx);
      return this.calcularRetenciones(
        tx,
        companyId,
        fecha,
        q.projectId,
        accesibles,
      );
    }, false);
  }

  private async calcularRetenciones(
    tx: Tx,
    companyId: string,
    fecha: string,
    projectId: string | undefined,
    accesibles: string[] | null,
  ) {
    const vacio = {
      fecha,
      items: [],
      ...antiguedadRetenciones([], fecha),
    };
    if (accesibles !== null && accesibles.length === 0) return vacio;
    if (projectId && accesibles !== null && !accesibles.includes(projectId))
      return vacio;
    // Una factura con varias obras solo la ve quien accede a todas ellas: la
    // retención no está repartida por obra.
    const lista = (ids: string[]) =>
      sql.join(
        ids.map((a) => sql`${a}`),
        sql`, `,
      );
    const filtroObra = sql`${
      projectId
        ? sql`and exists (select 1 from invoice_lines a where a.invoice_id = i.id and a.project_id = ${projectId})`
        : sql``
    } ${
      accesibles !== null
        ? sql`and exists (select 1 from invoice_lines a where a.invoice_id = i.id and a.project_id is not null)
          and not exists (select 1 from invoice_lines a where a.invoice_id = i.id
            and a.project_id is not null and a.project_id not in (${lista(accesibles)}))`
        : sql``
    }`;
    const r = await tx.execute(sql`
      select pm.id, pm.version, i.id as "invoiceId", i.invoice_number as "invoiceNumber",
        i.issue_date::text as emision, c.legal_name as cliente,
        pm.due_date::text as vencimiento, pm.amount::text as importe,
        coalesce((select sum(ps.amount) from payment_settlements ps
          where ps.milestone_id = pm.id and ${liquidacionEnVigorA(fecha)}
            and ps.settled_on <= ${fecha}), 0)::text as liquidado,
        ip.project_id as "projectId", pr.code as "projectCode",
        pm.release_forecast_date::text as manual, pm.release_forecast_reason as "motivoManual",
        (select max(r.release_date)::text from retention_release_lines rl
          join retention_releases r on r.id = rl.release_id
          where rl.milestone_id = pm.id and r.status = 'vigente') as liberacion,
        (select max(a.fecha)::text from actas_recepcion a where a.company_id = pm.company_id
          and a.project_id = ip.project_id and a.tipo = 'definitiva'
          and a.estado <> 'pendiente_firma' and a.deleted_at is null and a.fecha <= ${fecha}) as "actaDefinitiva",
        (select max(a.fecha)::text from actas_recepcion a where a.company_id = pm.company_id
          and a.project_id = ip.project_id and a.tipo = 'provisional'
          and a.estado <> 'pendiente_firma' and a.deleted_at is null and a.fecha <= ${fecha}) as "actaProvisional"
      from payment_milestones pm
      join invoices i on i.id = pm.invoice_id
      join contacts c on c.id = i.contact_id
      left join lateral (select il.project_id from invoice_lines il
        where il.invoice_id = i.id and il.project_id is not null
        order by il.project_id limit 1) ip on true
      left join projects pr on pr.id = ip.project_id
      where pm.company_id = ${companyId} and pm.kind = 'retencion'
        and pm.direction = 'cobro' and pm.amount <> 0 and i.kind = 'venta'
        and i.status in ${FACTURAS_CONTABLES} and i.deleted_at is null
        and i.issue_date <= ${fecha} ${filtroObra}
      order by c.legal_name, pm.due_date, i.invoice_number`);
    const items = (
      r.rows as {
        id: string;
        version: number;
        invoiceId: string;
        invoiceNumber: string;
        emision: string;
        cliente: string;
        vencimiento: string;
        importe: string;
        liquidado: string;
        projectId: string | null;
        projectCode: string | null;
        manual: string | null;
        motivoManual: string | null;
        liberacion: string | null;
        actaDefinitiva: string | null;
        actaProvisional: string | null;
      }[]
    )
      .map((f) => {
        const pendiente = toCents(f.importe) - toCents(f.liquidado);
        const p = previsionLiberacion(f);
        return {
          id: f.id,
          version: f.version,
          invoiceId: f.invoiceId,
          factura: f.invoiceNumber,
          emision: f.emision,
          cliente: f.cliente,
          projectId: f.projectId,
          obra: f.projectCode,
          vencimiento: f.vencimiento,
          importeCentimos: toCents(f.importe),
          pendienteCentimos: pendiente,
          prevista: p.fecha,
          fuente: p.fuente,
          motivoManual: f.motivoManual,
          actaProvisional: f.actaProvisional,
          actaDefinitiva: f.actaDefinitiva,
          vencida: p.fecha < fecha,
        };
      })
      .filter((x) => x.pendienteCentimos > 0n);
    return {
      fecha,
      items,
      ...antiguedadRetenciones(
        items.map((x) => ({
          fechaFactura: x.emision,
          pendiente: x.pendienteCentimos,
          prevista: x.prevista,
        })),
        fecha,
      ),
    };
  }

  /** Fija a mano (o quita) la fecha prevista de liberación de una retención. */
  prevision(
    id: string,
    d: PrevisionRetencionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la retención');
    return this.escribir(
      {
        entidad: 'payment_milestone',
        ruta: `retenciones-obra/${id}/prevision`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `retencion:${id}`,
      },
      async (tx, companyId) => {
        const r = await tx.execute(sql`
          select pm.id, pm.version, pm.release_forecast_date::text as fecha,
            pm.release_forecast_reason as motivo,
            array(select distinct il.project_id::text from invoice_lines il
              where il.invoice_id = pm.invoice_id and il.project_id is not null) as obras
          from payment_milestones pm join invoices i on i.id = pm.invoice_id
          where pm.company_id = ${companyId} and pm.id = ${id} and pm.kind = 'retencion'
            and pm.direction = 'cobro' and i.kind = 'venta' and i.deleted_at is null
          for no key update of pm`);
        const m = r.rows[0] as
          | {
              id: string;
              version: number;
              fecha: string | null;
              motivo: string | null;
              obras: string[];
            }
          | undefined;
        const accesibles = await this.dbs.getObrasAccesibles(tx);
        if (
          !m ||
          (accesibles !== null &&
            (!m.obras.length || m.obras.some((o) => !accesibles.includes(o))))
        )
          throw noEncontrado(
            E.RETENCION,
            'Retención de garantía de cliente no encontrada',
          );
        if (m.version !== version) throw conflictoVersion(m.version);
        const [n] = await tx
          .update(paymentMilestones)
          .set({
            releaseForecastDate: d.fechaPrevista,
            releaseForecastReason: d.motivo,
            version: m.version + 1,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentMilestones.companyId, companyId),
              eq(paymentMilestones.id, id),
            ),
          )
          .returning();
        const dto = (x: {
          fecha: string | null;
          motivo: string | null;
          version: number;
        }) => ({
          id,
          fechaPrevista: x.fecha,
          motivo: x.motivo,
          version: x.version,
        });
        return {
          respuesta: dto({
            fecha: n!.releaseForecastDate,
            motivo: n!.releaseForecastReason,
            version: n!.version,
          }),
          entidadId: id,
          anterior: dto(m),
        };
      },
      false,
    );
  }

  /* ─────────────────────────── revisión trimestral ─────────────────────────── */

  private async saldoAcreedor(
    tx: Tx,
    companyId: string,
    patron: string,
    fecha: string,
    soloExpedientes = false,
  ) {
    const r = await tx.execute(sql`
      select coalesce(sum(l.credit - l.debit), 0)::text as v
      from journal_entry_lines l
      join journal_entries je on je.id = l.entry_id
      join ledger_accounts la on la.id = l.account_id
      where l.company_id = ${companyId} and je.entry_date <= ${fecha} and la.code like ${patron}
        ${soloExpedientes ? sql`and je.source = 'deterioro'` : sql``}`);
    return toCents((r.rows[0] as { v: string }).v);
  }

  /**
   * Checklist del trimestre: expedientes sin decidir, deterioro del mayor sin
   * expediente (39x y 490), dudosos sin gestión en 60 días y retenciones con
   * la fecha prevista pasada sin cobrar.
   */
  private async checklist(tx: Tx, companyId: string, trimestre: string) {
    const { hasta } = limitesTrimestre(trimestre);
    const todos = await tx
      .select()
      .from(impairmentFiles)
      .where(
        and(
          eq(impairmentFiles.companyId, companyId),
          lte(impairmentFiles.accrualDate, hasta),
        ),
      );
    // Lo cubierto por expedientes a la fecha: sus asientos (aprobación,
    // reversiones y bajas) más el importe de los históricos, que documentan
    // un saldo que ya estaba en el mayor.
    const historicos = (tipo: string) =>
      todos
        .filter(
          (x) =>
            x.kind === tipo &&
            x.historical &&
            !['propuesto', 'rechazado'].includes(x.status),
        )
        .reduce((s, x) => s + x.amountCents, 0n);
    const [mayorExistencias, mayorCreditos, conExpE, conExpC] =
      await Promise.all([
        this.saldoAcreedor(tx, companyId, '39%', hasta),
        this.saldoAcreedor(tx, companyId, '490%', hasta),
        this.saldoAcreedor(tx, companyId, '39%', hasta, true),
        this.saldoAcreedor(tx, companyId, '490%', hasta, true),
      ]);
    const vigente = (tipo: string) =>
      (tipo === 'existencias' ? conExpE : conExpC) + historicos(tipo);
    const sinExpediente = [
      {
        clave: 'existencias',
        cuentas: '39x',
        mayorCentimos: mayorExistencias,
        expedientesCentimos: vigente('existencias'),
      },
      {
        clave: 'creditos',
        cuentas: '490',
        mayorCentimos: mayorCreditos,
        expedientesCentimos: vigente('credito'),
      },
    ].map((x) => ({
      ...x,
      diferenciaCentimos: x.mayorCentimos - x.expedientesCentimos,
    }));
    const dudosos = [];
    for (const x of todos.filter(
      (f) =>
        f.kind === 'credito' &&
        (f.status === 'aprobado' ||
          (f.status === 'baja' && f.writtenOffOn! > hasta)),
    )) {
      const g = await this.gestionesHasta(tx, x, hasta);
      const desde =
        g.at(-1)?.actionDate ??
        (x.reviewedAt ?? x.createdAt).toISOString().slice(0, 10);
      const dias = diasSinGestion(desde, hasta);
      if (dias > DIAS_SIN_GESTION)
        dudosos.push({
          id: x.id,
          referencia: x.reference,
          diasSinGestion: dias,
        });
    }
    const ret = await this.calcularRetenciones(
      tx,
      companyId,
      hasta,
      undefined,
      null,
    );
    const abiertos = todos
      .filter((x) => x.status === 'propuesto')
      .map((x) => ({
        id: x.id,
        referencia: x.reference,
        tipo: x.kind,
        importeCentimos: x.amountCents,
      }));
    return {
      trimestre,
      fecha: hasta,
      expedientesAbiertos: abiertos,
      deterioroSinExpediente: sinExpediente,
      dudososSinGestion: dudosos,
      retencionesVencidas: {
        partidas: ret.items.filter((x) => x.vencida).length,
        centimos: ret.vencidasCentimos,
      },
      alertas:
        abiertos.length +
        sinExpediente.filter((x) => x.diferenciaCentimos !== 0n).length +
        dudosos.length +
        (ret.vencidasCentimos > 0n ? 1 : 0),
    };
  }

  revision(q: TrimestreQuery) {
    return this.leer(async (tx, companyId) => {
      const [firmada] = await tx
        .select()
        .from(assetReviews)
        .where(
          and(
            eq(assetReviews.companyId, companyId),
            eq(assetReviews.quarter, q.trimestre),
          ),
        );
      // Firmada, se devuelve la checklist tal como se firmó.
      return {
        ...(firmada
          ? (firmada.checklist as object)
          : await this.checklist(tx, companyId, q.trimestre)),
        firmada: firmada
          ? {
              id: firmada.id,
              por: firmada.createdBy,
              en: firmada.createdAt,
              notas: firmada.notes,
            }
          : null,
      };
    });
  }

  /** Firma la revisión del trimestre; no se firma con expedientes sin decidir. */
  firmarRevision(d: RevisionActivosInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'asset_review',
        ruta: 'deterioros/revision',
        cuerpo: d,
        clave,
        cerrojo: `revision:${d.trimestre}`,
      },
      async (tx, companyId, userId) => {
        const { hasta } = limitesTrimestre(d.trimestre);
        if (hasta > hoyMadrid())
          throw noValido(E.IMPORTE, 'El trimestre aún no ha terminado');
        const [ya] = await tx
          .select({ id: assetReviews.id })
          .from(assetReviews)
          .where(
            and(
              eq(assetReviews.companyId, companyId),
              eq(assetReviews.quarter, d.trimestre),
            ),
          );
        if (ya)
          throw conflicto(
            E.REVISION_FIRMADA,
            `La revisión de ${d.trimestre} ya está firmada`,
          );
        const lista = await this.checklist(tx, companyId, d.trimestre);
        if (lista.expedientesAbiertos.length)
          throw conflicto(
            E.REVISION_ABIERTA,
            `Hay ${lista.expedientesAbiertos.length} expediente(s) sin decidir en el trimestre: apruébalos o recházalos antes de firmar`,
          );
        const id = randomUUID();
        const [n] = await tx
          .insert(assetReviews)
          .values({
            id,
            companyId,
            createdBy: userId,
            quarter: d.trimestre,
            checklist: dto55(lista),
            notes: d.notas ?? null,
          })
          .returning();
        return {
          respuesta: {
            id,
            trimestre: n!.quarter,
            checklist: n!.checklist,
            notas: n!.notes,
            firmadaPor: userId,
            firmadaEn: n!.createdAt,
          },
          entidadId: id,
        };
      },
    );
  }
}
