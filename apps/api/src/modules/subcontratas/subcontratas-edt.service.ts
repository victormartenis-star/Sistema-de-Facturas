import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  certificacionesSubcontrata as certs,
  contratosSubcontrata as contratos,
  imputacionesEdtSubcontrata as imputaciones,
  lineasBasePlanificacion as bases,
  medicionesSubcontrata as mediciones,
  medicionesSubcontrataLineas as lineas,
  projectPhases as actividades,
  revisionesEdtSubcontrata as revisiones,
  type CertificacionSubcontrata,
  type ContratoSubcontrata,
  type Tx,
} from '@erp/db';
import {
  agruparAvanceEdt,
  cantidadesHistoricasEdt,
  CERT_SUBCONTRATA_VIGENTES,
  cuadrarCertificacionEdt,
  obraEdtParamsSchema,
  repartirMedicionEdt,
  sumCents,
  superaTopeEdt,
  toCents,
  topesActividadesEdt,
  unidadesMedicion,
  unidadesMedicionTexto,
  type AsignarEdtSubcontrataInput,
  type AvanceEdtSubcontrataDto,
  type ExpedienteEdtSubcontrataDto,
} from '@erp/shared';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { exigirObraAccesible } from '../../common/acceso-obra';
import { incrementarVersion } from '../../common/version';
import { DbService } from '../../db/db.service';
import {
  columnasImputacion,
  imputacionesVigentesEdt,
} from './subcontratas-edt.repo';
import { SubcontratasMedicionService } from './subcontratas-medicion.service';

type Imputacion = Pick<
  typeof imputaciones.$inferSelect,
  keyof typeof columnasImputacion
>;
type Catalogo = Awaited<ReturnType<SubcontratasMedicionService['catalogo']>>;

function invalida(code: string, message: string): never {
  throw new UnprocessableEntityException({ code, message });
}

function acumular(mapa: Map<string, bigint>, id: string, importe: bigint) {
  mapa.set(id, (mapa.get(id) ?? 0n) + importe);
}

@Injectable()
export class SubcontratasEdtService {
  constructor(
    private readonly dbs: DbService,
    private readonly medicion: SubcontratasMedicionService,
  ) {}

  async expediente(
    tx: Tx,
    c: ContratoSubcontrata,
    cert: CertificacionSubcontrata,
  ) {
    const medida = await this.medicion.fila(tx, c.companyId, cert.id);
    const [revision] = await tx
      .select()
      .from(revisiones)
      .where(
        and(
          eq(revisiones.companyId, c.companyId),
          eq(revisiones.obraId, c.proyectoId),
          eq(revisiones.certId, cert.id),
        ),
      )
      .orderBy(desc(revisiones.version))
      .limit(1);
    const filas = revision
      ? await tx
          .select(columnasImputacion)
          .from(imputaciones)
          .where(
            and(
              eq(imputaciones.companyId, c.companyId),
              eq(imputaciones.certId, cert.id),
              eq(imputaciones.version, revision.version),
            ),
          )
          .orderBy(asc(imputaciones.orden))
      : [];
    const pendiente = cuadrarCertificacionEdt(
      toCents(cert.importePeriodo),
      medida?.obraCentimos ?? null,
      sumCents(filas.map((fila) => fila.importeCentimos)),
    ).pendiente;
    const dto: ExpedienteEdtSubcontrataDto = {
      certId: cert.id,
      obraId: c.proyectoId,
      version: cert.version,
      revision: revision?.version ?? null,
      tipo: medida ? 'medicion' : 'historica',
      lineaBaseId: revision?.lineaBaseId ?? null,
      asignaciones: filas.map((fila) => ({
        ...fila,
        cantidad:
          fila.cantidad === null ? null : unidadesMedicionTexto(fila.cantidad),
        importeCentimos: fila.importeCentimos.toString(),
      })),
      pendienteCentimos: pendiente.toString(),
    };
    return { dto, filas };
  }

