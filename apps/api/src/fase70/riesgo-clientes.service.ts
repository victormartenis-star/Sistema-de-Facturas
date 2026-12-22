import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import {
  contacts,
  creditInsurance,
  customerCreditLimits,
  customerScores,
  dunningLetters,
  dunningRuns,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_FASE70 as E,
  INDEMNIZACION_COBRO_CENTIMOS,
  addDays,
  daysBetween,
  adicionalNeto,
  evaluarLimite,
  exposicionCliente,
  interesesDemora,
  nivelReclamacion,
  probabilidadCobro,
  scoringCliente,
  toCents,
  todayIso,
  type ClaseScoring,
  type EjecutarReclamacionesInput,
  type Exposicion,
  type HistorialCliente,
  type LimiteRiesgoInput,
  type ModoLimite,
  type PrevisionCobrosQuery,
  type ReclamacionesQuery,
  type RechazarLimiteInput,
  type SeguroCreditoInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { liquidacionEnVigorA } from '../contabilidad/conciliacion-cierre.service';
import { DbService } from '../db/db.service';
import { dto55 } from '../fase55/ambito';
import {
  conflicto,
  noEncontrado,
  noValido,
  sodConflicto,
} from '../fase64/comun';
import { escribir67 } from '../fase67/comun';

type Limite = typeof customerCreditLimits.$inferSelect;
type Ejecutor = Tx | DbService['db'];

/** Vencimiento de cobro pendiente de una factura de venta a la fecha. */
interface Vencimiento {
  contactId: string;
  invoiceId: string;
  numero: string;
  milestoneId: string;
  kind: 'ordinario' | 'retencion';
  vencimiento: string;
  pendiente: bigint;
  importe: bigint;
  cobros: { fecha: string; importe: bigint }[];
  dudoso: boolean;
}

interface DatosCliente {
  contactId: string;
  nombre: string;
  nif: string | null;
  vencimientos: Vencimiento[];
  exposicion: Exposicion;
  historial: HistorialCliente;
  retrasoMedioDias: number;
}

const FACTURAS_CONTABLES = sql.raw(`('aprobada', 'pagada', 'rectificada')`);
const ORDEN_CLASE: Record<ClaseScoring, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
};
const euros = (c: bigint) => {
  const s = c < 0n ? '-' : '';
  const a = c < 0n ? -c : c;
  return `${s}${(a / 100n).toLocaleString('es-ES')},${(a % 100n).toString().padStart(2, '0')} €`;
};
const sumar = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
const sumarPor = <T>(xs: T[], f: (x: T) => bigint) => sumar(xs.map(f));

const dtoLimite = (l: Limite) => ({
  id: l.id,
  contactId: l.contactId,
  version: l.version,
  importe: l.limitCents,
  modo: l.mode as ModoLimite,
  fechaRevision: l.reviewDate,
  motivo: l.reason,
  estado: l.status,
  creadoPor: l.createdBy,
  creadoEn: l.createdAt,
  revisadoPor: l.reviewedBy,
  revisadoEn: l.reviewedAt,
  motivoRevision: l.reviewReason,
  sustituidoEn: l.supersededAt,
});

/** Texto de la carta por plantilla; el importe reclamado incluye intereses. */
function cuerpoCarta(c: {
  plantilla: 'recordatorio' | 'reclamacion' | 'requerimiento';
  cliente: string;
  numero: string;
  vencimiento: string;
  dias: number;
  pendiente: bigint;
  intereses: bigint;
  indemnizacion: bigint;
  fecha: string;
}) {
  const base = `Factura ${c.numero}, vencida el ${c.vencimiento} (${c.dias} días): pendiente ${euros(c.pendiente)}.`;
  const extra =
    c.intereses > 0n || c.indemnizacion > 0n
      ? ` Intereses de demora a ${c.fecha}: ${euros(c.intereses)}; indemnización por costes de cobro: ${euros(c.indemnizacion)} (Ley 3/2004).`
      : '';
  switch (c.plantilla) {
    case 'recordatorio':
      return `Estimado cliente ${c.cliente}: le recordamos que tiene pendiente de pago la siguiente factura. ${base} Si ya ha realizado el pago, ignore este aviso.`;
    case 'reclamacion':
      return `Estimado cliente ${c.cliente}: no hemos recibido el pago de la siguiente factura pese a nuestro recordatorio. ${base}${extra} Le rogamos que regularice la deuda en los próximos 10 días.`;
    case 'requerimiento':
      return `Requerimiento formal de pago a ${c.cliente}. ${base}${extra} De no recibir el pago en 15 días, iniciaremos las acciones legales que correspondan.`;
  }
}

/**
 * Riesgo de crédito de clientes y gestión del cobro (Fase 70): exposición
 * total por cliente, límite con propuesta y aprobación por otra persona,
 * scoring interno, reclamación escalonada (manual o programada) con intereses
 * de demora, previsión de cobros y seguro de crédito. Toda la empresa: un
 * usuario limitado a algunas obras no lo ve.
 */
