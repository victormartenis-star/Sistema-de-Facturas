import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { companies } from '@erp/db';
import { hoyMadrid } from '@erp/shared';
import {
  USUARIO_SISTEMA,
  runWithRequestContext,
} from '../common/request-context';
import { DbService } from '../db/db.service';
import { RiesgoClientesService } from './riesgo-clientes.service';

/**
 * Reclamación escalonada automática: cada día laborable a las 07:00 emite,
 * para cada empresa, las cartas que tocan con el último tipo de demora usado
 * en una reclamación manual (sin ninguna, la empresa se omite). No repite un
 * día ya ejecutado. Un fallo de una empresa no detiene al resto.
 */
@Injectable()
export class ReclamacionesSchedulerService {
  private readonly logger = new Logger(ReclamacionesSchedulerService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly riesgo: RiesgoClientesService,
  ) {}

  /** `fecha` solo para reprocesos y pruebas deterministas. */
  @Cron('0 0 7 * * 1-5')
  async handleCron(fecha = hoyMadrid()): Promise<void> {
    const empresas = await this.dbs.db
      .select({ id: companies.id })
      .from(companies);
    let cartas = 0;
    for (const e of empresas) {
      try {
        const r = await runWithRequestContext(
          { userId: USUARIO_SISTEMA, companyId: e.id, role: 'admin' },
          () => this.riesgo.ejecutarAutomatica(fecha),
        );
        if ('ejecucion' in r && r.ejecucion) cartas += r.ejecucion.cartas;
      } catch (err) {
        this.logger.error(
          `Reclamación automática fallida en la empresa ${e.id}: ${String(err)}`,
        );
      }
    }
    this.logger.log(
      `Reclamación automática ${fecha}: ${empresas.length} empresa(s), ${cartas} carta(s).`,
    );
  }
}