  async asignar(
    tx: Tx,
    c: ContratoSubcontrata,
    cert: CertificacionSubcontrata,
    data: AsignarEdtSubcontrataInput,
  ) {
    const { dto: anterior, filas: previas } = await this.expediente(
      tx,
      c,
      cert,
    );
    if (
      data.tipo !== anterior.tipo ||
      (data.tipo === 'medicion'
        ? cert.status !== 'borrador'
        : !CERT_SUBCONTRATA_VIGENTES.includes(cert.status))
    ) {
      throw new ConflictException({
        code: 'SUB_EDT_STATE_INVALID',
        message:
          'Imputa las mediciones en borrador y los certificados históricos vigentes',
      });
    }
    const lineaBaseId = data.lineaBaseId ?? null;
    if (lineaBaseId) {
      const [base] = await tx
        .select({ id: bases.id })
        .from(bases)
        .where(
          and(
            eq(bases.companyId, c.companyId),
            eq(bases.obraId, c.proyectoId),
            eq(bases.id, lineaBaseId),
            eq(bases.status, 'aprobada'),
          ),
        );
      if (!base)
        throw new NotFoundException({
          code: 'SUB_EDT_BASELINE_NOT_FOUND',
          message: 'Línea base aprobada no encontrada en la obra',
        });
    }
    const catalogo = await this.medicion.catalogo(tx, c);
    const vigentes = await imputacionesVigentesEdt(
      tx,
      c.companyId,
      c.proyectoId,
    );
    const filas =
      data.tipo === 'medicion'
        ? await this.repartirMedicion(tx, cert, data.asignaciones)
        : await this.prepararHistorico(
            tx,
            cert,
            data.asignaciones,
            catalogo,
            previas,
            vigentes,
          );
    await this.validarCapacidad(tx, c, cert.id, filas, catalogo, vigentes);
    const [actual] = await tx
      .update(certs)
      .set({ version: incrementarVersion(certs), updatedAt: new Date() })
      .where(
        and(
          eq(certs.companyId, c.companyId),
          eq(certs.id, cert.id),
          eq(certs.version, cert.version),
        ),
      )
      .returning();
    await tx.insert(revisiones).values({
      companyId: c.companyId,
      obraId: c.proyectoId,
      certId: cert.id,
      version: actual.version,
      lineaBaseId,
    });
    if (filas.length)
      await tx.insert(imputaciones).values(
        filas.map((fila, orden) => ({
          ...fila,
          companyId: c.companyId,
          certId: cert.id,
          version: actual.version,
          orden,
        })),
      );
    return { anterior, expediente: (await this.expediente(tx, c, actual)).dto };
  }

  async validarAprobacion(
    tx: Tx,
    c: ContratoSubcontrata,
    cert: CertificacionSubcontrata,
  ) {
    const { filas } = await this.expediente(tx, c, cert);
    if (!filas.length) return;
    await this.validarCapacidad(
      tx,
      c,
      cert.id,
      filas,
      await this.medicion.catalogo(tx, c),
      await imputacionesVigentesEdt(tx, c.companyId, c.proyectoId),
    );
  }

  private async repartirMedicion(
    tx: Tx,
    cert: CertificacionSubcontrata,
    asignaciones: Extract<
      AsignarEdtSubcontrataInput,
      { tipo: 'medicion' }
    >['asignaciones'],
  ): Promise<Imputacion[]> {
    if (!asignaciones.length) return [];
    const grupos = new Map<string, typeof asignaciones>();
    for (const a of asignaciones) {
      const grupo = grupos.get(a.lineaMedicionId) ?? [];
      if (grupo.some((otra) => otra.actividadId === a.actividadId)) {
        throw new BadRequestException({
          code: 'SUB_EDT_DUPLICATE_ACTIVITY',
          message: 'La actividad está repetida en la línea de medición',
        });
      }
      grupo.push(a);
      grupos.set(a.lineaMedicionId, grupo);
    }
    const fuentes = await tx
      .select()
      .from(lineas)
      .where(
        and(
          eq(lineas.companyId, cert.companyId),
          eq(lineas.certId, cert.id),
          inArray(lineas.id, [...grupos.keys()]),
        ),
      );
    if (fuentes.length !== grupos.size)
      throw new NotFoundException({
        code: 'SUB_EDT_MEASUREMENT_LINE_NOT_FOUND',
        message: 'Línea de medición no encontrada en el certificado',
      });
    return fuentes.flatMap((fuente) => {
      const grupo = grupos
        .get(fuente.id)!
        .sort((a, b) => a.actividadId.localeCompare(b.actividadId));
      const cantidades = grupo.map((a) => unidadesMedicion(a.cantidad));
      const reparto = repartirMedicionEdt(
        fuente.cantidadPeriodo,
        fuente.periodoCentimos,
        cantidades,
      );
      if (!reparto)
        invalida(
          'SUB_EDT_MEASUREMENT_QUANTITY',
          'Las asignaciones de una línea deben sumar su cantidad certificada en el periodo',
        );
      return grupo.map(({ actividadId }, i) => ({
        actividadId,
        lineaMedicionId: fuente.id,
        partidaId: null,
        unidad: fuente.unidad,
        cantidad: cantidades[i],
        importeCentimos: reparto[i],
      }));
    });
  }

