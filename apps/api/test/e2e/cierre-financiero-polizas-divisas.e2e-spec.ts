import type { INestApplication } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { auditLog, bankTransactions, companies, getDb, users } from '@erp/db';
import {
  addDays,
  centsToNumeric,
  daysBetween,
  flujosInteresesPolizas,
  hoyMadrid,
  type CockpitCierreDto,
  type LiquidezDto,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

function mesMas(hoy: string, n: number) {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return { ejercicio: Math.floor(total / 12), mes: (total % 12) + 1 };
}
const dia1 = (p: { ejercicio: number; mes: number }) =>
  `${p.ejercicio}-${String(p.mes).padStart(2, '0')}-01`;
const euros = (c: bigint) => Number(centsToNumeric(c));

describe('Opción 3 · Fase 38.2 · Intereses de pólizas en liquidez y checklist financiero del cierre', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let obraId: string;
  let otro: string;
  let empresaId: string;
  let polizaId: string;
  const hoy = hoyMadrid();
  const pm = mesMas(hoy, -1);
  const m0 = mesMas(hoy, 0);
  const D = daysBetween(dia1(pm), dia1(m0));
  const vencimiento = addDays(dia1(pm), 800);
  const api = (token = admin) => authed(app, token);
  const cockpit = async (token = admin) =>
    (await api(token).get(`/cierre/${pm.ejercicio}/${pm.mes}`).expect(200))
      .body as CockpitCierreDto;
  const tarea = (c: CockpitCierreDto, codigo: string) =>
    c.tareas.find((t) => t.codigo === codigo)!;
  const intereses = (d: LiquidezDto) =>
    d.horizontes[d.horizontes.length - 1].porCategoria.intereses_polizas
      .salidas;

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Fase 38.2 · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otra,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Fase 38.2',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: ajeno,
        companyId: otra,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    obraId = (await createProject(app, admin)).id;
    obraUser = (await createObraUser(app, admin, [obraId])).tokens.accessToken;
    otro = await intruso();
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    empresaId = me.c;
    // 36.000,00 € dispuestos al 3,6 %: 3,60 € al día (base 360).
    polizaId = (
      await api()
        .post('/tesoreria/polizas')
        .set('Idempotency-Key', randomUUID())
        .send({
          entidad: 'Banco Uno',
          referencia: 'POL-A',
          limite: 100000,
          dispuesto: 36000,
          inicio: dia1(pm),
          vencimiento,
          tipoInteresPct: 3.6,
        })
        .expect(201)
    ).body.id as string;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) liquidez: intereses pendientes y previstos como salidas, supuesto guardado con If-Match y auditoría', async () => {
    const hasta = addDays(hoy, 90);
    const esperado = flujosInteresesPolizas({
      desde: hoy,
      hasta,
      base: 360,
      polizas: [
        {
          creditLineId: polizaId,
          referencia: 'POL-A',
          entidad: 'Banco Uno',
          tipoInteres: '3.600',
          inicio: dia1(pm),
          vencimiento,
          dispuestoActual: 3_600_000n,
          movimientos: [],
          liquidadoHasta: null,
        },
      ],
    });
    expect(esperado.total).toBeGreaterThan(0n);
    const ruta = '/tesoreria/liquidez?horizontes=7,90';
    const d0 = (await api(lector).get(ruta).expect(200)).body as LiquidezDto;
    expect(d0.supuestos.interesesPolizas).toBe(true);
    expect(intereses(d0)).toBe(euros(esperado.total));
    // El devengado sin liquidar desde el inicio se paga a fin de este mes.
    expect(esperado.flujos[0].pendiente).toBe(
      BigInt(360 * daysBetween(dia1(pm), hoy)),
    );

    // Supuesto: no restar intereses (alta sin If-Match, versión 1).
    const cfg = (
      await api().get('/tesoreria/liquidez/configuracion').expect(200)
    ).body as Record<string, unknown>;
    expect(cfg).toMatchObject({ interesesPolizas: true, version: 0 });
    const datos = {
      horizontes: '7,90',
      plazoCobroDias: 60,
      plazoPagoDias: 60,
      pesimistaCobrosPct: 80,
      pesimistaRetrasoDias: 30,
      optimistaComprasPct: 90,
    };
    problema(
      await api(lector)
        .put('/tesoreria/liquidez/configuracion')
        .send({ ...datos, interesesPolizas: false }),
      'READ_ONLY_PROFILE',
      403,
    );
    const c1 = await api()
      .put('/tesoreria/liquidez/configuracion')
      .set('Idempotency-Key', randomUUID())
      .send({ ...datos, interesesPolizas: false });
    expect([200, 201]).toContain(c1.status);
    expect(c1.body).toMatchObject({ interesesPolizas: false, version: 1 });
    const d1 = (await api().get('/tesoreria/liquidez').expect(200))
      .body as LiquidezDto;
    expect(d1.supuestos).toMatchObject({
      interesesPolizas: false,
      origen: 'configuracion',
    });
    expect(intereses(d1)).toBe(0);
    // Edición: If-Match obligatorio (428), entero positivo (400) y vigente
    // (409 VERSION_CONFLICT, contrato de la Fase 15).
    expect(
      (
        await api()
          .put('/tesoreria/liquidez/configuracion')
          .send({ ...datos, interesesPolizas: true })
      ).status,
    ).toBe(428);
    expect(
      (
        await api()
          .put('/tesoreria/liquidez/configuracion')
          .set('If-Match', '"9"')
          .send({ ...datos, interesesPolizas: true })
      ).body,
    ).toMatchObject({ errorCode: 'VERSION_CONFLICT', versionActual: 1 });
    expect(
      (
        await api()
          .put('/tesoreria/liquidez/configuracion')
          .set('If-Match', '"0"')
          .send({ ...datos, interesesPolizas: true })
      ).status,
    ).toBe(400);
    const c2 = await api()
      .put('/tesoreria/liquidez/configuracion')
      .set('If-Match', '"1"')
      .send({ ...datos, interesesPolizas: true })
      .expect(200);
    expect(c2.body).toMatchObject({ interesesPolizas: true, version: 2 });
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'liquidity_settings'),
          eq(auditLog.action, 'update'),
        ),
      )
      .orderBy(desc(auditLog.sequenceNumber))
      .limit(1);
    expect(aud).toMatchObject({
      oldData: { interesesPolizas: false },
      newData: [{ campo: 'interesesPolizas', antes: false, despues: true }],
    });

    // Obra: sin pólizas; otra empresa: sin intereses.
    problema(
      await api(obraUser).get('/tesoreria/liquidez'),
      'PROJECT_ACCESS_DENIED',
      403,
    );
    const dObra = (
      await api(obraUser)
        .get(`/tesoreria/liquidez?projectId=${obraId}`)
        .expect(200)
    ).body as LiquidezDto;
    expect(intereses(dObra)).toBe(0);
    const dOtra = (await api(otro).get('/tesoreria/liquidez').expect(200))
      .body as LiquidezDto;
    expect(intereses(dOtra)).toBe(0);
  });

  it('(b) cockpit: el devengo de intereses es obligatorio y se cumple al aprobarlo (SoD)', async () => {
    problema(
      await api(obraUser).get(`/cierre/${pm.ejercicio}/${pm.mes}`),
      'PERMISSION_DENIED',
      403,
    );
    const c0 = await cockpit(lector);
    expect(c0.tareas).toHaveLength(24);
    const t0 = tarea(c0, 'devengo_intereses_polizas');
    expect(t0).toMatchObject({
      tipo: 'automatica',
      obligatoria: true,
      admiteExcepcion: true,
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle: '1 póliza(s) con intereses sin devengar',
        incidencias: 1,
        importe: euros(BigInt(360 * D)),
      },
    });
    // Sin cuentas en divisa: la revaloración no aplica.
    expect(tarea(c0, 'revaloracion_divisas')).toMatchObject({
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle: 'Sin saldos en divisa que revalorar',
      },
    });

    const per = `/devengo-intereses-polizas/periodos/${pm.ejercicio}/${pm.mes}`;
    const dev = (
      await api(administracion)
        .post(`${per}/devengos`)
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(201)
    ).body as { id: string };
    problema(
      await api(administracion)
        .post(`/devengo-intereses-polizas/devengos/${dev.id}/aprobar`)
        .set('If-Match', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    // Borrador: el control sigue pendiente.
    expect(tarea(await cockpit(), 'devengo_intereses_polizas').satisfecha).toBe(
      false,
    );
    await api(gerente)
      .post(`/devengo-intereses-polizas/devengos/${dev.id}/aprobar`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(tarea(await cockpit(), 'devengo_intereses_polizas')).toMatchObject({
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle: `Devengo de intereses aprobado (${centsToNumeric(BigInt(360 * D))} €)`,
      },
    });
    // Otra empresa: sin pólizas, el control está en orden.
    expect(
      tarea(await cockpit(otro), 'devengo_intereses_polizas'),
    ).toMatchObject({
      satisfecha: true,
      automatico: { estado: 'ok' },
    });
  });

  it('(c) cockpit: la revaloración exige tipo de cierre y aprobación con saldo en divisa', async () => {
    const usd = (
      await api()
        .post('/treasury/cuentas')
        .send({ name: 'Cuenta USD', currency: 'USD' })
        .expect(201)
    ).body.id as string;
    // 1.000,00 USD cobrados a 1,25 → 800,00 € históricos.
    await getDb()
      .insert(bankTransactions)
      .values({
        companyId: empresaId,
        bankAccountId: usd,
        transactionDate: dia1(pm),
        amount: '800.00',
        currency: 'USD',
        originalAmount: '1000.00',
        exchangeRate: '1.25',
        concept: 'Cobro USD Fase 38.2',
      });
    expect(tarea(await cockpit(), 'revaloracion_divisas')).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle: 'Falta tipo de cierre para: USD',
        incidencias: 1,
        importe: null,
      },
    });
    const per = `/revaloracion-divisas/periodos/${pm.ejercicio}/${pm.mes}`;
    await api()
      .put(`${per}/tipos/USD`)
      .set('Idempotency-Key', randomUUID())
      .send({ tipo: '1.00' })
      .expect(200);
    // 1.000,00 € al cierre − 800,00 € → +200,00 € sin revalorar.
    expect(tarea(await cockpit(), 'revaloracion_divisas')).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle: '1 cuenta(s) en divisa sin revalorar',
        importe: 200,
      },
    });
    const rev = (
      await api(administracion)
        .post(`${per}/revaloraciones`)
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(201)
    ).body as { id: string };
    problema(
      await api(administracion)
        .post(`/revaloracion-divisas/revaloraciones/${rev.id}/aprobar`)
        .set('If-Match', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    await api(gerente)
      .post(`/revaloracion-divisas/revaloraciones/${rev.id}/aprobar`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(tarea(await cockpit(), 'revaloracion_divisas')).toMatchObject({
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle: 'Revaloración aprobada (neto 200.00 €)',
      },
    });

    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
