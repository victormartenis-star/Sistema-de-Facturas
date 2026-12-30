import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  controlTests as pruebas,
  internalControls as controles,
  riskActions as acciones,
  riskAssessments as evaluaciones,
  riskEvents as eventos,
  risks as riesgos,
  users,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE72 as E,
  RIESGOS_INFORME,
  ROLES_INTERNOS,
  riesgoInherente,
  riesgoResidual,
  hoyMadrid,
  type AccionRiesgoInput,
  type ActualizarControlInput,
  type ActualizarRiesgoInput,
  type AuditEntityType,
  type CerrarAccionInput,
  type ControlInput,
  type EvaluacionRiesgoInput,
  type MaterializacionInput,
  type MotivoRiesgoInput,
  type PlantillaRiesgosInput,
  type PruebaControlInput,
  type RiesgoInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { exigirObraAccesible } from '../common/acceso-obra';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import {
  conflicto,
  exigirDocumento,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';
import { GrcService } from '../grc/grc.service';
import {
  exigirEmpresa72,
  exigirNoFutura72,
  exigirResponsable,
  leer72,
} from './comun';
import {
  dtoAccion,
  dtoControl,
  dtoEvaluacion,
  dtoRiesgo,
  leerControles,
  leerRiesgos,
  mitigan,
} from './lectura';

const dtoEvento = (e: typeof eventos.$inferSelect) => ({
  id: e.id,
  riesgoId: e.riskId,
  fecha: e.occurredOn,
  alerta: e.alertNumber,
  impactoCentimos: e.impactCents,
  descripcion: e.description,
  registradaPor: e.createdBy,
});
const dtoPrueba = (p: typeof pruebas.$inferSelect) => ({
  id: p.id,
  controlId: p.controlId,
  secuencia: p.sequence,
  fecha: p.testedOn,
  resultado: p.result,
  evidencia: p.evidence,
  documentoId: p.documentId,
  probadoPor: p.createdBy,
});

@Injectable()
export class RiesgosService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly grc: GrcService,
  ) {}

  /* ─────────────────────────── lectura ─────────────────────────── */

  /** Quién puede responder de un riesgo, control o acción: solo el nombre. */
  responsables() {
    return leer72(this.dbs, async (tx, companyId) => ({
      responsables: await tx
        .select({ id: users.id, nombre: users.fullName })
        .from(users)
        .where(
          and(
            eq(users.companyId, companyId),
            eq(users.isActive, true),
            isNull(users.deletedAt),
            inArray(users.role, [...ROLES_INTERNOS]),
          ),
        )
        .orderBy(asc(users.fullName), asc(users.id)),
    }));
  }

  listar(fecha = hoyMadrid()) {
    return leer72(this.dbs, async (tx, companyId, obras) => ({
      fecha,
      riesgos: await leerRiesgos(tx, companyId, fecha, { obras }),
    }));
  }

  ficha(id: string, fecha = hoyMadrid()) {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      const [r] = await leerRiesgos(tx, companyId, fecha, { obras, id });
      if (!r) throw noEncontrado(E.RIESGO, 'Riesgo no encontrado');
      const historial = await tx
        .select()
        .from(evaluaciones)
        .where(
          and(
            eq(evaluaciones.companyId, companyId),
            eq(evaluaciones.riskId, id),
          ),
        )
        .orderBy(desc(evaluaciones.sequence));
      const materializaciones = await tx
        .select()
        .from(eventos)
        .where(and(eq(eventos.companyId, companyId), eq(eventos.riskId, id)))
        .orderBy(desc(eventos.occurredOn), desc(eventos.createdAt));
      return {
        fecha,
        ...r,
        evaluaciones: historial.map(dtoEvaluacion),
        materializaciones: materializaciones.map(dtoEvento),
      };
    });
  }

  /** Controles de la empresa y matriz de segregación de funciones (GRC). */
  async controles(fecha = hoyMadrid()) {
    const segregacion = await this.grc.politicas();
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      return {
        fecha,
        controles: await leerControles(tx, companyId, fecha, null),
        segregacion,
      };
    });
  }

  pruebas(id: string, fecha = hoyMadrid()) {
    return leer72(this.dbs, async (tx, companyId, obras) => {
      exigirEmpresa72(obras);
      const c = await this.control(tx, companyId, id);
      const [dto] = (
        await leerControles(tx, companyId, fecha, [c.riskId])
      ).filter((x) => x.id === c.id);
      const filas = await tx
        .select()
        .from(pruebas)
        .where(and(eq(pruebas.companyId, companyId), eq(pruebas.controlId, id)))
        .orderBy(desc(pruebas.sequence));
      return { ...dto!, pruebas: filas.map(dtoPrueba) };
    });
  }

  private async riesgo(
    tx: Tx,
    companyId: string,
    id: string,
    o: { abierto?: boolean; version?: number } = {},
  ) {
    const [r] = await tx
      .select()
      .from(riesgos)
      .where(and(eq(riesgos.companyId, companyId), eq(riesgos.id, id)))
      .for('no key update');
    if (!r) throw noEncontrado(E.RIESGO, 'Riesgo no encontrado');
    if (o.version !== undefined && r.version !== o.version)
      throw conflictoVersion(r.version);
    if (o.abierto && r.status !== 'abierto')
      throw conflicto(E.RIESGO_CERRADO, 'El riesgo está cerrado');
    return r;
  }

  private async control(
    tx: Tx,
    companyId: string,
    id: string,
    o: { version?: number; bloquear?: boolean } = {},
  ) {
    const q = tx
      .select()
      .from(controles)
      .where(and(eq(controles.companyId, companyId), eq(controles.id, id)));
    const [c] = o.bloquear ? await q.for('no key update') : await q;
    if (!c) throw noEncontrado(E.CONTROL, 'Control no encontrado');
    if (o.version !== undefined && c.version !== o.version)
      throw conflictoVersion(c.version);
    if (o.bloquear && c.status !== 'activo')
      throw conflicto(E.CONTROL_BAJA, 'El control está dado de baja');
    return c;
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
        // Un solo cerrojo: son pocas escrituras y los códigos no se repiten.
        cerrojo: 'riesgos',
        fase: 72,
      },
      ejecutar,
    );
  }

  crear(d: RiesgoInput, clave?: string) {
    return this.escribir(
      { entidad: 'risk', ruta: 'riesgos', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        await exigirResponsable(tx, companyId, d.responsableId);
        if (d.obraId) await exigirObraAccesible(this.dbs, d.obraId, { tx });
        const [r] = await tx
          .insert(riesgos)
          .values({
            companyId,
            createdBy: userId,
            code: d.codigo,
            title: d.titulo,
            description: d.descripcion,
            scope: d.ambito,
            projectId: d.obraId ?? null,
            process: d.proceso ?? null,
            category: d.categoria,
            ownerId: d.responsableId,
            alertNumbers: d.alertas,
            insuranceKinds: d.seguros,
          })
          .onConflictDoNothing()
          .returning();
        if (!r)
          throw conflicto(E.CODIGO, `Ya hay un riesgo con código ${d.codigo}`);
        return { respuesta: dtoRiesgo(r), entidadId: r.id };
      },
    );
  }

  /**
   * Carga los nueve riesgos del informe, cada uno con su dueño, su alerta y su
   * control. Los que ya existen (mismo código) no se tocan. Quedan sin evaluar:
   * la probabilidad y el impacto los pone la gerencia.
   */
  cargarInforme(d: PlantillaRiesgosInput, clave?: string) {
    return this.escribir(
      { entidad: 'risk', ruta: 'riesgos/plantilla', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        await exigirResponsable(tx, companyId, d.responsableId);
        await exigirResponsable(tx, companyId, d.responsableControlesId);
        const creados: string[] = [];
        for (const p of RIESGOS_INFORME) {
          const [r] = await tx
            .insert(riesgos)
            .values({
              companyId,
              createdBy: userId,
              code: p.codigo,
              title: p.titulo,
              description: p.descripcion,
              scope: 'proceso',
              process: p.proceso,
              category: p.categoria,
              ownerId: d.responsableId,
              alertNumbers: [p.alerta],
            })
            .onConflictDoNothing()
            .returning();
          if (!r) continue;
          const [c] = await tx
            .insert(controles)
            .values({
              companyId,
              createdBy: userId,
              riskId: r.id,
              code: p.codigo.replace('R-', 'C-'),
              name: p.control.nombre,
              description: p.control.descripcion,
              frequency: p.control.frecuencia,
              ownerId: d.responsableControlesId,
              mitigationBp: p.control.mitigacionPb,
              startDate: hoyMadrid(),
            })
            .onConflictDoNothing()
            .returning();
          if (!c)
            throw conflicto(
              E.CODIGO,
              `Ya hay un control con el código de ${p.codigo}`,
            );
          await this.audit.registrar(tx, {
            entityType: 'risk',
            entityId: r.id,
            action: 'create',
            newData: dtoRiesgo(r),
            meta: { fase: 72, plantilla: true },
          });
          await this.audit.registrar(tx, {
            entityType: 'internal_control',
            entityId: c.id,
            action: 'create',
            newData: dtoControl(c),
            meta: { fase: 72, plantilla: true },
          });
          creados.push(p.codigo);
        }
        return { respuesta: { creados } };
      },
    );
  }

  actualizar(
    id: string,
    d: ActualizarRiesgoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el riesgo');
    return this.escribir(
      {
        entidad: 'risk',
        ruta: `riesgos/${id}`,
        cuerpo: d,
        clave,
        version,
        metodo: 'PUT',
      },
      async (tx, companyId) => {
        const r = await this.riesgo(tx, companyId, id, {
          abierto: true,
          version,
        });
        await exigirResponsable(tx, companyId, d.responsableId);
        const [n] = await tx
          .update(riesgos)
          .set({
            title: d.titulo,
            description: d.descripcion,
            ownerId: d.responsableId,
            alertNumbers: d.alertas,
            insuranceKinds: d.seguros,
            version: version + 1,
          })
          .where(and(eq(riesgos.companyId, companyId), eq(riesgos.id, id)))
          .returning();
        return {
          respuesta: dtoRiesgo(n!),
          entidadId: id,
          anterior: dtoRiesgo(r),
        };
      },
    );
  }

  cerrar(id: string, d: MotivoRiesgoInput, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el riesgo');
    return this.escribir(
      {
        entidad: 'risk',
        ruta: `riesgos/${id}/cerrar`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const r = await this.riesgo(tx, companyId, id, {
          abierto: true,
          version,
        });
        const [accion] = await tx
          .select({ id: acciones.id })
          .from(acciones)
          .where(
            and(
              eq(acciones.companyId, companyId),
              eq(acciones.riskId, id),
              eq(acciones.status, 'pendiente'),
            ),
          )
          .limit(1);
        const [control] = await tx
          .select({ id: controles.id })
          .from(controles)
          .where(
            and(
              eq(controles.companyId, companyId),
              eq(controles.riskId, id),
              eq(controles.status, 'activo'),
            ),
          )
          .limit(1);
        if (accion || control)
          throw conflicto(
            E.RIESGO_PENDIENTE,
            'Antes de cerrar el riesgo, termina sus acciones y da de baja sus controles',
          );
        const n = await cambiarEstado(
          tx,
          riesgos,
          'risk',
          id,
          'abierto',
          'cerrado',
          { closedOn: hoyMadrid(), closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoRiesgo(n),
          entidadId: id,
          anterior: dtoRiesgo(r),
        };
      },
    );
  }

  evaluar(id: string, d: EvaluacionRiesgoInput, clave?: string) {
    exigirNoFutura72(d.fecha);
    return this.escribir(
      {
        entidad: 'risk_assessment',
        ruta: `riesgos/${id}/evaluaciones`,
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.riesgo(tx, companyId, id, { abierto: true });
        const [ultima] = await tx
          .select({ n: evaluaciones.sequence, fecha: evaluaciones.assessedOn })
          .from(evaluaciones)
          .where(
            and(
              eq(evaluaciones.companyId, companyId),
              eq(evaluaciones.riskId, id),
            ),
          )
          .orderBy(desc(evaluaciones.sequence))
          .limit(1);
        if (ultima && d.fecha < ultima.fecha)
          throw noValido(
            E.FECHA,
            `La evaluación no puede ser anterior a la última (${ultima.fecha})`,
          );
        const cs = mitigan(await leerControles(tx, companyId, d.fecha, [id]));
        const inherente = riesgoInherente(d.probabilidad, d.impacto);
        const [e] = await tx
          .insert(evaluaciones)
          .values({
            companyId,
            createdBy: userId,
            riskId: id,
            sequence: (ultima?.n ?? 0) + 1,
            assessedOn: d.fecha,
            probability: d.probabilidad,
            impact: d.impacto,
            inherent: inherente,
            residual: riesgoResidual(
              inherente,
              cs.map((c) => c.mitigacionPb),
            ),
            controls: cs.map((c) => ({
              id: c.id,
              codigo: c.codigo,
              mitigacionPb: c.mitigacionPb,
            })),
            rationale: d.justificacion,
          })
          .returning();
        return { respuesta: dtoEvaluacion(e!), entidadId: e!.id };
      },
    );
  }

  crearAccion(id: string, d: AccionRiesgoInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'risk_action',
        ruta: `riesgos/${id}/acciones`,
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.riesgo(tx, companyId, id, { abierto: true });
        await exigirResponsable(tx, companyId, d.responsableId);
        const [a] = await tx
          .insert(acciones)
          .values({
            companyId,
            createdBy: userId,
            riskId: id,
            description: d.descripcion,
            ownerId: d.responsableId,
            dueDate: d.fechaLimite,
          })
          .returning();
        return { respuesta: dtoAccion(a!), entidadId: a!.id };
      },
    );
  }

  cerrarAccion(
    id: string,
    d: CerrarAccionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la acción');
    return this.escribir(
      {
        entidad: 'risk_action',
        ruta: `riesgos/acciones/${id}/cerrar`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const [a] = await tx
          .select()
          .from(acciones)
          .where(and(eq(acciones.companyId, companyId), eq(acciones.id, id)))
          .for('no key update');
        if (!a) throw noEncontrado(E.ACCION, 'Acción no encontrada');
        const n = await cambiarEstado(
          tx,
          acciones,
          'risk_action',
          id,
          'pendiente',
          d.estado,
          { closedOn: hoyMadrid(), closeReason: d.resultado },
          version,
        );
        return {
          respuesta: dtoAccion(n),
          entidadId: id,
          anterior: dtoAccion(a),
        };
      },
    );
  }

  /** La registra también el jefe de obra, en los riesgos de sus obras. */
  materializar(id: string, d: MaterializacionInput, clave?: string) {
    exigirNoFutura72(d.fecha);
    return this.escribir(
      {
        entidad: 'risk_event',
        ruta: `riesgos/${id}/materializaciones`,
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const r = await this.riesgo(tx, companyId, id);
        const obras = await this.dbs.getObrasAccesibles(tx);
        if (obras && !(r.projectId && obras.includes(r.projectId)))
          throw noEncontrado(E.RIESGO, 'Riesgo no encontrado');
        if (r.status !== 'abierto')
          throw conflicto(E.RIESGO_CERRADO, 'El riesgo está cerrado');
        if (d.alerta !== undefined && !r.alertNumbers.includes(d.alerta))
          throw noValido(
            E.DATOS,
            `La alerta ${d.alerta} no está asociada a este riesgo`,
          );
        const [e] = await tx
          .insert(eventos)
          .values({
            companyId,
            createdBy: userId,
            riskId: id,
            occurredOn: d.fecha,
            alertNumber: d.alerta ?? null,
            impactCents: BigInt(d.impactoCentimos),
            description: d.descripcion,
          })
          .returning();
        return { respuesta: dtoEvento(e!), entidadId: e!.id };
      },
    );
  }

  /* ─────────────────────────── controles ─────────────────────────── */

  crearControl(d: ControlInput, clave?: string) {
    return this.escribir(
      { entidad: 'internal_control', ruta: 'controles', cuerpo: d, clave },
      async (tx, companyId, userId) => {
        await this.riesgo(tx, companyId, d.riesgoId, { abierto: true });
        await exigirResponsable(tx, companyId, d.responsableId);
        const [c] = await tx
          .insert(controles)
          .values({
            companyId,
            createdBy: userId,
            riskId: d.riesgoId,
            code: d.codigo,
            name: d.nombre,
            description: d.descripcion,
            frequency: d.frecuencia,
            ownerId: d.responsableId,
            mitigationBp: d.mitigacionPb,
            startDate: d.fechaInicio,
          })
          .onConflictDoNothing()
          .returning();
        if (!c)
          throw conflicto(E.CODIGO, `Ya hay un control con código ${d.codigo}`);
        return { respuesta: dtoControl(c), entidadId: c.id };
      },
    );
  }

  actualizarControl(
    id: string,
    d: ActualizarControlInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el control');
    return this.escribir(
      {
        entidad: 'internal_control',
        ruta: `controles/${id}`,
        cuerpo: d,
        clave,
        version,
        metodo: 'PUT',
      },
      async (tx, companyId) => {
        const c = await this.control(tx, companyId, id, {
          version,
          bloquear: true,
        });
        await exigirResponsable(tx, companyId, d.responsableId);
        const [n] = await tx
          .update(controles)
          .set({
            name: d.nombre,
            description: d.descripcion,
            ownerId: d.responsableId,
            version: version + 1,
          })
          .where(and(eq(controles.companyId, companyId), eq(controles.id, id)))
          .returning();
        return {
          respuesta: dtoControl(n!),
          entidadId: id,
          anterior: dtoControl(c),
        };
      },
    );
  }

  bajaControl(
    id: string,
    d: MotivoRiesgoInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el control');
    return this.escribir(
      {
        entidad: 'internal_control',
        ruta: `controles/${id}/baja`,
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId) => {
        const c = await this.control(tx, companyId, id, {
          version,
          bloquear: true,
        });
        const n = await cambiarEstado(
          tx,
          controles,
          'internal_control',
          id,
          'activo',
          'baja',
          { closedOn: hoyMadrid(), closeReason: d.motivo },
          version,
        );
        return {
          respuesta: dtoControl(n),
          entidadId: id,
          anterior: dtoControl(c),
        };
      },
    );
  }

  /** Quien responde del control no puede ser quien lo da por bueno. */
  probar(id: string, d: PruebaControlInput, clave?: string) {
    exigirNoFutura72(d.fecha);
    return this.escribir(
      {
        entidad: 'control_test',
        ruta: `controles/${id}/pruebas`,
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const c = await this.control(tx, companyId, id, { bloquear: true });
        if (c.ownerId === userId)
          throw sodConflicto(
            'El control lo prueba una persona distinta de su responsable',
          );
        if (d.documentoId) await exigirDocumento(tx, companyId, d.documentoId);
        const [ultima] = await tx
          .select({ n: pruebas.sequence, fecha: pruebas.testedOn })
          .from(pruebas)
          .where(
            and(eq(pruebas.companyId, companyId), eq(pruebas.controlId, id)),
          )
          .orderBy(desc(pruebas.sequence))
          .limit(1);
        const minima = ultima?.fecha ?? c.startDate;
        if (d.fecha < minima)
          throw noValido(
            E.FECHA,
            `La prueba no puede ser anterior al ${minima}`,
          );
        const [p] = await tx
          .insert(pruebas)
          .values({
            companyId,
            createdBy: userId,
            controlId: id,
            sequence: (ultima?.n ?? 0) + 1,
            testedOn: d.fecha,
            result: d.resultado,
            evidence: d.evidencia,
            documentId: d.documentoId ?? null,
          })
          .returning();
        return { respuesta: dtoPrueba(p!), entidadId: p!.id };
      },
    );
  }
}
