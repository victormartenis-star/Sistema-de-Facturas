import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  corporateObligations as obligaciones,
  documents,
  legalThresholds as umbrales,
  thresholdEvaluations as evaluaciones,
  users,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_UMBRAL,
  MAGNITUDES,
  OBLIGACION_PREVIA,
  ROLES_LECTURA_ADMINISTRACION,
  alertasCumplimiento,
  calendarioSocietario,
  daysBetween,
  dosDeTresLimites,
  evaluarLimites,
  mesesDespues,
  semaforoObligacion,
  hoyMadrid,
  type AlertasCumplimientoQuery,
  type CalendarioSocietarioQuery,
  type CodigoUmbral,
  type DecidirEvaluacionInput,
  type EditarObligacionInput,
  type EstadoObligacion,
  type EvaluacionUmbralesInput,
  type EvidenciaObligacionInput,
  type GenerarCalendarioInput,
  type Motivo63Input,
  type TipoObligacion,
  type UmbralLegalInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { escribir56 } from '../fase56/escritura';
import {
  leerMagnitudes,
  reglaDe,
  situacionUmbrales,
  type Evaluacion63,
  type Umbral63,
} from './lectura';

type Obligacion63 = typeof obligaciones.$inferSelect;

const conflicto = (code: string, message: string) =>
  new ConflictException({ code, message });
const noValido = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });
const noEncontrado = (code: string, message: string) =>
  new NotFoundException({ code, message });

const dtoUmbral = (u: Umbral63) => ({
  id: u.id,
  ejercicio: u.year,
  codigo: u.code,
  limites: u.limits,
  minimoLimites: u.minimumLimits,
  ejerciciosConsecutivos: u.consecutiveYears,
  mide: u.yearLag === 1 ? 'anterior' : 'propio',
  comparador: u.comparison,
  rige: u.appliesWhen,
  fechaExigible: u.effectiveDate,
  consecuencia: u.consequence,
  norma: u.legalBasis,
  actualizadoPor: u.updatedBy,
  actualizadoEn: u.updatedAt,
  version: u.version,
});
const dtoEvaluacion = (e: Evaluacion63) => ({
  id: e.id,
  ejercicio: e.year,
  cifras: e.figures,
  resultados: e.results,
  huella: e.contentHash,
  referencia: e.reference,
  estado: e.status,
  creadoPor: e.createdBy,
  creadoEn: e.createdAt,
  decididoPor: e.reviewedBy,
  decididoEn: e.reviewedAt,
  motivoDecision: e.reviewReason,
  version: e.version,
});
const dtoObligacion = (o: Obligacion63) => ({
  id: o.id,
  ejercicio: o.year,
  tipo: o.kind,
  descripcion: o.description,
  vencimiento: o.dueDate,
  plazo:
    o.termMonths === null ? null : { meses: o.termMonths, desde: o.termFrom },
  norma: o.legalBasis,
  responsableId: o.responsibleId,
  estado: o.status,
  motivo: o.statusReason,
  evidencia:
    o.status === 'cumplida'
      ? {
          fecha: o.fulfilledDate,
          documentoId: o.evidenceDocumentId,
          sha256: o.evidenceHash,
          referencia: o.evidenceReference,
        }
      : null,
  version: o.version,
});

/** Umbrales legales, cifras que los deciden y obligaciones societarias. */
@Injectable()
export class CumplimientoService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private leer<T>(fn: (tx: Tx, companyId: string) => Promise<T>) {
    return this.dbs.db.transaction(
      async (tx) =>
        dto55(await fn(tx, (await ambito55(this.dbs, tx)).companyId)),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  private escribir<T>(
    o: {
      entidad: string;
      ruta: string;
      metodo: 'POST' | 'PUT' | 'PATCH';
      cuerpo: unknown;
      clave: string | undefined;
      version?: number;
    },
    fn: (
      tx: Tx,
      companyId: string,
      userId: string,
    ) => Promise<{ respuesta: T; entidadId?: string; anterior?: unknown }>,
  ) {
    return escribir56(
      this.dbs,
      this.audit,
      { ...o, fase: 63 },
      async (tx, companyId, userId) => {
        // Las obligaciones dependen unas de otras: una escritura cada vez.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`cumplimiento:${companyId}`}))`,
        );
        return fn(tx, companyId, userId);
      },
    );
  }

  /* ───────────────────────────── umbrales ───────────────────────────── */

