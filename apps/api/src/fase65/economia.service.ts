import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  contacts,
  projectCloseouts,
  projectCommitteePackages,
  projectEconomicsSnapshots,
  projectRiskFlags,
  projects,
  type DbOrTx,
} from '@erp/db';
import {
  addMonths,
  carteraObra,
  cascadaMargenObra,
  curvasObra,
  indicadorRiesgoObra,
  margenPb,
  margenPorTipologia,
  mesesCartera,
  hoyMadrid,
  type RiesgosObraQuery,
} from '@erp/shared';
import { obraNoEncontrada } from '../common/acceso-obra';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  CalculoEconomiaObraService,
  type MagnitudesObra65,
  type ObraFila,
} from './calculo.service';
import { corteDe, haceUnAnio, ultimoDia, type Corte } from './comun';

/** Ficha económica de una obra: la de la pantalla y la que congela el comité. */
export type Ficha =
  Awaited<ReturnType<EconomiaObraService['fichas']>> extends Map<
    string,
    infer F
  >
    ? F
    : never;

const SIN_OFERTA = [
  'adjudicada',
  'en_curso',
  'pausada',
  'finalizada',
  'garantia',
  'cerrada',
] as const;

/** Lecturas de la Fase 65. Todo respeta el perímetro de obras del usuario. */
@Injectable()
export class EconomiaObraService {
  constructor(
    private readonly dbs: DbService,
    private readonly calc: CalculoEconomiaObraService,
  ) {}

  /** Los doce meses que acaban en el corte, cada uno con su fecha. */
  private meses(corte: Corte): Corte[] {
    return Array.from({ length: 12 }, (_, i) => {
      const periodo = addMonths(`${corte.periodo}-01`, i - 11).slice(0, 7);
      return {
        periodo,
        fecha: periodo === corte.periodo ? corte.fecha : ultimoDia(periodo),
      };
    });
  }

  /**
   * Fichas de varias obras a un corte. Las curvas salen de doce cargas del
   * cuadro de márgenes, una por mes y para todas las obras a la vez. Los
   * avisos son de hoy: los cobros y las retenciones atascadas no se
   * reconstruyen hacia atrás.
   */
  async fichas(ex: DbOrTx, obras: readonly ObraFila[], corte: Corte) {
    const ids = obras.map((o) => o.id);
    const hoy = hoyMadrid();
    const serie: Map<string, MagnitudesObra65>[] = [];
    for (const mes of this.meses(corte))
      serie.push(await this.calc.magnitudes(ex, obras, mes.fecha));
    const actual = serie[serie.length - 1]!;
    const anterior = await this.calc.magnitudes(ex, obras, haceUnAnio(corte));
    const [perfiles, provisiones, atascos, evm] = [
      await this.calc.perfiles(ex, ids),
      await this.calc.provision(ex, obras, actual, corte.periodo),
      await this.calc.atascos(ex, ids, hoy),
      await this.calc.evm(ids, corte.periodo),
    ];
    const meses = this.meses(corte);
    return new Map(
      obras.map((o) => {
        const x = actual.get(o.id)!;
        const perfil = perfiles.get(o.id);
        const provision = provisiones.get(o.id)!;
        const indices = evm.get(o.id)!;
        const atasco = atascos.get(o.id)!;
        const cartera = carteraObra({
          contrato: x.contrato,
          ejecutada: x.ejecutada,
          costeEac: x.costeEac,
          terminada: x.terminada,
          periodoCorte: corte.periodo,
          finPrevisto: o.finPrevisto,
        });
        const ficha = {
          obra: {
            id: o.id,
            codigo: o.codigo,
            nombre: o.nombre,
            estado: o.estado,
            finPrevisto: o.finPrevisto,
          },
          periodo: corte.periodo,
          corte: corte.fecha,
          perfil: perfil ?? null,
          magnitudes: x,
          cascada: cascadaMargenObra({
            ventaOferta: perfil?.ventaOferta ?? null,
            costeEstudio: perfil?.costeEstudio ?? null,
            contrato: x.contrato,
            presupuestoCoste: x.presupuestoCoste,
            ejecutada: x.ejecutada,
            costeReal: x.costeReal,
            costeEac: x.costeEac,
          }),
          margenFinObra: x.contrato === null ? null : x.contrato - x.costeEac,
          curvas: curvasObra(
            meses.map((m, i) => {
              const y = serie[i]!.get(o.id)!;
              return {
                periodo: m.periodo,
                ejecutada: y.ejecutada,
                certificada: y.certificada,
                facturada: y.facturada,
                cobrada: y.cobrada,
              };
            }),
            anterior.get(o.id)?.ejecutada ?? 0n,
          ),
          cartera,
          produccionDoceMeses:
            x.ejecutada - (anterior.get(o.id)?.ejecutada ?? 0n),
          evm: indices,
          provision,
          retencionesPendientes: atasco.retencionesPendientes,
          avisos: indicadorRiesgoObra(
            this.calc.entradaRiesgo(
              x,
              perfil,
              indices,
              atasco,
              provision.necesaria,
              hoy,
            ),
          ),
        };
        return [o.id, ficha] as const;
      }),
    );
  }