@Injectable()
export class RiesgoClientesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  /* ─────────────────────────── comunes ─────────────────────────── */

  private async ambitoEmpresa(tx?: Tx) {
    if ((await this.dbs.getObrasAccesibles(tx)) !== null)
      throw new ForbiddenException({
        code: E.ALCANCE,
        message:
          'El riesgo de clientes abarca toda la empresa y tu acceso está limitado a algunas obras',
      });
  }

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) => {
        await this.ambitoEmpresa(tx);
        return dto55(await fn(tx, this.dbs.getCompanyId()));
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private async escribir<T>(
    o: {
      entidad: 'customer_credit_limit' | 'dunning_run' | 'credit_insurance';
      ruta: string;
      metodo?: 'POST' | 'PUT';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
      cerrojo: string;
    },
    ejecutar: Parameters<typeof escribir67<T>>[3],
  ) {
    await this.ambitoEmpresa();
    return escribir67<T>(
      this.dbs,
      this.audit,
      { ...o, metodo: o.metodo ?? 'POST', fase: 70 },
      ejecutar,
    );
  }

  private async cliente(ex: Ejecutor, companyId: string, contactId: string) {
    const [c] = await ex
      .select({
        id: contacts.id,
        nombre: contacts.legalName,
        nif: contacts.taxId,
        kind: contacts.kind,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          eq(contacts.id, contactId),
          sql`${contacts.deletedAt} is null`,
        ),
      )
      .limit(1);
    if (!c || c.kind === 'proveedor')
      throw noEncontrado(E.CLIENTE, 'Cliente no encontrado');
    return c;
  }

  /* ─────────────────────────── datos ─────────────────────────── */

  /**
   * Datos de riesgo de los clientes (uno o todos) a la fecha. Sin
   * `contactId` devuelve solo los clientes con alguna factura de venta,
   * exposición o límite.
   */
  private async datos(
    ex: Ejecutor,
    companyId: string,
    fecha: string,
    o: { contactId?: string; excluirCertificacionId?: string } = {},
  ): Promise<DatosCliente[]> {
    const deCliente = (col: string) =>
      o.contactId ? sql`and ${sql.raw(col)} = ${o.contactId}` : sql``;
    const hace12 = addDays(fecha, -365);
    const hace24 = addDays(fecha, -730);

    const venc = await ex.execute(sql`
      select * from (
        select i.contact_id as "contactId", i.id as "invoiceId", i.invoice_number as numero,
          pm.id as "milestoneId", pm.kind::text as kind, pm.due_date::text as vencimiento,
          pm.amount::text as importe,
          (pm.amount - coalesce((select sum(ps.amount) from payment_settlements ps
            where ps.company_id = pm.company_id and ps.milestone_id = pm.id
              and ${liquidacionEnVigorA(fecha)} and ps.settled_on <= ${fecha}), 0))::text as pendiente,
          coalesce((select json_agg(json_build_object('fecha', ps.settled_on::text, 'importe', ps.amount::text))
            from payment_settlements ps
            where ps.company_id = pm.company_id and ps.milestone_id = pm.id
              and ${liquidacionEnVigorA(fecha)} and ps.settled_on <= ${fecha}), '[]'::json) as cobros,
          exists (select 1 from impairment_files f where f.company_id = i.company_id
            and f.invoice_id = i.id and f.kind = 'credito' and f.status = 'aprobado'
            and f.accrual_date <= ${fecha}) as dudoso
        from payment_milestones pm
        join invoices i on i.id = pm.invoice_id and i.company_id = pm.company_id
        where pm.company_id = ${companyId} and pm.direction = 'cobro'
          and i.kind = 'venta' and i.status in ${FACTURAS_CONTABLES}
          and i.deleted_at is null and i.issue_date <= ${fecha}
          ${deCliente('i.contact_id')}
      ) v where v.pendiente::numeric > 0
      order by v.vencimiento, v.numero`);

    // Lo que se debe devolver al cliente por rectificativas aprobadas.
    const abonos = await ex.execute(sql`
      select v."contactId", sum(v.pendiente)::text as importe from (
        select i.contact_id as "contactId",
          pm.amount - coalesce((select sum(ps.amount) from payment_settlements ps
            where ps.company_id = pm.company_id and ps.milestone_id = pm.id
              and ${liquidacionEnVigorA(fecha)} and ps.settled_on <= ${fecha}), 0) as pendiente
        from payment_milestones pm
        join invoices i on i.id = pm.invoice_id and i.company_id = pm.company_id
        where pm.company_id = ${companyId} and pm.direction = 'pago'
          and i.kind = 'venta' and i.rectifies_invoice_id is not null
          and i.status in ${FACTURAS_CONTABLES}
          and i.deleted_at is null and i.issue_date <= ${fecha}
          ${deCliente('i.contact_id')}
      ) v where v.pendiente > 0
      group by v."contactId"`);

    const hist = await ex.execute(sql`
      select i.contact_id as "contactId",
        min(i.issue_date)::text as primera,
        coalesce(sum(i.total_amount) filter (where i.issue_date > ${hace12}), 0)::text as volumen,
        coalesce((select round(sum(ps.amount * greatest(0, ps.settled_on - pm.due_date))
            / nullif(sum(ps.amount), 0))
          from payment_settlements ps
          join payment_milestones pm on pm.company_id = ps.company_id and pm.id = ps.milestone_id
          join invoices j on j.company_id = pm.company_id and j.id = pm.invoice_id
          where ps.company_id = ${companyId} and j.company_id = ${companyId} and j.contact_id = i.contact_id
            and j.kind = 'venta' and j.deleted_at is null
            and pm.direction = 'cobro' and pm.kind = 'ordinario'
            and ${liquidacionEnVigorA(fecha)}
            and ps.settled_on <= ${fecha} and ps.settled_on > ${hace24}), 0)::int as retraso,
        ((select count(*) from impairment_files f where f.company_id = ${companyId}
            and f.contact_id = i.contact_id and f.kind = 'credito'
            and f.status <> 'rechazado' and f.accrual_date > ${hace12} and f.accrual_date <= ${fecha})
          + (select count(*) from dunning_letters dl
            join dunning_runs dr on dr.company_id = dl.company_id and dr.id = dl.run_id
            where dl.company_id = ${companyId} and dl.contact_id = i.contact_id
              and dl.level = 3 and dr.run_date > ${hace12} and dr.run_date <= ${fecha}))::int as incidencias
      from invoices i
      where i.company_id = ${companyId} and i.kind = 'venta'
        and i.status in ${FACTURAS_CONTABLES} and i.deleted_at is null
        and i.issue_date <= ${fecha} ${deCliente('i.contact_id')}
      group by i.contact_id`);

    const prod = await ex.execute(sql`
      select co.contact_id as "contactId", coalesce(sum(c.period_amount), 0)::text as importe
      from certifications c
      join (select distinct project_id, contact_id from contratos_obra
        where company_id = ${companyId} and tipo = 'cliente' and deleted_at is null) co
        on co.project_id = c.project_id
      where c.company_id = ${companyId} and c.status = 'borrador'
        and c.deleted_at is null and c.cert_date <= ${fecha}
        ${o.excluirCertificacionId ? sql`and c.id <> ${o.excluirCertificacionId}` : sql``}
        ${deCliente('co.contact_id')}
      group by co.contact_id`);

    const avales = await ex.execute(sql`
      select g.contact_id as "contactId", coalesce(sum(g.outstanding_amount), 0)::text as importe
      from bank_guarantees g
      where g.company_id = ${companyId} and g.direction = 'emitido'
        and g.status in ('vigente', 'liberado_parcial') and g.contact_id is not null
        and g.issue_date <= ${fecha} ${deCliente('g.contact_id')}
      group by g.contact_id`);

    const ofertas = await ex.execute(sql`
      select o.client_id as "contactId", o.probability_bps as pb,
        coalesce((select b.sale_cents from bids b where b.company_id = o.company_id
          and b.opportunity_id = o.id and b.status in ('borrador', 'presentada')
          order by b.number desc limit 1), o.estimated_amount_cents, 0)::text as importe
      from opportunities o
      where o.company_id = ${companyId} and o.client_id is not null
        and o.stage in ('prospecto', 'estudio', 'presentada')
        ${deCliente('o.client_id')}`);

    const limites = await ex
      .select({ contactId: customerCreditLimits.contactId })
      .from(customerCreditLimits)
      .where(
        and(
          eq(customerCreditLimits.companyId, companyId),
          eq(customerCreditLimits.status, 'aprobado'),
          o.contactId
            ? eq(customerCreditLimits.contactId, o.contactId)
            : undefined,
        ),
      );

    type Fila = Record<string, unknown>;
    const porCliente = (rows: Fila[]) => {
      const m = new Map<string, Fila[]>();
      for (const r of rows) {
        const k = r.contactId as string;
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      return m;
    };
    const mVenc = porCliente(venc.rows as Fila[]);
    const mHist = new Map(
      (hist.rows as Fila[]).map((r) => [r.contactId as string, r]),
    );
    const mProd = new Map(
      (prod.rows as Fila[]).map((r) => [
        r.contactId as string,
        toCents(r.importe as string),
      ]),
    );
    const mAval = new Map(
      (avales.rows as Fila[]).map((r) => [
        r.contactId as string,
        toCents(r.importe as string),
      ]),
    );
    const mAbono = new Map(
      (abonos.rows as Fila[]).map((r) => [
        r.contactId as string,
        toCents(r.importe as string),
      ]),
    );
    const mOfer = porCliente(ofertas.rows as Fila[]);

    const ids = new Set<string>([
      ...mVenc.keys(),
      ...mHist.keys(),
      ...mProd.keys(),
      ...mAval.keys(),
      ...mOfer.keys(),
      ...limites.map((l) => l.contactId),
    ]);
    if (o.contactId) ids.add(o.contactId);
    if (ids.size === 0) return [];
    const nombres = await ex
      .select({
        id: contacts.id,
        nombre: contacts.legalName,
        nif: contacts.taxId,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.companyId, companyId),
          inArray(contacts.id, [...ids]),
          sql`${contacts.kind} <> 'proveedor'`,
        ),
      );

    return nombres
      .map((c) => {
        const vs: Vencimiento[] = (mVenc.get(c.id) ?? []).map((r) => ({
          contactId: c.id,
          invoiceId: r.invoiceId as string,
          numero: r.numero as string,
          milestoneId: r.milestoneId as string,
          kind: r.kind as Vencimiento['kind'],
          vencimiento: r.vencimiento as string,
          pendiente: toCents(r.pendiente as string),
          importe: toCents(r.importe as string),
          cobros: (r.cobros as { fecha: string; importe: string }[]).map(
            (x) => ({
              fecha: x.fecha,
              importe: toCents(x.importe),
            }),
          ),
          dudoso: r.dudoso as boolean,
        }));
        const ordinarios = vs.filter((v) => v.kind === 'ordinario');
        const pendienteCobro = sumarPor(ordinarios, (v) => v.pendiente);
        const vencido = sumarPor(
          ordinarios.filter((v) => v.vencimiento < fecha),
          (v) => v.pendiente,
        );
        const h = mHist.get(c.id);
        const retraso = Number(h?.retraso ?? 0);
        const primera = h?.primera as string | undefined;
        return {
          contactId: c.id,
          nombre: c.nombre,
          nif: c.nif,
          vencimientos: vs,
          retrasoMedioDias: retraso,
          exposicion: exposicionCliente({
            pendienteCobro,
            retenciones: sumarPor(
              vs.filter((v) => v.kind === 'retencion'),
              (v) => v.pendiente,
            ),
            produccionSinFacturar: mProd.get(c.id) ?? 0n,
            avales: mAval.get(c.id) ?? 0n,
            abonosPendientes: mAbono.get(c.id) ?? 0n,
            ofertas: (mOfer.get(c.id) ?? []).map((r) => ({
              importe: BigInt(r.importe as string),
              probabilidadPb: Number(r.pb),
            })),
          }),
          historial: {
            retrasoMedioDias: retraso,
            vencidoPb:
              pendienteCobro === 0n
                ? 0
                : Number((vencido * 10_000n) / pendienteCobro),
            antiguedadMeses: primera
              ? Math.max(0, Math.floor(daysBetween(primera, fecha) / 30))
              : 0,
            incidencias: Number(h?.incidencias ?? 0),
            volumen12m: toCents((h?.volumen as string | undefined) ?? '0'),
          },
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  private async limiteAprobado(
    ex: Ejecutor,
    companyId: string,
    contactId: string,
  ) {
    const [l] = await ex
      .select()
      .from(customerCreditLimits)
      .where(
        and(
          eq(customerCreditLimits.companyId, companyId),
          eq(customerCreditLimits.contactId, contactId),
          eq(customerCreditLimits.status, 'aprobado'),
        ),
      )
      .limit(1);
    return l;
  }

  private async limitesPorCliente(ex: Ejecutor, companyId: string) {
    const ls = await ex
      .select()
      .from(customerCreditLimits)
      .where(
        and(
          eq(customerCreditLimits.companyId, companyId),
          sql`${customerCreditLimits.status} in ('aprobado', 'propuesto')`,
        ),
      );
    const m = new Map<string, { aprobado?: Limite; propuesto?: Limite }>();
    for (const l of ls) {
      const x = m.get(l.contactId) ?? {};
      if (l.status === 'aprobado') x.aprobado = l;
      else x.propuesto = l;
      m.set(l.contactId, x);
    }
    return m;
  }

  private async scoringsPrevios(
    ex: Ejecutor,
    companyId: string,
    fecha: string,
  ) {
    const r = await ex.execute(sql`
      select contact_id as "contactId", score_date::text as fecha, points, grade
      from (select s.*, row_number() over (partition by contact_id order by score_date desc) n
        from customer_scores s where s.company_id = ${companyId} and s.score_date <= ${fecha}) x
      where n <= 2 order by contact_id, score_date desc`);
    const m = new Map<
      string,
      { fecha: string; puntos: number; clase: ClaseScoring }[]
    >();
    for (const x of r.rows as {
      contactId: string;
      fecha: string;
      points: number;
      grade: ClaseScoring;
    }[])
      m.set(x.contactId, [
        ...(m.get(x.contactId) ?? []),
        { fecha: x.fecha, puntos: Number(x.points), clase: x.grade },
      ]);
    return m;
  }

  private async ultimoTipoDemora(
    ex: Ejecutor,
    companyId: string,
    fecha: string,
  ) {
    const [r] = await ex
      .select({ tipo: dunningRuns.lateRateBp })
      .from(dunningRuns)
      .where(
        and(
          eq(dunningRuns.companyId, companyId),
          eq(dunningRuns.source, 'manual'),
          lte(dunningRuns.runDate, fecha),
        ),
      )
      .orderBy(desc(dunningRuns.runDate))
      .limit(1);
    return r?.tipo ?? null;
  }

  private async segurosVigentes(
    ex: Ejecutor,
    companyId: string,
    fecha: string,
    contactId?: string,
  ) {
    return ex
      .select()
      .from(creditInsurance)
      .where(
        and(
          eq(creditInsurance.companyId, companyId),
          lte(creditInsurance.validFrom, fecha),
          gte(creditInsurance.validTo, fecha),
          contactId ? eq(creditInsurance.contactId, contactId) : undefined,
        ),
      )
      .orderBy(desc(creditInsurance.validFrom));
  }

  /* ─────────────────────────── consultas ─────────────────────────── */

  /** Ficha de riesgo de un cliente; con `importe`, evalúa esa operación nueva. */
  riesgo(id: string, fecha = todayIso(), importe?: string) {
    // Postgres devuelve los UUID en minúsculas y los mapas por cliente comparan texto.
    const contactId = id.toLowerCase();
    return this.leer(async (tx, companyId) => {
      await this.cliente(tx, companyId, contactId);
      const [d] = await this.datos(tx, companyId, fecha, { contactId });
      const lims =
        (await this.limitesPorCliente(tx, companyId)).get(contactId) ?? {};
      const aprobado = lims.aprobado;
      const scoring = scoringCliente(d!.historial);
      const previos =
        (await this.scoringsPrevios(tx, companyId, fecha)).get(contactId) ?? [];
      const tipo = await this.ultimoTipoDemora(tx, companyId, fecha);
      const [seguro] = await this.segurosVigentes(
        tx,
        companyId,
        fecha,
        contactId,
      );
      const cartas = await tx
        .select()
        .from(dunningLetters)
        .where(
          and(
            eq(dunningLetters.companyId, companyId),
            eq(dunningLetters.contactId, contactId),
          ),
        )
        .orderBy(desc(dunningLetters.createdAt))
        .limit(20);
      const ordinarios = d!.vencimientos.filter((v) => v.kind === 'ordinario');
      return {
        cliente: { id: d!.contactId, nombre: d!.nombre, nif: d!.nif },
        fecha,
        exposicion: d!.exposicion,
        limite: aprobado ? dtoLimite(aprobado) : null,
        limitePropuesto: lims.propuesto ? dtoLimite(lims.propuesto) : null,
        revisionVencida: !!aprobado && aprobado.reviewDate <= fecha,
        evaluacion: evaluarLimite(
          d!.exposicion.total,
          aprobado
            ? {
                importe: aprobado.limitCents,
                modo: aprobado.mode as ModoLimite,
              }
            : null,
          adicionalNeto(d!.exposicion, importe ? BigInt(importe) : 0n),
        ),
        scoring: { ...scoring, anterior: previos[0] ?? null },
        historial: d!.historial,
        tipoDemoraPb: tipo,
        vencimientos: d!.vencimientos.map((v) => {
          const dias = Math.max(0, daysBetween(v.vencimiento, fecha));
          return {
            ...v,
            diasVencido: dias,
            nivel:
              v.kind === 'ordinario'
                ? nivelReclamacion(v.vencimiento, fecha).nivel
                : 0,
            interesesDemora:
              tipo !== null && v.kind === 'ordinario'
                ? interesesDemora(
                    v.importe,
                    v.vencimiento,
                    fecha,
                    tipo,
                    v.cobros,
                  )
                : null,
          };
        }),
        seguro: seguro
          ? {
              id: seguro.id,
              aseguradora: seguro.insurer,
              poliza: seguro.policyNumber,
              cobertura: seguro.coveredCents,
              coberturaPb: seguro.coverageBp,
              desde: seguro.validFrom,
              hasta: seguro.validTo,
              plazoAvisoDias: seguro.noticeDays,
              // Lo que pagaría hoy el seguro: el pendiente por su porcentaje, hasta la cobertura.
              cubierto: (() => {
                const x =
                  ((d!.exposicion.pendienteCobro + d!.exposicion.retenciones) *
                    BigInt(seguro.coverageBp)) /
                  10_000n;
                return x < seguro.coveredCents ? x : seguro.coveredCents;
              })(),
              // Impagados que hay que comunicar a la aseguradora dentro del plazo.
              impagadosAComunicar: ordinarios
                .filter((v) => v.vencimiento < fecha)
                .map((v) => ({
                  invoiceId: v.invoiceId,
                  numero: v.numero,
                  vencimiento: v.vencimiento,
                  pendiente: v.pendiente,
                  fechaLimiteAviso: addDays(v.vencimiento, seguro.noticeDays),
                  plazoVencido:
                    addDays(v.vencimiento, seguro.noticeDays) < fecha,
                })),
            }
          : null,
        cartas: cartas.map((c) => ({
          id: c.id,
          runId: c.runId,
          invoiceId: c.invoiceId,
          nivel: c.level,
          plantilla: c.template,
          diasVencido: c.daysOverdue,
          pendiente: c.pendingCents,
          intereses: c.interestCents,
          indemnizacion: c.feeCents,
          creadaEn: c.createdAt,
        })),
      };
    });
  }

  /** Riesgo de todos los clientes con actividad: la bandeja de gerencia. */
  riesgos(fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const ds = await this.datos(tx, companyId, fecha);
      const lims = await this.limitesPorCliente(tx, companyId);
      return ds.map((d) => {
        const l = lims.get(d.contactId);
        const s = scoringCliente(d.historial);
        return {
          contactId: d.contactId,
          nombre: d.nombre,
          nif: d.nif,
          exposicion: d.exposicion,
          vencido: sumarPor(
            d.vencimientos.filter(
              (v) => v.kind === 'ordinario' && v.vencimiento < fecha,
            ),
            (v) => v.pendiente,
          ),
          evaluacion: evaluarLimite(
            d.exposicion.total,
            l?.aprobado
              ? {
                  importe: l.aprobado.limitCents,
                  modo: l.aprobado.mode as ModoLimite,
                }
              : null,
          ),
          limitePropuesto: l?.propuesto ? dtoLimite(l.propuesto) : null,
          puntos: s.puntos,
          clase: s.clase,
        };
      });
    });
  }

  limites(estado?: string) {
    return this.leer(async (tx, companyId) => {
      const rows = await tx
        .select({ l: customerCreditLimits, nombre: contacts.legalName })
        .from(customerCreditLimits)
        .innerJoin(
          contacts,
          and(
            eq(contacts.companyId, customerCreditLimits.companyId),
            eq(contacts.id, customerCreditLimits.contactId),
          ),
        )
        .where(
          and(
            eq(customerCreditLimits.companyId, companyId),
            estado ? eq(customerCreditLimits.status, estado) : undefined,
          ),
        )
        // Los pendientes de decidir, siempre dentro del tope.
        .orderBy(
          sql`${customerCreditLimits.status} = 'propuesto' desc`,
          desc(customerCreditLimits.createdAt),
        )
        .limit(500);
      return rows.map((r) => ({ ...dtoLimite(r.l), cliente: r.nombre }));
    });
  }

  /**
   * Previsión de cobros: cada vencimiento pendiente con su probabilidad y
   * fecha esperada por el historial del cliente, agrupado por mes y cliente.
   */
  prevision(q: PrevisionCobrosQuery) {
    const fecha = q.fecha ?? todayIso();
    const meses = Number(q.meses ?? 3);
    return this.leer(async (tx, companyId) => {
      const ds = await this.datos(tx, companyId, fecha);
      const fin = (() => {
        const [y, m] = fecha.split('-').map(Number) as [number, number];
        const t = y * 12 + (m - 1) + meses;
        return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
      })();
      const porMes = new Map<string, { pendiente: bigint; esperado: bigint }>();
      let posterior = { pendiente: 0n, esperado: 0n };
      const porCliente = ds
        .filter((d) => d.vencimientos.length > 0)
        .map((d) => {
          let pendiente = 0n;
          let esperado = 0n;
          for (const v of d.vencimientos) {
            const p = probabilidadCobro(
              {
                importe: v.pendiente,
                vencimiento: v.vencimiento,
                dudoso: v.dudoso,
              },
              d.retrasoMedioDias,
              fecha,
            );
            pendiente += v.pendiente;
            esperado += p.esperado;
            const mes = p.fechaEsperada.slice(0, 7);
            if (mes >= fin)
              posterior = {
                pendiente: posterior.pendiente + v.pendiente,
                esperado: posterior.esperado + p.esperado,
              };
            else {
              const x = porMes.get(mes) ?? { pendiente: 0n, esperado: 0n };
              porMes.set(mes, {
                pendiente: x.pendiente + v.pendiente,
                esperado: x.esperado + p.esperado,
              });
            }
          }
          return {
            contactId: d.contactId,
            nombre: d.nombre,
            retrasoMedioDias: d.retrasoMedioDias,
            pendiente,
            esperado,
          };
        });
      return {
        fecha,
        meses,
        pendiente: sumarPor(porCliente, (c) => c.pendiente),
        esperado: sumarPor(porCliente, (c) => c.esperado),
        porMes: [...porMes.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([mes, x]) => ({ mes, ...x })),
        posterior,
        porCliente,
      };
    });
  }

  /**
   * Alertas: límite superado, revisión del límite vencida, cliente que
   * empeora su clase de scoring y cobro previsto no producido.
   */
  alertas(fecha = todayIso()) {
    return this.leer(async (tx, companyId) => {
      const ds = await this.datos(tx, companyId, fecha);
      const lims = await this.limitesPorCliente(tx, companyId);
      const previos = await this.scoringsPrevios(tx, companyId, fecha);
      const r: {
        tipo:
          | 'limite_superado'
          | 'revision_limite'
          | 'scoring_empeora'
          | 'cobro_no_producido';
        contactId: string;
        cliente: string;
        detalle: string;
        importe?: bigint;
        invoiceId?: string;
      }[] = [];
      for (const d of ds) {
        const l = lims.get(d.contactId)?.aprobado;
        if (l) {
          const ev = evaluarLimite(d.exposicion.total, {
            importe: l.limitCents,
            modo: l.mode as ModoLimite,
          });
          if (ev.estado === 'superado')
            r.push({
              tipo: 'limite_superado',
              contactId: d.contactId,
              cliente: d.nombre,
              detalle: `Exposición ${euros(ev.exposicion)} sobre un límite de ${euros(l.limitCents)} (${l.mode})`,
              importe: ev.exceso,
            });
          if (l.reviewDate <= fecha)
            r.push({
              tipo: 'revision_limite',
              contactId: d.contactId,
              cliente: d.nombre,
              detalle: `El límite debía revisarse el ${l.reviewDate}`,
            });
        }
        const [ult, ant] = previos.get(d.contactId) ?? [];
        if (ult && ant && ORDEN_CLASE[ult.clase] > ORDEN_CLASE[ant.clase])
          r.push({
            tipo: 'scoring_empeora',
            contactId: d.contactId,
            cliente: d.nombre,
            detalle: `Pasa de ${ant.clase} (${ant.puntos}) el ${ant.fecha} a ${ult.clase} (${ult.puntos}) el ${ult.fecha}`,
          });
        for (const v of d.vencimientos)
          if (
            v.kind === 'ordinario' &&
            !v.dudoso &&
            addDays(v.vencimiento, d.retrasoMedioDias) < fecha
          )
            r.push({
              tipo: 'cobro_no_producido',
              contactId: d.contactId,
              cliente: d.nombre,
              detalle: `Factura ${v.numero}: se esperaba cobrar el ${addDays(v.vencimiento, d.retrasoMedioDias)}`,
              importe: v.pendiente,
              invoiceId: v.invoiceId,
            });
      }
      return r;
    });
  }

  reclamaciones(q: ReclamacionesQuery) {
    return this.leer(async (tx, companyId) => {
      const runs = await tx
        .select()
        .from(dunningRuns)
        .where(
          and(
            eq(dunningRuns.companyId, companyId),
            q.desde ? gte(dunningRuns.runDate, q.desde) : undefined,
            q.hasta ? lte(dunningRuns.runDate, q.hasta) : undefined,
          ),
        )
        .orderBy(desc(dunningRuns.runDate))
        .limit(100);
      return Promise.all(runs.map((x) => this.dtoEjecucion(tx, x)));
    });
  }

  private async dtoEjecucion(ex: Ejecutor, x: typeof dunningRuns.$inferSelect) {
    const cartas = await ex
      .select({ c: dunningLetters, cliente: contacts.legalName })
      .from(dunningLetters)
      .innerJoin(
        contacts,
        and(
          eq(contacts.companyId, dunningLetters.companyId),
          eq(contacts.id, dunningLetters.contactId),
        ),
      )
      .where(
        and(
          eq(dunningLetters.companyId, x.companyId),
          eq(dunningLetters.runId, x.id),
        ),
      )
      .orderBy(contacts.legalName, dunningLetters.dueDate);
    return {
      id: x.id,
      fecha: x.runDate,
      origen: x.source,
      tipoDemoraPb: x.lateRateBp,
      cartas: x.letters,
      pendiente: x.pendingCents,
      intereses: x.interestCents,
      candidatosDudoso: x.doubtfulCandidates,
      creadoPor: x.createdBy,
      creadoEn: x.createdAt,
      detalle: cartas.map(({ c, cliente }) => ({
        id: c.id,
        contactId: c.contactId,
        cliente,
        invoiceId: c.invoiceId,
        milestoneId: c.milestoneId,
        nivel: c.level,
        plantilla: c.template,
        vencimiento: c.dueDate,
        diasVencido: c.daysOverdue,
        pendiente: c.pendingCents,
        intereses: c.interestCents,
        indemnizacion: c.feeCents,
        texto: c.body,
      })),
    };
  }

  seguros(fecha?: string) {
    return this.leer(async (tx, companyId) => {
      const rows = await tx
        .select({ s: creditInsurance, cliente: contacts.legalName })
        .from(creditInsurance)
        .innerJoin(
          contacts,
          and(
            eq(contacts.companyId, creditInsurance.companyId),
            eq(contacts.id, creditInsurance.contactId),
          ),
        )
        .where(
          and(
            eq(creditInsurance.companyId, companyId),
            fecha ? lte(creditInsurance.validFrom, fecha) : undefined,
            fecha ? gte(creditInsurance.validTo, fecha) : undefined,
          ),
        )
        .orderBy(contacts.legalName, desc(creditInsurance.validFrom));
      return rows.map(({ s, cliente }) => ({
        id: s.id,
        contactId: s.contactId,
        cliente,
        aseguradora: s.insurer,
        poliza: s.policyNumber,
        cobertura: s.coveredCents,
        coberturaPb: s.coverageBp,
        desde: s.validFrom,
        hasta: s.validTo,
        plazoAvisoDias: s.noticeDays,
      }));
    });
  }

  /* ─────────────────────────── límite ─────────────────────────── */

  /** Propone un límite (administración); lo decide otra persona aprobadora. */
  proponerLimite(contactId: string, d: LimiteRiesgoInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'customer_credit_limit',
        ruta: `clientes/${contactId}/limite`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        cerrojo: `limite:${contactId}`,
      },
      async (tx, companyId, userId) => {
        await this.cliente(tx, companyId, contactId);
        const [abierto] = await tx
          .select({ id: customerCreditLimits.id })
          .from(customerCreditLimits)
          .where(
            and(
              eq(customerCreditLimits.companyId, companyId),
              eq(customerCreditLimits.contactId, contactId),
              eq(customerCreditLimits.status, 'propuesto'),
            ),
          )
          .limit(1);
        if (abierto)
          throw conflicto(
            E.LIMITE_ABIERTO,
            'Ya hay un límite propuesto para este cliente: decídelo antes de proponer otro',
          );
        const [l] = await tx
          .insert(customerCreditLimits)
          .values({
            companyId,
            contactId,
            limitCents: BigInt(d.importeCentimos),
            mode: d.modo,
            reviewDate: d.fechaRevision,
            reason: d.motivo,
            createdBy: userId,
          })
          .returning();
        return { respuesta: dtoLimite(l!), entidadId: l!.id };
      },
    );
  }

  private async paraDecidir(
    tx: Tx,
    companyId: string,
    userId: string,
    id: string,
    version: number,
  ) {
    const [l] = await tx
      .select()
      .from(customerCreditLimits)
      .where(
        and(
          eq(customerCreditLimits.companyId, companyId),
          eq(customerCreditLimits.id, id),
        ),
      )
      .for('no key update');
    if (!l)
      throw noEncontrado(
        E.LIMITE_NO_ENCONTRADO,
        'Límite de riesgo no encontrado',
      );
    if (l.version !== version) throw conflictoVersion(l.version);
    if (l.status !== 'propuesto')
      throw conflicto(
        E.LIMITE_ESTADO,
        `El límite está ${l.status}: solo se decide uno propuesto`,
      );
    if (l.createdBy === userId)
      throw sodConflicto(
        'Quien propuso el límite no puede decidirlo: lo hace otra persona',
      );
    return l;
  }

  /** Aprueba el límite propuesto; el aprobado anterior queda sustituido. */
  aprobarLimite(id: string, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'el límite');
    return this.escribir(
      {
        entidad: 'customer_credit_limit',
        ruta: `clientes/limites/${id}/aprobar`,
        cuerpo: {},
        clave,
        version,
        cerrojo: `limite-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const l = await this.paraDecidir(tx, companyId, userId, id, version);
        // Mismo cerrojo que la emisión (exigirLimite): no se cruza con una factura en curso.
        await tx.execute(
          sql`select id from contacts where company_id = ${companyId} and id = ${l.contactId} for no key update`,
        );
        const ahora = new Date();
        const anterior = await this.limiteAprobadoBloqueado(
          tx,
          companyId,
          l.contactId,
        );
        if (anterior)
          await tx
            .update(customerCreditLimits)
            .set({
              status: 'sustituido',
              supersededAt: ahora,
              version: anterior.version + 1,
            })
            .where(
              and(
                eq(customerCreditLimits.companyId, companyId),
                eq(customerCreditLimits.id, anterior.id),
              ),
            );
        const [n] = await tx
          .update(customerCreditLimits)
          .set({
            status: 'aprobado',
            reviewedBy: userId,
            reviewedAt: ahora,
            version: l.version + 1,
          })
          .where(
            and(
              eq(customerCreditLimits.companyId, companyId),
              eq(customerCreditLimits.id, id),
            ),
          )
          .returning();
        return {
          respuesta: dtoLimite(n!),
          entidadId: id,
          anterior: dtoLimite(l),
          meta: anterior ? { sustituye: anterior.id } : undefined,
        };
      },
    );
  }

  private async limiteAprobadoBloqueado(
    tx: Tx,
    companyId: string,
    contactId: string,
  ) {
    const [l] = await tx
      .select()
      .from(customerCreditLimits)
      .where(
        and(
          eq(customerCreditLimits.companyId, companyId),
          eq(customerCreditLimits.contactId, contactId),
          eq(customerCreditLimits.status, 'aprobado'),
        ),
      )
      .for('no key update');
    return l;
  }

  rechazarLimite(
    id: string,
    d: RechazarLimiteInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'el límite');
    return this.escribir(
      {
        entidad: 'customer_credit_limit',
        ruta: `clientes/limites/${id}/rechazar`,
        cuerpo: d,
        clave,
        version,
        cerrojo: `limite-id:${id}`,
      },
      async (tx, companyId, userId) => {
        const l = await this.paraDecidir(tx, companyId, userId, id, version);
        const [n] = await tx
          .update(customerCreditLimits)
          .set({
            status: 'rechazado',
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo,
            version: l.version + 1,
          })
          .where(
            and(
              eq(customerCreditLimits.companyId, companyId),
              eq(customerCreditLimits.id, id),
            ),
          )
          .returning();
        return {
          respuesta: dtoLimite(n!),
          entidadId: id,
          anterior: dtoLimite(l),
        };
      },
    );
  }

  /**
   * Control al emitir una certificación (u otra venta): con un límite en modo
   * bloqueo, la exposición más el importe nuevo no puede superarlo. La
   * autorización es que gerencia apruebe un límite mayor o en modo aviso.
   * Bloquea la fila del cliente para serializar emisiones simultáneas.
   */
  async exigirLimite(
    tx: Tx,
    contactId: string,
    importe: bigint,
    fecha: string,
    excluirCertificacionId?: string,
  ) {
    const companyId = this.dbs.getCompanyId();
    await tx.execute(
      sql`select id from contacts where company_id = ${companyId} and id = ${contactId} for no key update`,
    );
    const l = await this.limiteAprobado(tx, companyId, contactId);
    if (!l) return null;
    // Una fecha de emisión anterior no deja fuera lo facturado después.
    const hoy = todayIso();
    const corte = fecha > hoy ? fecha : hoy;
    const [d] = await this.datos(tx, companyId, corte, {
      contactId,
      excluirCertificacionId,
    });
    const ev = evaluarLimite(
      d?.exposicion.total ?? 0n,
      { importe: l.limitCents, modo: l.mode as ModoLimite },
      d ? adicionalNeto(d.exposicion, importe) : importe,
    );
    if (ev.bloquea)
      throw conflicto(
        E.LIMITE_SUPERADO,
        // Las cifras de riesgo son de toda la empresa: solo las ve quien no está limitado a obras.
        (await this.dbs.getObrasAccesibles(tx)) === null
          ? `El cliente superaría su límite de riesgo (${euros(l.limitCents)}): exposición con esta operación ${euros(ev.exposicion)}, exceso ${euros(ev.exceso)}. Necesita que gerencia apruebe un límite mayor.`
          : 'El cliente superaría su límite de riesgo. Necesita que gerencia apruebe un límite mayor.',
      );
    return ev;
  }

  /* ─────────────────────────── reclamación ─────────────────────────── */

  /** Reclamación manual a una fecha con el tipo legal de demora indicado. */
  ejecutarReclamaciones(d: EjecutarReclamacionesInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'dunning_run',
        ruta: 'cobros/reclamaciones/ejecutar',
        cuerpo: d,
        clave,
        cerrojo: 'reclamaciones',
      },
      async (tx, companyId, userId) => {
        if (d.fecha > todayIso())
          throw noValido(E.DATOS, 'No se reclama a una fecha futura');
        const x = await this.ejecutarEnTx(
          tx,
          companyId,
          userId,
          d.fecha,
          d.tipoDemoraPb,
        );
        return { respuesta: x, entidadId: x.id };
      },
    );
  }

  /**
   * Reclamación programada de la empresa del contexto: usa el último tipo de
   * demora (sin ninguna manual previa no hay tipo y se omite) y no repite el
   * día. Devuelve null si no tocaba.
   */
  async ejecutarAutomatica(fecha: string) {
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`fase70:${companyId}:reclamaciones`}))`,
      );
      const tipo = await this.ultimoTipoDemora(tx, companyId, fecha);
      if (tipo === null) return { omitida: 'sin_tipo_demora' as const };
      const [hecha] = await tx
        .select({ id: dunningRuns.id })
        .from(dunningRuns)
        .where(
          and(
            eq(dunningRuns.companyId, companyId),
            eq(dunningRuns.runDate, fecha),
          ),
        )
        .limit(1);
      if (hecha) return { omitida: 'ya_ejecutada' as const };
      const [posterior] = await tx
        .select({ id: dunningRuns.id })
        .from(dunningRuns)
        .where(
          and(
            eq(dunningRuns.companyId, companyId),
            gte(dunningRuns.runDate, fecha),
          ),
        )
        .limit(1);
      if (posterior) return { omitida: 'hay_posterior' as const };
      const x = await this.ejecutarEnTx(tx, companyId, null, fecha, tipo);
      await this.audit.registrar(tx, {
        entityType: 'dunning_run',
        entityId: x.id,
        action: 'create',
        newData: dto55(x),
        meta: { fase: 70, origen: 'automatico' },
      });
      return { ejecucion: x };
    });
  }

  private async ejecutarEnTx(
    tx: Tx,
    companyId: string,
    userId: string | null,
    fecha: string,
    tipoPb: number,
  ) {
    const [hecha] = await tx
      .select({ id: dunningRuns.id })
      .from(dunningRuns)
      .where(
        and(
          eq(dunningRuns.companyId, companyId),
          eq(dunningRuns.runDate, fecha),
        ),
      )
      .limit(1);
    if (hecha)
      throw conflicto(
        E.EJECUCION_REPETIDA,
        `Ya hay una reclamación ejecutada el ${fecha}`,
      );
    const [posterior] = await tx
      .select({ fecha: dunningRuns.runDate })
      .from(dunningRuns)
      .where(
        and(
          eq(dunningRuns.companyId, companyId),
          gte(dunningRuns.runDate, fecha),
        ),
      )
      .limit(1);
    if (posterior)
      throw conflicto(
        E.EJECUCION_FUERA_ORDEN,
        `Ya hay una reclamación posterior (${posterior.fecha}): no se reclama hacia atrás`,
      );
    const ds = await this.datos(tx, companyId, fecha);
    const enviadas = await tx.execute(sql`
      select milestone_id as "milestoneId", max(level)::int as nivel
      from dunning_letters where company_id = ${companyId} group by milestone_id`);
    const ultimo = new Map(
      (enviadas.rows as { milestoneId: string; nivel: number }[]).map((r) => [
        r.milestoneId,
        Number(r.nivel),
      ]),
    );
    const cobradas = await tx.execute(sql`
      select distinct invoice_id as "invoiceId" from dunning_letters
      where company_id = ${companyId} and fee_cents > 0`);
    const conIndemnizacion = new Set(
      (cobradas.rows as { invoiceId: string }[]).map((r) => r.invoiceId),
    );

    const cartas: Omit<
      typeof dunningLetters.$inferInsert,
      'runId' | 'companyId'
    >[] = [];
    const dudosos = new Set<string>();
    for (const d of ds)
      for (const v of d.vencimientos) {
        if (v.kind !== 'ordinario' || v.dudoso || v.vencimiento >= fecha)
          continue;
        const dias = daysBetween(v.vencimiento, fecha);
        const n = nivelReclamacion(
          v.vencimiento,
          fecha,
          ultimo.get(v.milestoneId) ?? 0,
        );
        if (n.proponerDudoso) dudosos.add(v.invoiceId);
        if (!n.enviar || !n.plantilla) continue;
        const intereses =
          n.nivel >= 2
            ? interesesDemora(v.importe, v.vencimiento, fecha, tipoPb, v.cobros)
            : 0n;
        const indemnizacion =
          n.nivel >= 2 && !conIndemnizacion.has(v.invoiceId)
            ? INDEMNIZACION_COBRO_CENTIMOS
            : 0n;
        if (indemnizacion > 0n) conIndemnizacion.add(v.invoiceId);
        cartas.push({
          contactId: d.contactId,
          invoiceId: v.invoiceId,
          milestoneId: v.milestoneId,
          level: Math.min(n.nivel, 3),
          template: n.plantilla,
          dueDate: v.vencimiento,
          daysOverdue: dias,
          pendingCents: v.pendiente,
          interestCents: intereses,
          feeCents: indemnizacion,
          body: cuerpoCarta({
            plantilla: n.plantilla,
            cliente: d.nombre,
            numero: v.numero,
            vencimiento: v.vencimiento,
            dias,
            pendiente: v.pendiente,
            intereses,
            indemnizacion,
            fecha,
          }),
        });
      }

    const [run] = await tx
      .insert(dunningRuns)
      .values({
        companyId,
        runDate: fecha,
        source: userId ? 'manual' : 'automatico',
        lateRateBp: tipoPb,
        letters: cartas.length,
        pendingCents: sumarPor(cartas, (c) => c.pendingCents as bigint),
        interestCents: sumarPor(cartas, (c) => c.interestCents as bigint),
        doubtfulCandidates: dudosos.size,
        createdBy: userId,
      })
      .returning();
    if (cartas.length)
      await tx
        .insert(dunningLetters)
        .values(cartas.map((c) => ({ ...c, companyId, runId: run!.id })));
    // Scoring fechado de los clientes con facturas: base de la alerta de empeoramiento.
    const conHistorial = ds.filter(
      (d) => d.historial.antiguedadMeses > 0 || d.vencimientos.length > 0,
    );
    if (conHistorial.length)
      await tx.insert(customerScores).values(
        conHistorial.map((d) => {
          // Los requerimientos de esta ejecución ya cuentan como incidencias.
          const nuevos = cartas.filter(
            (c) => c.contactId === d.contactId && c.level === 3,
          ).length;
          const historial = {
            ...d.historial,
            incidencias: d.historial.incidencias + nuevos,
          };
          const s = scoringCliente(historial);
          return {
            companyId,
            contactId: d.contactId,
            scoreDate: fecha,
            points: s.puntos,
            grade: s.clase,
            factors: { ...s, historial: dto55(historial) },
            runId: run!.id,
          };
        }),
      );
    return {
      ...(await this.dtoEjecucion(tx, run!)),
      candidatosDudosoFacturas: [...dudosos],
      scorings: conHistorial.length,
    };
  }

  /* ─────────────────────────── seguro de crédito ─────────────────────────── */

  registrarSeguro(d: SeguroCreditoInput, clave?: string) {
    return this.escribir(
      {
        entidad: 'credit_insurance',
        ruta: 'cobros/seguros-credito',
        cuerpo: d,
        clave,
        cerrojo: `seguro:${d.contactId}`,
      },
      async (tx, companyId, userId) => {
        await this.cliente(tx, companyId, d.contactId);
        const [ya] = await tx
          .select({ id: creditInsurance.id })
          .from(creditInsurance)
          .where(
            and(
              eq(creditInsurance.companyId, companyId),
              eq(creditInsurance.contactId, d.contactId),
              eq(creditInsurance.policyNumber, d.poliza),
            ),
          )
          .limit(1);
        if (ya)
          throw conflicto(
            E.SEGURO_REPETIDO,
            'Esa póliza ya está registrada para el cliente',
          );
        const [s] = await tx
          .insert(creditInsurance)
          .values({
            companyId,
            contactId: d.contactId,
            insurer: d.aseguradora,
            policyNumber: d.poliza,
            coveredCents: BigInt(d.coberturaCentimos),
            coverageBp: d.coberturaPb,
            validFrom: d.desde,
            validTo: d.hasta,
            noticeDays: d.plazoAvisoDias,
            createdBy: userId,
          })
          .returning();
        return {
          respuesta: {
            id: s!.id,
            contactId: s!.contactId,
            aseguradora: s!.insurer,
            poliza: s!.policyNumber,
            cobertura: s!.coveredCents,
            coberturaPb: s!.coverageBp,
            desde: s!.validFrom,
            hasta: s!.validTo,
            plazoAvisoDias: s!.noticeDays,
          },
          entidadId: s!.id,
        };
      },
    );
  }
}
