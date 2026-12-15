import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, desc, eq, gte, like, lt, sql } from 'drizzle-orm';
import {
  accountMappings,
  chartTemplates,
  fiscalPeriods,
  fiscalYearClosings,
  historicalImports,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  ledgerAccountVersions,
  ledgerBalancesMonthly,
  officialBooks,
  type DbOrTx,
  type HistoricalImport,
  type Tx,
} from '@erp/db';
import {
  cuentaRecurrentePorDefecto,
  centimosHistoricos,
  conciliarImportacion,
  cuentaAtributos53Schema,
  importacionHistoricaSchema,
  jsonCanonico,
  mapearCuentaExterna,
  mapeoCuentaSchema,
  pesoCuentaCajon,
  planContableBase,
  planContableFase53,
  PLANTILLAS_PGC_53,
  validarSumasYSaldos,
  type CuentaAtributos53Input,
  type Desglose629Dto,
  type DetalleImportacionDto,
  type FilaHistorica,
  type ImportacionHistoricaInput,
  type MapeoCuentaInput,
  type PlantillaPgc53,
  type ResumenImportacionDto,
} from '@erp/shared';
import { AuditService, type EntradaAuditoria } from '../audit/audit.service';
import {
  completarIdempotenciaTx,
  reservarIdempotenciaTx,
} from '../common/idempotencia/idempotencia-transaccional';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import {
  ContabilidadService,
  claveBloqueoEjercicio,
  cuentaAuditable,
  ejercicioCerrado,
  periodoCerrado,
} from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';

const sinClave = () =>
  new BadRequestException({
    code: 'IDEMPOTENCY_KEY_REQUIRED',
    message: 'Falta Idempotency-Key',
  });
const noEncontrado = () =>
  new NotFoundException({
    code: 'IMPORT_NOT_FOUND',
    message: 'Importación no encontrada',
  });
const noMapeado = () =>
  new UnprocessableEntityException({
    code: 'IMPORT_MAPPING_INCOMPLETE',
    message: 'Hay cuentas externas sin mapeo imputable',
  });
const mapeoDuplicado = () =>
  new ConflictException({
    code: 'ACCOUNT_MAPPING_EXISTS',
    message: 'La cuenta externa ya tiene un mapeo en la empresa',
  });
const descuadrado = () =>
  new UnprocessableEntityException({
    code: 'IMPORT_UNBALANCED',
    message: 'Debe y Haber no cuadran al céntimo',
  });
const MAX_ASIENTO_CENTIMOS = 99_999_999_999_999n;
function exigirImporteContabilizable(totales: {
  debeCentimos: bigint;
  haberCentimos: bigint;
}) {
  if (
    totales.debeCentimos > MAX_ASIENTO_CENTIMOS ||
    totales.haberCentimos > MAX_ASIENTO_CENTIMOS
  )
    throw new UnprocessableEntityException({
      code: 'IMPORT_AMOUNT_OVERFLOW',
      message: 'El total supera la precisión del asiento contable',
    });
}
const sinObra = () =>
  new ForbiddenException({
    code: 'PERMISSION_DENIED',
    message: 'El catálogo y la importación son de ámbito empresa',
  });
const huella = (datos: unknown) =>
  createHash('sha256').update(jsonCanonico(datos)).digest('hex');
function comprobarHuella(fila: HistoricalImport) {
  const hash = huella({
    ejercicio: fila.fiscalYear,
    mes: fila.month,
    filas: fila.rows,
  });
  if (hash !== fila.sourceHash)
    throw new ConflictException({
      code: 'IMPORT_HASH_MISMATCH',
      message: 'El contenido de la importación difiere de su huella',
    });
}
const camposResumen = {
  id: historicalImports.id,
  fiscalYear: historicalImports.fiscalYear,
  month: historicalImports.month,
  status: historicalImports.status,
  sourceHash: historicalImports.sourceHash,
  version: historicalImports.version,
  journalEntryId: historicalImports.journalEntryId,
  preparedBy: historicalImports.preparedBy,
};
function resumen(
  fila: Pick<HistoricalImport, keyof typeof camposResumen>,
  userId: string,
): ResumenImportacionDto {
  return {
    id: fila.id,
    ejercicio: fila.fiscalYear,
    mes: fila.month,
    estado: fila.status,
    version: fila.version,
    asientoId: fila.journalEntryId,
    hash: fila.sourceHash,
    propio: fila.preparedBy === userId,
  };
}

