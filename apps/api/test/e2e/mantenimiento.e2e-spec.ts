import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

describe('Mantenimiento integral (integración) — los cinco módulos', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  async function crearEdificio(
    token: string,
    overrides: Record<string, unknown> = {},
  ) {
    const res = await authed(app, token)
      .post('/mantenimiento/edificios')
      .send({
        codigo: `ED-${Math.random().toString(36).slice(2, 7)}`,
        nombre: 'Residencial Las Acacias',
        superficieM2: 2400,
        ...overrides,
      })
      .expect(201);
    return res.body as { id: string; [k: string]: unknown };
  }

  async function crearContrato(
    token: string,
    edificioId: string,
    overrides: Record<string, unknown> = {},
  ) {
    const res = await authed(app, token)
      .post('/mantenimiento/contratos')
      .send({
        edificioId,
        codigo: `MC-${Math.random().toString(36).slice(2, 7)}`,
        modalidad: 'piloto',
        fechaInicio: '2026-01-01',
        fechaFin: '2026-12-31',
        cuotaMensual: 600,
        horasIncluidasMes: 2,
        precioHoraExtra: 35,
        ...overrides,
      })
      .expect(201);
    await authed(app, token)
      .patch(`/mantenimiento/contratos/${res.body.id}`)
      .send({ estado: 'activo' })
      .expect(200);
    return res.body as { id: string; [k: string]: unknown };
  }

  it('módulo 1: ficha de edificio con garantías LOE e inventario de instalaciones', async () => {
    const admin = await registerUser(app);
    const obra = await createProject(app, admin.accessToken, {
      status: 'finalizada',
    });

    const pendientes = await authed(app, admin.accessToken)
      .get('/mantenimiento/edificios/obras-sin-ficha')
      .expect(200);
    expect(
      pendientes.body.map((o: { projectId: string }) => o.projectId),
    ).toContain(obra.id);

    const edificio = await crearEdificio(admin.accessToken, {
      projectId: obra.id,
      fechaEntrega: '2025-06-01',
    });
    expect(edificio.projectNombre).toBe('Obra de pruebas');
    expect(edificio.garantias).toHaveLength(3);

    const inst = await authed(app, admin.accessToken)
      .post('/mantenimiento/instalaciones')
      .send({
        edificioId: edificio.id,
        tipo: 'ascensor',
        descripcion: 'Ascensor portal 1',
      })
      .expect(201);
    expect(inst.body.regulada).toBe(true);

    const lista = await authed(app, admin.accessToken)
      .get('/mantenimiento/edificios')
      .expect(200);
    expect(lista.body[0].numInstalaciones).toBe(1);

    const sinFicha = await authed(app, admin.accessToken)
      .get('/mantenimiento/edificios/obras-sin-ficha')
      .expect(200);
    expect(sinFicha.body).toHaveLength(0);
  });

  it('rechaza enlazar una obra a un edificio externo', async () => {
    const admin = await registerUser(app);
    const obra = await createProject(app, admin.accessToken);
    await authed(app, admin.accessToken)
      .post('/mantenimiento/edificios')
      .send({
        codigo: 'EXT-1',
        nombre: 'Oficinas',
        origen: 'externo',
        projectId: obra.id,
      })
      .expect(400);
  });

  it('módulos 2 y 3: aviso con SLA del contrato, partes de trabajo y cuota con exceso de horas', async () => {
    const admin = await registerUser(app);
    const cliente = await createContact(app, admin.accessToken);
    const edificio = await crearEdificio(admin.accessToken, {
      clienteContactId: cliente.id,
    });
    const contrato = await crearContrato(admin.accessToken, edificio.id, {
      slaUrgenteHoras: 2,
    });
    expect(contrato.clienteContactId).toBe(cliente.id);

    const tecnico = await authed(app, admin.accessToken)
      .post('/trabajadores')
      .send({ nombre: 'Oficial polivalente', ordinaryRateDefault: 25 })
      .expect(201);

    const ot = await authed(app, admin.accessToken)
      .post('/mantenimiento/ordenes')
      .send({
        edificioId: edificio.id,
        titulo: 'Fuga en bajante',
        prioridad: 'urgente',
        fechaAviso: '2026-03-10T08:00:00Z',
        tecnicoId: tecnico.body.id,
      })
      .expect(201);
    expect(ot.body.codigo).toBe('OT-2026-0001');
    expect(ot.body.contratoId).toBe(contrato.id);
    expect(ot.body.cobertura).toBe('contrato');
    expect(ot.body.estado).toBe('asignada');
    expect(ot.body.fechaLimiteSla).toBe('2026-03-10T10:00:00.000Z');

    // Mano de obra sin coste explícito: tarifa habitual del técnico.
    const linea = await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/lineas`)
      .send({
        tipo: 'mano_obra',
        descripcion: 'Reparación',
        cantidad: 3.5,
        fecha: '2026-03-10',
      })
      .expect(201);
    expect(linea.body.costeUnitario).toBe(25);
    await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/lineas`)
      .send({
        tipo: 'material',
        descripcion: 'Manguito PVC',
        cantidad: 2,
        costeUnitario: 6.2,
        fecha: '2026-03-10',
      })
      .expect(201);

    await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/estado`)
      .send({ estado: 'en_curso', fecha: '2026-03-10T09:30:00Z' })
      .expect(201);
    await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/estado`)
      .send({ estado: 'resuelta', resolucion: 'Sustituido manguito' })
      .expect(201);
    const cerrada = await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/estado`)
      .send({
        estado: 'cerrada',
        satisfaccion: 9,
        firmadoPor: 'Presidente de la comunidad',
      })
      .expect(201);
    expect(cerrada.body.slaCumplido).toBe(true);
    expect(cerrada.body.coste).toEqual({
      horas: 3.5,
      manoObra: 87.5,
      materiales: 12.4,
      subcontrata: 0,
      total: 99.9,
    });

    // Una orden cerrada no se reabre.
    await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/estado`)
      .send({ estado: 'en_curso' })
      .expect(400);

    const gen = await authed(app, admin.accessToken)
      .post('/mantenimiento/cuotas/generar')
      .send({ periodo: '2026-03' })
      .expect(201);
    expect(gen.body.generadas).toHaveLength(1);
    expect(gen.body.generadas[0]).toMatchObject({
      importeCuota: 600,
      horasExceso: 1.5,
      importeHorasExtra: 52.5,
      total: 652.5,
      estado: 'emitida',
    });

    // Idempotente: el mismo periodo no se factura dos veces.
    const otraVez = await authed(app, admin.accessToken)
      .post('/mantenimiento/cuotas/generar')
      .send({ periodo: '2026-03' })
      .expect(201);
    expect(otraVez.body.generadas).toHaveLength(0);
    expect(otraVez.body.omitidos).toHaveLength(1);

    const cobro = await authed(app, admin.accessToken)
      .patch(`/mantenimiento/cuotas/${gen.body.generadas[0].id}/estado`)
      .send({ estado: 'cobrada', fechaCobro: '2026-03-05' })
      .expect(200);
    expect(cobro.body.estado).toBe('cobrada');
  });

  it('propone garantía de obra para un defecto dentro del plazo LOE', async () => {
    const admin = await registerUser(app);
    const edificio = await crearEdificio(admin.accessToken, {
      fechaEntrega: '2026-01-15',
    });
    const ot = await authed(app, admin.accessToken)
      .post('/mantenimiento/ordenes')
      .send({
        edificioId: edificio.id,
        titulo: 'Fisura en alicatado',
        tipoDefecto: 'acabados',
        fechaAviso: '2026-06-01T10:00:00Z',
      })
      .expect(201);
    expect(ot.body.cobertura).toBe('garantia_obra');
    expect(ot.body.contratoId).toBeNull();
    // Sin contrato: SLA por defecto del plan (48 h en normal).
    expect(ot.body.fechaLimiteSla).toBe('2026-06-03T10:00:00.000Z');
  });

  it('revisión por IPC una vez al año', async () => {
    const admin = await registerUser(app);
    const edificio = await crearEdificio(admin.accessToken);
    const contrato = await crearContrato(admin.accessToken, edificio.id);
    const rev = await authed(app, admin.accessToken)
      .post(`/mantenimiento/contratos/${contrato.id}/revision-ipc`)
      .send({ ipcPct: 2.8, fecha: '2026-06-01' })
      .expect(201);
    expect(rev.body.cuotaMensual).toBe(616.8);
    await authed(app, admin.accessToken)
      .post(`/mantenimiento/contratos/${contrato.id}/revision-ipc`)
      .send({ ipcPct: 1, fecha: '2026-09-01' })
      .expect(400);
  });

  it('módulo 4: plan reglamentario desde el inventario, OT preventiva y avance de la tarea al cerrar', async () => {
    const admin = await registerUser(app);
    const mantenedor = await createContact(app, admin.accessToken, {
      kind: 'proveedor',
      legalName: 'Ascensores Norte SL',
    });
    const edificio = await crearEdificio(admin.accessToken);
    await authed(app, admin.accessToken)
      .post('/mantenimiento/instalaciones')
      .send({
        edificioId: edificio.id,
        tipo: 'ascensor',
        descripcion: 'Ascensor portal 1',
        mantenedorContactId: mantenedor.id,
      })
      .expect(201);

    const plan = await authed(app, admin.accessToken)
      .post(
        `/mantenimiento/preventivo/edificios/${edificio.id}/plan-reglamentario`,
      )
      .send({ desde: '2026-01-10' })
      .expect(201);
    expect(plan.body).toHaveLength(2);
    expect(plan.body[0].proveedorNombre).toBe('Ascensores Norte SL');

    // Idempotente.
    const repetido = await authed(app, admin.accessToken)
      .post(
        `/mantenimiento/preventivo/edificios/${edificio.id}/plan-reglamentario`,
      )
      .send({ desde: '2026-01-10' })
      .expect(201);
    expect(repetido.body).toHaveLength(0);

    const calendario = await authed(app, admin.accessToken)
      .get(
        '/mantenimiento/preventivo/calendario?desde=2026-01-01&hasta=2026-12-31',
      )
      .expect(200);
    // 12 conservaciones mensuales + ninguna OCA (cada 24 meses, la siguiente en 2028).
    expect(calendario.body.length).toBe(13);

    const gen = await authed(app, admin.accessToken)
      .post('/mantenimiento/preventivo/generar-ordenes')
      .send({ hasta: '2026-01-31' })
      .expect(201);
    expect(gen.body.generadas).toBe(2);
    const otraVez = await authed(app, admin.accessToken)
      .post('/mantenimiento/preventivo/generar-ordenes')
      .send({ hasta: '2026-01-31' })
      .expect(201);
    expect(otraVez.body).toMatchObject({ generadas: 0, yaAbiertas: 2 });

    const ot = await authed(app, admin.accessToken)
      .get(`/mantenimiento/ordenes/${gen.body.ordenIds[0]}`)
      .expect(200);
    expect(ot.body).toMatchObject({
      tipo: 'inspeccion',
      prioridad: 'programada',
      estado: 'asignada',
      subcontrataNombre: 'Ascensores Norte SL',
      fechaLimiteSla: null,
    });

    for (const estado of ['en_curso', 'resuelta', 'cerrada'])
      await authed(app, admin.accessToken)
        .post(`/mantenimiento/ordenes/${ot.body.id}/estado`)
        .send({ estado, fecha: '2026-01-12T10:00:00Z' })
        .expect(201);

    const tarea = await authed(app, admin.accessToken)
      .get(`/mantenimiento/preventivo/tareas/${ot.body.tareaPreventivaId}`)
      .expect(200);
    expect(tarea.body.ultimaRealizacion).toBe('2026-01-12');
    expect(tarea.body.ordenAbiertaId).toBeNull();
  });

  it('módulo 5: cuadro de mando con margen por contrato y criterios de fase', async () => {
    const admin = await registerUser(app);
    const edificio = await crearEdificio(admin.accessToken, {
      estadoComercial: 'piloto',
    });
    const contrato = await crearContrato(admin.accessToken, edificio.id);
    const ot = await authed(app, admin.accessToken)
      .post('/mantenimiento/ordenes')
      .send({
        edificioId: edificio.id,
        titulo: 'Luz de escalera',
        fechaAviso: '2026-02-03T09:00:00Z',
      })
      .expect(201);
    await authed(app, admin.accessToken)
      .post(`/mantenimiento/ordenes/${ot.body.id}/lineas`)
      .send({
        tipo: 'mano_obra',
        descripcion: 'Cambio de luminaria',
        cantidad: 2,
        costeUnitario: 30,
        fecha: '2026-02-03',
      })
      .expect(201);
    await authed(app, admin.accessToken)
      .post('/mantenimiento/cuotas/generar')
      .send({ periodo: '2026-02' })
      .expect(201);

    const panel = await authed(app, admin.accessToken)
      .get('/mantenimiento/indicadores?desde=2026-01-01&hasta=2026-03-31')
      .expect(200);
    expect(panel.body.resumen).toMatchObject({
      ingresos: 600,
      costes: 60,
      margen: 540,
      margenPct: 90,
      numOrdenes: 1,
      ordenesAbiertas: 1,
      cobrosPendientes: 600,
      concentracionMaxPct: 100,
      pctIngresosExternos: 0,
    });
    expect(panel.body.porContrato[0]).toMatchObject({
      contratoId: contrato.id,
      margenPct: 90,
      horasConsumidas: 2,
    });
    expect(panel.body.criteriosFase).toHaveLength(6);
    expect(panel.body.criteriosFase[0].cumple).toBe(false); // 1 piloto de 3
  });

  it('el rol obra abre avisos pero no ve la información económica', async () => {
    const admin = await registerUser(app);
    const edificio = await crearEdificio(admin.accessToken);
    const obra = await createObraUser(app, admin.accessToken, []);
    await authed(app, obra.tokens.accessToken)
      .post('/mantenimiento/ordenes')
      .send({ edificioId: edificio.id, titulo: 'Puerta de garaje' })
      .expect(201);
    await authed(app, obra.tokens.accessToken)
      .get('/mantenimiento/indicadores?desde=2026-01-01&hasta=2026-12-31')
      .expect(403);
    await authed(app, obra.tokens.accessToken)
      .post('/mantenimiento/contratos')
      .send({})
      .expect(403);
  });

  it('rechaza cualquier petición sin token con 401', async () => {
    await request(app.getHttpServer())
      .get('/mantenimiento/edificios')
      .expect(401);
  });
});
