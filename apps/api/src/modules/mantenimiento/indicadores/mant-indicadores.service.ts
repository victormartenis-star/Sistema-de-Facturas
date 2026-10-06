import { Injectable } from '@nestjs/common';
import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  notInArray,
} from 'drizzle-orm';
import {
  contacts,
  mantContratos,
  mantCuotas,
  mantEdificios,
  mantOrdenesTrabajo,
  mantOtLineas,
  trabajadores,
} from '@erp/db';
import {
  MantCuadroMandoDto,
  MantCuadroMandoQuery,
  MantRendimientoTecnicoDto,
  computeConcentracion,
  computeCostePorM2,
  computeMargen,
  computeNps,
  computeSlaCumplido,
  contarAvisosRepetidos,
  evaluarCriteriosFase,
  mantCuadroMandoQuerySchema,
  round2,
  trimestreDe,
  trimestresRentablesSeguidos,
} from '@erp/shared';
import { DbService } from '../../../db/db.service';
import { toNum } from '../mant-common';

/**
 * Cuadro de mando de la división. Lee de los otros cuatro módulos y no
 * escribe nada: ingresos = cuotas emitidas (no anuladas) por fecha de
 * emisión; costes = partes de trabajo de las OT por fecha del parte.
 * El coste de avisos en garantía de obra se separa: lo soporta la
 * constructora, y meterlo en el margen de los contratos lo falsearía.
 */
@Injectable()
export class MantIndicadoresService {
  constructor(private readonly dbs: DbService) {}

