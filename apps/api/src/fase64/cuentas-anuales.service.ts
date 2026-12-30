import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import {
  annualAccounts as cuentas,
  annualNotes as notas,
  companies,
  historicalImports,
  resultApplications,
  signatureRequests,
  type DbOrTx,
  type Tx,
} from '@erp/db';
import {
  CODIGOS_NOTA,
  NOTAS_CUENTAS,
  archivosDeposito,
  checklistTransicion,
  jsonCanonico,
  revisarFormulacion,
  textoInicialNota,
  hoyMadrid,
  type AbrirCuentasInput,
  type AprobarCuentasInput,
  type CodigoNota,
  type ContenidoCuentas,
  type DepositarCuentasInput,
  type EditarNotaInput,
  type EstadoCuentaAnual,
  type FormularCuentasInput,
  type ModeloCuentas,
  type Motivo64Input,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { cambiarEstado } from '../common/cambiar-estado';
import { conflictoVersion, exigirIfMatchPositivo } from '../common/version';
import { AplicacionResultadoService } from '../contabilidad/aplicacion-resultado.service';
import { ConciliacionCierreService } from '../contabilidad/conciliacion-cierre.service';
import { ContabilidadService } from '../contabilidad/contabilidad.service';
import { DbService } from '../db/db.service';
import { ambito55, dto55 } from '../fase55/ambito';
import { situacionUmbrales } from '../fase63/lectura';
import { LibroMayorService } from '../libro-mayor/libro-mayor.service';
import {
  bloquearEjercicio,
  cierreVigente,
  conflicto,
  corteDe,
  esAuditor,
  escribir64,
  exigirDocumento,
  exigirEjercicio,
  exigirFecha,
  leer64,
  noEncontrado,
  noValido,
  sha256,
  sodConflicto,
} from './comun';
import { leerDatosNotas } from './notas';

type Cuenta = typeof cuentas.$inferSelect;
type Nota = typeof notas.$inferSelect;
const VIVAS = ['formulada', 'aprobada', 'depositada'];

/** Sin el contenido: en auditoría e idempotencia basta su huella. */
const dtoCuenta = (c: Cuenta) => ({
  id: c.id,
  ejercicio: c.year,
  edicion: c.edition,
  modelo: c.model as ModeloCuentas,
  motivoModelo: c.modelReason,
  estado: c.status as EstadoCuentaAnual,
  cierreId: c.closingId,
  huella: c.contentHash,
  creadaPor: c.createdBy,
  creadaEn: c.createdAt,
  formulacion: c.formulatedBy && {
    fecha: c.formulatedDate,
    por: c.formulatedBy,
    en: c.formulatedAt,
  },
  aprobacion: c.approvedBy && {
    fecha: c.approvedDate,
    por: c.approvedBy,
    en: c.approvedAt,
    documentoId: c.approvalDocumentId,
    documentoHash: c.approvalHash,
    firmaId: c.signatureRequestId,
  },
  deposito: c.filedBy && {
    fecha: c.filedDate,
    por: c.filedBy,
    en: c.filedAt,
    referencia: c.filingReference,
    documentoId: c.filingDocumentId,
    documentoHash: c.filingHash,
  },
  motivo: c.statusReason,
  version: c.version,
});
const dtoNota = (n: Nota) => ({
  id: n.id,
  codigo: n.code as CodigoNota,
  texto: n.body,
  actualizadaPor: n.updatedBy,
  actualizadaEn: n.updatedAt,
  version: n.version,
});

/** Cuentas anuales: borrador con notas, formulación, aprobación y depósito. */
const modeloNoPermitido = () =>
  noValido(
    'ANNUAL_MODEL_NOT_ALLOWED',
    'Los umbrales legales no permiten el modelo abreviado',
  );

@Injectable()
export class CuentasAnualesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly resultado: AplicacionResultadoService,
    private readonly contabilidad: ContabilidadService,
    private readonly conciliacion: ConciliacionCierreService,
    private readonly libros: LibroMayorService,
  ) {}

  private escribir<T>(
    o: Omit<Parameters<typeof escribir64>[2], 'entidad'> & { entidad?: string },
    fn: Parameters<typeof escribir64<T>>[3],
  ) {
    return escribir64(
      this.dbs,
      this.audit,
      { entidad: 'annual_account', ...o },
      fn,
    );
  }

  private ediciones(ex: DbOrTx, companyId: string, ejercicio: number) {
    return ex
      .select()
      .from(cuentas)
      .where(and(eq(cuentas.companyId, companyId), eq(cuentas.year, ejercicio)))
      .orderBy(asc(cuentas.edition));
  }

  private leerNotas(ex: DbOrTx, c: Cuenta) {
    return ex
      .select()
      .from(notas)
      .where(and(eq(notas.companyId, c.companyId), eq(notas.accountId, c.id)));
  }

  /** La edición en alguno de esos estados, bloqueada y con su versión. */
  private async exigirEdicion(
    tx: Tx,
    companyId: string,
    ejercicio: number,
    estados: readonly string[],
    version?: number,
  ) {
    const [c] = await tx
      .select()
      .from(cuentas)
      .where(
        and(
          eq(cuentas.companyId, companyId),
          eq(cuentas.year, ejercicio),
          inArray(cuentas.status, [...estados]),
        ),
      )
      .for('no key update');
    if (!c)
      throw noEncontrado(
        estados.includes('borrador')
          ? 'ANNUAL_DRAFT_NOT_FOUND'
          : 'ANNUAL_ACCOUNTS_NOT_FOUND',
        `No hay cuentas anuales de ${ejercicio} en ese estado`,
      );
    if (version !== undefined && c.version !== version)
      throw conflictoVersion(c.version);
    return c;
  }

  /** El modelo que admiten los umbrales; null si faltan datos o la regla. */
  private async modeloPropuesto(
    tx: Tx,
    companyId: string,
    ejercicio: number,
  ): Promise<ModeloCuentas | null> {
    const { umbrales } = await situacionUmbrales(
      tx,
      companyId,
      ejercicio,
      hoyMadrid(),
    );
    const u = umbrales.find((x) => x.codigo === 'cuentas_abreviadas');
    if (u?.vigente == null) return null;
    return u.vigente ? 'abreviado' : 'normal';
  }

  /** Estados y cifras de las notas tal como están ahora los libros. */
  private async componer(ejercicio: number) {
    corteDe(ejercicio);
    const companyId = this.dbs.getCompanyId();
    const cierre = await cierreVigente(this.dbs.db, companyId, ejercicio);
    const estados = await this.resultado.cuentasAnuales(ejercicio);
    const n = await this.dbs.db.transaction(
      async (tx) =>
        leerDatosNotas(
          tx,
          this.contabilidad,
          await ambito55(this.dbs, tx),
          ejercicio,
          estados,
        ),
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    return { cierreId: cierre?.id ?? null, estados, ...n };
  }

  private revisar(
    modelo: ModeloCuentas,
    c: Awaited<ReturnType<CuentasAnualesService['componer']>>,
    textos: readonly Nota[],
  ) {
    return revisarFormulacion({
      modelo,
      cerrado: c.cierreId !== null,
      balanceCuadra: c.estados.balance.cuadra,
      coherente: c.estados.memoria.coherente,
      conciliacionCuadra: c.estados.cierre.conciliacion?.cuadra ?? null,
      notas: textos.map((n) => ({
        codigo: n.code as CodigoNota,
        texto: n.body,
      })),
      pmpCobertura: c.pmpCobertura,
      trabajadoresSinFecha: c.trabajadoresSinFecha,
      plantillaSinSexoCentesimas: c.plantillaSinSexoCentesimas,
    });
  }

  private unirNotas(
    textos: readonly Nota[],
    datos: Partial<Record<CodigoNota, unknown>>,
  ) {
    const de = new Map(textos.map((n) => [n.code, n]));
    return NOTAS_CUENTAS.map(([codigo, titulo]) => ({
      codigo,
      titulo,
      texto: de.get(codigo)?.body ?? '',
      datos: datos[codigo] ?? null,
      version: de.get(codigo)?.version ?? null,
    }));
  }

  /* ───────────────────────────── lecturas ───────────────────────────── */

  async consultar(ejercicio: number) {
    corteDe(ejercicio);
    const auditor = esAuditor(this.dbs);
    const base = await this.dbs.db.transaction(
      async (tx) => {
        const { companyId } = await ambito55(this.dbs, tx);
        await exigirEjercicio(this.dbs, tx, ejercicio);
        const filas = await this.ediciones(tx, companyId, ejercicio);
        const borrador = filas.find((c) => c.status === 'borrador');
        return {
          filas,
          viva: filas.find((c) => VIVAS.includes(c.status)),
          // El auditor trabaja sobre lo formulado, no sobre el borrador.
          borrador: auditor ? undefined : borrador,
          textos: borrador ? await this.leerNotas(tx, borrador) : [],
          modeloPropuesto: auditor
            ? null
            : await this.modeloPropuesto(tx, companyId, ejercicio),
          cierre: await cierreVigente(tx, companyId, ejercicio),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (auditor && !base.viva)
      throw noEncontrado(
        'ANNUAL_ACCOUNTS_NOT_FOUND',
        `Las cuentas anuales de ${ejercicio} no están formuladas`,
      );
    const { viva, borrador } = base;
    const c = borrador && (await this.componer(ejercicio));
    return dto55({
      ejercicio,
      modeloPropuesto: base.modeloPropuesto,
      ediciones: (auditor
        ? base.filas.filter((f) => f.contentHash !== null)
        : base.filas
      ).map(dtoCuenta),
      formulada: viva
        ? {
            ...dtoCuenta(viva),
            contenido: JSON.parse(viva.content!) as ContenidoCuentas,
            integra: sha256(viva.content!) === viva.contentHash,
            /** El cierre del que salieron sigue en vigor. */
            vigente: base.cierre?.id === viva.closingId,
          }
        : null,
      borrador:
        borrador && c
          ? {
              ...dtoCuenta(borrador),
              estados: c.estados,
              notas: this.unirNotas(base.textos, c.datos),
              ...this.revisar(borrador.model as ModeloCuentas, c, base.textos),
            }
          : null,
    });
  }

  /** Contenido ordenado para el depósito; no es el fichero del Registro. */
  deposito(ejercicio: number) {
    return leer64(this.dbs, async (tx, companyId) => {
      await exigirEjercicio(this.dbs, tx, ejercicio);
      const c = (await this.ediciones(tx, companyId, ejercicio)).find((x) =>
        ['aprobada', 'depositada'].includes(x.status),
      );
      if (!c)
        throw conflicto(
          'ANNUAL_ACCOUNTS_NOT_APPROVED',
          `Las cuentas anuales de ${ejercicio} no están aprobadas`,
        );
      const archivos = archivosDeposito(
        JSON.parse(c.content!) as ContenidoCuentas,
        {
          fecha: c.approvedDate!,
          documentoHash: c.approvalHash!,
          huella: c.contentHash!,
        },
      ).map((a) => ({ ...a, sha256: sha256(a.contenido) }));
      return {
        cuentas: dtoCuenta(c),
        formatoOficial: false,
        archivos,
        huella: sha256(
          archivos.map((a) => `${a.sha256}  ${a.nombre}\n`).join(''),
        ),
      };
    });
  }

  /** Checklist para que el ERP pase a ser el libro oficial en ese ejercicio. */
  async transicion(ejercicio: number) {
    const anterior = ejercicio - 1;
    const companyId = this.dbs.getCompanyId();
    const { cierre, meses } = await leer64(this.dbs, async (tx) => ({
      cierre: (await cierreVigente(tx, companyId, anterior)) ?? null,
      meses: await tx
        .select({ mes: historicalImports.month })
        .from(historicalImports)
        .where(
          and(
            eq(historicalImports.companyId, companyId),
            eq(historicalImports.fiscalYear, anterior),
            eq(historicalImports.status, 'confirmado'),
          ),
        ),
    }));
    const corte = `${anterior}-12-31`;
    const conciliacion =
      corte <= hoyMadrid() ? await this.conciliacion.consultar(corte) : null;
    return {
      ejercicio,
      ...checklistTransicion({
        ejercicioAnteriorCerrado: cierre !== null,
        aperturaContabilizada: !!cierre?.aperturaId,
        conciliacionCuadra: conciliacion?.cuadra ?? null,
        numeracionCorrelativa: (await this.libros.correlatividad(anterior))
          .correlativa,
        mesesParalelo: meses.map((m) => m.mes),
      }),
    };
  }

  /* ───────────────────────────── borrador ───────────────────────────── */

  abrir(ejercicio: number, d: AbrirCuentasInput, clave?: string) {
    corteDe(ejercicio);
    return this.escribir(
      {
        ruta: `/cuentas-anuales/${ejercicio}`,
        metodo: 'POST',
        cuerpo: d,
        clave,
      },
      async (tx, companyId, userId) => {
        const filas = await this.ediciones(tx, companyId, ejercicio);
        if (filas.some((c) => c.status === 'borrador'))
          throw conflicto(
            'ANNUAL_DRAFT_EXISTS',
            `Ya hay un borrador de las cuentas de ${ejercicio}`,
          );
        if (filas.some((c) => ['aprobada', 'depositada'].includes(c.status)))
          throw conflicto(
            'ANNUAL_ACCOUNTS_APPROVED',
            `Las cuentas de ${ejercicio} ya están aprobadas`,
          );
        const propuesto = await this.modeloPropuesto(tx, companyId, ejercicio);
        if (d.modelo === 'abreviado' && propuesto === 'normal')
          throw modeloNoPermitido();
        if (d.modelo !== propuesto && !d.motivo)
          throw noValido(
            'ANNUAL_MODEL_REASON_REQUIRED',
            'Indica el motivo: el modelo no es el que proponen los umbrales',
          );
        const [empresa] = await tx
          .select({ nombre: companies.name })
          .from(companies)
          .where(eq(companies.id, companyId));
        // La versión sigue desde las ediciones anteriores: quien aún tenga
        // abierta una de ellas no puede escribir en esta.
        const version = Math.max(0, ...filas.map((x) => x.version)) + 1;
        const [c] = await tx
          .insert(cuentas)
          .values({
            companyId,
            createdBy: userId,
            year: ejercicio,
            edition: (filas.at(-1)?.edition ?? 0) + 1,
            model: d.modelo,
            modelReason: d.motivo ?? null,
            version,
          })
          .returning();
        // Se parte de los textos de la última edición formulada.
        const previa = filas.filter((x) => x.contentHash !== null).at(-1);
        const textos = new Map(
          previa
            ? (await this.leerNotas(tx, previa)).map((n) => [n.code, n.body])
            : [],
        );
        await tx.insert(notas).values(
          CODIGOS_NOTA.map((code) => ({
            companyId,
            accountId: c.id,
            code,
            version,
            body:
              textos.get(code) ??
              textoInicialNota(code, {
                empresa: empresa.nombre,
                ejercicio,
                modelo: d.modelo,
              }),
            updatedBy: userId,
          })),
        );
        return { respuesta: dtoCuenta(c), entidadId: c.id };
      },
    );
  }

  editarNota(
    ejercicio: number,
    codigo: CodigoNota,
    d: EditarNotaInput,
    ifMatch?: string,
    clave?: string,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'la nota');
    return this.escribir(
      {
        entidad: 'annual_note',
        ruta: `/cuentas-anuales/${ejercicio}/notas/${codigo}`,
        metodo: 'PUT',
        cuerpo: d,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        const c = await this.exigirEdicion(tx, companyId, ejercicio, [
          'borrador',
        ]);
        const antes = (await this.leerNotas(tx, c)).find(
          (n) => n.code === codigo,
        )!;
        if (antes.version !== version) throw conflictoVersion(antes.version);
        const [n] = await tx
          .update(notas)
          .set({
            body: d.texto,
            version: version + 1,
            updatedBy: userId,
            updatedAt: new Date(),
          })
          .where(and(eq(notas.companyId, companyId), eq(notas.id, antes.id)))
          .returning();
        // Quien fuera a formular debe volver a leer el borrador.
        await tx
          .update(cuentas)
          .set({ version: sql`${cuentas.version} + 1` })
          .where(and(eq(cuentas.companyId, companyId), eq(cuentas.id, c.id)));
        return {
          respuesta: { ...dtoNota(n), versionCuentas: c.version + 1 },
          entidadId: n.id,
          anterior: dtoNota(antes),
        };
      },
    );
  }

  descartar(
    ejercicio: number,
    d: Motivo64Input,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiar(
      ejercicio,
      'descartar',
      d,
      ifMatch,
      clave,
      'borrador',
      'descartada',
      async () => ({ statusReason: d.motivo }),
    );
  }

  /* ───────────────────────────── formulación ───────────────────────────── */

  async formular(
    ejercicio: number,
    d: FormularCuentasInput,
    ifMatch?: string,
    clave?: string,
  ) {
    exigirFecha(
      d.fecha,
      `${ejercicio + 1}-01-01`,
      'Las cuentas se formulan después del cierre y no en el futuro',
    );
    // Se calcula antes de abrir la transacción; dentro se comprueba que el
    // cierre y la aplicación del resultado siguen siendo los mismos.
    const c = await this.componer(ejercicio);
    return this.cambiar(
      ejercicio,
      'formular',
      d,
      ifMatch,
      clave,
      'borrador',
      'formulada',
      async (tx, b, userId) => {
        const cierre = await cierreVigente(tx, b.companyId, ejercicio);
        const [aplicada] = await tx
          .select({ id: resultApplications.id })
          .from(resultApplications)
          .where(
            and(
              eq(resultApplications.companyId, b.companyId),
              eq(resultApplications.year, ejercicio),
              eq(resultApplications.status, 'aplicado'),
            ),
          );
        if (
          (cierre?.id ?? null) !== c.cierreId ||
          (aplicada?.id ?? null) !== (c.estados.aplicacion?.id ?? null)
        )
          throw conflicto(
            'ANNUAL_ACCOUNTS_STALE',
            'El cierre ha cambiado mientras se formulaba: vuelve a intentarlo',
          );
        const textos = await this.leerNotas(tx, b);
        const modelo = b.model as ModeloCuentas;
        // Los umbrales pudieron cambiar con el borrador abierto.
        if (
          modelo === 'abreviado' &&
          (await this.modeloPropuesto(tx, b.companyId, ejercicio)) === 'normal'
        )
          throw modeloNoPermitido();
        const { impedimentos } = this.revisar(modelo, c, textos);
        if (impedimentos.length)
          throw conflicto(
            'ANNUAL_ACCOUNTS_NOT_READY',
            `No se pueden formular: ${impedimentos
              .map((i) =>
                i.notas ? `${i.codigo} (${i.notas.join(', ')})` : i.codigo,
              )
              .join('; ')}`,
          );
        const contenido = jsonCanonico(
          dto55({
            version: 'erp-dintel/cuentas-formuladas@1',
            ejercicio,
            edicion: b.edition,
            modelo,
            cierreId: c.cierreId!,
            estados: c.estados,
            notas: this.unirNotas(textos, c.datos).map(
              ({ version: _v, ...n }) => n,
            ),
          }),
        );
        const previa = (await this.ediciones(tx, b.companyId, ejercicio)).find(
          (x) => x.status === 'formulada',
        );
        if (previa) {
          const nueva = await cambiarEstado(
            tx,
            cuentas,
            'annual_account',
            previa.id,
            'formulada',
            'sustituida',
          );
          await this.audit.registrar(tx, {
            entityType: 'annual_account',
            entityId: previa.id,
            action: 'update',
            oldData: dto55(dtoCuenta(previa)),
            newData: dto55(dtoCuenta(nueva)),
            meta: { fase: 64, sustituidaPor: b.id },
          });
        }
        return {
          closingId: c.cierreId,
          content: contenido,
          contentHash: sha256(contenido),
          formulatedDate: d.fecha,
          formulatedBy: userId,
          // Se compara con la fecha de la firma: el mismo reloj, el de la base.
          formulatedAt: sql`clock_timestamp()`,
        };
      },
    );
  }

  aprobar(
    ejercicio: number,
    d: AprobarCuentasInput,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiar(
      ejercicio,
      'aprobar',
      d,
      ifMatch,
      clave,
      'formulada',
      'aprobada',
      async (tx, c, userId) => {
        if (c.formulatedBy === userId)
          throw sodConflicto('Quien formula las cuentas no puede aprobarlas');
        if (
          (await cierreVigente(tx, c.companyId, ejercicio))?.id !== c.closingId
        )
          throw conflicto(
            'ANNUAL_ACCOUNTS_STALE',
            'El ejercicio se reabrió después de formular: hay que formular de nuevo',
          );
        exigirFecha(
          d.fecha,
          c.formulatedDate!,
          'La aprobación no puede ser anterior a la formulación ni futura',
        );
        // La firma es de esta edición y de lo formulado: pedida sobre el
        // borrador, las notas pudieron cambiar después.
        const [firma] = await tx
          .select({ id: signatureRequests.id })
          .from(signatureRequests)
          .where(
            and(
              eq(signatureRequests.companyId, c.companyId),
              eq(signatureRequests.id, d.firmaId),
              eq(signatureRequests.entityTipo, 'cuentas_anuales'),
              eq(signatureRequests.entityId, c.id),
              eq(signatureRequests.estado, 'completada'),
              gte(signatureRequests.createdAt, c.formulatedAt!),
              isNull(signatureRequests.deletedAt),
            ),
          )
          .for('key share');
        if (!firma)
          throw conflicto(
            'ANNUAL_SIGNATURE_REQUIRED',
            'Falta la firma completa de los administradores, pedida después de formular esta edición',
          );
        return {
          approvedDate: d.fecha,
          approvedBy: userId,
          approvedAt: new Date(),
          approvalDocumentId: d.documentoId,
          approvalHash: await exigirDocumento(tx, c.companyId, d.documentoId),
          signatureRequestId: d.firmaId,
        };
      },
    );
  }

  depositar(
    ejercicio: number,
    d: DepositarCuentasInput,
    ifMatch?: string,
    clave?: string,
  ) {
    return this.cambiar(
      ejercicio,
      'depositar',
      d,
      ifMatch,
      clave,
      'aprobada',
      'depositada',
      async (tx, c, userId) => {
        exigirFecha(
          d.fecha,
          c.approvedDate!,
          'El depósito no puede ser anterior a la aprobación ni futuro',
        );
        return {
          filedDate: d.fecha,
          filedBy: userId,
          filedAt: new Date(),
          filingReference: d.referencia,
          filingDocumentId: d.documentoId,
          filingHash: await exigirDocumento(tx, c.companyId, d.documentoId),
        };
      },
    );
  }

  /** Un paso de estado de la edición, con el ejercicio bloqueado. */
  private cambiar(
    ejercicio: number,
    accion: string,
    cuerpo: unknown,
    ifMatch: string | undefined,
    clave: string | undefined,
    de: EstadoCuentaAnual,
    a: EstadoCuentaAnual,
    datos: (
      tx: Tx,
      c: Cuenta,
      userId: string,
    ) => Promise<PgUpdateSetSource<typeof cuentas>>,
  ) {
    const version = exigirIfMatchPositivo(ifMatch, 'las cuentas anuales');
    return this.escribir(
      {
        ruta: `/cuentas-anuales/${ejercicio}/${accion}`,
        metodo: 'POST',
        cuerpo,
        clave,
        version,
      },
      async (tx, companyId, userId) => {
        await bloquearEjercicio(tx, companyId, ejercicio);
        // Sobre lo vivo, un paso fuera de orden es un 409, no un 404.
        const c = await this.exigirEdicion(
          tx,
          companyId,
          ejercicio,
          de === 'borrador' ? ['borrador'] : VIVAS,
          version,
        );
        if (c.status !== de)
          throw conflicto(
            'ANNUAL_ACCOUNTS_STATUS',
            `Las cuentas de ${ejercicio} están en estado «${c.status}»`,
          );
        const extra = await datos(tx, c, userId);
        const nueva = await cambiarEstado(
          tx,
          cuentas,
          'annual_account',
          c.id,
          de,
          a,
          extra,
          version,
        );
        return {
          respuesta: dtoCuenta(nueva),
          entidadId: c.id,
          anterior: dtoCuenta(c),
        };
      },
    );
  }
}
