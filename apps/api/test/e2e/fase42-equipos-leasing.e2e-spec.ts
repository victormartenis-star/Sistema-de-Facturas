import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb } from '@erp/db';
import { cuadroLeasing, cuotaLeasing, interesesPeriodo } from '@erp/shared';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
}

type Op = { token?: string; version?: number; clave?: string };

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
describe('Fase 42 · Equipos: leasing, coste total y seguros de flota', () => {
  let app: INestApplication;
  let admin: string, administracion: string, gerente: string, lector: string;
  let companyId: string;

  const escribir = (url: string, d: object = {}, op: Op = {}) => {
    const r = authed(app, op.token ?? administracion)
      .post(`/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/${url}`);
  const equipo = async (nombre: string) =>
    (await authed(app, admin).post('/equipos').send({ nombre }).expect(201))
      .body as { id: string };
  const condiciones = {
    principal: 6_000_000n,
    tipoPb: 450,
    plazoMeses: 48,
    opcionCompra: 600_000n,
    fechaPrimeraCuota: '2026-01-15',
  };
  const alta = (equipoId: string, referencia = 'LS42-1') => ({
    referencia,
    equipoId,
    fechaPrimeraCuota: '2026-01-15',
    plazoMeses: 48,
    principalCentimos: '6000000',
    tipoInteresPb: 450,
    opcionCompraCentimos: '600000',
    comisionCancelacionPb: 100,
  });

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('leasing: alta idempotente con cuadro francés, situación y cuadre con el mayor', async () => {
    const eq = await equipo('Excavadora sintética 20T');
    problema(
      await escribir('leasing', alta(eq.id), { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    const sinClave = await authed(app, administracion)
      .post('/leasing')
      .send(alta(eq.id));
    problema(sinClave, 400, 'IDEMPOTENCY_KEY_REQUIRED');
    problema(
      await escribir('leasing', {
        ...alta(eq.id),
        principalCentimos: '60000.5',
      }),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir('leasing', { ...alta(randomUUID()) }),
      404,
      'LEASE_EQUIPMENT_INVALID',
    );
    const clave = randomUUID();
    const l = (await escribir('leasing', alta(eq.id), { clave }).expect(201))
      .body;
    expect(l.cuotaCentimos).toBe(cuotaLeasing(condiciones).toString());
    expect(l.estado).toBe('vigente');
    const repetida = (
      await escribir('leasing', alta(eq.id), { clave }).expect(201)
    ).body;
    expect(repetida.id).toBe(l.id);
    problema(
      await escribir('leasing', alta(eq.id)),
      409,
      'LEASE_REFERENCE_TAKEN',
    );

    const k = cuadroLeasing(condiciones);
    const d = (await leer(`leasing/${l.id}?fecha=2026-06-30`).expect(200)).body;
    expect(d.cuadro).toHaveLength(49);
    expect(d.cuotasPendientes).toBe(42);
    expect(d.capitalVivoCentimos).toBe(k.filas[5]!.pendiente.toString());
    expect(BigInt(d.cortoPlazoCentimos) + BigInt(d.largoPlazoCentimos)).toBe(
      BigInt(d.capitalVivoCentimos),
    );

    // Sin asientos de leasing en el mayor, todo el vivo es diferencia.
    const r = (await leer('leasing/resumen?fecha=2026-06-30').expect(200)).body;
    expect(r).toMatchObject({
      contratosVigentes: 1,
      capitalVivoCentimos: d.capitalVivoCentimos,
      mayorLargoCentimos: '0',
      mayorCortoCentimos: '0',
      diferenciaCentimos: `-${d.capitalVivoCentimos}`,
      interesesEjercicioCentimos: interesesPeriodo(
        k,
        '2026-01-01',
        '2026-06-30',
      ).toString(),
    });
    // Un asiento anulado y su contra-asiento se compensan.
    await authed(app, admin)
      .post('/contabilidad/cuentas/inicializar')
      .expect(200);
    for (const codigo of ['174', '1740'])
      await authed(app, admin)
        .post('/contabilidad/cuentas')
        .send({ codigo, nombre: 'Arrendamiento financiero sintético' })
        .expect(201);
    const asiento = (
      await authed(app, admin)
        .post('/contabilidad/asientos')
        .send({
          fecha: '2026-06-01',
          concepto: 'Leasing sintético',
          lineas: [
            { cuenta: '5720', debe: 100, haber: 0 },
            { cuenta: '1740', debe: 0, haber: 100 },
          ],
        })
        .expect(201)
    ).body;
    const mayorLargo = async () =>
      (await leer('leasing/resumen').expect(200)).body.mayorLargoCentimos;
    expect(await mayorLargo()).toBe('10000');
    await authed(app, admin)
      .post(`/contabilidad/asientos/${asiento.id}/anular`)
      .set('If-Match', `"${asiento.version}"`)
      .send({ motivo: 'Error de importe sintético' })
      .expect(201);
    expect(await mayorLargo()).toBe('0');
    expect((await leer('leasing', lector).expect(200)).body).toHaveLength(1);

    // Las condiciones del contrato no cambian ni se borra (trigger).
    await expect(
      getDb().execute(
        sql`update equipment_leases set principal_cents = 1, version = version + 1 where id = ${l.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(sql`delete from equipment_leases where id = ${l.id}`),
    ).rejects.toThrow();
  });

  it('cancelación anticipada: estudio, SoD, If-Match y cancelación al aprobar', async () => {
    const eq = await equipo('Grúa sintética');
    const l = (await escribir('leasing', alta(eq.id)).expect(201)).body;
    const datos = {
      fecha: '2026-06-20',
      tasaDescuentoPb: 100,
      cajaDisponibleCentimos: '50000000',
      colchonCajaCentimos: '10000000',
    };
    const x = (
      await escribir(`leasing/${l.id}/estudio-cancelacion`, datos).expect(201)
    ).body;
    expect(x).toMatchObject({
      tipo: 'cancelacion',
      recomendacion: 'cancelar',
      estado: 'propuesto',
      versionLeasing: 1,
    });
    expect(BigInt(x.resultado.ahorro)).toBeGreaterThan(0n);
    problema(
      await escribir(`leasing/${l.id}/estudio-cancelacion`, datos),
      409,
      'LEASE_STUDY_OPEN',
    );
    problema(
      await escribir(`leasing/estudios/${x.id}/aprobar`, {}, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(
        `leasing/estudios/${x.id}/aprobar`,
        {},
        { token: gerente },
      ),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        `leasing/estudios/${x.id}/aprobar`,
        {},
        { token: gerente, version: 2 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const ok = (
      await escribir(
        `leasing/estudios/${x.id}/aprobar`,
        {},
        { token: gerente, version: 1 },
      ).expect(201)
    ).body;
    expect(ok).toMatchObject({ estado: 'aprobado', version: 2 });
    const c = (await leer(`leasing/${l.id}?fecha=2026-12-01`).expect(200)).body;
    expect(c).toMatchObject({
      estado: 'cancelado',
      canceladoEn: '2026-06-20',
      costeCancelacionCentimos: x.resultado.costeCancelar,
      estudioCancelacionId: x.id,
      capitalVivoCentimos: '0',
      version: 2,
    });
    // Tras cancelar: seis cuotas y el pago de cancelación, nada más.
    expect(c.cuadro).toHaveLength(7);
    expect(c.cuadro[6]).toMatchObject({
      tipo: 'cancelacion',
      importe: x.resultado.costeCancelar,
    });
    const antes = (await leer(`leasing/${l.id}?fecha=2026-06-16`).expect(200))
      .body;
    expect(antes.pagosPendientesCentimos).toBe(x.resultado.costeCancelar);
    problema(
      await escribir(`leasing/${l.id}/estudio-cancelacion`, datos),
      409,
      'LEASE_NOT_ACTIVE',
    );
    problema(
      await escribir(
        `leasing/estudios/${x.id}/rechazar`,
        { motivo: 'Decidido ya, no debe poder cambiarse' },
        { token: gerente, version: 2 },
      ),
      409,
      'LEASE_STUDY_INVALID_STATE',
    );
    await expect(
      getDb().execute(sql`delete from lease_studies where id = ${x.id}`),
    ).rejects.toThrow();

    // Con la caja rindiendo más que el leasing, mantener: aprobarlo no cancela.
    const otro = (await escribir('leasing', alta(eq.id, 'LS42-2')).expect(201))
      .body;
    const y = (
      await escribir(`leasing/${otro.id}/estudio-cancelacion`, {
        ...datos,
        tasaDescuentoPb: 900,
      }).expect(201)
    ).body;
    expect(y.recomendacion).toBe('mantener');
    await escribir(
      `leasing/estudios/${y.id}/aprobar`,
      {},
      { token: gerente, version: 1 },
    ).expect(201);
    expect((await leer(`leasing/${otro.id}`).expect(200)).body.estado).toBe(
      'vigente',
    );
    // Ni por SQL se cancela con un estudio que recomienda mantener.
    await expect(
      getDb().execute(sql`update equipment_leases set status = 'cancelado',
        cancelled_on = '2026-06-20', cancellation_cost_cents = 1,
        cancellation_study_id = ${y.id}, version = version + 1 where id = ${otro.id}`),
    ).rejects.toThrow();
  });

  it('comprar frente a leasing: recomendación con la caja, rechazo con motivo', async () => {
    const base = {
      fecha: '2026-11-02',
      descripcion: 'Dúmper sintético: contado o leasing',
      precioContadoCentimos: '6000000',
      plazoMeses: 48,
      tipoInteresPb: 450,
      fechaPrimeraCuota: '2026-12-02',
      cajaDisponibleCentimos: '20000000',
      colchonCajaCentimos: '5000000',
    };
    const comprar = (
      await escribir('leasing/estudios', {
        ...base,
        tasaDescuentoPb: 200,
      }).expect(201)
    ).body;
    expect(comprar).toMatchObject({
      tipo: 'compra_leasing',
      recomendacion: 'comprar',
      leasingId: null,
    });
    const sinCaja = (
      await escribir('leasing/estudios', {
        ...base,
        tasaDescuentoPb: 200,
        cajaDisponibleCentimos: '8000000',
      }).expect(201)
    ).body;
    expect(sinCaja.recomendacion).toBe('leasing');
    expect(sinCaja.resultado.cajaSuficiente).toBe(false);
    problema(
      await escribir('leasing/estudios', {
        ...base,
        tasaDescuentoPb: 200,
        fecha: '2999-01-01',
        fechaPrimeraCuota: '2999-02-01',
      }),
      422,
      'LEASE_INVALID',
    );
    const rechazo = (
      await escribir(
        `leasing/estudios/${comprar.id}/rechazar`,
        { motivo: 'Se prefiere conservar la caja este trimestre' },
        { token: gerente, version: 1 },
      ).expect(201)
    ).body;
    expect(rechazo).toMatchObject({ estado: 'rechazado', version: 2 });
    const lista = (
      await leer('leasing/estudios?estado=propuesto', lector).expect(200)
    ).body as { id: string }[];
    expect(lista.map((e) => e.id)).toEqual([sinCaja.id]);
  });

  it('coste total del equipo con intereses del leasing; seguros de flota y alcance', async () => {
    const eq = await equipo('Pala sintética');
    await escribir('leasing', alta(eq.id)).expect(201);
    await authed(app, admin)
      .post(`/eam/equipos/${eq.id}/costes-operativos`)
      .set('Idempotency-Key', randomUUID())
      .send({
        tipo: 'combustible',
        fecha: '2026-02-10',
        importe: 150.4,
        litros: 100,
      })
      .expect(201);
    const c = (
      await leer(
        `flota/equipos/${eq.id}/coste-total?desde=2026-01-01&hasta=2026-03-31&margenPb=1000`,
      ).expect(200)
    ).body;
    const intereses = interesesPeriodo(
      cuadroLeasing(condiciones),
      '2026-01-01',
      '2026-03-31',
    );
    expect(c).toMatchObject({
      combustibleCentimos: '15040',
      interesesLeasingCentimos: intereses.toString(),
      totalCentimos: (15_040n + intereses).toString(),
      costeHoraCentimos: null,
      polizas: [],
    });
    expect(c.avisos).toHaveLength(2);
    problema(
      await leer(
        `flota/equipos/${eq.id}/coste-total?desde=2026-03-01&hasta=2026-01-01`,
      ),
      400,
      'VALIDATION_ERROR',
    );

    // Póliza de la Fase 56 (con su factura) ligada al equipo.
    const aseguradora = await createContact(app, admin, {
      legalName: 'Aseguradora sintética 42',
    });
    const f = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: aseguradora.id,
          invoiceNumber: 'S42-1',
          issueDate: '2026-01-01',
          dueDate: '2026-02-01',
          lines: [{ description: 'Prima flota', baseAmount: 365, vatPct: 0 }],
        })
        .expect(201)
    ).body as { id: string };
    const [u] = (
      await getDb().execute(
        sql`select id from users where company_id = ${companyId} limit 1`,
      )
    ).rows as { id: string }[];
    const [p] = (
      await getDb().execute(sql`
        insert into insurance_policies (company_id, created_by, contact_id, invoice_id, policy_number,
          description, expense_account, premium_cents, start_date, end_date)
        values (${companyId}, ${u!.id}, ${aseguradora.id}, ${f.id}, 'POL42-1', 'Flota sintética',
          '6250', 36500, '2026-01-01', '2026-12-31')
        returning id`)
    ).rows as { id: string }[];
    expect(
      (await leer('flota/seguros?fecha=2026-06-30').expect(200)).body.sinSeguro,
    ).toBe(1);
    problema(
      await escribir(`flota/seguros/${p!.id}/equipo`, { equipoId: eq.id }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        `flota/seguros/${p!.id}/equipo`,
        { equipoId: eq.id },
        { version: 7 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const v = (
      await escribir(
        `flota/seguros/${p!.id}/equipo`,
        { equipoId: eq.id },
        { version: 1 },
      ).expect(201)
    ).body;
    expect(v).toMatchObject({ equipoId: eq.id, version: 2 });
    const flota = (await leer('flota/seguros?fecha=2026-06-30').expect(200))
      .body;
    expect(flota.sinSeguro).toBe(0);
    expect(flota.equipos[0].polizas[0].numero).toBe('POL42-1');
    const c2 = (
      await leer(
        `flota/equipos/${eq.id}/coste-total?desde=2026-01-01&hasta=2026-01-31`,
      ).expect(200)
    ).body;
    // 365 € al año: 31 días son 31 €.
    expect(c2.polizas[0].primaPeriodoCentimos).toBe('3100');
    expect(c2.avisos).toHaveLength(1);

    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    problema(await leer('leasing/resumen', jefe), 403, 'PERMISSION_DENIED');
  });

  it('previsión de la próxima revisión por el ritmo de uso', async () => {
    const eq = await equipo('Compresor sintético');
    const lectura = (fecha: string, valor: number) =>
      authed(app, admin)
        .post(`/eam/equipos/${eq.id}/lecturas`)
        .send({ tipo: 'horas', fecha, valor })
        .expect(201);
    await lectura('2026-10-01', 1000);
    await lectura('2026-10-11', 1100);
    await authed(app, admin)
      .post(`/eam/equipos/${eq.id}/planes`)
      .send({
        nombre: 'Revisión 250 h',
        intervaloHoras: 250,
        ultimaHoras: 1000,
        ultimaFecha: '2026-10-01',
      })
      .expect(201);
    const r = (
      await leer(`flota/equipos/${eq.id}/prevision?fecha=2026-10-11`).expect(
        200,
      )
    ).body;
    expect(r.ritmoDiaCentesimas.horas).toBe('1000');
    // Faltan 150 h a 10 h/día: 15 días.
    expect(r.planes[0]).toMatchObject({
      fechaPrevista: '2026-10-26',
      vencido: false,
    });
    expect(r.planes[0].criterios[0]).toMatchObject({
      criterio: 'horas',
      restante: '15000',
    });
  });
});
