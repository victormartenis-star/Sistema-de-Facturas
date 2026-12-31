import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import {
  businessDependencies as dependencias,
  contacts,
  insuranceClaims as siniestros,
  insuranceCoverages as coberturas,
  insurancePolicies as polizas,
  projectInsuranceRequirements as requisitos,
  projects,
  riskEvents as eventos,
  riskReports as informes,
  risks as riesgos,
  users,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE72 as E,
  alertasRiesgos,
  jsonCanonico,
  periodificarPoliza,
  hoyMadrid,
  type ActualizarDependenciaInput,
  type AuditEntityType,
  type CoberturaSeguroInput,
  type DependenciaInput,
  type EstadoSiniestro,
  type InformeRiesgosInput,
  type MotivoRiesgoInput,
  type RequisitoSeguroInput,
  type SeguimientoSiniestroInput,
  type SiniestroInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import { conflicto, noEncontrado, noValido, sha256 } from '../fase64/comun';
import { escribir67 } from '../fase67/comun';
import { evaluarObra, leerCoberturas } from './cobertura';
import {
  agrupar,
  exigirEmpresa72,
  exigirNoFutura72,
  exigirResponsable,
  leer72,
} from './comun';
import { leerRiesgos } from './lectura';

const dtoCobertura = (c: typeof coberturas.$inferSelect) => ({
  id: c.id,
  polizaId: c.policyId,
  tipo: c.kind,
  obraId: c.projectId,
  sumaCentimos: c.insuredCents,
  franquiciaCentimos: c.deductibleCents,
  estado: c.status,
  fechaBaja: c.closedOn,
  motivoBaja: c.closeReason,
  version: c.version,
});
const dtoRequisito = (r: typeof requisitos.$inferSelect) => ({
  id: r.id,
  obraId: r.projectId,
  tipo: r.kind,
  minimoCentimos: r.minimumCents,
  origen: r.source,
  estado: r.status,
  fechaBaja: r.closedOn,
  motivoBaja: r.closeReason,
  version: r.version,
});
const dtoSiniestro = (s: typeof siniestros.$inferSelect) => ({
  id: s.id,
  coberturaId: s.coverageId,
  obraId: s.projectId,
  referencia: s.reference,
  fechaSiniestro: s.occurredOn,
  fechaParte: s.reportedOn,
  descripcion: s.description,
  reclamadoCentimos: s.claimedCents,
  indemnizacionCentimos: s.indemnityCents,
  estado: s.status,
  ultimaNota: s.lastNote,
  fechaCierre: s.closedOn,
  version: s.version,
});
const dtoDependencia = (d: typeof dependencias.$inferSelect) => ({
  id: d.id,
  tipo: d.kind,
  nombre: d.name,
  proveedorId: d.contactId,
  criticidad: d.criticality,
  plan: d.plan,
  responsableId: d.ownerId,
  fechaRevision: d.reviewDate,
  estado: d.status,
  fechaBaja: d.closedOn,
  motivoBaja: d.closeReason,
  version: d.version,
});
const dtoInforme = (i: typeof informes.$inferSelect) => ({
  id: i.id,
  ejercicio: i.year,
  trimestre: i.quarter,
  edicion: i.sequence,
  emitidoEl: i.issuedOn,
  emitidoPor: i.createdBy,
  comentarios: i.comments,
  huella: i.dataHash,
});

@Injectable()
export class SegurosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /* ─────────────────────────── lectura ─────────────────────────── */

  /** Inventario: pólizas de la Fase 56 con lo que cubren y sus siniestros. */
  listar(fecha = hoyMadrid()) {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      return { fecha, polizas: await this.polizas(tx, companyId, fecha) };
    });
  }

  private async polizas(tx: Tx, companyId: string, fecha: string) {
    const filas = await tx
      .select({ p: polizas, aseguradora: contacts.legalName })
      .from(polizas)
      .innerJoin(
        contacts,
        and(
          eq(contacts.companyId, polizas.companyId),
          eq(contacts.id, polizas.contactId),
        ),
      )
      .where(eq(polizas.companyId, companyId))
      .orderBy(desc(polizas.endDate), polizas.policyNumber);
    const cs = agrupar(
      await tx
        .select()
        .from(coberturas)
        .where(eq(coberturas.companyId, companyId))
        .orderBy(coberturas.kind, coberturas.createdAt),
      (c) => c.policyId,
    );
    const ss = agrupar(
      await tx
        .select()
        .from(siniestros)
        .where(eq(siniestros.companyId, companyId))
        .orderBy(desc(siniestros.occurredOn), siniestros.reference),
      (s) => s.coverageId,
    );
    return filas.map(({ p, aseguradora }) => {
      const suyas = cs.get(p.id) ?? [];
      return {
        id: p.id,
        numero: p.policyNumber,
        descripcion: p.description,
        aseguradora,
        estado: p.status,
        desde: p.startDate,
        hasta: p.endDate,
        enVigor:
          p.status === 'activa' && p.startDate <= fecha && fecha <= p.endDate,
        primaCentimos: p.premiumCents,
        /** Prima que aún no se ha consumido, como la periodifica el cierre. */
        primaPendienteCentimos:
          p.status === 'activa'
            ? periodificarPoliza({
                primaCentimos: p.premiumCents,
                desde: p.startDate,
                hasta: p.endDate,
                corte: fecha,
              })
            : 0n,
        coberturas: suyas.map(dtoCobertura),
        siniestros: suyas.flatMap((c) => ss.get(c.id) ?? []).map(dtoSiniestro),
      };
    });
  }

  /** Lo que exige el contrato de una obra y lo que hay contratado. */
  async obra(obraId: string, fecha = hoyMadrid()) {
    await exigirObraAccesible(this.dbs, obraId);
    return leer72(this.dbs, async (tx, companyId) => {
      const datos = await leerCoberturas(tx, companyId, [obraId], fecha);
      return {
        obraId,
        fecha,
        ...evaluarObra(datos, obraId, fecha),
        requisitos: datos.exigidos.map(dtoRequisito),
        coberturas: datos.contratadas,
      };
    });
  }

  alertas(fecha = hoyMadrid()) {
    return leer72(this.dbs, (tx, companyId, obras) =>
      this.calcularAlertas(tx, companyId, fecha, obras),
    );
  }

  private async calcularAlertas(
    tx: Tx,
    companyId: string,
    fecha: string,
    obras: string[] | null,
    mapa?: Awaited<ReturnType<typeof leerRiesgos>>,
  ) {
    const rs = (
      mapa ?? (await leerRiesgos(tx, companyId, fecha, { obras }))
    ).filter((r) => r.estado === 'abierto');
    const seguros = await leerCoberturas(tx, companyId, obras, fecha);
    const enCurso = (
      await tx
        .select({ id: projects.id, codigo: projects.code })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, companyId),
            eq(projects.status, 'en_curso'),
            isNull(projects.deletedAt),
          ),
        )
        .orderBy(projects.code)
    ).filter((o) => obras === null || obras.includes(o.id));
    const exigen = new Set(seguros.exigidos.map((r) => r.projectId));
    const vencen =
      obras === null
        ? await tx
            .select({
              id: polizas.id,
              numero: polizas.policyNumber,
              hasta: polizas.endDate,
            })
            .from(polizas)
            .where(
              and(
                eq(polizas.companyId, companyId),
                eq(polizas.status, 'activa'),
                lte(polizas.startDate, fecha),
                gte(polizas.endDate, fecha),
              ),
            )
            .orderBy(polizas.endDate, polizas.policyNumber)
        : [];
    const alertas = alertasRiesgos({
      fecha,
      obras: enCurso.map((o) => ({
        ...o,
        enCurso: true,
        faltan: evaluarObra(seguros, o.id, fecha)
          .detalle.filter((d) => !d.cubierto)
          .map((d) => d.tipo),
      })),
      polizas: vencen,
      controles: rs
        .flatMap((r) => r.controles)
        .filter((c) => c.situacion !== null),
      riesgos: rs.map((r) => ({
        id: r.id,
        codigo: r.codigo,
        residual: r.residual,
        accionesPendientes: r.acciones.filter((a) => a.estado === 'pendiente')
          .length,
      })),
    });
    return {
      fecha,
      alertas: alertas.map((a) => ({
        ...a,
        /** Riesgos del registro que tienen asociada esta alerta. */
        riesgos: rs
          .filter((r) => a.numero !== null && r.alertas.includes(a.numero))
          .map((r) => ({ id: r.id, codigo: r.codigo })),
      })),
      // Lo que la central no puede juzgar por falta de datos.
      riesgosSinEvaluar: rs.filter((r) => r.residual === null).length,
      obrasSinRequisitos: enCurso.filter((o) => !exigen.has(o.id)).length,
    };
  }

  dependencias() {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      return { dependencias: await this.leerDependencias(tx, companyId) };
    });
  }

  private async leerDependencias(tx: Tx, companyId: string) {
    const filas = await tx
      .select({ d: dependencias, responsable: users.fullName })
      .from(dependencias)
      .innerJoin(
        users,
        and(
          eq(users.companyId, dependencias.companyId),
          eq(users.id, dependencias.ownerId),
        ),
      )
      .where(eq(dependencias.companyId, companyId))
      .orderBy(desc(dependencias.criticality), asc(dependencias.name));
    return filas.map(({ d, responsable }) => ({
      ...dtoDependencia(d),
      responsable,
    }));
  }

  /* ─────────────────────────── escritura ─────────────────────────── */

  private escribir<T>(
    o: {
      entidad: AuditEntityType;
      ruta: string;
      cuerpo: unknown;
      clave?: string;
      version?: number;
      metodo?: 'POST' | 'PUT';
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    return escribir67<T>(
      this.dbs,
      this.audit,
      {
        ...o,
        clave: o.clave,
        metodo: o.metodo ?? 'POST',
        cerrojo: 'seguros',
        fase: 72,
      },
      ejecutar,
    );
  }

  /** Clasifica una póliza ya registrada: qué cubre, cuánto y para qué obra. */
  crearCobertura(d: CoberturaSeguroInput, clave?: string) {
    return this.escribir(
      { entidad: 'insurance_coverage', ruta: 'seguros', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        // Siempre la obra antes que la póliza, como al arrancarla: sin interbloqueo.
        if (d.obraId)
          await exigirObraAccesible(this.dbs, d.obraId, { tx, bloquear: true });
        const [p] = await tx
          .select({ status: polizas.status })
          .from(polizas)
          .where(
            and(eq(polizas.companyId, companyId), eq(polizas.id, d.polizaId)),
          )
          .for('no key update');
        if (!p) throw noEncontrado(E.POLIZA, 'Póliza no encontrada');
        if (p.status !== 'activa')
          throw conflicto(E.POLIZA_ANULADA, 'La póliza está anulada');
        const [c] = await tx
          .insert(coberturas)
          .values({
            companyId,
            createdBy: userId,
            policyId: d.polizaId,
            kind: d.tipo,
            projectId: d.obraId ?? null,
            insuredCents: BigInt(d.sumaCentimos),
            deductibleCents: BigInt(d.franquiciaCentimos),
          })
          .returning();
        return { respuesta: dtoCobertura(c!), entidadId: c!.id };
      },
    );
  }

  bajaCobertura(
    id: string,
    d: MotivoRiesgoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la cobertura');
    return this.escribir(
      {
        entidad: 'insurance_coverage',
        ruta: `seguros/coberturas/${id}/baja`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const c = await this.cobertura(tx, companyId, id);
        const n = await cambiarEstado(
          tx,
          coberturas,
          'insurance_coverage',
          id,
          'activa',
          'baja',
          { closedOn: hoyMadrid(), closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoCobertura(n),
          entidadId: id,
          anterior: dtoCobertura(c),
        };
      },
    );
  }

  private async cobertura(tx: Tx, companyId: string, id: string) {
    const [c] = await tx
      .select()
      .from(coberturas)
      .where(and(eq(coberturas.companyId, companyId), eq(coberturas.id, id)))
      .for('no key update');
    if (!c) throw noEncontrado(E.COBERTURA, 'Cobertura no encontrada');
    return c;
  }

  /** La respuesta dice si la obra queda cubierta: puede estar ya en curso. */
  exigir(obraId: string, d: RequisitoSeguroInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'project_insurance_requirement',
        ruta: `obras/${obraId}/seguros`,
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        // La obra bloqueada: no arranca mientras se le añade una exigencia.
        await exigirObraAccesible(this.dbs, obraId, { tx, bloquear: true });
        const [r] = await tx
          .insert(requisitos)
          .values({
            companyId,
            createdBy: userId,
            projectId: obraId,
            kind: d.tipo,
            minimumCents: BigInt(d.minimoCentimos),
            source: d.origen,
          })
          .onConflictDoNothing()
          .returning();
        if (!r)
          throw conflicto(
            E.REQUISITO_DUPLICADO,
            'La obra ya exige ese seguro; da de baja el requisito para cambiarlo',
          );
        const situacion = evaluarObra(
          await leerCoberturas(tx, companyId, [obraId], hoyMadrid()),
          obraId,
          hoyMadrid(),
        );
        return {
          respuesta: { ...dtoRequisito(r), cobertura: situacion },
          entidadId: r.id,
        };
      },
    );
  }

  bajaRequisito(
    obraId: string,
    id: string,
    d: MotivoRiesgoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el requisito');
    return this.escribir(
      {
        entidad: 'project_insurance_requirement',
        ruta: `obras/${obraId}/seguros/${id}/baja`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        await exigirObraAccesible(this.dbs, obraId, { tx, bloquear: true });
        const [r] = await tx
          .select()
          .from(requisitos)
          .where(
            and(
              eq(requisitos.companyId, companyId),
              eq(requisitos.projectId, obraId),
              eq(requisitos.id, id),
            ),
          )
          .for('no key update');
        if (!r) throw noEncontrado(E.REQUISITO, 'Requisito no encontrado');
        const n = await cambiarEstado(
          tx,
          requisitos,
          'project_insurance_requirement',
          id,
          'vigente',
          'baja',
          { closedOn: hoyMadrid(), closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoRequisito(n),
          entidadId: id,
          anterior: dtoRequisito(r),
        };
      },
    );
  }

  abrirSiniestro(d: SiniestroInput, clave?: string) {
    exigirNoFutura72(d.fechaParte);
    return this.escribir(
      {
        entidad: 'insurance_claim',
        ruta: 'seguros/siniestros',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const [previa] = await tx
          .select({ obraId: coberturas.projectId })
          .from(coberturas)
          .where(
            and(
              eq(coberturas.companyId, companyId),
              eq(coberturas.id, d.coberturaId),
            ),
          );
        // La obra de una cobertura no cambia: se bloquea antes que ella.
        const obraId = d.obraId ?? previa?.obraId;
        if (obraId)
          await exigirObraAccesible(this.dbs, obraId, { tx, bloquear: true });
        const c = await this.cobertura(tx, companyId, d.coberturaId);
        const [p] = await tx
          .select()
          .from(polizas)
          .where(
            and(eq(polizas.companyId, companyId), eq(polizas.id, c.policyId)),
          );
        if (p!.status !== 'activa')
          throw conflicto(E.POLIZA_ANULADA, 'La póliza está anulada');
        const fin =
          c.closedOn && c.closedOn < p!.endDate ? c.closedOn : p!.endDate;
        if (d.fechaSiniestro < p!.startDate || d.fechaSiniestro > fin)
          throw noValido(
            E.FECHA,
            `El siniestro no está dentro de la vigencia de la cobertura (${p!.startDate} a ${fin})`,
          );
        if (c.projectId && d.obraId && c.projectId !== d.obraId)
          throw noValido(E.DATOS, 'La cobertura es de otra obra');
        const [s] = await tx
          .insert(siniestros)
          .values({
            companyId,
            createdBy: userId,
            coverageId: c.id,
            projectId: obraId ?? null,
            reference: d.referencia,
            occurredOn: d.fechaSiniestro,
            reportedOn: d.fechaParte,
            description: d.descripcion,
            claimedCents: BigInt(d.reclamadoCentimos),
          })
          .onConflictDoNothing()
          .returning();
        if (!s)
          throw conflicto(
            E.SINIESTRO_DUPLICADO,
            `Ya hay un siniestro con la referencia ${d.referencia}`,
          );
        return { respuesta: dtoSiniestro(s), entidadId: s.id };
      },
    );
  }

  seguirSiniestro(
    id: string,
    d: SeguimientoSiniestroInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el siniestro');
    return this.escribir(
      {
        entidad: 'insurance_claim',
        ruta: `seguros/siniestros/${id}/seguimiento`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const [s] = await tx
          .select()
          .from(siniestros)
          .where(
            and(eq(siniestros.companyId, companyId), eq(siniestros.id, id)),
          )
          .for('no key update');
        if (!s) throw noEncontrado(E.SINIESTRO, 'Siniestro no encontrado');
        if (s.version !== version) throw conflictoVersion(s.version);
        const indemnizacion =
          d.indemnizacionCentimos === undefined
            ? null
            : BigInt(d.indemnizacionCentimos);
        if (indemnizacion !== null && indemnizacion > s.claimedCents)
          throw noValido(
            E.DATOS,
            'La indemnización no puede superar lo reclamado',
          );
        // Otra nota sin salir de «en trámite» no es un cambio de estado.
        const n =
          s.status === 'en_tramite' && d.estado === 'en_tramite'
            ? (
                await tx
                  .update(siniestros)
                  .set({ lastNote: d.nota, version: version + 1 })
                  .where(
                    and(
                      eq(siniestros.companyId, companyId),
                      eq(siniestros.id, id),
                    ),
                  )
                  .returning()
              )[0]!
            : await cambiarEstado(
                tx,
                siniestros,
                'insurance_claim',
                id,
                s.status as EstadoSiniestro,
                d.estado,
                {
                  lastNote: d.nota,
                  indemnityCents: indemnizacion,
                  closedOn: d.estado === 'en_tramite' ? null : hoyMadrid(),
                },
                version,
              );
        return {
          respuesta: dtoSiniestro(n),
          entidadId: id,
          anterior: dtoSiniestro(s),
        };
      },
    );
  }

  /* ─────────────────────────── continuidad ─────────────────────────── */

  crearDependencia(d: DependenciaInput, clave?: string) {
    return this.escribir(
      { entidad: 'business_dependency', ruta: 'continuidad', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        await exigirResponsable(tx, companyId, d.responsableId);
        if (d.proveedorId) {
          const [c] = await tx
            .select({ id: contacts.id })
            .from(contacts)
            .where(
              and(
                eq(contacts.companyId, companyId),
                eq(contacts.id, d.proveedorId),
                isNull(contacts.deletedAt),
              ),
            );
          if (!c)
            throw noEncontrado('CONTACT_NOT_FOUND', 'Tercero no encontrado');
        }
        const [n] = await tx
          .insert(dependencias)
          .values({
            companyId,
            createdBy: userId,
            kind: d.tipo,
            name: d.nombre,
            contactId: d.proveedorId ?? null,
            criticality: d.criticidad,
            plan: d.plan,
            ownerId: d.responsableId,
            reviewDate: d.fechaRevision,
          })
          .onConflictDoNothing()
          .returning();
        if (!n)
          throw conflicto(
            E.DEPENDENCIA_DUPLICADA,
            `Ya hay una dependencia activa «${d.nombre}»`,
          );
        return { respuesta: dtoDependencia(n), entidadId: n.id };
      },
    );
  }

  private async dependencia(
    tx: Tx,
    companyId: string,
    id: string,
    version: number,
  ) {
    const [d] = await tx
      .select()
      .from(dependencias)
      .where(
        and(eq(dependencias.companyId, companyId), eq(dependencias.id, id)),
      )
      .for('no key update');
    if (!d) throw noEncontrado(E.DEPENDENCIA, 'Dependencia no encontrada');
    if (d.version !== version) throw conflictoVersion(d.version);
    return d;
  }

  actualizarDependencia(
    id: string,
    d: ActualizarDependenciaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la dependencia');
    return this.escribir(
      {
        entidad: 'business_dependency',
        ruta: `continuidad/${id}`,
        cuerpo: d,
        clave,
        version,
        metodo: 'PUT',
      },
      async (tx, companyId) => {
        const antes = await this.dependencia(tx, companyId, id, version);
        if (antes.status !== 'activa')
          throw conflicto(E.DEPENDENCIA, 'La dependencia está dada de baja');
        await exigirResponsable(tx, companyId, d.responsableId);
        const [n] = await tx
          .update(dependencias)
          .set({
            criticality: d.criticidad,
            plan: d.plan,
            ownerId: d.responsableId,
            reviewDate: d.fechaRevision,
            version: version + 1,
          })
          .where(
            and(eq(dependencias.companyId, companyId), eq(dependencias.id, id)),
          )
          .returning();
        return {
          respuesta: dtoDependencia(n!),
          entidadId: id,
          anterior: dtoDependencia(antes),
        };
      },
    );
  }

  bajaDependencia(
    id: string,
    d: MotivoRiesgoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la dependencia');
    return this.escribir(
      {
        entidad: 'business_dependency',
        ruta: `continuidad/${id}/baja`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const antes = await this.dependencia(tx, companyId, id, version);
        const n = await cambiarEstado(
          tx,
          dependencias,
          'business_dependency',
          id,
          'activa',
          'baja',
          { closedOn: hoyMadrid(), closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoDependencia(n),
          entidadId: id,
          anterior: dtoDependencia(antes),
        };
      },
    );
  }

  /* ─────────────────────── informe trimestral ─────────────────────── */

  informes() {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      const filas = await tx
        .select()
        .from(informes)
        .where(eq(informes.companyId, companyId))
        .orderBy(
          desc(informes.year),
          desc(informes.quarter),
          desc(informes.sequence),
        );
      return { informes: filas.map(dtoInforme) };
    });
  }

  informe(id: string) {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      const [i] = await tx
        .select()
        .from(informes)
        .where(and(eq(informes.companyId, companyId), eq(informes.id, id)));
      if (!i) throw noEncontrado(E.INFORME, 'Informe no encontrado');
      return {
        ...dtoInforme(i),
        integro: sha256(jsonCanonico(i.data)) === i.dataHash,
        datos: i.data as Record<string, unknown>,
      };
    });
  }

  /**
   * Foto del registro el día que se emite, con lo ocurrido en el trimestre.
   * Emitirlo otra vez crea otra edición; la anterior no cambia.
   */
  emitirInforme(d: InformeRiesgosInput, clave?: string) {
    const mes = d.trimestre * 3;
    const desde = `${d.ejercicio}-${String(mes - 2).padStart(2, '0')}-01`;
    const hasta = new Date(Date.UTC(d.ejercicio, mes, 0))
      .toISOString()
      .slice(0, 10);
    exigirNoFutura72(desde);
    return this.escribir(
      { entidad: 'risk_report', ruta: 'riesgos/informes', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        // También el cerrojo de los riesgos: el informe es una sola foto.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`fase72:${companyId}:riesgos`}))`,
        );
        const hoy = hoyMadrid();
        const mapa = await leerRiesgos(tx, companyId, hoy, { obras: null });
        const central = await this.calcularAlertas(
          tx,
          companyId,
          hoy,
          null,
          mapa,
        );
        const ocurridos = await tx
          .select({ e: eventos, codigo: riesgos.code })
          .from(eventos)
          .innerJoin(
            riesgos,
            and(
              eq(riesgos.companyId, eventos.companyId),
              eq(riesgos.id, eventos.riskId),
            ),
          )
          .where(
            and(
              eq(eventos.companyId, companyId),
              gte(eventos.occurredOn, desde),
              lte(eventos.occurredOn, hasta),
            ),
          )
          .orderBy(eventos.occurredOn, eventos.id);
        const abiertos = mapa.filter((r) => r.estado === 'abierto');
        const datos = dto55({
          periodo: { desde, hasta },
          situacionA: hoy,
          resumen: {
            abiertos: abiertos.length,
            porNivel: Object.fromEntries(
              ['critico', 'alto', 'medio', 'bajo'].map((n) => [
                n,
                abiertos.filter((r) => r.nivel === n).length,
              ]),
            ),
            sinEvaluar: central.riesgosSinEvaluar,
            accionesVencidas: abiertos
              .flatMap((r) => r.acciones)
              .filter((a) => a.estado === 'pendiente' && a.fechaLimite < hoy)
              .length,
            impactoMaterializadoCentimos: ocurridos.reduce(
              (t, o) => t + o.e.impactCents,
              0n,
            ),
          },
          riesgos: mapa.filter(
            (r) => r.estado === 'abierto' || (r.fechaCierre ?? '') >= desde,
          ),
          alertas: central.alertas,
          materializaciones: ocurridos.map(({ e, codigo }) => ({
            riesgo: codigo,
            fecha: e.occurredOn,
            alerta: e.alertNumber,
            impactoCentimos: e.impactCents,
            descripcion: e.description,
          })),
          polizas: (await this.polizas(tx, companyId, hoy)).filter(
            (p) =>
              p.enVigor ||
              p.siniestros.some((s) =>
                ['abierto', 'en_tramite'].includes(s.estado),
              ),
          ),
          dependencias: (await this.leerDependencias(tx, companyId)).filter(
            (x) => x.estado === 'activa',
          ),
        });
        const [i] = await tx
          .insert(informes)
          .values({
            companyId,
            createdBy: userId,
            year: d.ejercicio,
            quarter: d.trimestre,
            // El cerrojo de la fase evita dos ediciones con el mismo número.
            sequence: sql`(select coalesce(max(r.sequence), 0) + 1 from risk_reports r
              where r.company_id = ${companyId} and r.year = ${d.ejercicio} and r.quarter = ${d.trimestre})`,
            issuedOn: hoy,
            comments: d.comentarios ?? null,
            data: datos,
            dataHash: sha256(jsonCanonico(datos)),
          })
          .returning();
        return { respuesta: dtoInforme(i!), entidadId: i!.id };
      },
    );
  }
}
