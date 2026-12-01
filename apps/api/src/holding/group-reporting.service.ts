import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import {
  corporateGroups,
  goodwillImpairments,
  intercompanyEliminations,
  type GoodwillImpairment,
  type IntercompanyElimination,
} from '@erp/db';
import {
  anularDeterioroFondoComercioSchema,
  anularEliminacionIntragrupoSchema,
  aplicarEliminacionesSchema,
  casarDocumentosIntragrupo,
  claveEliminacionIntragrupo,
  deterioroFondoComercioCreateSchema,
  estadosNofcac,
  estadosNofcacACsv,
  exportarNofcacQuerySchema,
  fromCents,
  huellaLineasAjuste,
  jsonCanonico,
  periodoConsolidacionSchema,
  planEliminacionesIntragrupo,
  sumCents,
  toCents,
  centsToNumeric,
  CUENTA_DESCUADRE_INTRAGRUPO,
  type AnularDeterioroFondoComercioInput,
  type AnularEliminacionIntragrupoInput,
  type AplicacionEliminacionesDto,
  type AplicarEliminacionesInput,
  type CasacionIntragrupoDto,
  type DeterioroFondoComercioCreateInput,
  type DeterioroFondoComercioDto,
  type EliminacionIntragrupoDto,
  type EstadosNofcacDto,
  type ExportarNofcacQuery,
  type FondoComercioGrupoDto,
  type FondoComercioSociedadDto,
  type PeriodoConsolidacion,
  type TipoEliminacionIntragrupo,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { HoldingService } from './holding.service';

const eliminacionNoEncontrada = () =>
  new NotFoundException({
    code: 'INTERCOMPANY_ELIMINATION_NOT_FOUND',
    message: 'Eliminación intragrupo no encontrada',
  });

const deterioroNoEncontrado = () =>
  new NotFoundException({
    code: 'GOODWILL_IMPAIRMENT_NOT_FOUND',
    message: 'Deterioro del fondo de comercio no encontrado',
  });

/**
 * Group Reporting avanzado (Fase 18): casación intragrupo documento a
 * documento, eliminaciones aplicadas sin duplicados al re-ejecutar, fondo de
 * comercio con amortización y deterioro, y estados consolidados NOFCAC.
 * El grupo es de la matriz (empresa del usuario) y cada lectura exige acceso
 * vigente a las sociedades del perímetro (`HoldingService.perimetro`).
 */
@Injectable()
export class GroupReportingService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly holding: HoldingService,
  ) {}

  /* ───────────────────── casación intragrupo ───────────────────── */

  async casacion(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<CasacionIntragrupoDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const ms = await this.holding.perimetro(g, p);
    const docs = await this.holding.documentosIntragrupo(ms, p);
    const datos = new Map(ms.map((x) => [x.m.memberCompanyId, x]));
    const pares = [...docs.entries()]
      .map(([k, d]) => {
        const [vendedor, comprador] = k.split('|');
        const c = casarDocumentosIntragrupo({
          desde: p.desde,
          hasta: p.hasta,
          ...d,
        });
        return {
          vendedor,
          vendedorNombre: datos.get(vendedor)?.nombre ?? vendedor,
          comprador,
          compradorNombre: datos.get(comprador)?.nombre ?? comprador,
          monedaVendedor: datos.get(vendedor)?.moneda ?? g.baseCurrency,
          monedaComprador: datos.get(comprador)?.moneda ?? g.baseCurrency,
          ...c,
        };
      })
      .filter((x) => x.partidas.length > 0)
      .sort((a, b) =>
        `${a.vendedorNombre}|${a.compradorNombre}`.localeCompare(
          `${b.vendedorNombre}|${b.compradorNombre}`,
          'es',
        ),
      );
    return {
      grupoId: g.id,
      desde: p.desde,
      hasta: p.hasta,
      pares,
      conDiferencias: pares.some((x) => toCents(x.diferencia) !== 0n),
    };
  }

  /* ─────────────── eliminaciones intragrupo aplicadas ─────────────── */

  private eliminacionDto(e: IntercompanyElimination): EliminacionIntragrupoDto {
    const lineas = e.lines as { cuenta: string; debe: string; haber: string }[];
    return {
      id: e.id,
      desde: e.periodFrom,
      hasta: e.periodTo,
      vendedor: e.sellerCompanyId,
      comprador: e.buyerCompanyId,
      tipo: e.kind as TipoEliminacionIntragrupo,
      importe: Number(e.amount),
      diferencia: Number(e.difference),
      lineas: lineas.map((l) => ({
        cuenta: l.cuenta,
        debe: Number(l.debe),
        haber: Number(l.haber),
      })),
      estado: e.status as 'aplicada' | 'anulada',
      motivoAnulacion: e.cancelReason,
      aplicadaEn: e.createdAt.toISOString(),
      version: e.version,
    };
  }

  async eliminaciones(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<EliminacionIntragrupoDto[]> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    await this.holding.perimetro(g, p);
    const filas = await this.dbs.db
      .select()
      .from(intercompanyEliminations)
      .where(
        and(
          eq(intercompanyEliminations.companyId, g.companyId),
          eq(intercompanyEliminations.groupId, g.id),
          eq(intercompanyEliminations.periodFrom, p.desde),
          eq(intercompanyEliminations.periodTo, p.hasta),
        ),
      )
      .orderBy(
        asc(intercompanyEliminations.status),
        asc(intercompanyEliminations.sellerCompanyId),
        asc(intercompanyEliminations.buyerCompanyId),
        asc(intercompanyEliminations.kind),
        desc(intercompanyEliminations.createdAt),
      );
    return filas.map((e) => this.eliminacionDto(e));
  }

  /**
   * Aplica (persiste) las eliminaciones vivas del periodo. Idempotente por
   * contenido: lo ya aplicado con la misma huella no se toca, lo que cambió
   * se sustituye y lo que ya no procede se anula; nunca hay dos aplicadas
   * para el mismo par, tipo y periodo (índice único parcial).
   */
  async aplicarEliminaciones(
    groupId: string,
    input: AplicarEliminacionesInput,
  ): Promise<AplicacionEliminacionesDto> {
    const p = aplicarEliminacionesSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    await this.holding.exigirPeriodoAbierto(g.id, p.desde);
    await this.holding.exigirPeriodoAbierto(g.id, p.hasta);
    const propuestas = await this.holding.propuestasEliminacion(g, p);
    const { userId } = this.dbs.getContext();
    const r = await this.dbs.db.transaction(async (tx) => {
      // Serializa las ejecuciones del grupo.
      await tx
        .select({ id: corporateGroups.id })
        .from(corporateGroups)
        .where(eq(corporateGroups.id, g.id))
        .for('update');
      const vigentes = await tx
        .select()
        .from(intercompanyEliminations)
        .where(
          and(
            eq(intercompanyEliminations.groupId, g.id),
            eq(intercompanyEliminations.periodFrom, p.desde),
            eq(intercompanyEliminations.periodTo, p.hasta),
            eq(intercompanyEliminations.status, 'aplicada'),
          ),
        );
      const clave = (e: IntercompanyElimination) =>
        claveEliminacionIntragrupo(
          e.sellerCompanyId,
          e.buyerCompanyId,
          e.kind as TipoEliminacionIntragrupo,
        );
      const conHuella = propuestas.map((x) => ({
        ...x,
        huella: huellaLineasAjuste(x.ajuste.lineas),
      }));
      const plan = planEliminacionesIntragrupo(
        vigentes.map((e) => ({
          id: e.id,
          clave: clave(e),
          huella: e.fingerprint,
        })),
        conHuella,
      );
      const anular = async (id: string, motivo: string) => {
        const antes = vigentes.find((e) => e.id === id)!;
        const nuevo = await cambiarEstado(
          tx,
          intercompanyEliminations,
          'intercompany_elimination',
          id,
          'aplicada',
          'anulada',
          { cancelReason: motivo },
        );
        await this.audit.registrar(tx, {
          entityType: 'intercompany_elimination',
          entityId: id,
          action: 'update',
          oldData: { status: antes.status, version: antes.version },
          newData: { status: nuevo.status, version: nuevo.version, motivo },
        });
      };
      for (const s of plan.sustituir) {
        await anular(s.id, 'Sustituida al volver a aplicar con datos nuevos');
      }
      for (const a of plan.anular) {
        await anular(a.id, 'Ya no procede al volver a aplicar');
      }
      const aCrear = new Set([
        ...plan.crear,
        ...plan.sustituir.map((s) => s.clave),
      ]);
      for (const x of conHuella.filter((c) => aCrear.has(c.clave))) {
        const lineas = x.ajuste.lineas.map((l) => ({
          cuenta: l.cuenta,
          debe: centsToNumeric(toCents(l.debe)),
          haber: centsToNumeric(toCents(l.haber)),
        }));
        const puente = sumCents(
          lineas
            .filter((l) => l.cuenta === CUENTA_DESCUADRE_INTRAGRUPO)
            .map((l) => toCents(l.debe) - toCents(l.haber)),
        );
        const [nueva] = await tx
          .insert(intercompanyEliminations)
          .values({
            companyId: g.companyId,
            groupId: g.id,
            periodFrom: p.desde,
            periodTo: p.hasta,
            sellerCompanyId: x.vendedor,
            buyerCompanyId: x.comprador,
            kind: x.tipo,
            amount: centsToNumeric(
              sumCents(lineas.map((l) => toCents(l.debe))),
            ),
            difference: centsToNumeric(puente),
            lines: lineas,
            fingerprint: x.huella,
            createdBy: userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'intercompany_elimination',
          entityId: nueva.id,
          action: 'create',
          newData: nueva,
        });
      }
      return plan;
    });
    return {
      grupoId: g.id,
      desde: p.desde,
      hasta: p.hasta,
      creadas: r.crear.length,
      sustituidas: r.sustituir.length,
      sinCambios: r.sinCambios.length,
      anuladas: r.anular.length,
      eliminaciones: (await this.eliminaciones(groupId, p)).filter(
        (e) => e.estado === 'aplicada',
      ),
    };
  }

  async anularEliminacion(
    groupId: string,
    id: string,
    input: AnularEliminacionIntragrupoInput,
    version?: number,
  ): Promise<EliminacionIntragrupoDto> {
    const { motivo } = anularEliminacionIntragrupoSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(intercompanyEliminations)
        .where(
          and(
            eq(intercompanyEliminations.id, id),
            eq(intercompanyEliminations.groupId, g.id),
            eq(intercompanyEliminations.companyId, g.companyId),
          ),
        )
        .for('update');
      if (!actual) throw eliminacionNoEncontrada();
      verificarVersion(actual.version, version);
      if (actual.status === 'anulada') {
        throw new ConflictException({
          code: 'INTERCOMPANY_ELIMINATION_CANCELLED',
          message: 'La eliminación intragrupo ya está anulada',
        });
      }
      await this.holding.exigirPeriodoAbierto(g.id, actual.periodFrom);
      await this.holding.exigirPeriodoAbierto(g.id, actual.periodTo);
      const n = await cambiarEstado(
        tx,
        intercompanyEliminations,
        'intercompany_elimination',
        id,
        'aplicada',
        'anulada',
        { cancelReason: motivo },
        version,
      );
      await this.audit.registrar(tx, {
        entityType: 'intercompany_elimination',
        entityId: id,
        action: 'update',
        oldData: { status: actual.status, version: actual.version },
        newData: { status: n.status, version: n.version, motivo },
      });
      return n;
    });
    return this.eliminacionDto(nuevo);
  }

  /* ─────────────── fondo de comercio y deterioro ─────────────── */

  private deterioroDto(d: GoodwillImpairment): DeterioroFondoComercioDto {
    return {
      id: d.id,
      companyId: d.memberCompanyId,
      fecha: d.impairmentDate,
      importe: Number(d.amount),
      motivo: d.reason,
      estado: d.status as 'vigente' | 'anulado',
      motivoAnulacion: d.cancelReason,
      version: d.version,
    };
  }

  async deterioros(groupId: string): Promise<DeterioroFondoComercioDto[]> {
    const g = await this.holding.cargarGrupo(groupId);
    const filas = await this.dbs.db
      .select()
      .from(goodwillImpairments)
      .where(
        and(
          eq(goodwillImpairments.companyId, g.companyId),
          eq(goodwillImpairments.groupId, g.id),
        ),
      )
      .orderBy(
        desc(goodwillImpairments.impairmentDate),
        desc(goodwillImpairments.createdAt),
      );
    return filas.map((d) => this.deterioroDto(d));
  }

  /**
   * Primera consolidación por sociedad (PN a valor razonable, fondo de
   * comercio o diferencia negativa, socios externos) con la amortización y
   * el deterioro del periodo. Un periodo cerrado sale de su snapshot.
   */
  async fondoComercio(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<FondoComercioGrupoDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const [estados, grupo, deterioros] = await Promise.all([
      this.holding.estados(groupId, p),
      this.holding.grupo(groupId),
      this.deterioros(groupId),
    ]);
    const miembro = new Map(grupo.miembros.map((m) => [m.companyId, m]));
    const detalle = new Map(
      (estados.fondoComercioDetalle ?? []).map((f) => [f.companyId, f]),
    );
    const sociedades: FondoComercioSociedadDto[] = (
      estados.inversionPatrimonio ?? []
    )
      .filter((i) => i.metodo !== 'puesta_equivalencia')
      .map((i) => {
        const f = detalle.get(i.companyId);
        const m = miembro.get(i.companyId);
        return {
          companyId: i.companyId,
          nombre: i.nombre,
          fechaAdquisicion: i.fechaAdquisicion,
          participacionPct: i.participacionPct,
          costeInversion: i.costeInversion,
          ajusteValorRazonable: m?.ajusteValorRazonable ?? 0,
          patrimonioValorRazonable: i.patrimonioAdquisicion,
          fondoComercio: i.fondoComercio,
          diferenciaNegativa: i.diferenciaNegativa,
          sociosExternosAdquisicion: i.sociosExternosAdquisicion,
          vidaUtilMeses:
            f?.vidaUtilMeses ?? m?.vidaUtilFondoComercioMeses ?? null,
          finVidaUtil: f?.finVidaUtil ?? null,
          amortizacionAnterior: f?.amortizacionAnterior ?? 0,
          amortizacionPeriodo: f?.amortizacionPeriodo ?? 0,
          amortizacionAcumulada: f?.amortizacionAcumulada ?? 0,
          deterioroAnterior: f?.deterioroAnterior ?? 0,
          deterioroPeriodo: f?.deterioroPeriodo ?? 0,
          deterioroAcumulado: f?.deterioroAcumulado ?? 0,
          valorNetoInicio: f?.valorNetoInicio ?? i.fondoComercio,
          valorNetoCierre: f?.valorNetoCierre ?? i.fondoComercio,
          excesoDeterioro: f?.excesoDeterioro ?? 0,
          deterioros: deterioros.filter((d) => d.companyId === i.companyId),
        };
      });
    const total = (k: keyof FondoComercioSociedadDto) =>
      fromCents(sumCents(sociedades.map((s) => toCents(s[k] as number))));
    return {
      grupoId: estados.grupoId,
      desde: p.desde,
      hasta: p.hasta,
      sociedades,
      totales: {
        fondoComercio: total('fondoComercio'),
        amortizacionPeriodo: total('amortizacionPeriodo'),
        deterioroPeriodo: total('deterioroPeriodo'),
        valorNetoCierre: total('valorNetoCierre'),
        diferenciaNegativa: total('diferenciaNegativa'),
        sociosExternos: total('sociosExternosAdquisicion'),
      },
    };
  }

  async registrarDeterioro(
    groupId: string,
    input: DeterioroFondoComercioCreateInput,
  ): Promise<DeterioroFondoComercioDto> {
    const d = deterioroFondoComercioCreateSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    await this.holding.exigirPeriodoAbierto(g.id, d.fecha);
    const p = { desde: d.fecha, hasta: d.fecha };
    const ms = await this.holding.perimetro(g, p);
    const m = ms.find((x) => x.m.memberCompanyId === d.companyId);
    const noAplica = (message: string) =>
      new UnprocessableEntityException({
        code: 'GOODWILL_NOT_APPLICABLE',
        message,
      });
    if (!m) throw noAplica('La sociedad no está en el perímetro en esa fecha');
    if (d.fecha < (m.m.acquisitionDate ?? m.m.startDate)) {
      throw new UnprocessableEntityException({
        code: 'GOODWILL_IMPAIRMENT_DATE_INVALID',
        message: 'El deterioro no puede ser anterior a la toma de control',
      });
    }
    const estados = await this.holding.calcularEstadosGrupo(g.id, p);
    const inv = (estados.inversionPatrimonio ?? []).find(
      (i) => i.companyId === d.companyId,
    );
    if (
      !inv ||
      inv.metodo === 'puesta_equivalencia' ||
      toCents(inv.fondoComercio) <= 0n
    ) {
      throw noAplica('La sociedad no tiene fondo de comercio de consolidación');
    }
    const neto =
      (estados.fondoComercioDetalle ?? []).find(
        (f) => f.companyId === d.companyId,
      )?.valorNetoCierre ?? inv.fondoComercio;
    if (toCents(d.importe) > toCents(neto)) {
      throw new UnprocessableEntityException({
        code: 'GOODWILL_IMPAIRMENT_EXCEEDS',
        message: `El deterioro supera el valor neto del fondo de comercio (${centsToNumeric(toCents(neto))})`,
        valorNeto: neto,
      });
    }
    const { userId } = this.dbs.getContext();
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [n] = await tx
        .insert(goodwillImpairments)
        .values({
          companyId: g.companyId,
          groupId: g.id,
          memberCompanyId: d.companyId,
          impairmentDate: d.fecha,
          amount: d.importe.toFixed(2),
          reason: d.motivo,
          createdBy: userId,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'goodwill_impairment',
        entityId: n.id,
        action: 'create',
        newData: n,
      });
      return n;
    });
    return this.deterioroDto(nuevo);
  }

  async anularDeterioro(
    groupId: string,
    id: string,
    input: AnularDeterioroFondoComercioInput,
    version?: number,
  ): Promise<DeterioroFondoComercioDto> {
    const { motivo } = anularDeterioroFondoComercioSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(goodwillImpairments)
        .where(
          and(
            eq(goodwillImpairments.id, id),
            eq(goodwillImpairments.groupId, g.id),
            eq(goodwillImpairments.companyId, g.companyId),
          ),
        )
        .for('update');
      if (!actual) throw deterioroNoEncontrado();
      verificarVersion(actual.version, version);
      if (actual.status === 'anulado') {
        throw new ConflictException({
          code: 'GOODWILL_IMPAIRMENT_CANCELLED',
          message: 'El deterioro ya está anulado',
        });
      }
      await this.holding.exigirPeriodoAbierto(g.id, actual.impairmentDate);
      const n = await cambiarEstado(
        tx,
        goodwillImpairments,
        'goodwill_impairment',
        id,
        'vigente',
        'anulado',
        { cancelReason: motivo },
        version,
      );
      await this.audit.registrar(tx, {
        entityType: 'goodwill_impairment',
        entityId: id,
        action: 'update',
        oldData: { status: actual.status, version: actual.version },
        newData: { status: n.status, version: n.version, motivo },
      });
      return n;
    });
    return this.deterioroDto(nuevo);
  }

  /* ─────────────────────── estados NOFCAC ─────────────────────── */

  async nofcac(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<EstadosNofcacDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const e = await this.holding.estados(groupId, p);
    if (!e.porCuenta) {
      throw new ConflictException({
        code: 'NOFCAC_SNAPSHOT_SIN_DETALLE',
        message:
          'El cierre de este periodo es anterior a la Fase 18 y no guarda saldos por cuenta',
      });
    }
    const sinEliminacion = e.sociosExternosSinEliminacion ?? 0;
    const calc = estadosNofcac({
      cuentas: e.porCuenta,
      resultadoSociosExternos: e.sociosExternos.resultado,
      reclasificacionSociosExternos: sinEliminacion,
    });
    const avisos: string[] = [];
    if (toCents(sinEliminacion) !== 0n) {
      avisos.push(
        'Hay dependientes con socios externos sin coste de inversión informado: su parte del patrimonio se presenta en A-4 desde las reservas en sociedades consolidadas',
      );
    }
    if (e.descuadreIntercompania) {
      avisos.push(
        'Hay descuadres intercompañía llevados a la cuenta puente 5550',
      );
    }
    if (calc.sinClasificar.length > 0) {
      avisos.push(
        `${calc.sinClasificar.length} cuenta(s) sin epígrafe NOFCAC: ${calc.sinClasificar.map((c) => c.codigo).join(', ')}`,
      );
    }
    if (!calc.cuadraBalance) {
      avisos.push('El balance consolidado no cuadra (activo ≠ PN + pasivo)');
    }
    return {
      grupoId: g.id,
      grupo: g.name,
      desde: p.desde,
      hasta: p.hasta,
      monedaPresentacion: e.monedaPresentacion ?? g.baseCurrency,
      cerrado: e.cerrado,
      avisos,
      ...calc,
    };
  }

  /**
   * Exportación determinista (CSV con BOM o JSON canónico): mismos saldos,
   * mismos bytes. La huella SHA-256 va en la cabecera y en la auditoría.
   */
  async exportarNofcac(
    groupId: string,
    q: ExportarNofcacQuery,
  ): Promise<{
    body: string;
    contentType: string;
    fileName: string;
    sha256: string;
  }> {
    const { formato, ...p } = exportarNofcacQuerySchema.parse(q);
    const n = await this.nofcac(groupId, p);
    const meta = {
      grupo: n.grupo,
      desde: n.desde,
      hasta: n.hasta,
      moneda: n.monedaPresentacion,
    };
    const body =
      formato === 'csv'
        ? estadosNofcacACsv(n, meta)
        : jsonCanonico({
            ...meta,
            marco: 'NOFCAC RD 1159/2010',
            activo: n.activo,
            patrimonioNetoPasivo: n.patrimonioNetoPasivo,
            pyg: n.pyg,
            totales: n.totales,
            cuadraBalance: n.cuadraBalance,
            cuadraPyg: n.cuadraPyg,
            sinClasificar: n.sinClasificar,
          });
    const sha256 = createHash('sha256').update(body, 'utf8').digest('hex');
    await this.dbs.db.transaction((tx) =>
      this.audit.registrar(tx, {
        entityType: 'consolidated_statements',
        entityId: n.grupoId,
        action: 'export',
        meta: { desde: n.desde, hasta: n.hasta, formato, sha256 },
      }),
    );
    return {
      body,
      contentType:
        formato === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/json; charset=utf-8',
      fileName: `nofcac-${n.desde}-${n.hasta}.${formato}`,
      sha256,
    };
  }
}
