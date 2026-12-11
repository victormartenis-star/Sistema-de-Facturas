import type { INestApplication } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { auditLog, companies, getDb, users } from '@erp/db';
import type { UserRole } from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

/**
 * Opción 4 · Fase 41 (Bloque A) — Plan de costes por centro y clase con
 * control preventivo: reparto mensual exacto en céntimos, versiones con
 * aprobación y sustitución, seguimiento que cuadra con el mayor (con obra y
 * sin obra), comprometido de pedidos abiertos, control a tres niveles en el
 * alta del pedido (con autorización de ROLES_APROBADOR), cuenta cajón, ratio
 * de compras sobre ventas, If-Match, Idempotency-Key, RBAC, rol obra
 * limitado a sus centros y aislamiento entre empresas.
 */

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

describe('Opción 4 · Fase 41: plan de costes por centro y clase', () => {
  let app: INestApplication;
  let admin: string;
  let companyId: string;
  let obraA: string;
  let obraB: string;
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);
  const clave = () => randomUUID();

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    companyId = me.c;
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    obraA = (await createProject(app, admin, { code: `PA-${u()}` })).id;
    obraB = (await createProject(app, admin, { code: `PB-${u()}` })).id;
  });

  async function centro(body: Record<string, unknown>) {
    const r = await api()
      .post('/control-analitico/centros')
      .set('Idempotency-Key', clave())
      .send(body)
      .expect(201);
    return r.body as { id: string; obraId: string | null };
  }

  async function asiento(
    fecha: string,
    lineas: Record<string, unknown>[],
  ): Promise<void> {
    await api()
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: `F41 ${u()}`, lineas })
      .expect(201);
  }

  async function plan(body: Record<string, unknown>) {
    const r = await api()
      .post('/planes-coste')
      .set('Idempotency-Key', clave())
      .send(body)
      .expect(201);
    return r.body as { id: string; version: number; estado: string };
  }

  async function lineas(
    id: string,
    version: number,
    l: Record<string, unknown>[],
  ) {
    const r = await api()
      .put(`/planes-coste/${id}/lineas`)
      .set('If-Match', String(version))
      .set('Idempotency-Key', clave())
      .send({ lineas: l });
    expect(r.status).toBe(200);
    return r.body as {
      version: number;
      totalCentimos: string;
      lineas: { clase: string; mesesCentimos: string[] }[];
    };
  }

  function aprobar(id: string, version: number, token = admin) {
    return api(token)
      .post(`/planes-coste/${id}/aprobar`)
      .set('If-Match', String(version))
      .set('Idempotency-Key', clave());
  }

  async function regla(body: Record<string, unknown>) {
    const r = await api()
      .post('/planes-coste/reglas')
      .set('Idempotency-Key', clave())
      .send(body)
      .expect(201);
    return r.body as { id: string; version: number };
  }

  async function proveedor() {
    return createContact(app, admin, {
      kind: 'proveedor',
      legalName: `Proveedor F41 ${u()}`,
      taxId: `B${String(Date.now()).slice(-8)}`,
    });
  }

  const pedido = (contactId: string, amount: number, extra = {}) =>
    api()
      .post('/purchase-orders')
      .send({
        projectId: obraA,
        contactId,
        orderDate: '2026-03-01',
        description: 'Material F41',
        amount,
        ...extra,
      });

  const auditoria = async (entityId: string) =>
    getDb()
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.companyId, companyId), eq(auditLog.entityId, entityId)),
      );

  it('ciclo del plan: reparto exacto, If-Match, idempotencia, aprobación y versión revisada', async () => {
    const est = await centro({ codigo: 'EST', nombre: 'Estructura' });
    const p = await plan({ ejercicio: 2026, nombre: 'Plan 2026' });
    expect(p.estado).toBe('borrador');

    // If-Match obligatorio y entero positivo.
    problema(
      await api().put(`/planes-coste/${p.id}/lineas`).send({ lineas: [] }),
      'PRECONDITION_REQUIRED',
      428,
    );
    problema(
      await api()
        .put(`/planes-coste/${p.id}/lineas`)
        .set('If-Match', '0')
        .send({ lineas: [] }),
      'IF_MATCH_INVALID',
      400,
    );
    // Importes numéricos (no texto en céntimos) → 400.
    const malo = await api()
      .put(`/planes-coste/${p.id}/lineas`)
      .set('If-Match', '1')
      .send({
        lineas: [
          {
            centroId: est.id,
            clase: '621',
            metodo: 'lineal',
            anualCentimos: 1,
          },
        ],
      });
    expect(malo.status).toBe(400);

    const l1 = await lineas(p.id, p.version, [
      {
        centroId: est.id,
        clase: '621',
        metodo: 'lineal',
        anualCentimos: '100005',
      },
      {
        centroId: est.id,
        clase: '625',
        metodo: 'estacional',
        anualCentimos: '1000001',
        pesos: [0, 0, 1, 1, 2, 2, 2, 0, 1, 1, 0, 0],
      },
      {
        centroId: est.id,
        clase: '629',
        metodo: 'manual',
        mesesCentimos: Array(12).fill('1000'),
      },
    ]);
    expect(l1.totalCentimos).toBe(String(100005 + 1000001 + 12000));
    const lineal = l1.lineas.find((l) => l.clase === '621')!;
    expect(lineal.mesesCentimos.slice(0, 9)).toEqual(Array(9).fill('8334'));
    expect(lineal.mesesCentimos[11]).toBe('8333');

    // Versión obsoleta → 412.
    problema(
      await api()
        .put(`/planes-coste/${p.id}/lineas`)
        .set('If-Match', String(p.version))
        .send({ lineas: [] }),
      'VERSION_CONFLICT',
      412,
    );

    // Idempotencia: misma clave y cuerpo → misma respuesta; otro cuerpo → 409.
    const k = clave();
    const a1 = await api()
      .post(`/planes-coste/${p.id}/aprobar`)
      .set('If-Match', String(l1.version))
      .set('Idempotency-Key', k)
      .expect(200);
    const a2 = await api()
      .post(`/planes-coste/${p.id}/aprobar`)
      .set('If-Match', String(l1.version))
      .set('Idempotency-Key', k)
      .expect(200);
    expect(a2.body).toEqual(a1.body);
    expect(a1.body.estado).toBe('aprobado');
    problema(
      await api()
        .put(`/planes-coste/${p.id}/lineas`)
        .set('If-Match', String(a1.body.version))
        .set('Idempotency-Key', k)
        .send({ lineas: [] }),
      'IDEMPOTENCY_KEY_REUSED',
      409,
    );

    // Aprobado: las líneas ya no se tocan.
    problema(
      await api()
        .put(`/planes-coste/${p.id}/lineas`)
        .set('If-Match', String(a1.body.version))
        .send({ lineas: [] }),
      'COST_PLAN_NOT_DRAFT',
      409,
    );

    // Revisada: parte del aprobado, copia líneas y lo sustituye al aprobarse.
    const r = await plan({
      ejercicio: 2026,
      tipo: 'revisada',
      nombre: 'Revisión 1',
      basePlanId: p.id,
    });
    const det = await api().get(`/planes-coste/${r.id}`).expect(200);
    expect(det.body.totalCentimos).toBe(l1.totalCentimos);
    expect(det.body.lineas).toHaveLength(3);
    // Seguimiento de un borrador → 409 COST_PLAN_NOT_APPROVED.
    problema(
      await api().get(`/planes-coste/${r.id}/seguimiento?mes=3`),
      'COST_PLAN_NOT_APPROVED',
      409,
    );
    const r2 = await lineas(r.id, r.version, [
      {
        centroId: est.id,
        clase: '621',
        metodo: 'lineal',
        anualCentimos: '120000',
      },
    ]);
    const ap = await aprobar(r.id, r2.version);
    expect(ap.status).toBe(200);
    const viejo = await api().get(`/planes-coste/${p.id}`).expect(200);
    expect(viejo.body.estado).toBe('sustituido');
    expect(viejo.body.sustituidoEn).toEqual(expect.any(String));
    const cmp = await api()
      .get(`/planes-coste/${p.id}/comparar?con=${r.id}`)
      .expect(200);
    expect(cmp.body.diferenciaCentimos).toBe(
      String(120000 - (100005 + 1000001 + 12000)),
    );

    // Revisada desde un borrador → 409; plan vacío → 422.
    const vacio = await plan({ ejercicio: 2026, nombre: 'Vacío' });
    problema(
      await api().post('/planes-coste').send({
        ejercicio: 2026,
        tipo: 'revisada',
        nombre: 'Mala',
        basePlanId: vacio.id,
      }),
      'COST_PLAN_NOT_APPROVED',
      409,
    );
    problema(await aprobar(vacio.id, vacio.version), 'COST_PLAN_EMPTY', 422);

    // Auditoría before/after en la misma transacción.
    const trazas = await auditoria(p.id);
    expect(trazas.map((t) => t.action).sort()).toEqual([
      'create',
      'update',
      'update',
      'update',
    ]);
    const sust = trazas.find(
      (t) => (t.newData as { estado?: string } | null)?.estado === 'sustituido',
    );
    expect(sust?.oldData).toMatchObject({ estado: 'aprobado' });
  });

  it('seguimiento: real del mayor por centro (con y sin obra), comprometido, semáforo y ratio de compras', async () => {
    const est = await centro({
      codigo: 'ALQ',
      nombre: 'Alquileres',
      cuentas: ['621'],
    });
    const ob = await centro({ codigo: 'OBA', nombre: 'Obra A', obraId: obraA });
    expect(ob.obraId).toBe(obraA);
    problema(
      await api()
        .post('/control-analitico/centros')
        .send({ codigo: 'OBA2', nombre: 'Duplicado', obraId: obraA }),
      'COST_CENTER_PROJECT_DUPLICATE',
      409,
    );
    const p = await plan({ ejercicio: 2026, nombre: 'Plan' });
    const l = await lineas(p.id, p.version, [
      {
        centroId: est.id,
        clase: '621',
        metodo: 'lineal',
        anualCentimos: '1200000',
      },
      {
        centroId: ob.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '2400000',
      },
    ]);
    await aprobar(p.id, l.version).expect(200);

    // Enero–marzo: 621 sin obra por cuenta asignada (9.500,00) y compras de la
    // obra A (6000, 15.000,00) con ventas (7050, 20.000,00).
    await asiento('2026-01-15', [
      { cuenta: '6210', debe: 3000 },
      { cuenta: '5720', haber: 3000 },
    ]);
    await asiento('2026-02-15', [
      { cuenta: '6210', debe: 3000, costCenterId: est.id },
      { cuenta: '5720', haber: 3000 },
    ]);
    await asiento('2026-03-15', [
      { cuenta: '6210', debe: 3500 },
      { cuenta: '5720', haber: 3500 },
    ]);
    await asiento('2026-03-20', [
      { cuenta: '6000', debe: 15000, projectId: obraA },
      { cuenta: '5720', haber: 15000 },
    ]);
    await asiento('2026-03-25', [
      { cuenta: '5720', debe: 20000 },
      { cuenta: '7050', haber: 20000, projectId: obraA },
    ]);
    // Abril queda fuera del seguimiento a marzo.
    await asiento('2026-04-02', [
      { cuenta: '6210', debe: 999 },
      { cuenta: '5720', haber: 999 },
    ]);
    const prov = await proveedor();
    await pedido(prov.id, 1234.56).expect(201);

    const s = await api()
      .get(`/planes-coste/${p.id}/seguimiento?mes=3`)
      .expect(200);
    const cEst = s.body.centros.find(
      (c: { centroId: string }) => c.centroId === est.id,
    );
    const cOb = s.body.centros.find(
      (c: { centroId: string }) => c.centroId === ob.id,
    );
    // Cuadra con el mayor al céntimo.
    expect(cEst.planHastaCentimos).toBe('300000');
    expect(cEst.realHastaCentimos).toBe('950000');
    expect(cEst.desviacionCentimos).toBe('650000');
    expect(cEst.semaforo).toBe('rojo');
    expect(cEst.clases[0]).toMatchObject({ clase: '621', semaforo: 'rojo' });
    expect(cOb.realHastaCentimos).toBe('1500000');
    expect(cOb.comprometidoCentimos).toBe('123456');
    expect(cOb.disponibleAnualCentimos).toBe(
      String(2400000 - 1500000 - 123456),
    );
    expect(cOb.semaforo).toBe('rojo');
    // Ratio de compras: 15.000 / 20.000 = 75 % ≤ 82 % → cumple.
    const rA = s.body.ratioCompras.obras.find(
      (o: { obraId: string }) => o.obraId === obraA,
    );
    expect(rA).toMatchObject({
      ratioBp: '7500',
      cumple: true,
      objetivoBp: '8200',
    });
    expect(s.body.totales.comprometidoCentimos).toBe('123456');

    // Recepción parcial: el albarán validado sin facturar sigue comprometido;
    // al facturarlo deja de estarlo (pasa a consumido por el mayor).
    const ped = (await api().get('/purchase-orders').expect(200))
      .body as unknown;
    const lista = (
      Array.isArray(ped) ? ped : (ped as { items: unknown[] }).items
    ) as {
      id: string;
    }[];
    const alb = await api()
      .post('/delivery-notes')
      .send({
        contactId: prov.id,
        orderId: lista[0].id,
        noteNumber: `ALB-${u()}`,
        noteDate: '2026-03-05',
        amount: 500,
      })
      .expect(201);
    await api().post(`/delivery-notes/${alb.body.id}/validar`).expect(201);
    const comp = async () =>
      (
        await api().get(`/planes-coste/${p.id}/seguimiento?mes=3`).expect(200)
      ).body.centros.find((c: { centroId: string }) => c.centroId === ob.id)
        .comprometidoCentimos as string;
    expect(await comp()).toBe('123456');
    await api()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: prov.id,
        invoiceNumber: `FC-${u()}`,
        issueDate: '2026-03-12',
        deliveryNoteIds: [alb.body.id],
        lines: [
          {
            description: 'Material',
            baseAmount: 500,
            vatPct: 21,
            projectId: obraA,
          },
        ],
      })
      .expect(201);
    expect(await comp()).toBe(String(123456 - 50000));
  });

  it('control preventivo en el pedido: avisar, bloquear, autorizar y cuenta cajón', async () => {
    const ob = await centro({ codigo: 'OBA', nombre: 'Obra A', obraId: obraA });
    const p = await plan({ ejercicio: 2026, nombre: 'Plan' });
    const l = await lineas(p.id, p.version, [
      {
        centroId: ob.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '1000000',
      },
    ]);
    const prov = await proveedor();

    // Sin regla ni plan aprobado: el pedido no se controla.
    await pedido(prov.id, 20000).expect(201);
    await aprobar(p.id, l.version).expect(200);

    // Aviso: pasa, con X-Budget-Warning y traza en auditoría del plan.
    const rg = await regla({
      tipo: 'presupuesto',
      nivel: 'avisar',
      umbralPct: '0',
    });
    const av = await pedido(prov.id, 100).expect(201);
    expect(av.headers['x-budget-warning']).toContain('COST_PLAN_EXCEEDED');
    const eventos = await auditoria(p.id);
    expect(
      eventos.some(
        (e) => (e.newData as { evento?: string } | null)?.evento === 'avisar',
      ),
    ).toBe(true);

    // Una regla activa por ámbito.
    problema(
      await api()
        .post('/planes-coste/reglas')
        .send({ tipo: 'presupuesto', nivel: 'bloquear', umbralPct: '5' }),
      'COST_CONTROL_RULE_DUPLICATE',
      409,
    );

    // Bloqueo: 422 COST_PLAN_EXCEEDED y el pedido no se crea.
    const upd = await api()
      .patch(`/planes-coste/reglas/${rg.id}`)
      .set('If-Match', String(rg.version))
      .send({ nivel: 'bloquear' })
      .expect(200);
    expect(upd.body.version).toBe(rg.version + 1);
    const gerente = (await createUserWithRole(app, admin, 'gerente'))
      .accessToken;
    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const antes = (await api().get('/purchase-orders').expect(200)).body;
    const bloq = await pedido(prov.id, 500);
    problema(bloq, 'COST_PLAN_EXCEEDED', 422);
    expect(bloq.body.autorizable).toBe(true);
    const despues = (await api().get('/purchase-orders').expect(200)).body;
    expect(JSON.stringify(despues)).toBe(JSON.stringify(antes));

    // El rechazo queda auditado aunque la operación se deshaga.
    const trazas = await auditoria(p.id);
    expect(
      trazas.some(
        (e) => (e.newData as { evento?: string } | null)?.evento === 'bloquear',
      ),
    ).toBe(true);

    // Autoriza un rol de ROLES_APROBADOR (administración): pasa con aviso.
    const aut = await api(adm)
      .post('/purchase-orders')
      .send({
        projectId: obraA,
        contactId: prov.id,
        orderDate: '2026-03-01',
        description: 'Autorizado',
        amount: 500,
        autorizarExcesoPlan: true,
      })
      .expect(201);
    expect(aut.headers['x-budget-warning']).toContain('COST_PLAN_EXCEEDED');

    // Consulta previa: comprometido = pedidos abiertos (20.000 + 1 + 5 €).
    const cp = await api(gerente)
      .post('/planes-coste/control-preventivo')
      .send({ fecha: '2026-03-10', importeCentimos: '1', obraId: obraA })
      .expect(200);
    expect(cp.body.presupuesto).toMatchObject({
      planCentimos: '1000000',
      comprometidoCentimos: String(2000000 + 10000 + 50000),
      resultado: 'bloquear',
    });
    expect(cp.body.codigos).toContain('COST_PLAN_EXCEEDED');

    // Cuenta cajón: 629 por encima de 500,00 → aviso.
    await regla({
      tipo: 'cuenta_cajon',
      nivel: 'avisar',
      clase: '629',
      umbralCentimos: '50000',
    });
    const caj = await api()
      .post('/planes-coste/control-preventivo')
      .send({
        fecha: '2026-03-10',
        importeCentimos: '60000',
        centroId: ob.id,
        cuenta: '6290001',
        autorizar: true,
      })
      .expect(200);
    expect(caj.body.cuentaCajon).toMatchObject({
      resultado: 'avisar',
      prefijo: '629',
      excesoCentimos: '10000',
    });
    // El admin autoriza el exceso de presupuesto en la consulta.
    expect(caj.body.presupuesto.resultado).toBe('autorizado');
    expect(caj.body.codigos).toEqual(
      expect.arrayContaining([
        'COST_PLAN_EXCEEDED',
        'COST_PLAN_CATCH_ALL_ACCOUNT',
      ]),
    );
  });

  it('RBAC, rol obra limitado a sus centros y aislamiento entre empresas', async () => {
    const oa = await centro({ codigo: 'OBA', nombre: 'Obra A', obraId: obraA });
    const obb = await centro({
      codigo: 'OBB',
      nombre: 'Obra B',
      obraId: obraB,
    });
    const p = await plan({ ejercicio: 2026, nombre: 'Plan' });
    const l = await lineas(p.id, p.version, [
      {
        centroId: oa.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '120000',
      },
      {
        centroId: obb.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '240000',
      },
    ]);
    await aprobar(p.id, l.version).expect(200);

    const obra = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;

    // Mutaciones solo dirección.
    problema(
      await api(obra)
        .post('/planes-coste')
        .send({ ejercicio: 2027, nombre: 'X' }),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await api(adm)
        .post('/planes-coste')
        .send({ ejercicio: 2027, nombre: 'X' }),
      'PERMISSION_DENIED',
      403,
    );
    problema(
      await api(lector)
        .post('/planes-coste/control-preventivo')
        .send({ fecha: '2026-03-01', importeCentimos: '1', obraId: obraA }),
      // El perfil de solo lectura se corta antes de @Roles.
      'READ_ONLY_PROFILE',
      403,
    );

    // El rol obra solo ve el centro de su obra, y el total de ese centro.
    const det = await api(obra).get(`/planes-coste/${p.id}`).expect(200);
    expect(
      det.body.lineas.map((x: { centroId: string }) => x.centroId),
    ).toEqual([oa.id]);
    expect(det.body.totalCentimos).toBe('120000');
    expect(det.body.notas).toBeNull();
    const lista = await api(obra).get('/planes-coste').expect(200);
    expect(lista.body).toEqual([
      expect.objectContaining({ id: p.id, totalCentimos: '120000' }),
    ]);
    expect(
      (await api().get(`/planes-coste/${p.id}`).expect(200)).body.totalCentimos,
    ).toBe('360000');
    const seg = await api(obra)
      .get(`/planes-coste/${p.id}/seguimiento?mes=6`)
      .expect(200);
    expect(
      seg.body.centros.map((c: { centroId: string }) => c.centroId),
    ).toEqual([oa.id]);
    expect(seg.body.totales.planHastaCentimos).toBe('60000');
    problema(
      await api(obra)
        .post('/planes-coste/control-preventivo')
        .send({ fecha: '2026-03-01', importeCentimos: '1', centroId: obb.id }),
      'COST_CENTER_NOT_FOUND',
      404,
    );
    problema(
      await api(obra)
        .post('/planes-coste/control-preventivo')
        .send({ fecha: '2026-03-01', importeCentimos: '1', obraId: obraB }),
      'PROJECT_NOT_FOUND',
      404,
    );
    await api(obra)
      .post('/planes-coste/control-preventivo')
      .send({ fecha: '2026-03-01', importeCentimos: '1', obraId: obraA })
      .expect(200);

    // Otra empresa: 404 sin filtrar el plan ni sus centros.
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'F41 · Otra',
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
        fullName: 'F41',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    const intruso = signJwt(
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
    problema(
      await api(intruso).get(`/planes-coste/${p.id}`),
      'COST_PLAN_NOT_FOUND',
      404,
    );
    problema(
      await api(intruso)
        .put(`/planes-coste/${p.id}/lineas`)
        .set('If-Match', '1')
        .send({ lineas: [] }),
      'COST_PLAN_NOT_FOUND',
      404,
    );
    expect((await api(intruso).get('/planes-coste').expect(200)).body).toEqual(
      [],
    );
    // Su plan no puede apuntar a centros de la primera empresa.
    const pAjeno = await api(intruso)
      .post('/planes-coste')
      .send({ ejercicio: 2026, nombre: 'Ajeno' })
      .expect(201);
    problema(
      await api(intruso)
        .put(`/planes-coste/${pAjeno.body.id}/lineas`)
        .set('If-Match', '1')
        .send({
          lineas: [
            {
              centroId: oa.id,
              clase: '6',
              metodo: 'lineal',
              anualCentimos: '1',
            },
          ],
        }),
      'COST_CENTER_NOT_FOUND',
      404,
    );
  });

  it('Bloque B: centro de cada línea, aviso de obra con bloqueo del plan y cuenta cajón en facturas', async () => {
    const estructura = await centro({ codigo: 'EST', nombre: 'Estructura' });
    const ob = await centro({ codigo: 'OBA', nombre: 'Obra A', obraId: obraA });
    const p = await plan({ ejercicio: 2026, nombre: 'Plan' });
    const l = await lineas(p.id, p.version, [
      {
        centroId: estructura.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '120000',
      },
      {
        centroId: ob.id,
        clase: '6',
        metodo: 'lineal',
        anualCentimos: '100000000',
      },
    ]);
    await aprobar(p.id, l.version).expect(200);
    await regla({
      tipo: 'presupuesto',
      nivel: 'bloquear',
      centroId: estructura.id,
      umbralPct: '0',
    });
    const prov = await proveedor();
    const conLineas = (lineasPedido: Record<string, unknown>[]) =>
      api().post('/compras/pedidos').set('Idempotency-Key', clave()).send({
        projectId: obraA,
        contactId: prov.id,
        fecha: '2026-03-01',
        descripcion: 'Mixto F41',
        lineas: lineasPedido,
      });

    // La línea cargada a estructura se controla contra su centro (1.200 €).
    const bloq = await conLineas([
      {
        tipo: 'servicio',
        descripcion: 'Software',
        cantidad: 1,
        precioUnitario: 1500,
        costCenterId: estructura.id,
      },
      {
        tipo: 'servicio',
        descripcion: 'Grúa',
        cantidad: 1,
        precioUnitario: 10,
      },
    ]);
    problema(bloq, 'COST_PLAN_EXCEEDED', 422);
    expect(bloq.body.centroId).toBe(estructura.id);
    // Lo mismo, imputado a la obra (con holgura), pasa.
    await conLineas([
      {
        tipo: 'servicio',
        descripcion: 'Grúa',
        cantidad: 1,
        precioUnitario: 1500,
      },
    ]).expect(201);

    // Aviso del presupuesto de obra + bloqueo del plan en el mismo pedido:
    // 422 de negocio, no 503 por la cadena de auditoría.
    const budget = await createBudget(app, admin, obraA);
    await addBudgetItem(app, admin, budget.id, { unitPrice: 1, quantity: 1 });
    await activateBudget(app, admin, budget.id);
    await api()
      .put(`/projects/${obraA}/control-presupuestario`)
      .send({ modo: 'aviso' })
      .expect(200);
    const ambos = await conLineas([
      {
        tipo: 'servicio',
        descripcion: 'Software',
        cantidad: 1,
        precioUnitario: 1500,
        costCenterId: estructura.id,
      },
    ]);
    problema(ambos, 'COST_PLAN_EXCEEDED', 422);
    // El rechazo se audita tras el rollback (asíncrono): espera breve.
    let bloqueos = 0;
    for (let i = 0; i < 20 && bloqueos < 2; i++) {
      bloqueos = (await auditoria(p.id)).filter(
        (e) => (e.newData as { evento?: string } | null)?.evento === 'bloquear',
      ).length;
      if (bloqueos < 2) await new Promise((r) => setTimeout(r, 100));
    }
    expect(bloqueos).toBe(2);
    const integridad = await api().get('/audit/verify-integrity').expect(200);
    expect(integridad.body.integra).toBe(true);

    // Cuenta cajón en la factura de compra (6000 por encima de 500,00 €).
    const rc = await regla({
      tipo: 'cuenta_cajon',
      nivel: 'avisar',
      clase: '600',
      umbralCentimos: '50000',
    });
    const factura = (base: number, extra = {}) =>
      api()
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: prov.id,
          invoiceNumber: `F41-${u()}`,
          issueDate: '2026-03-05',
          lines: [
            { description: 'Material', baseAmount: base, projectId: obraA },
          ],
          ...extra,
        });
    const bajo = await factura(400).expect(201);
    expect(bajo.headers['x-budget-warning']).toBeUndefined();
    const aviso = await factura(600).expect(201);
    expect(aviso.headers['x-budget-warning']).toContain(
      'COST_PLAN_CATCH_ALL_ACCOUNT',
    );
    expect(aviso.headers['x-budget-warning']).toContain('exceso=10000');
    // Las ventas no se controlan.
    const cliente = await createContact(app, admin, {
      kind: 'cliente',
      legalName: `Cliente F41 ${u()}`,
    });
    const venta = await api()
      .post('/invoices')
      .send({
        kind: 'venta',
        contactId: cliente.id,
        invoiceNumber: `V41-${u()}`,
        issueDate: '2026-03-05',
        lines: [{ description: 'Cert.', baseAmount: 9000, projectId: obraA }],
      })
      .expect(201);
    expect(venta.headers['x-budget-warning']).toBeUndefined();

    // Bloqueo: 422 y la factura no se crea; editar un borrador también se controla.
    await api()
      .patch(`/planes-coste/reglas/${rc.id}`)
      .set('If-Match', String(rc.version))
      .send({ nivel: 'bloquear' })
      .expect(200);
    const antes = (await api().get('/invoices?kind=compra').expect(200)).body
      .length;
    const cajon = await factura(600);
    problema(cajon, 'COST_PLAN_CATCH_ALL_ACCOUNT', 422);
    expect(cajon.body.autorizable).toBe(true);
    expect(
      (await api().get('/invoices?kind=compra').expect(200)).body,
    ).toHaveLength(antes);
    const edit = await api()
      .patch(`/invoices/${bajo.body.id}`)
      .set('If-Match', String(bajo.body.version))
      .send({
        lines: [{ description: 'Material', baseAmount: 700, projectId: obraA }],
      });
    problema(edit, 'COST_PLAN_CATCH_ALL_ACCOUNT', 422);
    // El aprobador (administración) puede autorizarlo: pasa con aviso.
    const adm = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const aut = await api(adm)
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: prov.id,
        invoiceNumber: `F41-${u()}`,
        issueDate: '2026-03-05',
        lines: [{ description: 'Material', baseAmount: 600, projectId: obraA }],
        autorizarExcesoPlan: true,
      })
      .expect(201);
    expect(aut.headers['x-budget-warning']).toContain(
      'COST_PLAN_CATCH_ALL_ACCOUNT',
    );
  });
});