  situacion(ejercicio: number) {
    const hoy = hoyMadrid();
    return this.leer(async (tx, companyId) => {
      const s = await situacionUmbrales(tx, companyId, ejercicio, hoy);
      return {
        ejercicio,
        fecha: hoy,
        umbrales: s.umbrales,
        sinCatalogo: s.sinCatalogo,
        magnitudes: s.magnitudes.map((m) => ({
          ejercicio: m.ejercicio,
          terminado: m.terminado,
          huella: m.huella,
          cifras: m.cifras,
          trabajadoresSinFecha: m.trabajadoresSinFecha,
          evaluacion: m.evaluacion && {
            id: m.evaluacion.id,
            estado: m.evaluacion.status,
            version: m.evaluacion.version,
            // El mayor, las facturas o la plantilla cambiaron después.
            desfasada: m.evaluacion.contentHash !== m.huella,
          },
        })),
      };
    });
  }

  /** Umbrales del ejercicio y obligaciones pendientes de cualquiera. */
  alertas(q: AlertasCumplimientoQuery) {
    const hoy = hoyMadrid();
    return this.leer(async (tx, companyId) => {
      const s = await situacionUmbrales(tx, companyId, q.ejercicio, hoy);
      const filas = await tx
        .select()
        .from(obligaciones)
        .where(
          and(
            eq(obligaciones.companyId, companyId),
            or(
              eq(obligaciones.status, 'pendiente'),
              eq(obligaciones.year, q.ejercicio),
            ),
          ),
        )
        .orderBy(asc(obligaciones.dueDate), asc(obligaciones.id));
      return {
        ejercicio: q.ejercicio,
        fecha: hoy,
        alertas: alertasCumplimiento({
          ...q,
          hoy,
          umbrales: s.umbrales,
          sinCatalogo: s.sinCatalogo,
          evaluaciones: s.magnitudes.flatMap((m) =>
            m.evaluacion
              ? [
                  {
                    ejercicio: m.ejercicio,
                    estado: m.evaluacion.status,
                    desfasada: m.evaluacion.contentHash !== m.huella,
                  },
                ]
              : [],
          ),
          obligaciones: filas
            .filter((o) => o.status === 'pendiente')
            .map((o) => ({
              tipo: o.kind as TipoObligacion,
              ejercicio: o.year,
              vencimiento: o.dueDate,
              conResponsable: o.responsibleId !== null,
              // El plazo no corre hasta que se aprueban las cuentas.
              estimada:
                o.termFrom === 'aprobacion' &&
                filas.some(
                  (a) =>
                    a.kind === 'aprobacion' &&
                    a.year === o.year &&
                    a.status === 'pendiente',
                ),
            })),
          conCalendario: filas.some((o) => o.year === q.ejercicio),
        }),
      };
    });
  }

  /** Quién puede responder de una obligación: solo nombre, sin más datos. */
  responsables() {
    return this.leer(async (tx, companyId) => ({
      responsables: await tx
        .select({ id: users.id, nombre: users.fullName })
        .from(users)
        .where(
          and(
            eq(users.companyId, companyId),
            eq(users.isActive, true),
            isNull(users.deletedAt),
            inArray(users.role, [...ROLES_LECTURA_ADMINISTRACION]),
          ),
        )
        .orderBy(asc(users.fullName), asc(users.id)),
    }));
  }

