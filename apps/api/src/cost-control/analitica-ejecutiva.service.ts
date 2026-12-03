import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  companies,
  contacts,
  escenariosWhatIf,
  invoiceLines,
  invoices,
  projects,
  type EscenarioWhatIfRow,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE29,
  agregarEvm,
  concentracionCostes,
  escenarioWhatIfCreateSchema,
  escenarioWhatIfUpdateSchema,
  escenariosWhatIfQuerySchema,
  evaluarSemaforoObra,
  evmObraDto,
  fromCents,
  huellaWhatIf,
  indicadoresEvmDto,
  jsonCanonico,
  mesesRestantesObra,
  parametrosWhatIfSchema,
  mesDeFechaIso,
  serieEvm,
  simularWhatIf,
  toCents,
  todayIso,
  type BaseWhatIf,
  type BaseWhatIfObra,
  type CuadroEjecutivoDto,
  type CuadroEjecutivoQuery,
  type CuadroEjecutivoSociedadDto,
  type EscenarioWhatIfCreateInput,
  type EscenarioWhatIfDto,
  type EscenarioWhatIfUpdateInput,
  type EscenariosWhatIfQuery,
  type EvmObraDto,
  type FilaEjecutivaObraDto,
  type IndicadoresEvm,
  type ParametrosWhatIf,
  type PartidaConcentracion,
  type ResultadoWhatIf,
  type SemaforoEjecutivo,
  type TotalesEjecutivosDto,
  type VerificacionWhatIfDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import {
  getCorrelationId,
  runWithCorrelation,
} from '../common/request-context';
import {
  condicionVersion,
  falloActualizacion,
  incrementarVersion,
  verificarVersion,
} from '../common/version';
import { DbService } from '../db/db.service';
import { ControlPresupuestarioService } from './control-presupuestario.service';
import { CostControlService } from './cost-control.service';

function esUnicaViolada(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}

const escenarioNoEncontrado = () =>
  new NotFoundException({
    code: CODIGOS_ERROR_FASE29.ESCENARIO_NO_ENCONTRADO,
    message: 'Escenario what-if no encontrado',
  });

const duplicado = (nombre: string) =>
  new ConflictException({
    code: CODIGOS_ERROR_FASE29.ESCENARIO_DUPLICADO,
    message: `Ya existe un escenario llamado «${nombre}»`,
  });

/** Lo que se audita de un escenario (sin la foto ni el resultado completos). */
function escenarioAuditable(r: EscenarioWhatIfRow) {
  return {
    nombre: r.nombre,
    descripcion: r.descripcion,
    alcance: r.alcance,
    projectIds: r.projectIds,
    parametros: r.parametros,
    estado: r.estado,
    huella: r.huella,
    calculadoAt: r.calculadoAt?.toISOString() ?? null,
    version: r.version,
  };
}

function escenarioDto(r: EscenarioWhatIfRow): EscenarioWhatIfDto {
  return {
    id: r.id,
    nombre: r.nombre,
    descripcion: r.descripcion,
    alcance: r.alcance as EscenarioWhatIfDto['alcance'],
    projectIds: r.projectIds as string[],
    parametros: r.parametros as ParametrosWhatIf,
    estado: r.estado as EscenarioWhatIfDto['estado'],
    base: (r.base as BaseWhatIf | null) ?? null,
    resultado: (r.resultado as ResultadoWhatIf | null) ?? null,
    huella: r.huella,
    calculadoAt: r.calculadoAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  };
}

const CERO_SEMAFOROS = (): Record<SemaforoEjecutivo, number> => ({
  verde: 0,
  ambar: 0,
  rojo: 0,
});

const FAMILIAS_COSTE: { clave: string; nombre: string }[] = [
  { clave: 'facturasCompra', nombre: 'Facturas de compra y subcontratas' },
  { clave: 'partesPersonal', nombre: 'Mano de obra (partes aprobados)' },
  { clave: 'partesMaquinaria', nombre: 'Maquinaria (partes aprobados)' },
  { clave: 'almacen', nombre: 'Consumos de almacén' },
  { clave: 'amortizacion', nombre: 'Amortización imputada' },
  { clave: 'avales', nombre: 'Avales' },
];

/**
 * Fase 29 — analítica ejecutiva: EVM por obra y periodo, cuadro ejecutivo
 * multiempresa con semáforos y concentraciones, y escenarios what-if.
 *
 * Todo lo que lee sale de las mismas fuentes que el control de costes y el
 * cuadro de márgenes (coste real solo con partes aprobados) y respeta el
 * perímetro `getObrasAccesibles()`. Los escenarios nunca escriben en tablas
 * reales: solo en `escenarios_what_if`.
 */
