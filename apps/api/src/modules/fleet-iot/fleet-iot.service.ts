import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  IotAlerta,
  IotLecturaTelemetria,
  equipoAsignaciones,
  equipos,
  iotAlertas,
  iotLecturasTelemetria,
  mantenimientosEquipo,
  type Tx,
} from '@erp/db';
import {
  IngestaIotDto,
  IotAlertaDto,
  ResultadoContadoresIotDto,
  TelemetriaIngestInput,
  TelemetriaLecturaDto,
  alertaCerrarSchema,
  evaluateTelemetriaAlertas,
  isMantenimientoVencido,
  lecturasContadorDesdeIot,
  telemetriaIngestSchema,
  hoyMadrid,
} from '@erp/shared';
import { AuditService, EntradaAuditoria } from '../../audit/audit.service';
import { verificarVersion } from '../../common/version';
import { DbService } from '../../db/db.service';
import { errorEam } from '../../eam/comun';
import { EquiposEamService } from '../../eam/equipos-eam.service';

/** Fuente con que la ingesta IoT queda en el registro de contadores EAM. */
const FUENTE_IOT = 'fleet-iot';

const num = (v: string | null) => (v === null ? null : Number(v));

function lecturaToDto(row: IotLecturaTelemetria): TelemetriaLecturaDto {
  return {
    id: row.id,
    equipoId: row.equipoId,
    projectId: row.projectId,
    capturadoEn: row.capturadoEn.toISOString(),
    horasUso: num(row.horasUso),
    kmRecorridos: num(row.kmRecorridos),
    combustibleNivelPct: num(row.combustibleNivelPct),
    temperaturaMotor: num(row.temperaturaMotor),
    ubicacionLat: num(row.ubicacionLat),
    ubicacionLng: num(row.ubicacionLng),
    codigoError: row.codigoError,
    ciclos: num(row.ciclos),
    referencia: row.referencia,
    contadores: (row.contadores as ResultadoContadoresIotDto | null) ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function alertaToDto(row: IotAlerta, equipoNombre: string): IotAlertaDto {
  return {
    id: row.id,
    equipoId: row.equipoId,
    equipoNombre,
    lecturaId: row.lecturaId,
    tipo: row.tipo,
    gravedad: row.gravedad,
    estado: row.estado,
    mensaje: row.mensaje,
    reconocidaPorUserId: row.reconocidaPorUserId,
    reconocidaAt: row.reconocidaAt?.toISOString() ?? null,
    cerradaAt: row.cerradaAt?.toISOString() ?? null,
    notasCierre: row.notasCierre,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

/**
 * IoT de flota (Fase 14) conectado al maestro EAM (Fase 26): cada lectura del
 * dispositivo queda en crudo y sus contadores (horas de motor, km, ciclos)
 * pasan por la plausibilidad EAM (`24 h × (días + 1)` y equivalentes),
 * actualizan el contador del equipo si se aceptan y disparan el preventivo
 * automático. Un reenvío con la misma referencia devuelve la lectura ya
 * registrada (idempotente). Visibilidad por `getObrasAccesibles()`.
 */
@Injectable()
export class FleetIotService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    private readonly equiposEam: EquiposEamService,
  ) {}

  /* ────────────────────── ingesta de telemetría ────────────────────── */

  async ingestTelemetria(input: TelemetriaIngestInput): Promise<IngestaIotDto> {
    const companyId = this.dbs.getCompanyId();
    const data = telemetriaIngestSchema.parse(input);
    const capturadoEn = data.capturadoEn
      ? new Date(data.capturadoEn)
      : new Date();
    if (capturadoEn.getTime() > Date.now() + 5 * 60_000) {
      throw errorEam(
        'IOT_READING_FUTURE',
        'La lectura no puede estar capturada en el futuro',
      );
    }

    return this.dbs.db.transaction(async (tx) => {
      // Bloquea el equipo: las ingestas del mismo equipo se serializan y la
      // comprobación de la referencia es fiable.
      const equipo = await this.equiposEam.equipo(tx, data.equipoId, true);
      if (data.projectId)
        await this.equiposEam.obraAccesible(tx, data.projectId);

      if (data.referencia) {
        const [previa] = await tx
          .select()
          .from(iotLecturasTelemetria)
          .where(
            and(
              eq(iotLecturasTelemetria.companyId, companyId),
              eq(iotLecturasTelemetria.equipoId, equipo.id),
              eq(iotLecturasTelemetria.referencia, data.referencia),
            ),
          );
        if (previa) {
          return {
            lectura: lecturaToDto(previa),
            duplicada: true,
            alertas: [],
          };
        }
      }

      // Contadores al maestro EAM con su plausibilidad (equipos de baja: solo crudo).
      const entradas = lecturasContadorDesdeIot({
        capturadoEn: capturadoEn.toISOString(),
        horasUso: data.horasUso,
        kmRecorridos: data.kmRecorridos,
        ciclos: data.ciclos,
        referencia: data.referencia,
      });
      let contadores: ResultadoContadoresIotDto | null = null;
      if (entradas.length > 0 && equipo.estado !== 'baja') {
        const r = await this.equiposEam.ingestarEnTx(
          tx,
          equipo,
          FUENTE_IOT,
          entradas,
          'iot',
        );
        contadores = {
          ...r.resumen,
          lineas: r.lineas.map((l) => ({
            tipo: l.tipo,
            fecha: l.fecha,
            valor: l.valor,
            resultado: l.resultado,
            codigo: l.codigo,
            motivo: l.motivo,
          })),
          ordenesGeneradas: r.ordenesGeneradas,
        };
      }

      const [lectura] = await tx
        .insert(iotLecturasTelemetria)
        .values({
          companyId,
          equipoId: equipo.id,
          projectId: data.projectId ?? null,
          capturadoEn,
          horasUso: data.horasUso?.toFixed(2) ?? null,
          kmRecorridos: data.kmRecorridos?.toFixed(2) ?? null,
          ciclos: data.ciclos?.toFixed(2) ?? null,
          combustibleNivelPct: data.combustibleNivelPct?.toFixed(2) ?? null,
          temperaturaMotor: data.temperaturaMotor?.toFixed(2) ?? null,
          ubicacionLat: data.ubicacionLat?.toFixed(6) ?? null,
          ubicacionLng: data.ubicacionLng?.toFixed(6) ?? null,
          codigoError: data.codigoError ?? null,
          referencia: data.referencia ?? null,
          contadores,
          payload: data.payload,
        })
        .returning();

      const candidatas = evaluateTelemetriaAlertas({
        codigoError: data.codigoError,
        temperaturaMotor: data.temperaturaMotor,
        combustibleNivelPct: data.combustibleNivelPct,
      });
      // Una lectura de contador implausible también avisa (anomalía).
      for (const l of contadores?.lineas ?? []) {
        if (l.resultado === 'rechazada') {
          candidatas.push({
            tipo: 'anomalia_telemetria',
            gravedad: 'leve',
            mensaje:
              `Contador ${l.tipo} rechazado (${l.codigo}): ${l.motivo ?? ''}`.slice(
                0,
                500,
              ),
          });
        }
      }

      const alertas: IotAlertaDto[] = [];
      const entradasAuditoria: EntradaAuditoria[] = [];
      for (const candidata of candidatas) {
        const [row] = await tx
          .insert(iotAlertas)
          .values({
            companyId,
            equipoId: equipo.id,
            lecturaId: lectura.id,
            tipo: candidata.tipo,
            gravedad: candidata.gravedad,
            mensaje: candidata.mensaje,
          })
          .returning();
        entradasAuditoria.push({
          entityType: 'iot_alerta',
          entityId: row.id,
          action: 'create',
          newData: row,
        });
        alertas.push(alertaToDto(row, equipo.nombre));
      }

      entradasAuditoria.push({
        entityType: 'iot_lectura_telemetria',
        entityId: lectura.id,
        action: 'create',
        newData: lectura,
      });
      await this.audit.registrar(tx, entradasAuditoria);
      return { lectura: lecturaToDto(lectura), duplicada: false, alertas };
    });
  }

  async listLecturas(equipoId: string): Promise<TelemetriaLecturaDto[]> {
    await this.equiposEam.equipo(this.dbs.db, equipoId);
    const rows = await this.dbs.db
      .select()
      .from(iotLecturasTelemetria)
      .where(
        and(
          eq(iotLecturasTelemetria.companyId, this.dbs.getCompanyId()),
          eq(iotLecturasTelemetria.equipoId, equipoId),
        ),
      )
      .orderBy(desc(iotLecturasTelemetria.capturadoEn))
      .limit(200);
    return rows.map(lecturaToDto);
  }

  /* ────────────────────── alertas ────────────────────── */

  async listAlertas(filter: {
    estado?: string;
    equipoId?: string;
  }): Promise<IotAlertaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const conditions = [eq(iotAlertas.companyId, companyId)];
    if (filter.estado)
      conditions.push(
        eq(iotAlertas.estado, filter.estado as IotAlerta['estado']),
      );
    if (filter.equipoId)
      conditions.push(eq(iotAlertas.equipoId, filter.equipoId));
    // Rol obra: solo alertas de equipos asignados a sus obras.
    const obras = await this.dbs.getObrasAccesibles();
    if (obras !== null) {
      if (obras.length === 0) return [];
      conditions.push(
        inArray(
          iotAlertas.equipoId,
          this.dbs.db
            .select({ id: equipoAsignaciones.equipoId })
            .from(equipoAsignaciones)
            .where(inArray(equipoAsignaciones.projectId, obras)),
        ),
      );
    }

    const rows = await this.dbs.db
      .select({ alerta: iotAlertas, equipoNombre: equipos.nombre })
      .from(iotAlertas)
      .innerJoin(equipos, eq(iotAlertas.equipoId, equipos.id))
      .where(and(...conditions))
      .orderBy(desc(iotAlertas.createdAt))
      .limit(500);
    return rows.map((r) => alertaToDto(r.alerta, r.equipoNombre));
  }

  /** Reconoce una alerta abierta (If-Match opcional; auditada antes/después). */
  async reconocerAlerta(id: string, version?: number): Promise<IotAlertaDto> {
    const ctx = this.dbs.getContext();
    return this.dbs.db.transaction(async (tx) => {
      const { alerta, equipoNombre } = await this.findAlerta(tx, id);
      verificarVersion(alerta.version, version);
      if (alerta.estado !== 'abierta') return alertaToDto(alerta, equipoNombre);
      const [row] = await tx
        .update(iotAlertas)
        .set({
          estado: 'reconocida',
          reconocidaPorUserId: ctx.userId,
          reconocidaAt: new Date(),
          version: alerta.version + 1,
        })
        .where(eq(iotAlertas.id, id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'iot_alerta',
        entityId: id,
        action: 'update',
        oldData: { estado: alerta.estado, version: alerta.version },
        newData: { estado: row.estado, version: row.version },
      });
      return alertaToDto(row, equipoNombre);
    });
  }

  /** Cierra una alerta (If-Match opcional; notas; auditada antes/después). */
  async cerrarAlerta(
    id: string,
    input: { notas?: string | null } = {},
    version?: number,
  ): Promise<IotAlertaDto> {
    const d = alertaCerrarSchema.parse(input ?? {});
    return this.dbs.db.transaction(async (tx) => {
      const { alerta, equipoNombre } = await this.findAlerta(tx, id);
      verificarVersion(alerta.version, version);
      if (alerta.estado === 'cerrada') return alertaToDto(alerta, equipoNombre);
      const [row] = await tx
        .update(iotAlertas)
        .set({
          estado: 'cerrada',
          cerradaAt: new Date(),
          notasCierre: d.notas ?? null,
          version: alerta.version + 1,
        })
        .where(eq(iotAlertas.id, id))
        .returning();
      await this.audit.registrar(tx, {
        entityType: 'iot_alerta',
        entityId: id,
        action: 'update',
        oldData: { estado: alerta.estado, version: alerta.version },
        newData: {
          estado: row.estado,
          notasCierre: row.notasCierre,
          version: row.version,
        },
      });
      return alertaToDto(row, equipoNombre);
    });
  }

  /**
   * Revisa el maestro de equipos en busca de mantenimientos vencidos y abre
   * la alerta `mantenimiento_vencido` que falte (sin duplicar si ya hay una
   * abierta o reconocida para ese equipo). Se calcula al vuelo porque no
   * hay cron en este ERP; se invoca desde `GET /fleet-iot/alertas/revisar-vencimientos`.
   */
  async revisarVencimientos(): Promise<IotAlertaDto[]> {
    const companyId = this.dbs.getCompanyId();
    const hoy = hoyMadrid();
    const equiposActivos = await this.dbs.db
      .select()
      .from(equipos)
      .where(and(eq(equipos.companyId, companyId), isNull(equipos.deletedAt)));

    const creadas: IotAlertaDto[] = [];
    for (const equipo of equiposActivos) {
      const proxima = await this.proximaRevision(equipo.id);
      if (!isMantenimientoVencido(proxima, hoy)) continue;

      const [yaAbierta] = await this.dbs.db
        .select()
        .from(iotAlertas)
        .where(
          and(
            eq(iotAlertas.equipoId, equipo.id),
            eq(iotAlertas.tipo, 'mantenimiento_vencido'),
          ),
        )
        .orderBy(desc(iotAlertas.createdAt))
        .limit(1);
      if (yaAbierta && yaAbierta.estado !== 'cerrada') continue;

      const [row] = await this.dbs.db
        .insert(iotAlertas)
        .values({
          companyId,
          equipoId: equipo.id,
          tipo: 'mantenimiento_vencido',
          gravedad: 'grave',
          mensaje: `Revisión prevista para ${proxima}, sin registrar a día de hoy`,
        })
        .returning();
      creadas.push(alertaToDto(row, equipo.nombre));
    }
    return creadas;
  }

  /* ────────────────────── privados ────────────────────── */

  private async proximaRevision(equipoId: string): Promise<string | null> {
    const rows = await this.dbs.db
      .select({
        proximaRevisionFecha: mantenimientosEquipo.proximaRevisionFecha,
      })
      .from(mantenimientosEquipo)
      .where(
        and(
          eq(mantenimientosEquipo.equipoId, equipoId),
          isNull(mantenimientosEquipo.deletedAt),
        ),
      )
      .orderBy(asc(mantenimientosEquipo.proximaRevisionFecha));
    const proximas = rows
      .map((r) => r.proximaRevisionFecha)
      .filter((f): f is string => f !== null)
      .sort();
    return proximas[0] ?? null;
  }

  /** Alerta de la empresa bloqueada, de un equipo visible para el usuario. */
  private async findAlerta(
    tx: Tx,
    id: string,
  ): Promise<{ alerta: IotAlerta; equipoNombre: string }> {
    const companyId = this.dbs.getCompanyId();
    const [row] = await tx
      .select({ alerta: iotAlertas })
      .from(iotAlertas)
      .where(and(eq(iotAlertas.id, id), eq(iotAlertas.companyId, companyId)))
      .for('update');
    if (!row) throw errorEam('ALERT_NOT_FOUND', 'Alerta no encontrada');
    const e = await this.equiposEam.equipo(tx, row.alerta.equipoId);
    return { alerta: row.alerta, equipoNombre: e.nombre };
  }
}
