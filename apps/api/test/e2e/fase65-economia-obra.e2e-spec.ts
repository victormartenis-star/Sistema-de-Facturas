import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import { auditLog, getDb, projects, users } from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import {
  conClientePg,
  crearEmpresa,
  limpiarEmpresasExtra,
} from './audit-test-utils';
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

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
}

// Cifras sintéticas; el mes de corte ya ha terminado.
const MES = '2026-11';
type Op = { token?: string; version?: number; clave?: string };

describe('Fase 65 · Rentabilidad integral por obra y comité', () => {
  let app: INestApplication;
  let admin: string, gerente: string, administracion: string;
  let companyId: string;

  const escribir = (
    metodo: 'post' | 'put',
    url: string,
    d: object = {},
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](`/obras/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/obras/${url}`);

  /** Obra en curso con contrato, presupuesto de coste y una certificación. */
  async function obra(contrato: number, presupuesto: number, pct = 20) {
    const o = await createProject(app, admin, { contractAmount: contrato });
    const b = await createBudget(app, admin, o.id);
    await addBudgetItem(app, admin, b.id, {
      unitPrice: 10,
      quantity: presupuesto / 10,
    });
    await activateBudget(app, admin, b.id);
    const c = await authed(app, admin)
      .post('/certifications')
      .send({ projectId: o.id, certDate: '2026-06-15', cumulativePct: pct })
      .expect(201);
    return { id: o.id as string, certId: c.body.id as string };
  }

  async function estadoObra(id: string, status: string) {
    const p = await authed(app, admin).get(`/projects/${id}`).expect(200);
    await authed(app, admin)
      .patch(`/projects/${id}`)
      .set('If-Match', `"${p.body.version}"`)
      .send({ status })
      .expect(200);
  }

  async function tokenAjeno() {
    const ajena = await crearEmpresa('Empresa ajena sintética');
    const [u] = await getDb()
      .insert(users)
      .values({
        companyId: ajena,
        email: `ajeno-${randomUUID()}@example.test`,
        fullName: 'Usuario ajeno',
        role: 'admin',
        passwordHash: 'x',
      })
      .returning();
    const iat = Math.trunc(Date.now() / 1000);
    return signJwt(
      {
        sub: u.id,
        companyId: ajena,
        email: u.email,
        role: 'admin',
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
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
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('ficha, cascada y cartera: la suma de las obras es el total', async () => {
    const a = await obra(100_000, 110_000);
    const b = await obra(200_000, 160_000, 50);
    const f = (await leer(`${b.id}/economia?periodo=${MES}`).expect(200)).body;
    expect(f.magnitudes).toMatchObject({
      contrato: '20000000',
      presupuestoCoste: '16000000',
      ejecutada: '10000000',
    });
    expect(f.margenFinObra).toBe('4000000');
    expect(f.cartera.pendiente).toBe('10000000');
    expect(f.curvas).toBeDefined();
    expect(f.cascada.length).toBeGreaterThan(0);

    const c = (await leer(`economia/cartera?periodo=${MES}`).expect(200)).body;
    expect(
      c.obras.map((o: { obra: { id: string } }) => o.obra.id).sort(),
    ).toEqual([a.id, b.id].sort());
    const suma = c.obras.reduce(
      (s: bigint, o: { cartera: { pendiente: string } }) =>
        s + BigInt(o.cartera.pendiente),
      0n,
    );
    expect(c.total.cartera).toBe(suma.toString());
    expect(c.total.cartera).toBe('18000000');
    expect(c.total.margenFinObra).toBe(String(-1_000_000 + 4_000_000));

    const r = (await leer(`economia/rentabilidad?periodo=${MES}`).expect(200))
      .body;
    expect(r.total).toBeDefined();

    // Un mes que aún no ha llegado se rechaza.
    problema(
      await leer(`${b.id}/economia?periodo=2099-01`),
      400,
      'ECONOMY_PERIOD_IN_FUTURE',
    );
  });

  it('perfil: If-Match, idempotencia y cliente de la empresa', async () => {
    const a = await obra(100_000, 80_000);
    const cliente = await createContact(app, admin);
    const d = {
      tipologia: 'residencial',
      clienteId: cliente.id,
      ventaOfertaCentimos: '10500000',
      costeEstudioCentimos: '9000000',
      objetivoMargenPb: 1200,
    };
    const clave = randomUUID();
    const p = await escribir('put', `${a.id}/economia/perfil`, d, { clave });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ version: 1, tipologia: d.tipologia });
    // Repetir con la misma clave devuelve lo mismo; con otro cuerpo, 409.
    const otra = await escribir('put', `${a.id}/economia/perfil`, d, { clave });
    expect(otra.body.id).toBe(p.body.id);
    problema(
      await escribir(
        'put',
        `${a.id}/economia/perfil`,
        { ...d, objetivoMargenPb: 900 },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    // Corregir exige la versión.
    expect((await escribir('put', `${a.id}/economia/perfil`, d)).status).toBe(
      428,
    );
    problema(
      await escribir('put', `${a.id}/economia/perfil`, d, { version: 7 }),
      409,
      'VERSION_CONFLICT',
    );
    await escribir('put', `${a.id}/economia/perfil`, d, { version: 1 }).expect(
      200,
    );
    // El jefe de obra no edita el perfil.
    const obraTk = (await createObraUser(app, admin, [a.id])).tokens
      .accessToken;
    expect(
      (await escribir('put', `${a.id}/economia/perfil`, d, { token: obraTk }))
        .status,
    ).toBe(403);
    const f = (await leer(`${a.id}/economia?periodo=${MES}`).expect(200)).body;
    expect(f.cascada[0]).toMatchObject({ escalon: 'estudio' });
  });

  it('riesgos: pérdida prevista con provisión, reconocer y reevaluar', async () => {
    const a = await obra(100_000, 110_000);
    const f = (await leer(`${a.id}/economia`).expect(200)).body;
    expect(BigInt(f.provision.necesaria)).toBeGreaterThan(0n);

    const e = await escribir('post', 'economia/riesgos/evaluar').expect(201);
    expect(e.body.abiertas).toBeGreaterThan(0);
    const lista = (await leer('economia/riesgos').expect(200)).body;
    const perdida = lista.find(
      (x: { tipo: string }) => x.tipo === 'perdida_prevista',
    );
    expect(perdida).toMatchObject({
      projectId: a.id,
      severidad: 'alta',
      estado: 'abierta',
    });
    // Reevaluar sin cambios no abre ni duplica nada.
    const otra = await escribir('post', 'economia/riesgos/evaluar').expect(201);
    expect(otra.body).toMatchObject({ abiertas: 0, resueltas: 0 });

    const motivo = { motivo: 'Reclamación al cliente en curso' };
    expect(
      (
        await escribir(
          'post',
          `economia/riesgos/${perdida.id}/reconocer`,
          motivo,
        )
      ).status,
    ).toBe(428);
    problema(
      await escribir(
        'post',
        `economia/riesgos/${perdida.id}/reconocer`,
        motivo,
        { version: 9 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const r = await escribir(
      'post',
      `economia/riesgos/${perdida.id}/reconocer`,
      motivo,
      { version: perdida.version, token: gerente },
    ).expect(201);
    expect(r.body).toMatchObject({
      estado: 'reconocida',
      motivo: motivo.motivo,
    });
    problema(
      await escribir(
        'post',
        `economia/riesgos/${perdida.id}/reconocer`,
        motivo,
        { version: r.body.version },
      ),
      409,
      'RISK_FLAG_NOT_OPEN',
    );
    const audit = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          eq(auditLog.entityType, 'project_risk_flag'),
        ),
      );
    // La reevaluación sin cambios no deja rastro: evaluar y reconocer.
    expect(audit).toHaveLength(2);
  });

  it('comité: comentario, congelación inmutable y 409 al repetir', async () => {
    const a = await obra(100_000, 90_000);
    const b = await obra(50_000, 40_000);
    const obraTk = (await createObraUser(app, admin, [a.id])).tokens
      .accessToken;
    const texto = { comentario: 'Avance según planning; sin incidencias.' };
    const c = await escribir(
      'put',
      `${a.id}/economia/comite/${MES}/comentario`,
      texto,
      { token: obraTk },
    ).expect(200);
    expect(c.body).toMatchObject({ version: 1, comentario: texto.comentario });
    // El jefe de obra no comenta obras ajenas ni congela.
    problema(
      await escribir(
        'put',
        `${b.id}/economia/comite/${MES}/comentario`,
        texto,
        { token: obraTk },
      ),
      404,
      'PROJECT_NOT_FOUND',
    );
    expect(
      (await escribir('post', `economia/comite/${MES}`, {}, { token: obraTk }))
        .status,
    ).toBe(403);
    expect(
      (
        await escribir(
          'post',
          `economia/comite/${MES}`,
          {},
          { token: administracion },
        )
      ).status,
    ).toBe(403);

    const p = await escribir(
      'post',
      `economia/comite/${MES}`,
      {},
      {
        token: gerente,
      },
    ).expect(201);
    expect(p.body).toMatchObject({ periodo: MES, obras: 2 });
    expect(p.body.huella).toMatch(/^[0-9a-f]{64}$/);
    problema(
      await escribir('post', `economia/comite/${MES}`, {}, { token: gerente }),
      409,
      'COMMITTEE_ALREADY_FROZEN',
    );
    problema(
      await escribir(
        'put',
        `${a.id}/economia/comite/${MES}/comentario`,
        texto,
        { token: obraTk, version: 1 },
      ),
      409,
      'COMMITTEE_ALREADY_FROZEN',
    );

    const todo = (await leer(`economia/comite/${MES}`).expect(200)).body;
    expect(todo).toMatchObject({ congelado: true, huella: p.body.huella });
    expect(todo.fichas).toHaveLength(2);
    const fa = todo.fichas.find(
      (x: { projectId: string }) => x.projectId === a.id,
    );
    expect(fa.comentario).toBe(texto.comentario);
    expect(fa.ficha.magnitudes.contrato).toBe('10000000');
    // Quien solo ve una obra recibe su ficha y unos totales parciales.
    const suyo = (await leer(`economia/comite/${MES}`, obraTk).expect(200))
      .body;
    expect(suyo.huella).toBeNull();
    expect(suyo.fichas).toHaveLength(1);
    expect(suyo.resumen).toMatchObject({ obras: 1, parcial: true });

    // La base de datos tampoco deja tocar lo congelado.
    await expect(
      conClientePg((pg) =>
        pg.query(
          `update project_committee_packages set fingerprint = repeat('0', 64)`,
        ),
      ),
    ).rejects.toThrow();
    await expect(
      conClientePg((pg) =>
        pg.query(
          `update project_economics_snapshots set comment = 'cambiado' where project_id = $1`,
          [a.id],
        ),
      ),
    ).rejects.toThrow();
  });

  it('aislamiento entre empresas y perímetro del jefe de obra', async () => {
    const a = await obra(100_000, 90_000);
    const b = await obra(80_000, 60_000);
    const ajeno = await tokenAjeno();
    problema(await leer(`${a.id}/economia`, ajeno), 404, 'PROJECT_NOT_FOUND');
    const cartera = (await leer('economia/cartera', ajeno).expect(200)).body;
    expect(cartera.obras).toEqual([]);
    expect(cartera.total.cartera).toBe('0');

    const obraTk = (await createObraUser(app, admin, [a.id])).tokens
      .accessToken;
    const suya = (await leer('economia/cartera', obraTk).expect(200)).body;
    expect(suya.obras.map((o: { obra: { id: string } }) => o.obra.id)).toEqual([
      a.id,
    ]);
    problema(await leer(`${b.id}/economia`, obraTk), 404, 'PROJECT_NOT_FOUND');
    expect(
      (await leer(`economia/riesgos?projectId=${b.id}`, obraTk)).status,
    ).toBe(404);
  });

  it('cierre: obra finalizada, SoD al aprobar y paso a garantía', async () => {
    const a = await obra(100_000, 90_000, 100);
    const lecciones = {
      lecciones: 'Planificar antes los acopios de estructura.',
    };
    problema(
      await escribir('put', `${a.id}/economia/cierre`, lecciones),
      409,
      'PROJECT_NOT_FINISHED',
    );
    await estadoObra(a.id, 'finalizada');
    const propuesta = (await leer(`${a.id}/economia/cierre`).expect(200)).body;
    expect(propuesta.estado).toBeNull();

    const c = await escribir('put', `${a.id}/economia/cierre`, lecciones, {
      token: gerente,
    }).expect(200);
    expect(c.body).toMatchObject({ estado: 'borrador', version: 1 });
    expect(
      (await escribir('post', `${a.id}/economia/cierre/aprobar`, {})).status,
    ).toBe(428);
    problema(
      await escribir(
        'post',
        `${a.id}/economia/cierre/aprobar`,
        {},
        {
          token: gerente,
          version: 1,
        },
      ),
      403,
      'SOD_CONFLICT',
    );
    expect(
      (
        await escribir(
          'post',
          `${a.id}/economia/cierre/aprobar`,
          {},
          {
            token: administracion,
            version: 1,
          },
        )
      ).status,
    ).toBe(403);
    const ok = await escribir(
      'post',
      `${a.id}/economia/cierre/aprobar`,
      {},
      {
        version: 1,
      },
    ).expect(201);
    expect(ok.body).toMatchObject({ estado: 'aprobada', version: 2 });
    const [p] = await getDb()
      .select({ status: projects.status })
      .from(projects)
      .where(eq(projects.id, a.id));
    expect(p.status).toBe('garantia');
    problema(
      await escribir('put', `${a.id}/economia/cierre`, lecciones, {
        version: 2,
      }),
      409,
      'PROJECT_NOT_FINISHED',
    );
    await expect(
      conClientePg((pg) =>
        pg.query(`update project_closeouts set lessons = 'otra cosa distinta'`),
      ),
    ).rejects.toThrow();
  });
});
