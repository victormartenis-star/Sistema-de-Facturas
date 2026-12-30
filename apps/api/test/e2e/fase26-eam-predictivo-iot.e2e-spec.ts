import { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 26: telemetría IoT conectada al maestro EAM (plausibilidad de horas,
 * km y ciclos, deduplicación por referencia, alertas auditadas con
 * If-Match), preventivo automático por contador o calendario sin duplicar
 * órdenes vivas (también en concurrencia), repuestos reservados, consumidos y
 * devueltos (lotes, 6220, sin coste a obra) y costes operativos en el TCO y
 * la tarifa sugerida; acceso por obra, RFC 7807 y cadena de auditoría.
 */
describe('Fase 26: EAM predictivo, IoT y preventivo automático (integración)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    token = (await registerUser(app)).accessToken;
  });

  const api = () => authed(app, token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const ficha = async (id: string) =>
    (await api().get(`/eam/equipos/${id}`).expect(200)).body;
  const orden = async (id: string) =>
    (await api().get(`/eam/ordenes/${id}`).expect(200)).body;
  const saldo = async (cuenta: string) => {
    const res = await api().get(`/contabilidad/mayor/${cuenta}`);
    if (res.status === 404) return 0;
    expect(res.status).toBe(200);
    return res.body.saldoFinal as number;
  };

  async function equipoEnObra(nombre = 'Excavadora EX-20') {
    const obra = await createProject(app, token);
    const eq = (await api().post('/equipos').send({ nombre }).expect(201)).body;
    await api()
      .post(`/eam/equipos/${eq.id}/asignaciones`)
      .send({ projectId: obra.id, desde: '2026-09-01' })
      .expect(201);
    return { obra, eq };
  }

  it('IoT: contadores con plausibilidad, ciclos, reenvío idempotente, anomalía y alertas con If-Match', async () => {
    const { obra, eq } = await equipoEnObra();
    await api()
      .post(`/eam/equipos/${eq.id}/lecturas`)
      .send({ tipo: 'horas', fecha: '2026-10-01', valor: 100 })
      .expect(201);
    const iot = (body: Record<string, unknown>, clave = `iot-${u()}`) =>
      api()
        .post('/fleet-iot/telemetria')
        .set('Idempotency-Key', clave)
        .send({ equipoId: eq.id, ...body });

    // 80 h en 3 días naturales (límite 72 h): rechazada; ciclos iniciales aceptados.
    const r1 = (
      await iot({
        capturadoEn: '2026-10-03T09:00:00Z',
        horasUso: 180,
        ciclos: 40,
        referencia: 'msg-1',
      }).expect(201)
    ).body;
    expect(r1.duplicada).toBe(false);
    expect(r1.lectura.contadores).toMatchObject({
      aceptadas: 1,
      rechazadas: 1,
    });
    const rechazo = r1.lectura.contadores.lineas.find(
      (l: { tipo: string }) => l.tipo === 'horas',
    );
    expect(rechazo).toMatchObject({
      resultado: 'rechazada',
      codigo: 'EAM_COUNTER_IMPLAUSIBLE',
    });
    // La lectura implausible avisa como anomalía de telemetría.
    expect(r1.alertas.map((a: { tipo: string }) => a.tipo)).toContain(
      'anomalia_telemetria',
    );
    let f = await ficha(eq.id);
    expect(f).toMatchObject({ contadorHoras: 100, contadorCiclos: 40 });

    // Plausible: 60 h en 3 días y 500 ciclos; el contador se actualiza.
    const r2 = (
      await iot({
        capturadoEn: '2026-10-03T10:00:00Z',
        horasUso: 160,
        ciclos: 540,
        referencia: 'msg-2',
        temperaturaMotor: 80,
      }).expect(201)
    ).body;
    expect(r2.lectura.contadores).toMatchObject({
      aceptadas: 2,
      rechazadas: 0,
    });
    f = await ficha(eq.id);
    expect(f).toMatchObject({ contadorHoras: 160, contadorCiclos: 540 });

    // Reenvío del mismo mensaje (otra clave): misma lectura, sin mover nada.
    const r3 = (
      await iot({
        capturadoEn: '2026-10-03T10:00:00Z',
        horasUso: 160,
        ciclos: 540,
        referencia: 'msg-2',
      }).expect(201)
    ).body;
    expect(r3.duplicada).toBe(true);
    expect(r3.lectura.id).toBe(r2.lectura.id);
    expect((await ficha(eq.id)).version).toBe(f.version);
    // Misma Idempotency-Key: misma respuesta.
    const clave = `iot-${u()}`;
    const a = (
      await iot(
        { capturadoEn: '2026-10-04T08:00:00Z', kmRecorridos: 12 },
        clave,
      ).expect(201)
    ).body;
    expect(
      (
        await iot(
          { capturadoEn: '2026-10-04T08:00:00Z', kmRecorridos: 12 },
          clave,
        ).expect(201)
      ).body,
    ).toEqual(a);
    expect((await ficha(eq.id)).contadorKm).toBe(12);

    // Lectura futura: RFC 7807.
    const futura = await iot({
      capturadoEn: '2999-01-01T00:00:00Z',
      horasUso: 170,
    });
    expect(futura.status).toBe(422);
    expect(futura.body.errorCode).toBe('IOT_READING_FUTURE');
    expect(futura.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(futura.headers['x-request-id']).toBeDefined();

    // Registro EAM: la fuente IoT queda trazada.
    const registro = (
      await api().get(`/eam/equipos/${eq.id}/telemetria`).expect(200)
    ).body;
    expect(
      registro.filter((x: { fuente: string }) => x.fuente === 'fleet-iot'),
    ).toHaveLength(5);
    const lecturas = (
      await api().get(`/fleet-iot/equipos/${eq.id}/telemetria`).expect(200)
    ).body;
    expect(lecturas).toHaveLength(3);
    expect(lecturas[0].referencia).toBeNull();

    // Alertas: reconocer con If-Match y cerrar con notas, auditado.
    const alerta = r1.alertas[0];
    const vieja = await api()
      .patch(`/fleet-iot/alertas/${alerta.id}/reconocer`)
      .set('If-Match', `"${alerta.version + 5}"`);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');
    const rec = (
      await api()
        .patch(`/fleet-iot/alertas/${alerta.id}/reconocer`)
        .set('If-Match', `"${alerta.version}"`)
        .expect(200)
    ).body;
    expect(rec).toMatchObject({ estado: 'reconocida', version: 2 });
    expect(rec.reconocidaAt).toEqual(expect.any(String));
    const cer = (
      await api()
        .patch(`/fleet-iot/alertas/${alerta.id}/cerrar`)
        .set('If-Match', `"${rec.version}"`)
        .send({ notas: 'Contador revisado' })
        .expect(200)
    ).body;
    expect(cer).toMatchObject({
      estado: 'cerrada',
      notasCierre: 'Contador revisado',
      version: 3,
    });
    const audit = (
      await api()
        .get(`/audit?entityType=iot_alerta&entityId=${alerta.id}`)
        .expect(200)
    ).body;
    const filas = Array.isArray(audit) ? audit : audit.items;
    expect(filas.length).toBeGreaterThanOrEqual(3);

    // Acceso por obra: el jefe de la obra ingiere y ve; uno ajeno no.
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .post('/fleet-iot/telemetria')
      .send({
        equipoId: eq.id,
        capturadoEn: '2026-10-05T08:00:00Z',
        horasUso: 170,
        projectId: obra.id,
      })
      .expect(201);
    expect(
      (
        await authed(app, jefe.tokens.accessToken)
          .get('/fleet-iot/alertas')
          .expect(200)
      ).body.length,
    ).toBeGreaterThan(0);
    const otraObra = await createProject(app, token);
    const ajeno = await createObraUser(app, token, [otraObra.id]);
    const sinAcceso = await authed(app, ajeno.tokens.accessToken)
      .post('/fleet-iot/telemetria')
      .send({ equipoId: eq.id, horasUso: 171 });
    expect(sinAcceso.status).toBe(404);
    expect(sinAcceso.body.errorCode).toBe('EAM_EQUIPMENT_NOT_FOUND');
    expect(
      (
        await authed(app, ajeno.tokens.accessToken)
          .get('/fleet-iot/alertas')
          .expect(200)
      ).body,
    ).toEqual([]);
    // Obra no accesible en la lectura.
    const obraAjena = await authed(app, jefe.tokens.accessToken)
      .post('/fleet-iot/telemetria')
      .send({ equipoId: eq.id, horasUso: 171, projectId: otraObra.id });
    expect(obraAjena.status).toBe(403);
    expect(obraAjena.body.errorCode).toBe('PROJECT_ACCESS_DENIED');

    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('preventivo automático: por contador tras la lectura IoT, sin duplicar orden viva; por calendario con evaluación idempotente y concurrente', async () => {
    const { eq } = await equipoEnObra('Dumper D-7');
    await api()
      .post(`/eam/equipos/${eq.id}/lecturas`)
      .send({ tipo: 'horas', fecha: '2026-10-01', valor: 100 })
      .expect(201);
    const plan = (
      await api()
        .post(`/eam/equipos/${eq.id}/planes`)
        .send({
          nombre: 'Revisión 500 h',
          intervaloHoras: 500,
          avisoHoras: 25,
          ultimaHoras: 0,
          generacionAutomatica: true,
        })
        .expect(201)
    ).body;
    expect(plan).toMatchObject({
      estado: 'al_dia',
      generacionAutomatica: true,
      ordenAbiertaId: null,
    });

    // 480 h: entra en aviso (faltan 20 ≤ 25) → orden automática.
    const r = (
      await api()
        .post('/fleet-iot/telemetria')
        .send({
          equipoId: eq.id,
          capturadoEn: '2026-10-20T08:00:00Z',
          horasUso: 480,
          referencia: 'd7-1',
        })
        .expect(201)
    ).body;
    expect(r.lectura.contadores.ordenesGeneradas).toHaveLength(1);
    const otId = r.lectura.contadores.ordenesGeneradas[0];
    const ot = await orden(otId);
    expect(ot).toMatchObject({
      origen: 'automatica',
      planId: plan.id,
      tipo: 'preventiva',
      prioridad: 'media',
      estado: 'abierta',
    });
    expect(ot.disparo).toMatchObject({
      estado: 'proximo',
      criterio: 'horas',
      evento: 'iot',
      contadores: { horas: 480 },
    });

    // Sigue subiendo y vence: no se duplica la orden viva.
    const t2 = (
      await api()
        .post(`/eam/equipos/${eq.id}/telemetria`)
        .send({
          fuente: 'CAN',
          lecturas: [{ tipo: 'horas', fecha: '2026-10-21', valor: 505 }],
        })
        .expect(200)
    ).body;
    expect(t2.ordenesGeneradas).toEqual([]);
    const vivas = (
      await api().get(`/eam/ordenes?equipoId=${eq.id}`).expect(200)
    ).body;
    expect(vivas).toHaveLength(1);
    const ev = (
      await api()
        .post('/eam/preventivo/evaluar')
        .send({ equipoId: eq.id })
        .expect(200)
    ).body;
    expect(ev).toMatchObject({ evaluados: 1, generadas: 0 });
    expect(ev.lineas[0]).toMatchObject({
      motivo: 'ORDEN_VIVA',
      ordenId: otId,
      estado: 'vencido',
    });

    // Cerrar la orden (avisada hoy) resetea el plan con el contador vigente.
    const hoy = hoyMadrid();
    await api()
      .post(`/eam/ordenes/${otId}/acciones`)
      .send({ accion: 'iniciar', fecha: hoy })
      .expect(200);
    await api()
      .post(`/eam/ordenes/${otId}/acciones`)
      .send({ accion: 'cerrar', fecha: hoy, lecturaCiclos: 10 })
      .expect(200);
    const planes = (await api().get(`/eam/equipos/${eq.id}/planes`).expect(200))
      .body;
    expect(planes[0]).toMatchObject({
      estado: 'al_dia',
      ultimaHoras: 505,
      ultimaCiclos: 10,
      ordenAbiertaId: null,
    });

    // Calendario, plan no automático: la evaluación simulada no crea nada.
    const cal = (
      await api()
        .post(`/eam/equipos/${eq.id}/planes`)
        .send({
          nombre: 'ITV anual',
          tipo: 'itv',
          periodicidadDias: 30,
          ultimaFecha: '2026-08-01',
        })
        .expect(201)
    ).body;
    expect(cal.estado).toBe('vencido');
    const sim = (
      await api()
        .post('/eam/preventivo/evaluar')
        .send({ soloAutomaticos: false, simular: true })
        .expect(200)
    ).body;
    const lineaCal = sim.lineas.find(
      (l: { planId: string }) => l.planId === cal.id,
    );
    expect(lineaCal).toMatchObject({ motivo: 'GENERAR', ordenId: null });
    expect(sim.simulacion).toBe(true);
    expect(
      (await api().get(`/eam/ordenes?equipoId=${eq.id}&tipo=itv`).expect(200))
        .body,
    ).toHaveLength(0);
    // Solo automáticos (por defecto): el de calendario manual no se toca.
    const soloAuto = (
      await api().post('/eam/preventivo/evaluar').send({}).expect(200)
    ).body;
    expect(soloAuto.generadas).toBe(0);

    // Concurrencia: dos evaluaciones a la vez generan una sola orden.
    const [x, y] = await Promise.all([
      api()
        .post('/eam/preventivo/evaluar')
        .set('Idempotency-Key', `ev-${u()}`)
        .send({ soloAutomaticos: false }),
      api()
        .post('/eam/preventivo/evaluar')
        .set('Idempotency-Key', `ev-${u()}`)
        .send({ soloAutomaticos: false }),
    ]);
    expect(x.status).toBe(200);
    expect(y.status).toBe(200);
    expect(x.body.generadas + y.body.generadas).toBe(1);
    const itv = (
      await api().get(`/eam/ordenes?equipoId=${eq.id}&tipo=itv`).expect(200)
    ).body;
    expect(itv).toHaveLength(1);
    // Plan no automático generado por la evaluación: origen «plan».
    expect(itv[0]).toMatchObject({ origen: 'plan', prioridad: 'alta' });

    // Fecha futura: RFC 7807; el jefe de obra no evalúa.
    const fut = await api()
      .post('/eam/preventivo/evaluar')
      .send({ fecha: '2999-01-01' });
    expect(fut.status).toBe(422);
    expect(fut.body.errorCode).toBe('EAM_WO_DATES_INVALID');
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post('/eam/preventivo/evaluar')
      .send({})
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('repuestos: reserva, consumo que la libera, devolución con lotes al coste consumido y TCO con combustible y seguro sin doble cargo', async () => {
    const { obra, eq } = await equipoEnObra('Grúa GT-60');
    const cen = (
      await api()
        .post('/almacen/almacenes')
        .send({ codigo: 'CEN', nombre: 'Central', tipo: 'central' })
        .expect(201)
    ).body;
    const filtro = (
      await api()
        .post('/almacen/articulos')
        .send({
          codigo: 'FIL',
          nombre: 'Filtro',
          unidad: 'ud',
          seguimiento: 'lote',
        })
        .expect(201)
    ).body;
    const aceite = (
      await api()
        .post('/almacen/articulos')
        .send({ codigo: 'ACE', nombre: 'Aceite', unidad: 'l' })
        .expect(201)
    ).body;
    await api()
      .post('/almacen/entradas')
      .send({
        almacenId: cen.id,
        fecha: '2026-10-02',
        lineas: [
          {
            articuloId: filtro.id,
            cantidad: 5,
            costeUnitario: 30,
            lotes: [
              { codigo: 'F-B', cantidad: 3, caducidad: '2028-01-31' },
              { codigo: 'F-A', cantidad: 2, caducidad: '2027-06-30' },
            ],
          },
          { articuloId: aceite.id, cantidad: 100, costeUnitario: 2.5 },
        ],
      })
      .expect(201);
    const ot = (
      await api()
        .post('/eam/ordenes')
        .send({
          equipoId: eq.id,
          tipo: 'correctiva',
          projectId: obra.id,
          descripcion: 'Cambio de filtros',
          fechaAviso: '2026-10-09',
        })
        .expect(201)
    ).body;
    const costeObraAntes = (
      await api().get(`/projects/${obra.id}/margenes`).expect(200)
    ).body.obra.costeReal;
    const existencia = async (articuloId: string) =>
      (
        await api()
          .get(
            `/almacen/existencias?almacenId=${cen.id}&articuloId=${articuloId}`,
          )
          .expect(200)
      ).body[0];

    // Reserva: 4 filtros y 10 l de aceite (If-Match + Idempotency-Key).
    const clave = `res-${u()}`;
    const cuerpo = {
      almacenId: cen.id,
      lineas: [
        { articuloId: filtro.id, cantidad: 4 },
        { articuloId: aceite.id, cantidad: 10 },
      ],
    };
    const o1 = (
      await api()
        .post(`/eam/ordenes/${ot.id}/reservas`)
        .set('If-Match', `"${ot.version}"`)
        .set('Idempotency-Key', clave)
        .send(cuerpo)
        .expect(200)
    ).body;
    expect(
      (
        await api()
          .post(`/eam/ordenes/${ot.id}/reservas`)
          .set('If-Match', `"${ot.version}"`)
          .set('Idempotency-Key', clave)
          .send(cuerpo)
          .expect(200)
      ).body,
    ).toEqual(o1);
    expect(o1.reservas).toHaveLength(2);
    expect((await existencia(filtro.id)).reservada).toBe(4);
    // Más de lo libre: 409 sin tocar nada.
    const excede = await api()
      .post(`/eam/ordenes/${ot.id}/reservas`)
      .send({
        almacenId: cen.id,
        lineas: [{ articuloId: filtro.id, cantidad: 2 }],
      });
    expect(excede.status).toBe(409);
    expect(excede.body.errorCode).toBe('INSUFFICIENT_STOCK');
    // Versión obsoleta.
    const vieja = await api()
      .post(`/eam/ordenes/${ot.id}/reservas`)
      .set('If-Match', `"${ot.version}"`)
      .send({
        almacenId: cen.id,
        lineas: [{ articuloId: aceite.id, cantidad: 1 }],
      });
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Consumir 3 filtros (FEFO) suelta 3 de la reserva: quedan 1 reservado.
    const r6220 = await saldo('6220');
    const o2 = (
      await api()
        .post(`/eam/ordenes/${ot.id}/repuestos`)
        .send({
          almacenId: cen.id,
          fecha: '2026-10-10',
          lineas: [{ articuloId: filtro.id, cantidad: 3 }],
        })
        .expect(200)
    ).body;
    const resFil = o2.reservas.find(
      (r: { articuloId: string }) => r.articuloId === filtro.id,
    );
    expect(resFil).toMatchObject({ cantidad: 4, consumida: 3, pendiente: 1 });
    expect((await existencia(filtro.id)).reservada).toBe(1);
    expect(await saldo('6220')).toBeCloseTo(r6220 + 90, 2);

    // Devolver 1 filtro: al coste consumido (30), con lote consumido; revierte 6220.
    const dev = (
      await api()
        .post(`/eam/ordenes/${ot.id}/repuestos/devolucion`)
        .set('If-Match', `"${o2.version}"`)
        .set('Idempotency-Key', `dev-${u()}`)
        .send({
          almacenId: cen.id,
          fecha: '2026-10-11',
          lineas: [{ articuloId: filtro.id, cantidad: 1 }],
        })
        .expect(200)
    ).body;
    const devuelto = dev.repuestos.find(
      (r: { tipo: string }) => r.tipo === 'devolucion',
    );
    expect(devuelto).toMatchObject({ cantidad: -1, valor: -30 });
    expect(devuelto.lotes).toHaveLength(1);
    expect(['F-A', 'F-B']).toContain(devuelto.lotes[0].codigo);
    expect(dev.costeRepuestosAlmacen).toBe(60);
    expect(await saldo('6220')).toBeCloseTo(r6220 + 60, 2);
    expect((await existencia(filtro.id)).cantidad).toBe(3);
    // No se devuelve más de lo consumido neto.
    const demasiado = await api()
      .post(`/eam/ordenes/${ot.id}/repuestos/devolucion`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-11',
        lineas: [{ articuloId: filtro.id, cantidad: 3 }],
      });
    expect(demasiado.status).toBe(422);
    expect(demasiado.body.errorCode).toBe('EAM_PARTS_RETURN_EXCEEDS');
    const movs = (
      await api()
        .get('/almacen/movimientos?tipo=devolucion_mantenimiento')
        .expect(200)
    ).body;
    expect((Array.isArray(movs) ? movs : movs.items).length).toBe(1);

    // Cerrar: el coste neto (60) entra una vez y la reserva pendiente se libera.
    await api()
      .post(`/eam/ordenes/${ot.id}/acciones`)
      .send({ accion: 'iniciar', fecha: '2026-10-11' })
      .expect(200);
    const cerrada = (
      await api()
        .post(`/eam/ordenes/${ot.id}/acciones`)
        .send({ accion: 'cerrar', fecha: '2026-10-12' })
        .expect(200)
    ).body;
    expect(cerrada).toMatchObject({ costeRepuestos: 60, costeTotal: 60 });
    expect(
      cerrada.reservas.every((r: { pendiente: number }) => r.pendiente === 0),
    ).toBe(true);
    expect((await existencia(filtro.id)).reservada).toBe(0);
    expect((await existencia(aceite.id)).reservada).toBe(0);
    // Cerrada: ya no se devuelve.
    const tarde = await api()
      .post(`/eam/ordenes/${ot.id}/repuestos/devolucion`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-12',
        lineas: [{ articuloId: filtro.id, cantidad: 1 }],
      });
    expect(tarde.body.errorCode).toBe('EAM_WO_NOT_CONSUMABLE');

    // Orden con todo devuelto: sí se puede cancelar.
    const ot2 = (
      await api()
        .post('/eam/ordenes')
        .send({
          equipoId: eq.id,
          tipo: 'correctiva',
          descripcion: 'Aviso por error',
          fechaAviso: '2026-10-13',
        })
        .expect(201)
    ).body;
    await api()
      .post(`/eam/ordenes/${ot2.id}/repuestos`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-13',
        lineas: [{ articuloId: aceite.id, cantidad: 2 }],
      })
      .expect(200);
    await api()
      .post(`/eam/ordenes/${ot2.id}/repuestos/devolucion`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-13',
        lineas: [{ articuloId: aceite.id, cantidad: 2 }],
      })
      .expect(200);
    await api()
      .post(`/eam/ordenes/${ot2.id}/acciones`)
      .send({ accion: 'cancelar', fecha: '2026-10-13', motivo: 'Duplicado' })
      .expect(200);

    // Costes operativos: combustible y seguro anual prorrateado.
    const comb = (
      await api()
        .post(`/eam/equipos/${eq.id}/costes-operativos`)
        .set('Idempotency-Key', `co-${u()}`)
        .send({
          tipo: 'combustible',
          fecha: '2026-10-15',
          importe: 150.4,
          litros: 100,
          projectId: obra.id,
        })
        .expect(201)
    ).body;
    expect(comb).toMatchObject({
      precioLitro: 1.5,
      anulado: false,
      version: 1,
    });
    await api()
      .post(`/eam/equipos/${eq.id}/costes-operativos`)
      .send({
        tipo: 'seguro',
        fecha: '2026-01-01',
        desde: '2026-01-01',
        hasta: '2026-12-31',
        importe: 365,
      })
      .expect(201);
    const sinCobertura = await api()
      .post(`/eam/equipos/${eq.id}/costes-operativos`)
      .send({ tipo: 'seguro', fecha: '2026-10-01', importe: 10 });
    expect(sinCobertura.status).toBe(400);
    const facturaAjena = await api()
      .post(`/eam/equipos/${eq.id}/costes-operativos`)
      .send({
        tipo: 'otro',
        fecha: '2026-10-01',
        importe: 10,
        invoiceId: '00000000-0000-4000-8000-000000000099',
      });
    expect(facturaAjena.status).toBe(422);
    expect(facturaAjena.body.errorCode).toBe('EAM_COST_INVOICE_INVALID');

    const ex = (
      await api()
        .get(
          `/eam/explotacion?desde=2026-10-01&hasta=2026-10-31&equipoId=${eq.id}`,
        )
        .expect(200)
    ).body;
    expect(ex.equipos[0].coste).toMatchObject({
      mantenimiento: 60,
      combustible: 150.4,
      seguro: 31,
      otros: 0,
      total: 241.4,
    });
    expect(ex.totales.combustible).toBe(150.4);
    const tarifa = (
      await api()
        .get(
          `/eam/equipos/${eq.id}/tarifa-sugerida?desde=2026-10-01&hasta=2026-10-31`,
        )
        .expect(200)
    ).body;
    expect(tarifa).toMatchObject({
      combustible: 150.4,
      seguro: 31,
      costeTotal: 241.4,
      motivo: 'SIN_HORAS',
    });
    // Sin doble cargo: ni repuestos ni operativos llegan al coste real de la obra.
    expect(
      (await api().get(`/projects/${obra.id}/margenes`).expect(200)).body.obra
        .costeReal,
    ).toBe(costeObraAntes);

    // Anular con If-Match: deja de contar.
    const viejaCo = await api()
      .post(`/eam/costes-operativos/${comb.id}/anular`)
      .set('If-Match', '"7"')
      .send({ motivo: 'Ticket duplicado' });
    expect(viejaCo.body.errorCode).toBe('VERSION_CONFLICT');
    await api()
      .post(`/eam/costes-operativos/${comb.id}/anular`)
      .set('If-Match', `"${comb.version}"`)
      .send({ motivo: 'Ticket duplicado' })
      .expect(200);
    const ex2 = (
      await api()
        .get(
          `/eam/explotacion?desde=2026-10-01&hasta=2026-10-31&equipoId=${eq.id}`,
        )
        .expect(200)
    ).body;
    expect(ex2.equipos[0].coste.combustible).toBe(0);

    // Permisos: el jefe de obra no reserva, no devuelve ni ve costes operativos.
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .post(`/eam/ordenes/${ot2.id}/reservas`)
      .send(cuerpo)
      .expect(403);
    await authed(app, jefe.tokens.accessToken)
      .get(`/eam/equipos/${eq.id}/costes-operativos`)
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});