  /** GET /obras/:id/economia */
  async ficha(projectId: string, periodo?: string) {
    const corte = corteDe(periodo);
    const obras = await this.calc.obras(this.dbs.db, { projectId });
    const f = (await this.fichas(this.dbs.db, obras, corte)).get(projectId)!;
    const aprobados = await this.calc.modificadosAprobados(
      this.dbs.db,
      projectId,
    );
    return dto55({
      ...f,
      modificadosAprobados: aprobados,
      notas: [
        'El margen a fin de obra usa el contrato de la obra: los modificados aprobados no se suman solos.',
        'El CPI y el SPI vienen del EVM; los avisos son de hoy aunque se pida otro mes.',
      ],
    });
  }

  /** Totales de un conjunto de fichas: la cartera y lo que se suma. */
  resumen(fichas: readonly Ficha[]) {
    const calendario = new Map<string, bigint>();
    let pendiente = 0n;
    let margenPendiente = 0n;
    let produccion = 0n;
    for (const f of fichas) {
      produccion += f.produccionDoceMeses;
      if (f.cartera.pendiente === null) continue;
      pendiente += f.cartera.pendiente;
      margenPendiente += f.cartera.margenPendiente ?? 0n;
      for (const c of f.cartera.calendario)
        calendario.set(
          c.periodo,
          (calendario.get(c.periodo) ?? 0n) + c.importe,
        );
    }
    const conContrato = fichas.filter((f) => f.magnitudes.contrato !== null);
    const contrato = conContrato.reduce(
      (a, f) => a + f.magnitudes.contrato!,
      0n,
    );
    const costeEac = conContrato.reduce(
      (a, f) => a + f.magnitudes.costeEac,
      0n,
    );
    return {
      obras: fichas.length,
      sinContrato: fichas.length - conContrato.length,
      contrato,
      costeEac,
      margenFinObra: contrato - costeEac,
      margenFinObraPb: margenPb(contrato - costeEac, contrato),
      ejecutada: fichas.reduce((a, f) => a + f.magnitudes.ejecutada, 0n),
      cartera: pendiente,
      margenCartera: margenPendiente,
      produccionDoceMeses: produccion,
      mesesCartera: mesesCartera(pendiente, produccion),
      calendario: [...calendario]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([periodo, importe]) => ({ periodo, importe })),
    };
  }

  /** GET /obras/economia/cartera: obras con producción, sin las de oferta. */
  async cartera(periodo?: string) {
    const corte = corteDe(periodo);
    const obras = await this.calc.obras(this.dbs.db, { estados: SIN_OFERTA });
    const fichas = [...(await this.fichas(this.dbs.db, obras, corte)).values()];
    return dto55({
      periodo: corte.periodo,
      corte: corte.fecha,
      obras: fichas.map((f) => ({
        obra: f.obra,
        contrato: f.magnitudes.contrato,
        ejecutada: f.magnitudes.ejecutada,
        cartera: f.cartera,
        margenFinObra: f.margenFinObra,
        produccionDoceMeses: f.produccionDoceMeses,
      })),
      total: this.resumen(fichas),
    });
  }

  /** GET /obras/economia/rentabilidad: margen a fin de obra por tipología y cliente. */
  async rentabilidad(periodo?: string) {
    const corte = corteDe(periodo);
    const obras = await this.calc.obras(this.dbs.db, { estados: SIN_OFERTA });
    const conContrato = obras.filter((o) => o.contrato !== null);
    const [m, perfiles] = [
      await this.calc.magnitudes(this.dbs.db, conContrato, corte.fecha),
      await this.calc.perfiles(
        this.dbs.db,
        conContrato.map((o) => o.id),
      ),
    ];
    const r = margenPorTipologia(
      conContrato.map((o) => ({
        tipologia: perfiles.get(o.id)?.tipologia ?? null,
        clienteId: perfiles.get(o.id)?.clienteId ?? null,
        contrato: m.get(o.id)!.contrato!,
        costeEac: m.get(o.id)!.costeEac,
      })),
    );
    const clientes = r.porCliente
      .map((g) => g.clave)
      .filter((c) => c !== 'sin_cliente');
    const nombres = new Map<string, string>();
    if (clientes.length > 0)
      for (const c of await this.dbs.db
        .select({ id: contacts.id, nombre: contacts.legalName })
        .from(contacts)
        .where(
          and(
            eq(contacts.companyId, this.dbs.getCompanyId()),
            inArray(contacts.id, clientes),
          ),
        ))
        nombres.set(c.id, c.nombre);
    return dto55({
      periodo: corte.periodo,
      corte: corte.fecha,
      sinContrato: obras.length - conContrato.length,
      porTipologia: r.porTipologia,
      porCliente: r.porCliente.map((g) => ({
        ...g,
        nombre: nombres.get(g.clave) ?? null,
      })),
      total: r.total,
    });
  }

  /** GET /obras/economia/riesgos */
  async riesgos(q: RiesgosObraQuery) {
    const accesibles = await this.dbs.getObrasAccesibles();
    if (accesibles !== null && accesibles.length === 0) return [];
    if (q.projectId && accesibles !== null && !accesibles.includes(q.projectId))
      throw obraNoEncontrada();
    const filtros: SQL[] = [
      eq(projectRiskFlags.companyId, this.dbs.getCompanyId()),
    ];
    if (accesibles !== null)
      filtros.push(inArray(projectRiskFlags.projectId, accesibles));
    if (q.projectId) filtros.push(eq(projectRiskFlags.projectId, q.projectId));
    if (q.estado) filtros.push(eq(projectRiskFlags.status, q.estado));
    const filas = await this.dbs.db
      .select({
        flag: projectRiskFlags,
        codigo: projects.code,
        nombre: projects.name,
      })
      .from(projectRiskFlags)
      .innerJoin(projects, eq(projects.id, projectRiskFlags.projectId))
      .where(and(...filtros))
      .orderBy(asc(projects.code), asc(projectRiskFlags.kind));
    return filas.map((f) => riesgoDto(f.flag, f));
  }

  /**
   * GET /obras/economia/comite/:mes. Quien solo ve algunas obras recibe sus
   * fichas y unos totales rehechos con ellas, sin la huella del paquete.
   */
  async comite(periodo: string) {
    corteDe(periodo);
    const accesibles = await this.dbs.getObrasAccesibles();
    const companyId = this.dbs.getCompanyId();
    const [paquete] = await this.dbs.db
      .select()
      .from(projectCommitteePackages)
      .where(
        and(
          eq(projectCommitteePackages.companyId, companyId),
          eq(projectCommitteePackages.period, periodo),
        ),
      );
    const filtros: SQL[] = [
      eq(projectEconomicsSnapshots.companyId, companyId),
      eq(projectEconomicsSnapshots.period, periodo),
    ];
    // Congelado, solo las fichas del paquete; sin congelar, nunca cifras.
    if (paquete)
      filtros.push(eq(projectEconomicsSnapshots.packageId, paquete.id));
    if (accesibles !== null)
      filtros.push(
        accesibles.length === 0
          ? sql`false`
          : inArray(projectEconomicsSnapshots.projectId, accesibles),
      );
    const filas = await this.dbs.db
      .select({
        s: projectEconomicsSnapshots,
        codigo: projects.code,
        nombre: projects.name,
      })
      .from(projectEconomicsSnapshots)
      .innerJoin(projects, eq(projects.id, projectEconomicsSnapshots.projectId))
      .where(and(...filtros))
      .orderBy(asc(projects.code));
    const fichas = filas.map((f) => ({
      id: f.s.id,
      projectId: f.s.projectId,
      codigo: f.codigo,
      nombre: f.nombre,
      comentario: f.s.comment,
      comentarioPor: f.s.commentBy,
      comentarioEn: f.s.commentAt?.toISOString() ?? null,
      ficha: f.s.sheet,
      version: f.s.version,
    }));
    if (!paquete)
      return {
        periodo,
        congelado: false as const,
        fichas: fichas.map((f) => ({ ...f, ficha: null })),
      };
    const completo = accesibles === null;
    return {
      periodo,
      congelado: true as const,
      corte: paquete.cutoff,
      congeladoPor: paquete.createdBy,
      congeladoEn: paquete.createdAt.toISOString(),
      huella: completo ? paquete.fingerprint : null,
      resumen: completo
        ? paquete.summary
        : resumenParcial(fichas.map((f) => f.ficha)),
      fichas: fichas.filter((f) => f.ficha !== null),
    };
  }

  /** GET /obras/:id/economia/cierre: la ficha guardada o, sin ella, la propuesta. */
  async cierre(projectId: string) {
    const obras = await this.calc.obras(this.dbs.db, { projectId });
    const [c] = await this.dbs.db
      .select()
      .from(projectCloseouts)
      .where(
        and(
          eq(projectCloseouts.companyId, this.dbs.getCompanyId()),
          eq(projectCloseouts.projectId, projectId),
        ),
      );
    if (c) return cierreDto(c);
    return dto55({
      projectId,
      estado: null,
      propuesta: await this.cifrasCierre(this.dbs.db, obras[0]!),
    });
  }

  /** Cifras finales de una obra para su ficha de cierre, a hoy. */
  async cifrasCierre(ex: DbOrTx, obra: ObraFila) {
    const hoy = hoyMadrid();
    const [m, perfiles, atascos] = [
      (await this.calc.magnitudes(ex, [obra], hoy)).get(obra.id)!,
      await this.calc.perfiles(ex, [obra.id]),
      await this.calc.atascos(ex, [obra.id], hoy),
    ];
    const perfil = perfiles.get(obra.id);
    const venta = m.ejecutada;
    const margen = venta - m.costeReal;
    const estudio =
      perfil?.ventaOferta != null && perfil.costeEstudio != null
        ? perfil.ventaOferta - perfil.costeEstudio
        : null;
    return {
      fecha: hoy,
      ventaFinal: venta,
      costeFinal: m.costeReal,
      margenFinal: margen,
      margenFinalPb: margenPb(margen, venta),
      margenEstudio: estudio,
      margenEstudioPb:
        estudio === null ? null : margenPb(estudio, perfil!.ventaOferta),
      facturado: m.facturada,
      cobrado: m.cobrada,
      retencionesPendientes: atascos.get(obra.id)!.retencionesPendientes,
      avalesPendientes: await this.calc.avalesPendientes(ex, obra.id),
    };
  }
}

