import { createHash } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  fiscalYearClosings,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  ledgerBalancesMonthly,
  officialBooks,
  type OfficialBook,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_ERROR_LIBRO_MAYOR,
  ESTADOS_LIBRO_BLOQUEANTES,
  LIBROS_OFICIALES_SOPORTADOS,
  compararSaldos,
  diferenciaSaldoDto,
  libroOficialEstadoSchema,
  libroOficialGenerarSchema,
  reconstruirSaldos,
  serializarLibro,
  toCents,
  verificarCorrelatividad,
  type AsientoLibro,
  type CorrelatividadDto,
  type EstadoLibroOficial,
  type IntegridadLibroDto,
  type LibroOficial,
  type LibroOficialDto,
  type LibroOficialEstadoInput,
  type LibroOficialGenerarInput,
  type LibroOficialListQuery,
  type SaldoMensual,
  type SaldoMensualDto,
  type SaldosMensualesQuery,
  type VerificacionSaldosDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { exigirIfMatchPositivo } from '../common/version';
import { claveBloqueoEjercicio } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';

const E = CODIGOS_ERROR_LIBRO_MAYOR;

const precondicionFallida = (versionActual: number) =>
  new HttpException({ code: 'VERSION_CONFLICT', versionActual }, 412);

/** Mismo bloqueo consultivo que toma `ContabilidadService` al numerar. */
const claveAsientos = (companyId: string, ejercicio: number) =>
  `asiento:${companyId}:${ejercicio}`;

function libroDto(r: OfficialBook): LibroOficialDto {
  return {
    id: r.id,
    ejercicio: r.fiscalYear,
    libro: r.book as LibroOficial,
    edicion: r.edition,
    estado: r.status as EstadoLibroOficial,
    oficial: r.official,
    hash: r.contentHash,
    asientos: r.entriesCount,
    primerNumero: r.firstNumber,
    ultimoNumero: r.lastNumber,
    totalDebeCentimos: r.totalDebitCents.toString(),
    totalHaberCentimos: r.totalCreditCents.toString(),
    generadoEn: r.generatedAt.toISOString(),
    generadoPor: r.generatedBy,
    presentadoEn: r.presentedAt?.toISOString() ?? null,
    legalizadoEn: r.legalizedAt?.toISOString() ?? null,
    referenciaRegistro: r.registryReference,
    version: r.version,
  };
}

/**
 * Opción 4 · Tramo 53.0 — saldos mensuales precalculados, correlatividad del
 * mayor y libros oficiales. Datos de empresa (no de obra): solo los roles de
 * administración los ven, así que `getObrasAccesibles()` no recorta nada aquí
 * (los roles restringidos por obra no pasan el guard de roles).
 */
