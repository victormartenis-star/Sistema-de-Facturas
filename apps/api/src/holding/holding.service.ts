import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql, SQL } from 'drizzle-orm';
import {
  companies,
  consolidationAdjustments,
  consolidationClosings,
  corporateGroupMembers,
  corporateGroups,
  goodwillImpairments,
  intercompanyEliminations,
  intercompanyTransitAdjustments,
  journalEntryLines,
  ledgerAccounts,
  userCompanyGrants,
  users,
  type Company,
  type IntercompanyTransitAdjustment,
  type ConsolidationAdjustment,
  type CorporateGroup,
  type CorporateGroupMember,
  type Tx,
} from '@erp/db';
import {
  cuentaRecurrentePorDefecto,
  CUENTA_AJUSTE_VALOR_RAZONABLE,
  CUENTA_INVERSION_GRUPO,
  CUENTA_PATRIMONIO_ELIMINADO,
  amortizacionFondoComercio,
  amortizacionPuestaEquivalencia,
  ajusteTransitoIntragrupo,
  escalarAjuste,
  type DocumentoSaldoIntragrupo,
  type PuestaEquivalenciaCalculo,
  applyPct,
  claveEliminacionIntragrupo,
  saldosConsolidadosPorCuenta,
  type DocumentoIntragrupo,
  type FondoComercioCalculo,
  type TipoEliminacionIntragrupo,
  ajusteConsolidacionCreateSchema,
  anularAjusteSchema,
  consolidarEstados,
  convertirImporte,
  convertirSaldosMoneda,
  eliminacionInversionPatrimonio,
  ErrorCadenaParticipacion,
  fraccionAPorcentaje,
  participacionesEfectivas,
  sociosExternosIndirectos,
  type ParticipacionEfectiva,
  type ParticipacionesGrupoDto,
  eliminacionesIntragrupo,
  patrimonioNetoDeSaldos,
  planContableBase,
  seleccionarTipoCambio,
  sociedadCreateSchema,
  sociedadUpdateSchema,
  type ConversionSociedadDto,
  type InversionPatrimonioDto,
  type SociedadCreateInput,
  type SociedadDto,
  type SociedadUpdateInput,
  type TipoCambioConsolidacion,
  type TipoCambioRegistro,
  type TiposCambioSociedad,
  grupoCreateSchema,
  grupoUpdateSchema,
  miembroCreateSchema,
  miembroUpdateSchema,
  periodoConsolidacionSchema,
  permisoConsolidacionSchema,
  posicionTesoreriaGrupo,
  toCents,
  toScaled,
  fromCents,
  sumCents,
  type AjusteConsolidacion,
  type AjusteConsolidacionCreateInput,
  type AjusteConsolidacionDto,
  type AnularAjusteInput,
  type CierreConsolidacionDto,
  type EstadosConsolidadosDto,
  type GrupoCreateInput,
  type GrupoDto,
  type GrupoUpdateInput,
  type MetodoConsolidacion,
  type MiembroCreateInput,
  type MiembroGrupoDto,
  type MiembroUpdateInput,
  type OperacionesIntragrupo,
  type PeriodoConsolidacion,
  type PermisoConsolidacionDto,
  type PermisoConsolidacionInput,
  type SaldoCuenta,
  type SociedadAccesibleDto,
  type TesoreriaGrupoDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import { cambiarEstado } from '../common/cambiar-estado';
import { verificarVersion } from '../common/version';
import { DbService } from '../db/db.service';
import { TiposCambioService } from './tipos-cambio.service';

/** La matriz forma parte de su grupo desde siempre. */
const ALTA_MATRIZ = '1900-01-01';
/** Facturas que cuentan como operación registrada. */
const ESTADOS_FACTURA = sql`('aprobada', 'pagada', 'rectificada')`;
/** NIF normalizado (solo letras y dígitos, en mayúsculas). */
const nifNorm = (col: SQL) =>
  sql`upper(regexp_replace(coalesce(${col}, ''), '[^A-Za-z0-9]', '', 'g'))`;
function normalizarNif(nif: string): string {
  return nif.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}
const lista = (ids: readonly string[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/**
 * Fase 23: descuenta de los saldos recíprocos de cada par las partidas en
 * tránsito ya ajustadas (importes brutos en la moneda común del par).
 */
function descontarTransito(
  pares: readonly OperacionesIntragrupo[],
  transitos: readonly IntercompanyTransitAdjustment[],
): OperacionesIntragrupo[] {
  const porPar = new Map(
    transitos.map((t) => [`${t.sellerCompanyId}|${t.buyerCompanyId}`, t]),
  );
  return pares.map((o) => {
    const t = porPar.get(`${o.vendedor}|${o.comprador}`);
    if (!t) return o;
    return {
      ...o,
      cobrar: fromCents(toCents(o.cobrar) - toCents(t.collectionInTransit)),
      pagar: fromCents(toCents(o.pagar) - toCents(t.paymentInTransit)),
    };
  });
}

const grupoNoEncontrado = () =>
  new NotFoundException({
    code: 'HOLDING_NOT_FOUND',
    message: 'Grupo no encontrado',
  });

export interface MiembroCargado {
  m: CorporateGroupMember;
  nombre: string;
  nif: string;
  /** Moneda funcional de la sociedad. */
  moneda: string;
}

/** Titular directo normalizado: la dominante se guarda como null. */
function titularNormalizado(
  g: { companyId: string },
  titular: string | null | undefined,
): string | null {
  return !titular || titular === g.companyId ? null : titular;
}

/** Campos de inversión–PN tal como llegan del alta o la edición. */
interface InversionInput {
  fechaAdquisicion?: string | null;
  costeInversion?: number | null;
  cuentaInversion?: string | null;
  patrimonioAdquisicion?: number | null;
  ajusteValorRazonable?: number | null;
}

/** Propuesta viva de eliminación intragrupo de un par y tipo. */
export interface EliminacionPropuesta {
  vendedor: string;
  comprador: string;
  tipo: TipoEliminacionIntragrupo;
  clave: string;
  ajuste: AjusteConsolidacion;
}

const num2 = (v: number | null | undefined) =>
  v === null || v === undefined ? null : v.toFixed(2);
const numODto = (v: string | null) => (v === null ? null : Number(v));

const sociedadNoEncontrada = () =>
  new NotFoundException({
    code: 'GROUP_COMPANY_NOT_FOUND',
    message: 'Sociedad no encontrada o no gestionada por tu sociedad',
  });

/**
 * La puesta en equivalencia necesita el coste de la participación; la
 * cuenta o el PN de adquisición sin coste no tienen sentido.
 */
function validarInversion(metodo: MetodoConsolidacion, d: InversionInput) {
  const coste = d.costeInversion ?? null;
  if (metodo === 'puesta_equivalencia' && coste === null) {
    throw new UnprocessableEntityException({
      code: 'CONSOLIDATION_INVESTMENT_REQUIRED',
      message:
        'La puesta en equivalencia exige el coste de la inversión (costeInversion)',
    });
  }
  if (
    coste === null &&
    ((d.cuentaInversion ?? null) !== null ||
      (d.patrimonioAdquisicion ?? null) !== null ||
      (d.ajusteValorRazonable ?? null) !== null)
  ) {
    throw new UnprocessableEntityException({
      code: 'CONSOLIDATION_INVESTMENT_INVALID',
      message:
        'La cuenta de inversión, el patrimonio de adquisición y el ajuste a valor razonable requieren el coste de la inversión',
    });
  }
}

/**
 * Consolidación de grupo / holding (SAP Group Reporting, Oracle FCC).
 *
 * Aislamiento: el grupo pertenece a la matriz (la empresa del usuario) y cada
 * sociedad integrada que no sea la propia exige un permiso de consolidación
 * vigente concedido por SU admin (`user_company_grants`). Se comprueba al
 * integrarla y en CADA lectura: un permiso revocado corta el acceso al
 * instante (`HOLDING_COMPANY_ACCESS_DENIED`, 403). Las lecturas filtran
 * explícitamente por `company_id` de las sociedades autorizadas.
 */
@Injectable()
export class HoldingService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly tiposCambio: TiposCambioService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  /* ─────────────────────────── accesos ─────────────────────────── */

  async sociedadesAccesibles(): Promise<SociedadAccesibleDto[]> {
    const { userId, companyId } = this.ctx();
    const filas = await this.dbs.db
      .select({
        id: companies.id,
        nombre: companies.name,
        nif: companies.taxId,
        moneda: companies.functionalCurrency,
      })
      .from(companies)
      .where(
        sql`${companies.id} = ${companyId} OR ${companies.id} IN (
          select g.company_id from user_company_grants g
          where g.user_id = ${userId} and g.revoked_at is null)`,
      )
      .orderBy(asc(companies.name));
    return filas.map((c) => ({
      companyId: c.id,
      nombre: c.nombre,
      nif: c.nif,
      propia: c.id === companyId,
      monedaFuncional: c.moneda,
    }));
  }

  /** 403 si alguna sociedad no es la propia ni está autorizada. */
  async exigirAcceso(ids: readonly string[]): Promise<void> {
    const accesibles = new Set(
      (await this.sociedadesAccesibles()).map((s) => s.companyId),
    );
    const faltan = [...new Set(ids)].filter((id) => !accesibles.has(id));
    if (faltan.length > 0) {
      throw new ForbiddenException({
        code: 'HOLDING_COMPANY_ACCESS_DENIED',
        message:
          'No tienes permiso de consolidación sobre todas las sociedades del grupo: pide al administrador de cada una que te lo conceda',
        sociedades: faltan,
      });
    }
  }

  async permisos(): Promise<PermisoConsolidacionDto[]> {
    const { companyId } = this.ctx();
    const filas = await this.dbs.db
      .select({
        g: userCompanyGrants,
        email: users.email,
        nombre: users.fullName,
        sociedad: companies.name,
      })
      .from(userCompanyGrants)
      .innerJoin(users, eq(users.id, userCompanyGrants.userId))
      .innerJoin(companies, eq(companies.id, users.companyId))
      .where(eq(userCompanyGrants.companyId, companyId))
      .orderBy(desc(userCompanyGrants.grantedAt));
    return filas.map((f) => ({
      id: f.g.id,
      userId: f.g.userId,
      email: f.email,
      nombreUsuario: f.nombre,
      sociedadUsuario: f.sociedad,
      concedidoEn: f.g.grantedAt.toISOString(),
      revocadoEn: f.g.revokedAt?.toISOString() ?? null,
    }));
  }

  /** El admin de la sociedad concede a un usuario de OTRA sociedad acceso a la suya. */
  async conceder(input: PermisoConsolidacionInput) {
    const { email } = permisoConsolidacionSchema.parse(input);
    const { companyId, userId } = this.ctx();
    await this.dbs.db.transaction(async (tx) => {
      const [u] = await tx
        .select({ id: users.id, companyId: users.companyId })
        .from(users)
        .where(
          and(
            sql`lower(${users.email}) = lower(${email})`,
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (!u) {
        throw new UnprocessableEntityException({
          code: 'USER_NOT_FOUND',
          message: 'No existe ningún usuario con ese email',
        });
      }
      if (u.companyId === companyId) {
        throw new UnprocessableEntityException({
          code: 'GRANT_SAME_COMPANY',
          message: 'Los usuarios de la propia sociedad ya acceden a sus datos',
        });
      }
      const [g] = await tx
        .insert(userCompanyGrants)
        .values({ companyId, userId: u.id, grantedBy: userId })
        .onConflictDoNothing()
        .returning();
      if (!g) {
        throw new ConflictException({
          code: 'GRANT_DUPLICATE',
          message: 'Ese usuario ya tiene permiso de consolidación vigente',
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'user_company_grant',
        entityId: g.id,
        action: 'create',
        newData: g,
      });
    });
    return this.permisos();
  }

  async revocar(id: string) {
    const { companyId, userId } = this.ctx();
    await this.dbs.db.transaction(async (tx) => {
      const [g] = await tx
        .update(userCompanyGrants)
        .set({ revokedAt: new Date(), revokedBy: userId })
        .where(
          and(
            eq(userCompanyGrants.id, id),
            eq(userCompanyGrants.companyId, companyId),
            isNull(userCompanyGrants.revokedAt),
          ),
        )
        .returning();
      if (!g) {
        throw new NotFoundException({
          code: 'GRANT_NOT_FOUND',
          message: 'Permiso no encontrado o ya revocado',
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'user_company_grant',
        entityId: id,
        action: 'update',
        newData: { revocado: true, revokedAt: g.revokedAt },
      });
    });
    return this.permisos();
  }

  /* ─────────────────── alta de sociedades del grupo ─────────────────── */

  private sociedadDto(c: Company): SociedadDto {
    return {
      id: c.id,
      nombre: c.name,
      nif: c.taxId,
      monedaFuncional: c.functionalCurrency,
      altaPorCompanyId: c.createdByCompanyId,
      creadaEn: c.createdAt.toISOString(),
      version: c.version,
    };
  }

  /** La propia sociedad y las que ella ha dado de alta. */
  async sociedadesGestionadas(): Promise<SociedadDto[]> {
    const { companyId } = this.ctx();
    const filas = await this.dbs.db
      .select()
      .from(companies)
      .where(
        sql`${companies.id} = ${companyId} OR ${companies.createdByCompanyId} = ${companyId}`,
      )
      .orderBy(asc(companies.name));
    return filas.map((c) => this.sociedadDto(c));
  }

  /**
   * Alta controlada de una sociedad (admin de la matriz). En una sola
   * transacción: la sociedad con su moneda funcional, su PGC base, el
   * permiso de consolidación para quien la crea, su primer administrador
   * (opcional) y su integración en un grupo de la matriz (opcional). Se
   * audita en la cadena de la creadora y abre la cadena de la nueva.
   */
  async crearSociedad(input: SociedadCreateInput): Promise<SociedadDto> {
    const d = sociedadCreateSchema.parse(input);
    const { companyId, userId } = this.ctx();
    const g = d.grupo ? await this.cargarGrupo(d.grupo.grupoId) : null;
    if (d.grupo) validarInversion(d.grupo.metodo, d.grupo);
    const nif = normalizarNif(d.nif);
    const passwordHash = d.administrador
      ? await hashPassword(d.administrador.password)
      : null;
    const r = await this.dbs.db.transaction(async (tx) => {
      // Serializa las altas con el mismo NIF (sin índice único heredado).
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`company-nif:${nif}`}))`,
      );
      const [dup] = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(sql`${nifNorm(sql`${companies.taxId}`)} = ${nif}`)
        .limit(1);
      if (dup) {
        throw new ConflictException({
          code: 'GROUP_COMPANY_NIF_DUPLICATE',
          message: `Ya existe una sociedad con el NIF ${d.nif}`,
        });
      }
      if (d.administrador) {
        const [u] = await tx
          .select({ id: users.id })
          .from(users)
          .where(sql`lower(${users.email}) = lower(${d.administrador.email})`)
          .limit(1);
        if (u) {
          throw new ConflictException({
            code: 'USER_EMAIL_DUPLICATED',
            message: 'Ya existe un usuario con ese email',
          });
        }
      }
      const [c] = await tx
        .insert(companies)
        .values({
          name: d.nombre,
          taxId: d.nif,
          functionalCurrency: d.monedaFuncional,
          createdByCompanyId: companyId,
        })
        .returning();
      const cuentas = d.inicializarPlan
        ? await tx
            .insert(ledgerAccounts)
            .values(
              planContableBase().map((cu) => ({
                companyId: c.id,
                code: cu.codigo,
                name: cu.nombre,
                type: cu.tipo,
                postable: cu.imputable,
                recurrente: cuentaRecurrentePorDefecto(cu.codigo),
              })),
            )
            .onConflictDoNothing()
            .returning({ id: ledgerAccounts.id })
        : [];
      // Quien la crea puede consolidarla desde el primer momento.
      const [grant] = await tx
        .insert(userCompanyGrants)
        .values({ companyId: c.id, userId, grantedBy: userId })
        .returning();
      let admin: { userId: string; email: string } | null = null;
      if (d.administrador && passwordHash) {
        const [u] = await tx
          .insert(users)
          .values({
            companyId: c.id,
            email: d.administrador.email,
            passwordHash,
            fullName: d.administrador.fullName,
            role: 'admin',
          })
          .returning({ id: users.id, email: users.email });
        admin = { userId: u.id, email: u.email };
      }
      const miembro =
        g && d.grupo
          ? await this.insertarMiembro(tx, g, { ...d.grupo, companyId: c.id })
          : null;
      const alta = {
        id: c.id,
        nombre: c.name,
        nif: c.taxId,
        monedaFuncional: c.functionalCurrency,
        altaPor: companyId,
        planContable: cuentas.length,
      };
      await this.audit.registrar(tx, [
        {
          entityType: 'company',
          entityId: c.id,
          action: 'create',
          newData: alta,
        },
        {
          entityType: 'user_company_grant',
          entityId: grant.id,
          action: 'create',
          newData: grant,
        },
      ]);
      // Génesis de la cadena de la nueva sociedad.
      await this.audit.registrar(
        tx,
        [
          {
            entityType: 'company',
            entityId: c.id,
            action: 'create',
            newData: alta,
          },
          ...(admin
            ? [
                {
                  entityType: 'user',
                  entityId: admin.userId,
                  action: 'create' as const,
                  newData: { email: admin.email, role: 'admin' },
                },
              ]
            : []),
        ],
        { companyId: c.id },
      );
      return {
        ...this.sociedadDto(c),
        administrador: admin,
        miembroId: miembro?.id ?? null,
      };
    });
    return r;
  }

  /**
   * Edita nombre o moneda funcional de la propia sociedad o de una dada de
   * alta por ella. La moneda no cambia si ya hay asientos (cambiaría el
   * significado de todo su mayor).
   */
  async actualizarSociedad(
    id: string,
    input: SociedadUpdateInput,
    version?: number,
  ): Promise<SociedadDto> {
    const d = sociedadUpdateSchema.parse(input);
    const { companyId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(companies)
        .where(
          and(
            eq(companies.id, id),
            sql`(${companies.id} = ${companyId} OR ${companies.createdByCompanyId} = ${companyId})`,
          ),
        )
        .for('update');
      if (!actual) throw sociedadNoEncontrada();
      verificarVersion(actual.version, version);
      if (
        d.monedaFuncional !== undefined &&
        d.monedaFuncional !== actual.functionalCurrency
      ) {
        const [linea] = await tx
          .select({ id: journalEntryLines.id })
          .from(journalEntryLines)
          .where(eq(journalEntryLines.companyId, id))
          .limit(1);
        if (linea) {
          throw new UnprocessableEntityException({
            code: 'GROUP_COMPANY_CURRENCY_LOCKED',
            message:
              'La sociedad ya tiene asientos: su moneda funcional no se puede cambiar',
          });
        }
      }
      const [nuevo] = await tx
        .update(companies)
        .set({
          ...(d.nombre !== undefined && { name: d.nombre }),
          ...(d.monedaFuncional !== undefined && {
            functionalCurrency: d.monedaFuncional,
          }),
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(companies.id, id))
        .returning();
      const resumen = (c: Company) => ({
        nombre: c.name,
        monedaFuncional: c.functionalCurrency,
        version: c.version,
      });
      await this.audit.registrar(tx, {
        entityType: 'company',
        entityId: id,
        action: 'update',
        oldData: resumen(actual),
        newData: resumen(nuevo),
      });
      return this.sociedadDto(nuevo);
    });
  }

  /* ──────────────────────────── grupos ──────────────────────────── */

  async cargarGrupo(id: string): Promise<CorporateGroup> {
    const [g] = await this.dbs.db
      .select()
      .from(corporateGroups)
      .where(
        and(
          eq(corporateGroups.id, id),
          eq(corporateGroups.companyId, this.ctx().companyId),
        ),
      );
    if (!g) throw grupoNoEncontrado();
    return g;
  }

  private async miembros(
    groupIds: string | string[],
  ): Promise<MiembroCargado[]> {
    const ids = Array.isArray(groupIds) ? groupIds : [groupIds];
    if (ids.length === 0) return [];
    const filas = await this.dbs.db
      .select({
        m: corporateGroupMembers,
        nombre: companies.name,
        nif: companies.taxId,
        moneda: companies.functionalCurrency,
      })
      .from(corporateGroupMembers)
      .innerJoin(
        companies,
        eq(companies.id, corporateGroupMembers.memberCompanyId),
      )
      .where(inArray(corporateGroupMembers.groupId, ids))
      .orderBy(asc(corporateGroupMembers.startDate), asc(companies.name));
    return filas;
  }

  /** DTO de varios grupos con dos consultas en total (miembros y accesos). */
  private async gruposDto(gs: CorporateGroup[]): Promise<GrupoDto[]> {
    if (gs.length === 0) return [];
    const [todos, acc] = await Promise.all([
      this.miembros(gs.map((g) => g.id)),
      this.sociedadesAccesibles(),
    ]);
    const accesibles = new Set(acc.map((s) => s.companyId));
    return gs.map((g) =>
      this.componerGrupo(
        g,
        todos.filter(({ m }) => m.groupId === g.id),
        accesibles,
      ),
    );
  }

  private async grupoDto(g: CorporateGroup): Promise<GrupoDto> {
    return (await this.gruposDto([g]))[0];
  }

  private componerGrupo(
    g: CorporateGroup,
    ms: MiembroCargado[],
    accesibles: Set<string>,
  ): GrupoDto {
    return {
      id: g.id,
      nombre: g.name,
      monedaBase: g.baseCurrency,
      matrizId: g.companyId,
      version: g.version,
      miembros: ms.map(({ m, nombre, nif, moneda }): MiembroGrupoDto => ({
        id: m.id,
        companyId: m.memberCompanyId,
        nombre,
        nif,
        participacionPct: Number(m.ownershipPct),
        titularCompanyId: m.parentCompanyId,
        metodo: m.method as MetodoConsolidacion,
        fechaAlta: m.startDate,
        fechaBaja: m.endDate,
        accesible: accesibles.has(m.memberCompanyId),
        monedaFuncional: moneda,
        fechaAdquisicion: m.acquisitionDate,
        costeInversion: numODto(m.investmentCost),
        cuentaInversion: m.investmentAccount,
        patrimonioAdquisicion: numODto(m.equityAtAcquisition),
        ajusteValorRazonable: numODto(m.fairValueAdjustment),
        vidaUtilFondoComercioMeses: m.goodwillUsefulLifeMonths,
        vidaUtilPlusvaliasMeses: m.fairValueUsefulLifeMonths,
        version: m.version,
      })),
    };
  }

  async grupos(): Promise<GrupoDto[]> {
    const gs = await this.dbs.db
      .select()
      .from(corporateGroups)
      .where(eq(corporateGroups.companyId, this.ctx().companyId))
      .orderBy(asc(corporateGroups.name));
    return this.gruposDto(gs);
  }

  async grupo(id: string): Promise<GrupoDto> {
    return this.grupoDto(await this.cargarGrupo(id));
  }

  async crearGrupo(input: GrupoCreateInput): Promise<GrupoDto> {
    const d = grupoCreateSchema.parse(input);
    const { companyId, userId } = this.ctx();
    const id = await this.dbs.db.transaction(async (tx) => {
      const [g] = await tx
        .insert(corporateGroups)
        .values({
          companyId,
          name: d.nombre,
          baseCurrency: d.monedaBase,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!g) {
        throw new ConflictException({
          code: 'HOLDING_NAME_DUPLICATE',
          message: `Ya existe el grupo «${d.nombre}»`,
        });
      }
      // La matriz se integra al 100 % por integración global.
      const [m] = await tx
        .insert(corporateGroupMembers)
        .values({
          groupId: g.id,
          memberCompanyId: companyId,
          ownershipPct: '100.00',
          method: 'global',
          startDate: ALTA_MATRIZ,
        })
        .returning();
      await this.audit.registrar(tx, [
        {
          entityType: 'corporate_group',
          entityId: g.id,
          action: 'create',
          newData: g,
        },
        {
          entityType: 'corporate_group_member',
          entityId: m.id,
          action: 'create',
          newData: m,
        },
      ]);
      return g.id;
    });
    return this.grupo(id);
  }

  async actualizarGrupo(id: string, input: GrupoUpdateInput, version?: number) {
    const d = grupoUpdateSchema.parse(input);
    const g = await this.cargarGrupo(id);
    await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(corporateGroups)
        .where(eq(corporateGroups.id, g.id))
        .for('update');
      verificarVersion(actual.version, version);
      const [nuevo] = await tx
        .update(corporateGroups)
        .set({
          name: d.nombre,
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(corporateGroups.id, g.id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'corporate_group',
        entityId: g.id,
        action: 'update',
        oldData: actual,
        newData: nuevo,
      });
    });
    return this.grupo(id);
  }

  /** Inserta el miembro (con sus parámetros de inversión–PN) y lo audita. */
  private async insertarMiembro(
    tx: Tx,
    g: CorporateGroup,
    d: {
      companyId: string;
      titularCompanyId?: string | null;
      participacionPct: number;
      metodo: MetodoConsolidacion;
      fechaAlta: string;
      vidaUtilFondoComercioMeses?: number | null;
      vidaUtilPlusvaliasMeses?: number | null;
    } & InversionInput,
  ): Promise<CorporateGroupMember> {
    validarInversion(d.metodo, d);
    const titular = titularNormalizado(g, d.titularCompanyId);
    await this.validarCadena(tx, g, {
      companyId: d.companyId,
      titularId: titular,
      participacionPct: d.participacionPct.toFixed(2),
      metodo: d.metodo,
    });
    const coste = d.costeInversion ?? null;
    const [m] = await tx
      .insert(corporateGroupMembers)
      .values({
        groupId: g.id,
        memberCompanyId: d.companyId,
        parentCompanyId: titular,
        ownershipPct: d.participacionPct.toFixed(2),
        method: d.metodo,
        startDate: d.fechaAlta,
        acquisitionDate: d.fechaAdquisicion ?? null,
        investmentCost: num2(coste),
        investmentAccount:
          coste === null ? null : (d.cuentaInversion ?? CUENTA_INVERSION_GRUPO),
        equityAtAcquisition: num2(d.patrimonioAdquisicion),
        fairValueAdjustment: num2(d.ajusteValorRazonable),
        goodwillUsefulLifeMonths: d.vidaUtilFondoComercioMeses ?? null,
        fairValueUsefulLifeMonths: d.vidaUtilPlusvaliasMeses ?? null,
      })
      .onConflictDoNothing()
      .returning();
    if (!m) {
      throw new ConflictException({
        code: 'HOLDING_MEMBER_DUPLICATE',
        message: 'La sociedad ya está integrada (activa) en el grupo',
      });
    }
    await this.audit.registrar(tx, {
      entityType: 'corporate_group_member',
      entityId: m.id,
      action: 'create',
      newData: m,
    });
    return m;
  }

  async integrarSociedad(groupId: string, input: MiembroCreateInput) {
    const d = miembroCreateSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    await this.exigirAcceso([d.companyId]);
    await this.dbs.db.transaction((tx) => this.insertarMiembro(tx, g, d));
    return this.grupo(groupId);
  }

  async actualizarMiembro(
    groupId: string,
    memberId: string,
    input: MiembroUpdateInput,
    version?: number,
  ) {
    const d = miembroUpdateSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    await this.dbs.db.transaction(async (tx) => {
      const [m] = await tx
        .select()
        .from(corporateGroupMembers)
        .where(
          and(
            eq(corporateGroupMembers.id, memberId),
            eq(corporateGroupMembers.groupId, g.id),
          ),
        )
        .for('update');
      if (!m) {
        throw new NotFoundException({
          code: 'HOLDING_MEMBER_NOT_FOUND',
          message: 'Sociedad miembro no encontrada',
        });
      }
      verificarVersion(m.version, version);
      if (m.memberCompanyId === g.companyId) {
        throw new UnprocessableEntityException({
          code: 'HOLDING_PARENT_IMMUTABLE',
          message:
            'La matriz se integra siempre al 100 % por integración global',
        });
      }
      if (d.fechaBaja && d.fechaBaja < m.startDate) {
        throw new UnprocessableEntityException({
          code: 'HOLDING_MEMBER_DATES_INVALID',
          message: 'La baja no puede ser anterior al alta',
        });
      }
      // Estado resultante de la inversión: quitar el coste la desactiva entera.
      const coste =
        d.costeInversion !== undefined
          ? (d.costeInversion ?? null)
          : numODto(m.investmentCost);
      const inversion: InversionInput =
        coste === null
          ? { costeInversion: null }
          : {
              costeInversion: coste,
              cuentaInversion:
                d.cuentaInversion !== undefined
                  ? (d.cuentaInversion ?? CUENTA_INVERSION_GRUPO)
                  : (m.investmentAccount ?? CUENTA_INVERSION_GRUPO),
              patrimonioAdquisicion:
                d.patrimonioAdquisicion !== undefined
                  ? (d.patrimonioAdquisicion ?? null)
                  : numODto(m.equityAtAcquisition),
              ajusteValorRazonable:
                d.ajusteValorRazonable !== undefined
                  ? (d.ajusteValorRazonable ?? null)
                  : numODto(m.fairValueAdjustment),
            };
      validarInversion(
        d.metodo ?? (m.method as MetodoConsolidacion),
        inversion,
      );
      const titular =
        d.titularCompanyId !== undefined
          ? titularNormalizado(g, d.titularCompanyId)
          : m.parentCompanyId;
      // Fase 40.1: la cadena debe seguir siendo válida tras el cambio (también
      // si la sociedad se da de baja y otras la tenían como titular).
      await this.validarCadena(
        tx,
        g,
        d.fechaBaja
          ? { quitar: m.memberCompanyId }
          : {
              companyId: m.memberCompanyId,
              titularId: titular,
              participacionPct:
                d.participacionPct !== undefined
                  ? d.participacionPct.toFixed(2)
                  : m.ownershipPct,
              metodo: d.metodo ?? (m.method as MetodoConsolidacion),
            },
      );
      const [nuevo] = await tx
        .update(corporateGroupMembers)
        .set({
          ...(d.participacionPct !== undefined && {
            ownershipPct: d.participacionPct.toFixed(2),
          }),
          ...(d.metodo !== undefined && { method: d.metodo }),
          parentCompanyId: titular,
          ...(d.fechaBaja !== undefined && { endDate: d.fechaBaja ?? null }),
          ...(d.fechaAdquisicion !== undefined && {
            acquisitionDate: d.fechaAdquisicion ?? null,
          }),
          investmentCost: num2(inversion.costeInversion),
          investmentAccount: inversion.cuentaInversion ?? null,
          equityAtAcquisition: num2(inversion.patrimonioAdquisicion),
          fairValueAdjustment: num2(inversion.ajusteValorRazonable),
          ...(d.vidaUtilFondoComercioMeses !== undefined && {
            goodwillUsefulLifeMonths: d.vidaUtilFondoComercioMeses ?? null,
          }),
          ...(d.vidaUtilPlusvaliasMeses !== undefined && {
            fairValueUsefulLifeMonths: d.vidaUtilPlusvaliasMeses ?? null,
          }),
          version: m.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(corporateGroupMembers.id, memberId))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'corporate_group_member',
        entityId: memberId,
        action: 'update',
        oldData: m,
        newData: nuevo,
      });
    });
    return this.grupo(groupId);
  }

  /* ───────────────────────── consolidación ───────────────────────── */

  /** Miembros vigentes en el periodo, con acceso exigido a todos. */
  async perimetro(
    g: CorporateGroup,
    p: PeriodoConsolidacion,
  ): Promise<MiembroCargado[]> {
    const ms = (await this.miembros(g.id)).filter(
      ({ m }) => m.startDate <= p.hasta && (!m.endDate || m.endDate >= p.desde),
    );
    await this.exigirAcceso(ms.map(({ m }) => m.memberCompanyId));
    return ms;
  }

  /**
   * Fase 40.1: porcentaje efectivo de cada miembro por la cadena de
   * titulares. Errores de cadena → 422 con su código.
   */
  cadena(
    g: CorporateGroup,
    ms: { m: CorporateGroupMember }[],
  ): Map<string, ParticipacionEfectiva> {
    try {
      return participacionesEfectivas({
        dominanteId: g.companyId,
        miembros: ms.map(({ m }) => ({
          companyId: m.memberCompanyId,
          titularId: m.parentCompanyId,
          participacionPct: m.ownershipPct,
          metodo: m.method as MetodoConsolidacion,
        })),
      });
    } catch (e) {
      if (e instanceof ErrorCadenaParticipacion) {
        throw new UnprocessableEntityException({
          code: e.codigo,
          message: e.message,
          companyId: e.companyId,
        });
      }
      throw e;
    }
  }

  /** Valida la cadena de los miembros activos con un alta, cambio o baja. */
  private async validarCadena(
    tx: Tx,
    g: CorporateGroup,
    cambio:
      | {
          companyId: string;
          titularId: string | null;
          participacionPct: string;
          metodo: MetodoConsolidacion;
        }
      | { quitar: string },
  ): Promise<void> {
    const activos = await tx
      .select()
      .from(corporateGroupMembers)
      .where(
        and(
          eq(corporateGroupMembers.groupId, g.id),
          isNull(corporateGroupMembers.endDate),
        ),
      );
    const id = 'quitar' in cambio ? cambio.quitar : cambio.companyId;
    const resto = activos.filter((m) => m.memberCompanyId !== id);
    const filas = resto.map((m) => ({ m }));
    if (!('quitar' in cambio)) {
      filas.push({
        m: {
          ...(activos.find((m) => m.memberCompanyId === id) ??
            ({} as CorporateGroupMember)),
          memberCompanyId: cambio.companyId,
          parentCompanyId: cambio.titularId,
          ownershipPct: cambio.participacionPct,
          method: cambio.metodo,
        },
      });
    }
    this.cadena(g, filas);
  }

  /** Fase 40.1: titular directo, % directo y % efectivo de cada miembro. */
  async participaciones(
    groupId: string,
    hasta: string,
  ): Promise<ParticipacionesGrupoDto> {
    const g = await this.cargarGrupo(groupId);
    const ms = await this.perimetro(g, { desde: hasta, hasta });
    const ef = this.cadena(g, ms);
    const nombres = new Map(
      ms.map(({ m, nombre }) => [m.memberCompanyId, nombre]),
    );
    return {
      grupoId: g.id,
      dominanteId: g.companyId,
      hasta,
      miembros: ms
        .filter(({ m }) => m.memberCompanyId !== g.companyId)
        .map(({ m, nombre }) => {
          const e = ef.get(m.memberCompanyId)!;
          return {
            companyId: m.memberCompanyId,
            nombre,
            // La dominante como titular se expone como null (igual que el miembro).
            titularCompanyId: e.nivel >= 2 ? e.titularId : null,
            titularNombre:
              e.nivel >= 2 ? (nombres.get(e.titularId ?? '') ?? null) : null,
            nivel: e.nivel,
            cadena: e.cadena,
            metodo: m.method as MetodoConsolidacion,
            participacionDirectaPct: m.ownershipPct,
            participacionEfectivaPct: fraccionAPorcentaje(e.efectiva),
            sociosExternosPct: fraccionAPorcentaje({
              num: e.efectiva.den - e.efectiva.num,
              den: e.efectiva.den,
            }),
            version: m.version,
          };
        })
        .sort((a, b) => a.nivel - b.nivel || a.nombre.localeCompare(b.nombre)),
    };
  }

  /** Saldos deudores por sociedad y cuenta del mayor; PyG previa a `desde` a remanente. */
  private async saldos(
    ids: string[],
    p: PeriodoConsolidacion,
  ): Promise<Map<string, SaldoCuenta[]>> {
    const r = await this.dbs.db.execute(sql`
      select jl.company_id as company, la.code as codigo,
        coalesce(sum(jl.debit - jl.credit), 0)::text as hasta,
        coalesce(sum(jl.debit - jl.credit) filter (where je.entry_date < ${p.desde}), 0)::text as antes
      from journal_entry_lines jl
      join ledger_accounts la on la.id = jl.account_id
      join journal_entries je on je.id = jl.entry_id
      where jl.company_id in (${lista(ids)}) and je.entry_date <= ${p.hasta}
      group by jl.company_id, la.code`);
    const out = new Map<string, SaldoCuenta[]>(ids.map((id) => [id, []]));
    const remanente = new Map<string, bigint>();
    for (const row of r.rows as {
      company: string;
      codigo: string;
      hasta: string;
      antes: string;
    }[]) {
      const pyg = row.codigo.startsWith('6') || row.codigo.startsWith('7');
      const hasta = toCents(row.hasta);
      const antes = toCents(row.antes);
      const saldo = pyg ? hasta - antes : hasta;
      if (pyg && antes !== 0n) {
        remanente.set(row.company, (remanente.get(row.company) ?? 0n) + antes);
      }
      if (saldo !== 0n) {
        out
          .get(row.company)!
          .push({ codigo: row.codigo, saldoDeudor: fromCents(saldo) });
      }
    }
    for (const [company, v] of remanente) {
      out.get(company)!.push({ codigo: '1200', saldoDeudor: fromCents(v) });
    }
    return out;
  }

  /**
   * Operaciones y saldos por sociedad y contraparte (por NIF del contacto):
   * base facturada en el periodo y pendiente a `hasta`, separando lo
   * intragrupo (contraparte = otra sociedad del perímetro) de lo externo.
   */
  private async operaciones(ms: MiembroCargado[], p: PeriodoConsolidacion) {
    const ids = ms.map(({ m }) => m.memberCompanyId);
    const nifDe = new Map(
      ms.map(({ m, nif }) => [normalizarNif(nif), m.memberCompanyId]),
    );
    const nifs = [...nifDe.keys()].filter(Boolean);
    const facturado = await this.dbs.db.execute(sql`
      select i.company_id as company, i.kind as kind, ${nifNorm(sql`c.tax_id`)} as nif,
        coalesce(sum(i.base_amount), 0)::text as base
      from invoices i join contacts c on c.id = i.contact_id
      where i.company_id in (${lista(ids)}) and i.deleted_at is null
        and i.status in ${ESTADOS_FACTURA}
        and i.issue_date between ${p.desde} and ${p.hasta}
        and ${nifNorm(sql`c.tax_id`)} in (${nifs.length ? lista(nifs) : sql`''`})
      group by 1, 2, 3`);
    const pendiente = await this.dbs.db.execute(sql`
      select i.company_id as company, pm.direction as direction, ${nifNorm(sql`c.tax_id`)} as nif,
        coalesce(sum(pm.amount - coalesce((select sum(ps.amount) from payment_settlements ps
          where ps.milestone_id = pm.id and ps.status = 'vigente' and ps.settled_on <= ${p.hasta}), 0)), 0)::text as pendiente
      from payment_milestones pm
      join invoices i on i.id = pm.invoice_id
      join contacts c on c.id = i.contact_id
      where i.company_id in (${lista(ids)}) and i.deleted_at is null
        and i.status in ${ESTADOS_FACTURA} and i.issue_date <= ${p.hasta}
      group by 1, 2, 3`);
    // Contraparte intragrupo: otra sociedad del perímetro (no la propia).
    const contraparte = (company: string, nif: string) => {
      const otra = nifDe.get(nif);
      return otra && otra !== company ? otra : null;
    };
    const ventas = new Map<string, bigint>();
    const compras = new Map<string, bigint>();
    for (const r of facturado.rows as {
      company: string;
      kind: string;
      nif: string;
      base: string;
    }[]) {
      const otra = contraparte(r.company, r.nif);
      if (!otra) continue;
      const k = `${r.company}|${otra}`;
      const mapa = r.kind === 'venta' ? ventas : compras;
      mapa.set(k, (mapa.get(k) ?? 0n) + toCents(r.base));
    }
    const cobrar = new Map<string, bigint>();
    const pagar = new Map<string, bigint>();
    const externo = new Map<
      string,
      { cobros: bigint; pagos: bigint; cobrosIg: bigint; pagosIg: bigint }
    >(
      ids.map((id) => [
        id,
        { cobros: 0n, pagos: 0n, cobrosIg: 0n, pagosIg: 0n },
      ]),
    );
    for (const r of pendiente.rows as {
      company: string;
      direction: string;
      nif: string;
      pendiente: string;
    }[]) {
      const v = toCents(r.pendiente);
      const otra = contraparte(r.company, r.nif);
      const e = externo.get(r.company)!;
      if (otra) {
        const k = `${r.company}|${otra}`;
        const mapa = r.direction === 'cobro' ? cobrar : pagar;
        mapa.set(k, (mapa.get(k) ?? 0n) + v);
        if (r.direction === 'cobro') e.cobrosIg += v;
        else e.pagosIg += v;
      } else if (r.direction === 'cobro') e.cobros += v;
      else e.pagos += v;
    }
    const pares: OperacionesIntragrupo[] = [];
    for (const v of ids) {
      for (const c of ids) {
        if (v === c) continue;
        const o = {
          vendedor: v,
          comprador: c,
          ventas: fromCents(ventas.get(`${v}|${c}`) ?? 0n),
          compras: fromCents(compras.get(`${c}|${v}`) ?? 0n),
          cobrar: fromCents(cobrar.get(`${v}|${c}`) ?? 0n),
          pagar: fromCents(pagar.get(`${c}|${v}`) ?? 0n),
        };
        if (o.ventas || o.compras || o.cobrar || o.pagar) pares.push(o);
      }
    }
    return { pares, externo };
  }

  /**
   * Base facturada entre las sociedades del grupo, al 100 % y en la moneda de
   * cada una: lo que toma de cada par la eliminación de operaciones (Fase 60).
   * Las puestas en equivalencia no se eliminan y quedan fuera.
   */
  async operacionesIntragrupo(groupId: string, p: PeriodoConsolidacion) {
    const g = await this.cargarGrupo(groupId);
    const todos = await this.perimetro(g, p);
    // Una sociedad que sale y vuelve en el periodo tiene dos altas.
    const ms = [
      ...new Map(todos.map((x) => [x.m.memberCompanyId, x])).values(),
    ].filter(({ m }) => m.method !== 'puesta_equivalencia');
    return {
      moneda: g.baseCurrency,
      sociedades: ms.map(({ m, nombre, nif, moneda }) => ({
        id: m.memberCompanyId,
        nombre,
        nif,
        moneda,
      })),
      pares: (await this.operaciones(ms, p)).pares,
    };
  }

  private ajusteDto(a: ConsolidationAdjustment): AjusteConsolidacionDto {
    return {
      id: a.id,
      fecha: a.adjustmentDate,
      concepto: a.description,
      cuentaDebe: a.debitAccount,
      cuentaHaber: a.creditAccount,
      importe: Number(a.amount),
      companyId: a.memberCompanyId,
      estado: a.status as 'vigente' | 'anulado',
      motivoAnulacion: a.cancelReason,
      version: a.version,
    };
  }

  /**
   * Tipos de cambio de cada sociedad cuya moneda funcional no es la de
   * presentación del grupo. Si falta alguno: 422 `FX_RATE_MISSING` con la
   * lista completa (el consolidado nunca sale con un tipo inventado).
   */
  /** Tipos de cambio por sociedad extranjera del perímetro (Fase 40: público). */
  async tiposPerimetro(
    g: CorporateGroup,
    ms: MiembroCargado[],
    p: PeriodoConsolidacion,
    necesarios: readonly TipoCambioConsolidacion[],
  ): Promise<Map<string, TiposCambioSociedad>> {
    const out = new Map<string, TiposCambioSociedad>();
    const extranjeras = ms.filter(({ moneda }) => moneda !== g.baseCurrency);
    if (extranjeras.length === 0) return out;
    const registros: TipoCambioRegistro[] = await this.tiposCambio.registros(g);
    const faltan: {
      companyId: string;
      moneda: string;
      tipo: TipoCambioConsolidacion;
      fecha: string;
    }[] = [];
    for (const { m, moneda } of extranjeras) {
      const busca = (
        tipo: TipoCambioConsolidacion,
        desde: string,
        hasta: string,
      ) => seleccionarTipoCambio(registros, { moneda, tipo, desde, hasta });
      // Histórico: el de la toma de control; si no lo hay, el último del periodo.
      const ref = m.acquisitionDate ?? m.startDate;
      const encontrados: Record<
        TipoCambioConsolidacion,
        TipoCambioRegistro | null
      > = {
        cierre: busca('cierre', p.desde, p.hasta),
        medio: busca('medio', p.desde, p.hasta),
        historico:
          busca('historico', ref, ref) ?? busca('historico', p.desde, p.hasta),
      };
      for (const tipo of necesarios) {
        if (!encontrados[tipo]) {
          faltan.push({
            companyId: m.memberCompanyId,
            moneda,
            tipo,
            fecha:
              tipo === 'medio'
                ? `${p.desde}/${p.hasta}`
                : tipo === 'historico'
                  ? ref
                  : p.hasta,
          });
        }
      }
      out.set(m.memberCompanyId, {
        cierre: encontrados.cierre?.tasa ?? '1',
        medio: encontrados.medio?.tasa ?? '1',
        historico: encontrados.historico?.tasa ?? '1',
      });
    }
    if (faltan.length > 0) {
      throw new UnprocessableEntityException({
        code: 'FX_RATE_MISSING',
        message: `Faltan tipos de cambio de consolidación: ${faltan
          .map((f) => `${f.moneda} ${f.tipo} (${f.fecha})`)
          .join(', ')}`,
        faltan,
      });
    }
    return out;
  }

  /** Saldos deudores acumulados a una fecha (todo el histórico del mayor). */
  private async saldosAFecha(
    ids: string[],
    fecha: string,
  ): Promise<Map<string, SaldoCuenta[]>> {
    const out = new Map<string, SaldoCuenta[]>(ids.map((id) => [id, []]));
    if (ids.length === 0) return out;
    const r = await this.dbs.db.execute(sql`
      select jl.company_id as company, la.code as codigo,
        coalesce(sum(jl.debit - jl.credit), 0)::text as saldo
      from journal_entry_lines jl
      join ledger_accounts la on la.id = jl.account_id
      join journal_entries je on je.id = jl.entry_id
      where jl.company_id in (${lista(ids)}) and je.entry_date <= ${fecha}
      group by jl.company_id, la.code`);
    for (const row of r.rows as {
      company: string;
      codigo: string;
      saldo: string;
    }[]) {
      out
        .get(row.company)
        ?.push({ codigo: row.codigo, saldoDeudor: row.saldo });
    }
    return out;
  }

  /**
   * Eliminación inversión–patrimonio neto de las sociedades con coste de
   * inversión informado y toma de control no posterior al periodo. El PN a
   * la toma de control es el informado o, si no, el de su mayor a esa fecha;
   * en moneda extranjera se convierte al tipo histórico.
   */
  private async inversiones(
    groupId: string,
    ms: MiembroCargado[],
    p: PeriodoConsolidacion,
    saldos: Map<string, SaldoCuenta[]>,
    tipos: Map<string, TiposCambioSociedad>,
    efectivas: Map<string, ParticipacionEfectiva> = new Map(),
  ): Promise<{
    dto: InversionPatrimonioDto[];
    ajustes: AjusteConsolidacion[];
    fondoComercio: Omit<FondoComercioCalculo, 'ajustes'>[];
    puestaEquivalencia: PuestaEquivalenciaCalculo[];
  }> {
    const conInversion = ms.filter(
      ({ m }) =>
        m.investmentCost !== null &&
        (m.acquisitionDate ?? m.startDate) <= p.hasta,
    );
    const pnMayor = new Map<string, number>();
    const porFecha = new Map<string, string[]>();
    for (const { m } of conInversion) {
      if (m.equityAtAcquisition !== null) continue;
      const f = m.acquisitionDate ?? m.startDate;
      porFecha.set(f, [...(porFecha.get(f) ?? []), m.memberCompanyId]);
    }
    for (const [f, idsF] of porFecha) {
      const s = await this.saldosAFecha(idsF, f);
      for (const id of idsF) {
        const pn = patrimonioNetoDeSaldos(s.get(id) ?? []);
        pnMayor.set(
          id,
          fromCents(toCents(pn.patrimonio) + toCents(pn.resultado)),
        );
      }
    }
    const dto: InversionPatrimonioDto[] = [];
    const ajustes: AjusteConsolidacion[] = [];
    const fondoComercio: Omit<FondoComercioCalculo, 'ajustes'>[] = [];
    const puestaEquivalencia: PuestaEquivalenciaCalculo[] = [];
    const deterioros =
      conInversion.length === 0
        ? []
        : await this.dbs.db
            .select({
              companyId: goodwillImpairments.memberCompanyId,
              fecha: goodwillImpairments.impairmentDate,
              importe: goodwillImpairments.amount,
            })
            .from(goodwillImpairments)
            .where(
              and(
                eq(goodwillImpairments.groupId, groupId),
                eq(goodwillImpairments.status, 'vigente'),
                sql`${goodwillImpairments.impairmentDate} <= ${p.hasta}`,
              ),
            );
    for (const { m, nombre } of conInversion) {
      const id = m.memberCompanyId;
      const metodo = m.method as MetodoConsolidacion;
      const fechaAdquisicion = m.acquisitionDate ?? m.startDate;
      const cuentaInversion = m.investmentAccount ?? CUENTA_INVERSION_GRUPO;
      // Fondos propios a valor razonable: PN contable + plusvalías asignadas.
      const vrFuncional = m.fairValueAdjustment ?? '0';
      const pnFuncional = fromCents(
        toCents(m.equityAtAcquisition ?? pnMayor.get(id) ?? 0) +
          toCents(vrFuncional),
      );
      const t = tipos.get(id);
      const cierre = patrimonioNetoDeSaldos(saldos.get(id) ?? []);
      const pnAdqPres = toCents(
        t ? convertirImporte(pnFuncional, t.historico) : pnFuncional,
      );
      const vrPresentacion = toCents(
        t ? convertirImporte(vrFuncional, t.historico) : vrFuncional,
      );
      const pe = metodo === 'puesta_equivalencia';
      const r = eliminacionInversionPatrimonio({
        companyId: id,
        nombre,
        metodo,
        participacionPct: m.ownershipPct,
        costeInversion: m.investmentCost!,
        cuentaInversion,
        patrimonioAdquisicion: fromCents(pnAdqPres),
        patrimonioCierre: cierre.patrimonio,
        resultadoPeriodo: cierre.resultado,
        adquisicionEnPeriodo:
          fechaAdquisicion >= p.desde && fechaAdquisicion <= p.hasta,
        // Fase 23: la variación del PN se mide desde el PN contable.
        plusvaliasAdquisicion: pe ? fromCents(vrPresentacion) : undefined,
      });
      // Fase 40.1: participada indirecta (titular ≠ dominante): socios
      // externos indirectos en la variación del PN, con el % efectivo.
      const ef = efectivas.get(id);
      const indirectos =
        ef && ef.nivel >= 2 && metodo === 'global'
          ? sociosExternosIndirectos({
              companyId: id,
              nombre,
              efectiva: ef.efectiva,
              patrimonioAdquisicion: fromCents(pnAdqPres),
              patrimonioCierre: cierre.patrimonio,
              sociosExternosPosteriores: r.sociosExternosPosteriores,
            })
          : null;
      if (indirectos?.ajuste) r.ajustes.push(indirectos.ajuste);
      ajustes.push(...r.ajustes);
      // Fase 23: amortización de plusvalías y fondo de comercio implícito y
      // deterioro de la participación puesta en equivalencia.
      const deteriorosPropios = deterioros.filter((d) => d.companyId === id);
      if (
        pe &&
        (m.fairValueUsefulLifeMonths !== null ||
          m.goodwillUsefulLifeMonths !== null ||
          deteriorosPropios.length > 0)
      ) {
        const calc = amortizacionPuestaEquivalencia({
          companyId: id,
          nombre,
          participacionPct: m.ownershipPct,
          costeInversion: m.investmentCost!,
          patrimonioAdquisicion: fromCents(pnAdqPres - vrPresentacion),
          plusvalias: fromCents(vrPresentacion),
          fechaAdquisicion,
          vidaUtilPlusvaliasMeses: m.fairValueUsefulLifeMonths,
          vidaUtilFondoComercioMeses: m.goodwillUsefulLifeMonths,
          desde: p.desde,
          hasta: p.hasta,
          deterioros: deteriorosPropios,
          valorAntesAjustes: r.valorPuestaEquivalencia ?? 0,
          resultadoParticipacion: r.resultadoPuestaEquivalencia ?? 0,
        });
        ajustes.push(...calc.ajustes);
        puestaEquivalencia.push(calc);
      }
      // La plusvalía asignada aflora en el activo (la integrada la recoge
      // solo en su parte): sin esto, su PN eliminado no casaría con el mayor.
      if (toCents(vrFuncional) !== 0n && metodo !== 'puesta_equivalencia') {
        const vrPres = vrPresentacion;
        const vr =
          metodo === 'proporcional' ? applyPct(vrPres, m.ownershipPct) : vrPres;
        const lado = (cuenta: string, v: bigint) =>
          v >= 0n
            ? { cuenta, debe: fromCents(v), haber: 0 }
            : { cuenta, debe: 0, haber: fromCents(-v) };
        ajustes.push({
          concepto: `Asignación a valor razonable en la toma de control de ${nombre}`,
          origen: 'automatico',
          lineas: [
            lado(CUENTA_AJUSTE_VALOR_RAZONABLE, vr),
            lado(CUENTA_PATRIMONIO_ELIMINADO, -vr),
          ],
        });
      }
      // Amortización (vida útil) y deterioro del fondo de comercio.
      const propios = deteriorosPropios;
      if (
        metodo !== 'puesta_equivalencia' &&
        toCents(r.fondoComercio) > 0n &&
        (m.goodwillUsefulLifeMonths !== null || propios.length > 0)
      ) {
        const fc = amortizacionFondoComercio({
          companyId: id,
          nombre,
          fondoComercio: r.fondoComercio,
          fechaAdquisicion,
          vidaUtilMeses: m.goodwillUsefulLifeMonths,
          desde: p.desde,
          hasta: p.hasta,
          deterioros: propios,
        });
        ajustes.push(...fc.ajustes);
        const { ajustes: _a, ...resto } = fc;
        fondoComercio.push(resto);
      }
      dto.push({
        ...r,
        nombre,
        cuentaInversion,
        fechaAdquisicion,
        patrimonioDelMayor: m.equityAtAcquisition === null,
        titularCompanyId: ef && ef.nivel >= 2 ? ef.titularId : null,
        participacionEfectivaPct: ef
          ? fraccionAPorcentaje(ef.efectiva)
          : fraccionAPorcentaje({
              num: toScaled(m.ownershipPct, 2),
              den: 10_000n,
            }),
        sociosExternosIndirectosCentimos: indirectos
          ? indirectos.indirectosCentimos.toString()
          : null,
        ajustes: r.ajustes.map((a) => ({
          concepto: a.concepto,
          lineas: a.lineas.map((l) => ({
            cuenta: l.cuenta,
            debe: Number(l.debe),
            haber: Number(l.haber),
          })),
        })),
      });
    }
    return { dto, ajustes, fondoComercio, puestaEquivalencia };
  }

  private async calcularEstados(
    g: CorporateGroup,
    p: PeriodoConsolidacion,
  ): Promise<EstadosConsolidadosDto> {
    const ms = await this.perimetro(g, p);
    const ids = ms.map(({ m }) => m.memberCompanyId);
    const [saldosFuncionales, ops, manuales, tipos, transitos] =
      await Promise.all([
        this.saldos(ids, p),
        this.operaciones(ms, p),
        this.dbs.db
          .select()
          .from(consolidationAdjustments)
          .where(
            and(
              eq(consolidationAdjustments.groupId, g.id),
              eq(consolidationAdjustments.status, 'vigente'),
              sql`${consolidationAdjustments.adjustmentDate} between ${p.desde} and ${p.hasta}`,
            ),
          )
          .orderBy(asc(consolidationAdjustments.adjustmentDate)),
        this.tiposPerimetro(g, ms, p, ['cierre', 'medio', 'historico']),
        this.ajustesTransitoAplicados(g.id, p),
      ]);

    // 1. Conversión a la moneda de presentación (con su CTA en 1350).
    const conversion: ConversionSociedadDto[] = [];
    const saldos = new Map<string, SaldoCuenta[]>();
    for (const { m, nombre, moneda } of ms) {
      const id = m.memberCompanyId;
      const propios = saldosFuncionales.get(id) ?? [];
      const t = tipos.get(id);
      if (!t) {
        saldos.set(id, propios);
        continue;
      }
      const c = convertirSaldosMoneda(propios, t);
      saldos.set(id, c.saldos);
      conversion.push({
        companyId: id,
        nombre,
        monedaFuncional: moneda,
        tasas: {
          cierre: Number(t.cierre),
          medio: Number(t.medio),
          historico: Number(t.historico),
        },
        diferenciaConversion: c.diferenciaConversion,
        porMasa: c.porMasa,
      });
    }

    // 2. Intragrupo entre sociedades integradas, convertido: operaciones al
    //    tipo medio y saldos al de cierre de la moneda de cada lado. Lo ya
    //    aplicado (persistido) para el periodo sustituye a lo vivo.
    //    Las partidas en tránsito ajustadas (Fase 23) salen antes de casar
    //    los saldos: así la eliminación no las cuenta dos veces.
    const { conciliacion, propuestas } = this.intragrupoVivo(
      ms,
      descontarTransito(ops.pares, transitos),
      tipos,
      transitos,
    );
    const ajustesTransito = this.lineasTransito(ms, transitos, tipos);
    const aplicadas = await this.dbs.db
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
    const porClave = new Map(
      aplicadas.map((a) => [
        claveEliminacionIntragrupo(
          a.sellerCompanyId,
          a.buyerCompanyId,
          a.kind as TipoEliminacionIntragrupo,
        ),
        a,
      ]),
    );
    const ajustes: AjusteConsolidacion[] = [
      ...propuestas.filter((x) => !porClave.has(x.clave)).map((x) => x.ajuste),
      ...aplicadas.map((a) => ({
        concepto: `Eliminación intragrupo aplicada (${a.kind}) ${a.sellerCompanyId} → ${a.buyerCompanyId}`,
        origen: 'automatico' as const,
        lineas: a.lines as AjusteConsolidacion['lineas'],
      })),
    ];

    // 3. Inversión–patrimonio neto, socios externos y fondo de comercio.
    const efectivas = this.cadena(g, ms);
    const inversiones = await this.inversiones(
      g.id,
      ms,
      p,
      saldos,
      tipos,
      efectivas,
    );
    const ajustesManuales: AjusteConsolidacion[] = manuales.map((a) => ({
      concepto: a.description,
      origen: 'manual',
      lineas: [
        { cuenta: a.debitAccount, debe: a.amount, haber: '0' },
        { cuenta: a.creditAccount, debe: '0', haber: a.amount },
      ],
    }));
    const sociedades = ms.map(({ m, nombre }) => ({
      companyId: m.memberCompanyId,
      nombre,
      metodo: m.method as MetodoConsolidacion,
      participacionPct: m.ownershipPct,
      // Fase 40.1: socios externos con el % efectivo de la cadena.
      ...((efectivas.get(m.memberCompanyId)?.nivel ?? 0) >= 2 && {
        participacionEfectiva: efectivas.get(m.memberCompanyId)!.efectiva,
      }),
      saldos: saldos.get(m.memberCompanyId) ?? [],
    }));
    const todos = [
      ...ajustes,
      ...ajustesTransito,
      ...inversiones.ajustes,
      ...ajustesManuales,
    ];
    const calculo = consolidarEstados({ sociedades, ajustes: todos });
    const total = (vs: number[]) =>
      fromCents(sumCents(vs.map((v) => toCents(v))));
    // Socios externos cuyo PN sigue en reservas (sin eliminación inversión–PN).
    const conEliminacion = new Set(
      inversiones.dto
        .filter((i) => i.metodo === 'global')
        .map((i) => i.companyId),
    );
    return {
      grupoId: g.id,
      desde: p.desde,
      hasta: p.hasta,
      generadoEn: new Date().toISOString(),
      sociedades: ms.map(({ m, nombre, moneda }) => ({
        companyId: m.memberCompanyId,
        nombre,
        metodo: m.method as MetodoConsolidacion,
        participacionPct: Number(m.ownershipPct),
        monedaFuncional: moneda,
      })),
      monedaPresentacion: g.baseCurrency,
      conversion,
      diferenciaConversion: total(
        conversion.map((c) => c.diferenciaConversion),
      ),
      inversionPatrimonio: inversiones.dto,
      fondoComercio: total(inversiones.dto.map((i) => i.fondoComercio)),
      diferenciaNegativa: total(
        inversiones.dto.map((i) => i.diferenciaNegativa),
      ),
      ...calculo,
      conciliacionIntragrupo: conciliacion,
      descuadreIntercompania: conciliacion.some((c) => c.descuadre),
      eliminacionesAutomaticas: fromCents(
        sumCents(ajustes.flatMap((a) => a.lineas.map((l) => toCents(l.debe)))),
      ),
      ajustesManuales: manuales.map((a) => this.ajusteDto(a)),
      cerrado: false,
      porCuenta: saldosConsolidadosPorCuenta({
        sociedades,
        ajustes: todos,
        dominanteId: g.companyId,
      }),
      fondoComercioDetalle: inversiones.fondoComercio,
      amortizacionFondoComercio: total(
        inversiones.fondoComercio.map((f) => f.amortizacionPeriodo),
      ),
      deterioroFondoComercio: total(
        inversiones.fondoComercio.map((f) => f.deterioroPeriodo),
      ),
      eliminacionesAplicadas: aplicadas.length,
      puestaEquivalenciaDetalle: inversiones.puestaEquivalencia,
      ajustesTransitoAplicados: transitos.length,
      sociosExternosSinEliminacion: total(
        calculo.sociosExternos.porSociedad
          .filter((s) => !conEliminacion.has(s.companyId))
          .map((s) => s.patrimonio),
      ),
    };
  }

  /**
   * Eliminaciones intragrupo vivas por par y tipo, convertidas a la moneda
   * de presentación (operaciones al tipo medio, saldos al de cierre) y
   * escaladas al menor % si alguna es proporcional.
   */
  private intragrupoVivo(
    ms: MiembroCargado[],
    paresBrutos: OperacionesIntragrupo[],
    tipos: Map<string, TiposCambioSociedad>,
    transitos: readonly IntercompanyTransitAdjustment[] = [],
  ) {
    // Fase 40: la diferencia de cambio de un ajuste en divisa aplicado se
    // lleva a 668/768 (líneas del ajuste): la eliminación no la manda a 5550.
    const cambio = new Map(
      transitos
        .filter((t) => t.buyerCurrency)
        .map((t) => [
          `${t.sellerCompanyId}|${t.buyerCompanyId}`,
          toCents(t.fxDifference),
        ]),
    );
    const datos = new Map(ms.map(({ m }) => [m.memberCompanyId, m]));
    const integrada = (id: string) =>
      datos.get(id)!.method !== 'puesta_equivalencia';
    const conv = (id: string, tipo: 'cierre' | 'medio', v: number | string) => {
      const t = tipos.get(id);
      return t ? convertirImporte(v, t[tipo]) : v;
    };
    const pares = paresBrutos
      .filter((o) => integrada(o.vendedor) && integrada(o.comprador))
      .map((o) => ({
        ...o,
        ventas: conv(o.vendedor, 'medio', o.ventas),
        compras: conv(o.comprador, 'medio', o.compras),
        cobrar: conv(o.vendedor, 'cierre', o.cobrar),
        pagar: conv(o.comprador, 'cierre', o.pagar),
      }))
      .map((o) => {
        const d = cambio.get(`${o.vendedor}|${o.comprador}`) ?? 0n;
        if (d === 0n) return o;
        return d > 0n
          ? { ...o, cobrar: fromCents(toCents(o.cobrar) - d) }
          : { ...o, pagar: fromCents(toCents(o.pagar) + d) };
      });
    const pctDe = (id: string) =>
      datos.get(id)!.method === 'proporcional'
        ? toCents(datos.get(id)!.ownershipPct)
        : 10_000n;
    const factor = (v: string, c: string) =>
      fromCents(pctDe(v) < pctDe(c) ? pctDe(v) : pctDe(c));
    const { conciliacion } = eliminacionesIntragrupo(pares, factor);
    const propuestas: EliminacionPropuesta[] = [];
    for (const par of pares) {
      for (const ajuste of eliminacionesIntragrupo([par], factor).ajustes) {
        const tipo: TipoEliminacionIntragrupo = ajuste.concepto.startsWith(
          'Eliminación de operaciones',
        )
          ? 'operaciones'
          : 'saldos';
        propuestas.push({
          vendedor: par.vendedor,
          comprador: par.comprador,
          tipo,
          clave: claveEliminacionIntragrupo(par.vendedor, par.comprador, tipo),
          ajuste,
        });
      }
    }
    return { conciliacion, propuestas };
  }

  /** Estados recalculados (nunca el snapshot): base de las mutaciones. */
  async calcularEstadosGrupo(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<EstadosConsolidadosDto> {
    const p = periodoConsolidacionSchema.parse(input);
    return this.calcularEstados(await this.cargarGrupo(groupId), p);
  }

  /** Eliminaciones intragrupo vivas del periodo (para aplicarlas). */
  async propuestasEliminacion(
    g: CorporateGroup,
    p: PeriodoConsolidacion,
  ): Promise<EliminacionPropuesta[]> {
    const ms = await this.perimetro(g, p);
    const [ops, tipos, transitos] = await Promise.all([
      this.operaciones(ms, p),
      this.tiposPerimetro(g, ms, p, ['cierre', 'medio']),
      this.ajustesTransitoAplicados(g.id, p),
    ]);
    return this.intragrupoVivo(
      ms,
      descontarTransito(ops.pares, transitos),
      tipos,
      transitos,
    ).propuestas;
  }

  /** Ajustes de partidas en tránsito aplicados del periodo (Fase 23). */
  async ajustesTransitoAplicados(
    groupId: string,
    p: PeriodoConsolidacion,
  ): Promise<IntercompanyTransitAdjustment[]> {
    return this.dbs.db
      .select()
      .from(intercompanyTransitAdjustments)
      .where(
        and(
          eq(intercompanyTransitAdjustments.groupId, groupId),
          eq(intercompanyTransitAdjustments.periodFrom, p.desde),
          eq(intercompanyTransitAdjustments.periodTo, p.hasta),
          eq(intercompanyTransitAdjustments.status, 'aplicado'),
        ),
      )
      .orderBy(asc(intercompanyTransitAdjustments.createdAt));
  }

  /**
   * Asientos de consolidación de los ajustes de tránsito aplicados entre
   * sociedades integradas: escalados al menor % (proporcional) y convertidos
   * al tipo de cierre de la moneda (común) del par.
   */
  private lineasTransito(
    ms: MiembroCargado[],
    transitos: readonly IntercompanyTransitAdjustment[],
    tipos: Map<string, TiposCambioSociedad>,
  ): AjusteConsolidacion[] {
    const datos = new Map(ms.map(({ m }) => [m.memberCompanyId, m]));
    const out: AjusteConsolidacion[] = [];
    for (const a of transitos) {
      const v = datos.get(a.sellerCompanyId);
      const c = datos.get(a.buyerCompanyId);
      if (!v || !c) continue;
      if (
        v.method === 'puesta_equivalencia' ||
        c.method === 'puesta_equivalencia'
      )
        continue;
      const pct = (m: CorporateGroupMember) =>
        m.method === 'proporcional' ? toCents(m.ownershipPct) : 10_000n;
      const minimo = pct(v) < pct(c) ? pct(v) : pct(c);
      // Fase 40: en divisa las líneas ya están en moneda de presentación
      // (tipos de cierre fijados al aplicar): solo se escalan.
      if (a.buyerCurrency) {
        const lineas = a.lines as AjusteConsolidacion['lineas'];
        const divisa: AjusteConsolidacion = {
          concepto: `Partidas en tránsito y diferencia de cambio intragrupo ${a.sellerCompanyId} → ${a.buyerCompanyId}`,
          origen: 'automatico',
          lineas,
        };
        out.push(
          minimo === 10_000n
            ? divisa
            : escalarAjuste(divisa, (cents) =>
                applyPct(cents, fromCents(minimo)),
              ),
        );
        continue;
      }
      const t = tipos.get(a.sellerCompanyId);
      const base = ajusteTransitoIntragrupo({
        concepto: `Partidas en tránsito intragrupo ${a.sellerCompanyId} → ${a.buyerCompanyId}`,
        cobroEnTransito: a.collectionInTransit,
        pagoEnTransito: a.paymentInTransit,
      });
      if (!base) continue;
      out.push(
        escalarAjuste(base, (cents) => {
          let x = t
            ? toCents(convertirImporte(fromCents(cents), t.cierre))
            : cents;
          if (minimo !== 10_000n) x = applyPct(x, fromCents(minimo));
          return x;
        }),
      );
    }
    return out;
  }

  /**
   * Facturas intragrupo con su saldo a `hasta` (vencimientos y
   * liquidaciones vigentes con su instrumento) y anticipos pendientes de
   * aplicar, por par vendedor|comprador (Fase 23, casación de saldos).
   */
  async saldosIntragrupoDocumentos(
    ms: MiembroCargado[],
    p: PeriodoConsolidacion,
  ): Promise<
    Map<
      string,
      {
        vendedor: DocumentoSaldoIntragrupo[];
        comprador: DocumentoSaldoIntragrupo[];
        anticiposRecibidos: bigint;
        anticiposEntregados: bigint;
      }
    >
  > {
    const ids = ms.map(({ m }) => m.memberCompanyId);
    const nifDe = new Map(
      ms.map(({ m, nif }) => [normalizarNif(nif), m.memberCompanyId]),
    );
    const nifs = [...nifDe.keys()].filter(Boolean);
    const out = new Map<
      string,
      {
        vendedor: DocumentoSaldoIntragrupo[];
        comprador: DocumentoSaldoIntragrupo[];
        anticiposRecibidos: bigint;
        anticiposEntregados: bigint;
      }
    >();
    if (ids.length < 2 || nifs.length === 0) return out;
    const par = (k: string) => {
      let x = out.get(k);
      if (!x) {
        x = {
          vendedor: [],
          comprador: [],
          anticiposRecibidos: 0n,
          anticiposEntregados: 0n,
        };
        out.set(k, x);
      }
      return x;
    };
    const docs = await this.dbs.db.execute(sql`
      select i.id, i.company_id as company, i.kind as kind, i.invoice_number as numero,
        i.issue_date::text as fecha, ${nifNorm(sql`c.tax_id`)} as nif,
        (select coalesce(sum(pm.amount), 0) from payment_milestones pm
          where pm.invoice_id = i.id)::text as total,
        coalesce((select json_agg(json_build_object(
            'fecha', ps.settled_on::text,
            'importe', ps.amount::text,
            'instrumento', case
              when ps.source = 'anticipo' then 'anticipo'
              when ps.source = 'compensacion' then 'compensacion'
              when ps.check_id is not null then 'talon'
              when ps.remittance_item_id is not null then 'remesa'
              else 'transferencia' end)
            order by ps.settled_on, ps.id)
          from payment_settlements ps
          join payment_milestones pm2 on pm2.id = ps.milestone_id
          where pm2.invoice_id = i.id and ps.status = 'vigente'
            and ps.settled_on <= ${p.hasta}), '[]'::json) as liquidaciones
      from invoices i join contacts c on c.id = i.contact_id
      where i.company_id in (${lista(ids)}) and i.deleted_at is null
        and i.status in ${ESTADOS_FACTURA} and i.issue_date <= ${p.hasta}
        and ${nifNorm(sql`c.tax_id`)} in (${lista(nifs)})
      order by i.issue_date, i.id`);
    for (const row of docs.rows as {
      id: string;
      company: string;
      kind: string;
      numero: string;
      fecha: string;
      nif: string;
      total: string;
      liquidaciones: DocumentoSaldoIntragrupo['liquidaciones'];
    }[]) {
      const otra = nifDe.get(row.nif);
      if (!otra || otra === row.company) continue;
      const venta = row.kind === 'venta';
      const x = par(
        venta ? `${row.company}|${otra}` : `${otra}|${row.company}`,
      );
      (venta ? x.vendedor : x.comprador).push({
        id: row.id,
        numero: row.numero,
        fecha: row.fecha,
        total: row.total,
        liquidaciones: row.liquidaciones,
      });
    }
    const anticipos = await this.dbs.db.execute(sql`
      select a.company_id as company, a.direction as direction, ${nifNorm(sql`c.tax_id`)} as nif,
        coalesce(sum(a.amount - coalesce((select sum(ps.amount) from payment_settlements ps
          where ps.advance_id = a.id and ps.status = 'vigente'
            and ps.settled_on <= ${p.hasta}), 0)), 0)::text as pendiente
      from third_party_advances a join contacts c on c.id = a.contact_id
      where a.company_id in (${lista(ids)}) and a.status = 'vigente'
        and a.received_on <= ${p.hasta}
        and ${nifNorm(sql`c.tax_id`)} in (${lista(nifs)})
      group by 1, 2, 3`);
    for (const row of anticipos.rows as {
      company: string;
      direction: string;
      nif: string;
      pendiente: string;
    }[]) {
      const otra = nifDe.get(row.nif);
      if (!otra || otra === row.company) continue;
      if (row.direction === 'cobro') {
        par(`${row.company}|${otra}`).anticiposRecibidos += toCents(
          row.pendiente,
        );
      } else {
        par(`${otra}|${row.company}`).anticiposEntregados += toCents(
          row.pendiente,
        );
      }
    }
    return out;
  }

  /**
   * Facturas intragrupo (por NIF del contacto) entre sociedades del
   * perímetro, con un año de margen a cada lado del periodo para detectar
   * los cortes. Ventas del vendedor y compras del comprador por par.
   */
  async documentosIntragrupo(
    ms: MiembroCargado[],
    p: PeriodoConsolidacion,
  ): Promise<
    Map<
      string,
      { ventas: DocumentoIntragrupo[]; compras: DocumentoIntragrupo[] }
    >
  > {
    const ids = ms.map(({ m }) => m.memberCompanyId);
    const nifDe = new Map(
      ms.map(({ m, nif }) => [normalizarNif(nif), m.memberCompanyId]),
    );
    const nifs = [...nifDe.keys()].filter(Boolean);
    const out = new Map<
      string,
      { ventas: DocumentoIntragrupo[]; compras: DocumentoIntragrupo[] }
    >();
    if (ids.length < 2 || nifs.length === 0) return out;
    const r = await this.dbs.db.execute(sql`
      select i.id, i.company_id as company, i.kind as kind, i.invoice_number as numero,
        i.issue_date::text as fecha, i.base_amount::text as base,
        ${nifNorm(sql`c.tax_id`)} as nif
      from invoices i join contacts c on c.id = i.contact_id
      where i.company_id in (${lista(ids)}) and i.deleted_at is null
        and i.status in ${ESTADOS_FACTURA}
        and i.issue_date between (${p.desde}::date - 366) and (${p.hasta}::date + 366)
        and ${nifNorm(sql`c.tax_id`)} in (${lista(nifs)})
      order by i.issue_date, i.id`);
    for (const row of r.rows as {
      id: string;
      company: string;
      kind: string;
      numero: string;
      fecha: string;
      base: string;
      nif: string;
    }[]) {
      const otra = nifDe.get(row.nif);
      if (!otra || otra === row.company) continue;
      const venta = row.kind === 'venta';
      const k = venta ? `${row.company}|${otra}` : `${otra}|${row.company}`;
      let par = out.get(k);
      if (!par) {
        par = { ventas: [], compras: [] };
        out.set(k, par);
      }
      (venta ? par.ventas : par.compras).push({
        id: row.id,
        numero: row.numero,
        fecha: row.fecha,
        base: row.base,
      });
    }
    return out;
  }

  /** Estados consolidados; un periodo cerrado devuelve su snapshot. */
  async estados(
    groupId: string,
    input: PeriodoConsolidacion,
  ): Promise<EstadosConsolidadosDto> {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    const [cierre] = await this.dbs.db
      .select()
      .from(consolidationClosings)
      .where(
        and(
          eq(consolidationClosings.groupId, g.id),
          eq(consolidationClosings.periodFrom, p.desde),
          eq(consolidationClosings.periodTo, p.hasta),
        ),
      );
    if (cierre) {
      const snap = cierre.snapshot as EstadosConsolidadosDto;
      // El snapshot también exige acceso actual a sus sociedades.
      await this.exigirAcceso(snap.sociedades.map((s) => s.companyId));
      return { ...snap, cerrado: true };
    }
    return this.calcularEstados(g, p);
  }

  async intercompania(groupId: string, input: PeriodoConsolidacion) {
    const e = await this.estados(groupId, input);
    return {
      grupoId: e.grupoId,
      desde: e.desde,
      hasta: e.hasta,
      descuadre: e.descuadreIntercompania,
      conciliacion: e.conciliacionIntragrupo,
    };
  }

  async tesoreria(groupId: string, hasta: string): Promise<TesoreriaGrupoDto> {
    const p = periodoConsolidacionSchema.parse({ desde: hasta, hasta });
    const g = await this.cargarGrupo(groupId);
    // Las puestas en equivalencia no integran tesorería ni cartera.
    const ms = (await this.perimetro(g, p)).filter(
      ({ m }) => m.method !== 'puesta_equivalencia',
    );
    const ids = ms.map(({ m }) => m.memberCompanyId);
    const tipos = await this.tiposPerimetro(g, ms, p, ['cierre']);
    // Moneda extranjera: todo al tipo de cierre de `hasta`.
    const aCierre = (id: string, cents: bigint) => {
      const t = tipos.get(id);
      return t ? toCents(convertirImporte(fromCents(cents), t.cierre)) : cents;
    };
    const [saldos, ops, cartera] = await Promise.all([
      this.saldos(ids, { desde: '1900-01-01', hasta }),
      this.operaciones(ms, p),
      this.dbs.db.execute(sql`
        select p.company_id as company,
          count(*) filter (where p.status in ('adjudicada', 'en_curso'))::int as activas,
          coalesce(sum(p.contract_amount) filter (where p.status in ('adjudicada', 'en_curso')), 0)::text as contratado,
          coalesce(sum(uc.cum) filter (where p.status in ('adjudicada', 'en_curso')), 0)::text as certificado
        from projects p
        left join lateral (select c.cumulative_amount as cum from certifications c
          where c.project_id = p.id and c.deleted_at is null order by c.seq desc limit 1) uc on true
        where p.company_id in (${lista(ids)}) and p.deleted_at is null
        group by p.company_id`),
    ]);
    const nombre = new Map(
      ms.map(({ m, nombre: n }) => [m.memberCompanyId, n]),
    );
    const pos = posicionTesoreriaGrupo(
      ms.map(({ m }) => {
        const id = m.memberCompanyId;
        const e = ops.externo.get(id)!;
        const liquidez = sumCents(
          (saldos.get(id) ?? [])
            .filter((s) => s.codigo.startsWith('57'))
            .map((s) => toCents(s.saldoDeudor)),
        );
        return {
          companyId: id,
          metodo: m.method as MetodoConsolidacion,
          participacionPct: m.ownershipPct,
          liquidez: fromCents(aCierre(id, liquidez)),
          cobrosExternos: fromCents(aCierre(id, e.cobros)),
          cobrosIntragrupo: fromCents(aCierre(id, e.cobrosIg)),
          pagosExternos: fromCents(aCierre(id, e.pagos)),
          pagosIntragrupo: fromCents(aCierre(id, e.pagosIg)),
        };
      }),
    );
    const filasCartera = new Map(
      (
        cartera.rows as {
          company: string;
          activas: number;
          contratado: string;
          certificado: string;
        }[]
      ).map((r) => [r.company, r]),
    );
    return {
      grupoId: g.id,
      hasta,
      ...pos,
      porSociedad: pos.porSociedad.map((s) => ({
        ...s,
        nombre: nombre.get(s.companyId)!,
      })),
      cartera: ids.map((id) => {
        const r = filasCartera.get(id);
        const contratado = aCierre(id, toCents(r?.contratado ?? '0'));
        const certificado = aCierre(id, toCents(r?.certificado ?? '0'));
        return {
          companyId: id,
          nombre: nombre.get(id)!,
          obrasActivas: Number(r?.activas ?? 0),
          contratado: fromCents(contratado),
          certificado: fromCents(certificado),
          pendienteCertificar: fromCents(contratado - certificado),
        };
      }),
    };
  }

  /* ─────────────────────── ajustes y cierres ─────────────────────── */

  async exigirPeriodoAbierto(groupId: string, fecha: string) {
    const [c] = await this.dbs.db
      .select({
        desde: consolidationClosings.periodFrom,
        hasta: consolidationClosings.periodTo,
      })
      .from(consolidationClosings)
      .where(
        and(
          eq(consolidationClosings.groupId, groupId),
          sql`${fecha} between ${consolidationClosings.periodFrom} and ${consolidationClosings.periodTo}`,
        ),
      )
      .limit(1);
    if (c) {
      throw new ConflictException({
        code: 'CONSOLIDATION_PERIOD_CLOSED',
        message: `La consolidación del periodo ${c.desde} – ${c.hasta} está cerrada`,
      });
    }
  }

  async ajustes(groupId: string): Promise<AjusteConsolidacionDto[]> {
    const g = await this.cargarGrupo(groupId);
    const filas = await this.dbs.db
      .select()
      .from(consolidationAdjustments)
      .where(eq(consolidationAdjustments.groupId, g.id))
      .orderBy(desc(consolidationAdjustments.adjustmentDate));
    return filas.map((a) => this.ajusteDto(a));
  }

  async crearAjuste(groupId: string, input: AjusteConsolidacionCreateInput) {
    const d = ajusteConsolidacionCreateSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    if (d.companyId) await this.exigirAcceso([d.companyId]);
    await this.exigirPeriodoAbierto(g.id, d.fecha);
    const { userId } = this.ctx();
    const a = await this.dbs.db.transaction(async (tx) => {
      const [nuevo] = await tx
        .insert(consolidationAdjustments)
        .values({
          companyId: g.companyId,
          groupId: g.id,
          adjustmentDate: d.fecha,
          description: d.concepto,
          debitAccount: d.cuentaDebe,
          creditAccount: d.cuentaHaber,
          amount: d.importe.toFixed(2),
          memberCompanyId: d.companyId ?? null,
          createdBy: userId,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'consolidation_adjustment',
        entityId: nuevo.id,
        action: 'create',
        newData: nuevo,
      });
      return nuevo;
    });
    return this.ajusteDto(a);
  }

  async anularAjuste(
    groupId: string,
    id: string,
    input: AnularAjusteInput,
    version?: number,
  ) {
    const { motivo } = anularAjusteSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    const a = await this.dbs.db.transaction(async (tx) => {
      const [actual] = await tx
        .select()
        .from(consolidationAdjustments)
        .where(
          and(
            eq(consolidationAdjustments.id, id),
            eq(consolidationAdjustments.groupId, g.id),
          ),
        )
        .for('update');
      if (!actual) {
        throw new NotFoundException({
          code: 'CONSOLIDATION_ADJUSTMENT_NOT_FOUND',
          message: 'Ajuste no encontrado',
        });
      }
      verificarVersion(actual.version, version);
      if (actual.status === 'anulado') {
        throw new ConflictException({
          code: 'CONSOLIDATION_ADJUSTMENT_CANCELLED',
          message: 'El ajuste ya está anulado',
        });
      }
      await this.exigirPeriodoAbierto(g.id, actual.adjustmentDate);
      const nuevo = (await cambiarEstado(
        tx,
        consolidationAdjustments,
        'consolidation_adjustment',
        id,
        'vigente',
        'anulado',
        { cancelReason: motivo },
        version,
      )) as ConsolidationAdjustment;
      await this.audit.registrar(tx, {
        entityType: 'consolidation_adjustment',
        entityId: id,
        action: 'update',
        oldData: { status: actual.status },
        newData: { status: 'anulado', motivo },
      });
      return nuevo;
    });
    return this.ajusteDto(a);
  }

  async cierres(groupId: string): Promise<CierreConsolidacionDto[]> {
    const g = await this.cargarGrupo(groupId);
    const filas = await this.dbs.db
      .select()
      .from(consolidationClosings)
      .where(eq(consolidationClosings.groupId, g.id))
      .orderBy(desc(consolidationClosings.periodTo));
    return filas.map((c) => ({
      id: c.id,
      desde: c.periodFrom,
      hasta: c.periodTo,
      resultado: (c.snapshot as EstadosConsolidadosDto).totales.resultado,
      cerradoEn: c.createdAt.toISOString(),
      cerradoPor: c.createdBy,
    }));
  }

  /**
   * Cierra (congela) un periodo: guarda el snapshot de los estados. No cierra
   * con descuadres intercompañía salvo `forzar` (queda auditado).
   */
  async cerrar(
    groupId: string,
    input: PeriodoConsolidacion & { forzar?: boolean },
  ) {
    const p = periodoConsolidacionSchema.parse(input);
    const g = await this.cargarGrupo(groupId);
    const estados = await this.calcularEstados(g, p);
    if (estados.descuadreIntercompania && !input.forzar) {
      throw new ConflictException({
        code: 'INTERCOMPANY_MISMATCH',
        message:
          'Hay descuadres intercompañía en el periodo: concílialos (o ajústalos) antes de cerrar, o fuerza el cierre',
        conciliacion: estados.conciliacionIntragrupo.filter((c) => c.descuadre),
      });
    }
    const { userId } = this.ctx();
    await this.dbs.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(consolidationClosings)
        .values({
          companyId: g.companyId,
          groupId: g.id,
          periodFrom: p.desde,
          periodTo: p.hasta,
          snapshot: { ...estados, cerrado: true },
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!c) {
        throw new ConflictException({
          code: 'CONSOLIDATION_PERIOD_CLOSED',
          message: 'Ese periodo ya está cerrado',
        });
      }
      await this.audit.registrar(tx, {
        entityType: 'consolidation_closing',
        entityId: c.id,
        action: 'create',
        newData: {
          desde: p.desde,
          hasta: p.hasta,
          resultado: estados.totales.resultado,
          forzado: Boolean(input.forzar && estados.descuadreIntercompania),
        },
      });
    });
    return this.cierres(groupId);
  }
}
