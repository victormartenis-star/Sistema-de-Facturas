import { Injectable } from '@nestjs/common';
import { and, eq, gte, lte, ne, sql } from 'drizzle-orm';
import {
  frameworkAgreements,
  priceBankIndices,
  priceBankItems,
  procurementExceptions,
  procurementKpisMonthly,
  supplierEvaluations,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE66,
  addDays,
  addMonths,
  dependenciaProveedor,
  jsonCanonico,
  normalizarConcepto,
  puntuacionProveedor,
  hoyMadrid,
  type AcuerdoMarcoInput,
  type AnularPrecioInput,
  type DecidirExcepcionInput,
  type EvaluacionProveedorInput,
  type ExcepcionCompraInput,
  type IndicePrecioInput,
  type PrecioManualInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  conflictoVersion,
  exigirIfMatchPositivo,
  verificarVersion,
} from '../common/version';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sha256,
  sodConflicto,
} from '../fase64/comun';
import { registrarAdjudicacionEnBanco } from './banco';
import {
  ComprasEstrategicasService,
  acuerdoDto,
  acuerdoNoEncontrado,
  evaluacionDto,
  excepcionDto,
  exigirProveedor,
  indiceDto,
  precioDto,
  volumenCompras,
} from './compras-estrategicas.service';
import { escribir66, exigirMesCerrado, versionOpcional } from './comun';
import { cargarLotes } from './lotes';