  catalogo(ejercicio: number) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      umbrales: (
        await tx
          .select()
          .from(umbrales)
          .where(
            and(
              eq(umbrales.companyId, companyId),
              eq(umbrales.year, ejercicio),
            ),
          )
          .orderBy(asc(umbrales.code))
      ).map(dtoUmbral),
    }));
  }

  /** La primera vez crea; después exige la versión leída. */
  fijarUmbral(
    ejercicio: number,
    codigo: CodigoUmbral,
    d: UmbralLegalInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version =
      ifMatch === undefined
        ? undefined
        : exigirIfMatchPositivo(ifMatch, 'el umbral');
    return this.escribir(
      {
        entidad: 'legal_threshold',
        ruta: `/cumplimiento/umbrales/${ejercicio}/${codigo}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const valores = {
          limits: d.limites,
          minimumLimits: d.minimoLimites,
          consecutiveYears: d.ejerciciosConsecutivos,
          yearLag: d.mide === 'anterior' ? 1 : 0,
          comparison: d.comparador,
          appliesWhen: d.rige,
          effectiveDate: d.fechaExigible,
          consequence: d.consecuencia,
          legalBasis: d.norma,
          updatedBy: userId,
          updatedAt: new Date(),
        };
        const [actual] = await tx
          .select()
          .from(umbrales)
          .where(
            and(
              eq(umbrales.companyId, companyId),
              eq(umbrales.year, ejercicio),
              eq(umbrales.code, codigo),
            ),
          )
          .for('no key update');
        if (!actual) {
          if (version !== undefined) throw conflictoVersion(0);
          const [nuevo] = await tx
            .insert(umbrales)
            .values({
              companyId,
              year: ejercicio,
              code: codigo,
              createdBy: userId,
              ...valores,
            })
            .returning();
          return { respuesta: dtoUmbral(nuevo), entidadId: nuevo.id };
        }
        // Ya existía: sin If-Match es una precondición ausente (428).
        if (actual.version !== exigirIfMatchPositivo(ifMatch, 'el umbral'))
          throw conflictoVersion(actual.version);
        const [nuevo] = await tx
          .update(umbrales)
          .set({ ...valores, version: actual.version + 1 })
          .where(
            and(eq(umbrales.companyId, companyId), eq(umbrales.id, actual.id)),
          )
          .returning();
        return {
          respuesta: dtoUmbral(nuevo),
          entidadId: nuevo.id,
          anterior: dtoUmbral(actual),
        };
      },
    );
  }

  /* ─────────────────────────── evaluaciones ─────────────────────────── */

  evaluaciones(ejercicio: number) {
    return this.leer(async (tx, companyId) => ({
      ejercicio,
      evaluaciones: (
        await tx
          .select()
          .from(evaluaciones)
          .where(
            and(
              eq(evaluaciones.companyId, companyId),
              eq(evaluaciones.year, ejercicio),
            ),
          )
          .orderBy(asc(evaluaciones.createdAt), asc(evaluaciones.id))
      ).map(dtoEvaluacion),
    }));
  }

  /** Congela las cifras de un ejercicio terminado para que otra persona las apruebe. */
  proponerEvaluacion(d: EvaluacionUmbralesInput, clave?: string) {
    const hoy = hoyMadrid();
    if (d.ejercicio >= Number(hoy.slice(0, 4)))
      throw noValido(
        'THRESHOLD_YEAR_NOT_FINISHED',
        `El ejercicio ${d.ejercicio} no ha terminado`,
      );
    return this.escribir(
      {
        entidad: 'threshold_evaluation',
        ruta: '/cumplimiento/evaluaciones',
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const [m] = await leerMagnitudes(tx, companyId, [d.ejercicio], hoy);
        if (m.evaluacion)
          throw conflicto(
            'THRESHOLD_EVALUATION_EXISTS',
            `El ejercicio ${d.ejercicio} ya tiene una evaluación: decídela o anúlala antes`,
          );
        this.exigirHuella(d.huella, m.huella);
        const declaradas = new Map(
          d.declaradas.map((x) => [x.magnitud, x.valor]),
        );
        const cifras = MAGNITUDES.map((magnitud) => ({
          magnitud,
          calculado: m.calculado[magnitud]?.toString() ?? null,
          declarado: declaradas.get(magnitud) ?? null,
        }));
        if (cifras.every((c) => c.calculado === null && c.declarado === null))
          throw noValido(
            'THRESHOLD_FIGURES_EMPTY',
            'No hay ninguna cifra que evaluar: decláralas con su documento',
          );
        const resultados = await this.resultados(
          tx,
          companyId,
          d.ejercicio,
          cifras,
        );
        const [e] = await tx
          .insert(evaluaciones)
          .values({
            companyId,
            year: d.ejercicio,
            figures: cifras,
            results: resultados,
            contentHash: m.huella,
            reference: d.referencia,
            createdBy: userId,
          })
          .returning();
        return { respuesta: dtoEvaluacion(e), entidadId: e.id };
      },
    );
  }

  /** Qué supera cada umbral que se mide con este ejercicio. */
  private async resultados(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    cifras: Evaluacion63['figures'],
  ) {
    const usadas = Object.fromEntries(
      cifras.map((c) => {
        const v = c.declarado ?? c.calculado;
        const valor = v === null ? null : BigInt(v);
        return [c.magnitud, { valor, proyectado: valor }];
      }),
    ) as Parameters<typeof evaluarLimites>[0]['cifras'];
    // Los umbrales que se miden con este ejercicio: los suyos y los del
    // siguiente que miran al año anterior.
    const catalogo = await tx
      .select()
      .from(umbrales)
      .where(
        and(
          eq(umbrales.companyId, companyId),
          sql`${umbrales.year} - ${umbrales.yearLag} = ${ejercicio}`,
        ),
      )
      .orderBy(asc(umbrales.year));
    return CODIGOS_UMBRAL.flatMap((codigo) => {
      const u = catalogo.find((x) => x.code === codigo);
      if (!u || u.limits.length === 0) return [];
      const regla = reglaDe(u);
      return [
        {
          codigo,
          supera: dosDeTresLimites(
            evaluarLimites({
              ejercicio: ejercicio,
              terminado: true,
              regla,
              cifras: usadas,
            }).map((l) => l.superado),
            regla.minimoLimites,
          ),
        },
      ];
    });
  }

  private exigirHuella(esperada: string, actual: string) {
    if (esperada !== actual)
      throw conflicto(
        'THRESHOLD_FIGURES_STALE',
        'Las cifras del ejercicio han cambiado: vuelve a consultarlas',
      );
  }

  decidirEvaluacion(
    id: string,
    d: DecidirEvaluacionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la evaluación');
    return this.escribir(
      {
        entidad: 'threshold_evaluation',
        ruta: `/cumplimiento/evaluaciones/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const [e] = await tx
          .select()
          .from(evaluaciones)
          .where(
            and(eq(evaluaciones.companyId, companyId), eq(evaluaciones.id, id)),
          )
          .for('no key update');
        if (!e)
          throw noEncontrado(
            'THRESHOLD_EVALUATION_NOT_FOUND',
            'Evaluación no encontrada',
          );
        if (e.version !== version) throw conflictoVersion(e.version);
        if (d.estado === 'aprobada') {
          if (e.createdBy === userId)
            throw new ForbiddenException({
              code: 'SOD_CONFLICT',
              message: 'Quien propone las cifras no puede aprobarlas',
            });
          if (e.status === 'propuesta') {
            const [m] = await leerMagnitudes(
              tx,
              companyId,
              [e.year],
              hoyMadrid(),
            );
            this.exigirHuella(e.contentHash, m.huella);
            // Los límites también pueden haber cambiado desde la propuesta.
            const texto = (r: Evaluacion63['results']) =>
              r.map((x) => `${x.codigo}:${x.supera}`).join();
            const ahora = await this.resultados(
              tx,
              companyId,
              e.year,
              e.figures,
            );
            if (texto(ahora) !== texto(e.results))
              throw conflicto(
                'THRESHOLD_RESULTS_STALE',
                'Los límites han cambiado desde la propuesta: recházala y vuelve a proponerla',
              );
          }
        }
        const nueva = await cambiarEstado(
          tx,
          evaluaciones,
          'threshold_evaluation',
          id,
          e.status as 'propuesta',
          d.estado,
          {
            reviewedBy: userId,
            reviewedAt: new Date(),
            reviewReason: d.motivo ?? null,
          },
          version,
        );
        return {
          respuesta: dtoEvaluacion(nueva),
          entidadId: id,
          anterior: dtoEvaluacion(e),
        };
      },
    );
  }

  /* ───────────────────────────── calendario ───────────────────────────── */

  calendario(q: CalendarioSocietarioQuery) {
    const hoy = hoyMadrid();
    return this.leer(async (tx, companyId) => {
      const filas = await tx
        .select({ o: obligaciones, responsable: users.fullName })
        .from(obligaciones)
        .leftJoin(users, eq(users.id, obligaciones.responsibleId))
        .where(
          and(
            eq(obligaciones.companyId, companyId),
            q.ejercicio === undefined
              ? sql`${obligaciones.dueDate} between ${`${q.anio}-01-01`} and ${`${q.anio}-12-31`}`
              : eq(obligaciones.year, q.ejercicio),
          ),
        )
        .orderBy(
          asc(obligaciones.dueDate),
          asc(obligaciones.kind),
          asc(obligaciones.id),
        );
      const sinAprobar = new Set(
        (await this.deTipo(tx, companyId, 'aprobacion'))
          .filter((a) => a.status === 'pendiente')
          .map((a) => a.year),
      );
      const estimada = (o: Obligacion63) =>
        o.termFrom === 'aprobacion' && sinAprobar.has(o.year);
      return {
        fecha: hoy,
        diasAviso: q.diasAviso,
        obligaciones: filas.map(({ o, responsable }) => ({
          ...dtoObligacion(o),
          responsable,
          semaforo: semaforoObligacion({
            estado: o.status as EstadoObligacion,
            vencimiento: o.dueDate,
            fechaCumplida: o.fulfilledDate,
            estimada: estimada(o),
            hoy,
            diasAviso: q.diasAviso,
          }),
          diasRestantes:
            o.status === 'pendiente' ? daysBetween(hoy, o.dueDate) : null,
          /** Cuenta desde una aprobación que aún no ha ocurrido. */
          estimado: estimada(o),
        })),
      };
    });
  }

  private deTipo(
    tx: Tx,
    companyId: string,
    tipo: TipoObligacion,
    ejercicio?: number,
  ) {
    return tx
      .select()
      .from(obligaciones)
      .where(
        and(
          eq(obligaciones.companyId, companyId),
          eq(obligaciones.kind, tipo),
          ejercicio === undefined
            ? undefined
            : eq(obligaciones.year, ejercicio),
        ),
      );
  }

  private async exigirResponsables(
    tx: Tx,
    companyId: string,
    ids: readonly (string | null | undefined)[],
  ) {
    const unicos = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!unicos.length) return;
    const filas = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.isActive, true),
          isNull(users.deletedAt),
          inArray(users.id, unicos),
        ),
      );
    if (filas.length !== unicos.length)
      throw noValido(
        'OBLIGATION_RESPONSIBLE_INVALID',
        'El responsable no es un usuario activo de la empresa',
      );
  }

  /**
   * Añade obligaciones a un ejercicio con su plazo y su norma. El auditor se
   * omite si las cifras ya confirman que la empresa no está obligada.
   */
  generarCalendario(
    ejercicio: number,
    d: GenerarCalendarioInput,
    clave?: string,
  ) {
    const hoy = hoyMadrid();
    return this.escribir(
      {
        entidad: 'corporate_obligation',
        ruta: `/cumplimiento/calendario/${ejercicio}`,
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        await this.exigirResponsables(
          tx,
          companyId,
          d.obligaciones.map((o) => o.responsableId),
        );
        const actuales = await tx
          .select()
          .from(obligaciones)
          .where(
            and(
              eq(obligaciones.companyId, companyId),
              eq(obligaciones.year, ejercicio),
            ),
          );
        const repetida = d.obligaciones.find(
          (o) =>
            o.tipo !== 'decision_socio_unico' &&
            actuales.some((a) => a.kind === o.tipo),
        );
        if (repetida)
          throw conflicto(
            'OBLIGATION_ALREADY_EXISTS',
            `El ejercicio ${ejercicio} ya tiene la obligación «${repetida.tipo}»`,
          );
        const omitidas: { tipo: TipoObligacion; motivo: string }[] = [];
        let reglas = d.obligaciones;
        if (reglas.some((o) => o.tipo === 'nombramiento_auditor')) {
          const s = await situacionUmbrales(tx, companyId, ejercicio, hoy);
          const auditoria = s.umbrales.find((u) => u.codigo === 'auditoria');
          if (auditoria?.vigente === false) {
            reglas = reglas.filter((o) => o.tipo !== 'nombramiento_auditor');
            omitidas.push({
              tipo: 'nombramiento_auditor',
              motivo: 'SIN_OBLIGACION_DE_AUDITORIA',
            });
          }
        }
        const aprobacion = actuales.find((a) => a.kind === 'aprobacion');
        const filas = calendarioSocietario(
          ejercicio,
          reglas,
          aprobacion
            ? {
                fecha: aprobacion.fulfilledDate ?? aprobacion.dueDate,
                real: aprobacion.fulfilledDate !== null,
              }
            : null,
        );
        const creadas: Obligacion63[] = [];
        for (const o of filas) {
          if (o.vencimiento === null)
            throw noValido(
              'OBLIGATION_APPROVAL_REQUIRED',
              'Un plazo que cuenta desde la aprobación necesita la obligación de aprobar las cuentas',
            );
          const [nueva] = await tx
            .insert(obligaciones)
            .values({
              companyId,
              year: ejercicio,
              kind: o.tipo,
              description: o.descripcion,
              dueDate: o.vencimiento,
              termMonths: o.meses,
              termFrom: o.desde,
              legalBasis: o.norma,
              responsibleId: o.responsableId,
              createdBy: userId,
              updatedBy: userId,
            })
            .returning();
          creadas.push(nueva);
        }
        // Un evento por obligación: cada una tiene su historia.
        await this.audit.registrar(
          tx,
          creadas.map((o) => ({
            entityType: 'corporate_obligation' as const,
            entityId: o.id,
            action: 'create' as const,
            newData: dto55(dtoObligacion(o)),
            meta: { fase: 63 },
          })),
        );
        return {
          respuesta: {
            ejercicio,
            creadas: creadas.map(dtoObligacion),
            omitidas,
          },
        };
      },
    );
  }

  private async exigirObligacion(
    tx: Tx,
    companyId: string,
    id: string,
    version: number,
  ) {
    const [o] = await tx
      .select()
      .from(obligaciones)
      .where(
        and(eq(obligaciones.companyId, companyId), eq(obligaciones.id, id)),
      )
      .for('no key update');
    if (!o)
      throw noEncontrado('OBLIGATION_NOT_FOUND', 'Obligación no encontrada');
    if (o.version !== version) throw conflictoVersion(o.version);
    return o;
  }

  /** Lo pendiente que cuenta desde la aprobación sigue a su fecha. */
  private async moverDependientes(
    tx: Tx,
    companyId: string,
    userId: string,
    aprobacion: Obligacion63,
  ) {
    if (aprobacion.kind !== 'aprobacion') return;
    const desde = aprobacion.fulfilledDate ?? aprobacion.dueDate;
    const filas = await tx
      .select()
      .from(obligaciones)
      .where(
        and(
          eq(obligaciones.companyId, companyId),
          eq(obligaciones.year, aprobacion.year),
          eq(obligaciones.termFrom, 'aprobacion'),
          eq(obligaciones.status, 'pendiente'),
        ),
      )
      .orderBy(asc(obligaciones.id))
      .for('no key update');
    for (const o of filas) {
      const dueDate = mesesDespues(desde, o.termMonths!);
      if (dueDate === o.dueDate) continue;
      const [nueva] = await tx
        .update(obligaciones)
        .set({
          dueDate,
          updatedBy: userId,
          updatedAt: new Date(),
          version: o.version + 1,
        })
        .where(
          and(eq(obligaciones.companyId, companyId), eq(obligaciones.id, o.id)),
        )
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'corporate_obligation',
        entityId: o.id,
        action: 'update',
        oldData: dto55(dtoObligacion(o)),
        newData: dto55(dtoObligacion(nueva)),
        meta: { fase: 63, porAprobacion: aprobacion.id },
      });
    }
  }

  editarObligacion(
    id: string,
    d: EditarObligacionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la obligación');
    return this.escribir(
      {
        entidad: 'corporate_obligation',
        ruta: `/cumplimiento/obligaciones/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const o = await this.exigirObligacion(tx, companyId, id, version);
        if (o.status !== 'pendiente')
          throw conflicto(
            'OBLIGATION_NOT_PENDING',
            'Solo se cambia una obligación pendiente: reábrela antes',
          );
        await this.exigirResponsables(tx, companyId, [d.responsableId]);
        const [nueva] = await tx
          .update(obligaciones)
          .set({
            ...(d.vencimiento !== undefined && {
              dueDate: d.vencimiento,
              termMonths: null,
              termFrom: null,
              statusReason: d.motivo,
            }),
            ...(d.responsableId !== undefined && {
              responsibleId: d.responsableId,
            }),
            updatedBy: userId,
            updatedAt: new Date(),
            version: version + 1,
          })
          .where(
            and(eq(obligaciones.companyId, companyId), eq(obligaciones.id, id)),
          )
          .returning();
        await this.moverDependientes(tx, companyId, userId, nueva);
        return {
          respuesta: dtoObligacion(nueva),
          entidadId: id,
          anterior: dtoObligacion(o),
        };
      },
    );
  }

  /** Cumple la obligación con el documento que lo prueba. */
  aportarEvidencia(
    id: string,
    d: EvidenciaObligacionInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la obligación');
    if (d.fecha > hoyMadrid())
      throw noValido('OBLIGATION_DATE_INVALID', 'La fecha no puede ser futura');
    return this.escribir(
      {
        entidad: 'corporate_obligation',
        ruta: `/cumplimiento/obligaciones/${id}/evidencia`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const o = await this.exigirObligacion(tx, companyId, id, version);
        const tipo = o.kind as TipoObligacion;
        // El auditor se nombra, y el socio decide, dentro del ejercicio.
        if (
          tipo !== 'nombramiento_auditor' &&
          tipo !== 'decision_socio_unico' &&
          d.fecha <= `${o.year}-12-31`
        )
          throw noValido(
            'OBLIGATION_DATE_INVALID',
            `La fecha debe ser posterior al cierre de ${o.year}`,
          );
        const tipoPrevio = OBLIGACION_PREVIA[tipo];
        if (tipoPrevio) {
          const [previa] = await this.deTipo(tx, companyId, tipoPrevio, o.year);
          // Tampoco vale que falte: se añade, o se marca que no aplica.
          if (!previa || previa.status === 'pendiente')
            throw conflicto(
              'OBLIGATION_ORDER',
              `Antes hay que cumplir la obligación «${tipoPrevio}» de ${o.year}`,
            );
          if (previa.fulfilledDate && d.fecha < previa.fulfilledDate)
            throw noValido(
              'OBLIGATION_DATE_INVALID',
              `La fecha no puede ser anterior a la de «${tipoPrevio}»`,
            );
        }
        const [doc] = await tx
          .select({ sha256: documents.fileSha256 })
          .from(documents)
          .where(
            and(
              eq(documents.companyId, companyId),
              eq(documents.id, d.documentoId),
              isNull(documents.deletedAt),
            ),
          )
          .for('key share');
        if (!doc)
          throw noValido(
            'EVIDENCE_DOCUMENT_INVALID',
            'El documento indicado no existe en tu empresa',
          );
        return this.cambiarObligacion(tx, companyId, userId, o, 'cumplida', {
          fulfilledDate: d.fecha,
          evidenceDocumentId: d.documentoId,
          evidenceHash: doc.sha256,
          evidenceReference: d.referencia,
          statusReason: null,
        });
      },
    );
  }

  private async cambiarObligacion(
    tx: Tx,
    companyId: string,
    userId: string,
    o: Obligacion63,
    a: EstadoObligacion,
    extra: Partial<Obligacion63>,
  ) {
    const nueva = await cambiarEstado(
      tx,
      obligaciones,
      'corporate_obligation',
      o.id,
      o.status as EstadoObligacion,
      a,
      { ...extra, updatedBy: userId },
      o.version,
    );
    await this.moverDependientes(tx, companyId, userId, nueva);
    return {
      respuesta: dtoObligacion(nueva),
      entidadId: o.id,
      anterior: dtoObligacion(o),
    };
  }

  /** Vuelve a pendiente; la evidencia retirada queda en la auditoría. */
  reabrir(id: string, d: Motivo63Input, ifMatch?: string, clave?: string) {
    const version = exigirIfMatchPositivo(ifMatch, 'la obligación');
    return this.escribir(
      {
        entidad: 'corporate_obligation',
        ruta: `/cumplimiento/obligaciones/${id}/reabrir`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const o = await this.exigirObligacion(tx, companyId, id, version);
        const siguiente = (
          Object.keys(OBLIGACION_PREVIA) as TipoObligacion[]
        ).find((t) => OBLIGACION_PREVIA[t] === o.kind);
        if (siguiente) {
          const [s] = await this.deTipo(tx, companyId, siguiente, o.year);
          if (s?.status === 'cumplida')
            throw conflicto(
              'OBLIGATION_ORDER',
              `«${siguiente}» de ${o.year} ya está cumplida: reábrela antes`,
            );
        }
        return this.cambiarObligacion(tx, companyId, userId, o, 'pendiente', {
          fulfilledDate: null,
          evidenceDocumentId: null,
          evidenceHash: null,
          evidenceReference: null,
          statusReason: d.motivo,
        });
      },
    );
  }

  marcarNoAplica(
    id: string,
    d: Motivo63Input,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la obligación');
    return this.escribir(
      {
        entidad: 'corporate_obligation',
        ruta: `/cumplimiento/obligaciones/${id}/no-aplica`,
        metodo: 'POST',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const o = await this.exigirObligacion(tx, companyId, id, version);
        return this.cambiarObligacion(tx, companyId, userId, o, 'no_aplica', {
          statusReason: d.motivo,
        });
      },
    );
  }
}
