import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { getDb } from '@erp/db';

/**
 * `audit_log` está particionada por mes desde la Fase 16 (ver
 * `packages/db/drizzle/0027_audit_log_partition.sql`) sin `pg_partman` —
 * no disponible en este entorno (comprobado con
 * `SELECT * FROM pg_available_extensions`) — así que el alta de
 * particiones futuras la hace este cron, no una extensión externa.
 *
 * Corre a diario con un margen de `MONTHS_AHEAD` meses por delante: mucho
 * más frecuente de lo estrictamente necesario, pero cada pasada es barata
 * (un `to_regclass` por mes en rango, como mucho un `CREATE TABLE` si
 * falta alguna) y evita depender de que alguien lo dispare a mano antes de
 * fin de mes. `ensurePartitions()` es idempotente: repetirla no falla ni
 * duplica nada.
 */
@Injectable()
export class AuditPartitionService {
  private readonly logger = new Logger(AuditPartitionService.name);
  private static readonly MONTHS_AHEAD = 2;

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async handleCron(): Promise<void> {
    const created = await this.ensurePartitions();
    if (created.length > 0) {
      this.logger.log(
        `Particiones de audit_log creadas: ${created.join(', ')}.`,
      );
    }
  }

  /**
   * Crea las particiones mensuales de `audit_log` que falten desde el mes
   * actual hasta `MONTHS_AHEAD` meses vista y pone el trigger que impide
   * TRUNCATE en cualquier partición que no lo tenga. Todo en una transacción:
   * un corte a medias no deja una partición sin proteger. Devuelve los nombres
   * de las que ha tenido que crear (vacío si ya estaban todas).
   */
  async ensurePartitions(): Promise<string[]> {
    const now = new Date();
    return getDb().transaction(async (tx) => {
      // Dos instancias de la API a la vez: la segunda espera y no crea nada.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('audit_log_particiones'))`,
      );
      const created: string[] = [];
      for (let i = 0; i <= AuditPartitionService.MONTHS_AHEAD; i++) {
        const monthStart = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1),
        );
        const monthEnd = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i + 1, 1),
        );
        const startIso = monthStart.toISOString().slice(0, 10);
        const endIso = monthEnd.toISOString().slice(0, 10);
        const partitionName = `audit_log_${startIso.slice(0, 4)}_${startIso.slice(5, 7)}`;

        const existsResult = await tx.execute(
          sql`select to_regclass(${`public.${partitionName}`}) is not null as exists`,
        );
        const exists = Boolean(
          (existsResult.rows[0] as { exists: boolean }).exists,
        );
        if (exists) continue;

        // Nombre y fechas generados por esta función, nunca por el usuario:
        // sql.raw() es seguro aquí porque no hay entrada externa que alcance
        // esta ruta (cron interno, sin parámetros).
        await tx.execute(
          sql.raw(
            `create table "${partitionName}" partition of audit_log for values from ('${startIso}') to ('${endIso}')`,
          ),
        );
        created.push(partitionName);
      }

      // Los triggers de fila se clonan solos desde el padre; los de sentencia
      // (TRUNCATE) no: hay que crearlo en cada partición, nueva o antigua.
      const sinProteger = await tx.execute(sql`
        select format('%I.%I', n.nspname, c.relname) as tabla, c.relname as nombre
        from pg_inherits i
        join pg_class c on c.oid = i.inhrelid
        join pg_namespace n on n.oid = c.relnamespace
        where i.inhparent = 'public.audit_log'::regclass
          and not exists (select 1 from pg_trigger t
            where t.tgrelid = c.oid and t.tgname = 'audit_log_bt_truncate')
        order by c.relname`);
      for (const p of sinProteger.rows as { tabla: string; nombre: string }[]) {
        await tx.execute(
          sql.raw(
            `create trigger audit_log_bt_truncate before truncate on ${p.tabla} for each statement execute function audit_bloquear_truncate()`,
          ),
        );
        if (!created.includes(p.nombre))
          this.logger.warn(
            `La partición ${p.nombre} no impedía TRUNCATE: trigger repuesto.`,
          );
      }
      return created;
    });
  }
}
