import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  abcRuns,
  costCenters,
  journalEntries,
  journalEntryLines,
  ledgerAccounts,
  projects,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  abcResultadoSchema,
  abcRevertirSchema,
  abcSimularSchema,
  centsToNumeric,
  claveDestinoAbc,
  limitesPeriodo,
  repartirAbc,
  toCents,
  type AbcRunDto,
  type AbcSimularInput,
  type DestinoAbc,
  type LineaPropuesta,
} from '@erp/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { verificarVersion } from '../common/version';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';

type Ejecucion = typeof abcRuns.$inferSelect;

function noEncontrado() {
  return new NotFoundException({
    code: 'ABC_NOT_FOUND',
    message: 'Origen o reparto ABC no encontrado',
  });
}

export function fechasCoPa(periodo: string) {
  const [ejercicio, mes] = periodo.split('-').map(Number);
  return limitesPeriodo(ejercicio, mes);
}

function dto(r: Ejecucion): AbcRunDto {
  return {
    ...r,
    sourceCents: r.sourceCents.toString(),
    input: abcSimularSchema.parse(r.input),
    result: abcResultadoSchema.parse(r.result),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

@Injectable()
export class AbcService {
  constructor(
    private readonly dbs: DbService,
    private readonly contabilidad: ContabilidadService,
    private readonly audit: AuditService,
  ) {}

  private async fuente(tx: DbOrTx, id: string, bloquear: boolean) {
    const companyId = this.dbs.getCompanyId();
    const consulta = tx
      .select({
        asientoId: journalEntries.id,
        fecha: journalEntries.entryDate,
        estado: journalEntries.status,
        origen: journalEntries.source,
        reversesId: journalEntries.reversesId,
        cuenta: ledgerAccounts.code,
        debe: journalEntryLines.debit,
        haber: journalEntryLines.credit,
        projectId: journalEntryLines.projectId,
        costCenterId: journalEntryLines.costCenterId,
        esAbc: sql<boolean>`exists (select 1 from ${abcRuns} where ${abcRuns.companyId} = ${companyId} and ${abcRuns.journalEntryId} = ${journalEntries.id})`,
      })
      .from(journalEntryLines)
      .innerJoin(
        journalEntries,
        eq(journalEntryLines.entryId, journalEntries.id),
      )
      .innerJoin(
        ledgerAccounts,
        eq(journalEntryLines.accountId, ledgerAccounts.id),
      )
      .where(
        and(
          eq(journalEntryLines.id, id),
          eq(journalEntryLines.companyId, companyId),
          eq(journalEntries.companyId, companyId),
          eq(ledgerAccounts.companyId, companyId),
        ),
      );
    const [fila] = bloquear
      ? await consulta.for('update', { of: journalEntries })
      : await consulta;
    if (!fila) throw noEncontrado();
    return fila;
  }

  private async validarDestinos(
    tx: DbOrTx,
    source: { projectId: string | null; costCenterId: string | null },
    destinos: readonly DestinoAbc[],
    vigentes: boolean,
  ) {
    const companyId = this.dbs.getCompanyId();
    const obras = [
      ...new Set(
        [
          source.projectId,
          ...destinos.filter((d) => d.tipo === 'obra').map((d) => d.id),
        ].filter((id): id is string => id !== null),
      ),
    ];
    const centros = [
      ...new Set(
        [
          source.costCenterId,
          ...destinos.filter((d) => d.tipo === 'centro').map((d) => d.id),
        ].filter((id): id is string => id !== null),
      ),
    ];
    const accesibles = await this.dbs.getObrasAccesibles();
    if (
      accesibles !== null &&
      (!source.projectId ||
        centros.length ||
        obras.some((id) => !accesibles.includes(id)))
    ) {
      throw noEncontrado();
    }
    if (
      obras.length &&
      (
        await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.companyId, companyId),
              inArray(projects.id, obras),
              vigentes ? isNull(projects.deletedAt) : undefined,
            ),
          )
      ).length !== obras.length
    )
      throw noEncontrado();
    if (
      centros.length &&
      (
        await tx
          .select({ id: costCenters.id })
          .from(costCenters)
          .where(
            and(
              eq(costCenters.companyId, companyId),
              inArray(costCenters.id, centros),
              vigentes ? eq(costCenters.isActive, true) : undefined,
            ),
          )
      ).length !== centros.length
    )
      throw noEncontrado();
  }

  private importe(
    source: Awaited<ReturnType<AbcService['fuente']>>,
    periodo: string,
  ) {
    const importe = toCents(source.debe) - toCents(source.haber);
    if (
      importe <= 0n ||
      !source.cuenta.startsWith('6') ||
      !source.fecha.startsWith(`${periodo}-`) ||
      source.estado !== 'contabilizado' ||
      source.reversesId ||
      source.esAbc ||
      [
        'regularizacion_ejercicio',
        'cierre_ejercicio',
        'apertura_ejercicio',
        'aplicacion_resultado',
      ].includes(source.origen)
    ) {
      throw new UnprocessableEntityException({
        code: 'ABC_SOURCE_INVALID',
        message: 'El origen debe ser un gasto deudor vigente del período',
      });
    }
    return importe;
  }

  private async cargar(
    tx: DbOrTx,
    id: string,
    accion: 'consultar' | 'contabilizar' | 'revertir',
  ) {
    const bloquear = accion !== 'consultar';
    const consulta = tx
      .select()
      .from(abcRuns)
      .where(
        and(eq(abcRuns.id, id), eq(abcRuns.companyId, this.dbs.getCompanyId())),
      );
    const [run] = bloquear ? await consulta.for('update') : await consulta;
    if (!run) throw noEncontrado();
    const fuente = await this.fuente(tx, run.sourceLineId, bloquear);
    const resultado = abcResultadoSchema.parse(run.result);
    await this.validarDestinos(
      tx,
      fuente,
      resultado,
      accion === 'contabilizar',
    );
    return { run, fuente, resultado };
  }

  async obtener(id: string) {
    return dto((await this.cargar(this.dbs.db, id, 'consultar')).run);
  }

  async simular(input: AbcSimularInput) {
    const data = abcSimularSchema.parse(input);
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(async (tx) => {
      const fuente = await this.fuente(tx, data.sourceLineId, false);
      await this.validarDestinos(
        tx,
        fuente,
        data.drivers.flatMap((d) => d.bases),
        true,
      );
      const importe = this.importe(fuente, data.periodo);
      const resultado = repartirAbc(importe, data.drivers).map((l) => ({
        ...l,
        importeCentimos: l.importeCentimos.toString(),
      }));
      const [run] = await tx
        .insert(abcRuns)
        .values({
          companyId,
          sourceLineId: data.sourceLineId,
          period: data.periodo,
          sourceCents: importe,
          input: data,
          result: resultado,
          createdBy: this.dbs.getContext().userId,
        })
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'abc_run',
        entityId: run.id,
        action: 'create',
        newData: dto(run),
      });
      return dto(run);
    });
  }

  private version(version?: number): number {
    if (version === undefined)
      throw new HttpException(
        { code: 'PRECONDITION_REQUIRED', message: 'Falta If-Match' },
        428,
      );
    if (!Number.isSafeInteger(version) || version < 1)
      throw new HttpException(
        {
          code: 'IF_MATCH_INVALID',
          message: 'If-Match debe ser un entero positivo',
        },
        400,
      );
    return version;
  }

  async contabilizar(id: string, version?: number) {
    const esperada = this.version(version);
    return this.dbs.db.transaction(async (tx) => {
      const { run, fuente, resultado } = await this.cargar(
        tx,
        id,
        'contabilizar',
      );
      verificarVersion(run.version, esperada);
      if (run.status !== 'simulado')
        throw new ConflictException({
          code: 'ABC_NOT_SIMULATED',
          message: 'Solo se contabilizan simulaciones',
        });
      const importe = this.importe(fuente, run.period);
      if (importe !== run.sourceCents)
        throw new ConflictException({
          code: 'ABC_SOURCE_CHANGED',
          message: 'El origen cambió desde la simulación',
        });
      const [previa] = await tx
        .select({ id: abcRuns.id })
        .from(abcRuns)
        .where(
          and(
            eq(abcRuns.companyId, run.companyId),
            eq(abcRuns.sourceLineId, run.sourceLineId),
            eq(abcRuns.status, 'contabilizado'),
          ),
        );
      if (previa)
        throw new ConflictException({
          code: 'ABC_SOURCE_ALREADY_ALLOCATED',
          message: 'El gasto ya está repartido',
        });

      const destinos = new Map<
        string,
        { destino: DestinoAbc; importe: bigint }
      >();
      for (const l of resultado) {
        const clave = claveDestinoAbc(l);
        const d = destinos.get(clave) ?? { destino: l, importe: 0n };
        d.importe += BigInt(l.importeCentimos);
        destinos.set(clave, d);
      }
      const lineas: LineaPropuesta[] = [...destinos.values()]
        .filter((d) => d.importe > 0n)
        .map(({ destino, importe }) => ({
          cuenta: fuente.cuenta,
          debe: centsToNumeric(importe),
          haber: '0.00',
          projectId: destino.tipo === 'obra' ? destino.id : null,
          costCenterId: destino.tipo === 'centro' ? destino.id : null,
          concepto: 'Destino reparto ABC',
        }));
      lineas.push({
        cuenta: fuente.cuenta,
        debe: '0.00',
        haber: centsToNumeric(importe),
        projectId: fuente.projectId,
        costCenterId: fuente.costCenterId,
        concepto: 'Origen reparto ABC',
      });
      const asiento = await this.contabilidad.contabilizarEnTx(tx, {
        companyId: run.companyId,
        fecha: fechasCoPa(run.period).hasta,
        concepto: 'Reparto ABC ' + run.id,
        origen: 'manual',
        origenId: null,
        lineas,
      });
      return this.transicion(tx, run, 'simulado', 'contabilizado', {
        journalEntryId: asiento.id,
      });
    });
  }

  async revertir(id: string, input: { motivo: string }, version?: number) {
    const { motivo } = abcRevertirSchema.parse(input);
    const esperada = this.version(version);
    return this.dbs.db.transaction(async (tx) => {
      const { run } = await this.cargar(tx, id, 'revertir');
      verificarVersion(run.version, esperada);
      if (run.status !== 'contabilizado' || !run.journalEntryId)
        throw new ConflictException({
          code: 'ABC_NOT_POSTED',
          message: 'Solo se revierten repartos contabilizados',
        });
      const asiento = await this.contabilidad.anularEnTx(
        tx,
        run.companyId,
        run.journalEntryId,
        motivo,
        fechasCoPa(run.period).hasta,
        undefined,
        false,
        run.id,
      );
      return this.transicion(tx, run, 'contabilizado', 'revertido', {
        reversalEntryId: asiento.id,
      });
    });
  }

  private async transicion(
    tx: Tx,
    run: Ejecucion,
    desde: Ejecucion['status'],
    hasta: Ejecucion['status'],
    extra: Partial<Ejecucion>,
  ) {
    const actualizado = await cambiarEstado(
      tx,
      abcRuns,
      'abc_run',
      run.id,
      desde,
      hasta,
      extra,
      run.version,
    );
    await this.audit.registrar(tx, {
      entityType: 'abc_run',
      entityId: run.id,
      action: 'update',
      oldData: dto(run),
      newData: dto(actualizado),
    });
    return dto(actualizado);
  }
}