  private async prepararHistorico(
    tx: Tx,
    cert: CertificacionSubcontrata,
    asignaciones: Extract<
      AsignarEdtSubcontrataInput,
      { tipo: 'historica' }
    >['asignaciones'],
    catalogo: Catalogo,
    previas: Imputacion[],
    vigentes: Awaited<ReturnType<typeof imputacionesVigentesEdt>>,
  ): Promise<Imputacion[]> {
    const partidas = new Map(
      catalogo
        .filter((o) => o.origen === 'presupuesto')
        .map((o) => [o.origenId, o]),
    );
    const filas = asignaciones.map((a) => {
      const partida = 'partidaId' in a ? partidas.get(a.partidaId) : undefined;
      if ('partidaId' in a && (!partida || partida.phaseId !== a.actividadId)) {
        invalida(
          'SUB_EDT_HISTORICAL_SOURCE',
          'La cantidad inicial requiere una partida activa de la actividad',
        );
      }
      return {
        actividadId: a.actividadId,
        lineaMedicionId: null,
        partidaId: partida?.origenId ?? null,
        unidad: partida?.unidad ?? null,
        cantidad: 'cantidad' in a ? unidadesMedicion(a.cantidad) : null,
        importeCentimos: BigInt(a.importeCentimos),
      };
    });
    if (
      sumCents(filas.map((a) => a.importeCentimos)) >
      toCents(cert.importePeriodo)
    ) {
      invalida(
        'SUB_EDT_HISTORICAL_AMOUNT',
        'El importe histórico imputado supera el certificado de ese periodo',
      );
    }
    const antes = cantidadesHistoricasEdt(previas);
    const nuevas = cantidadesHistoricasEdt(filas);
    const modificadas = [
      ...new Set([...antes.keys(), ...nuevas.keys()]),
    ].filter((id) => (antes.get(id) ?? 0n) !== (nuevas.get(id) ?? 0n));
    if (!modificadas.length) return filas;
    const usos = await tx
      .select({
        origenId: lineas.origenId,
        contratoId: certs.contratoId,
        status: certs.status,
        cantidad: lineas.cantidadPeriodo,
      })
      .from(lineas)
      .innerJoin(
        certs,
        and(eq(certs.id, lineas.certId), eq(certs.companyId, cert.companyId)),
      )
      .where(
        and(
          eq(lineas.companyId, cert.companyId),
          inArray(lineas.origenId, modificadas),
          isNull(certs.deletedAt),
          ne(certs.status, 'anulada'),
        ),
      );
    if (usos.some((uso) => uso.contratoId === cert.contratoId)) {
      throw new ConflictException({
        code: 'SUB_EDT_HISTORICAL_QUANTITY_LOCKED',
        message: 'La cantidad inicial ya se usa en mediciones del contrato',
      });
    }
    const consumo = cantidadesHistoricasEdt(
      vigentes.filter((fila) => fila.certId !== cert.id),
    );
    for (const uso of usos)
      if (CERT_SUBCONTRATA_VIGENTES.includes(uso.status))
        acumular(consumo, uso.origenId, uso.cantidad);
    for (const id of modificadas) {
      const nueva = nuevas.get(id) ?? 0n;
      const partida = partidas.get(id);
      if (
        nueva > 0n &&
        (!partida ||
          superaTopeEdt(
            consumo.get(id) ?? 0n,
            nueva,
            unidadesMedicion(partida.cantidad),
          ))
      ) {
        invalida(
          'SUB_EDT_HISTORICAL_QUANTITY',
          'Las unidades históricas superan las disponibles en el presupuesto vigente',
        );
      }
    }
    return filas;
  }

