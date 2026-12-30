import { hoyMadrid } from '@erp/shared';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  authed,
  createContact,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  ifMatch,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Fase 29 — analítica ejecutiva: EVM por obra y periodo (AC = 0, PV sin
 * plan, sobrecoste), cuadro ejecutivo con perímetro de obras, semáforos y
 * concentraciones, y escenarios what-if que nunca tocan datos reales
 * (If-Match, Idempotency-Key, auditoría antes/después y reproducibilidad).
 */
describe('Fase 29 (integración) — EVM, cuadro ejecutivo y escenarios what-if', () => {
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

  type Api = () => ReturnType<typeof authed>;
  const HOY = hoyMadrid();
  const MES = HOY.slice(0, 7);

  async function inicio() {
    const admin = await registerUser(app);
    const api: Api = () => authed(app, admin.accessToken);
    const proveedor = await createContact(app, admin.accessToken, {
      kind: 'proveedor',
      legalName: 'Hormigones del Norte SL',
    });
    return { admin, api, proveedor };
  }

  async function compra(
    api: Api,
    contactId: string,
    projectId: string,
    base: number,
  ) {
    await api()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId,
        invoiceNumber: `C-${randomUUID().slice(0, 8)}`,
        issueDate: HOY,
        lines: [
          {
            description: 'Suministro',
            baseAmount: base,
            vatPct: 21,
            projectId,
          },
        ],
      })
      .expect(201);
  }

  const auditoria = async (api: Api, id: string) => {
    const b = (
      await api()
        .get(`/audit?entityType=escenario_what_if&entityId=${id}`)
        .expect(200)
    ).body;
    return (b.items ?? b) as {
      action: string;
      oldData: Record<string, unknown> | null;
      newData: Record<string, unknown> | null;
    }[];
  };

  it('EVM por obra: AC = 0 explícito, sobrecoste sin producción, periodo futuro 400 y perímetro del rol obra', async () => {
    const { admin, api, proveedor } = await inicio();
    const obra = await createProject(app, admin.accessToken);
    const otra = await createProject(app, admin.accessToken);

    const vacia = (await api().get(`/projects/${obra.id}/evm`).expect(200))
      .body;
    expect(vacia.periodoCorte).toBe(MES);
    expect(vacia.actual).toMatchObject({
      bac: 100000,
      ac: 0,
      ev: 0,
      cpi: null,
      eac: 100000,
      origenEac: 'lineal',
      etc: 100000,
    });
    expect(vacia.actual.motivos).toEqual(
      expect.arrayContaining(['AC_CERO', 'EV_CERO']),
    );

    await compra(api, proveedor.id, obra.id, 30000);
    const con = (await api().get(`/projects/${obra.id}/evm`).expect(200)).body;
    expect(con.actual).toMatchObject({ ac: 30000, ev: 0, cv: -30000, cpi: 0 });
    expect(con.actual.semaforo).toBe('rojo');
    expect(con.serie.at(-1)).toMatchObject({ periodo: MES, acPeriodo: 30000 });

    const futuro = await api()
      .get(`/projects/${obra.id}/evm?periodo=2999-01`)
      .expect(400);
    expect(futuro.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(futuro.body.errorCode).toBe('EVM_PERIODO_INVALIDO');
    await api().get(`/projects/${obra.id}/evm?periodo=2026-13`).expect(400);

    const jefe = await createObraUser(app, admin.accessToken, [obra.id]);
    const apiJefe: Api = () => authed(app, jefe.tokens.accessToken);
    await apiJefe().get(`/projects/${obra.id}/evm`).expect(200);
    await apiJefe().get(`/projects/${otra.id}/evm`).expect(404);
  });

  it('cuadro ejecutivo: semáforos, alertas, concentraciones y nunca obras fuera del perímetro', async () => {
    const { admin, api, proveedor } = await inicio();
    const a = await createProject(app, admin.accessToken, { name: 'Obra A' });
    const b = await createProject(app, admin.accessToken, { name: 'Obra B' });
    await compra(api, proveedor.id, a.id, 40000);

    const c = (await api().get('/analitica-ejecutiva/cuadro').expect(200)).body;
    expect(c.periodoCorte).toBe(MES);
    expect(c.sociedades).toHaveLength(1);
    const s = c.sociedades[0];
    expect(s.propia).toBe(true);
    expect(
      s.obras.map((o: { projectId: string }) => o.projectId).sort(),
    ).toEqual([a.id, b.id].sort());
    const filaA = s.obras.find(
      (o: { projectId: string }) => o.projectId === a.id,
    );
    expect(filaA.costeReal).toBe(40000);
    expect(filaA.evm.ac).toBe(40000);
    expect(filaA.semaforo).toBe('rojo');
    expect(filaA.alertas.map((x: { codigo: string }) => x.codigo)).toEqual(
      expect.arrayContaining(['CPI_BAJO', 'CONCENTRACION_PROVEEDOR']),
    );
    expect(s.concentraciones.proveedores[0]).toMatchObject({
      nombre: 'Hormigones del Norte SL',
      importe: 40000,
      pesoPct: 100,
    });
    expect(s.totales.costeReal).toBe(40000);
    expect(s.totales.evm.ac).toBe(40000);
    expect(c.totalGrupo).toMatchObject({ costeReal: 40000 });

    const alertas = (
      await api()
        .get('/analitica-ejecutiva/cuadro?soloAlertas=true')
        .expect(200)
    ).body;
    expect(
      alertas.sociedades[0].obras.map(
        (o: { projectId: string }) => o.projectId,
      ),
    ).toEqual([a.id]);

    // Jefe de obra: solo su obra, aunque pida todas las sociedades.
    const jefe = await createObraUser(app, admin.accessToken, [b.id]);
    const r = (
      await authed(app, jefe.tokens.accessToken)
        .get('/analitica-ejecutiva/cuadro?sociedades=todas')
        .expect(200)
    ).body;
    expect(r.sociedades).toHaveLength(1);
    expect(
      r.sociedades[0].obras.map((o: { projectId: string }) => o.projectId),
    ).toEqual([b.id]);
    expect(r.avisos.length).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toContain(a.id);
  });

  it('escenarios what-if: idempotencia, If-Match, cálculo sin tocar datos reales, reproducibilidad y auditoría', async () => {
    const { admin, api, proveedor } = await inicio();
    const obra = await createProject(app, admin.accessToken, {
      expectedEnd: `${Number(HOY.slice(0, 4)) + 1}-${HOY.slice(5, 7)}-01`,
    });
    await compra(api, proveedor.id, obra.id, 20000);

    const antesCc = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    const antesFacturas = (await api().get('/invoices').expect(200)).body;

    const cuerpo = {
      nombre: 'Subida de mano de obra',
      projectIds: [obra.id],
      parametros: {
        costes: {
          manoObra: { pct: 10 },
          materiales: { pct: 5, importe: 1000 },
        },
        ritmoCertificacionPct: 80,
        tipoFinanciacionPct: 6,
      },
    };
    const clave = randomUUID();
    const creado = await api()
      .post('/analitica-ejecutiva/escenarios')
      .set('Idempotency-Key', clave)
      .send(cuerpo)
      .expect(201);
    expect(creado.body).toMatchObject({
      alcance: 'obra',
      estado: 'borrador',
      version: 1,
      resultado: null,
    });
    const id = creado.body.id as string;
    const replay = await api()
      .post('/analitica-ejecutiva/escenarios')
      .set('Idempotency-Key', clave)
      .send(cuerpo)
      .expect(201);
    expect(replay.body.id).toBe(id);
    const dup = await api()
      .post('/analitica-ejecutiva/escenarios')
      .send(cuerpo)
      .expect(409);
    expect(dup.body.errorCode).toBe('WHAT_IF_ESCENARIO_DUPLICADO');
    const ajena = await api()
      .post('/analitica-ejecutiva/escenarios')
      .send({ nombre: 'Ajena', projectIds: [randomUUID()] })
      .expect(404);
    expect(ajena.body.errorCode).toBe('WHAT_IF_OBRA_NO_ACCESIBLE');

    // Verificar antes de calcular: 409 con código.
    const sin = await api()
      .get(`/analitica-ejecutiva/escenarios/${id}/verificar`)
      .expect(409);
    expect(sin.body.errorCode).toBe('WHAT_IF_SIN_CALCULAR');

    // Calcular: If-Match obligatorio; versión antigua 409.
    const url = `/analitica-ejecutiva/escenarios/${id}`;
    await api().post(`${url}/calcular`).expect(428);
    await api().post(`${url}/calcular`).set('If-Match', ifMatch(7)).expect(409);
    const calc = await api()
      .post(`${url}/calcular`)
      .set('If-Match', ifMatch(1))
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(calc.body).toMatchObject({ estado: 'calculado', version: 2 });
    expect(calc.body.huella).toMatch(/^[0-9a-f]{64}$/);
    const o = calc.body.resultado.obras[0];
    expect(o.projectId).toBe(obra.id);
    expect(o.eacSimulado).toBeGreaterThan(o.eacBase);
    expect(calc.body.base.obras[0].costeReal).toBe(20000);
    expect(calc.body.resultado.flujos.length).toBeGreaterThan(0);

    // Los datos reales no cambian.
    const despuesCc = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    expect(despuesCc).toEqual(antesCc);
    expect((await api().get('/invoices').expect(200)).body).toEqual(
      antesFacturas,
    );

    // Reproducible desde la instantánea.
    const ver = (
      await api()
        .get(`/analitica-ejecutiva/escenarios/${id}/verificar`)
        .expect(200)
    ).body;
    expect(ver).toMatchObject({
      reproducible: true,
      resultadoCoincide: true,
      huellaGuardada: calc.body.huella,
    });

    // Editar parámetros invalida el cálculo (vuelve a borrador).
    await api().patch(url).send({ nombre: 'x' }).expect(428);
    const ed = await api()
      .patch(url)
      .set('If-Match', ifMatch(2))
      .send({ parametros: { variacionPlazoMeses: 3 } })
      .expect(200);
    expect(ed.body).toMatchObject({
      estado: 'borrador',
      resultado: null,
      huella: null,
      version: 3,
    });

    // Roles: el lector lee pero no crea; el jefe de obra no ve escenarios.
    const lector = await createUserWithRole(app, admin.accessToken, 'lector');
    await authed(app, lector.accessToken)
      .get('/analitica-ejecutiva/escenarios')
      .expect(200);
    await authed(app, lector.accessToken)
      .post('/analitica-ejecutiva/escenarios')
      .send({ nombre: 'L', projectIds: [obra.id] })
      .expect(403);
    const jefe = await createObraUser(app, admin.accessToken, [obra.id]);
    await authed(app, jefe.tokens.accessToken)
      .get('/analitica-ejecutiva/escenarios')
      .expect(403);

    // Borrado con If-Match y auditoría antes/después.
    await api().delete(url).expect(428);
    await api().delete(url).set('If-Match', ifMatch(3)).expect(204);
    await api().get(url).expect(404);
    const log = await auditoria(api, id);
    expect(log.map((l) => l.action).sort()).toEqual([
      'create',
      'delete',
      'update',
      'update',
    ]);
    const calculo = log.find(
      (l) => l.action === 'update' && l.newData?.estado === 'calculado',
    );
    expect(calculo?.oldData).toMatchObject({ estado: 'borrador', version: 1 });
    expect(calculo?.newData).toMatchObject({ estado: 'calculado', version: 2 });
    expect(
      (await api().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });
});
