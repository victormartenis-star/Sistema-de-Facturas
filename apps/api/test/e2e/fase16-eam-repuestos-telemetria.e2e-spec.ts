import { INestApplication } from '@nestjs/common';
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
 * Fase 16: repuestos de almacén en órdenes de trabajo (FEFO, stock, período
 * cerrado, 6220 sin obra y sin duplicar coste), ingesta de telemetría con
 * plausibilidad trazable y tarifa interna sugerida desde el TCO (aplicarla
 * es una acción explícita); acceso por obra, versión, idempotencia y
 * auditoría.
 */
describe('Fase 16: EAM con almacén, telemetría y tarifa TCO (integración)', () => {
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
  const saldo = async (cuenta: string) => {
    const res = await api().get(`/contabilidad/mayor/${cuenta}`);
    if (res.status === 404) return 0;
    expect(res.status).toBe(200);
    return res.body.saldoFinal as number;
  };
  const orden = async (id: string) =>
    (await api().get(`/eam/ordenes/${id}`).expect(200)).body;
  const ficha = async (id: string) =>
    (await api().get(`/eam/equipos/${id}`).expect(200)).body;

  async function preparar() {
    const obra = await createProject(app, token);
    const grua = (
      await api().post('/equipos').send({ nombre: 'Grúa GT-50' }).expect(201)
    ).body;
    await api()
      .post(`/eam/equipos/${grua.id}/asignaciones`)
      .send({ projectId: obra.id, desde: '2026-10-01' })
      .expect(201);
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
          nombre: 'Filtro hidráulico',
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
          equipoId: grua.id,
          tipo: 'correctiva',
          projectId: obra.id,
          descripcion: 'Fuga hidráulica',
          fechaAviso: '2026-10-09',
        })
        .expect(201)
    ).body;
    return { obra, grua, cen, filtro, aceite, ot };
  }

  it('repuestos de almacén: FEFO, stock, 6220 sin obra, coste al cerrar, versión, idempotencia y período cerrado', async () => {
    const { obra, grua, cen, filtro, aceite, ot } = await preparar();
    const costeObraAntes = (
      await api().get(`/projects/${obra.id}/margenes`).expect(200)
    ).body.obra.costeReal;
    const r6220 = await saldo('6220');
    const r3000 = await saldo('3000');
    const consumir = (
      body: Record<string, unknown>,
      version?: number,
      clave = `rep-${u()}`,
    ) => {
      const req = api()
        .post(`/eam/ordenes/${ot.id}/repuestos`)
        .set('Idempotency-Key', clave);
      if (version !== undefined) req.set('If-Match', `"${version}"`);
      return req.send(body);
    };

    // Más de lo disponible: rechazado sin tocar nada.
    const sinStock = await consumir({
      almacenId: cen.id,
      fecha: '2026-10-10',
      lineas: [{ articuloId: filtro.id, cantidad: 6 }],
    });
    expect(sinStock.status).toBe(409);
    expect(sinStock.body.errorCode).toBe('INSUFFICIENT_STOCK');
    expect(sinStock.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(sinStock.headers['x-request-id']).toBeDefined();

    // FEFO: 3 filtros salen 2 de F-A (caduca antes) y 1 de F-B.
    const clave = `rep-${u()}`;
    const cuerpo = {
      almacenId: cen.id,
      fecha: '2026-10-10',
      lineas: [
        { articuloId: filtro.id, cantidad: 3 },
        { articuloId: aceite.id, cantidad: 12 },
      ],
      notas: 'Cambio de filtros y aceite',
    };
    const o1 = (await consumir(cuerpo, ot.version, clave).expect(200)).body;
    expect(
      (await consumir(cuerpo, ot.version, clave).expect(200)).body,
    ).toEqual(o1);
    expect(o1.version).toBe(ot.version + 1);
    expect(o1.costeRepuestosAlmacen).toBe(120);
    const fil = o1.repuestos.find(
      (r: { articuloId: string }) => r.articuloId === filtro.id,
    );
    expect(fil).toMatchObject({ cantidad: 3, valor: 90, almacenCodigo: 'CEN' });
    expect(fil.lotes).toEqual([
      { codigo: 'F-A', cantidad: 2 },
      { codigo: 'F-B', cantidad: 1 },
    ]);
    expect(fil.asientoId).toEqual(expect.any(String));
    // Versión obsoleta.
    const vieja = await consumir(cuerpo, ot.version);
    expect(vieja.status).toBe(409);
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Contabilidad: 6220 a existencias, sin obra; la obra no recibe coste.
    expect(await saldo('6220')).toBeCloseTo(r6220 + 120, 2);
    expect(await saldo('3000')).toBeCloseTo(r3000 - 120, 2);
    expect(
      (await api().get(`/projects/${obra.id}/margenes`).expect(200)).body.obra
        .costeReal,
    ).toBe(costeObraAntes);
    const existencias = (
      await api()
        .get(`/almacen/existencias?almacenId=${cen.id}&articuloId=${filtro.id}`)
        .expect(200)
    ).body[0];
    expect(existencias.cantidad).toBe(2);
    const movs = (
      await api()
        .get(`/almacen/movimientos?tipo=salida_mantenimiento`)
        .expect(200)
    ).body;
    const lista = Array.isArray(movs) ? movs : movs.items;
    expect(lista).toHaveLength(2);

    // No se cancela una orden con repuestos.
    const cancelar = await api()
      .post(`/eam/ordenes/${ot.id}/acciones`)
      .send({ accion: 'cancelar', fecha: '2026-10-10', motivo: 'Error' });
    expect(cancelar.status).toBe(409);
    expect(cancelar.body.errorCode).toBe('EAM_WO_HAS_PARTS');

    // Al cerrar, los repuestos del almacén entran una sola vez en el coste.
    const enCurso = (
      await api()
        .post(`/eam/ordenes/${ot.id}/acciones`)
        .send({ accion: 'iniciar', fecha: '2026-10-10' })
        .expect(200)
    ).body;
    const cerrada = (
      await api()
        .post(`/eam/ordenes/${ot.id}/acciones`)
        .set('If-Match', `"${enCurso.version}"`)
        .send({
          accion: 'cerrar',
          fecha: '2026-10-11',
          horasManoObra: 2,
          tarifaManoObra: 40,
          costeRepuestos: 15.5,
        })
        .expect(200)
    ).body;
    expect(cerrada).toMatchObject({
      estado: 'cerrada',
      costeManoObra: 80,
      costeRepuestos: 135.5,
      costeTotal: 215.5,
      costeRepuestosAlmacen: 120,
    });
    // Orden cerrada: ya no consume.
    const tarde = await consumir({
      almacenId: cen.id,
      fecha: '2026-10-12',
      lineas: [{ articuloId: aceite.id, cantidad: 1 }],
    });
    expect(tarde.status).toBe(409);
    expect(tarde.body.errorCode).toBe('EAM_WO_NOT_CONSUMABLE');
    // El coste de explotación lo cuenta una vez (orden cerrada).
    const ex = (
      await api()
        .get(
          `/eam/explotacion?desde=2026-10-01&hasta=2026-10-31&equipoId=${grua.id}`,
        )
        .expect(200)
    ).body;
    expect(ex.equipos[0].coste.mantenimiento).toBe(215.5);

    // Período cerrado: el consumo se rechaza entero.
    const ot2 = (
      await api()
        .post('/eam/ordenes')
        .send({
          equipoId: grua.id,
          tipo: 'correctiva',
          descripcion: 'Otra avería',
          fechaAviso: '2026-09-15',
        })
        .expect(201)
    ).body;
    await api().post('/contabilidad/periodos/2026/9/cerrar').expect(200);
    const cerradoPeriodo = await api()
      .post(`/eam/ordenes/${ot2.id}/repuestos`)
      .send({
        almacenId: cen.id,
        fecha: '2026-09-20',
        lineas: [{ articuloId: aceite.id, cantidad: 1 }],
      });
    expect(cerradoPeriodo.status).toBe(409);
    expect(cerradoPeriodo.body.errorCode).toBe('FISCAL_PERIOD_CLOSED');
    expect((await orden(ot2.id)).repuestos).toEqual([]);

    // Permisos: el jefe de obra ve la orden pero no consume; el lector tampoco.
    const jefe = await createObraUser(app, token, [obra.id]);
    expect(
      (
        await authed(app, jefe.tokens.accessToken)
          .get(`/eam/ordenes/${ot.id}`)
          .expect(200)
      ).body.repuestos,
    ).toHaveLength(2);
    await authed(app, jefe.tokens.accessToken)
      .post(`/eam/ordenes/${ot2.id}/repuestos`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-20',
        lineas: [{ articuloId: aceite.id, cantidad: 1 }],
      })
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('telemetría: plausibilidad 24 h × (días + 1), rechazos trazables, duplicados y acceso por obra', async () => {
    const { obra, grua } = await preparar();
    await api()
      .post(`/eam/equipos/${grua.id}/lecturas`)
      .send({ tipo: 'horas', fecha: '2026-10-01', valor: 1000 })
      .expect(201);
    const g = await ficha(grua.id);
    const ingesta = (
      lecturas: unknown[],
      version?: number,
      clave = `tel-${u()}`,
    ) => {
      const req = api()
        .post(`/eam/equipos/${grua.id}/telemetria`)
        .set('Idempotency-Key', clave);
      if (version !== undefined) req.set('If-Match', `"${version}"`);
      return req.send({ fuente: 'CAN-bus GT50', lecturas });
    };
    const clave = `tel-${u()}`;
    const lote = [
      // 48 h en 2 días naturales (1 y 2): límite exacto, aceptada.
      { tipo: 'horas', fecha: '2026-10-02', valor: 1048, referencia: 'm-1' },
      // 49 h en 2 días: imposible.
      { tipo: 'horas', fecha: '2026-10-03', valor: 1121, referencia: 'm-2' },
      // Regresiva frente a 1048.
      { tipo: 'horas', fecha: '2026-10-04', valor: 1040, referencia: 'm-3' },
      { tipo: 'horas', fecha: '2026-10-05', valor: 1080, referencia: 'm-4' },
      { tipo: 'km', fecha: '2026-10-05', valor: 350 },
    ];
    const r = (await ingesta(lote, g.version, clave).expect(200)).body;
    expect(r).toMatchObject({
      aceptadas: 3,
      rechazadas: 2,
      duplicadas: 0,
      contadorHoras: 1080,
      contadorKm: 350,
    });
    expect(
      r.lineas.map((l: { resultado: string; codigo: string | null }) => [
        l.resultado,
        l.codigo,
      ]),
    ).toEqual([
      ['aceptada', null],
      ['rechazada', 'EAM_COUNTER_IMPLAUSIBLE'],
      ['rechazada', 'EAM_COUNTER_BACKWARDS'],
      ['aceptada', null],
      ['aceptada', null],
    ]);
    // Reintento con la misma clave: misma respuesta.
    expect((await ingesta(lote, g.version, clave).expect(200)).body).toEqual(r);
    // Versión obsoleta.
    expect((await ingesta(lote, g.version)).body.errorCode).toBe(
      'VERSION_CONFLICT',
    );
    // El mismo lote otra vez (otra clave, sin If-Match): duplicadas/rechazadas, sin mover el contador.
    const otra = (await ingesta(lote).expect(200)).body;
    expect(otra.aceptadas).toBe(0);
    expect(otra.duplicadas).toBe(3);
    expect((await ficha(grua.id)).contadorHoras).toBe(1080);

    // Historia: las aceptadas entran con origen telemetría; el registro guarda todo.
    const historia = (
      await api().get(`/eam/equipos/${grua.id}/lecturas`).expect(200)
    ).body;
    expect(
      historia.filter((h: { origen: string }) => h.origen === 'telemetria'),
    ).toHaveLength(3);
    const registro = (
      await api().get(`/eam/equipos/${grua.id}/telemetria`).expect(200)
    ).body;
    expect(registro).toHaveLength(10);
    const implausible = registro.find(
      (x: { codigo: string | null }) => x.codigo === 'EAM_COUNTER_IMPLAUSIBLE',
    );
    expect(implausible).toMatchObject({
      resultado: 'rechazada',
      fuente: 'CAN-bus GT50',
      referencia: 'm-2',
      lecturaId: null,
    });
    expect(implausible.motivo).toContain('máximo 48.00');

    // Validación RFC 7807 y permisos por obra.
    const malo = await api()
      .post(`/eam/equipos/${grua.id}/telemetria`)
      .send({ fuente: 'X', lecturas: [] });
    expect(malo.status).toBe(400);
    expect(malo.headers['content-type']).toContain('application/problem+json');
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .post(`/eam/equipos/${grua.id}/telemetria`)
      .send({
        fuente: 'App obra',
        lecturas: [{ tipo: 'horas', fecha: '2026-10-06', valor: 1090 }],
      })
      .expect(200);
    const ajeno = await createObraUser(app, token, []);
    await authed(app, ajeno.tokens.accessToken)
      .post(`/eam/equipos/${grua.id}/telemetria`)
      .send({
        fuente: 'App obra',
        lecturas: [{ tipo: 'horas', fecha: '2026-10-07', valor: 1095 }],
      })
      .expect(404);
    const lector = await createUserWithRole(app, token, 'lector');
    await authed(app, lector.accessToken)
      .post(`/eam/equipos/${grua.id}/telemetria`)
      .send({
        fuente: 'X',
        lecturas: [{ tipo: 'horas', fecha: '2026-10-07', valor: 1095 }],
      })
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });

  it('tarifa interna: sugerida desde el TCO, sin aplicarse sola; aplicar es explícito con If-Match', async () => {
    const { obra, grua, cen, aceite, ot } = await preparar();
    // 40 h de partes a 35 €/h = 1.400 imputados a obra.
    for (const [fecha, horas] of [
      ['2026-10-05', 16],
      ['2026-10-06', 24],
    ] as const) {
      await api()
        .post('/partes-diarios/maquinaria')
        .send({
          projectId: obra.id,
          machineName: 'Grúa',
          equipoId: grua.id,
          workDate: fecha,
          hoursUsed: horas,
          hourlyRate: 35,
        })
        .expect(201);
    }
    // Mantenimiento: 10 l de aceite (25 €) + 175 de mano de obra = 200.
    await api()
      .post(`/eam/ordenes/${ot.id}/repuestos`)
      .send({
        almacenId: cen.id,
        fecha: '2026-10-10',
        lineas: [{ articuloId: aceite.id, cantidad: 10 }],
      })
      .expect(200);
    await api()
      .post(`/eam/ordenes/${ot.id}/acciones`)
      .send({ accion: 'iniciar', fecha: '2026-10-10' })
      .expect(200);
    await api()
      .post(`/eam/ordenes/${ot.id}/acciones`)
      .send({
        accion: 'cerrar',
        fecha: '2026-10-11',
        horasManoObra: 5,
        tarifaManoObra: 35,
      })
      .expect(200);

    const url = (margen = 0) =>
      `/eam/equipos/${grua.id}/tarifa-sugerida?desde=2026-10-01&hasta=2026-10-31&margenPct=${margen}`;
    const s0 = (await api().get(url(10)).expect(200)).body;
    expect(s0).toMatchObject({
      amortizacion: 0,
      mantenimiento: 200,
      costeTotal: 200,
      horasTrabajadas: 40,
      costeHora: 5,
      tarifaSugerida: 5.5,
      tarifaMediaPartes: 35,
      tarifaVigente: null,
      diferencia: null,
      motivo: null,
    });
    // Consultar no cambia la tarifa del equipo.
    expect((await ficha(grua.id)).tarifaInternaHora).toBeNull();

    // Aplicar: If-Match obligatorio, versión vigente y motivo.
    const g = await ficha(grua.id);
    const sinVersion = await api()
      .post(`/eam/equipos/${grua.id}/tarifa`)
      .send({ tarifaHora: 5.5, desde: '2026-11-01', motivo: 'TCO octubre' });
    expect(sinVersion.status).toBe(428);
    const futura = await api()
      .post(`/eam/equipos/${grua.id}/tarifa`)
      .set('If-Match', `"${g.version}"`)
      .send({ tarifaHora: 5.5, desde: '2999-01-01', motivo: 'TCO' });
    expect(futura.body.errorCode).toBe('EAM_RATE_INVALID');
    const aplicada = (
      await api()
        .post(`/eam/equipos/${grua.id}/tarifa`)
        .set('If-Match', `"${g.version}"`)
        .set('Idempotency-Key', `tar-${u()}`)
        .send({ tarifaHora: 5.5, desde: '2026-11-01', motivo: 'TCO octubre' })
        .expect(200)
    ).body;
    expect(aplicada).toMatchObject({
      tarifaInternaHora: 5.5,
      tarifaInternaDesde: '2026-11-01',
      version: g.version + 1,
    });
    const s1 = (await api().get(url(0)).expect(200)).body;
    expect(s1).toMatchObject({
      tarifaSugerida: 5,
      tarifaVigente: 5.5,
      diferencia: -0.5,
      coberturaPct: 110,
      tarifaVigenteDesde: '2026-11-01',
    });
    const vieja = await api()
      .post(`/eam/equipos/${grua.id}/tarifa`)
      .set('If-Match', `"${g.version}"`)
      .send({ tarifaHora: 6, desde: '2026-11-01', motivo: 'Otra' });
    expect(vieja.body.errorCode).toBe('VERSION_CONFLICT');

    // Sin horas en el periodo: sin tarifa.
    expect(
      (
        await api()
          .get(
            `/eam/equipos/${grua.id}/tarifa-sugerida?desde=2026-08-01&hasta=2026-08-31`,
          )
          .expect(200)
      ).body,
    ).toMatchObject({ tarifaSugerida: null, motivo: 'SIN_HORAS' });

    // Permisos: el jefe de obra no ve costes de la máquina; administración no fija tarifas.
    const jefe = await createObraUser(app, token, [obra.id]);
    await authed(app, jefe.tokens.accessToken).get(url()).expect(403);
    const adm = await createUserWithRole(app, token, 'administracion');
    await authed(app, adm.accessToken).get(url()).expect(200);
    await authed(app, adm.accessToken)
      .post(`/eam/equipos/${grua.id}/tarifa`)
      .set('If-Match', `"${aplicada.version}"`)
      .send({ tarifaHora: 9, desde: '2026-11-01', motivo: 'No permitido' })
      .expect(403);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);
  });
});
