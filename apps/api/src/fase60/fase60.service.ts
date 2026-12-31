import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  contacts,
  corporateObligations as obligaciones,
  invoices,
  journalEntryLines,
  ledgerAccounts,
  relatedParties as partes,
  relatedPartyAccounts as cuentas,
  relatedPartyInterests as intereses,
  relatedPartyLimits as limites,
  relatedPartyOperations as operaciones,
  soleShareholderContracts as contratos,
  transferPricingFiles as expedientes,
  type Tx,
} from '@erp/db';
import {
  hoyMadrid,
  type CerrarParteVinculadaInput,
  type ClasificacionVinculada,
  type ClasificarOperacionVinculadaInput,
  type CrearContratoSocioInput,
  type CrearExpedienteValorInput,
  type CrearOperacionVinculadaInput,
  type CrearParteVinculadaInput,
  type DecidirContratoSocioInput,
  type DecidirExpedienteValorInput,
  type EstadoContratoSocio,
  type EstadoExpedienteValor,
  type EstadoOperacionVinculada,
  type FijarLimiteVinculadasInput,
  type MarcarCuentaVinculadaInput,
  type MotivoVinculadasInput,
  type OperacionesVinculadasQuery,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import {
  conflicto,
  corteDe,
  exigirDocumento,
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
import {
  dtoLimite,
  leerCuentas,
  leerLimites,
  leerOperaciones,
  leerPartes,
  leerResumen,
} from './lectura';

const dtoParte = (p: Parte) => ({
  id: p.id,
  contactoId: p.contactId,
  tipo: p.kind,
  motivo: p.reason,
  desde: p.validFrom,
  hasta: p.validTo,
  motivoFin: p.endReason,
  version: p.version,
});
const dtoCuenta = (c: typeof cuentas.$inferSelect) => ({
  id: c.id,
  parteId: c.partyId,
  cuentaId: c.accountId,
  retirada: c.removedAt && {
    en: c.removedAt,
    por: c.removedBy,
    motivo: c.removeReason,
  },
  version: c.version,
});
const dtoOperacion = (o: typeof operaciones.$inferSelect) => ({
  id: o.id,
  origen: o.source,
  origenId: o.sourceId ?? o.id,
  tipo: o.kind as ClasificacionVinculada,
  descripcion: o.description,
  parteId: o.partyId,
  fecha: o.operationDate,
  sentido: o.direction,
  importeCentimos: o.amountCents,
  estado: o.status as EstadoOperacionVinculada,
  motivo: o.statusReason,
  version: o.version,
});
const dtoExpediente = (e: typeof expedientes.$inferSelect) => ({
  id: e.id,
  ejercicio: e.year,
  parteId: e.partyId,
  tipo: e.kind,
  metodo: e.method,
  comparables: e.comparables,
  conclusion: e.conclusion,
  documentoId: e.documentId,
  documentoHash: e.documentHash,
  estado: e.status as EstadoExpedienteValor,
  motivo: e.statusReason,
  preparadoPor: e.createdBy,
  revisadoPor: e.reviewedBy,
  revisadoEn: e.reviewedAt,
  version: e.version,
});
const dtoContrato = (c: typeof contratos.$inferSelect) => ({
  id: c.id,
  numero: c.bookNumber,
  parteId: c.partyId,
  fecha: c.contractDate,
  objeto: c.subject,
  condiciones: c.terms,
  importeCentimos: c.amountCents,
  documentoId: c.documentId,
  documentoHash: c.documentHash,
  estado: c.status as EstadoContratoSocio,
  inscripcion: c.registeredDate && {
    fecha: c.registeredDate,
    por: c.registeredBy,
  },
  motivo: c.statusReason,
  version: c.version,
});

const parteCerrada = () =>
  conflicto('RELATED_PARTY_CLOSED', 'La parte ya tiene fecha de fin');
/** Al corregir algo que ya existe, If-Match es obligatorio. */
const versionOpcional = (ifMatch: string | undefined, recurso: string) =>
  ifMatch === undefined ? undefined : exigirIfMatchPositivo(ifMatch, recurso);

/** Partes vinculadas, operaciones, límites, expedientes y libro de contratos. */
@Injectable()
export class Fase60Service {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private escribir<T>(
    o: Parameters<typeof escribir60>[2],
    fn: Parameters<typeof escribir60<T>>[3],
  ) {
    return escribir60(this.dbs, this.audit, o, fn);
  }

  /** La parte, que debía serlo en esa fecha. */
  private async parteEn(tx: Tx, companyId: string, id: string, fecha: string) {
    exigirPasada(fecha);
    const p = await buscarParte(tx, companyId, id);
    if (fecha < p.validFrom || (p.validTo !== null && fecha > p.validTo))
      throw noValido(
        'RELATED_PARTY_NOT_IN_FORCE',
        'En esa fecha no era parte vinculada',
      );
    return p;
  }

  /* ───────────────────────────── partes y cuentas ───────────────────────────── */

  partes() {
    return leer64(this.dbs, async (tx, companyId) => ({
      partes: await leerPartes(tx, companyId),
      cuentas: await leerCuentas(tx, companyId),
    }));
  }

  crearParte(d: CrearParteVinculadaInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'related_party',
        ruta: 'partes',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const [contacto] = await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(
            and(
              eq(contacts.companyId, companyId),
              eq(contacts.id, d.contactoId),
              isNull(contacts.deletedAt),
            ),
          )
          .for('key share');
        if (!contacto)
          throw noEncontrado('CONTACT_NOT_FOUND', 'Tercero no encontrado');
        const previas = await tx
          .select()
          .from(partes)
          .where(eq(partes.companyId, companyId));
        const solapa = (p: Parte) => p.validTo === null || p.validTo >= d.desde;
        if (previas.some((p) => p.contactId === d.contactoId && solapa(p)))
          throw conflicto(
            'RELATED_PARTY_OVERLAP',
            'El tercero ya es parte vinculada en esas fechas',
          );
        if (
          d.tipo === 'socio_unico' &&
          previas.some((p) => p.kind === 'socio_unico' && solapa(p))
        )
          throw conflicto(
            'SOLE_SHAREHOLDER_EXISTS',
            'Ya hay un socio único en esas fechas',
          );
        const [p] = await tx
          .insert(partes)
          .values({
            companyId,
            createdBy: userId,
            contactId: d.contactoId,
            kind: d.tipo,
            reason: d.motivo,
            validFrom: d.desde,
          })
          .returning();
        return { respuesta: dtoParte(p), entidadId: p.id };
      },
    );
  }

  cerrarParte(
    id: string,
    d: CerrarParteVinculadaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la parte vinculada');
    return this.escribir(
      {
        entidad: 'related_party',
        ruta: `partes/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const p = await buscarParte(tx, companyId, id);
        if (p.version !== version) throw conflictoVersion(p.version);
        if (p.validTo !== null) throw parteCerrada();
        exigirPasada(d.hasta);
        if (d.hasta < p.validFrom)
          throw noValido(
            'RELATED_DATE_INVALID',
            'No puede dejar de serlo antes de empezar',
          );
        const [nueva] = await tx
          .update(partes)
          .set({
            validTo: d.hasta,
            endReason: d.motivo,
            version: p.version + 1,
          })
          .where(and(eq(partes.companyId, companyId), eq(partes.id, id)))
          .returning();
        return {
          respuesta: dtoParte(nueva),
          entidadId: id,
          anterior: dtoParte(p),
        };
      },
    );
  }

  marcarCuenta(d: MarcarCuentaVinculadaInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'related_party_account',
        ruta: 'cuentas',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const p = await buscarParte(tx, companyId, d.parteId);
        if (p.validTo !== null) throw parteCerrada();
        const [cuenta] = await tx
          .select({ id: ledgerAccounts.id, imputable: ledgerAccounts.postable })
          .from(ledgerAccounts)
          .where(
            and(
              eq(ledgerAccounts.companyId, companyId),
              eq(ledgerAccounts.code, d.cuenta),
            ),
          );
        if (!cuenta?.imputable)
          throw noValido(
            'RELATED_ACCOUNT_INVALID',
            `La cuenta ${d.cuenta} no existe o no admite apuntes`,
          );
        const [viva] = await tx
          .select({ id: cuentas.id })
          .from(cuentas)
          .where(
            and(
              eq(cuentas.companyId, companyId),
              eq(cuentas.accountId, cuenta.id),
              isNull(cuentas.removedAt),
            ),
          );
        if (viva)
          throw conflicto(
            'RELATED_ACCOUNT_EXISTS',
            `La cuenta ${d.cuenta} ya está asignada a una parte`,
          );
        const [c] = await tx
          .insert(cuentas)
          .values({
            companyId,
            createdBy: userId,
            partyId: p.id,
            accountId: cuenta.id,
          })
          .returning();
        return { respuesta: dtoCuenta(c), entidadId: c.id };
      },
    );
  }

  retirarCuenta(
    id: string,
    d: MotivoVinculadasInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la cuenta vinculada');
    return this.escribir(
      {
        entidad: 'related_party_account',
        ruta: `cuentas/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const c = await buscarCuenta(tx, companyId, id);
        if (c.version !== version) throw conflictoVersion(c.version);
        // Sus intereses ya asentados dejarían de verse como operación.
        const [conIntereses] = await tx
          .select({ id: intereses.id })
          .from(intereses)
          .where(
            and(
              eq(intereses.companyId, companyId),
              eq(intereses.partyAccountId, id),
              inArray(intereses.status, ['propuesto', 'contabilizado']),
            ),
          )
          .limit(1);
        if (conIntereses)
          throw conflicto(
            'RELATED_ACCOUNT_IN_USE',
            'La cuenta tiene intereses propuestos o contabilizados',
          );
        const [nueva] = await tx
          .update(cuentas)
          .set({
            removedAt: new Date(),
            removedBy: userId,
            removeReason: d.motivo,
            version: c.version + 1,
          })
          .where(and(eq(cuentas.companyId, companyId), eq(cuentas.id, id)))
          .returning();
        return {
          respuesta: dtoCuenta(nueva),
          entidadId: id,
          anterior: dtoCuenta(c),
        };
      },
    );
  }

  /* ───────────────────────────── operaciones ───────────────────────────── */

  operaciones(q: OperacionesVinculadasQuery) {
    const corte = corteDe(q.ejercicio);
    return leer64(this.dbs, async (tx, companyId) => {
      const todas = (
        await leerOperaciones(tx, companyId, `${q.ejercicio}-01-01`, corte)
      ).filter(
        (o) =>
          (!q.parteId || o.parteId === q.parteId) &&
          (!q.tipo || o.tipo === q.tipo),
      );
      return {
        ejercicio: q.ejercicio,
        corte,
        total: todas.length,
        operaciones: todas.slice(q.desplazamiento, q.desplazamiento + q.limite),
      };
    });
  }

  crearOperacion(d: CrearOperacionVinculadaInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'related_party_operation',
        ruta: 'operaciones',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.parteEn(tx, companyId, d.parteId, d.fecha);
        const [o] = await tx
          .insert(operaciones)
          .values({
            companyId,
            createdBy: userId,
            source: 'manual',
            kind: d.tipo,
            description: d.descripcion,
            partyId: d.parteId,
            operationDate: d.fecha,
            direction: d.sentido,
            amountCents: BigInt(d.importeCentimos),
          })
          .returning();
        return { respuesta: dtoOperacion(o), entidadId: o.id };
      },
    );
  }

  anularOperacion(
    id: string,
    d: MotivoVinculadasInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la operación');
    return this.escribir(
      {
        entidad: 'related_party_operation',
        ruta: `operaciones/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const [o] = await tx
          .select()
          .from(operaciones)
          .where(
            and(
              eq(operaciones.companyId, companyId),
              eq(operaciones.id, id),
              eq(operaciones.source, 'manual'),
            ),
          )
          .for('no key update');
        if (!o)
          throw noEncontrado(
            'RELATED_OPERATION_NOT_FOUND',
            'Operación no encontrada',
          );
        if (o.version !== version) throw conflictoVersion(o.version);
        const nueva = await cambiarEstado(
          tx,
          operaciones,
          'related_party_operation',
          id,
          o.status as EstadoOperacionVinculada,
          'anulada',
          { statusReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoOperacion(nueva),
          entidadId: id,
          anterior: dtoOperacion(o),
        };
      },
    );
  }

  /** Corrige el tipo de una factura o de un asiento, o lo excluye. */
  clasificar(
    d: ClasificarOperacionVinculadaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = versionOpcional(ifMatch, 'la clasificación');
    return this.escribir(
      {
        entidad: 'related_party_operation',
        ruta: 'operaciones/clasificacion',
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await this.exigirOrigen(tx, companyId, d);
        const [previa] = await tx
          .select()
          .from(operaciones)
          .where(
            and(
              eq(operaciones.companyId, companyId),
              eq(operaciones.source, d.origen),
              eq(operaciones.sourceId, d.origenId),
            ),
          )
          .for('no key update');
        if (!previa) {
          const [o] = await tx
            .insert(operaciones)
            .values({
              companyId,
              createdBy: userId,
              source: d.origen,
              sourceId: d.origenId,
              kind: d.tipo,
              description: d.motivo,
            })
            .returning();
          return { respuesta: dtoOperacion(o), entidadId: o.id };
        }
        exigirIfMatchPositivo(ifMatch, 'la clasificación');
        if (previa.version !== version) throw conflictoVersion(previa.version);
        const [o] = await tx
          .update(operaciones)
          .set({
            kind: d.tipo,
            description: d.motivo,
            version: previa.version + 1,
          })
          .where(
            and(
              eq(operaciones.companyId, companyId),
              eq(operaciones.id, previa.id),
            ),
          )
          .returning();
        return {
          respuesta: dtoOperacion(o),
          entidadId: o.id,
          anterior: dtoOperacion(previa),
        };
      },
    );
  }

  /** La factura es de una parte vinculada o el asiento toca una cuenta marcada. */
  private async exigirOrigen(
    tx: Tx,
    companyId: string,
    d: ClasificarOperacionVinculadaInput,
  ) {
    const [origen] =
      d.origen === 'factura'
        ? await tx
            .select({ id: invoices.id })
            .from(invoices)
            .innerJoin(
              partes,
              and(
                eq(partes.companyId, invoices.companyId),
                eq(partes.contactId, invoices.contactId),
              ),
            )
            .where(
              and(
                eq(invoices.companyId, companyId),
                eq(invoices.id, d.origenId),
                isNull(invoices.deletedAt),
              ),
            )
            .limit(1)
        : await tx
            .select({ id: journalEntryLines.entryId })
            .from(journalEntryLines)
            .innerJoin(
              cuentas,
              and(
                eq(cuentas.companyId, journalEntryLines.companyId),
                eq(cuentas.accountId, journalEntryLines.accountId),
                isNull(cuentas.removedAt),
              ),
            )
            .where(
              and(
                eq(journalEntryLines.companyId, companyId),
                eq(journalEntryLines.entryId, d.origenId),
              ),
            )
            .limit(1);
    if (!origen)
      throw noEncontrado(
        'RELATED_OPERATION_NOT_FOUND',
        'No hay una operación vinculada con ese origen',
      );
  }

  /* ───────────────────────────── resumen y límites ───────────────────────────── */

  resumen(ejercicio: number) {
    const corte = corteDe(ejercicio);
    return leer64(this.dbs, (tx, companyId) =>
      leerResumen(tx, companyId, ejercicio, corte),
    );
  }

  async alertas(ejercicio: number) {
    const { corte, avisos } = await this.resumen(ejercicio);
    return { ejercicio, corte, alertas: avisos };
  }

  limites(ejercicio: number) {
    return leer64(this.dbs, async (tx, companyId) => ({
      ejercicio,
      limites: await leerLimites(tx, companyId, ejercicio),
    }));
  }

  fijarLimite(d: FijarLimiteVinculadasInput, ifMatch?: string, clave?: string) {
    const version = versionOpcional(ifMatch, 'el límite');
    return this.escribir(
      {
        entidad: 'related_party_limit',
        ruta: 'limites',
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [previo] = await tx
          .select()
          .from(limites)
          .where(
            and(
              eq(limites.companyId, companyId),
              eq(limites.year, d.ejercicio),
              eq(limites.purpose, d.finalidad),
              eq(limites.scope, d.ambito),
            ),
          )
          .for('no key update');
        const valores = {
          limitCents: BigInt(d.limiteCentimos),
          legalBasis: d.baseLegal,
        };
        if (!previo) {
          const [l] = await tx
            .insert(limites)
            .values({
              ...valores,
              companyId,
              createdBy: userId,
              year: d.ejercicio,
              purpose: d.finalidad,
              scope: d.ambito,
            })
            .returning();
          return { respuesta: dtoLimite(l), entidadId: l.id };
        }
        exigirIfMatchPositivo(ifMatch, 'el límite');
        if (previo.version !== version) throw conflictoVersion(previo.version);
        const [l] = await tx
          .update(limites)
          .set({ ...valores, version: previo.version + 1 })
          .where(
            and(eq(limites.companyId, companyId), eq(limites.id, previo.id)),
          )
          .returning();
        return {
          respuesta: dtoLimite(l),
          entidadId: l.id,
          anterior: dtoLimite(previo),
        };
      },
    );
  }

  /* ───────────────────────────── expedientes ───────────────────────────── */

  expedientes(ejercicio: number) {
    return leer64(this.dbs, async (tx, companyId) => ({
      ejercicio,
      expedientes: (
        await tx
          .select()
          .from(expedientes)
          .where(
            and(
              eq(expedientes.companyId, companyId),
              eq(expedientes.year, ejercicio),
            ),
          )
          .orderBy(asc(expedientes.createdAt), asc(expedientes.id))
      ).map(dtoExpediente),
    }));
  }

  crearExpediente(d: CrearExpedienteValorInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'transfer_pricing_file',
        ruta: 'expedientes',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const p = await buscarParte(tx, companyId, d.parteId);
        if (
          p.validFrom > `${d.ejercicio}-12-31` ||
          (p.validTo !== null && p.validTo < `${d.ejercicio}-01-01`)
        )
          throw noValido(
            'RELATED_PARTY_NOT_IN_FORCE',
            `No era parte vinculada en ${d.ejercicio}`,
          );
        const [e] = await tx
          .insert(expedientes)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            partyId: d.parteId,
            kind: d.tipo,
            method: d.metodo,
            comparables: d.comparables,
            conclusion: d.conclusion,
            documentId: d.documentoId,
            documentHash: await exigirDocumento(tx, companyId, d.documentoId),
          })
          .returning();
        return { respuesta: dtoExpediente(e), entidadId: e.id };
      },
    );
  }

  /** Lo aprueba otra persona; el aprobado anterior queda sustituido. */
  decidirExpediente(
    id: string,
    d: DecidirExpedienteValorInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el expediente');
    return this.escribir(
      {
        entidad: 'transfer_pricing_file',
        ruta: `expedientes/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [e] = await tx
          .select()
          .from(expedientes)
          .where(
            and(eq(expedientes.companyId, companyId), eq(expedientes.id, id)),
          )
          .for('no key update');
        if (!e)
          throw noEncontrado(
            'TRANSFER_FILE_NOT_FOUND',
            'Expediente no encontrado',
          );
        if (e.version !== version) throw conflictoVersion(e.version);
        if (d.estado === 'aprobado' && e.createdBy === userId)
          throw sodConflicto('Quien prepara el expediente no puede aprobarlo');
        if (d.estado === 'aprobado' && e.status === 'borrador') {
          const [vigente] = await tx
            .select()
            .from(expedientes)
            .where(
              and(
                eq(expedientes.companyId, companyId),
                eq(expedientes.year, e.year),
                eq(expedientes.partyId, e.partyId),
                eq(expedientes.kind, e.kind),
                eq(expedientes.status, 'aprobado'),
              ),
            )
            .for('no key update');
          if (vigente) {
            const sustituido = await cambiarEstado(
              tx,
              expedientes,
              'transfer_pricing_file',
              vigente.id,
              'aprobado',
              'sustituido',
            );
            await this.audit.registrar(tx, {
              entityType: 'transfer_pricing_file',
              entityId: vigente.id,
              action: 'update',
              oldData: { estado: vigente.status, version: vigente.version },
              newData: {
                estado: sustituido.status,
                version: sustituido.version,
              },
              meta: { fase: 60, sustituidoPor: id },
            });
          }
        }
        const nuevo = await cambiarEstado(
          tx,
          expedientes,
          'transfer_pricing_file',
          id,
          e.status as EstadoExpedienteValor,
          d.estado,
          {
            statusReason: d.motivo ?? null,
            reviewedBy: userId,
            reviewedAt: new Date(),
          },
          version,
        );
        return {
          respuesta: dtoExpediente(nuevo),
          entidadId: id,
          anterior: dtoExpediente(e),
        };
      },
    );
  }

  /* ───────────────────────────── socio único ───────────────────────────── */

  /** Contratos del socio único y, del calendario societario, sus decisiones. */
  libroContratos() {
    return leer64(this.dbs, async (tx, companyId) => ({
      contratos: (
        await tx
          .select()
          .from(contratos)
          .where(eq(contratos.companyId, companyId))
          .orderBy(
            asc(contratos.bookNumber),
            asc(contratos.contractDate),
            asc(contratos.id),
          )
      ).map(dtoContrato),
      decisiones: await tx
        .select({
          id: obligaciones.id,
          ejercicio: obligaciones.year,
          descripcion: obligaciones.description,
          vencimiento: obligaciones.dueDate,
          estado: obligaciones.status,
          fecha: obligaciones.fulfilledDate,
          documentoId: obligaciones.evidenceDocumentId,
          referencia: obligaciones.evidenceReference,
        })
        .from(obligaciones)
        .where(
          and(
            eq(obligaciones.companyId, companyId),
            eq(obligaciones.kind, 'decision_socio_unico'),
          ),
        )
        .orderBy(asc(obligaciones.dueDate), asc(obligaciones.id)),
    }));
  }

  crearContrato(d: CrearContratoSocioInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'sole_shareholder_contract',
        ruta: 'libro-contratos',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const p = await this.parteEn(tx, companyId, d.parteId, d.fecha);
        if (p.kind !== 'socio_unico')
          throw noValido(
            'NOT_SOLE_SHAREHOLDER',
            'El libro registro es solo de contratos con el socio único',
          );
        const [c] = await tx
          .insert(contratos)
          .values({
            companyId,
            createdBy: userId,
            partyId: p.id,
            contractDate: d.fecha,
            subject: d.objeto,
            terms: d.condiciones,
            amountCents:
              d.importeCentimos === undefined
                ? null
                : BigInt(d.importeCentimos),
            documentId: d.documentoId,
            documentHash: await exigirDocumento(tx, companyId, d.documentoId),
          })
          .returning();
        return { respuesta: dtoContrato(c), entidadId: c.id };
      },
    );
  }

  /** Inscribir da número de libro; anular conserva el número y su motivo. */
  decidirContrato(
    id: string,
    d: DecidirContratoSocioInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el contrato');
    return this.escribir(
      {
        entidad: 'sole_shareholder_contract',
        ruta: `libro-contratos/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [c] = await tx
          .select()
          .from(contratos)
          .where(and(eq(contratos.companyId, companyId), eq(contratos.id, id)))
          .for('no key update');
        if (!c)
          throw noEncontrado(
            'SHAREHOLDER_CONTRACT_NOT_FOUND',
            'Contrato no encontrado',
          );
        if (c.version !== version) throw conflictoVersion(c.version);
        const extra: Partial<typeof contratos.$inferInsert> =
          d.estado === 'anulado'
            ? { statusReason: d.motivo! }
            : c.status === 'pendiente'
              ? await this.inscripcion(tx, c, d.fecha!, userId)
              : {};
        const nuevo = await cambiarEstado(
          tx,
          contratos,
          'sole_shareholder_contract',
          id,
          c.status as EstadoContratoSocio,
          d.estado,
          extra,
          version,
        );
        return {
          respuesta: dtoContrato(nuevo),
          entidadId: id,
          anterior: dtoContrato(c),
        };
      },
    );
  }

  private async inscripcion(
    tx: Tx,
    c: typeof contratos.$inferSelect,
    fecha: string,
    userId: string,
  ) {
    const [ultimo] = await tx
      .select({ numero: contratos.bookNumber, fecha: contratos.registeredDate })
      .from(contratos)
      .where(
        and(
          eq(contratos.companyId, c.companyId),
          isNotNull(contratos.bookNumber),
        ),
      )
      .orderBy(desc(contratos.bookNumber))
      .limit(1);
    const minima =
      ultimo?.fecha && ultimo.fecha > c.contractDate
        ? ultimo.fecha
        : c.contractDate;
    if (fecha < minima || fecha > hoyMadrid())
      throw noValido(
        'RELATED_DATE_INVALID',
        `El libro sigue el orden de inscripción: la fecha debe estar entre ${minima} y hoy`,
      );
    return {
      bookNumber: (ultimo?.numero ?? 0) + 1,
      registeredDate: fecha,
      registeredBy: userId,
    };
  }
}
