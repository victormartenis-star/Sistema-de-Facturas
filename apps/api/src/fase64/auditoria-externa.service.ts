import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import {
  auditAdjustments as ajustes,
  auditRequests as solicitudes,
  auditorYearAccess as accesos,
  balanceConfirmations as confirmaciones,
  bankAccounts,
  companies,
  contacts,
  documents,
  journalEntries,
  users,
  type Tx,
} from '@erp/db';
import {
  cartaConfirmacion,
  centsToNumeric,
  conciliarConfirmacion,
  efectoResultadoAjuste,
  errorAjusteAuditoria,
  jsonCanonico,
  seleccionMuestra,
  hoyMadrid,
  type AvanzarConfirmacionInput,
  type CrearAccesoAuditorInput,
  type CrearAjusteAuditoriaInput,
  type CrearConfirmacionInput,
  type CrearSolicitudAuditoriaInput,
  type DecidirAjusteAuditoriaInput,
  type EntregarSolicitudInput,
  type EstadoAjusteAuditoria,
  type EstadoConfirmacion,
  type EstadoSolicitudAuditoria,
  type Motivo64Input,
  type MuestraAuditoriaQuery,
  type ResolverSolicitudInput,
  type TipoConfirmacion,
  type TipoSolicitudAuditoria,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { StorageService } from '../documents/storage.service';
import { ambito55, dto55 } from '../fase55/ambito';
import {
  conflicto,
  corteDe,
  escribir64,
  exigirDocumento,
  exigirEjercicio,
  exigirTerminado,
  leer64,
  noEncontrado,
  noValido,
  sha256,
  sodConflicto,
} from './comun';
import { extraer, saldoBanco, saldoTercero } from './extractos';

type Solicitud = typeof solicitudes.$inferSelect;
type Confirmacion = typeof confirmaciones.$inferSelect;
type Ajuste = typeof ajustes.$inferSelect;
type Acceso = typeof accesos.$inferSelect;

const dtoSolicitud = (s: Solicitud) => ({
  id: s.id,
  ejercicio: s.year,
  tipo: s.kind as TipoSolicitudAuditoria,
  descripcion: s.description,
  vencimiento: s.dueDate,
  responsableId: s.responsibleId,
  estado: s.status as EstadoSolicitudAuditoria,
  entrega: s.deliveredBy && {
    por: s.deliveredBy,
    en: s.deliveredAt,
    documentoId: s.documentId,
    huella: s.contentHash,
  },
  motivo: s.statusReason,
  creadaPor: s.createdBy,
  version: s.version,
});
const dtoConfirmacion = (c: Confirmacion) => ({
  id: c.id,
  ejercicio: c.year,
  corte: c.cutOffDate,
  tipo: c.kind as TipoConfirmacion,
  terceroId: c.contactId,
  cuentaBancariaId: c.bankAccountId,
  destinatario: c.recipient,
  librosCentimos: c.ledgerCents,
  confirmadoCentimos: c.confirmedCents,
  partidas: c.explanations,
  diferencia:
    c.ledgerCents === null || c.confirmedCents === null
      ? null
      : conciliarConfirmacion({
          librosCentimos: c.ledgerCents,
          confirmadoCentimos: c.confirmedCents,
          partidas: c.explanations.map((p) => ({
            importeCentimos: BigInt(p.importeCentimos),
          })),
        }),
  estado: c.status as EstadoConfirmacion,
  enviada: c.sentDate,
  respondida: c.repliedDate,
  documentoId: c.documentId,
  documentoHash: c.documentHash,
  motivo: c.statusReason,
  version: c.version,
});
const dtoAjuste = (a: Ajuste) => ({
  id: a.id,
  ejercicio: a.year,
  tipo: a.kind,
  descripcion: a.description,
  referencia: a.reference,
  lineas: a.lines,
  efectoResultadoCentimos: a.resultEffectCents,
  estado: a.status as EstadoAjusteAuditoria,
  propuestoPor: a.createdBy,
  decididoPor: a.reviewedBy,
  decididoEn: a.reviewedAt,
  asientoId: a.journalEntryId,
  contabilizadoPor: a.postedBy,
  motivo: a.statusReason,
  version: a.version,
});
const dtoAcceso = (a: Acceso) => ({
  id: a.id,
  usuarioId: a.userId,
  ejercicio: a.year,
  hasta: a.validUntil,
  revocado: a.revokedAt && {
    en: a.revokedAt,
    por: a.revokedBy,
    motivo: a.revokeReason,
  },
  version: a.version,
});

/** Lista PBC, circularización, muestreo, ajustes y accesos del auditor. */
@Injectable()
export class AuditoriaExternaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
    private readonly storage: StorageService,
  ) {}

  private leer<T>(
    ejercicio: number,
    fn: (tx: Tx, companyId: string) => Promise<T>,
  ) {
    return leer64(this.dbs, async (tx, companyId) => {
      await exigirEjercicio(this.dbs, tx, ejercicio);
      return fn(tx, companyId);
    });
  }

  private escribir<T>(
    entidad: string,
    ruta: string,
    metodo: 'POST' | 'PATCH',
    cuerpo: unknown,
    clave: string | undefined,
    version: number | undefined,
    fn: Parameters<typeof escribir64<T>>[3],
  ) {
    return escribir64(
      this.dbs,
      this.audit,
      {
        entidad,
        ruta: `/auditoria-externa/${ruta}`,
        metodo,
        cuerpo,
        clave,
        version,
      },
      fn,
    );
  }

  /* ───────────────────────────── lista PBC ───────────────────────────── */

  solicitudes(ejercicio: number) {
    return this.leer(ejercicio, async (tx, companyId) => ({
      ejercicio,
      solicitudes: (
        await tx
          .select()
          .from(solicitudes)
          .where(
            and(
              eq(solicitudes.companyId, companyId),
              eq(solicitudes.year, ejercicio),
            ),
          )
          .orderBy(asc(solicitudes.dueDate), asc(solicitudes.createdAt))
      ).map(dtoSolicitud),
    }));
  }

  /** Lo entregado, con su huella comprobada. */
  entrega(id: string) {
    return leer64(this.dbs, async (tx, companyId) => {
      const s = await this.solicitud(tx, companyId, id);
      await exigirEjercicio(this.dbs, tx, s.year);
      if (!s.contentHash)
        throw conflicto(
          'AUDIT_REQUEST_NOT_DELIVERED',
          'La solicitud todavía no se ha entregado',
        );
      return {
        solicitud: dtoSolicitud(s),
        contenido:
          s.content === null ? null : (JSON.parse(s.content) as unknown),
        integra:
          s.content === null ? null : sha256(s.content) === s.contentHash,
      };
    });
  }

  /** El documento con el que se respondió, con el alcance de la solicitud. */
  async documento(id: string) {
    const d = await leer64(this.dbs, async (tx, companyId) => {
      const s = await this.solicitud(tx, companyId, id);
      await exigirEjercicio(this.dbs, tx, s.year);
      if (!s.documentId) return null;
      const [doc] = await tx
        .select({
          clave: documents.storageKey,
          nombre: documents.fileName,
          tipo: documents.mimeType,
        })
        .from(documents)
        .where(
          and(
            eq(documents.companyId, companyId),
            eq(documents.id, s.documentId),
            // El mismo contenido cuya huella se guardó al entregar.
            eq(documents.fileSha256, s.contentHash!),
            isNull(documents.deletedAt),
          ),
        );
      return doc ?? null;
    });
    if (!d || !(await this.storage.exists(d.clave)))
      throw noEncontrado(
        'AUDIT_DOCUMENT_NOT_FOUND',
        'La solicitud no tiene un documento disponible',
      );
    return {
      nombre: d.nombre,
      tipo: d.tipo,
      stream: this.storage.read(d.clave),
    };
  }

  private async solicitud(
    tx: Tx,
    companyId: string,
    id: string,
    version?: number,
  ) {
    const q = tx
      .select()
      .from(solicitudes)
      .where(and(eq(solicitudes.companyId, companyId), eq(solicitudes.id, id)));
    const [s] = await (version === undefined ? q : q.for('no key update'));
    if (!s)
      throw noEncontrado('AUDIT_REQUEST_NOT_FOUND', 'Solicitud no encontrada');
    if (version !== undefined && s.version !== version)
      throw conflictoVersion(s.version);
    return s;
  }

  crearSolicitud(d: CrearSolicitudAuditoriaInput, clave?: string) {
    return this.escribir(
      'audit_request',
      'solicitudes',
      'POST',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        if (d.responsableId)
          await this.exigirUsuario(tx, companyId, d.responsableId);
        const [s] = await tx
          .insert(solicitudes)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            kind: d.tipo,
            description: d.descripcion,
            dueDate: d.vencimiento,
            responsibleId: d.responsableId ?? null,
          })
          .returning();
        return { respuesta: dtoSolicitud(s), entidadId: s.id };
      },
    );
  }

  entregar(
    id: string,
    d: EntregarSolicitudInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la solicitud');
    return this.escribir(
      'audit_request',
      `solicitudes/${id}/entregar`,
      'POST',
      d,
      clave,
      version,
      async (tx, companyId, userId) => {
        const s = await this.solicitud(tx, companyId, id, version);
        let content: string | null = null;
        let contentHash: string;
        if (d.documentoId)
          contentHash = await exigirDocumento(tx, companyId, d.documentoId);
        else {
          if (s.kind === 'otro')
            throw noValido(
              'AUDIT_DOCUMENT_REQUIRED',
              'El ERP no genera este extracto: aporta un documento',
            );
          const corte = corteDe(s.year);
          content = jsonCanonico(
            dto55({
              version: 'erp-dintel/extracto-auditoria@1',
              tipo: s.kind,
              ejercicio: s.year,
              corte,
              datos: await extraer(
                tx,
                await ambito55(this.dbs, tx),
                s.kind as Exclude<TipoSolicitudAuditoria, 'otro'>,
                s.year,
                corte,
              ),
            }),
          );
          contentHash = sha256(content);
        }
        const nueva = await cambiarEstado(
          tx,
          solicitudes,
          'audit_request',
          id,
          s.status as EstadoSolicitudAuditoria,
          'entregada',
          {
            content,
            contentHash,
            documentId: d.documentoId ?? null,
            deliveredBy: userId,
            deliveredAt: new Date(),
            statusReason: null,
          },
          version,
        );
        return {
          respuesta: dtoSolicitud(nueva),
          entidadId: id,
          anterior: dtoSolicitud(s),
        };
      },
    );
  }

  resolverSolicitud(
    id: string,
    d: ResolverSolicitudInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la solicitud');
    return this.escribir(
      'audit_request',
      `solicitudes/${id}`,
      'PATCH',
      d,
      clave,
      version,
      async (tx, companyId) => {
        const s = await this.solicitud(tx, companyId, id, version);
        const nueva = await cambiarEstado(
          tx,
          solicitudes,
          'audit_request',
          id,
          s.status as EstadoSolicitudAuditoria,
          d.estado,
          { statusReason: d.motivo ?? null },
          version,
        );
        return {
          respuesta: dtoSolicitud(nueva),
          entidadId: id,
          anterior: dtoSolicitud(s),
        };
      },
    );
  }

  /* ───────────────────────────── muestreo ───────────────────────────── */

  muestra(q: MuestraAuditoriaQuery) {
    return this.leer(q.ejercicio, async (tx, companyId) => {
      const { rows } = await tx.execute<{
        id: string;
        numero: string;
        fecha: string;
        importeCentimos: string;
      }>(
        q.poblacion === 'asientos'
          ? sql`select id, number::text as numero, entry_date::text as fecha,
              (total_amount * 100)::bigint::text as "importeCentimos"
            from journal_entries
            where company_id = ${companyId} and fiscal_year = ${q.ejercicio}
            order by id`
          : sql`select id, invoice_number as numero, issue_date::text as fecha,
              (total_amount * 100)::bigint::text as "importeCentimos"
            from invoices
            where company_id = ${companyId} and deleted_at is null
              and kind = ${q.poblacion === 'facturas_venta' ? 'venta' : 'compra'}
              and status in ('aprobada', 'pagada', 'rectificada')
              and issue_date between ${`${q.ejercicio}-01-01`} and ${`${q.ejercicio}-12-31`}
            order by id`,
      );
      return {
        ...q,
        totalPoblacion: rows.length,
        importePoblacionCentimos: rows.reduce(
          (t, r) => t + BigInt(r.importeCentimos),
          0n,
        ),
        /** Si cambia, la población ya no es la misma y la muestra tampoco. */
        huellaPoblacion: sha256(rows.map((r) => r.id).join('\n')),
        elementos: seleccionMuestra(rows, q.tamano, q.semilla),
      };
    });
  }

  /* ───────────────────────────── circularización ───────────────────────────── */

  confirmaciones(ejercicio: number) {
    return this.leer(ejercicio, async (tx, companyId) => {
      const [empresa] = await tx
        .select({ nombre: companies.name })
        .from(companies)
        .where(eq(companies.id, companyId));
      const filas = await tx
        .select()
        .from(confirmaciones)
        .where(
          and(
            eq(confirmaciones.companyId, companyId),
            eq(confirmaciones.year, ejercicio),
          ),
        )
        .orderBy(asc(confirmaciones.kind), asc(confirmaciones.recipient));
      return {
        ejercicio,
        confirmaciones: filas.map((c) => ({
          ...dtoConfirmacion(c),
          carta: cartaConfirmacion({
            empresa: empresa.nombre,
            destinatario: c.recipient,
            tipo: c.kind as TipoConfirmacion,
            fechaCorte: c.cutOffDate,
            librosCentimos: c.ledgerCents,
          }),
        })),
      };
    });
  }

  crearConfirmacion(d: CrearConfirmacionInput, clave?: string) {
    exigirTerminado(d.ejercicio);
    const corte = `${d.ejercicio}-12-31`;
    return this.escribir(
      'balance_confirmation',
      'confirmaciones',
      'POST',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        const { nombre, saldo } = d.cuentaBancariaId
          ? await this.banco(tx, companyId, d.cuentaBancariaId, corte)
          : await this.tercero(tx, companyId, d, corte);
        const [repetida] = await tx
          .select({ id: confirmaciones.id })
          .from(confirmaciones)
          .where(
            and(
              eq(confirmaciones.companyId, companyId),
              eq(confirmaciones.year, d.ejercicio),
              eq(confirmaciones.kind, d.tipo),
              ne(confirmaciones.status, 'anulada'),
              d.cuentaBancariaId
                ? eq(confirmaciones.bankAccountId, d.cuentaBancariaId)
                : eq(confirmaciones.contactId, d.terceroId!),
            ),
          );
        if (repetida)
          throw conflicto(
            'CONFIRMATION_EXISTS',
            `Ya hay una confirmación de ${nombre} para ${d.ejercicio}`,
          );
        const [c] = await tx
          .insert(confirmaciones)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            cutOffDate: corte,
            kind: d.tipo,
            contactId: d.terceroId ?? null,
            bankAccountId: d.cuentaBancariaId ?? null,
            recipient: nombre.slice(0, 240),
            ledgerCents: saldo,
          })
          .returning();
        return { respuesta: dtoConfirmacion(c), entidadId: c.id };
      },
    );
  }

  private async banco(tx: Tx, companyId: string, id: string, corte: string) {
    const [b] = await tx
      .select({ nombre: bankAccounts.name })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.id, id),
          isNull(bankAccounts.deletedAt),
        ),
      );
    if (!b)
      throw noEncontrado(
        'BANK_ACCOUNT_NOT_FOUND',
        'Cuenta bancaria no encontrada',
      );
    const saldo = await saldoBanco(tx, companyId, id, corte);
    if (saldo === null)
      throw conflicto(
        'CONFIRMATION_BALANCE_UNAVAILABLE',
        `No hay un extracto importado que dé el saldo a ${corte}`,
      );
    return { nombre: b.nombre, saldo };
  }

  private async tercero(
    tx: Tx,
    companyId: string,
    d: CrearConfirmacionInput,
    corte: string,
  ) {
    const [c] = await tx
      .select({ nombre: contacts.legalName, clase: contacts.kind })
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          eq(contacts.id, d.terceroId!),
          isNull(contacts.deletedAt),
        ),
      );
    if (!c) throw noEncontrado('CONTACT_NOT_FOUND', 'Tercero no encontrado');
    if (d.tipo === 'abogado') return { nombre: c.nombre, saldo: null };
    const grupo = d.tipo as 'cliente' | 'proveedor';
    if (c.clase !== grupo && c.clase !== 'ambos')
      throw noValido(
        'CONFIRMATION_CONTACT_INVALID',
        `${c.nombre} no es ${grupo}`,
      );
    const deudor = await saldoTercero(
      tx,
      companyId,
      d.terceroId!,
      grupo,
      corte,
    );
    return { nombre: c.nombre, saldo: grupo === 'cliente' ? deudor : -deudor };
  }

  avanzarConfirmacion(
    id: string,
    d: AvanzarConfirmacionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la confirmación');
    return this.escribir(
      'balance_confirmation',
      `confirmaciones/${id}`,
      'PATCH',
      d,
      clave,
      version,
      async (tx, companyId) => {
        const [c] = await tx
          .select()
          .from(confirmaciones)
          .where(
            and(
              eq(confirmaciones.companyId, companyId),
              eq(confirmaciones.id, id),
            ),
          )
          .for('no key update');
        if (!c)
          throw noEncontrado(
            'CONFIRMATION_NOT_FOUND',
            'Confirmación no encontrada',
          );
        if (c.version !== version) throw conflictoVersion(c.version);
        const { a, extra } = await this.pasoConfirmacion(tx, c, d);
        const nueva = await cambiarEstado(
          tx,
          confirmaciones,
          'balance_confirmation',
          id,
          c.status as EstadoConfirmacion,
          a,
          extra,
          version,
        );
        return {
          respuesta: dtoConfirmacion(nueva),
          entidadId: id,
          anterior: dtoConfirmacion(c),
        };
      },
    );
  }

  private async pasoConfirmacion(
    tx: Tx,
    c: Confirmacion,
    d: AvanzarConfirmacionInput,
  ): Promise<{
    a: EstadoConfirmacion;
    extra: Partial<typeof confirmaciones.$inferInsert>;
  }> {
    const fechaEntre = (fecha: string, minima: string) => {
      if (fecha < minima || fecha > hoyMadrid())
        throw noValido(
          'CONFIRMATION_DATE_INVALID',
          `La fecha debe estar entre ${minima} y hoy`,
        );
    };
    switch (d.accion) {
      case 'enviar':
        fechaEntre(d.fecha, c.cutOffDate);
        return { a: 'enviada', extra: { sentDate: d.fecha } };
      case 'sin_respuesta':
        return { a: 'sin_respuesta', extra: { statusReason: d.motivo } };
      case 'anular':
        return { a: 'anulada', extra: { statusReason: d.motivo } };
      case 'responder': {
        // Sin enviar no hay respuesta: lo rechaza la máquina de estados.
        fechaEntre(d.fecha, c.sentDate ?? c.cutOffDate);
        if ((d.confirmadoCentimos === null) !== (c.ledgerCents === null))
          throw noValido(
            'CONFIRMATION_BALANCE_INVALID',
            c.ledgerCents === null
              ? 'Un abogado no confirma un saldo'
              : 'Indica el saldo confirmado',
          );
        const confirmado =
          d.confirmadoCentimos === null ? null : BigInt(d.confirmadoCentimos);
        return {
          a: confirmado === c.ledgerCents ? 'conforme' : 'con_diferencia',
          extra: {
            repliedDate: d.fecha,
            confirmedCents: confirmado,
            documentId: d.documentoId,
            documentHash: await exigirDocumento(tx, c.companyId, d.documentoId),
          },
        };
      }
      case 'conciliar': {
        if (c.status === 'con_diferencia') {
          const r = conciliarConfirmacion({
            librosCentimos: c.ledgerCents!,
            confirmadoCentimos: c.confirmedCents!,
            partidas: d.partidas.map((p) => ({
              importeCentimos: BigInt(p.importeCentimos),
            })),
          });
          if (!r.conciliada)
            throw noValido(
              'CONFIRMATION_NOT_RECONCILED',
              `Quedan ${centsToNumeric(r.sinExplicarCentimos)} EUR sin explicar`,
            );
        }
        return { a: 'conciliada', extra: { explanations: d.partidas } };
      }
    }
  }

  /* ───────────────────────────── ajustes ───────────────────────────── */

  ajustes(ejercicio: number) {
    return this.leer(ejercicio, async (tx, companyId) => ({
      ejercicio,
      ajustes: (
        await tx
          .select()
          .from(ajustes)
          .where(
            and(eq(ajustes.companyId, companyId), eq(ajustes.year, ejercicio)),
          )
          .orderBy(asc(ajustes.createdAt), asc(ajustes.id))
      ).map(dtoAjuste),
    }));
  }

  crearAjuste(d: CrearAjusteAuditoriaInput, clave?: string) {
    exigirTerminado(d.ejercicio);
    const lineas = d.lineas.map((l) => ({
      cuenta: l.cuenta,
      debeCentimos: BigInt(l.debeCentimos),
      haberCentimos: BigInt(l.haberCentimos),
    }));
    const error = errorAjusteAuditoria(d.tipo, lineas);
    if (error) throw noValido('AUDIT_ADJUSTMENT_INVALID', error);
    return this.escribir(
      'audit_adjustment',
      'ajustes',
      'POST',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        const [a] = await tx
          .insert(ajustes)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            kind: d.tipo,
            description: d.descripcion,
            reference: d.referencia,
            lines: d.lineas.map((l) => ({ ...l, obraId: l.obraId ?? null })),
            resultEffectCents: efectoResultadoAjuste(lineas),
          })
          .returning();
        return { respuesta: dtoAjuste(a), entidadId: a.id };
      },
    );
  }

  /** Acepta (otra persona), contabiliza a 31-12, rechaza o anula. */
  decidirAjuste(
    id: string,
    d: DecidirAjusteAuditoriaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el ajuste');
    return this.escribir(
      'audit_adjustment',
      `ajustes/${id}`,
      'PATCH',
      d,
      clave,
      version,
      async (tx, companyId, userId) => {
        const [a] = await tx
          .select()
          .from(ajustes)
          .where(and(eq(ajustes.companyId, companyId), eq(ajustes.id, id)))
          .for('no key update');
        if (!a)
          throw noEncontrado(
            'AUDIT_ADJUSTMENT_NOT_FOUND',
            'Ajuste no encontrado',
          );
        if (a.version !== version) throw conflictoVersion(a.version);
        if (d.estado === 'aceptado' && a.createdBy === userId)
          throw sodConflicto('Quien propone el ajuste no puede aceptarlo');
        const extra: Partial<typeof ajustes.$inferInsert> = {
          statusReason: d.motivo ?? null,
        };
        if (d.estado === 'aceptado' || d.estado === 'rechazado') {
          extra.reviewedBy = userId;
          extra.reviewedAt = new Date();
        }
        if (d.estado === 'contabilizado' && a.status === 'aceptado') {
          const asiento = await this.contabilidad.contabilizarEnTx(tx, {
            companyId,
            fecha: `${a.year}-12-31`,
            concepto: `Ajuste de auditoría ${a.reference}: ${a.description}`,
            origen: 'ajuste_auditoria',
            origenId: a.id,
            lineas: a.lines.map((l) => ({
              cuenta: l.cuenta,
              debe: centsToNumeric(BigInt(l.debeCentimos)),
              haber: centsToNumeric(BigInt(l.haberCentimos)),
              projectId: l.obraId,
              concepto: a.description,
            })),
          });
          extra.journalEntryId = asiento.id;
          extra.postedBy = userId;
          extra.postedAt = new Date();
        }
        if (d.estado === 'anulado' && a.status === 'contabilizado')
          await this.anularAsiento(tx, companyId, a, d.motivo!);
        const nuevo = await cambiarEstado(
          tx,
          ajustes,
          'audit_adjustment',
          id,
          a.status as EstadoAjusteAuditoria,
          d.estado,
          extra,
          version,
        );
        return {
          respuesta: dtoAjuste(nuevo),
          entidadId: id,
          anterior: dtoAjuste(a),
        };
      },
    );
  }

  /** El asiento pudo anularse ya desde el libro diario. */
  private async anularAsiento(
    tx: Tx,
    companyId: string,
    a: Ajuste,
    motivo: string,
  ) {
    const [e] = await tx
      .select({ estado: journalEntries.status })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.id, a.journalEntryId!),
        ),
      );
    if (e.estado === 'contabilizado')
      await this.contabilidad.anularEnTx(
        tx,
        companyId,
        a.journalEntryId!,
        motivo,
        `${a.year}-12-31`,
      );
  }

  /* ───────────────────────────── accesos ───────────────────────────── */

  private async exigirUsuario(tx: Tx, companyId: string, id: string) {
    const [u] = await tx
      .select({ rol: users.role })
      .from(users)
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.id, id),
          isNull(users.deletedAt),
        ),
      )
      .for('key share');
    if (!u) throw noEncontrado('USER_NOT_FOUND', 'Usuario no encontrado');
    return u;
  }

  /** Ejercicios que puede abrir quien pregunta. */
  misEjercicios() {
    return leer64(this.dbs, async (tx, companyId) => ({
      ejercicios: await tx
        .select({ ejercicio: accesos.year, hasta: accesos.validUntil })
        .from(accesos)
        .where(
          and(
            eq(accesos.companyId, companyId),
            eq(accesos.userId, this.dbs.getContext().userId),
            isNull(accesos.revokedAt),
            gte(accesos.validUntil, hoyMadrid()),
          ),
        )
        .orderBy(asc(accesos.year)),
    }));
  }

  accesos() {
    return leer64(this.dbs, async (tx, companyId) => ({
      accesos: (
        await tx
          .select()
          .from(accesos)
          .where(eq(accesos.companyId, companyId))
          .orderBy(asc(accesos.year), asc(accesos.createdAt))
      ).map(dtoAcceso),
    }));
  }

  darAcceso(d: CrearAccesoAuditorInput, clave?: string) {
    if (d.hasta < hoyMadrid())
      throw noValido('AUDIT_ACCESS_DATE_INVALID', 'La fecha ya ha pasado');
    return this.escribir(
      'auditor_year_access',
      'accesos',
      'POST',
      d,
      clave,
      undefined,
      async (tx, companyId, userId) => {
        const u = await this.exigirUsuario(tx, companyId, d.usuarioId);
        if (u.rol !== 'auditor')
          throw noValido(
            'AUDIT_ACCESS_ROLE_INVALID',
            'El usuario no tiene el rol de auditor externo',
          );
        const [previo] = await tx
          .select({ id: accesos.id })
          .from(accesos)
          .where(
            and(
              eq(accesos.companyId, companyId),
              eq(accesos.userId, d.usuarioId),
              eq(accesos.year, d.ejercicio),
              isNull(accesos.revokedAt),
            ),
          );
        if (previo)
          throw conflicto(
            'AUDIT_ACCESS_EXISTS',
            'Ya tiene acceso a ese ejercicio: revócalo para cambiar la fecha',
          );
        const [a] = await tx
          .insert(accesos)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            userId: d.usuarioId,
            validUntil: d.hasta,
          })
          .returning();
        return { respuesta: dtoAcceso(a), entidadId: a.id };
      },
    );
  }

  revocarAcceso(
    id: string,
    d: Motivo64Input,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el acceso');
    return this.escribir(
      'auditor_year_access',
      `accesos/${id}/revocar`,
      'POST',
      d,
      clave,
      version,
      async (tx, companyId, userId) => {
        const [a] = await tx
          .select()
          .from(accesos)
          .where(and(eq(accesos.companyId, companyId), eq(accesos.id, id)))
          .for('no key update');
        if (!a)
          throw noEncontrado('AUDIT_ACCESS_NOT_FOUND', 'Acceso no encontrado');
        if (a.version !== version) throw conflictoVersion(a.version);
        if (a.revokedAt)
          throw conflicto('AUDIT_ACCESS_REVOKED', 'El acceso ya está revocado');
        const [nuevo] = await tx
          .update(accesos)
          .set({
            revokedAt: new Date(),
            revokedBy: userId,
            revokeReason: d.motivo,
            version: version + 1,
          })
          .where(and(eq(accesos.companyId, companyId), eq(accesos.id, id)))
          .returning();
        return {
          respuesta: dtoAcceso(nuevo),
          entidadId: id,
          anterior: dtoAcceso(a),
        };
      },
    );
  }
}
