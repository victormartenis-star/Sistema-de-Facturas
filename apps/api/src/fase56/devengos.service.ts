import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  accrualParameters as parametros,
  insurancePolicies as polizas,
  invoices,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  monthlyAccrualLines as lineas,
  monthlyAccruals as devengos,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  addDays,
  centsToNumeric,
  clavePeriodo,
  fechasCierreMes,
  toCents,
  type AnularPolizaSeguroInput,
  type DecisionDevengoInput,
  type LineaDevengo,
  type ParametrosDevengoInput,
  type PolizaSeguroInput,
} from '@erp/shared';
import { ActivosService } from '../activos/activos.service';
import { AuditService } from '../audit/audit.service';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
} from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { escribir56, exigirMesAbierto56 } from './escritura';
import { leerDevengos } from './lectura';

type Devengo = typeof devengos.$inferSelect;

const dtoParametros = (p: typeof parametros.$inferSelect) => ({
  id: p.id,
  ejercicio: p.year,
  tipoImpuestoBps: p.corporateTaxBps,
  pagasAnualCentimos: p.extraPayAnnualCents,
  norma: p.legalBasis,
  actualizadoPor: p.updatedBy,
  actualizadoEn: p.updatedAt,
  version: p.version,
});
const dtoPoliza = (p: typeof polizas.$inferSelect) => ({
  id: p.id,
  facturaId: p.invoiceId,
  terceroId: p.contactId,
  numero: p.policyNumber,
  descripcion: p.description,
  cuentaGasto: p.expenseAccount,
  obraId: p.projectId,
  centroId: p.costCenterId,
  primaCentimos: p.premiumCents,
  desde: p.startDate,
  hasta: p.endDate,
  estado: p.status,
  motivoAnulacion: p.reviewReason,
  version: p.version,
});

