import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lte, ne } from 'drizzle-orm';
import {
  bankGuarantees,
  contractorClassifications,
  invoiceLines,
  invoices,
  lateInterestClaims,
  ledgerAccounts,
  priceIndices,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE67,
  centsToNumeric,
  estadoClasificacion,
  garantiaDefinitiva,
  indiceAMicro,
  interesesDemoraAdministracion,
  planContableFase53,
  requisitoClasificacion,
  toCents,
  hoyMadrid,
  vencimientoAdministracion,
  type ClasificacionInput,
  type CobrarDemoraInput,
  type ImportarIndicesInput,
  type IndicesQuery,
  type ReclamacionDemoraInput,
  type RequisitoClasificacionQuery,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { exigirIfMatchPositivo, verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { conflicto, noEncontrado, sodConflicto } from '../fase64/comun';
import { escribir67, exigirContrato } from './comun';

const vigentes = () => isNull(contractorClassifications.supersededAt);

/** Índices oficiales, clasificación, garantías y demora de la Administración (Fase 67). */
@Injectable()
export class ContratacionPublicaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /* ─────────────────────────── índices ─────────────────────────── */

  /** GET /indices: valor vigente de cada índice y mes. */
  async indices(q: IndicesQuery) {
    const companyId = this.dbs.getCompanyId();
    const filtros = [eq(priceIndices.companyId, companyId)];
    if (q.codigo) filtros.push(eq(priceIndices.code, q.codigo));
    if (q.desde) filtros.push(gte(priceIndices.period, q.desde));
    if (q.hasta) filtros.push(lte(priceIndices.period, q.hasta));
    const filas = await this.dbs.db
      .selectDistinctOn([priceIndices.code, priceIndices.period])
      .from(priceIndices)
      .where(and(...filtros))
      .orderBy(
        priceIndices.code,
        priceIndices.period,
        desc(priceIndices.revision),
      );
    return dto55(filas);
  }

  /**
   * POST /indices/importar: cada valor nuevo o distinto es una revisión más;
   * un índice definitivo ya no cambia (409 y no se importa nada).
   */
  importar(d: ImportarIndicesInput, clave: string | undefined) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_index',
        ruta: 'indices/importar',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'indices',
      },
      async (tx, companyId, userId) => {
        const nuevos: (typeof priceIndices.$inferInsert)[] = [];
        let sinCambios = 0;
        for (const i of d.indices) {
          const valor = indiceAMicro(i.valor);
          const [ultimo] = await tx
            .select()
            .from(priceIndices)
            .where(
              and(
                eq(priceIndices.companyId, companyId),
                eq(priceIndices.code, i.codigo),
                eq(priceIndices.period, i.periodo),
              ),
            )
            .orderBy(desc(priceIndices.revision))
            .limit(1);
          if (
            ultimo?.valueMicro === valor &&
            (ultimo.definitive || !i.definitivo)
          ) {
            sinCambios++;
            continue;
          }
          if (ultimo?.definitive)
            throw conflicto(
              CODIGOS_ERROR_FASE67.INDICE_DEFINITIVO,
              `El índice ${i.codigo} de ${i.periodo} ya es definitivo`,
            );
          nuevos.push({
            companyId,
            createdBy: userId,
            code: i.codigo,
            period: i.periodo,
            revision: (ultimo?.revision ?? 0) + 1,
            valueMicro: valor,
            definitive: i.definitivo,
            source: d.fuente,
          });
        }
        const filas = nuevos.length
          ? await tx.insert(priceIndices).values(nuevos).returning()
          : [];
        await this.audit.registrar(
          tx,
          filas.map((f) => ({
            entityType: 'price_index' as const,
            entityId: f.id,
            action: 'create' as const,
            newData: dto55(f),
            meta: { fase: 67 },
          })),
        );
        return {
          respuesta: { importados: filas.length, sinCambios, indices: filas },
        };
      },
    );
  }

  /* ─────────────────────────── clasificación ─────────────────────────── */

  /** GET /clasificacion-contratista: la vigente de cada grupo y subgrupo. */
  async clasificaciones() {
    const hoy = hoyMadrid();
    const filas = await this.dbs.db
      .select()
      .from(contractorClassifications)
      .where(
        and(
          eq(contractorClassifications.companyId, this.dbs.getCompanyId()),
          vigentes(),
        ),
      )
      .orderBy(
        asc(contractorClassifications.groupCode),
        asc(contractorClassifications.subgroup),
      );
    return filas.map((f) => ({
      ...f,
      estado: estadoClasificacion(f.expiryDate, hoy),
    }));
  }

  /** GET /clasificacion-contratista/requisito: aviso antes de licitar. */
  async requisito(q: RequisitoClasificacionQuery) {
    const propias = await this.clasificaciones();
    return dto55(
      requisitoClasificacion(
        propias.map((c) => ({
          grupo: c.groupCode,
          subgrupo: c.subgroup,
          categoria: c.category,
          caducidad: c.expiryDate,
        })),
        {
          grupo: q.grupo,
          subgrupo: q.subgrupo,
          valorEstimadoCentimos: BigInt(q.valorEstimadoCentimos),
          plazoMeses: q.plazoMeses,
        },
        hoyMadrid(),
      ),
    );
  }

  /** POST /clasificacion-contratista: sustituye a la del mismo grupo y subgrupo. */
  registrarClasificacion(d: ClasificacionInput, clave: string | undefined) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'contractor_classification',
        ruta: 'clasificacion-contratista',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'clasificacion',
      },
      async (tx, companyId, userId) => {
        const [anterior] = await tx
          .select()
          .from(contractorClassifications)
          .where(
            and(
              eq(contractorClassifications.companyId, companyId),
              eq(contractorClassifications.groupCode, d.grupo),
              eq(contractorClassifications.subgroup, d.subgrupo),
              vigentes(),
            ),
          )
          .for('no key update');
        if (anterior && anterior.resolutionDate > d.fechaResolucion)
          throw conflicto(
            CODIGOS_ERROR_FASE67.CLASIFICACION_DUPLICADA,
            'Ya hay una clasificación posterior en ese grupo y subgrupo',
          );
        // La anterior apunta a la nueva antes de que exista: la FK se
        // comprueba al confirmar (DEFERRABLE) y el único parcial queda libre.
        const id = randomUUID();
        if (anterior)
          await tx
            .update(contractorClassifications)
            .set({
              supersededBy: id,
              supersededAt: new Date(),
              version: anterior.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(contractorClassifications.id, anterior.id));
        if (anterior)
          await this.audit.registrar(tx, {
            entityType: 'contractor_classification',
            entityId: anterior.id,
            action: 'update',
            oldData: dto55(anterior),
            newData: { supersededBy: id, version: anterior.version + 1 },
            meta: { fase: 67 },
          });
        const [nueva] = await tx
          .insert(contractorClassifications)
          .values({
            id,
            companyId,
            createdBy: userId,
            groupCode: d.grupo,
            subgroup: d.subgrupo,
            category: d.categoria,
            resolutionDate: d.fechaResolucion,
            expiryDate: d.caducidad,
            reference: d.referencia ?? null,
          })
          .returning();
        return {
          respuesta: nueva,
          entidadId: nueva.id,
          meta: anterior ? { sustituye: anterior.id } : undefined,
        };
      },
    );
  }

  /* ─────────────────────────── garantías ─────────────────────────── */

  /** GET /contratos/:id/garantias: avales del contrato, su coste y la definitiva exigible. */
  async garantias(contratoId: string) {
    const c = await exigirContrato(this.dbs, this.dbs.db, contratoId);
    const avales = await this.dbs.db
      .select({
        id: bankGuarantees.id,
        reference: bankGuarantees.reference,
        type: bankGuarantees.type,
        issuer: bankGuarantees.issuer,
        status: bankGuarantees.status,
        amount: bankGuarantees.amount,
        outstandingAmount: bankGuarantees.outstandingAmount,
        commissionsAmount: bankGuarantees.commissionsAmount,
        accruedCommission: bankGuarantees.accruedCommission,
        issueDate: bankGuarantees.issueDate,
        expiryDate: bankGuarantees.expiryDate,
      })
      .from(bankGuarantees)
      .where(
        and(
          eq(bankGuarantees.companyId, this.dbs.getCompanyId()),
          eq(bankGuarantees.contratoObraId, contratoId),
          ne(bankGuarantees.direction, 'recibido'),
        ),
      )
      .orderBy(asc(bankGuarantees.issueDate));
    const exigible = garantiaDefinitiva(toCents(c.importe));
    let cubierta = 0n;
    let coste = 0n;
    for (const a of avales) {
      if (a.type === 'garantia_definitiva')
        cubierta += toCents(a.outstandingAmount);
      coste += toCents(a.commissionsAmount) + toCents(a.accruedCommission);
    }
    return {
      avales,
      definitivaExigible: centsToNumeric(exigible),
      definitivaCubierta: centsToNumeric(cubierta),
      faltaDefinitiva: centsToNumeric(
        exigible > cubierta ? exigible - cubierta : 0n,
      ),
      costeAvales: centsToNumeric(coste),
    };
  }

  /* ─────────────────────────── intereses de demora ─────────────────────────── */

  /** GET /contratos/:id/intereses-demora. */
  async reclamaciones(contratoId: string) {
    await exigirContrato(this.dbs, this.dbs.db, contratoId);
    return dto55(
      await this.dbs.db
        .select()
        .from(lateInterestClaims)
        .where(
          and(
            eq(lateInterestClaims.companyId, this.dbs.getCompanyId()),
            eq(lateInterestClaims.contratoObraId, contratoId),
          ),
        )
        .orderBy(asc(lateInterestClaims.dueDate)),
    );
  }

  /**
   * POST /contratos/:id/intereses-demora: intereses de una factura de la
   * obra cobrada después del vencimiento legal (sin asiento hasta cobrarlos).
   */
  reclamar(
    contratoId: string,
    d: ReclamacionDemoraInput,
    clave: string | undefined,
  ) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'late_interest_claim',
        ruta: `contratos/${contratoId}/intereses-demora`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `demora:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        const c = await exigirContrato(this.dbs, tx, contratoId, {
          cliente: true,
          tx,
        });
        const [f] = await tx
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.id, d.invoiceId),
              eq(invoices.companyId, companyId),
              isNull(invoices.deletedAt),
            ),
          )
          .for('key share');
        // Toda la factura tiene que ser de la obra: el principal y el ingreso
        // de los intereses se imputan a ella.
        const lineas = f
          ? await tx
              .select({ projectId: invoiceLines.projectId })
              .from(invoiceLines)
              .where(eq(invoiceLines.invoiceId, f.id))
          : [];
        const deLaObra =
          lineas.length > 0 && lineas.every((l) => l.projectId === c.projectId);
        if (
          !f ||
          !deLaObra ||
          f.kind !== 'venta' ||
          f.contactId !== c.contactId ||
          !['aprobada', 'pagada'].includes(f.status) ||
          f.issueDate > d.fechaPago
        )
          throw conflicto(
            CODIGOS_ERROR_FASE67.FACTURA_NO_VALIDA,
            'La factura no es una venta aprobada al cliente, entera de la obra del contrato',
          );
        const [ya] = await tx
          .select({ id: lateInterestClaims.id })
          .from(lateInterestClaims)
          .where(
            and(
              eq(lateInterestClaims.companyId, companyId),
              eq(lateInterestClaims.invoiceId, f.id),
              ne(lateInterestClaims.status, 'anulada'),
            ),
          );
        if (ya)
          throw conflicto(
            CODIGOS_ERROR_FASE67.RECLAMACION_DUPLICADA,
            'Esa factura ya tiene su reclamación',
          );
        // Lo que se debía: el total menos la retención de garantía.
        const principal = toCents(f.totalAmount) - toCents(f.retentionAmount);
        const vencimiento = vencimientoAdministracion(d.fechaCertificacion);
        const i = interesesDemoraAdministracion(
          principal,
          vencimiento,
          d.fechaPago,
          d.tipoPb,
        );
        if (i.interesCentimos <= 0n)
          throw conflicto(
            CODIGOS_ERROR_FASE67.SIN_DEMORA,
            `Pagada dentro de plazo (vencía el ${vencimiento})`,
          );
        const [r] = await tx
          .insert(lateInterestClaims)
          .values({
            companyId,
            createdBy: userId,
            contratoObraId: contratoId,
            projectId: c.projectId,
            invoiceId: f.id,
            principalCents: principal,
            certificationDate: d.fechaCertificacion,
            dueDate: vencimiento,
            paymentDate: d.fechaPago,
            rateBps: d.tipoPb,
            days: i.dias,
            amountCents: i.interesCentimos,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: r, entidadId: r.id };
      },
    );
  }

  /**
   * POST /contratos/:id/intereses-demora/:claimId/cobrar: asiento 5720 a
   * 7690. Lo registra quien no hizo la reclamación.
   */
  cobrar(
    contratoId: string,
    claimId: string,
    d: CobrarDemoraInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la reclamación');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'late_interest_claim',
        ruta: `contratos/${contratoId}/intereses-demora/${claimId}/cobrar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `demora:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const [antes] = await tx
          .select()
          .from(lateInterestClaims)
          .where(
            and(
              eq(lateInterestClaims.id, claimId),
              eq(lateInterestClaims.companyId, companyId),
              eq(lateInterestClaims.contratoObraId, contratoId),
            ),
          )
          .for('no key update');
        if (!antes)
          throw noEncontrado(
            'LATE_INTEREST_CLAIM_NOT_FOUND',
            'Reclamación no encontrada',
          );
        verificarVersion(antes.version, version);
        if (antes.status !== 'reclamada')
          throw conflicto(
            CODIGOS_ERROR_FASE67.RECLAMACION_NO_PENDIENTE,
            'La reclamación ya está cobrada o anulada',
          );
        if (antes.createdBy === userId)
          throw sodConflicto(
            'El cobro lo registra quien no hizo la reclamación',
          );
        if (d.fechaCobro < antes.paymentDate)
          throw conflicto(
            CODIGOS_ERROR_FASE67.RECLAMACION_NO_PENDIENTE,
            'El cobro de los intereses no puede ser anterior al pago de la factura',
          );
        const importe = centsToNumeric(antes.amountCents);
        const concepto = `Intereses de demora de la factura ${antes.invoiceId.slice(0, 8)} (${antes.days} días)`;
        // 7690 es del PGC completo (Fase 53): se da de alta si falta.
        await tx
          .insert(ledgerAccounts)
          .values(
            planContableFase53('normal')
              .filter((c) => c.codigo === '769' || c.codigo === '7690')
              .map((c) => ({
                companyId,
                code: c.codigo,
                name: c.nombre,
                type: c.tipo,
                postable: c.imputable,
              })),
          )
          .onConflictDoNothing();
        const asiento = await this.contabilidad.contabilizarEnTx(tx, {
          companyId,
          fecha: d.fechaCobro,
          concepto,
          origen: 'interes_demora',
          origenId: antes.id,
          lineas: [
            {
              cuenta: '5720',
              debe: importe,
              haber: '0.00',
              concepto,
              projectId: null,
            },
            {
              cuenta: '7690',
              debe: '0.00',
              haber: importe,
              concepto,
              projectId: antes.projectId,
            },
          ],
        });
        const r = await cambiarEstado(
          tx,
          lateInterestClaims,
          'late_interest_claim',
          claimId,
          'reclamada',
          'cobrada',
          {
            collectedBy: userId,
            collectedAt: new Date(),
            collectionDate: d.fechaCobro,
            journalEntryId: asiento.id,
          },
          version,
        );
        return { respuesta: r, entidadId: r.id, anterior: antes };
      },
    );
  }
}