@Injectable()
export class LibroMayorService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx() {
    return this.dbs.getContext();
  }

  /* ─────────────────────────── saldos ─────────────────────────── */

  async saldos(q: SaldosMensualesQuery): Promise<SaldoMensualDto[]> {
    const { companyId } = this.ctx();
    const filas = await this.dbs.db
      .select({
        mes: ledgerBalancesMonthly.month,
        cuentaId: ledgerBalancesMonthly.accountId,
        cuenta: ledgerAccounts.code,
        debe: ledgerBalancesMonthly.debitCents,
        haber: ledgerBalancesMonthly.creditCents,
        lineas: ledgerBalancesMonthly.linesCount,
      })
      .from(ledgerBalancesMonthly)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerAccounts.id, ledgerBalancesMonthly.accountId),
          eq(ledgerAccounts.companyId, ledgerBalancesMonthly.companyId),
        ),
      )
      .where(
        and(
          eq(ledgerBalancesMonthly.companyId, companyId),
          eq(ledgerBalancesMonthly.fiscalYear, q.ejercicio),
          q.mes === undefined
            ? undefined
            : eq(ledgerBalancesMonthly.month, q.mes),
        ),
      )
      .orderBy(asc(ledgerBalancesMonthly.month), asc(ledgerAccounts.code));
    return filas.map((f) => ({
      mes: f.mes,
      cuentaId: f.cuentaId,
      cuenta: f.cuenta,
      debeCentimos: f.debe.toString(),
      haberCentimos: f.haber.toString(),
      lineas: f.lineas,
    }));
  }

  private async materializados(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<SaldoMensual[]> {
    const filas = await tx
      .select()
      .from(ledgerBalancesMonthly)
      .where(
        and(
          eq(ledgerBalancesMonthly.companyId, companyId),
          eq(ledgerBalancesMonthly.fiscalYear, ejercicio),
        ),
      );
    return filas.map((f) => ({
      mes: f.month,
      cuentaId: f.accountId,
      debeCentimos: f.debitCents,
      haberCentimos: f.creditCents,
      lineas: f.linesCount,
    }));
  }

  private async reconstruidos(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<SaldoMensual[]> {
    const { rows } = await tx.execute<{
      mes: number;
      origen: string;
      origen_anulado: string | null;
      cuenta_id: string;
      debe: string;
      haber: string;
      lineas: number;
    }>(sql`
      select extract(month from je.entry_date)::int as mes,
             je.source as origen,
             o.source as origen_anulado,
             l.account_id as cuenta_id,
             sum(round(l.debit * 100))::bigint::text as debe,
             sum(round(l.credit * 100))::bigint::text as haber,
             count(*)::int as lineas
        from journal_entry_lines l
        join journal_entries je on je.id = l.entry_id and je.company_id = l.company_id
        left join journal_entries o on o.id = je.reverses_id and o.company_id = je.company_id
       where l.company_id = ${companyId} and je.fiscal_year = ${ejercicio}
       group by 1, 2, 3, 4`);
    return reconstruirSaldos(
      rows.map((r) => ({
        mes: Number(r.mes),
        origen: r.origen,
        origenAnulado: r.origen_anulado,
        cuentaId: r.cuenta_id,
        debeCentimos: BigInt(r.debe),
        haberCentimos: BigInt(r.haber),
        lineas: Number(r.lineas),
      })),
    );
  }

  private async compararEnTx(tx: Tx, companyId: string, ejercicio: number) {
    const mat = await this.materializados(tx, companyId, ejercicio);
    const rec = await this.reconstruidos(tx, companyId, ejercicio);
    return { mat, rec, diferencias: compararSaldos(mat, rec) };
  }

  /**
   * Reconstruye los saldos del ejercicio desde el mayor y los compara con los
   * precalculados. Serializa con la contabilización del ejercicio (mismo
   * bloqueo) para comparar una foto coherente. Queda en `audit_log`.
   */
  async verificarSaldos(ejercicio: number): Promise<VerificacionSaldosDto> {
    const { companyId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${claveAsientos(companyId, ejercicio)}))`,
      );
      const { mat, rec, diferencias } = await this.compararEnTx(
        tx,
        companyId,
        ejercicio,
      );
      const dto: VerificacionSaldosDto = {
        ejercicio,
        cuadra: diferencias.length === 0,
        filasMaterializadas: mat.length,
        filasReconstruidas: rec.length,
        diferencias: diferencias.map(diferenciaSaldoDto),
      };
      await this.audit.registrar(tx, {
        entityType: 'ledger_balance_check',
        // Lo verificado es el mayor de la empresa en el ejercicio.
        entityId: companyId,
        action: 'create',
        newData: {
          ejercicio,
          cuadra: dto.cuadra,
          diferencias: diferencias.length,
          filas: rec.length,
        },
      });
      return dto;
    });
  }

  /* ─────────────────────────── correlatividad ─────────────────────────── */

  private async correlatividadEnTx(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<CorrelatividadDto> {
    const numeros = await tx
      .select({ n: journalEntries.number, origen: journalEntries.source })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio),
        ),
      );
    const [{ reservada }] = await tx
      .select({ reservada: sql<boolean>`count(*) > 0` })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio - 1),
        ),
      );
    const r = verificarCorrelatividad({
      numeros: numeros.map((x) => x.n),
      aperturaReservada: reservada,
      origenNumeroUno: numeros.find((x) => x.n === 1)?.origen ?? null,
    });
    return { ejercicio, aperturaReservada: reservada, ...r };
  }

  async correlatividad(ejercicio: number): Promise<CorrelatividadDto> {
    const { companyId } = this.ctx();
    return this.dbs.db.transaction((tx) =>
      this.correlatividadEnTx(tx, companyId, ejercicio),
    );
  }

  /* ─────────────────────────── libros oficiales ─────────────────────────── */

  private async asientosLibro(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<AsientoLibro[]> {
    const cabeceras = await tx
      .select({
        id: journalEntries.id,
        numero: journalEntries.number,
        fecha: journalEntries.entryDate,
        concepto: journalEntries.description,
        origen: journalEntries.source,
      })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio),
        ),
      )
      .orderBy(asc(journalEntries.number));
    if (cabeceras.length === 0) return [];
    const lineas = await tx
      .select({
        entryId: journalEntryLines.entryId,
        cuenta: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        concepto: journalEntryLines.description,
      })
      .from(journalEntryLines)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerAccounts.id, journalEntryLines.accountId),
          eq(ledgerAccounts.companyId, journalEntryLines.companyId),
        ),
      )
      .innerJoin(
        journalEntries,
        and(
          eq(journalEntries.id, journalEntryLines.entryId),
          eq(journalEntries.companyId, journalEntryLines.companyId),
        ),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, companyId),
          eq(journalEntries.fiscalYear, ejercicio),
        ),
      )
      .orderBy(asc(journalEntries.number), asc(journalEntryLines.lineNo));
    const porAsiento = new Map<string, AsientoLibro['apuntes'][number][]>();
    for (const l of lineas) {
      const lista = porAsiento.get(l.entryId) ?? [];
      lista.push({
        cuenta: l.cuenta,
        debeCentimos: toCents(l.debe),
        haberCentimos: toCents(l.haber),
        concepto: l.concepto,
      });
      porAsiento.set(l.entryId, lista);
    }
    return cabeceras.map((c) => ({
      numero: c.numero,
      fecha: c.fecha,
      concepto: c.concepto,
      origen: c.origen,
      apuntes: porAsiento.get(c.id) ?? [],
    }));
  }

  private hash(contenido: string): string {
    return createHash('sha256').update(contenido, 'utf8').digest('hex');
  }

  /**
   * Foto estable del mayor del ejercicio: bloqueo compartido del ejercicio
   * (frente a cierre y reversión) y exclusivo de los asientos, en el mismo
   * orden que `ContabilidadService.contabilizar`.
   */
  private async bloquearMayor(tx: Tx, companyId: string, ejercicio: number) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${claveAsientos(companyId, ejercicio)}))`,
    );
  }

  private async exigirEjercicioCerrado(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<void> {
    const [cierre] = await tx
      .select({ id: fiscalYearClosings.id })
      .from(fiscalYearClosings)
      .where(
        and(
          eq(fiscalYearClosings.companyId, companyId),
          eq(fiscalYearClosings.year, ejercicio),
          eq(fiscalYearClosings.status, 'cerrado'),
        ),
      )
      .limit(1);
    if (!cierre) {
      throw new ConflictException({
        code: E.ejercicioAbierto,
        message: `El ejercicio ${ejercicio} no está cerrado: un libro oficial exige el cierre`,
      });
    }
  }

  private async hashActual(
    tx: Tx,
    companyId: string,
    r: OfficialBook,
  ): Promise<string> {
    const asientos = await this.asientosLibro(tx, companyId, r.fiscalYear);
    return this.hash(
      serializarLibro(r.book as LibroOficial, r.fiscalYear, asientos).contenido,
    );
  }

  /**
   * Genera una edición del libro: exige numeración sin huecos y saldos
   * precalculados iguales a la reconstrucción; un libro oficial exige además
   * el ejercicio cerrado. La edición viva anterior (generada) pasa a
   * sustituida; una presentada o legalizada bloquea (409).
   */
  async generar(
    input: LibroOficialGenerarInput,
    clave?: string,
  ): Promise<LibroOficialDto> {
    const d = libroOficialGenerarSchema.parse(input);
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: '/contabilidad/libros',
        metodo: 'POST',
        cuerpo: d,
        contexto: {},
      });
      if (idem.repetida) return idem.respuesta as LibroOficialDto;
      if (!LIBROS_OFICIALES_SOPORTADOS.includes(d.libro)) {
        throw new UnprocessableEntityException({
          code: E.noSoportado,
          message: `El libro ${d.libro} se genera en la Fase 64 (cuentas anuales)`,
        });
      }
      await this.bloquearMayor(tx, companyId, d.ejercicio);
      if (d.oficial)
        await this.exigirEjercicioCerrado(tx, companyId, d.ejercicio);
      const corr = await this.correlatividadEnTx(tx, companyId, d.ejercicio);
      if (!corr.correlativa) {
        throw new ConflictException({
          code: E.huecos,
          message: 'La numeración de asientos del ejercicio tiene huecos',
          huecos: corr.huecos,
          totalHuecos: corr.totalHuecos,
        });
      }
      const { diferencias } = await this.compararEnTx(
        tx,
        companyId,
        d.ejercicio,
      );
      if (diferencias.length > 0) {
        throw new ConflictException({
          code: E.descuadre,
          message:
            'Los saldos precalculados no coinciden con el mayor: verifica los saldos antes de generar el libro',
          diferencias: diferencias.length,
        });
      }
      const asientos = await this.asientosLibro(tx, companyId, d.ejercicio);
      if (asientos.length === 0) {
        throw new UnprocessableEntityException({
          code: E.vacio,
          message: `El ejercicio ${d.ejercicio} no tiene asientos`,
        });
      }
      const c = serializarLibro(d.libro, d.ejercicio, asientos);

      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`libro:${companyId}:${d.ejercicio}:${d.libro}`}))`,
      );
      const previas = await tx
        .select()
        .from(officialBooks)
        .where(
          and(
            eq(officialBooks.companyId, companyId),
            eq(officialBooks.fiscalYear, d.ejercicio),
            eq(officialBooks.book, d.libro),
          ),
        )
        .orderBy(desc(officialBooks.edition))
        .for('update');
      const bloqueante = previas.find((p) =>
        ESTADOS_LIBRO_BLOQUEANTES.includes(p.status as EstadoLibroOficial),
      );
      if (bloqueante) {
        throw new ConflictException({
          code: E.yaPresentado,
          message: `La edición ${bloqueante.edition} del libro está ${bloqueante.status}: no se genera otra`,
        });
      }
      const sustituidas: { antes: EstadoLibroOficial; fila: OfficialBook }[] =
        [];
      for (const p of previas.filter((x) =>
        (['generado', 'rechazado'] as string[]).includes(x.status),
      )) {
        sustituidas.push({
          antes: p.status as EstadoLibroOficial,
          fila: (await cambiarEstado(
            tx,
            officialBooks,
            'official_book',
            p.id,
            p.status as EstadoLibroOficial,
            'sustituido',
          )) as OfficialBook,
        });
      }
      const [r] = await tx
        .insert(officialBooks)
        .values({
          companyId,
          fiscalYear: d.ejercicio,
          book: d.libro,
          edition: (previas[0]?.edition ?? 0) + 1,
          official: d.oficial,
          contentHash: this.hash(c.contenido),
          entriesCount: c.asientos,
          firstNumber: c.primerNumero,
          lastNumber: c.ultimoNumero,
          totalDebitCents: c.totalDebeCentimos,
          totalCreditCents: c.totalHaberCentimos,
          generatedBy: userId,
        })
        .returning();
      const dto = libroDto(r);
      await completarIdempotenciaTx(tx, idem.id, 201, dto);
      await this.audit.registrar(tx, [
        ...sustituidas.map(({ antes, fila }) => ({
          entityType: 'official_book',
          entityId: fila.id,
          action: 'update' as const,
          oldData: {
            estado: antes,
            edicion: fila.edition,
            version: fila.version - 1,
          },
          newData: {
            estado: fila.status,
            sustituidaPor: r.id,
            version: fila.version,
          },
        })),
        {
          entityType: 'official_book',
          entityId: r.id,
          action: 'create' as const,
          newData: { ...dto },
        },
      ]);
      return dto;
    });
  }

  async listar(q: LibroOficialListQuery): Promise<LibroOficialDto[]> {
    const { companyId } = this.ctx();
    const filas = await this.dbs.db
      .select()
      .from(officialBooks)
      .where(
        and(
          eq(officialBooks.companyId, companyId),
          q.ejercicio === undefined
            ? undefined
            : eq(officialBooks.fiscalYear, q.ejercicio),
          q.libro === undefined ? undefined : eq(officialBooks.book, q.libro),
        ),
      )
      .orderBy(
        desc(officialBooks.fiscalYear),
        asc(officialBooks.book),
        desc(officialBooks.edition),
      );
    return filas.map(libroDto);
  }

  private async leer(
    tx: Tx,
    id: string,
    bloquear = false,
  ): Promise<OfficialBook> {
    const consulta = tx
      .select()
      .from(officialBooks)
      .where(
        and(
          eq(officialBooks.id, id),
          eq(officialBooks.companyId, this.ctx().companyId),
        ),
      )
      .limit(1);
    const [r] = await (bloquear ? consulta.for('update') : consulta);
    if (!r) {
      throw new NotFoundException({
        code: E.noEncontrado,
        message: 'Libro oficial no encontrado',
      });
    }
    return r;
  }

  async obtener(id: string): Promise<LibroOficialDto> {
    return this.dbs.db.transaction(async (tx) =>
      libroDto(await this.leer(tx, id)),
    );
  }

  /**
   * Recalcula el hash del libro desde el mayor actual: si difiere, el mayor
   * cambió después de generar la edición (hay que generar otra).
   */
  async verificarIntegridad(id: string): Promise<IntegridadLibroDto> {
    const { companyId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const r = await this.leer(tx, id);
      await this.bloquearMayor(tx, companyId, r.fiscalYear);
      const actual = await this.hashActual(tx, companyId, r);
      return {
        id: r.id,
        hashGuardado: r.contentHash,
        hashActual: actual,
        integro: actual === r.contentHash,
      };
    });
  }

  /**
   * Presentación y legalización en el Registro Mercantil. `If-Match` con la
   * versión; solo un libro oficial se presenta y la legalización exige la
   * referencia del Registro.
   */
  async cambiarEstadoLibro(
    id: string,
    input: LibroOficialEstadoInput,
    ifMatch: string | undefined,
    clave?: string,
  ): Promise<LibroOficialDto> {
    const d = libroOficialEstadoSchema.parse(input);
    const version = exigirIfMatchPositivo(ifMatch, 'el libro oficial');
    const { companyId, userId } = this.ctx();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave,
        ruta: `/contabilidad/libros/${id}/estado`,
        metodo: 'POST',
        cuerpo: d,
        contexto: { version },
      });
      if (idem.repetida) return idem.respuesta as LibroOficialDto;
      const r = await this.leer(tx, id, true);
      if (r.version !== version) throw precondicionFallida(r.version);
      if (d.estado === 'presentado' && !r.official) {
        throw new UnprocessableEntityException({
          code: E.noOficial,
          message: 'Un libro en sombra no se presenta al Registro Mercantil',
        });
      }
      if (d.estado === 'presentado') {
        // El cierre pudo revertirse o el mayor cambiar desde la generación.
        await this.bloquearMayor(tx, companyId, r.fiscalYear);
        await this.exigirEjercicioCerrado(tx, companyId, r.fiscalYear);
        if ((await this.hashActual(tx, companyId, r)) !== r.contentHash) {
          throw new ConflictException({
            code: E.obsoleto,
            message:
              'El mayor ha cambiado desde que se generó esta edición: genera una nueva antes de presentarla',
          });
        }
      }
      if (d.estado === 'legalizado' && !d.referenciaRegistro) {
        throw new UnprocessableEntityException({
          code: E.referenciaObligatoria,
          message: 'La legalización exige la referencia del Registro Mercantil',
        });
      }
      const ahora = new Date();
      const extra: Record<string, unknown> =
        d.estado === 'presentado'
          ? {
              presentedAt: ahora,
              registryReference: d.referenciaRegistro ?? r.registryReference,
            }
          : d.estado === 'legalizado'
            ? { legalizedAt: ahora, registryReference: d.referenciaRegistro }
            : { statusReason: d.motivo ?? null };
      const act = (await cambiarEstado(
        tx,
        officialBooks,
        'official_book',
        id,
        r.status as EstadoLibroOficial,
        d.estado,
        extra,
        version,
      )) as OfficialBook;
      const dto = libroDto(act);
      await completarIdempotenciaTx(tx, idem.id, 200, dto);
      await this.audit.registrar(tx, {
        entityType: 'official_book',
        entityId: id,
        action: 'update',
        oldData: { estado: r.status, version: r.version },
        newData: {
          estado: act.status,
          version: act.version,
          referenciaRegistro: act.registryReference,
          motivo: d.motivo ?? null,
        },
      });
      return dto;
    });
  }
}