/** Parámetros, pólizas de seguro y devengos del cierre mensual. */
@Injectable()
export class DevengosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly activos: ActivosService,
  ) {}

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) =>
        dto55(await fn(tx, (await ambito55(this.dbs, tx)).companyId)),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** Mismo error 422 que el resto del cierre si el periodo no es válido. */
  private fechas(ejercicio: number, mes: number) {
    try {
      return fechasCierreMes(ejercicio, mes);
    } catch (e) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_PERIOD_INVALID',
        message: (e as Error).message,
      });
    }
  }

  /* ──────────────────────────── parámetros ──────────────────────────── */

  parametros(ejercicio: number) {
    return this.leer(async (tx, companyId) => {
      const [p] = await tx
        .select()
        .from(parametros)
        .where(
          and(
            eq(parametros.companyId, companyId),
            eq(parametros.year, ejercicio),
          ),
        );
      if (!p)
        throw new NotFoundException({
          code: 'ACCRUAL_PARAMETERS_NOT_FOUND',
          message: `El ejercicio ${ejercicio} no tiene parámetros de devengo`,
        });
      return dtoParametros(p);
    });
  }

  /** La primera vez crea; después exige la versión leída. */
  fijarParametros(
    ejercicio: number,
    d: ParametrosDevengoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    this.fechas(ejercicio, 1);
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'los parámetros');
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'accrual_parameters',
        ruta: `/cierre-mensual/parametros-devengo/${ejercicio}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const valores = {
          corporateTaxBps: d.tipoImpuestoBps,
          extraPayAnnualCents: BigInt(d.pagasAnualCentimos),
          legalBasis: d.norma,
          updatedBy: userId,
          updatedAt: new Date(),
        };
        const [nuevo] =
          version === undefined
            ? await tx
                .insert(parametros)
                .values({
                  companyId,
                  year: ejercicio,
                  createdBy: userId,
                  ...valores,
                })
                .onConflictDoNothing()
                .returning()
            : [];
        if (nuevo)
          return { respuesta: dtoParametros(nuevo), entidadId: nuevo.id };
        const [actual] = await tx
          .select()
          .from(parametros)
          .where(
            and(
              eq(parametros.companyId, companyId),
              eq(parametros.year, ejercicio),
            ),
          )
          .for('no key update');
        // Ya existían: sin If-Match es una precondición ausente (428).
        const esperada = exigirIfMatchPositivo(ifMatch, 'los parámetros');
        if (actual?.version !== esperada)
          throw conflictoVersion(actual?.version ?? 0);
        const [p] = await tx
          .update(parametros)
          .set({ ...valores, version: actual.version + 1 })
          .where(
            and(
              eq(parametros.companyId, companyId),
              eq(parametros.id, actual.id),
            ),
          )
          .returning();
        return {
          respuesta: dtoParametros(p),
          anterior: dtoParametros(actual),
          entidadId: p.id,
        };
      },
    );
  }

  /* ───────────────────────────── pólizas ───────────────────────────── */

  listarPolizas() {
    return this.leer(async (tx, companyId) =>
      (
        await tx
          .select()
          .from(polizas)
          .where(eq(polizas.companyId, companyId))
          .orderBy(desc(polizas.startDate), polizas.id)
      ).map(dtoPoliza),
    );
  }

  /** La prima debe estar contabilizada en la cuenta indicada por su factura. */
  crearPoliza(d: PolizaSeguroInput, clave?: string) {
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'insurance_policy',
        ruta: '/cierre-mensual/polizas-seguro',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const [factura] = await tx
          .select({ id: invoices.id, contactId: invoices.contactId })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, companyId),
              eq(invoices.id, d.facturaId),
              eq(invoices.kind, 'compra'),
              isNull(invoices.deletedAt),
            ),
          )
          .for('no key update');
        if (!factura)
          throw new NotFoundException({
            code: 'INVOICE_NOT_FOUND',
            message: 'Factura de compra no encontrada',
          });
        const apuntes = await tx
          .select({
            debe: journalEntryLines.debit,
            haber: journalEntryLines.credit,
            obraId: journalEntryLines.projectId,
            centroId: journalEntryLines.costCenterId,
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
              eq(journalEntries.companyId, companyId),
              eq(journalEntries.source, 'factura_compra'),
              eq(journalEntries.sourceId, d.facturaId),
              eq(journalEntries.status, 'contabilizado'),
              isNull(journalEntries.reversesId),
              eq(ledgerAccounts.code, d.cuentaGasto),
            ),
          );
        const [otras] = await tx
          .select({
            importe:
              sql<bigint>`coalesce(sum(${polizas.premiumCents}), 0)`.mapWith(
                BigInt,
              ),
          })
          .from(polizas)
          .where(
            and(
              eq(polizas.companyId, companyId),
              eq(polizas.invoiceId, d.facturaId),
              eq(polizas.expenseAccount, d.cuentaGasto),
              eq(polizas.status, 'activa'),
            ),
          );
        const gasto = apuntes.reduce(
          (t, a) => t + toCents(a.debe) - toCents(a.haber),
          0n,
        );
        const prima = BigInt(d.primaCentimos);
        if (prima + otras.importe > gasto)
          throw new UnprocessableEntityException({
            code: 'INSURANCE_PREMIUM_NOT_POSTED',
            message: `La factura no tiene esa prima contabilizada en la cuenta ${d.cuentaGasto}`,
          });
        // Con una sola imputación, la periodificación la conserva.
        const destinos = new Set(
          apuntes.map((a) => `${a.obraId}|${a.centroId}`),
        );
        const unico = destinos.size === 1 ? apuntes[0] : null;
        const [p] = await tx
          .insert(polizas)
          .values({
            companyId,
            createdBy: userId,
            contactId: factura.contactId,
            invoiceId: factura.id,
            policyNumber: d.numero,
            description: d.descripcion,
            expenseAccount: d.cuentaGasto,
            projectId: unico?.obraId ?? null,
            costCenterId: unico?.centroId ?? null,
            premiumCents: prima,
            startDate: d.desde,
            endDate: d.hasta,
          })
          .onConflictDoNothing()
          .returning();
        if (!p)
          throw new ConflictException({
            code: 'INSURANCE_POLICY_EXISTS',
            message: 'Ya hay una póliza activa con ese número y fecha',
          });
        return { respuesta: dtoPoliza(p), entidadId: p.id };
      },
    );
  }

  anularPoliza(
    id: string,
    d: AnularPolizaSeguroInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la póliza');
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'insurance_policy',
        ruta: `/cierre-mensual/polizas-seguro/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [p] = await tx
          .select()
          .from(polizas)
          .where(and(eq(polizas.companyId, companyId), eq(polizas.id, id)))
          .for('no key update');
        if (!p)
          throw new NotFoundException({
            code: 'INSURANCE_POLICY_NOT_FOUND',
            message: 'Póliza no encontrada',
          });
        if (p.version !== version) throw conflictoVersion(p.version);
        if (p.status !== 'activa')
          throw new ConflictException({
            code: 'INSURANCE_POLICY_STATE',
            message: 'La póliza ya está anulada',
          });
        const [nueva] = await tx
          .update(polizas)
          .set({
            status: 'anulada',
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
            version: version + 1,
          })
          .where(and(eq(polizas.companyId, companyId), eq(polizas.id, id)))
          .returning();
        return {
          respuesta: dtoPoliza(nueva),
          anterior: dtoPoliza(p),
          entidadId: id,
        };
      },
    );
  }

  /* ───────────────────────── devengos del mes ───────────────────────── */

  private async documentos(ex: DbOrTx, filas: Devengo[]) {
    if (filas.length === 0) return [];
    const todas = await ex
      .select()
      .from(lineas)
      .where(
        and(
          eq(lineas.companyId, filas[0].companyId),
          inArray(
            lineas.accrualId,
            filas.map((f) => f.id),
          ),
        ),
      )
      .orderBy(asc(lineas.position));
    return filas.map((a) => ({
      id: a.id,
      ejercicio: a.year,
      mes: a.month,
      estado: a.status,
      preparadoPor: a.createdBy,
      revisadoPor: a.reviewedBy,
      fechaRevision: a.reviewedAt,
      motivoRevision: a.reviewReason,
      version: a.version,
      lineas: todas
        .filter((l) => l.accrualId === a.id)
        .map((l) => ({
          id: l.id,
          concepto: l.concept,
          polizaId: l.policyId,
          descripcion: l.description,
          cuentaDebe: l.debitAccount,
          cuentaHaber: l.creditAccount,
          obraId: l.projectId,
          centroId: l.costCenterId,
          importeCentimos: l.amountCents,
          asientoId: l.journalEntryId,
          asientoReversionId: l.reversalEntryId,
        })),
    }));
  }

  consultar(ejercicio: number, mes: number) {
    this.fechas(ejercicio, mes);
    return this.leer(async (tx, companyId) => {
      const { calculo } = await leerDevengos(tx, companyId, ejercicio, mes);
      const filas = await tx
        .select()
        .from(devengos)
        .where(
          and(
            eq(devengos.companyId, companyId),
            eq(devengos.year, ejercicio),
            eq(devengos.month, mes),
          ),
        )
        .orderBy(desc(devengos.createdAt));
      return {
        ejercicio,
        mes,
        pendiente: calculo,
        documentos: await this.documentos(tx, filas),
      };
    });
  }

  /**
   * Serializa los devengos de la empresa antes de tomar el ejercicio y el
   * periodo: el orden es el mismo que al contabilizar.
   */
  private async bloquear(tx: Tx, companyId: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`devengos-mes:${companyId}`}))`,
    );
  }
  private async bloquearPeriodo(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
    );
    await exigirMesAbierto56(tx, this.contabilidad, companyId, ejercicio, mes);
  }

  /**
   * Contabiliza la amortización que falte y deja en borrador los demás
   * devengos. Un borrador anterior del mes se anula y se sustituye.
   */
  preparar(ejercicio: number, mes: number, clave?: string) {
    this.fechas(ejercicio, mes);
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'monthly_accrual',
        ruta: `/cierre-mensual/${ejercicio}/${mes}/devengos`,
        metodo: 'POST',
        cuerpo: {},
        clave,
      },
      async (tx, companyId, userId) => {
        await this.bloquear(tx, companyId);
        // Toma activos y periodos en orden ascendente, antes que el periodo.
        const amortizacion = await this.activos.amortizar(
          { hasta: clavePeriodo(ejercicio, mes) },
          tx,
        );
        await this.bloquearPeriodo(tx, companyId, ejercicio, mes);
        const [previo] = await tx
          .update(devengos)
          .set({
            status: 'anulada',
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: 'Sustituido por un nuevo cálculo',
            version: sql`${devengos.version} + 1`,
          })
          .where(
            and(
              eq(devengos.companyId, companyId),
              eq(devengos.year, ejercicio),
              eq(devengos.month, mes),
              eq(devengos.status, 'borrador'),
            ),
          )
          .returning();
        if (previo)
          await this.audit.registrar(tx, {
            entityType: 'monthly_accrual',
            entityId: previo.id,
            action: 'update',
            oldData: { estado: 'borrador', version: previo.version - 1 },
            newData: { estado: 'anulada', version: previo.version },
            meta: { fase: 56, accion: 'sustituir' },
          });
        const { calculo } = await leerDevengos(tx, companyId, ejercicio, mes);
        const resto = {
          ejercicio,
          mes,
          amortizacion,
          faltanParametros: calculo.faltanParametros,
        };
        const a = await this.crearBorrador(
          tx,
          { companyId, createdBy: userId, year: ejercicio, month: mes },
          calculo.lineas,
        );
        const [documento = null] = await this.documentos(tx, a ? [a] : []);
        return { respuesta: { ...resto, documento }, entidadId: a?.id };
      },
    );
  }

  private async crearBorrador(
    tx: Tx,
    cabecera: typeof devengos.$inferInsert,
    calculadas: readonly LineaDevengo[],
  ) {
    if (calculadas.length === 0) return null;
    const [a] = await tx.insert(devengos).values(cabecera).returning();
    await tx.insert(lineas).values(
      calculadas.map((l, i) => ({
        companyId: a.companyId,
        accrualId: a.id,
        position: i + 1,
        concept: l.concepto,
        policyId: l.polizaId,
        description: l.descripcion,
        debitAccount: l.cuentaDebe,
        creditAccount: l.cuentaHaber,
        projectId: l.obraId,
        costCenterId: l.centroId,
        amountCents: l.importeCentimos,
      })),
    );
    return a;
  }

  private async contabilizar(
    tx: Tx,
    a: Devengo,
    l: typeof lineas.$inferSelect,
    corte: string,
  ) {
    const positivo = l.amountCents > 0n;
    const importe = centsToNumeric(positivo ? l.amountCents : -l.amountCents);
    const concepto = `${l.description} ${clavePeriodo(a.year, a.month)}`.slice(
      0,
      240,
    );
    const apunte = (cuenta: string, debe: boolean) => ({
      cuenta,
      debe: debe ? importe : '0.00',
      haber: debe ? '0.00' : importe,
      // La imputación analítica acompaña al gasto, no a la cuenta de balance.
      projectId: cuenta.startsWith('6') ? l.projectId : null,
      costCenterId: cuenta.startsWith('6') ? l.costCenterId : null,
      concepto,
    });
    const asiento = await this.contabilidad.contabilizarEnTx(tx, {
      companyId: a.companyId,
      fecha: corte,
      concepto,
      origen:
        l.concept === 'impuesto' ? 'impuesto_devengado' : 'periodificacion',
      origenId: l.id,
      lineas: [
        apunte(l.debitAccount, positivo),
        apunte(l.creditAccount, !positivo),
      ],
    });
    const reversion =
      l.concept === 'seguros'
        ? await this.contabilidad.anularEnTx(
            tx,
            a.companyId,
            asiento.id,
            `Reversión automática ${clavePeriodo(a.year, a.month)}`,
            addDays(corte, 1),
          )
        : null;
    await tx
      .update(lineas)
      .set({
        journalEntryId: asiento.id,
        reversalEntryId: reversion?.id ?? null,
      })
      .where(and(eq(lineas.companyId, a.companyId), eq(lineas.id, l.id)));
  }

  /** Aprueba (otra persona) y contabiliza, o anula el borrador con motivo. */
  decidir(
    id: string,
    d: DecisionDevengoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'los devengos');
    return escribir56(
      this.dbs,
      this.audit,
      {
        entidad: 'monthly_accrual',
        ruta: `/cierre-mensual/devengos/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.bloquear(tx, companyId);
        const [a] = await tx
          .select()
          .from(devengos)
          .where(and(eq(devengos.companyId, companyId), eq(devengos.id, id)))
          .for('no key update');
        if (!a)
          throw new NotFoundException({
            code: 'MONTHLY_ACCRUAL_NOT_FOUND',
            message: 'Devengos no encontrados',
          });
        if (a.version !== version) throw conflictoVersion(a.version);
        if (a.status !== 'borrador')
          throw new ConflictException({
            code: 'MONTHLY_ACCRUAL_STATE',
            message: 'Solo se decide sobre un borrador',
          });
        const [anterior] = await this.documentos(tx, [a]);
        if (d.estado === 'aprobada')
          await this.aprobar(tx, a, anterior.lineas, userId);
        const [nuevo] = await tx
          .update(devengos)
          .set({
            status: d.estado,
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo ?? null,
            version: version + 1,
          })
          .where(and(eq(devengos.companyId, companyId), eq(devengos.id, id)))
          .returning();
        const [respuesta] = await this.documentos(tx, [nuevo]);
        return { respuesta, anterior, entidadId: id };
      },
    );
  }

  private async aprobar(
    tx: Tx,
    a: Devengo,
    guardadas: { concepto: string; importeCentimos: bigint }[],
    userId: string,
  ) {
    await this.bloquearPeriodo(tx, a.companyId, a.year, a.month);
    const { calculo, parametros: vigentes } = await leerDevengos(
      tx,
      a.companyId,
      a.year,
      a.month,
    );
    // Quien fijó el tipo o las pagas tampoco contabiliza su efecto.
    if (
      a.createdBy === userId ||
      (vigentes?.updatedBy === userId &&
        guardadas.some((l) => l.concepto !== 'seguros'))
    )
      throw new ForbiddenException({
        code: 'SOD_CONFLICT',
        message:
          'Aprueba una persona distinta de quien preparó los devengos y fijó sus parámetros',
      });
    const filas = await tx
      .select()
      .from(lineas)
      .where(and(eq(lineas.companyId, a.companyId), eq(lineas.accrualId, a.id)))
      .orderBy(asc(lineas.position));
    const huella = (
      xs: Pick<
        LineaDevengo,
        'concepto' | 'polizaId' | 'cuentaHaber' | 'importeCentimos'
      >[],
    ) =>
      xs
        .map((x) =>
          [x.concepto, x.polizaId, x.cuentaHaber, x.importeCentimos].join(':'),
        )
        .join('|');
    if (
      huella(calculo.lineas) !==
      huella(
        filas.map((l) => ({
          concepto: l.concept as LineaDevengo['concepto'],
          polizaId: l.policyId,
          cuentaHaber: l.creditAccount,
          importeCentimos: l.amountCents,
        })),
      )
    )
      throw new ConflictException({
        code: 'MONTHLY_ACCRUAL_STALE',
        message:
          'El mayor o los parámetros han cambiado: prepara los devengos de nuevo',
      });
    const { hasta } = this.fechas(a.year, a.month);
    for (const l of filas) await this.contabilizar(tx, a, l, hasta);
  }
}