  private async validarCapacidad(
    tx: Tx,
    c: ContratoSubcontrata,
    certId: string,
    filas: Imputacion[],
    catalogo: Catalogo,
    vigentes: Awaited<ReturnType<typeof imputacionesVigentesEdt>>,
  ) {
    const destinos = [...new Set(filas.map((fila) => fila.actividadId))];
    if (!destinos.length) return;
    const accesibles = await tx
      .select({ id: actividades.id })
      .from(actividades)
      .where(
        and(
          eq(actividades.companyId, c.companyId),
          eq(actividades.projectId, c.proyectoId),
          inArray(actividades.id, destinos),
          isNull(actividades.deletedAt),
        ),
      )
      .orderBy(actividades.id)
      .for('share');
    if (accesibles.length !== destinos.length)
      throw new NotFoundException({
        code: 'SUB_EDT_ACTIVITY_NOT_FOUND',
        message: 'Actividad no encontrada en la obra',
      });
    const topes = topesActividadesEdt(
      catalogo.map((fuente) => ({
        id: fuente.origenId,
        actividadId: fuente.phaseId,
        cantidad: unidadesMedicion(fuente.cantidad),
        precio: unidadesMedicion(fuente.precioUnitario),
        cambio: fuente.cambioId
          ? { id: fuente.cambioId, aprobado: toCents(fuente.aprobado ?? '0') }
          : null,
      })),
    );
    const consumo = new Map<string, bigint>();
    const propuesto = new Map<string, bigint>();
    for (const fila of vigentes)
      if (fila.certId !== certId)
        acumular(consumo, fila.actividadId, fila.importeCentimos);
    for (const fila of filas)
      acumular(propuesto, fila.actividadId, fila.importeCentimos);
    for (const [actividad, importe] of propuesto) {
      if (
        superaTopeEdt(
          consumo.get(actividad) ?? 0n,
          importe,
          topes.get(actividad) ?? 0n,
        )
      ) {
        invalida(
          'SUB_EDT_ACTIVITY_BUDGET',
          'El valor imputado supera el presupuesto vigente de la actividad',
        );
      }
    }
  }

  async avance(id: string): Promise<AvanceEdtSubcontrataDto> {
    const { obraId } = obraEdtParamsSchema.parse({ obraId: id });
    const companyId = this.dbs.getCompanyId();
    return this.dbs.db.transaction(
      async (tx) => {
        await exigirObraAccesible(this.dbs, obraId, { tx });
        const vigentes = await imputacionesVigentesEdt(tx, companyId, obraId);
        const agrupadas = new Map<string, Imputacion[]>();
        for (const fila of vigentes) {
          const grupo = agrupadas.get(fila.certId) ?? [];
          grupo.push(fila);
          agrupadas.set(fila.certId, grupo);
        }
        const mes = sql<string>`to_char(${certs.periodoHasta}, 'YYYY-MM')`;
        const certificados = await tx
          .select({
            id: certs.id,
            mes,
            coste: certs.importePeriodo,
            medida: mediciones.obraCentimos,
          })
          .from(certs)
          .innerJoin(
            contratos,
            and(
              eq(contratos.id, certs.contratoId),
              eq(contratos.companyId, companyId),
              eq(contratos.proyectoId, obraId),
            ),
          )
          .leftJoin(
            mediciones,
            and(
              eq(mediciones.certId, certs.id),
              eq(mediciones.companyId, companyId),
              eq(mediciones.projectId, obraId),
            ),
          )
          .where(
            and(
              eq(certs.companyId, companyId),
              isNull(certs.deletedAt),
              inArray(certs.status, [...CERT_SUBCONTRATA_VIGENTES]),
            ),
          )
          .orderBy(asc(certs.periodoHasta), asc(certs.id));
        const meses = agruparAvanceEdt(
          certificados.map((fila) => ({
            mes: fila.mes,
            costeCertificado: toCents(fila.coste),
            obraMedida: fila.medida,
            asignaciones: agrupadas.get(fila.id) ?? [],
          })),
        );
        return {
          obraId,
          meses: [...meses].map(([mes, t]) => ({
            mes,
            costeCertificadoCentimos: t.coste.toString(),
            obraMedidaCentimos: t.medida.toString(),
            historicoCentimos: t.historico.toString(),
            ajusteAcopiosCentimos: t.acopios.toString(),
            obraMedidaSinImputarCentimos: t.pendienteMedida.toString(),
            historicoSinImputarCentimos: t.pendienteHistorico.toString(),
            actividades: [...t.actividades]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([actividadId, a]) => ({
                actividadId,
                medidaCentimos: a.medida.toString(),
                historicaCentimos: a.historica.toString(),
                unidades: [...a.unidades]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([unidad, u]) => ({
                    unidad,
                    medida: unidadesMedicionTexto(u.medida),
                    historica: unidadesMedicionTexto(u.historica),
                  })),
              })),
          })),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
}