function saldosEsperados(filas: DetalleImportacionDto['filas']) {
  const saldos = new Map<string, bigint>();
  for (const r of filas) {
    if (r.cuenta)
      saldos.set(
        r.cuenta,
        (saldos.get(r.cuenta) ?? 0n) +
          centimosHistoricos(r.debe) -
          centimosHistoricos(r.haber),
      );
  }
  return saldos;
}

@Injectable()
export class Fase53Service {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly contabilidad: ContabilidadService,
  ) {}

  private async contexto() {
    const ctx = this.dbs.getContext();
    if ((await this.dbs.getObrasAccesibles()) !== null) throw sinObra();
    return ctx;
  }

  private clave(clave?: string) {
    if (!clave?.trim()) throw sinClave();
    return clave;
  }

  async catalogo() {
    const { companyId } = await this.contexto();
    const cuentas = await this.dbs.db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.companyId, companyId))
      .orderBy(ledgerAccounts.code);
    return cuentas.map(cuentaAuditable);
  }

  async historial(id: string) {
    const { companyId } = await this.contexto();
    const [cuenta] = await this.dbs.db
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(eq(ledgerAccounts.companyId, companyId), eq(ledgerAccounts.id, id)),
      )
      .limit(1);
    if (!cuenta)
      throw new NotFoundException({ code: 'LEDGER_ACCOUNT_NOT_FOUND' });
    return this.dbs.db
      .select({
        version: ledgerAccountVersions.version,
        fechaEfecto: ledgerAccountVersions.effectiveFrom,
        cuenta: ledgerAccountVersions.snapshot,
      })
      .from(ledgerAccountVersions)
      .where(
        and(
          eq(ledgerAccountVersions.companyId, companyId),
          eq(ledgerAccountVersions.accountId, id),
        ),
      )
      .orderBy(desc(ledgerAccountVersions.version));
  }

  async desglose629(ejercicio: number, mes: number): Promise<Desglose629Dto> {
    const { companyId } = await this.contexto();
    const saldos = await this.dbs.db
      .select({
        codigo: ledgerAccounts.code,
        nombre: ledgerAccounts.name,
        requiereDesglose: ledgerAccounts.requiereDesglose,
        umbral: ledgerAccounts.umbralDesgloseCentimos,
        debe: ledgerBalancesMonthly.debitCents,
        haber: ledgerBalancesMonthly.creditCents,
      })
      .from(ledgerAccounts)
      .leftJoin(
        ledgerBalancesMonthly,
        and(
          eq(ledgerBalancesMonthly.companyId, ledgerAccounts.companyId),
          eq(ledgerBalancesMonthly.accountId, ledgerAccounts.id),
          eq(ledgerBalancesMonthly.fiscalYear, ejercicio),
          eq(ledgerBalancesMonthly.month, mes),
        ),
      )
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          like(ledgerAccounts.code, '62%'),
        ),
      )
      .orderBy(ledgerAccounts.code);
    // Los auxiliares de más de cuatro dígitos se acumulan en su subcuenta.
    const grupos = new Map<string, { debe: bigint; haber: bigint }>();
    let grupo62 = 0n;
    for (const fila of saldos) {
      grupo62 += fila.debe ?? 0n;
      const codigo = fila.codigo.slice(0, 4);
      const grupo = grupos.get(codigo) ?? { debe: 0n, haber: 0n };
      grupo.debe += fila.debe ?? 0n;
      grupo.haber += fila.haber ?? 0n;
      grupos.set(codigo, grupo);
    }
    return {
      ejercicio,
      mes,
      grupo62DebeCentimos: grupo62.toString(),
      peso6299Bps: pesoCuentaCajon(
        grupos.get('6299')?.debe ?? 0n,
        grupo62,
      ).toString(),
      cuentas: saldos
        .filter((s) => /^629[1-9]$/.test(s.codigo))
        .map((s) => {
          const { debe, haber } = grupos.get(s.codigo)!;
          return {
            codigo: s.codigo,
            nombre: s.nombre,
            requiereDesglose: s.requiereDesglose,
            umbralDesgloseCentimos: s.umbral?.toString() ?? null,
            debeCentimos: debe.toString(),
            haberCentimos: haber.toString(),
            saldoCentimos: (debe - haber).toString(),
          };
        }),
    };
  }

  async inicializar(plantilla: PlantillaPgc53, clave?: string) {
    if (!PLANTILLAS_PGC_53.includes(plantilla))
      throw new BadRequestException({ code: 'PGC_TEMPLATE_INVALID' });
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: this.clave(clave),
        ruta: '/contabilidad/pgc/inicializar',
        metodo: 'POST',
        cuerpo: { plantilla },
        contexto: {},
      });
      if (idem.repetida)
        return idem.respuesta as { creadas: number; plantilla: PlantillaPgc53 };
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`pgc:${companyId}`}))`,
      );
      const [existente] = await tx
        .select({ code: chartTemplates.code })
        .from(chartTemplates)
        .where(eq(chartTemplates.companyId, companyId))
        .limit(1);
      if (existente && existente.code !== plantilla)
        throw new ConflictException({
          code: 'PGC_TEMPLATE_CONFLICT',
          message: 'La empresa ya tiene otra plantilla PGC',
        });
      await tx
        .insert(chartTemplates)
        .values({ companyId, code: plantilla })
        .onConflictDoNothing();
      const nuevas = await tx
        .insert(ledgerAccounts)
        .values(
          [...planContableBase(), ...planContableFase53(plantilla)].map(
            (c) => ({
              companyId,
              code: c.codigo,
              name: c.nombre,
              type: c.tipo,
              postable: c.imputable,
              recurrente: cuentaRecurrentePorDefecto(c.codigo),
              requiereDesglose: c.codigo === '6299',
            }),
          ),
        )
        .onConflictDoNothing()
        .returning({ id: ledgerAccounts.id });
      const respuesta = { creadas: nuevas.length, plantilla };
      await completarIdempotenciaTx(tx, idem.id, 200, respuesta);
      await this.audit.registrar(tx, {
        entityType: 'chart_template',
        entityId: companyId,
        action: 'create',
        newData: respuesta,
      });
      return respuesta;
    });
  }

  async atributos(
    id: string,
    input: CuentaAtributos53Input,
    ifMatch?: string,
    clave?: string,
  ) {
    const d = cuentaAtributos53Schema.parse(input);
    const version = exigirIfMatchPositivo(ifMatch, 'la cuenta');
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: this.clave(clave),
        ruta: `/contabilidad/pgc/cuentas/${id}`,
        metodo: 'PATCH',
        cuerpo: d,
        contexto: { version },
      });
      if (idem.repetida) return idem.respuesta;
      const [actual] = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.id, id),
          ),
        )
        .for('no key update')
        .limit(1);
      if (!actual)
        throw new NotFoundException({ code: 'LEDGER_ACCOUNT_NOT_FOUND' });
      if (actual.version !== version) throw conflictoVersion(actual.version);
      const { fechaEfecto, umbralDesgloseCentimos, ...atributos } = d;
      const [nuevo] = await tx
        .update(ledgerAccounts)
        .set({
          ...atributos,
          ...(umbralDesgloseCentimos !== undefined && {
            umbralDesgloseCentimos:
              umbralDesgloseCentimos === null
                ? null
                : BigInt(umbralDesgloseCentimos),
          }),
          version: actual.version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(ledgerAccounts.companyId, companyId),
            eq(ledgerAccounts.id, id),
          ),
        )
        .returning();
      await tx.insert(ledgerAccountVersions).values({
        companyId,
        accountId: id,
        version: nuevo.version,
        effectiveFrom: fechaEfecto,
        snapshot: cuentaAuditable(nuevo),
        changedBy: userId,
      });
      await completarIdempotenciaTx(tx, idem.id, 200, {
        id,
        version: nuevo.version,
      });
      await this.audit.registrar(tx, {
        entityType: 'ledger_account',
        entityId: id,
        action: 'update',
        oldData: cuentaAuditable(actual),
        newData: cuentaAuditable(nuevo),
      });
      return { id, version: nuevo.version };
    });
  }

  async mapeos() {
    const { companyId } = await this.contexto();
    const filas = await this.dbs.db
      .select({
        id: accountMappings.id,
        externa: accountMappings.externalCode,
        interna: ledgerAccounts.code,
        version: accountMappings.version,
      })
      .from(accountMappings)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(accountMappings.companyId, ledgerAccounts.companyId),
          eq(accountMappings.accountId, ledgerAccounts.id),
        ),
      )
      .where(eq(accountMappings.companyId, companyId))
      .orderBy(accountMappings.externalCode);
    return filas;
  }

  private async cuentaDestino(tx: Tx, companyId: string, codigo: string) {
    const [cuenta] = await tx
      .select()
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.companyId, companyId),
          eq(ledgerAccounts.code, codigo),
        ),
      )
      .for('share')
      .limit(1);
    if (!cuenta || !cuenta.postable || !cuenta.isActive || cuenta.bloqueada)
      throw new UnprocessableEntityException({
        code: 'LEDGER_ACCOUNT_NOT_POSTABLE',
      });
    return cuenta;
  }

  async crearMapeo(input: MapeoCuentaInput, clave?: string) {
    const d = mapeoCuentaSchema.parse(input);
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: this.clave(clave),
        ruta: '/contabilidad/mapeos',
        metodo: 'POST',
        cuerpo: d,
        contexto: {},
      });
      if (idem.repetida) return idem.respuesta;
      const cuenta = await this.cuentaDestino(tx, companyId, d.cuentaInterna);
      const [fila] = await tx
        .insert(accountMappings)
        .values({
          companyId,
          externalCode: d.cuentaExterna,
          accountId: cuenta.id,
        })
        .onConflictDoNothing()
        .returning();
      if (!fila) throw mapeoDuplicado();
      const respuesta = {
        id: fila.id,
        version: fila.version,
        cuentaExterna: d.cuentaExterna,
        cuentaInterna: d.cuentaInterna,
      };
      await completarIdempotenciaTx(tx, idem.id, 201, respuesta);
      await this.audit.registrar(tx, {
        entityType: 'account_mapping',
        entityId: fila.id,
        action: 'create',
        newData: respuesta,
      });
      return respuesta;
    });
  }

  async actualizarMapeo(
    id: string,
    input: MapeoCuentaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const d = mapeoCuentaSchema.parse(input);
    const version = exigirIfMatchPositivo(ifMatch, 'el mapeo');
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: this.clave(clave),
        ruta: `/contabilidad/mapeos/${id}`,
        metodo: 'PUT',
        cuerpo: d,
        contexto: { version },
      });
      if (idem.repetida) return idem.respuesta;
      const [actual] = await tx
        .select()
        .from(accountMappings)
        .where(
          and(
            eq(accountMappings.companyId, companyId),
            eq(accountMappings.id, id),
          ),
        )
        .for('no key update')
        .limit(1);
      if (!actual)
        throw new NotFoundException({ code: 'ACCOUNT_MAPPING_NOT_FOUND' });
      if (actual.version !== version) throw conflictoVersion(actual.version);
      const cuenta = await this.cuentaDestino(tx, companyId, d.cuentaInterna);
      const [nuevo] = await tx
        .update(accountMappings)
        .set({
          externalCode: d.cuentaExterna,
          accountId: cuenta.id,
          version: version + 1,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(accountMappings.companyId, companyId),
            eq(accountMappings.id, id),
          ),
        )
        .returning()
        .catch((e: unknown) => {
          const pg = e as { code?: string; cause?: { code?: string } };
          if ((pg.cause?.code ?? pg.code) === '23505') throw mapeoDuplicado();
          throw e;
        });
      const respuesta = {
        id,
        version: nuevo.version,
        cuentaExterna: d.cuentaExterna,
        cuentaInterna: d.cuentaInterna,
      };
      await completarIdempotenciaTx(tx, idem.id, 200, respuesta);
      await this.audit.registrar(tx, {
        entityType: 'account_mapping',
        entityId: id,
        action: 'update',
        oldData: actual,
        newData: nuevo,
      });
      return respuesta;
    });
  }

  private async mapa(
    db: DbOrTx,
    companyId: string,
    filas: readonly FilaHistorica[],
  ) {
    const cuentas = await db
      .select()
      .from(ledgerAccounts)
      .where(eq(ledgerAccounts.companyId, companyId));
    const destinos = new Set(
      cuentas
        .filter((c) => c.postable && c.isActive && !c.bloqueada)
        .map((c) => c.code),
    );
    const porId = new Map(cuentas.map((c) => [c.id, c.code]));
    const guardados = await db
      .select()
      .from(accountMappings)
      .where(eq(accountMappings.companyId, companyId));
    const mapeos = new Map(
      guardados.map((m) => [m.externalCode, porId.get(m.accountId) ?? '']),
    );
    const pendientes = new Set<string>();
    const traducidas = filas.map((fila) => {
      const cuenta = mapearCuentaExterna(fila.cuentaExterna, destinos, mapeos);
      if (!cuenta) pendientes.add(fila.cuentaExterna);
      return { ...fila, cuenta };
    });
    return { traducidas, pendientes: [...pendientes].sort() };
  }

  private async bloqueos(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${claveBloqueoEjercicio(companyId, ejercicio)}))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`periodo:${companyId}:${ejercicio}:${mes}`}))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`asiento:${companyId}:${ejercicio}`}))`,
    );
    const [cerrado] = await tx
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
    if (cerrado) throw ejercicioCerrado(ejercicio);
    const [periodo] = await tx
      .select({ status: fiscalPeriods.status })
      .from(fiscalPeriods)
      .where(
        and(
          eq(fiscalPeriods.companyId, companyId),
          eq(fiscalPeriods.year, ejercicio),
          eq(fiscalPeriods.month, mes),
        ),
      )
      .limit(1);
    if (periodo?.status === 'cerrado') throw periodoCerrado(ejercicio, mes);
    const [libro] = await tx
      .select({ id: officialBooks.id })
      .from(officialBooks)
      .where(
        and(
          eq(officialBooks.companyId, companyId),
          eq(officialBooks.fiscalYear, ejercicio),
          eq(officialBooks.official, true),
          sql`${officialBooks.status} IN ('generado','presentado','legalizado')`,
        ),
      )
      .limit(1);
    if (libro)
      throw new ConflictException({
        code: 'OFFICIAL_BOOK_LOCKED',
        message: 'El ejercicio tiene un libro oficial vigente',
      });
    const desde = `${ejercicio}-${String(mes).padStart(2, '0')}-01`;
    const hasta =
      mes === 12
        ? `${ejercicio + 1}-01-01`
        : `${ejercicio}-${String(mes + 1).padStart(2, '0')}-01`;
    const [operativo] = await tx
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.companyId, companyId),
          gte(journalEntries.entryDate, desde),
          lt(journalEntries.entryDate, hasta),
          eq(journalEntries.status, 'contabilizado'),
          sql`${journalEntries.source} <> 'importacion_historica'`,
        ),
      )
      .limit(1);
    if (operativo)
      throw new ConflictException({
        code: 'IMPORT_PERIOD_HAS_ENTRIES',
        message: 'El periodo ya contiene apuntes operativos',
      });
  }

  private async saldosDelMes(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    mes: number,
  ) {
    const saldos = await tx
      .select({
        cuenta: ledgerAccounts.code,
        debe: ledgerBalancesMonthly.debitCents,
        haber: ledgerBalancesMonthly.creditCents,
      })
      .from(ledgerBalancesMonthly)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(ledgerBalancesMonthly.companyId, ledgerAccounts.companyId),
          eq(ledgerBalancesMonthly.accountId, ledgerAccounts.id),
        ),
      )
      .where(
        and(
          eq(ledgerBalancesMonthly.companyId, companyId),
          eq(ledgerBalancesMonthly.fiscalYear, ejercicio),
          eq(ledgerBalancesMonthly.month, mes),
        ),
      );
    return new Map(saldos.map((s) => [s.cuenta, s.debe - s.haber]));
  }

  private diferencias(
    esperado: ReadonlyMap<string, bigint>,
    real: ReadonlyMap<string, bigint>,
  ) {
    return conciliarImportacion(esperado, real).map((d) => ({
      cuenta: d.cuenta,
      diferenciaCentimos: d.diferenciaCentimos.toString(),
    }));
  }

  async previsualizar(input: ImportacionHistoricaInput, clave?: string) {
    const d = importacionHistoricaSchema.parse(input);
    const { companyId, userId } = await this.contexto();
    const totales = validarSumasYSaldos(d.filas);
    exigirImporteContabilizable(totales);
    const hash = huella({ ejercicio: d.ejercicio, mes: d.mes, filas: d.filas });
    return this.dbs.db.transaction(async (tx) => {
      const idem = d.dryRun
        ? null
        : await reservarIdempotenciaTx(tx, {
            companyId,
            userId,
            clave: this.clave(clave),
            ruta: '/contabilidad/importaciones',
            metodo: 'POST',
            cuerpo: d,
            contexto: {},
          });
      if (idem?.repetida) return idem.respuesta;
      await this.bloqueos(tx, companyId, d.ejercicio, d.mes);
      const { traducidas, pendientes } = await this.mapa(
        tx,
        companyId,
        d.filas,
      );
      const diferencias = this.diferencias(
        saldosEsperados(traducidas),
        await this.saldosDelMes(tx, companyId, d.ejercicio, d.mes),
      );
      const base = {
        hash,
        ejercicio: d.ejercicio,
        mes: d.mes,
        debeCentimos: totales.debeCentimos.toString(),
        haberCentimos: totales.haberCentimos.toString(),
        cuadra: totales.cuadra,
        pendientes,
        diferencias,
      };
      if (d.dryRun)
        return {
          ...base,
          dryRun: true,
          id: null,
          version: null,
          destinos: Object.fromEntries(
            traducidas.map((f) => [f.cuentaExterna, f.cuenta]),
          ),
        };
      if (!totales.cuadra) throw descuadrado();
      const [fila] = await tx
        .insert(historicalImports)
        .values({
          companyId,
          fiscalYear: d.ejercicio,
          month: d.mes,
          sourceHash: hash,
          rows: d.filas,
          preparedBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!fila)
        throw new ConflictException({
          code: 'IMPORT_ALREADY_EXISTS',
          message: 'Ya existe una importación para este mes',
        });
      const respuesta = {
        ...base,
        dryRun: false,
        id: fila.id,
        version: fila.version,
      };
      await completarIdempotenciaTx(tx, idem?.id, 201, respuesta);
      await this.audit.registrar(tx, {
        entityType: 'historical_import',
        entityId: fila.id,
        action: 'create',
        newData: { ...respuesta, preparedBy: userId },
      });
      return respuesta;
    });
  }

  private async leer(
    tx: DbOrTx,
    companyId: string,
    id: string,
    bloqueo = false,
  ): Promise<HistoricalImport> {
    const consulta = tx
      .select()
      .from(historicalImports)
      .where(
        and(
          eq(historicalImports.companyId, companyId),
          eq(historicalImports.id, id),
        ),
      );
    const [fila] = bloqueo
      ? await consulta.for('no key update').limit(1)
      : await consulta.limit(1);
    if (!fila) throw noEncontrado();
    return fila;
  }

  async importaciones() {
    const { companyId, userId } = await this.contexto();
    // Como máximo 36 periodos. No se cargan los JSON de las filas para el índice.
    const filas = await this.dbs.db
      .select(camposResumen)
      .from(historicalImports)
      .where(eq(historicalImports.companyId, companyId))
      .orderBy(
        desc(historicalImports.fiscalYear),
        desc(historicalImports.month),
      );
    return filas.map((fila) => resumen(fila, userId));
  }

  private async resolverFilas(tx: Tx, fila: HistoricalImport) {
    comprobarHuella(fila);
    if (fila.status === 'borrador')
      return this.mapa(tx, fila.companyId, fila.rows);
    // Mantener los destinos contabilizados aunque se edite un mapeo después.
    const apuntes = await tx
      .select({ cuenta: ledgerAccounts.code, linea: journalEntryLines.lineNo })
      .from(journalEntryLines)
      .innerJoin(
        ledgerAccounts,
        and(
          eq(journalEntryLines.companyId, ledgerAccounts.companyId),
          eq(journalEntryLines.accountId, ledgerAccounts.id),
        ),
      )
      .where(
        and(
          eq(journalEntryLines.companyId, fila.companyId),
          eq(journalEntryLines.entryId, fila.journalEntryId!),
        ),
      )
      .orderBy(journalEntryLines.lineNo);
    if (
      apuntes.length !== fila.rows.length ||
      apuntes.some((a, i) => a.linea !== i + 1)
    )
      throw new ConflictException({
        code: 'IMPORT_ENTRY_MISMATCH',
        message: 'El asiento no conserva las líneas de origen',
      });
    return {
      traducidas: fila.rows.map((r, i) => ({
        ...r,
        cuenta: apuntes[i].cuenta,
      })),
      pendientes: [],
    };
  }

  async detalle(id: string): Promise<DetalleImportacionDto> {
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const fila = await this.leer(tx, companyId, id);
      const { traducidas, pendientes } = await this.resolverFilas(tx, fila);
      const totales = validarSumasYSaldos(fila.rows);
      return {
        ...resumen(fila, userId),
        debeCentimos: totales.debeCentimos.toString(),
        haberCentimos: totales.haberCentimos.toString(),
        cuadra: totales.cuadra,
        filas: traducidas,
        pendientes,
        huellaRevision: huella(traducidas),
      };
    });
  }

  async confirmar(
    id: string,
    ifMatch?: string,
    clave?: string,
    huellaRevision?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la importación');
    const { companyId, userId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const idem = await reservarIdempotenciaTx(tx, {
        companyId,
        userId,
        clave: this.clave(clave),
        ruta: `/contabilidad/importaciones/${id}/confirmar`,
        metodo: 'POST',
        cuerpo: huellaRevision ? { huellaRevision } : {},
        contexto: { version },
      });
      if (idem.repetida) return idem.respuesta;
      const fila = await this.leer(tx, companyId, id, true);
      if (fila.version !== version) throw conflictoVersion(fila.version);
      if (fila.status !== 'borrador')
        throw new ConflictException({ code: 'IMPORT_ALREADY_CONFIRMED' });
      if (fila.preparedBy === userId)
        throw new ForbiddenException({
          code: 'SOD_CONFLICT',
          message: 'Otra persona debe confirmar la importación',
        });
      comprobarHuella(fila);
      await this.bloqueos(tx, companyId, fila.fiscalYear, fila.month);
      const totales = validarSumasYSaldos(fila.rows);
      exigirImporteContabilizable(totales);
      if (!totales.cuadra) throw descuadrado();
      const { traducidas, pendientes } = await this.mapa(
        tx,
        companyId,
        fila.rows,
      );
      if (pendientes.length) throw noMapeado();
      const revision = huella(traducidas);
      if (huellaRevision && huellaRevision !== revision)
        throw new ConflictException({
          code: 'IMPORT_MAPPING_CHANGED',
          message:
            'Han cambiado las cuentas de destino. Revisa de nuevo el borrador',
        });
      const fecha = `${fila.fiscalYear}-${String(fila.month).padStart(2, '0')}-${new Date(Date.UTC(fila.fiscalYear, fila.month, 0)).getUTCDate()}`;
      const auditoria: EntradaAuditoria[] = [];
      const asiento = await this.contabilidad.contabilizarEnTx(
        tx,
        {
          companyId,
          fecha,
          concepto: `Importación histórica ${fila.fiscalYear}-${String(fila.month).padStart(2, '0')}`,
          origen: 'importacion_historica',
          origenId: fila.id,
          lineas: traducidas.map((r) => ({
            cuenta: r.cuenta!,
            debe: r.debe,
            haber: r.haber,
            projectId: null,
            concepto: `Cuenta externa ${r.cuentaExterna}`,
          })),
        },
        auditoria,
      );
      const [nueva] = await tx
        .update(historicalImports)
        .set({
          status: 'confirmado',
          confirmedBy: userId,
          confirmedAt: new Date(),
          journalEntryId: asiento.id,
          version: version + 1,
        })
        .where(
          and(
            eq(historicalImports.companyId, companyId),
            eq(historicalImports.id, id),
          ),
        )
        .returning();
      const respuesta = {
        id,
        estado: nueva.status,
        version: nueva.version,
        asientoId: asiento.id,
        hash: fila.sourceHash,
      };
      await completarIdempotenciaTx(tx, idem.id, 200, respuesta);
      auditoria.push({
        entityType: 'historical_import',
        entityId: id,
        action: 'update',
        oldData: { estado: fila.status, version, hash: fila.sourceHash },
        newData: {
          ...respuesta,
          huellaRevision: revision,
          confirmadoPor: userId,
        },
      });
      await this.audit.registrar(tx, auditoria);
      return respuesta;
    });
  }

  async conciliacion(id: string) {
    const { companyId } = await this.contexto();
    return this.dbs.db.transaction(async (tx) => {
      const fila = await this.leer(tx, companyId, id);
      const { traducidas, pendientes } = await this.resolverFilas(tx, fila);
      const esperado = saldosEsperados(traducidas);
      const real = await this.saldosDelMes(
        tx,
        companyId,
        fila.fiscalYear,
        fila.month,
      );
      return {
        id,
        estado: fila.status,
        pendientes,
        diferencias: this.diferencias(esperado, real),
      };
    });
  }
}
