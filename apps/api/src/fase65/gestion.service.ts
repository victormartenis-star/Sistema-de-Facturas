import { Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  contacts,
  projectCloseouts,
  projectCommitteePackages,
  projectEconomicProfiles,
  projectEconomicsSnapshots,
  projectRiskFlags,
  projects,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE65,
  indicadorRiesgoObra,
  jsonCanonico,
  hoyMadrid,
  type CierreObraInput,
  type ComentarioComiteInput,
  type PerfilEconomicoObraInput,
  type ReconocerRiesgoObraInput,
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
import { CalculoEconomiaObraService } from './calculo.service';
import { OBRA_EN_COMITE, corteDe, escribir65 } from './comun';
import {
  EconomiaObraService,
  cierreDto,
  riesgoDto,
  type Ficha,
} from './economia.service';

const versionOpcional = (ifMatch: string | undefined, recurso: string) =>
  ifMatch === undefined ? undefined : exigirIfMatchPositivo(ifMatch, recurso);

/** Escrituras de la Fase 65: perfil, comité, avisos de riesgo y cierre. */
@Injectable()
export class GestionEconomiaObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly calc: CalculoEconomiaObraService,
    private readonly economia: EconomiaObraService,
  ) {}

  /** PUT /obras/:id/economia/perfil. Crear sin If-Match; corregir con él. */
  perfil(
    projectId: string,
    d: PerfilEconomicoObraInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = versionOpcional(ifMatch, 'el perfil económico');
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_economic_profile',
        ruta: `${projectId}/economia/perfil`,
        obra: projectId,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `obra:${projectId}`,
      },
      async (tx, companyId, userId) => {
        await exigirObraAccesible(this.dbs, projectId, { tx, bloquear: true });
        if (d.clienteId) await this.exigirCliente(tx, companyId, d.clienteId);
        const datos = {
          typology: d.tipologia,
          clientId: d.clienteId ?? null,
          bidSaleCents:
            d.ventaOfertaCentimos == null
              ? null
              : BigInt(d.ventaOfertaCentimos),
          bidCostCents:
            d.costeEstudioCentimos == null
              ? null
              : BigInt(d.costeEstudioCentimos),
          targetMarginBp: d.objetivoMargenPb ?? null,
          source: d.fuente ?? null,
          updatedBy: userId,
        };
        const [antes] = await tx
          .select()
          .from(projectEconomicProfiles)
          .where(
            and(
              eq(projectEconomicProfiles.companyId, companyId),
              eq(projectEconomicProfiles.projectId, projectId),
            ),
          )
          .for('no key update');
        if (!antes) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nuevo] = await tx
            .insert(projectEconomicProfiles)
            .values({ ...datos, companyId, projectId, createdBy: userId })
            .returning();
          return { respuesta: perfilDto(nuevo!), entidadId: nuevo!.id };
        }
        if (version === undefined)
          exigirIfMatchPositivo(undefined, 'el perfil económico');
        verificarVersion(antes.version, version);
        const [despues] = await tx
          .update(projectEconomicProfiles)
          .set({
            ...datos,
            version: antes.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(projectEconomicProfiles.id, antes.id))
          .returning();
        return {
          respuesta: perfilDto(despues!),
          entidadId: antes.id,
          anterior: perfilDto(antes),
        };
      },
    );
  }

  private async exigirCliente(tx: Tx, companyId: string, id: string) {
    const [c] = await tx
      .select({ kind: contacts.kind })
      .from(contacts)
      .where(and(eq(contacts.companyId, companyId), eq(contacts.id, id)));
    if (!c || c.kind === 'proveedor')
      throw noValido(
        'CONTACT_NOT_CLIENT',
        'El cliente no existe o no es cliente',
      );
  }

  /**
   * PUT /obras/:id/economia/comite/:mes/comentario. Comparte cerrojo con la
   * congelación del mes: o entra antes, o el mes ya está congelado (409).
   */
  comentario(
    projectId: string,
    periodo: string,
    d: ComentarioComiteInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    corteDe(periodo);
    const version = versionOpcional(ifMatch, 'el comentario');
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_economics_snapshot',
        ruta: `${projectId}/economia/comite/${periodo}/comentario`,
        obra: projectId,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `comite:${periodo}`,
      },
      async (tx, companyId, userId) => {
        await exigirObraAccesible(this.dbs, projectId, { tx });
        await this.exigirMesAbierto(tx, companyId, periodo);
        const [antes] = await tx
          .select()
          .from(projectEconomicsSnapshots)
          .where(
            and(
              eq(projectEconomicsSnapshots.companyId, companyId),
              eq(projectEconomicsSnapshots.projectId, projectId),
              eq(projectEconomicsSnapshots.period, periodo),
            ),
          )
          .for('no key update');
        const cambio = {
          comment: d.comentario,
          commentBy: userId,
          commentAt: new Date(),
        };
        if (!antes) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nueva] = await tx
            .insert(projectEconomicsSnapshots)
            .values({
              ...cambio,
              companyId,
              projectId,
              period: periodo,
              createdBy: userId,
            })
            .returning();
          return { respuesta: comentarioDto(nueva!), entidadId: nueva!.id };
        }
        if (version === undefined)
          exigirIfMatchPositivo(undefined, 'el comentario');
        verificarVersion(antes.version, version);
        const [despues] = await tx
          .update(projectEconomicsSnapshots)
          .set({ ...cambio, version: antes.version + 1, updatedAt: new Date() })
          .where(eq(projectEconomicsSnapshots.id, antes.id))
          .returning();
        return {
          respuesta: comentarioDto(despues!),
          entidadId: antes.id,
          anterior: comentarioDto(antes),
        };
      },
    );
  }

  private async exigirMesAbierto(tx: Tx, companyId: string, periodo: string) {
    const [p] = await tx
      .select({ id: projectCommitteePackages.id })
      .from(projectCommitteePackages)
      .where(
        and(
          eq(projectCommitteePackages.companyId, companyId),
          eq(projectCommitteePackages.period, periodo),
        ),
      );
    if (p)
      throw conflicto(
        CODIGOS_ERROR_FASE65.COMITE_CONGELADO,
        `El comité de ${periodo} ya está congelado`,
      );
  }

  /**
   * POST /obras/economia/comite/:mes. Congela la ficha de cada obra del
   * comité con los comentarios que haya. Lo hace dirección, que ve todas las
   * obras; una segunda vez responde 409.
   */
  async congelar(periodo: string, clave: string | undefined) {
    const corte = corteDe(periodo);
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_committee_package',
        ruta: `economia/comite/${periodo}`,
        metodo: 'POST',
        cuerpo: {},
        clave,
        cerrojo: `comite:${periodo}`,
      },
      async (tx, companyId, userId) => {
        await this.exigirMesAbierto(tx, companyId, periodo);
        const obras = await this.calc.obras(tx, { estados: OBRA_EN_COMITE });
        const fichas = await this.economia.fichas(tx, obras, corte);
        const lista = [...fichas.values()];
        const textos = new Map(
          lista.map((f) => [f.obra.id, dto55(f)] as const),
        );
        const resumen = dto55(this.economia.resumen(lista));
        // Los comentarios del mes, bajo bloqueo: entran en la huella.
        const previas = await tx
          .select({
            id: projectEconomicsSnapshots.id,
            projectId: projectEconomicsSnapshots.projectId,
            comentario: projectEconomicsSnapshots.comment,
            por: projectEconomicsSnapshots.commentBy,
            en: projectEconomicsSnapshots.commentAt,
          })
          .from(projectEconomicsSnapshots)
          .where(
            and(
              eq(projectEconomicsSnapshots.companyId, companyId),
              eq(projectEconomicsSnapshots.period, periodo),
            ),
          )
          .for('no key update');
        const comentadas = new Map(previas.map((s) => [s.projectId, s.id]));
        const huella = sha256(
          jsonCanonico({
            periodo,
            corte: corte.fecha,
            resumen,
            fichas: lista.map((f) => textos.get(f.obra.id)),
            comentarios: previas
              .filter((p) => fichas.has(p.projectId))
              .map((p) => ({
                projectId: p.projectId,
                comentario: p.comentario,
                por: p.por,
                en: p.en?.toISOString() ?? null,
              }))
              .sort((a, b) => a.projectId.localeCompare(b.projectId)),
          }),
        );
        const [paquete] = await tx
          .insert(projectCommitteePackages)
          .values({
            companyId,
            createdBy: userId,
            period: periodo,
            cutoff: corte.fecha,
            summary: resumen,
            fingerprint: huella,
          })
          .returning();
        for (const f of lista) {
          const cifras = cifrasFicha(f, paquete!.id, textos.get(f.obra.id));
          const id = comentadas.get(f.obra.id);
          if (id)
            await tx
              .update(projectEconomicsSnapshots)
              .set({
                ...cifras,
                version: sql`${projectEconomicsSnapshots.version} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(projectEconomicsSnapshots.id, id));
          else
            await tx.insert(projectEconomicsSnapshots).values({
              ...cifras,
              companyId,
              projectId: f.obra.id,
              period: periodo,
              createdBy: userId,
            });
        }
        // Un comentario de una obra que ya no va al comité se queda sin cifras.
        return {
          respuesta: {
            id: paquete!.id,
            periodo,
            corte: corte.fecha,
            huella,
            obras: lista.length,
            resumen,
          },
          entidadId: paquete!.id,
          meta: { periodo, obras: lista.map((f) => f.obra.id) },
        };
      },
    );
  }

  /**
   * POST /obras/economia/riesgos/evaluar. Abre los avisos nuevos, actualiza
   * los vivos y resuelve los que ya no se cumplen. Repetirlo sin cambios no
   * cambia nada.
   */
  async evaluar(clave: string | undefined) {
    const corte = corteDe();
    const hoy = hoyMadrid();
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_risk_flag',
        ruta: 'economia/riesgos/evaluar',
        metodo: 'POST',
        cuerpo: {},
        clave,
        cerrojo: 'riesgos',
      },
      async (tx, companyId, userId) => {
        const obras = await this.calc.obras(tx, {
          estados: ['adjudicada', 'en_curso', 'pausada', 'finalizada'],
        });
        const ids = obras.map((o) => o.id);
        const m = await this.calc.magnitudes(tx, obras, corte.fecha);
        const [perfiles, provisiones, atascos, evm] = [
          await this.calc.perfiles(tx, ids),
          await this.calc.provision(tx, obras, m, corte.periodo),
          await this.calc.atascos(tx, ids, hoy),
          await this.calc.evm(ids, corte.periodo),
        ];
        // Todos los avisos vivos, también los de obras que ya no se evalúan
        // (garantía, cerrada, borrada): esos se resuelven.
        const accesibles = await this.dbs.getObrasAccesibles(tx);
        const vivos =
          accesibles !== null && accesibles.length === 0
            ? []
            : await tx
                .select()
                .from(projectRiskFlags)
                .where(
                  and(
                    eq(projectRiskFlags.companyId, companyId),
                    inArray(projectRiskFlags.status, ['abierta', 'reconocida']),
                    accesibles === null
                      ? undefined
                      : inArray(projectRiskFlags.projectId, accesibles),
                  ),
                )
                .for('no key update');
        const porClave = new Map(
          vivos.map((v) => [`${v.projectId}:${v.kind}`, v]),
        );
        const abiertas: string[] = [];
        const actualizadas: string[] = [];
        const ahora = new Date();
        for (const o of obras) {
          const avisos = indicadorRiesgoObra(
            this.calc.entradaRiesgo(
              m.get(o.id)!,
              perfiles.get(o.id),
              evm.get(o.id)!,
              atascos.get(o.id)!,
              provisiones.get(o.id)!.necesaria,
              hoy,
            ),
          );
          for (const a of avisos) {
            const k = `${o.id}:${a.tipo}`;
            const v = porClave.get(k);
            porClave.delete(k);
            if (!v) {
              const [n] = await tx
                .insert(projectRiskFlags)
                .values({
                  companyId,
                  createdBy: userId,
                  projectId: o.id,
                  kind: a.tipo,
                  severity: a.severidad,
                  value: a.valor,
                  threshold: a.umbral,
                  detail: a.detalle,
                })
                .returning({ id: projectRiskFlags.id });
              abiertas.push(n!.id);
            } else if (
              v.value !== a.valor ||
              v.threshold !== a.umbral ||
              v.severity !== a.severidad ||
              jsonCanonico(v.detail) !== jsonCanonico(a.detalle)
            ) {
              await tx
                .update(projectRiskFlags)
                .set({
                  value: a.valor,
                  threshold: a.umbral,
                  severity: a.severidad,
                  detail: a.detalle,
                  lastSeenAt: ahora,
                  version: v.version + 1,
                  updatedAt: ahora,
                })
                .where(eq(projectRiskFlags.id, v.id));
              actualizadas.push(v.id);
            }
          }
        }
        const resueltas: string[] = [];
        for (const v of porClave.values()) {
          await cambiarEstado(
            tx,
            projectRiskFlags,
            'project_risk_flag',
            v.id,
            v.status as 'abierta' | 'reconocida',
            'resuelta',
            { resolvedAt: ahora },
          );
          resueltas.push(v.id);
        }
        const tocadas = [...abiertas, ...actualizadas, ...resueltas];
        return {
          respuesta: {
            obras: obras.length,
            abiertas: abiertas.length,
            actualizadas: actualizadas.length,
            resueltas: resueltas.length,
          },
          // Un solo evento con todo lo que cambió.
          entidadId: tocadas[0],
          meta: { abiertas, actualizadas, resueltas },
        };
      },
    );
  }

  /** POST /obras/economia/riesgos/:id/reconocer */
  reconocer(
    id: string,
    d: ReconocerRiesgoObraInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el aviso');
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_risk_flag',
        ruta: `economia/riesgos/${id}/reconocer`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
        cerrojo: 'riesgos',
        // El aviso ha de seguir siendo de una obra visible, también al repetir.
        acceso: async (tx) => {
          const [f] = await tx
            .select({ projectId: projectRiskFlags.projectId })
            .from(projectRiskFlags)
            .where(
              and(
                eq(projectRiskFlags.companyId, this.dbs.getCompanyId()),
                eq(projectRiskFlags.id, id),
              ),
            );
          const accesibles = await this.dbs.getObrasAccesibles(tx);
          if (!f || (accesibles !== null && !accesibles.includes(f.projectId)))
            throw noEncontradoRiesgo();
        },
      },
      async (tx, companyId, userId) => {
        const [antes] = await tx
          .select()
          .from(projectRiskFlags)
          .where(
            and(
              eq(projectRiskFlags.companyId, companyId),
              eq(projectRiskFlags.id, id),
            ),
          )
          .for('no key update');
        if (!antes) throw noEncontradoRiesgo();
        verificarVersion(antes.version, version);
        if (antes.status !== 'abierta')
          throw conflicto(
            CODIGOS_ERROR_FASE65.RIESGO_NO_ABIERTO,
            'El aviso ya está reconocido o resuelto',
          );
        const despues = await cambiarEstado(
          tx,
          projectRiskFlags,
          'project_risk_flag',
          id,
          'abierta',
          'reconocida',
          {
            acknowledgedBy: userId,
            acknowledgedAt: new Date(),
            acknowledgeReason: d.motivo,
          },
          version,
        );
        return {
          respuesta: riesgoDto(despues),
          entidadId: id,
          anterior: riesgoDto(antes),
        };
      },
    );
  }

  /**
   * PUT /obras/:id/economia/cierre. Solo para una obra finalizada; guardar
   * recalcula las cifras finales a hoy.
   */
  guardarCierre(
    projectId: string,
    d: CierreObraInput,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = versionOpcional(ifMatch, 'la ficha de cierre');
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_closeout',
        ruta: `${projectId}/economia/cierre`,
        obra: projectId,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
        cerrojo: `obra:${projectId}`,
      },
      async (tx, companyId, userId) => {
        // Bloquear primero (empresa, perímetro y sin borrar) y leer después.
        await exigirObraAccesible(this.dbs, projectId, { tx, bloquear: true });
        const [obra] = await this.calc.obras(tx, { projectId });
        if (obra!.estado !== 'finalizada')
          throw conflicto(
            CODIGOS_ERROR_FASE65.OBRA_NO_TERMINADA,
            'La ficha de cierre es de una obra finalizada',
          );
        const cifras = await this.economia.cifrasCierre(tx, obra!);
        const datos = {
          lessons: d.lecciones,
          figures: dto55(cifras),
          finalSaleCents: cifras.ventaFinal,
          finalCostCents: cifras.costeFinal,
          pendingRetentionsCents:
            cifras.retencionesPendientes > 0n
              ? cifras.retencionesPendientes
              : 0n,
          pendingGuaranteesCents: cifras.avalesPendientes,
          updatedBy: userId,
        };
        const [antes] = await tx
          .select()
          .from(projectCloseouts)
          .where(
            and(
              eq(projectCloseouts.companyId, companyId),
              eq(projectCloseouts.projectId, projectId),
            ),
          )
          .for('no key update');
        if (!antes) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nueva] = await tx
            .insert(projectCloseouts)
            .values({ ...datos, companyId, projectId, createdBy: userId })
            .returning();
          return { respuesta: cierreDto(nueva!), entidadId: nueva!.id };
        }
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE65.CIERRE_APROBADO,
            'La ficha de cierre ya está aprobada',
          );
        if (version === undefined)
          exigirIfMatchPositivo(undefined, 'la ficha de cierre');
        verificarVersion(antes.version, version);
        const [despues] = await tx
          .update(projectCloseouts)
          .set({ ...datos, version: antes.version + 1, updatedAt: new Date() })
          .where(eq(projectCloseouts.id, antes.id))
          .returning();
        return {
          respuesta: cierreDto(despues!),
          entidadId: antes.id,
          anterior: cierreDto(antes),
        };
      },
    );
  }

  /**
   * POST /obras/:id/economia/cierre/aprobar. La aprueba dirección, otra
   * persona que quien la preparó, y la obra pasa a garantía.
   */
  aprobarCierre(
    projectId: string,
    ifMatch: string | undefined,
    clave: string | undefined,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la ficha de cierre');
    return escribir65(
      this.dbs,
      this.audit,
      {
        entidad: 'project_closeout',
        ruta: `${projectId}/economia/cierre/aprobar`,
        obra: projectId,
        metodo: 'POST',
        cuerpo: {},
        clave,
        version,
        cerrojo: `obra:${projectId}`,
      },
      async (tx, companyId, userId) => {
        await exigirObraAccesible(this.dbs, projectId, { tx, bloquear: true });
        const [antes] = await tx
          .select()
          .from(projectCloseouts)
          .where(
            and(
              eq(projectCloseouts.companyId, companyId),
              eq(projectCloseouts.projectId, projectId),
            ),
          )
          .for('no key update');
        if (!antes) throw sinCierre();
        verificarVersion(antes.version, version);
        if (antes.status !== 'borrador')
          throw conflicto(
            CODIGOS_ERROR_FASE65.CIERRE_APROBADO,
            'La ficha de cierre ya está aprobada',
          );
        if (antes.updatedBy === userId)
          throw sodConflicto('La ficha de cierre la aprueba otra persona');
        await cambiarEstado(
          tx,
          projects,
          'project',
          projectId,
          'finalizada',
          'garantia',
        );
        const despues = await cambiarEstado(
          tx,
          projectCloseouts,
          'project_closeout',
          antes.id,
          'borrador',
          'aprobada',
          { approvedBy: userId, approvedAt: new Date() },
          version,
        );
        return {
          respuesta: cierreDto(despues),
          entidadId: antes.id,
          anterior: cierreDto(antes),
          meta: { obra: { de: 'finalizada', a: 'garantia' } },
        };
      },
    );
  }
}

const noEncontradoRiesgo = () =>
  noEncontrado('RISK_FLAG_NOT_FOUND', 'Aviso no encontrado');
const sinCierre = () =>
  noEncontrado('CLOSEOUT_NOT_FOUND', 'La obra no tiene ficha de cierre');

function perfilDto(p: typeof projectEconomicProfiles.$inferSelect) {
  return {
    id: p.id,
    projectId: p.projectId,
    tipologia: p.typology,
    clienteId: p.clientId,
    ventaOfertaCentimos: p.bidSaleCents,
    costeEstudioCentimos: p.bidCostCents,
    objetivoMargenPb: p.targetMarginBp,
    fuente: p.source,
    version: p.version,
  };
}

function comentarioDto(s: typeof projectEconomicsSnapshots.$inferSelect) {
  return {
    id: s.id,
    projectId: s.projectId,
    periodo: s.period,
    comentario: s.comment,
    comentarioPor: s.commentBy,
    comentarioEn: s.commentAt?.toISOString() ?? null,
    version: s.version,
  };
}

/** Columnas de la ficha congelada (las cifras que se consultan sin abrirla). */
function cifrasFicha(f: Ficha, packageId: string, texto: unknown) {
  const x = f.magnitudes;
  return {
    packageId,
    executedCents: x.ejecutada,
    certifiedCents: x.certificada,
    invoicedCents: x.facturada,
    collectedCents: x.cobrada,
    actualCostCents: x.costeReal,
    contractCents: x.contrato,
    eacCostCents: x.costeEac,
    forecastMarginCents: f.margenFinObra,
    backlogCents: f.cartera.pendiente ?? 0n,
    sheet: texto,
  };
}
