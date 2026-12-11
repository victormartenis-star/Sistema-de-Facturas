import {
  ConflictException,
  HttpException,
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
  intercompanyTransitAdjustments,
  type CorporateGroup,
  type GoodwillImpairment,
  type IntercompanyElimination,
  type IntercompanyTransitAdjustment,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE23,
  ajusteTransitoDivisa,
  ajusteTransitoIntragrupo,
  casarSaldosIntragrupoDivisa,
  huellaAjusteTransitoDivisa,
  type CasacionDivisaDto,
  type TiposCambioSociedad,
  anularAjusteTransitoSchema,
  aplicarAjustesTransitoSchema,
  casarSaldosIntragrupo,
  claveAjusteTransito,
  compararLineasNofcac,
  ecpnConsolidado,
  efeConsolidado,
  estadosNofcacCompletosACsv,
  huellaAjusteTransito,
  memoriaConsolidada,
  periodoAnterior,
  periodoApertura,
  type AjusteTransitoDto,
  type AnularAjusteTransitoInput,
  type AplicacionAjustesTransitoDto,
  type AplicarAjustesTransitoInput,
  type CasacionSaldosDto,
  type EstadoAjusteTransito,
  type EstadosConsolidadosDto,
  type EstadosNofcacCompletosDto,
  type ParCasacionSaldosDto,
  type PuestaEquivalenciaGrupoDto,
  type PuestaEquivalenciaSociedadDto,
} from '@erp/shared';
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
    if (!inv || toCents(inv.fondoComercio) <= 0n) {
      throw noAplica(
        inv?.metodo === 'puesta_equivalencia'
          ? 'La participación puesta en equivalencia no tiene fondo de comercio implícito'
          : 'La sociedad no tiene fondo de comercio de consolidación',
      );
    }
    // Fase 23: en la puesta en equivalencia se deteriora el fondo de
    // comercio implícito de la participación (NOFCAC art. 56).
    const neto =
      inv.metodo === 'puesta_equivalencia'
        ? ((estados.puestaEquivalenciaDetalle ?? []).find(
            (x) => x.companyId === d.companyId,
          )?.fondoComercioImplicitoNeto ?? inv.fondoComercio)
        : ((estados.fondoComercioDetalle ?? []).find(
            (f) => f.companyId === d.companyId,
          )?.valorNetoCierre ?? inv.fondoComercio);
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
    return this.construirNofcac(g, p, e);
  }

  private construirNofcac(
    g: CorporateGroup,
    p: PeriodoConsolidacion,
    e: EstadosConsolidadosDto,
  ): EstadosNofcacDto {
    const calc = calcularNofcac(e);
    if (!calc) {
      throw new ConflictException({
        code: 'NOFCAC_SNAPSHOT_SIN_DETALLE',
        message:
          'El cierre de este periodo es anterior a la Fase 18 y no guarda saldos por cuenta',
      });
    }
    const sinEliminacion = e.sociosExternosSinEliminacion ?? 0;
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
    const { formato, alcance, ...p } = exportarNofcacQuerySchema.parse(q);
    let body: string;
    let n: {
      grupoId: string;
      grupo: string;
      desde: string;
      hasta: string;
      monedaPresentacion: string;
    };
    if (alcance === 'completo') {
      // Fase 23: comparativa, ECPN, EFE y memoria (sin marcas de tiempo).
      const c = await this.nofcacCompleto(groupId, p);
      n = c;
      const meta = {
        grupo: c.grupo,
        desde: c.desde,
        hasta: c.hasta,
        moneda: c.monedaPresentacion,
        comparativa: c.comparativa
          ? { desde: c.comparativa.desde, hasta: c.comparativa.hasta }
          : null,
      };
      body =
        formato === 'csv'
          ? estadosNofcacCompletosACsv(c, meta)
          : jsonCanonico({
              ...meta,
              marco: 'NOFCAC RD 1159/2010',
              alcance,
              activo: c.activo,
              patrimonioNetoPasivo: c.patrimonioNetoPasivo,
              pyg: c.pyg,
              totales: c.totales,
              cuadraBalance: c.cuadraBalance,
              cuadraPyg: c.cuadraPyg,
              sinClasificar: c.sinClasificar,
              ecpn: c.ecpn,
              efe: c.efe,
              memoria: c.memoria,
              avisos: c.avisos,
            });
    } else {
      const b = await this.nofcac(groupId, p);
      n = b;
      const meta = {
        grupo: b.grupo,
        desde: b.desde,
        hasta: b.hasta,
        moneda: b.monedaPresentacion,
      };
      body =
        formato === 'csv'
          ? estadosNofcacACsv(b, meta)
          : jsonCanonico({
              ...meta,
              marco: 'NOFCAC RD 1159/2010',
              activo: b.activo,
              patrimonioNetoPasivo: b.patrimonioNetoPasivo,
              pyg: b.pyg,
              totales: b.totales,
              cuadraBalance: b.cuadraBalance,
              cuadraPyg: b.cuadraPyg,
              sinClasificar: b.sinClasificar,
            });
    }
    const sha256 = createHash('sha256').update(body, 'utf8').digest('hex');
    await this.dbs.db.transaction((tx) =>
      this.audit.registrar(tx, {
        entityType: 'consolidated_statements',
        entityId: n.grupoId,
        action: 'export',
        meta: {
          desde: n.desde,
          hasta: n.hasta,
          formato,
          sha256,
          ...(alcance === 'completo' && { alcance }),
        },
      }),
    );
    const sufijo = alcance === 'completo' ? '-completo' : '';
    return {
      body,
      contentType:
        formato === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/json; charset=utf-8',
      fileName: `nofcac${sufijo}-${n.desde}-${n.hasta}.${formato}`,
      sha256,
    };
  }

  /* ─────────────── Fase 23: estados NOFCAC completos ─────────────── */

  /**
   * Estados consolidados de otro periodo para comparar o abrir: snapshot si
   * está cerrado, cálculo si no. Null (con aviso) si no hay detalle por
   * cuenta o el periodo no se puede calcular (p. ej. falta un tipo de cambio).
   */
  private async estadosAuxiliares(
    groupId: string,
    p: PeriodoConsolidacion,
    avisos: string[],
    uso: string,
  ): Promise<EstadosConsolidadosDto | null> {
    try {
      const e = await this.holding.estados(groupId, p);
      if (!e.porCuenta) {
        avisos.push(
          `${uso} ${p.desde}/${p.hasta}: el cierre no guarda saldos por cuenta (NOFCAC_COMPARATIVA_SIN_DETALLE)`,
        );
        return null;
      }
      return e;
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() < 500) {
        avisos.push(
          `${uso} ${p.desde}/${p.hasta}: no disponible (${err.message})`,
        );
        return null;
      }
      throw err;
    }
  }

  /**
   * Cuentas anuales consolidadas NOFCAC completas: balance y PyG con el
   * ejercicio anterior (si hay detalle comparable), ECPN y EFE consolidados
   * desde el balance de apertura, y desgloses de la memoria. Lectura pura.
   */
  async nofcacCompleto(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<EstadosNofcacCompletosDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const e = await this.holding.estados(groupId, p);
    const base = this.construirNofcac(g, p, e);
    const avisos = [...base.avisos];
    const pa = periodoAnterior(p);
    const ap = periodoApertura(p);
    const anterior = await this.estadosAuxiliares(
      groupId,
      pa,
      avisos,
      'Comparativa',
    );
    const mismoPeriodo = ap.desde === pa.desde && ap.hasta === pa.hasta;
    const apertura = mismoPeriodo
      ? anterior
      : await this.estadosAuxiliares(groupId, ap, avisos, 'Apertura');
    const calcAnterior = anterior ? calcularNofcac(anterior) : null;
    const calcApertura = apertura ? calcularNofcac(apertura) : null;
    // Hay detalle comparable si el ejercicio anterior tuvo algún saldo.
    const comparable =
      calcAnterior !== null &&
      (anterior?.porCuenta ?? []).some((c) => toCents(c.saldoDeudor) !== 0n);
    if (anterior && !comparable) {
      avisos.push(
        `Comparativa ${pa.desde}/${pa.hasta}: el grupo no tiene saldos en el ejercicio anterior`,
      );
    }
    const prev = comparable ? calcAnterior : null;
    const ecpn = ecpnConsolidado({
      cierre: base.patrimonioNetoPasivo,
      apertura: calcApertura?.patrimonioNetoPasivo ?? null,
      resultadoDominante: e.resultadoAtribuidoDominante,
      resultadoSociosExternos: e.sociosExternos.resultado,
    });
    const efe = efeConsolidado({
      cierre: base,
      apertura: calcApertura,
      resultadoSociosExternos: e.sociosExternos.resultado,
    });
    if (!calcApertura) {
      avisos.push(
        'Sin balance de apertura: el ECPN y el EFE parten de saldos iniciales a cero',
      );
    }
    if (!ecpn.cuadra) {
      avisos.push('El ECPN no concilia con el patrimonio neto del balance');
    }
    if (!efe.cuadra) {
      avisos.push(
        'El EFE no concilia con la variación del efectivo (algún balance no cuadra)',
      );
    }
    return {
      grupoId: g.id,
      grupo: g.name,
      desde: p.desde,
      hasta: p.hasta,
      monedaPresentacion: base.monedaPresentacion,
      cerrado: base.cerrado,
      activo: compararLineasNofcac(base.activo, prev?.activo ?? null),
      patrimonioNetoPasivo: compararLineasNofcac(
        base.patrimonioNetoPasivo,
        prev?.patrimonioNetoPasivo ?? null,
      ),
      pyg: compararLineasNofcac(base.pyg, prev?.pyg ?? null),
      totales: base.totales,
      cuadraBalance: base.cuadraBalance,
      cuadraPyg: base.cuadraPyg,
      sinClasificar: base.sinClasificar,
      comparativa:
        prev && anterior
          ? {
              desde: pa.desde,
              hasta: pa.hasta,
              origen: anterior.cerrado ? 'cierre' : 'calculo',
              totales: prev.totales,
            }
          : null,
      ecpn,
      efe,
      memoria: memoriaConsolidada(e),
      avisos,
    };
  }

  /* ─────────── Fase 23: casación de saldos y partidas en tránsito ─────────── */

  private ajusteTransitoDto(
    a: IntercompanyTransitAdjustment,
  ): AjusteTransitoDto {
    const lineas = a.lines as { cuenta: string; debe: string; haber: string }[];
    return {
      id: a.id,
      desde: a.periodFrom,
      hasta: a.periodTo,
      vendedor: a.sellerCompanyId,
      comprador: a.buyerCompanyId,
      moneda: a.currency,
      cobroEnTransito: Number(a.collectionInTransit),
      pagoEnTransito: Number(a.paymentInTransit),
      lineas: lineas.map((l) => ({
        cuenta: l.cuenta,
        debe: Number(l.debe),
        haber: Number(l.haber),
      })),
      partidas: a.items as AjusteTransitoDto['partidas'],
      estado: a.status as EstadoAjusteTransito,
      motivoAnulacion: a.cancelReason,
      aplicadoEn: a.createdAt.toISOString(),
      version: a.version,
      divisa: a.buyerCurrency
        ? {
            monedaVendedor: a.currency,
            monedaComprador: a.buyerCurrency,
            monedaPresentacion: a.presentationCurrency!,
            tasaVendedor: a.sellerClosingRate!,
            tasaComprador: a.buyerClosingRate!,
            cobroEnTransitoCentimos: toCents(a.collectionInTransit).toString(),
            pagoEnTransitoCentimos: toCents(a.paymentInTransit).toString(),
            diferenciaCambioCentimos: toCents(a.fxDifference).toString(),
          }
        : null,
    };
  }

  /**
   * Fase 40: tipos de cierre de las sociedades de los pares con monedas
   * distintas. Null si falta alguno (la casación lo marca; aplicar lo exige).
   */
  private async tiposCierrePares(
    g: Awaited<ReturnType<HoldingService['cargarGrupo']>>,
    ms: Awaited<ReturnType<HoldingService['perimetro']>>,
    p: PeriodoConsolidacion,
    claves: Iterable<string>,
  ): Promise<Map<string, TiposCambioSociedad> | null> {
    const moneda = new Map(ms.map((x) => [x.m.memberCompanyId, x.moneda]));
    const ids = new Set<string>();
    for (const k of claves) {
      const [v, c] = k.split('|');
      const mv = moneda.get(v) ?? g.baseCurrency;
      const mc = moneda.get(c) ?? g.baseCurrency;
      if (mv !== mc) {
        ids.add(v);
        ids.add(c);
      }
    }
    if (ids.size === 0) return new Map();
    try {
      return await this.holding.tiposPerimetro(
        g,
        ms.filter((x) => ids.has(x.m.memberCompanyId)),
        p,
        ['cierre'],
      );
    } catch (e) {
      const code =
        e instanceof UnprocessableEntityException
          ? (e.getResponse() as { code?: string }).code
          : undefined;
      if (code === 'FX_RATE_MISSING') return null;
      throw e;
    }
  }

  /**
   * Casación de saldos recíprocos por par a `hasta`, documento a documento,
   * con la diferencia explicada al céntimo y la propuesta de ajuste de las
   * partidas en tránsito (solo si ambas sociedades comparten moneda).
   */
  async casacionSaldos(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<CasacionSaldosDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const ms = await this.holding.perimetro(g, p);
    const [docs, aplicados] = await Promise.all([
      this.holding.saldosIntragrupoDocumentos(ms, p),
      this.holding.ajustesTransitoAplicados(g.id, p),
    ]);
    const datos = new Map(ms.map((x) => [x.m.memberCompanyId, x]));
    const porPar = new Map(
      aplicados.map((a) => [
        claveAjusteTransito(a.sellerCompanyId, a.buyerCompanyId),
        a,
      ]),
    );
    const claves = new Set([...docs.keys(), ...porPar.keys()]);
    const tipos = await this.tiposCierrePares(g, ms, p, claves);
    const pares: ParCasacionSaldosDto[] = [];
    for (const k of claves) {
      const [vendedor, comprador] = k.split('|');
      const d = docs.get(k);
      const c = casarSaldosIntragrupo({
        hasta: p.hasta,
        vendedor: d?.vendedor ?? [],
        comprador: d?.comprador ?? [],
        anticiposRecibidos: fromCents(d?.anticiposRecibidos ?? 0n),
        anticiposEntregados: fromCents(d?.anticiposEntregados ?? 0n),
      });
      const monedaVendedor = datos.get(vendedor)?.moneda ?? g.baseCurrency;
      const monedaComprador = datos.get(comprador)?.moneda ?? g.baseCurrency;
      const monedasDistintas = monedaVendedor !== monedaComprador;
      // Fase 40: con monedas distintas se casa en moneda de presentación.
      const tasa = (id: string) => String(tipos?.get(id)?.cierre ?? '1');
      const divisa: CasacionDivisaDto | null =
        monedasDistintas && tipos
          ? {
              monedaPresentacion: g.baseCurrency,
              ...casarSaldosIntragrupoDivisa({
                hasta: p.hasta,
                vendedor: d?.vendedor ?? [],
                comprador: d?.comprador ?? [],
                tasaVendedor: tasa(vendedor),
                tasaComprador: tasa(comprador),
              }),
            }
          : null;
      const ajuste = monedasDistintas
        ? divisa
          ? ajusteTransitoDivisa({
              concepto: 'Partidas en tránsito y diferencia de cambio',
              cobroEnTransitoPresentacionCentimos:
                divisa.cobroEnTransitoPresentacionCentimos,
              pagoEnTransitoPresentacionCentimos:
                divisa.pagoEnTransitoPresentacionCentimos,
              diferenciaCambioCentimos: divisa.diferenciaCambioCentimos,
            })
          : null
        : ajusteTransitoIntragrupo({
            concepto: 'Partidas en tránsito',
            cobroEnTransito: c.cobroEnTransito,
            pagoEnTransito: c.pagoEnTransito,
          });
      const propuesta = ajuste
        ? {
            cobroEnTransito: divisa
              ? fromCents(BigInt(divisa.cobroEnTransitoCentimos))
              : c.cobroEnTransito,
            pagoEnTransito: divisa
              ? fromCents(BigInt(divisa.pagoEnTransitoCentimos))
              : c.pagoEnTransito,
            lineas: ajuste.lineas.map((l) => ({
              cuenta: l.cuenta,
              debe: Number(l.debe),
              haber: Number(l.haber),
            })),
          }
        : null;
      const aplicado = porPar.get(k) ?? null;
      const huellaPropuesta = !propuesta
        ? null
        : divisa
          ? huellaAjusteTransitoDivisa({
              monedaVendedor,
              monedaComprador,
              tasaVendedor: divisa.tasaVendedor,
              tasaComprador: divisa.tasaComprador,
              cobroEnTransitoCentimos: divisa.cobroEnTransitoCentimos,
              pagoEnTransitoCentimos: divisa.pagoEnTransitoCentimos,
              diferenciaCambioCentimos: divisa.diferenciaCambioCentimos,
            })
          : huellaAjusteTransito({ ...propuesta, moneda: monedaVendedor });
      const anticipos =
        toCents(c.anticiposRecibidos) !== 0n ||
        toCents(c.anticiposEntregados) !== 0n;
      if (c.partidas.length === 0 && !aplicado && !anticipos) continue;
      pares.push({
        vendedor,
        vendedorNombre: datos.get(vendedor)?.nombre ?? vendedor,
        comprador,
        compradorNombre: datos.get(comprador)?.nombre ?? comprador,
        monedaVendedor,
        monedaComprador,
        monedasDistintas,
        divisa,
        faltaTipoCierre: monedasDistintas && !tipos,
        ...c,
        propuesta,
        aplicado: aplicado ? this.ajusteTransitoDto(aplicado) : null,
        aplicadoDesfasado:
          aplicado !== null && aplicado.fingerprint !== huellaPropuesta,
      });
    }
    pares.sort((a, b) =>
      `${a.vendedorNombre}|${a.compradorNombre}`.localeCompare(
        `${b.vendedorNombre}|${b.compradorNombre}`,
        'es',
      ),
    );
    const suma = (f: (x: ParCasacionSaldosDto) => number) =>
      fromCents(sumCents(pares.map((x) => toCents(f(x)))));
    return {
      grupoId: g.id,
      desde: p.desde,
      hasta: p.hasta,
      pares,
      conDiferencias: pares.some((x) => toCents(x.diferencia) !== 0n),
      totales: {
        cobrar: suma((x) => x.cobrar),
        pagar: suma((x) => x.pagar),
        diferencia: suma((x) => x.diferencia),
        cobroEnTransito: suma((x) => x.cobroEnTransito),
        pagoEnTransito: suma((x) => x.pagoEnTransito),
        diferenciaAnticipos: suma((x) => x.diferenciaAnticipos),
      },
    };
  }

  async ajustesTransito(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<AjusteTransitoDto[]> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    await this.holding.perimetro(g, p);
    const filas = await this.dbs.db
      .select()
      .from(intercompanyTransitAdjustments)
      .where(
        and(
          eq(intercompanyTransitAdjustments.companyId, g.companyId),
          eq(intercompanyTransitAdjustments.groupId, g.id),
          eq(intercompanyTransitAdjustments.periodFrom, p.desde),
          eq(intercompanyTransitAdjustments.periodTo, p.hasta),
        ),
      )
      .orderBy(
        asc(intercompanyTransitAdjustments.status),
        asc(intercompanyTransitAdjustments.sellerCompanyId),
        asc(intercompanyTransitAdjustments.buyerCompanyId),
        desc(intercompanyTransitAdjustments.createdAt),
      );
    return filas.map((a) => this.ajusteTransitoDto(a));
  }

  /**
   * Aplica (persiste) el ajuste de partidas en tránsito de cada par entre
   * sociedades integradas. Idempotente por huella (importes y moneda): lo
   * igual no se toca, lo que cambió se sustituye, lo que ya no procede se
   * anula. Como el ajuste cambia los saldos a casar, la eliminación de
   * saldos aplicada del mismo par se anula en la misma transacción (se
   * vuelve a aplicar con los saldos nuevos): nunca se cuenta dos veces.
   */
  async aplicarAjustesTransito(
    groupId: string,
    input: AplicarAjustesTransitoInput,
  ): Promise<AplicacionAjustesTransitoDto> {
    const p = aplicarAjustesTransitoSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    await this.holding.exigirPeriodoAbierto(g.id, p.desde);
    await this.holding.exigirPeriodoAbierto(g.id, p.hasta);
    const ms = await this.holding.perimetro(g, p);
    const integrada = new Set(
      ms
        .filter((x) => x.m.method !== 'puesta_equivalencia')
        .map((x) => x.m.memberCompanyId),
    );
    const casacion = await this.casacionSaldos(groupId, p);
    const integrados = casacion.pares.filter(
      (x) => integrada.has(x.vendedor) && integrada.has(x.comprador),
    );
    // Fase 40: un par en divisa sin tipo de cierre no se puede ajustar.
    const sinTipo = integrados.filter((x) => x.faltaTipoCierre);
    if (sinTipo.length > 0) {
      throw new UnprocessableEntityException({
        code: 'FX_RATE_MISSING',
        message: `Falta el tipo de cierre de consolidación a ${p.hasta} para casar en divisa: ${sinTipo
          .map(
            (x) =>
              `${x.vendedorNombre} (${x.monedaVendedor}) → ${x.compradorNombre} (${x.monedaComprador})`,
          )
          .join('; ')}`,
        pares: sinTipo.map((x) => ({
          vendedor: x.vendedor,
          comprador: x.comprador,
        })),
      });
    }
    const conTransito = integrados.filter((x) =>
      x.divisa
        ? x.propuesta !== null
        : toCents(x.cobroEnTransito) > 0n || toCents(x.pagoEnTransito) > 0n,
    );
    const propuestas = conTransito.map((x) => ({
      clave: claveAjusteTransito(x.vendedor, x.comprador),
      huella: x.divisa
        ? huellaAjusteTransitoDivisa({
            monedaVendedor: x.monedaVendedor,
            monedaComprador: x.monedaComprador,
            tasaVendedor: x.divisa.tasaVendedor,
            tasaComprador: x.divisa.tasaComprador,
            cobroEnTransitoCentimos: x.divisa.cobroEnTransitoCentimos,
            pagoEnTransitoCentimos: x.divisa.pagoEnTransitoCentimos,
            diferenciaCambioCentimos: x.divisa.diferenciaCambioCentimos,
          })
        : huellaAjusteTransito({
            cobroEnTransito: x.cobroEnTransito,
            pagoEnTransito: x.pagoEnTransito,
            moneda: x.monedaVendedor,
          }),
      par: x,
    }));
    const { userId } = this.dbs.getContext();
    const r = await this.dbs.db.transaction(async (tx) => {
      // Serializa las ejecuciones del grupo (también con las eliminaciones).
      await tx
        .select({ id: corporateGroups.id })
        .from(corporateGroups)
        .where(eq(corporateGroups.id, g.id))
        .for('update');
      const vigentes = await tx
        .select()
        .from(intercompanyTransitAdjustments)
        .where(
          and(
            eq(intercompanyTransitAdjustments.groupId, g.id),
            eq(intercompanyTransitAdjustments.periodFrom, p.desde),
            eq(intercompanyTransitAdjustments.periodTo, p.hasta),
            eq(intercompanyTransitAdjustments.status, 'aplicado'),
          ),
        );
      const plan = planEliminacionesIntragrupo(
        vigentes.map((a) => ({
          id: a.id,
          clave: claveAjusteTransito(a.sellerCompanyId, a.buyerCompanyId),
          huella: a.fingerprint,
        })),
        propuestas,
      );
      const anular = async (id: string, motivo: string) => {
        const antes = vigentes.find((a) => a.id === id)!;
        const nuevo = await cambiarEstado(
          tx,
          intercompanyTransitAdjustments,
          'intercompany_transit_adjustment',
          id,
          'aplicado',
          'anulado',
          { cancelReason: motivo },
        );
        await this.audit.registrar(tx, {
          entityType: 'intercompany_transit_adjustment',
          entityId: id,
          action: 'update',
          oldData: { status: antes.status, version: antes.version },
          newData: { status: nuevo.status, version: nuevo.version, motivo },
        });
      };
      for (const s of plan.sustituir) {
        await anular(s.id, 'Sustituido al volver a aplicar con datos nuevos');
      }
      for (const a of plan.anular) {
        await anular(a.id, 'Ya no procede al volver a aplicar');
      }
      const aCrear = new Set([
        ...plan.crear,
        ...plan.sustituir.map((s) => s.clave),
      ]);
      for (const x of propuestas.filter((c) => aCrear.has(c.clave))) {
        const par = x.par;
        const dv = par.divisa;
        const ajuste = dv
          ? ajusteTransitoDivisa({
              concepto: 'Partidas en tránsito y diferencia de cambio',
              cobroEnTransitoPresentacionCentimos:
                dv.cobroEnTransitoPresentacionCentimos,
              pagoEnTransitoPresentacionCentimos:
                dv.pagoEnTransitoPresentacionCentimos,
              diferenciaCambioCentimos: dv.diferenciaCambioCentimos,
            })!
          : ajusteTransitoIntragrupo({
              concepto: 'Partidas en tránsito',
              cobroEnTransito: par.cobroEnTransito,
              pagoEnTransito: par.pagoEnTransito,
            })!;
        const valoresDivisa = dv
          ? {
              buyerCurrency: par.monedaComprador,
              presentationCurrency: dv.monedaPresentacion,
              sellerClosingRate: dv.tasaVendedor,
              buyerClosingRate: dv.tasaComprador,
              fxDifference: centsToNumeric(BigInt(dv.diferenciaCambioCentimos)),
              collectionInTransit: centsToNumeric(
                BigInt(dv.cobroEnTransitoCentimos),
              ),
              paymentInTransit: centsToNumeric(
                BigInt(dv.pagoEnTransitoCentimos),
              ),
              items: dv.partidas
                .filter((y) => y.clase !== 'casada')
                .map((y) => ({
                  numero: y.numero,
                  clase: y.clase,
                  instrumento: y.instrumento,
                  fechaMovimiento: y.fechaMovimiento,
                  importe: fromCents(BigInt(y.impactoCentimos)),
                })),
            }
          : {};
        const [nuevo] = await tx
          .insert(intercompanyTransitAdjustments)
          .values({
            companyId: g.companyId,
            groupId: g.id,
            periodFrom: p.desde,
            periodTo: p.hasta,
            sellerCompanyId: par.vendedor,
            buyerCompanyId: par.comprador,
            currency: par.monedaVendedor,
            collectionInTransit: centsToNumeric(toCents(par.cobroEnTransito)),
            paymentInTransit: centsToNumeric(toCents(par.pagoEnTransito)),
            lines: ajuste.lineas,
            items: par.partidas
              .filter(
                (y) =>
                  y.clase === 'cobro_en_transito' ||
                  y.clase === 'pago_en_transito',
              )
              .map((y) => ({
                numero: y.numero,
                clase: y.clase,
                instrumento: y.instrumento,
                fechaMovimiento: y.fechaMovimiento,
                importe: y.impacto,
              })),
            fingerprint: x.huella,
            createdBy: userId,
            ...valoresDivisa,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'intercompany_transit_adjustment',
          entityId: nuevo.id,
          action: 'create',
          newData: nuevo,
        });
      }
      // Pares cuyo tránsito cambió: su eliminación de saldos aplicada queda
      // desfasada y se anula (se recalcula en vivo o se vuelve a aplicar).
      const cambiados = new Set([
        ...aCrear,
        ...plan.anular.map((a) => a.clave),
      ]);
      let eliminacionesAnuladas = 0;
      if (cambiados.size > 0) {
        const saldos = await tx
          .select()
          .from(intercompanyEliminations)
          .where(
            and(
              eq(intercompanyEliminations.groupId, g.id),
              eq(intercompanyEliminations.periodFrom, p.desde),
              eq(intercompanyEliminations.periodTo, p.hasta),
              eq(intercompanyEliminations.kind, 'saldos'),
              eq(intercompanyEliminations.status, 'aplicada'),
            ),
          );
        for (const e of saldos) {
          if (
            !cambiados.has(
              claveAjusteTransito(e.sellerCompanyId, e.buyerCompanyId),
            )
          )
            continue;
          const motivo =
            'Desfasada por un ajuste de partidas en tránsito del mismo par';
          const n = await cambiarEstado(
            tx,
            intercompanyEliminations,
            'intercompany_elimination',
            e.id,
            'aplicada',
            'anulada',
            { cancelReason: motivo },
          );
          await this.audit.registrar(tx, {
            entityType: 'intercompany_elimination',
            entityId: e.id,
            action: 'update',
            oldData: { status: e.status, version: e.version },
            newData: { status: n.status, version: n.version, motivo },
          });
          eliminacionesAnuladas++;
        }
      }
      return { plan, eliminacionesAnuladas };
    });
    return {
      grupoId: g.id,
      desde: p.desde,
      hasta: p.hasta,
      creados: r.plan.crear.length,
      sustituidos: r.plan.sustituir.length,
      sinCambios: r.plan.sinCambios.length,
      anulados: r.plan.anular.length,
      eliminacionesSaldosAnuladas: r.eliminacionesAnuladas,
      ajustes: (await this.ajustesTransito(groupId, p)).filter(
        (a) => a.estado === 'aplicado',
      ),
    };
  }

  async anularAjusteTransito(
    groupId: string,
    id: string,
    input: AnularAjusteTransitoInput,
    version?: number,
  ): Promise<AjusteTransitoDto> {
    const { motivo } = anularAjusteTransitoSchema.parse(input);
    const g = await this.holding.cargarGrupo(groupId);
    const nuevo = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(intercompanyTransitAdjustments)
        .where(
          and(
            eq(intercompanyTransitAdjustments.id, id),
            eq(intercompanyTransitAdjustments.groupId, g.id),
            eq(intercompanyTransitAdjustments.companyId, g.companyId),
          ),
        )
        .for('update');
      if (!actual) {
        throw new NotFoundException({
          code: CODIGOS_ERROR_FASE23.TRANSITO_NO_ENCONTRADO,
          message: 'Ajuste de partidas en tránsito no encontrado',
        });
      }
      verificarVersion(actual.version, version);
      if (actual.status === 'anulado') {
        throw new ConflictException({
          code: CODIGOS_ERROR_FASE23.TRANSITO_ANULADO,
          message: 'El ajuste de partidas en tránsito ya está anulado',
        });
      }
      await this.holding.exigirPeriodoAbierto(g.id, actual.periodFrom);
      await this.holding.exigirPeriodoAbierto(g.id, actual.periodTo);
      const n = await cambiarEstado(
        tx,
        intercompanyTransitAdjustments,
        'intercompany_transit_adjustment',
        id,
        'aplicado',
        'anulado',
        { cancelReason: motivo },
        version,
      );
      await this.audit.registrar(tx, {
        entityType: 'intercompany_transit_adjustment',
        entityId: id,
        action: 'update',
        oldData: { status: actual.status, version: actual.version },
        newData: { status: n.status, version: n.version, motivo },
      });
      return n;
    });
    return this.ajusteTransitoDto(nuevo);
  }

  /* ─────────────── Fase 23: puesta en equivalencia ─────────────── */

  /**
   * Participaciones puestas en equivalencia: plusvalías asignadas, fondo de
   * comercio implícito, su amortización y deterioro y el valor de la
   * participación. Un periodo cerrado sale de su snapshot.
   */
  async puestaEquivalencia(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<PuestaEquivalenciaGrupoDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const [estados, deterioros] = await Promise.all([
      this.holding.estados(groupId, p),
      this.deterioros(groupId),
    ]);
    const grupo = await this.holding.grupo(groupId);
    const miembro = new Map(grupo.miembros.map((m) => [m.companyId, m]));
    const detalle = new Map(
      (estados.puestaEquivalenciaDetalle ?? []).map((x) => [x.companyId, x]),
    );
    const sociedades: PuestaEquivalenciaSociedadDto[] = (
      estados.inversionPatrimonio ?? []
    )
      .filter((i) => i.metodo === 'puesta_equivalencia')
      .map((i) => {
        const x = detalle.get(i.companyId);
        const m = miembro.get(i.companyId);
        const plusvalias = m?.ajusteValorRazonable ?? 0;
        const valor = i.valorPuestaEquivalencia ?? 0;
        const resultado = i.resultadoPuestaEquivalencia ?? 0;
        const { ajustes: _a, ...calc } = x ?? {
          ajustes: [],
          companyId: i.companyId,
          participacionPct: i.participacionPct,
          costeInversion: i.costeInversion,
          patrimonioAdquisicion: fromCents(
            toCents(i.patrimonioAdquisicion) - toCents(plusvalias),
          ),
          plusvaliasAsignadas: fromCents(
            (toCents(plusvalias) * toCents(i.participacionPct) + 5_000n) /
              10_000n,
          ),
          fondoComercioImplicito: i.fondoComercio,
          diferenciaNegativa: i.diferenciaNegativa,
          vidaUtilPlusvaliasMeses: m?.vidaUtilPlusvaliasMeses ?? null,
          vidaUtilFondoComercioMeses: m?.vidaUtilFondoComercioMeses ?? null,
          amortizacionPlusvaliasAnterior: 0,
          amortizacionPlusvaliasPeriodo: 0,
          amortizacionPlusvaliasAcumulada: 0,
          amortizacionFondoComercioAnterior: 0,
          amortizacionFondoComercioPeriodo: 0,
          amortizacionFondoComercioAcumulada: 0,
          deterioroAnterior: 0,
          deterioroPeriodo: 0,
          deterioroAcumulado: 0,
          excesoDeterioro: 0,
          fondoComercioImplicitoNeto: i.fondoComercio,
          plusvaliasNetas: 0,
          valorAntesAjustes: valor,
          valorParticipacion: valor,
          resultadoParticipacion: resultado,
          resultadoAtribuido: resultado,
        };
        return {
          ...calc,
          nombre: i.nombre,
          fechaAdquisicion: i.fechaAdquisicion,
          deterioros: deterioros
            .filter((d) => d.companyId === i.companyId)
            .map((d) => ({
              id: d.id,
              fecha: d.fecha,
              importe: d.importe,
              motivo: d.motivo,
              estado: d.estado,
              version: d.version,
            })),
        };
      });
    const total = (f: (s: PuestaEquivalenciaSociedadDto) => number) =>
      fromCents(sumCents(sociedades.map((s) => toCents(f(s)))));
    return {
      grupoId: estados.grupoId,
      desde: p.desde,
      hasta: p.hasta,
      sociedades,
      totales: {
        valorParticipacion: total((s) => s.valorParticipacion),
        fondoComercioImplicito: total((s) => s.fondoComercioImplicito),
        plusvaliasAsignadas: total((s) => s.plusvaliasAsignadas),
        amortizacionPeriodo: total((s) =>
          fromCents(
            toCents(s.amortizacionPlusvaliasPeriodo) +
              toCents(s.amortizacionFondoComercioPeriodo),
          ),
        ),
        deterioroPeriodo: total((s) => s.deterioroPeriodo),
        resultadoAtribuido: total((s) => s.resultadoAtribuido),
      },
    };
  }
}

/** Estados NOFCAC de unos estados consolidados; null sin detalle por cuenta. */
function calcularNofcac(e: EstadosConsolidadosDto) {
  if (!e.porCuenta) return null;
  return estadosNofcac({
    cuentas: e.porCuenta,
    resultadoSociosExternos: e.sociosExternos.resultado,
    reclasificacionSociosExternos: e.sociosExternosSinEliminacion ?? 0,
  });
}
