import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  certificacionesSubcontrata,
  certifications,
  contratosSubcontrata,
  priceIndices,
  priceRevisionFormulas,
  priceRevisions,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE67,
  aplicaRevision,
  coeficienteRevision,
  fromCents,
  importeRevision,
  revisionTrasladada,
  toCents,
  type AnularFase67Input,
  type CalcularRevisionInput,
  type FacturarRevisionInput,
  type FormulaRevisionInput,
  type PeriodoExcluido,
  type TrasladoRevisionInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { exigirIfMatchPositivo, verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { conflicto, noEncontrado, sodConflicto } from '../fase64/comun';
import { InvoicesService } from '../invoices/invoices.service';
import { escribir67, exigirContrato } from './comun';

interface TerminoGuardado {
  indice: string;
  coeficientePb: number;
  /** Índice base en millonésimas (texto); se fija al activar. */
  baseMicro: string | null;
}

type Formula = typeof priceRevisionFormulas.$inferSelect;
type Revision = typeof priceRevisions.$inferSelect;

const formulaNoEncontrada = () =>
  noEncontrado('PRICE_REVISION_FORMULA_NOT_FOUND', 'Fórmula no encontrada');
const revisionNoEncontrada = () =>
  noEncontrado('PRICE_REVISION_NOT_FOUND', 'Revisión no encontrada');

/** Valor vigente (revisión mayor) de cada índice en un mes. */
export async function indicesDelMes(
  tx: Tx,
  companyId: string,
  codigos: string[],
  periodo: string,
) {
  if (codigos.length === 0)
    return new Map<string, typeof priceIndices.$inferSelect>();
  const filas = await tx
    .selectDistinctOn([priceIndices.code])
    .from(priceIndices)
    .where(
      and(
        eq(priceIndices.companyId, companyId),
        eq(priceIndices.period, periodo),
        inArray(priceIndices.code, codigos),
      ),
    )
    .orderBy(priceIndices.code, desc(priceIndices.revision));
  return new Map(filas.map((f) => [f.code, f]));
}

function faltanIndices(
  codigos: string[],
  hay: Map<string, unknown>,
  periodo: string,
) {
  const faltan = codigos.filter((c) => !hay.has(c));
  if (faltan.length)
    throw conflicto(
      CODIGOS_ERROR_FASE67.INDICE_NO_DISPONIBLE,
      `Faltan los índices ${faltan.join(', ')} de ${periodo}`,
    );
}

/** La revisión cuelga de una fórmula (o traslado) de ese contrato. */
const deContrato = (contratoId: string) =>
  inArray(
    priceRevisions.formulaId,
    sql`(select id from ${priceRevisionFormulas} where contrato_obra_id = ${contratoId})`,
  );

/** Revisión de precios por contrato (Fase 67). */
@Injectable()
export class RevisionPreciosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  /** GET /contratos/:id/revision-precios: fórmulas, revisiones y lo que falta revisar. */
  async listar(contratoId: string) {
    const contrato = await exigirContrato(this.dbs, this.dbs.db, contratoId);
    const companyId = this.dbs.getCompanyId();
    const formulas = await this.dbs.db
      .select()
      .from(priceRevisionFormulas)
      .where(
        and(
          eq(priceRevisionFormulas.companyId, companyId),
          eq(priceRevisionFormulas.contratoObraId, contratoId),
        ),
      )
      .orderBy(asc(priceRevisionFormulas.createdAt));
    const revisiones = formulas.length
      ? await this.dbs.db
          .select()
          .from(priceRevisions)
          .where(
            and(
              eq(priceRevisions.companyId, companyId),
              inArray(
                priceRevisions.formulaId,
                formulas.map((f) => f.id),
              ),
            ),
          )
          .orderBy(asc(priceRevisions.period), asc(priceRevisions.createdAt))
      : [];
    const vigente = formulas.find(
      (f) => f.status === 'vigente' && f.contratoSubcontrataId === null,
    );
    // Alerta del plan: certificación con fórmula y sin revisión calculada.
    const pendientes = vigente
      ? await this.dbs.db
          .select({
            id: certifications.id,
            seq: certifications.seq,
            certDate: certifications.certDate,
            periodAmount: certifications.periodAmount,
          })
          .from(certifications)
          .where(
            and(
              eq(certifications.companyId, companyId),
              eq(certifications.projectId, contrato.projectId),
              isNull(certifications.deletedAt),
              isNull(certifications.rectifiesCertificationId),
              sql`not exists (select 1 from ${priceRevisions} r where r.company_id = ${companyId} and r.certification_id = ${certifications.id} and r.status <> 'anulada')`,
            ),
          )
          .orderBy(asc(certifications.seq))
      : [];
    return dto55({
      contrato: {
        id: contrato.id,
        projectId: contrato.projectId,
        contactId: contrato.contactId,
        tipo: contrato.tipo,
        importe: contrato.importe,
      },
      formulas,
      revisiones,
      pendientes,
    });
  }

  /** POST /contratos/:id/revision-precios: fórmula en borrador. */
  crear(
    contratoId: string,
    d: FormulaRevisionInput,
    clave: string | undefined,
  ) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision_formula',
        ruta: `contratos/${contratoId}/revision-precios`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `formula:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        const c = await exigirContrato(this.dbs, tx, contratoId, {
          cliente: true,
          tx,
        });
        await this.sinOtraFormula(tx, companyId, contratoId);
        const [f] = await tx
          .insert(priceRevisionFormulas)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            contratoObraId: contratoId,
            projectId: c.projectId,
            ...this.columnas(d),
          })
          .returning();
        return { respuesta: f, entidadId: f.id };
      },
    );
  }

  /** PUT /contratos/:id/revision-precios/:formulaId: solo en borrador. */
  editar(
    contratoId: string,
    formulaId: string,
    d: FormulaRevisionInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la fórmula');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision_formula',
        ruta: `contratos/${contratoId}/revision-precios/${formulaId}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `formula:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const antes = await this.formula(tx, companyId, contratoId, formulaId);
        verificarVersion(antes.version, version);
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_BORRADOR,
            'Solo se corrige una fórmula en borrador',
          );
        if (antes.parentFormulaId)
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_BORRADOR,
            'Un traslado se anula y se vuelve a crear',
          );
        const [f] = await tx
          .update(priceRevisionFormulas)
          .set({
            ...this.columnas(d),
            updatedBy: userId,
            version: sql`${priceRevisionFormulas.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(priceRevisionFormulas.id, formulaId))
          .returning();
        return { respuesta: f, entidadId: f.id, anterior: antes };
      },
    );
  }

  /**
   * POST /contratos/:id/revision-precios/:formulaId/activar: dirección, que
   * no la creó ni la corrigió. Fija los índices del mes base.
   */
  activar(
    contratoId: string,
    formulaId: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la fórmula');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision_formula',
        ruta: `contratos/${contratoId}/revision-precios/${formulaId}/activar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: `formula:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const antes = await this.formula(tx, companyId, contratoId, formulaId);
        verificarVersion(antes.version, version);
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_BORRADOR,
            'La fórmula ya no está en borrador',
          );
        if (antes.createdBy === userId || antes.updatedBy === userId)
          throw sodConflicto('La fórmula la activa quien no la preparó');
        let terms = antes.terms as TerminoGuardado[];
        if (antes.parentFormulaId) {
          const madre = await this.formula(
            tx,
            companyId,
            contratoId,
            antes.parentFormulaId,
          );
          if (madre.status !== 'vigente')
            throw conflicto(
              CODIGOS_ERROR_FASE67.FORMULA_NO_VIGENTE,
              'La fórmula del contrato con el cliente no está vigente',
            );
        } else {
          const codigos = terms.map((t) => t.indice);
          const base = await indicesDelMes(
            tx,
            companyId,
            codigos,
            antes.basePeriod,
          );
          faltanIndices(codigos, base, antes.basePeriod);
          terms = terms.map((t) => ({
            ...t,
            baseMicro: base.get(t.indice)!.valueMicro.toString(),
          }));
        }
        const f = await cambiarEstado(
          tx,
          priceRevisionFormulas,
          'price_revision_formula',
          formulaId,
          'borrador',
          'vigente',
          { terms, activatedBy: userId, activatedAt: new Date() },
          version,
        );
        return { respuesta: f, entidadId: f.id, anterior: antes };
      },
    );
  }

  /** POST /contratos/:id/revision-precios/:formulaId/anular: dirección, con motivo. */
  anularFormula(
    contratoId: string,
    formulaId: string,
    d: AnularFase67Input,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la fórmula');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision_formula',
        ruta: `contratos/${contratoId}/revision-precios/${formulaId}/anular`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `formula:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const antes = await this.formula(tx, companyId, contratoId, formulaId);
        verificarVersion(antes.version, version);
        if (antes.status === 'anulada')
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_VIGENTE,
            'La fórmula ya está anulada',
          );
        const hijas = await tx
          .select({ id: priceRevisionFormulas.id })
          .from(priceRevisionFormulas)
          .where(
            and(
              eq(priceRevisionFormulas.companyId, companyId),
              eq(priceRevisionFormulas.parentFormulaId, formulaId),
              ne(priceRevisionFormulas.status, 'anulada'),
            ),
          );
        if (hijas.length)
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_VIGENTE,
            'Anula antes los traslados a subcontratas',
          );
        const f = await cambiarEstado(
          tx,
          priceRevisionFormulas,
          'price_revision_formula',
          formulaId,
          antes.status as 'borrador' | 'vigente',
          'anulada',
          {
            cancelledBy: userId,
            cancelledAt: new Date(),
            cancelReason: d.motivo,
          },
          version,
        );
        return { respuesta: f, entidadId: f.id, anterior: antes };
      },
    );
  }

  /**
   * POST /contratos/:id/revision-precios/:formulaId/traslados: la revisión
   * del cliente pasa a un contrato de subcontrata de la misma obra.
   */
  trasladar(
    contratoId: string,
    formulaId: string,
    d: TrasladoRevisionInput,
    clave: string | undefined,
  ) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision_formula',
        ruta: `contratos/${contratoId}/revision-precios/${formulaId}/traslados`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `formula:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const madre = await this.formula(tx, companyId, contratoId, formulaId);
        if (madre.status !== 'vigente' || madre.parentFormulaId)
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_VIGENTE,
            'Solo se traslada una fórmula vigente del cliente',
          );
        const [sub] = await tx
          .select()
          .from(contratosSubcontrata)
          .where(
            and(
              eq(contratosSubcontrata.id, d.contratoSubcontrataId),
              eq(contratosSubcontrata.companyId, companyId),
            ),
          );
        if (!sub || sub.proyectoId !== madre.projectId)
          throw noEncontrado(
            'SUBCONTRACT_NOT_FOUND',
            'Contrato de subcontrata no encontrado en la obra',
          );
        const [ya] = await tx
          .select({ id: priceRevisionFormulas.id })
          .from(priceRevisionFormulas)
          .where(
            and(
              eq(priceRevisionFormulas.companyId, companyId),
              eq(priceRevisionFormulas.contratoSubcontrataId, sub.id),
              ne(priceRevisionFormulas.status, 'anulada'),
            ),
          );
        if (ya)
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_DUPLICADA,
            'La subcontrata ya tiene un traslado',
          );
        const [f] = await tx
          .insert(priceRevisionFormulas)
          .values({
            companyId,
            createdBy: userId,
            updatedBy: userId,
            contratoObraId: contratoId,
            contratoSubcontrataId: sub.id,
            parentFormulaId: madre.id,
            transferBps: d.trasladoPb,
            projectId: madre.projectId,
            kind: madre.kind,
            reference: madre.reference,
            terms: [],
            fixedBps: madre.fixedBps,
            basePeriod: madre.basePeriod,
            // El plazo y el umbral se miden en el contrato de subcontrata.
            startDate: sub.fechaInicio,
            minMonths: madre.minMonths,
            minExecutedBps: madre.minExecutedBps,
            franchiseBps: madre.franchiseBps,
            ktDecimals: madre.ktDecimals,
            excludedPeriods: madre.excludedPeriods,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: f, entidadId: f.id };
      },
    );
  }

  /**
   * POST /contratos/:id/revision-precios/calcular: revisión de una
   * certificación del cliente o, con traslado, de una de subcontrata.
   */
  calcular(
    contratoId: string,
    d: CalcularRevisionInput,
    clave: string | undefined,
  ) {
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision',
        ruta: `contratos/${contratoId}/revision-precios/calcular`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `revision:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        const contrato = await exigirContrato(this.dbs, tx, contratoId, {
          cliente: true,
          tx,
        });
        const vivas = await tx
          .select()
          .from(priceRevisionFormulas)
          .where(
            and(
              eq(priceRevisionFormulas.companyId, companyId),
              eq(priceRevisionFormulas.contratoObraId, contratoId),
              eq(priceRevisionFormulas.status, 'vigente'),
            ),
          )
          .for('no key update');
        const madre = vivas.find((f) => f.parentFormulaId === null);
        if (!madre)
          throw conflicto(
            CODIGOS_ERROR_FASE67.FORMULA_NO_VIGENTE,
            'El contrato no tiene fórmula de revisión vigente',
          );
        const tramo = d.certificationId
          ? await this.tramoCliente(
              tx,
              companyId,
              contrato,
              madre,
              d.certificationId,
            )
          : await this.tramoSubcontrata(
              tx,
              companyId,
              vivas,
              d.certSubcontrataId!,
            );
        const periodo = d.periodo ?? tramo.periodo;
        const f = tramo.formula;
        const apl = aplicaRevision(
          {
            inicio: f.startDate,
            mesesMinimos: f.minMonths,
            minimoEjecutadoPb: f.minExecutedBps,
            importeContratoCentimos: tramo.importeContrato,
            periodosExcluidos: f.excludedPeriods as PeriodoExcluido[],
          },
          {
            periodo,
            anteriorCentimos: tramo.anterior,
            origenCentimos: tramo.origen,
          },
        );
        let kt = 1_000_000n;
        let importe = 0n;
        let indices: unknown[] = [];
        let provisional = false;
        if (apl.aplica) {
          const terms = madre.terms as TerminoGuardado[];
          const codigos = terms.map((t) => t.indice);
          const hay = await indicesDelMes(tx, companyId, codigos, periodo);
          faltanIndices(codigos, hay, periodo);
          const usados = terms.map((t) => {
            const i = hay.get(t.indice)!;
            return {
              indice: t.indice,
              coeficientePb: t.coeficientePb,
              baseMicro: BigInt(t.baseMicro!),
              actualMicro: i.valueMicro,
              revision: i.revision,
              definitivo: i.definitive,
            };
          });
          kt = coeficienteRevision(usados, madre.fixedBps, madre.ktDecimals);
          importe = importeRevision(
            apl.revisableCentimos,
            kt,
            madre.franchiseBps,
          );
          if (f.transferBps !== null)
            importe = revisionTrasladada(importe, f.transferBps);
          provisional = usados.some((u) => !u.definitivo);
          indices = usados.map((u) => ({
            ...u,
            baseMicro: u.baseMicro.toString(),
            actualMicro: u.actualMicro.toString(),
          }));
        }
        const [r] = await tx
          .insert(priceRevisions)
          .values({
            companyId,
            createdBy: userId,
            formulaId: f.id,
            projectId: f.projectId,
            certificationId: d.certificationId ?? null,
            certSubcontrataId: d.certSubcontrataId ?? null,
            period: periodo,
            previousCents: tramo.anterior,
            cumulativeCents: tramo.origen,
            revisableCents: apl.revisableCentimos,
            excludedCents: apl.excluidoCentimos,
            ktMicro: kt,
            amountCents: importe,
            applies: apl.aplica,
            reason: apl.motivo,
            indices,
            provisional,
          })
          .returning();
        return { respuesta: r, entidadId: r.id };
      },
    );
  }

  /**
   * POST /contratos/:id/revision-precios/revisiones/:revId/facturar: factura
   * de venta y asiento (430 a 705 y 477), como una certificación. La emite
   * quien no la calculó.
   */
  async facturar(
    contratoId: string,
    revId: string,
    d: FacturarRevisionInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la revisión');
    const contrato = await exigirContrato(this.dbs, this.dbs.db, contratoId, {
      cliente: true,
    });
    const [leida] = await this.dbs.db
      .select()
      .from(priceRevisions)
      .where(
        and(
          eq(priceRevisions.id, revId),
          eq(priceRevisions.companyId, this.dbs.getCompanyId()),
          deContrato(contratoId),
        ),
      );
    if (!leida) throw revisionNoEncontrada();
    const [cert] = leida.certificationId
      ? await this.dbs.db
          .select({
            seq: certifications.seq,
            retentionPct: certifications.retentionPct,
          })
          .from(certifications)
          .where(eq(certifications.id, leida.certificationId))
      : [];
    const importe = leida.amountCents > 0n ? fromCents(leida.amountCents) : 0;
    // Validación de factura fuera de la transacción (como las certificaciones).
    // Ya facturada: el reintento lo responde la idempotencia sin revalidar.
    const prep =
      cert && importe > 0 && leida.status === 'calculada'
        ? await this.invoices.prepararCreacion({
            kind: 'venta',
            contactId: contrato.contactId,
            invoiceNumber: d.invoiceNumber,
            issueDate: d.issueDate,
            dueDate: d.dueDate ?? null,
            isp: d.isp,
            retentionPct: Number(cert.retentionPct),
            retentionReleaseDate: null,
            notes: `Revisión de precios de la certificación nº ${cert.seq} (Kt ${leida.ktMicro})`,
            lines: [
              {
                description: `Revisión de precios · certificación nº ${cert.seq} · ${leida.period}`,
                baseAmount: importe,
                vatPct: 21,
                projectId: contrato.projectId,
              },
            ],
            deliveryNoteIds: [],
          })
        : null;
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision',
        ruta: `contratos/${contratoId}/revision-precios/revisiones/${revId}/facturar`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `revision:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        const antes = await this.revision(tx, companyId, contratoId, revId);
        verificarVersion(antes.version, version);
        if (antes.status !== 'calculada')
          throw conflicto(
            CODIGOS_ERROR_FASE67.NO_CALCULADA,
            'La revisión ya está facturada o anulada',
          );
        if (!prep)
          throw conflicto(
            CODIGOS_ERROR_FASE67.SIN_IMPORTE,
            'Solo se factura una revisión positiva de una certificación del cliente',
          );
        if (antes.createdBy === userId)
          throw sodConflicto('La revisión la factura quien no la calculó');
        // Origen consolidado: una certificación facturada ya no se borra.
        const [origen] = await tx
          .select({ status: certifications.status })
          .from(certifications)
          .where(
            and(
              eq(certifications.id, antes.certificationId!),
              isNull(certifications.deletedAt),
            ),
          )
          .for('no key update');
        if (origen?.status !== 'facturada')
          throw conflicto(
            CODIGOS_ERROR_FASE67.CERTIFICACION_NO_FACTURADA,
            'Factura antes la certificación de la que sale la revisión',
          );
        const factura = await this.invoices.crearEnTx(
          tx,
          prep.companyId,
          prep.data,
          prep.amounts,
        );
        await this.invoices.aprobarEnTx(tx, factura, prep.contact);
        const asiento = await this.contabilidad.contabilizarFacturaMedidaEnTx(
          tx,
          companyId,
          factura.id,
        );
        const r = await cambiarEstado(
          tx,
          priceRevisions,
          'price_revision',
          revId,
          'calculada',
          'facturada',
          {
            invoiceId: factura.id,
            journalEntryId: asiento.id,
            invoicedBy: userId,
            invoicedAt: new Date(),
          },
          version,
        );
        await this.audit.registrar(tx, {
          entityType: 'invoice',
          entityId: factura.id,
          action: 'create',
          newData: { invoiceId: factura.id, kind: 'venta', status: 'aprobada' },
          meta: { fase: 67, priceRevisionId: revId },
        });
        return { respuesta: r, entidadId: r.id, anterior: antes };
      },
    );
  }

  /** POST /contratos/:id/revision-precios/revisiones/:revId/anular: solo calculada. */
  anularRevision(
    contratoId: string,
    revId: string,
    d: AnularFase67Input,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la revisión');
    return escribir67(
      this.dbs,
      this.audit,
      {
        entidad: 'price_revision',
        ruta: `contratos/${contratoId}/revision-precios/revisiones/${revId}/anular`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: `revision:${contratoId}`,
      },
      async (tx, companyId, userId) => {
        await exigirContrato(this.dbs, tx, contratoId, { tx });
        const antes = await this.revision(tx, companyId, contratoId, revId);
        verificarVersion(antes.version, version);
        if (antes.status !== 'calculada')
          throw conflicto(
            CODIGOS_ERROR_FASE67.NO_CALCULADA,
            'Solo se anula una revisión sin facturar',
          );
        const r = await cambiarEstado(
          tx,
          priceRevisions,
          'price_revision',
          revId,
          'calculada',
          'anulada',
          {
            cancelledBy: userId,
            cancelledAt: new Date(),
            cancelReason: d.motivo,
          },
          version,
        );
        return { respuesta: r, entidadId: r.id, anterior: antes };
      },
    );
  }

  /* ─────────────────────────── apoyo ─────────────────────────── */

  private columnas(d: FormulaRevisionInput) {
    return {
      kind: d.tipo,
      reference: d.referencia,
      terms: d.terminos.map((t) => ({ ...t, baseMicro: null })),
      fixedBps: d.fijoPb,
      basePeriod: d.periodoBase,
      startDate: d.fechaFormalizacion,
      minMonths: d.mesesMinimos,
      minExecutedBps: d.minimoEjecutadoPb,
      franchiseBps: d.franquiciaPb,
      ktDecimals: d.decimalesKt,
      excludedPeriods: d.periodosExcluidos,
      notes: d.notas ?? null,
    };
  }

  private async sinOtraFormula(tx: Tx, companyId: string, contratoId: string) {
    const [ya] = await tx
      .select({ id: priceRevisionFormulas.id })
      .from(priceRevisionFormulas)
      .where(
        and(
          eq(priceRevisionFormulas.companyId, companyId),
          eq(priceRevisionFormulas.contratoObraId, contratoId),
          isNull(priceRevisionFormulas.contratoSubcontrataId),
          ne(priceRevisionFormulas.status, 'anulada'),
        ),
      );
    if (ya)
      throw conflicto(
        CODIGOS_ERROR_FASE67.FORMULA_DUPLICADA,
        'El contrato ya tiene una fórmula; anúlala antes de crear otra',
      );
  }

  private async formula(
    tx: Tx,
    companyId: string,
    contratoId: string,
    id: string,
  ): Promise<Formula> {
    const [f] = await tx
      .select()
      .from(priceRevisionFormulas)
      .where(
        and(
          eq(priceRevisionFormulas.id, id),
          eq(priceRevisionFormulas.companyId, companyId),
          eq(priceRevisionFormulas.contratoObraId, contratoId),
        ),
      )
      .for('no key update');
    if (!f) throw formulaNoEncontrada();
    return f;
  }

  private async revision(
    tx: Tx,
    companyId: string,
    contratoId: string,
    id: string,
  ): Promise<Revision> {
    const [r] = await tx
      .select()
      .from(priceRevisions)
      .where(
        and(
          eq(priceRevisions.id, id),
          eq(priceRevisions.companyId, companyId),
          deContrato(contratoId),
        ),
      )
      .for('no key update');
    if (!r) throw revisionNoEncontrada();
    return r;
  }

  private async tramoCliente(
    tx: Tx,
    companyId: string,
    contrato: { projectId: string; importe: string },
    formula: Formula,
    certificationId: string,
  ) {
    const [c] = await tx
      .select()
      .from(certifications)
      .where(
        and(
          eq(certifications.id, certificationId),
          eq(certifications.companyId, companyId),
          isNull(certifications.deletedAt),
        ),
      )
      .for('key share');
    if (!c || c.projectId !== contrato.projectId || c.rectifiesCertificationId)
      throw conflicto(
        CODIGOS_ERROR_FASE67.CERTIFICACION_AJENA,
        'La certificación no es de la obra del contrato o es rectificativa',
      );
    await this.sinRevisionViva(
      tx,
      companyId,
      priceRevisions.certificationId,
      c.id,
    );
    const origen = toCents(c.cumulativeAmount);
    return {
      formula,
      periodo: c.certDate.slice(0, 7),
      importeContrato: toCents(contrato.importe),
      anterior: origen - toCents(c.periodAmount),
      origen,
    };
  }

  private async tramoSubcontrata(
    tx: Tx,
    companyId: string,
    vivas: Formula[],
    certSubcontrataId: string,
  ) {
    const [c] = await tx
      .select({
        id: certificacionesSubcontrata.id,
        contratoId: certificacionesSubcontrata.contratoId,
        status: certificacionesSubcontrata.status,
        periodoHasta: certificacionesSubcontrata.periodoHasta,
        importeOrigen: certificacionesSubcontrata.importeOrigen,
        importeAnterior: certificacionesSubcontrata.importeAnterior,
        importeTotal: contratosSubcontrata.importeTotal,
      })
      .from(certificacionesSubcontrata)
      .innerJoin(
        contratosSubcontrata,
        eq(contratosSubcontrata.id, certificacionesSubcontrata.contratoId),
      )
      .where(
        and(
          eq(certificacionesSubcontrata.id, certSubcontrataId),
          eq(certificacionesSubcontrata.companyId, companyId),
          isNull(certificacionesSubcontrata.deletedAt),
        ),
      )
      .for('key share', { of: certificacionesSubcontrata });
    const formula =
      c && vivas.find((f) => f.contratoSubcontrataId === c.contratoId);
    if (!c || c.status === 'anulada' || !formula)
      throw conflicto(
        CODIGOS_ERROR_FASE67.TRASLADO_SIN_CERTIFICACION,
        'La certificación no es de una subcontrata con traslado vigente en este contrato',
      );
    await this.sinRevisionViva(
      tx,
      companyId,
      priceRevisions.certSubcontrataId,
      c.id,
    );
    return {
      formula,
      periodo: c.periodoHasta.slice(0, 7),
      importeContrato: toCents(c.importeTotal),
      anterior: toCents(c.importeAnterior),
      origen: toCents(c.importeOrigen),
    };
  }

  private async sinRevisionViva(
    tx: Tx,
    companyId: string,
    columna:
      | typeof priceRevisions.certificationId
      | typeof priceRevisions.certSubcontrataId,
    id: string,
  ) {
    const [ya] = await tx
      .select({ id: priceRevisions.id })
      .from(priceRevisions)
      .where(
        and(
          eq(priceRevisions.companyId, companyId),
          eq(columna, id),
          ne(priceRevisions.status, 'anulada'),
        ),
      );
    if (ya)
      throw conflicto(
        CODIGOS_ERROR_FASE67.YA_CALCULADA,
        'Esa certificación ya tiene su revisión; anúlala para recalcular',
      );
  }
}