  async cuadroMando(query: MantCuadroMandoQuery): Promise<MantCuadroMandoDto> {
    const { desde, hasta } = mantCuadroMandoQuerySchema.parse(query);
    const companyId = this.dbs.getCompanyId();
    const db = this.dbs.db;

    const edificios = await db
      .select()
      .from(mantEdificios)
      .where(
        and(
          eq(mantEdificios.companyId, companyId),
          isNull(mantEdificios.deletedAt),
        ),
      );
    const edificioPorId = new Map(edificios.map((e) => [e.id, e]));

    const contratos = await db
      .select({ contrato: mantContratos, clienteNombre: contacts.legalName })
      .from(mantContratos)
      .leftJoin(contacts, eq(mantContratos.clienteContactId, contacts.id))
      .where(eq(mantContratos.companyId, companyId));
    const contratoPorId = new Map(contratos.map((c) => [c.contrato.id, c]));

    // Ingresos del periodo.
    const cuotas = await db
      .select()
      .from(mantCuotas)
      .where(
        and(
          eq(mantCuotas.companyId, companyId),
          ne(mantCuotas.estado, 'anulada'),
          gte(mantCuotas.fechaEmision, desde),
          lte(mantCuotas.fechaEmision, hasta),
        ),
      );

    // Costes del periodo (partes de trabajo).
    const lineas = await db
      .select({
        linea: mantOtLineas,
        edificioId: mantOrdenesTrabajo.edificioId,
        contratoId: mantOrdenesTrabajo.contratoId,
        cobertura: mantOrdenesTrabajo.cobertura,
        trabajadorNombre: trabajadores.nombre,
      })
      .from(mantOtLineas)
      .innerJoin(
        mantOrdenesTrabajo,
        eq(mantOtLineas.ordenId, mantOrdenesTrabajo.id),
      )
      .leftJoin(trabajadores, eq(mantOtLineas.trabajadorId, trabajadores.id))
      .where(
        and(
          eq(mantOtLineas.companyId, companyId),
          isNull(mantOrdenesTrabajo.deletedAt),
          gte(mantOtLineas.fecha, desde),
          lte(mantOtLineas.fecha, hasta),
        ),
      );

    // Avisos recibidos en el periodo.
    const ordenes = await db
      .select()
      .from(mantOrdenesTrabajo)
      .where(
        and(
          eq(mantOrdenesTrabajo.companyId, companyId),
          isNull(mantOrdenesTrabajo.deletedAt),
          gte(mantOrdenesTrabajo.fechaAviso, new Date(`${desde}T00:00:00Z`)),
          lte(mantOrdenesTrabajo.fechaAviso, new Date(`${hasta}T23:59:59Z`)),
        ),
      );
    const [{ abiertas }] = await db
      .select({ abiertas: count() })
      .from(mantOrdenesTrabajo)
      .where(
        and(
          eq(mantOrdenesTrabajo.companyId, companyId),
          isNull(mantOrdenesTrabajo.deletedAt),
          notInArray(mantOrdenesTrabajo.estado, ['cerrada', 'cancelada']),
        ),
      );

    // Cobros pendientes: foto actual, no limitada al periodo.
    const pendientes = await db
      .select({ total: mantCuotas.total, estado: mantCuotas.estado })
      .from(mantCuotas)
      .where(
        and(
          eq(mantCuotas.companyId, companyId),
          inArray(mantCuotas.estado, ['emitida', 'impagada']),
        ),
      );

    /* ── agregados ── */

    const ingresosContrato = new Map<string, number>();
    for (const c of cuotas)
      ingresosContrato.set(
        c.contratoId,
        (ingresosContrato.get(c.contratoId) ?? 0) + Number(c.total),
      );

    const costesContrato = new Map<string, number>();
    const horasContrato = new Map<string, number>();
    const costesEdificio = new Map<string, number>();
    const tecnicos = new Map<
      string,
      MantRendimientoTecnicoDto & { ots: Set<string> }
    >();
    let costeGarantiaObra = 0;
    let costesTotales = 0;
    for (const l of lineas) {
      const importe = Number(l.linea.cantidad) * Number(l.linea.costeUnitario);
      costesTotales += importe;
      costesEdificio.set(
        l.edificioId,
        (costesEdificio.get(l.edificioId) ?? 0) + importe,
      );
      if (l.cobertura === 'garantia_obra') costeGarantiaObra += importe;
      else if (l.contratoId) {
        costesContrato.set(
          l.contratoId,
          (costesContrato.get(l.contratoId) ?? 0) + importe,
        );
        if (l.linea.tipo === 'mano_obra')
          horasContrato.set(
            l.contratoId,
            (horasContrato.get(l.contratoId) ?? 0) + Number(l.linea.cantidad),
          );
      }
      if (l.linea.tipo === 'mano_obra' && l.linea.trabajadorId) {
        const t = tecnicos.get(l.linea.trabajadorId) ?? {
          trabajadorId: l.linea.trabajadorId,
          nombre: l.trabajadorNombre ?? '',
          horas: 0,
          coste: 0,
          numOrdenes: 0,
          ots: new Set<string>(),
        };
        t.horas += Number(l.linea.cantidad);
        t.coste += importe;
        t.ots.add(l.linea.ordenId);
        tecnicos.set(l.linea.trabajadorId, t);
      }
    }

    const ingresos = round2(cuotas.reduce((s, c) => s + Number(c.total), 0));
    const costes = round2(costesTotales);

    const contratoIds = new Set([
      ...ingresosContrato.keys(),
      ...costesContrato.keys(),
    ]);
    const porContrato = [...contratoIds]
      .filter((id) => contratoPorId.has(id))
      .map((id) => {
        const { contrato, clienteNombre } = contratoPorId.get(id)!;
        const ing = round2(ingresosContrato.get(id) ?? 0);
        const cos = round2(costesContrato.get(id) ?? 0);
        return {
          contratoId: id,
          codigo: contrato.codigo,
          edificioNombre: edificioPorId.get(contrato.edificioId)?.nombre ?? '',
          clienteNombre,
          ingresos: ing,
          costes: cos,
          ...computeMargen(ing, cos),
          horasConsumidas: round2(horasContrato.get(id) ?? 0),
          numOrdenes: ordenes.filter((o) => o.contratoId === id).length,
        };
      })
      .sort((a, b) => a.codigo.localeCompare(b.codigo));

    const ingresosEdificio = new Map<string, number>();
    for (const c of cuotas) {
      const contrato = contratoPorId.get(c.contratoId)?.contrato;
      if (contrato)
        ingresosEdificio.set(
          contrato.edificioId,
          (ingresosEdificio.get(contrato.edificioId) ?? 0) + Number(c.total),
        );
    }
    const porEdificio = edificios
      .map((e) => {
        const ing = round2(ingresosEdificio.get(e.id) ?? 0);
        const cos = round2(costesEdificio.get(e.id) ?? 0);
        const superficieM2 = toNum(e.superficieM2);
        return {
          edificioId: e.id,
          nombre: e.nombre,
          origen: e.origen,
          superficieM2,
          ingresos: ing,
          costes: cos,
          margen: round2(ing - cos),
          costePorM2: computeCostePorM2(cos, superficieM2),
          numOrdenes: ordenes.filter((o) => o.edificioId === e.id).length,
        };
      })
      .filter((e) => e.ingresos > 0 || e.costes > 0 || e.numOrdenes > 0)
      .sort((a, b) => a.nombre.localeCompare(b.nombre));

    const porTecnico = [...tecnicos.values()]
      .map(({ ots, ...t }) => ({
        ...t,
        horas: round2(t.horas),
        coste: round2(t.coste),
        numOrdenes: ots.size,
      }))
      .sort((a, b) => b.horas - a.horas);

    // Trimestres: ingresos y costes del periodo agrupados.
    const trimestresMap = new Map<
      string,
      { ingresos: number; costes: number }
    >();
    const sumar = (t: string, campo: 'ingresos' | 'costes', v: number) => {
      const q = trimestresMap.get(t) ?? { ingresos: 0, costes: 0 };
      q[campo] += v;
      trimestresMap.set(t, q);
    };
    for (const c of cuotas)
      sumar(trimestreDe(c.fechaEmision), 'ingresos', Number(c.total));
    for (const l of lineas)
      sumar(
        trimestreDe(l.linea.fecha),
        'costes',
        Number(l.linea.cantidad) * Number(l.linea.costeUnitario),
      );
    const trimestres = [...trimestresMap.entries()]
      .map(([trimestre, q]) => ({
        trimestre,
        ingresos: round2(q.ingresos),
        costes: round2(q.costes),
        margen: round2(q.ingresos - q.costes),
      }))
      .sort((a, b) => a.trimestre.localeCompare(b.trimestre));

    // Operativa: SLA, respuesta, repetidos, NPS.
    const ahora = new Date();
    const slas = ordenes
      .map((o) => computeSlaCumplido(o.fechaLimiteSla, o.fechaInicio, ahora))
      .filter((s): s is boolean => s !== null);
    const respuestas = ordenes
      .filter((o) => o.fechaInicio && o.prioridad !== 'programada')
      .map(
        (o) => (o.fechaInicio!.getTime() - o.fechaAviso.getTime()) / 3_600_000,
      );
    const nps = computeNps(
      ordenes.map((o) => o.satisfaccion).filter((s): s is number => s !== null),
    );
    const avisosRepetidos = contarAvisosRepetidos(
      ordenes
        .filter((o) => o.tipo === 'correctivo')
        .map((o) => ({
          id: o.id,
          edificioId: o.edificioId,
          instalacionId: o.instalacionId,
          fecha: o.fechaAviso.toISOString().slice(0, 10),
        })),
    );

    // Cartera: concentración por cliente y peso de los externos.
    const concentracion = computeConcentracion(
      cuotas.map((c) => {
        const contrato = contratoPorId.get(c.contratoId)?.contrato;
        const edificio = contrato
          ? edificioPorId.get(contrato.edificioId)
          : undefined;
        return {
          clienteId:
            contrato?.clienteContactId ?? edificio?.clienteContactId ?? null,
          origen: edificio?.origen ?? 'obra_propia',
          importe: Number(c.total),
        };
      }),
    );
    let concentracionClienteNombre: string | null = null;
    if (concentracion.clienteId) {
      const [c] = await db
        .select({ legalName: contacts.legalName })
        .from(contacts)
        .where(eq(contacts.id, concentracion.clienteId))
        .limit(1);
      concentracionClienteNombre = c?.legalName ?? null;
    } else if (concentracion.maxPct !== null) {
      concentracionClienteNombre = 'Sin cliente asignado';
    }

    const margenTotal = computeMargen(ingresos, costes);
    return {
      desde,
      hasta,
      resumen: {
        ingresos,
        costes,
        ...margenTotal,
        costeGarantiaObra: round2(costeGarantiaObra),
        numOrdenes: ordenes.length,
        ordenesAbiertas: Number(abiertas),
        slaCumplidoPct:
          slas.length > 0
            ? Math.round((slas.filter(Boolean).length / slas.length) * 1000) /
              10
            : null,
        tiempoMedioRespuestaHoras:
          respuestas.length > 0
            ? round2(respuestas.reduce((s, h) => s + h, 0) / respuestas.length)
            : null,
        avisosRepetidos,
        nps,
        cobrosPendientes: round2(
          pendientes.reduce((s, p) => s + Number(p.total), 0),
        ),
        impagados: round2(
          pendientes
            .filter((p) => p.estado === 'impagada')
            .reduce((s, p) => s + Number(p.total), 0),
        ),
        concentracionMaxPct: concentracion.maxPct,
        concentracionClienteNombre,
        pctIngresosExternos: concentracion.pctExternos,
      },
      porContrato,
      porEdificio,
      porTecnico,
      trimestres,
      criteriosFase: evaluarCriteriosFase({
        clientesPiloto: edificios.filter(
          (e) =>
            e.estadoComercial === 'piloto' || e.estadoComercial === 'cliente',
        ).length,
        margenesContrato: porContrato
          .map((c) => c.margenPct)
          .filter((m): m is number => m !== null),
        nps,
        trimestresRentables: trimestresRentablesSeguidos(trimestres),
        concentracionMaxPct: concentracion.maxPct,
        pctIngresosExternos: concentracion.pctExternos,
      }),
    };
  }
}