export function riesgoDto(
  f: typeof projectRiskFlags.$inferSelect,
  obra?: { codigo: string; nombre: string },
) {
  return {
    id: f.id,
    projectId: f.projectId,
    codigo: obra?.codigo ?? null,
    nombre: obra?.nombre ?? null,
    tipo: f.kind,
    severidad: f.severity,
    estado: f.status,
    valor: f.value,
    umbral: f.threshold,
    detalle: f.detail,
    detectadoEn: f.createdAt.toISOString(),
    vistoEn: f.lastSeenAt.toISOString(),
    reconocidoPor: f.acknowledgedBy,
    reconocidoEn: f.acknowledgedAt?.toISOString() ?? null,
    motivo: f.acknowledgeReason,
    resueltoEn: f.resolvedAt?.toISOString() ?? null,
    version: f.version,
  };
}

export function cierreDto(c: typeof projectCloseouts.$inferSelect) {
  return dto55({
    id: c.id,
    projectId: c.projectId,
    estado: c.status,
    lecciones: c.lessons,
    cifras: c.figures,
    ventaFinal: c.finalSaleCents,
    costeFinal: c.finalCostCents,
    retencionesPendientes: c.pendingRetentionsCents,
    avalesPendientes: c.pendingGuaranteesCents,
    preparadoPor: c.updatedBy,
    aprobadoPor: c.approvedBy,
    aprobadoEn: c.approvedAt?.toISOString() ?? null,
    version: c.version,
  });
}

/** Totales con solo las fichas que el usuario ve (ya en texto). */
function resumenParcial(fichas: unknown[]) {
  const n = (v: unknown) => (typeof v === 'string' ? BigInt(v) : 0n);
  let contrato = 0n;
  let costeEac = 0n;
  let cartera = 0n;
  let produccion = 0n;
  let obras = 0;
  for (const f of fichas as ({
    magnitudes: { contrato: string | null; costeEac: string };
    cartera: { pendiente: string | null };
    produccionDoceMeses: string;
  } | null)[]) {
    if (!f) continue;
    obras += 1;
    if (f.magnitudes.contrato !== null) {
      contrato += n(f.magnitudes.contrato);
      costeEac += n(f.magnitudes.costeEac);
    }
    cartera += n(f.cartera.pendiente);
    produccion += n(f.produccionDoceMeses);
  }
  return dto55({
    obras,
    contrato,
    costeEac,
    margenFinObra: contrato - costeEac,
    cartera,
    produccionDoceMeses: produccion,
    mesesCartera: mesesCartera(cartera, produccion),
    parcial: true,
  });
}
