import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { auditLog, financialPlans, forecastRuns, getDb } from '@erp/db';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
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
  expect(r.headers['x-request-id']).toBeTruthy();
}

type Op = { token?: string; version?: number; clave?: string };
const doce = (v: string) => Array.from({ length: 12 }, () => v);

// Cifras sintéticas: ventas de 100.000 €/mes con un 60 % de coste.
const PALANCAS = {
  ventas: doce('10000000'),
  costeVentasPb: 6_000,
  personalMensualCentimos: '1500000',
  estructuraMensualCentimos: '500000',
  amortizacionMensualCentimos: '0',
  pmcDias: 30,
  pmpDias: 30,
  tipoInteresPb: 0,
  amortizacionDeudaMensualCentimos: '0',
  cajaMinimaCentimos: '5000000',
};
const plan = (codigo: string, extra: Record<string, unknown> = {}) => ({
  codigo,
  nombre: `Presupuesto sintético ${codigo}`,
  tipo: 'presupuesto',
  inicio: '2026-04',
  meses: 12,
  palancas: PALANCAS,
  ...extra,
});

describe('Fase 69 · Plan financiero integrado', () => {
  let app: INestApplication;
  let admin: string, gerente: string, administracion: string, lector: string;
  let companyId: string;

  const escribir = (
    metodo: 'post' | 'put',
    url: string,
    d: object = {},
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? administracion)
      [metodo](`/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/${url}`);
  const asiento = (
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    authed(app, admin)
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: `Prueba sintética ${fecha}`, lineas })
      .expect(201);

  /** Mayor hasta marzo de 2026: caja 290.000, clientes 100.000, proveedores 60.000. */
  async function mayorHastaMarzo() {
    await asiento('2026-01-10', [
      { cuenta: '5720', debe: 300_000 },
      { cuenta: '1000', haber: 300_000 },
    ]);
    await asiento('2026-02-15', [
      { cuenta: '4300', debe: 100_000 },
      { cuenta: '7000', haber: 100_000 },
    ]);
    await asiento('2026-02-20', [
      { cuenta: '6000', debe: 60_000 },
      { cuenta: '4000', haber: 60_000 },
    ]);
    await asiento('2026-03-31', [
      { cuenta: '6400', debe: 10_000 },
      { cuenta: '5720', haber: 10_000 },
    ]);
  }

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('apertura del mayor, escenarios, aprobación con SoD, reestimación, comparativa y simulación', async () => {
    await mayorHastaMarzo();

    // Fuentes: la apertura sale del mayor al cierre de marzo y cuadra.
    const f = await leer(
      'plan-financiero/fuentes?inicio=2026-04&meses=12',
    ).expect(200);
    expect(f.body).toMatchObject({
      aperturaCuadra: true,
      apertura: {
        caja: '29000000',
        clientes: '10000000',
        proveedores: '6000000',
        patrimonioNeto: '33000000',
      },
    });
    expect(f.body.palancas.ventas).toHaveLength(12);

    // Alta con idempotencia: el reintento devuelve lo mismo.
    const clave = randomUUID();
    const c = await escribir('post', 'plan-financiero', plan('P-2026'), {
      clave,
    }).expect(201);
    expect(c.body).toMatchObject({
      status: 'borrador',
      openingSource: 'mayor',
      version: 1,
      resumen: { descuadreMaximo: '0', meses: 12 },
    });
    const id = c.body.id as string;
    const otra = await escribir('post', 'plan-financiero', plan('P-2026'), {
      clave,
    }).expect(201);
    expect(otra.body.id).toBe(id);
    problema(
      await escribir('post', 'plan-financiero', plan('P-OTRO'), { clave }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir('post', 'plan-financiero', plan('P-2026')),
      409,
      'FINANCIAL_PLAN_CODE_TAKEN',
    );

    // Tres estados cuadrados todos los meses.
    const d = await leer(`plan-financiero/${id}`).expect(200);
    expect(d.body.calculo.meses).toHaveLength(12);
    for (const m of d.body.calculo.meses) expect(m.balance.descuadre).toBe('0');
    expect(d.body.calculo.meses[0].pyg).toMatchObject({
      ventas: '10000000',
      costeVentas: '6000000',
      ebitda: '2000000',
    });

    // Edición: exige If-Match y recalcula.
    problema(
      await escribir('put', `plan-financiero/${id}`, plan('P-2026')),
      428,
      'PRECONDITION_REQUIRED',
    );
    const e = await escribir(
      'put',
      `plan-financiero/${id}`,
      plan('P-2026', { palancas: { ...PALANCAS, pmpDias: 60 } }),
      { version: 1 },
    ).expect(200);
    expect(e.body.version).toBe(2);
    problema(
      await escribir('put', `plan-financiero/${id}`, plan('P-2026'), {
        version: 1,
      }),
      409,
      'VERSION_CONFLICT',
    );

    // Escenario pesimista: uno por base y nunca sobre otro escenario.
    const pes = await escribir('post', `plan-financiero/${id}/escenarios`, {
      escenario: 'pesimista',
      codigo: 'P-2026-PES',
    }).expect(201);
    expect(pes.body).toMatchObject({ scenario: 'pesimista', basePlanId: id });
    problema(
      await escribir('post', `plan-financiero/${id}/escenarios`, {
        escenario: 'pesimista',
        codigo: 'P-2026-PES2',
      }),
      409,
      'FINANCIAL_PLAN_SCENARIO_EXISTS',
    );
    problema(
      await escribir('post', `plan-financiero/${pes.body.id}/escenarios`, {
        escenario: 'optimista',
        codigo: 'P-2026-X',
      }),
      409,
      'FINANCIAL_PLAN_SCENARIO_NEEDS_BASE',
    );
    const conEsc = await leer(`plan-financiero/${id}`).expect(200);
    expect(conEsc.body.escenarios).toHaveLength(1);
    expect(
      BigInt(conEsc.body.escenarios[0].resumen.ventas) <
        BigInt(conEsc.body.calculo.resumen.ventas),
    ).toBe(true);
    problema(
      await escribir(
        'post',
        `plan-financiero/${pes.body.id}/aprobar`,
        {},
        {
          token: gerente,
          version: 1,
        },
      ),
      409,
      'FINANCIAL_PLAN_NOT_APPROVABLE',
    );

    // Aprobación: dirección y alguien distinto de quien lo preparó.
    problema(
      await escribir(
        'post',
        `plan-financiero/${id}/aprobar`,
        {},
        { version: 2 },
      ),
      403,
      'PERMISSION_DENIED',
    );
    const deGerente = await escribir('post', 'plan-financiero', plan('P-GER'), {
      token: gerente,
    }).expect(201);
    problema(
      await escribir(
        'post',
        `plan-financiero/${deGerente.body.id}/aprobar`,
        {},
        { token: gerente, version: 1 },
      ),
      403,
      'SOD_CONFLICT',
    );
    const ap = await escribir(
      'post',
      `plan-financiero/${id}/aprobar`,
      {},
      {
        token: gerente,
        version: 2,
      },
    ).expect(201);
    expect(ap.body).toMatchObject({ status: 'aprobado', version: 3 });
    expect(ap.body.approvedRunId).toBeTruthy();
    problema(
      await escribir('put', `plan-financiero/${id}`, plan('P-2026'), {
        version: 3,
      }),
      409,
      'FINANCIAL_PLAN_NOT_DRAFT',
    );
    // Lo aprobado no cambia ni en la base de datos.
    await expect(
      getDb()
        .update(financialPlans)
        .set({ name: 'Otro' })
        .where(eq(financialPlans.id, id)),
    ).rejects.toThrow();
    await expect(
      getDb().delete(forecastRuns).where(eq(forecastRuns.planId, id)),
    ).rejects.toThrow();

    // Otro presupuesto del mismo ejercicio aprobado lo sustituye.
    const ap2 = await escribir(
      'post',
      `plan-financiero/${deGerente.body.id}/aprobar`,
      {},
      {
        token: admin,
        version: 1,
      },
    ).expect(201);
    expect(ap2.body.status).toBe('aprobado');
    const sust = await leer(`plan-financiero/${id}`).expect(200);
    expect(sust.body.plan).toMatchObject({
      status: 'sustituido',
      supersededBy: deGerente.body.id,
    });

    // Reestimación: sin mes cerrado hay que indicarlo; con abril real.
    problema(
      await escribir('post', `plan-financiero/${id}/reestimar`, {}),
      409,
      'FINANCIAL_PLAN_NO_CLOSED_MONTH',
    );
    problema(
      await escribir('post', `plan-financiero/${id}/reestimar`, {
        cierre: '2027-03',
      }),
      422,
      'FINANCIAL_PLAN_CLOSE_OUT_OF_RANGE',
    );
    await asiento('2026-04-15', [
      { cuenta: '4300', debe: 90_000 },
      { cuenta: '7000', haber: 90_000 },
    ]);
    await asiento('2026-04-20', [
      { cuenta: '6000', debe: 50_000 },
      { cuenta: '4000', haber: 50_000 },
    ]);
    problema(
      await escribir('post', `plan-financiero/${id}/reestimar`, {
        cierre: '2026-04',
      }),
      409,
      'FINANCIAL_PLAN_MONTH_NOT_CLOSED',
    );
    await authed(app, admin)
      .post('/contabilidad/periodos/2026/4/cerrar')
      .expect(200);
    const re = await escribir(
      'post',
      `plan-financiero/${id}/reestimar`,
      {},
    ).expect(201);
    expect(re.body).toMatchObject({ cierre: '2026-04', mesesReales: 1 });
    expect(re.body.resumen.descuadreMaximo).toBe('0');

    const cmp = await leer(`plan-financiero/${id}/comparativa?real=1`).expect(
      200,
    );
    expect(cmp.body).toMatchObject({
      presupuestoRunId: ap.body.approvedRunId,
      forecastRunId: re.body.id,
      cierreForecast: '2026-04',
      reestimacionPendiente: false,
    });
    expect(cmp.body.meses).toHaveLength(12);
    expect(cmp.body.meses[0]).toMatchObject({
      periodo: '2026-04',
      presupuesto: { ventas: '10000000' },
      forecast: { ventas: '9000000', origen: 'real' },
      real: { ventas: '9000000', margenBruto: '4000000' },
      desviacionReal: { ventas: '-1000000' },
    });
    expect(cmp.body.meses[1]).toMatchObject({
      real: null,
      forecast: { origen: 'plan' },
    });

    // Simulación: no guarda nada.
    const antes = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(forecastRuns)
      .where(eq(forecastRuns.planId, id));
    const sim = await escribir('post', `plan-financiero/${id}/simular`, {
      decisiones: [
        { tipo: 'plazo_pago', dias: 60 },
        { tipo: 'dividendo', importeCentimos: '1000000', periodo: '2026-12' },
      ],
      tensiones: [{ tipo: 'caida_ventas', pb: 3000 }],
      dividendo: { periodo: '2026-12', cajaMinimaCentimos: '50000000' },
    }).expect(200);
    expect(BigInt(sim.body.tensiones[0].efectoCajaFinal) < 0n).toBe(true);
    expect(sim.body.decisiones.efecto.cajaFinal).toBe('-1000000');
    expect(sim.body.dividendo.limitadoPor).toBe('caja');
    expect(BigInt(sim.body.dividendo.maximoCentimos) > 0n).toBe(true);
    const despues = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(forecastRuns)
      .where(eq(forecastRuns.planId, id));
    expect(despues[0]!.n).toBe(antes[0]!.n);

    // Auditoría transaccional del alta, la edición, la aprobación y la sustitución.
    const eventos = await getDb()
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'financial_plan'),
          eq(auditLog.entityId, id),
        ),
      );
    expect(eventos.map((x) => x.action).sort()).toEqual([
      'create',
      'update',
      'update',
      'update',
    ]);
  }, 120_000);

  it('roles, validación, 404 y lectura', async () => {
    const c = await escribir(
      'post',
      'plan-financiero',
      plan('P-MANUAL', {
        tipo: 'forecast',
        apertura: {
          caja: '1000000',
          clientes: '0',
          inmovilizado: '0',
          otrosActivos: '0',
          proveedores: '0',
          deuda: '0',
          impuestoPendiente: '0',
          otrosPasivos: '0',
          patrimonioNeto: '1000000',
        },
      }),
    ).expect(201);
    expect(c.body.openingSource).toBe('manual');
    const lista = await leer('plan-financiero', lector).expect(200);
    expect(lista.body).toHaveLength(1);
    expect(lista.body[0].resumen.meses).toBe(12);
    await leer(
      `plan-financiero/${c.body.id}/comparativa?real=0`,
      lector,
    ).expect(200);
    const lectorEscribe = await escribir('post', 'plan-financiero', plan('L'), {
      token: lector,
    });
    expect(lectorEscribe.status).toBe(403);
    const obra = (await createUserWithRole(app, admin, 'obra')).accessToken;
    problema(await leer('plan-financiero', obra), 403, 'PERMISSION_DENIED');
    problema(
      await escribir('post', 'plan-financiero', plan('P-37', { meses: 37 })),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir(
        'post',
        'plan-financiero',
        plan('P-DESC', {
          apertura: {
            caja: '1',
            clientes: '0',
            inmovilizado: '0',
            otrosActivos: '0',
            proveedores: '0',
            deuda: '0',
            impuestoPendiente: '0',
            otrosPasivos: '0',
            patrimonioNeto: '0',
          },
        }),
      ),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir(
        'post',
        `plan-financiero/${c.body.id}/aprobar`,
        {},
        {
          token: gerente,
          version: 1,
        },
      ),
      409,
      'FINANCIAL_PLAN_NOT_APPROVABLE',
    );
    problema(
      await leer(`plan-financiero/${randomUUID()}`),
      404,
      'FINANCIAL_PLAN_NOT_FOUND',
    );
    problema(
      await escribir('post', `plan-financiero/${c.body.id}/simular`, {
        decisiones: [
          { tipo: 'dividendo', importeCentimos: '100', periodo: '2030-01' },
        ],
      }),
      422,
      'FINANCIAL_PLAN_INVALID',
    );
  }, 60_000);
});