@Injectable()
export class AnaliticaEjecutivaService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly costes: CostControlService,
    private readonly control: ControlPresupuestarioService,
  ) {}

  /* ───────────────────────────── EVM ───────────────────────────── */

  async evmObra(projectId: string, periodo?: string): Promise<EvmObraDto> {
    const actual = mesDeFechaIso(todayIso());
    const corte = periodo ?? actual;
    if (corte > actual) {
      throw new BadRequestException({
        code: CODIGOS_ERROR_FASE29.EVM_PERIODO_INVALIDO,
        message: `El periodo de corte ${corte} es posterior al mes en curso (${actual})`,
      });
    }
    // `get` aplica el perímetro (404 fuera de él) y es la fuente del EVM.
    const cc = await this.costes.get(projectId);
    const [p] = await this.dbs.db
      .select({ code: projects.code, name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    const serie = serieEvm(
      cc.curvaS,
      toCents(cc.bac),
      corte,
      corte === actual && cc.origenEac === 'manual' ? toCents(cc.eac) : null,
    );
    return evmObraDto({ projectId, codigo: p!.code, nombre: p!.name }, serie);
  }

  /** Indicadores al corte de una obra (con la EAC manual solo en el mes en curso). */
  private async evmAlCorte(
    projectId: string,
    corte: string,
  ): Promise<IndicadoresEvm> {
    const cc = await this.costes.get(projectId);
    const actual = mesDeFechaIso(todayIso());
    return serieEvm(
      cc.curvaS,
      toCents(cc.bac),
      corte,
      corte >= actual && cc.origenEac === 'manual' ? toCents(cc.eac) : null,
    ).actual;
  }

  /* ─────────────────────── cuadro ejecutivo ─────────────────────── */

  private async sociedades(alcance: 'propia' | 'todas') {
    const ctx = this.dbs.getContext();
    const restringido = ctx.role === 'obra' || ctx.role === 'cliente';
    const filas = await this.dbs.db
      .select({
        id: companies.id,
        nombre: companies.name,
        moneda: companies.functionalCurrency,
      })
      .from(companies)
      .where(
        alcance === 'todas' && !restringido
          ? sql`${companies.id} = ${ctx.companyId} OR ${companies.id} IN (
              select g.company_id from user_company_grants g
              where g.user_id = ${ctx.userId} and g.revoked_at is null)`
          : eq(companies.id, ctx.companyId),
      )
      .orderBy(asc(companies.name));
    return {
      restringido,
      lista: filas.map((c) => ({ ...c, propia: c.id === ctx.companyId })),
    };
  }

  /**
   * Cuadro ejecutivo de la cartera visible: márgenes real y proyectado,
   * desviaciones, EVM, concentraciones y semáforos por sociedad. Con
   * `sociedades=todas`, también las sociedades con permiso de consolidación
   * vigente (cada una con su propio perímetro de obras).
   */
  async cuadro(q: CuadroEjecutivoQuery): Promise<CuadroEjecutivoDto> {
    const ctx = this.dbs.getContext();
    const hoy = todayIso();
    const hasta = q.hasta && q.hasta < hoy ? q.hasta : undefined;
    const corte = mesDeFechaIso(hasta ?? hoy);
    const avisos: string[] = [];
    if (q.hasta && q.hasta > hoy) {
      avisos.push('La fecha de corte es futura: se usa la fecha de hoy');
    }
    const { restringido, lista } = await this.sociedades(
      q.sociedades ?? 'propia',
    );
    if (restringido && q.sociedades === 'todas') {
      avisos.push('Tu rol solo ve las obras asignadas de tu sociedad');
    }
    const correlacion = getCorrelationId() ?? '';
    const resultado: CuadroEjecutivoSociedadDto[] = [];
    const evmGrupo: IndicadoresEvm[] = [];
    for (const s of lista) {
      const { dto, evms } = await runWithCorrelation(
        correlacion,
        () => this.cuadroSociedad(s, { ...q, hasta }, corte),
        { ...ctx, companyId: s.id },
      );
      resultado.push(dto);
      evmGrupo.push(...evms);
    }
    const monedas = new Set(resultado.map((r) => r.moneda));
    let totalGrupo: CuadroEjecutivoDto['totalGrupo'] = null;
    if (resultado.length > 0 && monedas.size === 1) {
      totalGrupo = {
        moneda: resultado[0]!.moneda,
        ...this.sumarTotales(
          resultado.map((r) => r.totales),
          agregarEvm(evmGrupo),
        ),
      };
    } else if (monedas.size > 1) {
      avisos.push(
        'Las sociedades tienen monedas funcionales distintas: no se suma el total del grupo',
      );
    }
    return {
      generadoEn: new Date().toISOString(),
      hasta: hasta ?? null,
      periodoCorte: corte,
      sociedades: resultado,
      totalGrupo,
      avisos,
    };
  }

  private sumarTotales(
    t: TotalesEjecutivosDto[],
    evm: IndicadoresEvm,
  ): TotalesEjecutivosDto {
    const s = (f: (x: TotalesEjecutivosDto) => number) =>
      fromCents(t.reduce((a, x) => a + toCents(f(x)), 0n));
    const conContrato = t.filter((x) => x.contrato !== null);
    const conMargen = t.filter((x) => x.margenProyectado !== null);
    return {
      contrato:
        conContrato.length === 0
          ? null
          : fromCents(
              conContrato.reduce((a, x) => a + toCents(x.contrato!), 0n),
            ),
      presupuestado: s((x) => x.presupuestado),
      costeReal: s((x) => x.costeReal),
      certificado: s((x) => x.certificado),
      cobrado: s((x) => x.cobrado),
      margenReal: s((x) => x.margenReal),
      margenProyectado:
        conMargen.length === 0
          ? null
          : fromCents(
              conMargen.reduce((a, x) => a + toCents(x.margenProyectado!), 0n),
            ),
      evm: indicadoresEvmDto(evm),
    };
  }

  /** Se ejecuta con la identidad apuntando a la sociedad `s`. */
  private async cuadroSociedad(
    s: { id: string; nombre: string; moneda: string; propia: boolean },
    q: CuadroEjecutivoQuery,
    corte: string,
  ): Promise<{ dto: CuadroEjecutivoSociedadDto; evms: IndicadoresEvm[] }> {
    const margenes = await this.control.cuadro({
      hasta: q.hasta,
      q: q.q,
      estado: q.estado,
    });
    const ids = margenes.obras.map((o) => o.projectId);
    const proveedores = await this.costePorProveedor(ids, q.hasta);

    const filas: FilaEjecutivaObraDto[] = [];
    const evms: IndicadoresEvm[] = [];
    for (const o of margenes.obras) {
      const evm = await this.evmAlCorte(o.projectId, corte);
      const conc = concentracionCostes(proveedores.get(o.projectId) ?? []);
      const { semaforo, alertas } = evaluarSemaforoObra({
        cpi: evm.cpi,
        spi: evm.spi,
        contrato: o.contrato === null ? null : toCents(o.contrato),
        margenProyectado:
          o.margenProyectado === null ? null : toCents(o.margenProyectado),
        controlEstado: o.control.estado,
        concentracionMaxBp: conc.maxPesoBp,
      });
      if (q.soloAlertas && alertas.length === 0) continue;
      evms.push(evm);
      filas.push({
        projectId: o.projectId,
        codigo: o.codigo,
        nombre: o.nombre,
        estadoObra: o.estadoObra,
        contrato: o.contrato,
        presupuestado: o.presupuestado,
        costeReal: o.costeReal,
        certificado: o.certificado,
        cobrado: o.cobrado,
        margenReal: o.margenReal,
        margenRealPct: o.margenRealPct,
        margenProyectado: o.margenProyectado,
        margenProyectadoPct: o.margenProyectadoPct,
        desviacion: o.desviacion,
        desviacionPct: o.desviacionPct,
        controlEstado: o.control.estado,
        evm: indicadoresEvmDto(evm),
        semaforo,
        alertas,
      });
    }

    // Concentraciones de la sociedad: proveedores y familias de coste.
    const visibles = new Set(filas.map((f) => f.projectId));
    const porProveedor = new Map<string, PartidaConcentracion>();
    for (const [pid, lista] of proveedores) {
      if (!visibles.has(pid)) continue;
      for (const p of lista) {
        const acc = porProveedor.get(p.clave);
        if (acc) acc.importe += p.importe;
        else porProveedor.set(p.clave, { ...p });
      }
    }
    const obrasVisibles = margenes.obras.filter((o) =>
      visibles.has(o.projectId),
    );
    const familias: PartidaConcentracion[] = FAMILIAS_COSTE.map((f) => ({
      clave: f.clave,
      nombre: f.nombre,
      importe: obrasVisibles.reduce(
        (a, o) =>
          a +
          toCents(
            o.costeRealDesglose[f.clave as keyof typeof o.costeRealDesglose],
          ),
        0n,
      ),
    }));
    const semaforos = CERO_SEMAFOROS();
    for (const f of filas) semaforos[f.semaforo]++;

    const totales = this.sumarTotales(
      filas.map((f) => ({
        contrato: f.contrato,
        presupuestado: f.presupuestado,
        costeReal: f.costeReal,
        certificado: f.certificado,
        cobrado: f.cobrado,
        margenReal: f.margenReal,
        margenProyectado: f.margenProyectado,
        evm: f.evm,
      })),
      agregarEvm(evms),
    );
    return {
      dto: {
        companyId: s.id,
        nombre: s.nombre,
        moneda: s.moneda,
        propia: s.propia,
        obras: filas,
        totales,
        concentraciones: {
          proveedores: concentracionCostes([...porProveedor.values()]).items,
          familias: concentracionCostes(familias).items,
        },
        semaforos,
      },
      evms,
    };
  }

  /** Coste de facturas de compra por obra y proveedor (céntimos), hasta la fecha. */
  private async costePorProveedor(
    ids: string[],
    hasta?: string,
  ): Promise<Map<string, PartidaConcentracion[]>> {
    const mapa = new Map<string, PartidaConcentracion[]>();
    if (ids.length === 0) return mapa;
    const filas = await this.dbs.db
      .select({
        projectId: invoiceLines.projectId,
        contactId: invoices.contactId,
        nombre: contacts.legalName,
        total: sql<string>`coalesce(sum(${invoiceLines.baseAmount}), 0)`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .innerJoin(contacts, eq(invoices.contactId, contacts.id))
      .where(
        and(
          inArray(invoiceLines.projectId, ids),
          eq(invoices.companyId, this.dbs.getCompanyId()),
          eq(invoices.kind, 'compra'),
          ne(invoices.status, 'anulada'),
          isNull(invoices.deletedAt),
          ...(hasta ? [lte(invoices.issueDate, hasta)] : []),
        ),
      )
      .groupBy(invoiceLines.projectId, invoices.contactId, contacts.legalName);
    for (const f of filas) {
      if (!f.projectId) continue;
      const lista = mapa.get(f.projectId) ?? [];
      lista.push({
        clave: f.contactId,
        nombre: f.nombre,
        importe: toCents(f.total),
      });
      mapa.set(f.projectId, lista);
    }
    return mapa;
  }

  /* ──────────────────────── escenarios what-if ──────────────────────── */

  /** 404 si alguna obra no es de la sociedad o queda fuera del perímetro. */
  private async obrasDelEscenario(projectIds: readonly string[]) {
    const companyId = this.dbs.getCompanyId();
    const accesibles = await this.dbs.getObrasAccesibles();
    const fuera =
      accesibles === null
        ? []
        : projectIds.filter((id) => !accesibles.includes(id));
    const filas =
      fuera.length > 0
        ? []
        : await this.dbs.db
            .select()
            .from(projects)
            .where(
              and(
                inArray(projects.id, [...projectIds]),
                eq(projects.companyId, companyId),
                isNull(projects.deletedAt),
              ),
            );
    if (fuera.length > 0 || filas.length !== projectIds.length) {
      throw new NotFoundException({
        code: CODIGOS_ERROR_FASE29.OBRA_NO_ACCESIBLE,
        message: 'Alguna obra del escenario no existe o no es accesible',
      });
    }
    const porId = new Map(filas.map((p) => [p.id, p]));
    return projectIds.map((id) => porId.get(id)!);
  }

  async listarEscenarios(
    query: EscenariosWhatIfQuery,
  ): Promise<EscenarioWhatIfDto[]> {
    const q = escenariosWhatIfQuerySchema.parse(query);
    const filas = await this.dbs.db
      .select()
      .from(escenariosWhatIf)
      .where(
        and(
          eq(escenariosWhatIf.companyId, this.dbs.getCompanyId()),
          ...(q.estado ? [eq(escenariosWhatIf.estado, q.estado)] : []),
        ),
      )
      .orderBy(desc(escenariosWhatIf.updatedAt))
      .limit(q.limite);
    return filas.map(escenarioDto);
  }

  private async fila(id: string): Promise<EscenarioWhatIfRow> {
    const [r] = await this.dbs.db
      .select()
      .from(escenariosWhatIf)
      .where(
        and(
          eq(escenariosWhatIf.id, id),
          eq(escenariosWhatIf.companyId, this.dbs.getCompanyId()),
        ),
      )
      .limit(1);
    if (!r) throw escenarioNoEncontrado();
    return r;
  }

  async obtenerEscenario(id: string): Promise<EscenarioWhatIfDto> {
    return escenarioDto(await this.fila(id));
  }

  async crearEscenario(
    input: EscenarioWhatIfCreateInput,
  ): Promise<EscenarioWhatIfDto> {
    const d = escenarioWhatIfCreateSchema.parse(input);
    const ctx = this.dbs.getContext();
    await this.obrasDelEscenario(d.projectIds);
    try {
      const row = await this.dbs.db.transaction(async (tx) => {
        const [r] = await tx
          .insert(escenariosWhatIf)
          .values({
            companyId: ctx.companyId,
            nombre: d.nombre,
            descripcion: d.descripcion ?? null,
            alcance: d.projectIds.length === 1 ? 'obra' : 'cartera',
            projectIds: d.projectIds,
            parametros: d.parametros,
            createdBy: ctx.userId,
          })
          .returning();
        await this.audit.registrar(tx, {
          entityType: 'escenario_what_if',
          entityId: r!.id,
          action: 'create',
          newData: escenarioAuditable(r!),
        });
        return r!;
      });
      return escenarioDto(row);
    } catch (e) {
      if (esUnicaViolada(e)) throw duplicado(d.nombre);
      throw e;
    }
  }

  /**
   * Cambiar nombre, obras o parámetros vuelve el escenario a borrador: el
   * resultado guardado deja de corresponder a sus parámetros.
   */
  async actualizarEscenario(
    id: string,
    input: EscenarioWhatIfUpdateInput,
    versionEsperada?: number,
  ): Promise<EscenarioWhatIfDto> {
    const d = escenarioWhatIfUpdateSchema.parse(input);
    if (d.projectIds) await this.obrasDelEscenario(d.projectIds);
    const invalida = d.projectIds !== undefined || d.parametros !== undefined;
    try {
      const row = await this.dbs.db.transaction(async (tx) => {
        const previa = await this.bloquear(tx, id);
        verificarVersion(previa.version, versionEsperada);
        const [r] = await tx
          .update(escenariosWhatIf)
          .set({
            ...(d.nombre !== undefined ? { nombre: d.nombre } : {}),
            ...(d.descripcion !== undefined
              ? { descripcion: d.descripcion }
              : {}),
            ...(d.projectIds !== undefined
              ? {
                  projectIds: d.projectIds,
                  alcance: d.projectIds.length === 1 ? 'obra' : 'cartera',
                }
              : {}),
            ...(d.parametros !== undefined ? { parametros: d.parametros } : {}),
            ...(invalida
              ? {
                  estado: 'borrador',
                  base: null,
                  resultado: null,
                  huella: null,
                  calculadoAt: null,
                }
              : {}),
            updatedAt: new Date(),
            version: incrementarVersion(escenariosWhatIf),
          })
          .where(
            and(
              eq(escenariosWhatIf.id, id),
              condicionVersion(escenariosWhatIf, versionEsperada),
            ),
          )
          .returning();
        if (!r) {
          return falloActualizacion(
            tx,
            escenariosWhatIf,
            id,
            versionEsperada,
            escenarioNoEncontrado,
          );
        }
        await this.audit.registrar(tx, {
          entityType: 'escenario_what_if',
          entityId: id,
          action: 'update',
          oldData: escenarioAuditable(previa),
          newData: escenarioAuditable(r),
        });
        return r;
      });
      return escenarioDto(row);
    } catch (e) {
      if (esUnicaViolada(e)) throw duplicado(d.nombre ?? '');
      throw e;
    }
  }

  async eliminarEscenario(id: string, versionEsperada?: number): Promise<void> {
    await this.dbs.db.transaction(async (tx) => {
      const previa = await this.bloquear(tx, id);
      verificarVersion(previa.version, versionEsperada);
      await tx.delete(escenariosWhatIf).where(eq(escenariosWhatIf.id, id));
      await this.audit.registrar(tx, {
        entityType: 'escenario_what_if',
        entityId: id,
        action: 'delete',
        oldData: escenarioAuditable(previa),
      });
    });
  }

  private async bloquear(tx: Tx, id: string): Promise<EscenarioWhatIfRow> {
    const [r] = await tx
      .select()
      .from(escenariosWhatIf)
      .where(
        and(
          eq(escenariosWhatIf.id, id),
          eq(escenariosWhatIf.companyId, this.dbs.getCompanyId()),
        ),
      )
      .for('update');
    if (!r) throw escenarioNoEncontrado();
    return r;
  }

  /** Foto de partida de las obras (solo lectura: no toca datos reales). */
  private async construirBase(
    projectIds: readonly string[],
  ): Promise<BaseWhatIf> {
    const obras = await this.obrasDelEscenario(projectIds);
    const hoy = todayIso();
    const cuadros = await this.control.cuadrosObras(
      this.dbs.db,
      obras.map((o) => ({ id: o.id, contrato: o.contractAmount })),
    );
    const base: BaseWhatIfObra[] = obras.map((o) => {
      const c = cuadros.get(o.id)!;
      const d = c.costeRealDesglose;
      const euros = (...v: number[]) =>
        fromCents(v.reduce((a, x) => a + toCents(x), 0n));
      return {
        projectId: o.id,
        codigo: o.code,
        nombre: o.name,
        contrato: c.contrato,
        presupuestado: c.presupuestado,
        costeReal: c.costeReal,
        costeEstimadoCierre: c.costeEstimadoCierre,
        costeRealFamilias: {
          materiales: euros(d.facturasCompra, d.almacen),
          manoObra: euros(d.partesPersonal),
          maquinaria: euros(d.partesMaquinaria),
          indirectos: euros(d.amortizacion, d.avales),
        },
        certificado: c.certificado,
        cobrado: c.cobrado,
        mesesRestantes: mesesRestantesObra(hoy, o.expectedEnd),
      };
    });
    return { periodoInicial: mesDeFechaIso(hoy), obras: base };
  }

  /**
   * Calcula el escenario sobre la foto actual de sus obras y guarda una
   * instantánea reproducible (foto + parámetros + resultado + huella).
   */
  async calcularEscenario(
    id: string,
    versionEsperada?: number,
  ): Promise<EscenarioWhatIfDto> {
    const actual = await this.fila(id);
    verificarVersion(actual.version, versionEsperada);
    const parametros = parametrosWhatIfSchema.parse(actual.parametros);
    const base = await this.construirBase(actual.projectIds as string[]);
    const resultado = simularWhatIf(base, parametros);
    const huella = huellaWhatIf(base, parametros);
    const row = await this.dbs.db.transaction(async (tx) => {
      const previa = await this.bloquear(tx, id);
      verificarVersion(previa.version, versionEsperada);
      const [r] = await tx
        .update(escenariosWhatIf)
        .set({
          estado: 'calculado',
          base,
          resultado,
          huella,
          calculadoAt: new Date(),
          updatedAt: new Date(),
          version: incrementarVersion(escenariosWhatIf),
        })
        .where(
          and(
            eq(escenariosWhatIf.id, id),
            condicionVersion(escenariosWhatIf, versionEsperada),
          ),
        )
        .returning();
      if (!r) {
        return falloActualizacion(
          tx,
          escenariosWhatIf,
          id,
          versionEsperada,
          escenarioNoEncontrado,
        );
      }
      await this.audit.registrar(tx, {
        entityType: 'escenario_what_if',
        entityId: id,
        action: 'update',
        oldData: escenarioAuditable(previa),
        newData: {
          ...escenarioAuditable(r),
          totales: resultado.totales,
        },
      });
      return r;
    });
    return escenarioDto(row);
  }

  /** Recalcula desde la instantánea guardada y comprueba que coincide. */
  async verificarEscenario(id: string): Promise<VerificacionWhatIfDto> {
    const r = await this.fila(id);
    if (r.estado !== 'calculado' || !r.base || !r.huella) {
      throw new ConflictException({
        code: CODIGOS_ERROR_FASE29.SIN_CALCULAR,
        message: 'El escenario aún no se ha calculado',
      });
    }
    const base = r.base as BaseWhatIf;
    const parametros = parametrosWhatIfSchema.parse(r.parametros);
    const huella = huellaWhatIf(base, parametros);
    const resultado = simularWhatIf(base, parametros);
    const coincide = jsonCanonico(resultado) === jsonCanonico(r.resultado);
    return {
      id,
      reproducible: huella === r.huella && coincide,
      huellaGuardada: r.huella,
      huellaRecalculada: huella,
      resultadoCoincide: coincide,
    };
  }
}