/** Escrituras de la Fase 66. */
@Injectable()
export class GestionComprasService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly lectura: ComprasEstrategicasService,
  ) {}

  /** POST /compras/banco-precios: un precio que no viene de una adjudicación. */
  precioManual(d: PrecioManualInput, clave: string | undefined) {
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'price_bank_item',
        ruta: 'banco-precios',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'banco',
      },
      async (tx, companyId, userId) => {
        noFutura(d.fecha);
        if (d.proveedorId) await exigirProveedor(tx, companyId, d.proveedorId);
        if (d.projectId)
          await exigirObraAccesible(this.dbs, d.projectId, { tx });
        const [p] = await tx
          .insert(priceBankItems)
          .values({
            companyId,
            createdBy: userId,
            source: 'manual',
            projectId: d.projectId ?? null,
            contactId: d.proveedorId ?? null,
            family: d.familia ?? null,
            zone: d.zona ?? null,
            unit: d.unidad,
            concept: d.concepto,
            conceptKey: normalizarConcepto(d.concepto),
            priceDate: d.fecha,
            unitPriceCents: BigInt(d.precioCentimos),
          })
          .returning();
        return { respuesta: precioDto(p!), entidadId: p!.id };
      },
    );
  }

  /** POST /compras/banco-precios/:id/anular: sale de las referencias, no se borra. */
  anularPrecio(
    id: string,
    d: AnularPrecioInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el precio');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'price_bank_item',
        ruta: `banco-precios/${id}/anular`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'banco',
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(priceBankItems)
          .where(
            and(
              eq(priceBankItems.companyId, companyId),
              eq(priceBankItems.id, id),
            ),
          )
          .for('no key update');
        if (!antes)
          throw noEncontrado(
            'PRICE_BANK_ITEM_NOT_FOUND',
            'Precio no encontrado',
          );
        verificarVersion(antes.version, version);
        if (antes.voidedAt)
          throw conflicto(
            CODIGOS_ERROR_FASE66.PRECIO_ANULADO,
            'El precio ya está anulado',
          );
        const [despues] = await tx
          .update(priceBankItems)
          .set({
            voidedBy: userId,
            voidedAt: new Date(),
            voidReason: d.motivo,
            version: antes.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(priceBankItems.id, id))
          .returning();
        return {
          respuesta: precioDto(despues!),
          entidadId: id,
          anterior: precioDto(antes),
        };
      },
    );
  }

  /**
   * POST /compras/banco-precios/sincronizar: incorpora las adjudicaciones
   * anteriores a la Fase 66 (o las que falten). Repetirlo no duplica.
   */
  sincronizar(clave: string | undefined) {
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'price_bank_item',
        ruta: 'banco-precios/sincronizar',
        metodo: 'POST',
        cuerpo: {},
        clave,
        cerrojo: 'banco',
      },
      async (tx, companyId, userId) => {
        const n = await registrarAdjudicacionEnBanco(
          tx,
          companyId,
          userId,
          'todos',
        );
        return {
          respuesta: { incorporados: n },
          // Un solo evento para el lote; sin altas no hay evento.
          entidadId: n ? companyId : undefined,
          meta: { sincronizacion: true, incorporados: n },
        };
      },
    );
  }

  /** PUT /compras/indices/:serie/:mes. Crear sin If-Match; corregir con él. */
  fijarIndice(
    serie: string,
    periodo: string,
    d: IndicePrecioInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = versionOpcional(ifMatch, 'el índice');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'price_bank_index',
        ruta: `indices/${serie}/${periodo}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `indice:${serie}`,
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(priceBankIndices)
          .where(
            and(
              eq(priceBankIndices.companyId, companyId),
              eq(priceBankIndices.series, serie),
              eq(priceBankIndices.period, periodo),
            ),
          )
          .for('no key update');
        const datos = {
          valueMilli: BigInt(d.valorMilesimas),
          source: d.fuente ?? null,
          updatedBy: userId,
        };
        if (!antes) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nuevo] = await tx
            .insert(priceBankIndices)
            .values({
              ...datos,
              companyId,
              createdBy: userId,
              series: serie,
              period: periodo,
            })
            .returning();
          return { respuesta: indiceDto(nuevo!), entidadId: nuevo!.id };
        }
        if (version === undefined)
          exigirIfMatchPositivo(undefined, 'el índice');
        verificarVersion(antes.version, version);
        const [despues] = await tx
          .update(priceBankIndices)
          .set({ ...datos, version: antes.version + 1, updatedAt: new Date() })
          .where(eq(priceBankIndices.id, antes.id))
          .returning();
        return {
          respuesta: indiceDto(despues!),
          entidadId: antes.id,
          anterior: indiceDto(antes),
        };
      },
    );
  }

  /**
   * POST /compras/proveedores/:id/evaluaciones. Puntuación, resultado y
   * dependencia salen de las reglas; las compras, de las facturas firmes de
   * los doce meses anteriores.
   */
  evaluar(
    contactId: string,
    d: EvaluacionProveedorInput,
    clave: string | undefined,
  ) {
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'supplier_evaluation',
        ruta: `proveedores/${contactId}/evaluaciones`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: `proveedor:${contactId}`,
      },
      async (tx, companyId, userId) => {
        noFutura(d.fecha);
        await exigirProveedor(tx, companyId, contactId);
        if (d.projectId)
          await exigirObraAccesible(this.dbs, d.projectId, { tx });
        const p = puntuacionProveedor(d);
        const compras = await volumenCompras(
          tx,
          companyId,
          contactId,
          addDays(addMonths(d.fecha, -12), 1),
          d.fecha,
        );
        const facturacion =
          d.facturacionProveedorCentimos == null
            ? null
            : BigInt(d.facturacionProveedorCentimos);
        // Una facturación menor que lo que nos ha facturado es un dato erróneo.
        if (facturacion !== null && facturacion < compras)
          throw noValido(
            'VALIDATION_ERROR',
            'La facturación del proveedor no puede ser menor que nuestras compras',
          );
        if (facturacion === 0n)
          throw noValido(
            'VALIDATION_ERROR',
            'La facturación del proveedor tiene que ser mayor que cero',
          );
        const [e] = await tx
          .insert(supplierEvaluations)
          .values({
            companyId,
            createdBy: userId,
            contactId,
            projectId: d.projectId ?? null,
            family: d.familia ?? null,
            evaluatedOn: d.fecha,
            quality: d.calidad ?? null,
            deadline: d.plazo ?? null,
            prl: d.prl ?? null,
            incidents: d.incidencias ?? null,
            aftersales: d.postventa ?? null,
            supplierTurnoverCents: facturacion,
            purchasesCents: compras,
            dependencyBp: dependenciaProveedor(compras, facturacion),
            scoreBp: p.puntuacionPb,
            result: p.resultado,
            vetoReason: p.motivoVeto,
            notes: d.notas ?? null,
          })
          .returning();
        return { respuesta: evaluacionDto(e!), entidadId: e!.id };
      },
    );
  }

  /** POST /compras/acuerdos-marco: nace en borrador. */
  crearAcuerdo(d: AcuerdoMarcoInput, clave: string | undefined) {
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'framework_agreement',
        ruta: 'acuerdos-marco',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'acuerdos',
      },
      async (tx, companyId, userId) => {
        await exigirProveedor(tx, companyId, d.proveedorId);
        await this.codigoLibre(tx, companyId, d.codigo);
        const [a] = await tx
          .insert(frameworkAgreements)
          .values({
            ...datosAcuerdo(d),
            companyId,
            createdBy: userId,
            updatedBy: userId,
          })
          .returning();
        return { respuesta: acuerdoDto(a!), entidadId: a!.id };
      },
    );
  }

  /** PUT /compras/acuerdos-marco/:id: solo mientras es borrador. */
  editarAcuerdo(
    id: string,
    d: AcuerdoMarcoInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el acuerdo marco');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'framework_agreement',
        ruta: `acuerdos-marco/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'acuerdos',
      },
      async (tx, companyId, userId) => {
        const antes = await this.acuerdoBloqueado(tx, companyId, id);
        verificarVersion(antes.version, version);
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE66.ACUERDO_NO_EDITABLE,
            'Solo se corrige un acuerdo en borrador',
          );
        await exigirProveedor(tx, companyId, d.proveedorId);
        if (d.codigo !== antes.code)
          await this.codigoLibre(tx, companyId, d.codigo);
        const [despues] = await tx
          .update(frameworkAgreements)
          .set({
            ...datosAcuerdo(d),
            updatedBy: userId,
            version: antes.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(frameworkAgreements.id, id))
          .returning();
        return {
          respuesta: acuerdoDto(despues!),
          entidadId: id,
          anterior: acuerdoDto(antes),
        };
      },
    );
  }

  /**
   * POST /compras/acuerdos-marco/:id/activar. Lo activa alguien de dirección
   * que no lo creó ni lo corrigió, y no puede pisar otro vigente del mismo
   * proveedor (las facturas no dicen de qué familia son: el volumen se
   * contaría dos veces).
   */
  activarAcuerdo(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el acuerdo marco');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'framework_agreement',
        ruta: `acuerdos-marco/${id}/activar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: 'acuerdos',
      },
      async (tx, companyId, userId) => {
        const antes = await this.acuerdoBloqueado(tx, companyId, id);
        verificarVersion(antes.version, version);
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE66.ACUERDO_NO_EDITABLE,
            'El acuerdo ya no está en borrador',
          );
        // Ni quien lo creó ni nadie que lo haya corregido alguna vez.
        const { rows: editores } = await tx.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM audit_log
          WHERE company_id = ${companyId} AND entity_type = 'framework_agreement'
            AND entity_id = ${id} AND user_id = ${userId}`);
        if (
          antes.createdBy === userId ||
          antes.updatedBy === userId ||
          editores[0]!.n > 0
        )
          throw sodConflicto('El acuerdo marco lo activa otra persona');
        const [solapado] = await tx
          .select({ code: frameworkAgreements.code })
          .from(frameworkAgreements)
          .where(
            and(
              eq(frameworkAgreements.companyId, companyId),
              eq(frameworkAgreements.contactId, antes.contactId),
              eq(frameworkAgreements.status, 'vigente'),
              ne(frameworkAgreements.id, id),
              lte(frameworkAgreements.startDate, antes.endDate),
              gte(frameworkAgreements.endDate, antes.startDate),
            ),
          );
        if (solapado)
          throw conflicto(
            CODIGOS_ERROR_FASE66.ACUERDO_SOLAPADO,
            `Se solapa con el acuerdo vigente ${solapado.code}`,
          );
        const despues = await cambiarEstado(
          tx,
          frameworkAgreements,
          'framework_agreement',
          id,
          'borrador',
          'vigente',
          { approvedBy: userId, approvedAt: new Date() },
          version,
        );
        return {
          respuesta: acuerdoDto(despues),
          entidadId: id,
          anterior: acuerdoDto(antes),
        };
      },
    );
  }

  /** POST /compras/acuerdos-marco/:id/cancelar */
  cancelarAcuerdo(
    id: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el acuerdo marco');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'framework_agreement',
        ruta: `acuerdos-marco/${id}/cancelar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: 'acuerdos',
      },
      async (tx, companyId, userId) => {
        const antes = await this.acuerdoBloqueado(tx, companyId, id);
        verificarVersion(antes.version, version);
        if (antes.status === 'cancelado')
          throw conflicto(
            CODIGOS_ERROR_FASE66.ACUERDO_NO_EDITABLE,
            'El acuerdo ya está cancelado',
          );
        const despues = await cambiarEstado(
          tx,
          frameworkAgreements,
          'framework_agreement',
          id,
          antes.status as 'borrador' | 'vigente',
          'cancelado',
          { cancelledBy: userId, cancelledAt: new Date() },
          version,
        );
        return {
          respuesta: acuerdoDto(despues),
          entidadId: id,
          anterior: acuerdoDto(antes),
        };
      },
    );
  }

  /**
   * POST /compras/excepciones. Solo para un lote adjudicado que de verdad
   * incumple lo que se justifica.
   */
  pedirExcepcion(d: ExcepcionCompraInput, clave: string | undefined) {
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'procurement_exception',
        ruta: 'excepciones',
        metodo: 'POST',
        cuerpo: d,
        clave,
        cerrojo: 'excepciones',
      },
      async (tx, companyId, userId) => {
        const [lote] = await cargarLotes(tx, companyId, {
          lote: d.lote,
          id: d.loteId,
        });
        if (!lote)
          throw conflicto(
            CODIGOS_ERROR_FASE66.LOTE_NO_ADJUDICADO,
            'El lote no existe o no está adjudicado',
          );
        const incumple =
          d.tipo === 'pocas_ofertas'
            ? lote.disciplina.numeroOfertas < 3
            : lote.disciplina.noMasBarato;
        if (!incumple)
          throw noValido(
            CODIGOS_ERROR_FASE66.EXCEPCION_INNECESARIA,
            'El lote cumple esa regla: no hace falta excepción',
          );
        const [viva] = await tx
          .select({ id: procurementExceptions.id })
          .from(procurementExceptions)
          .where(
            and(
              eq(procurementExceptions.companyId, companyId),
              eq(procurementExceptions.lotKind, d.lote),
              eq(procurementExceptions.lotId, d.loteId),
              eq(procurementExceptions.kind, d.tipo),
              ne(procurementExceptions.status, 'rechazada'),
            ),
          );
        if (viva)
          throw conflicto(
            CODIGOS_ERROR_FASE66.EXCEPCION_DUPLICADA,
            'Ese lote ya tiene esa excepción pedida o aprobada',
          );
        const [e] = await tx
          .insert(procurementExceptions)
          .values({
            companyId,
            createdBy: userId,
            lotKind: d.lote,
            lotId: d.loteId,
            kind: d.tipo,
            reason: d.motivo,
          })
          .returning();
        return { respuesta: excepcionDto(e!), entidadId: e!.id };
      },
    );
  }

  /** POST /compras/excepciones/:id/decidir: dirección, y no quien la pidió. */
  decidirExcepcion(
    id: string,
    d: DecidirExcepcionInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la excepción');
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'procurement_exception',
        ruta: `excepciones/${id}/decidir`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'excepciones',
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(procurementExceptions)
          .where(
            and(
              eq(procurementExceptions.companyId, companyId),
              eq(procurementExceptions.id, id),
            ),
          )
          .for('no key update');
        if (!antes)
          throw noEncontrado(
            'PROCUREMENT_EXCEPTION_NOT_FOUND',
            'Excepción no encontrada',
          );
        verificarVersion(antes.version, version);
        if (antes.status !== 'pendiente')
          throw conflicto(
            CODIGOS_ERROR_FASE66.EXCEPCION_DECIDIDA,
            'La excepción ya está decidida',
          );
        if (antes.createdBy === userId)
          throw sodConflicto('La excepción la decide otra persona');
        const despues = await cambiarEstado(
          tx,
          procurementExceptions,
          'procurement_exception',
          id,
          'pendiente',
          d.aprobar ? 'aprobada' : 'rechazada',
          { decidedBy: userId, decidedAt: new Date(), decisionNote: d.nota },
          version,
        );
        return {
          respuesta: excepcionDto(despues),
          entidadId: id,
          anterior: excepcionDto(antes),
        };
      },
    );
  }

  /** POST /compras/indicadores/:mes/cerrar: congela el cuadro de un mes pasado. */
  cerrarIndicadores(periodo: string, clave: string | undefined) {
    exigirMesCerrado(periodo);
    return escribir66(
      this.dbs,
      this.audit,
      {
        entidad: 'procurement_kpis_monthly',
        ruta: `indicadores/${periodo}/cerrar`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        cerrojo: 'indicadores',
        // Una sola foto de facturas, acuerdos, evaluaciones y lotes.
        aislamiento: 'repeatable read',
      },
      async (tx, companyId, userId) => {
        const [ya] = await tx
          .select({ id: procurementKpisMonthly.id })
          .from(procurementKpisMonthly)
          .where(
            and(
              eq(procurementKpisMonthly.companyId, companyId),
              eq(procurementKpisMonthly.period, periodo),
            ),
          );
        if (ya)
          throw conflicto(
            CODIGOS_ERROR_FASE66.INDICADORES_CERRADOS,
            `El cuadro de compras de ${periodo} ya está cerrado`,
          );
        // Nadie decide excepciones mientras se congela el mes.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`compras:${companyId}:excepciones`}))`,
        );
        const resumen = dto55(
          await this.lectura.calcularIndicadores(tx, periodo),
        );
        const huella = sha256(jsonCanonico(resumen));
        const [k] = await tx
          .insert(procurementKpisMonthly)
          .values({
            companyId,
            createdBy: userId,
            period: periodo,
            summary: resumen,
            fingerprint: huella,
          })
          .returning();
        return {
          respuesta: { ...resumen, cerrado: true, huella },
          entidadId: k!.id,
        };
      },
    );
  }

  private async acuerdoBloqueado(tx: Tx, companyId: string, id: string) {
    const [a] = await tx
      .select()
      .from(frameworkAgreements)
      .where(
        and(
          eq(frameworkAgreements.companyId, companyId),
          eq(frameworkAgreements.id, id),
        ),
      )
      .for('no key update');
    if (!a) throw acuerdoNoEncontrado();
    return a;
  }

  private async codigoLibre(tx: Tx, companyId: string, codigo: string) {
    const [otro] = await tx
      .select({ id: frameworkAgreements.id })
      .from(frameworkAgreements)
      .where(
        and(
          eq(frameworkAgreements.companyId, companyId),
          eq(frameworkAgreements.code, codigo),
        ),
      );
    if (otro)
      throw conflicto(
        'FRAMEWORK_AGREEMENT_CODE_TAKEN',
        `Ya hay un acuerdo marco con el código ${codigo}`,
      );
  }
}

function datosAcuerdo(d: AcuerdoMarcoInput) {
  return {
    code: d.codigo,
    contactId: d.proveedorId,
    family: d.familia,
    startDate: d.desde,
    endDate: d.hasta,
    paymentDays: d.plazoPagoDias,
    rappelTiers: d.tramos,
    notes: d.notas ?? null,
  };
}

function noFutura(fecha: string) {
  if (fecha > hoyMadrid())
    throw noValido('VALIDATION_ERROR', 'La fecha no puede ser futura');
}
