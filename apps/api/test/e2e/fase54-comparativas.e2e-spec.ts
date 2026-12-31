import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { companies, getDb, users } from '@erp/db';
import { comparativaYoYDtoSchema } from '@erp/shared';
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

function problema(r: Response, codigo: string, estado: number) {
  expect(r.status).toBe(estado);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status: estado });
}

describe('Fase 54 · comparativas reales de empresa y centro', () => {
  let app: INestApplication;
  let admin: string;
  const api = (token = admin) => authed(app, token);
  const ruta = '/analisis-financiero/yoy';
  const pyg = '/analisis-financiero/pyg';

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
    await api().post('/contabilidad/cuentas/inicializar').expect(200);
    await api()
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'normal' })
      .expect(200);
  });

  async function consultar(
    filtros: Record<string, unknown> = {},
    token = admin,
    url = ruta,
  ) {
    const r = await api(token)
      .get(url)
      .query({ ejercicio: 2026, mes: 1, ...filtros })
      .expect(200);
    return comparativaYoYDtoSchema.parse(r.body);
  }

  async function gasto(
    fecha: string,
    importe: number,
    datos: Record<string, string> = {},
    token = admin,
  ) {
    const r = await api(token)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Gasto sintético',
        lineas: [
          { cuenta: '6291', debe: importe, ...datos },
          { cuenta: '5720', haber: importe },
        ],
      })
      .expect(201);
    return r.body as { id: string; version: number };
  }

  async function centro(codigo: string, datos: Record<string, unknown> = {}) {
    const r = await api()
      .post('/control-analitico/centros')
      .set('Idempotency-Key', randomUUID())
      .send({ codigo, nombre: `Centro ${codigo}`, ...datos })
      .expect(201);
    return r.body.id as string;
  }

  it('limita el corte, compara cada mes y el YTD, y aplica el signo de PyG por epígrafe', async () => {
    await gasto('2025-01-08', 3);
    await gasto('2025-02-08', 1);
    await gasto('2026-01-08', 2);
    await gasto('2026-02-08', 4);
    await gasto('2026-03-08', 100);
    await api()
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-01-07',
        concepto: 'Ingreso sintético',
        lineas: [
          { cuenta: '5720', debe: 5 },
          { cuenta: '7050', haber: 5 },
        ],
      })
      .expect(201);
    const r = await consultar({ mes: 2, cuenta: '6291' });
    expect(r).toMatchObject({
      ejercicio: 2026,
      ejercicioAnterior: 2025,
      mes: 2,
      agrupacion: 'cuenta',
      criterio: 'natural',
    });
    expect(r.series).toHaveLength(1);
    expect(r.series[0]).toMatchObject({
      clave: '6291',
      meses: [
        {
          estado: 'comparable',
          anteriorCentimos: '300',
          actualCentimos: '200',
          variacionCentimos: '-100',
          variacionBps: '-3333',
        },
        {
          estado: 'comparable',
          anteriorCentimos: '100',
          actualCentimos: '400',
          variacionCentimos: '300',
          variacionBps: '30000',
        },
      ],
      ytd: {
        estado: 'comparable',
        anteriorCentimos: '400',
        actualCentimos: '600',
        variacionCentimos: '200',
        variacionBps: '5000',
      },
    });
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const informe = await consultar({ mes: 2 }, lector, pyg);
    expect(informe.agrupacion).toBe('epigrafe');
    expect(informe.series.map((s) => s.clave)).toEqual([
      'cifraNegocios',
      'otrosGastosExplotacion',
    ]);
    expect(informe.series[0].meses[0]).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: '500',
      variacionBps: null,
    });
    expect(informe.series[1].ytd).toMatchObject({
      anteriorCentimos: '-400',
      actualCentimos: '-600',
      variacionBps: '-5000',
    });
    expect(await consultar({ mes: 2, cuenta: '6291' }, lector)).toEqual(r);
  });

  it('agrupa auxiliares en 6291–6299 sin convertir ausencias de otra subcuenta en ceros', async () => {
    await api()
      .post('/contabilidad/cuentas')
      .send({ codigo: '629101', nombre: 'Auxiliar sintética' })
      .expect(201);
    await gasto('2025-01-01', 2, { cuenta: '629101' });
    await gasto('2026-01-01', 2, { cuenta: '629101' });
    await gasto('2026-01-02', 3);
    await gasto('2026-01-03', 1, { cuenta: '6299' });
    const r = await consultar({ agrupacion: '629' });
    expect(r.series.map((s) => s.clave)).toEqual(
      Array.from({ length: 9 }, (_, i) => `629${i + 1}`),
    );
    expect(r.series[0].ytd).toMatchObject({
      estado: 'comparable',
      anteriorCentimos: '200',
      actualCentimos: '500',
      variacionBps: '15000',
    });
    expect(r.series[1].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: null,
      variacionCentimos: null,
    });
    expect(r.series[8].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: '100',
      anteriorCentimos: null,
      variacionBps: null,
    });
    for (const [agrupacion, clave] of [
      ['grupo', '6'],
      ['subgrupo', '62'],
    ]) {
      const grupo = await consultar({ agrupacion, grupo: '62' });
      expect(grupo.series).toMatchObject([
        { clave, ytd: { actualCentimos: '600', anteriorCentimos: '200' } },
      ]);
    }
  });

  it('solo toma saldos confirmados de 53, sin asignar a un centro la foto histórica de empresa', async () => {
    const estructura = await centro('ADM', { cuentas: ['629'] });
    const revisor = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    const borrador = await api()
      .post('/contabilidad/importaciones')
      .set('Idempotency-Key', randomUUID())
      .send({
        ejercicio: 2025,
        mes: 1,
        dryRun: false,
        filas: [
          { cuentaExterna: '62910001', debe: '1.01', haber: '0.00' },
          { cuentaExterna: '57200001', debe: '0.00', haber: '1.01' },
        ],
      })
      .expect(201);
    const url = `/contabilidad/importaciones/${borrador.body.id}`;
    const antes = await consultar({ cuenta: '6291' });
    expect(antes.series[0].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      anteriorCentimos: null,
    });
    const revision = await api(revisor).get(url).expect(200);
    await api(revisor)
      .post(`${url}/confirmar`)
      .set('If-Match', '1')
      .set('Idempotency-Key', randomUUID())
      .send({ huellaRevision: revision.body.huellaRevision })
      .expect(200);
    await gasto('2026-01-02', 2);
    const empresa = await consultar({ cuenta: '6291' });
    expect(empresa.series[0].ytd).toMatchObject({
      estado: 'comparable',
      anteriorCentimos: '101',
      actualCentimos: '200',
      variacionCentimos: '99',
      variacionBps: '9802',
    });
    const dimension = await consultar({ cuenta: '6291', centro: estructura });
    expect(dimension.series[0].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      anteriorCentimos: null,
      actualCentimos: '200',
      variacionCentimos: null,
    });
  });

  it('respeta el centro explícito, el prefijo más largo y el mes real de las anulaciones', async () => {
    const general = await centro('GEN', { cuentas: ['62'] });
    const especifico = await centro('DET', { cuentas: ['6291'] });
    const previo = await gasto('2025-01-10', 3);
    await api()
      .post(`/contabilidad/asientos/${previo.id}/anular`)
      .set('If-Match', String(previo.version))
      .send({ motivo: 'Ajuste sintético' })
      .expect(201);
    const enero = await gasto('2026-01-04', 2);
    await gasto('2026-01-10', 5, { costCenterId: general });
    await api()
      .post(`/contabilidad/asientos/${enero.id}/anular`)
      .set('If-Match', String(enero.version))
      .send({ motivo: 'Ajuste posterior', fecha: '2026-02-01' })
      .expect(201);
    const r = await consultar({ mes: 2, agrupacion: 'centro' });
    expect(r.criterio).toBe('coste');
    const det = r.series.find((s) => s.clave === especifico)!;
    expect(det.meses[0]).toMatchObject({
      estado: 'comparable',
      anteriorCentimos: '0',
      actualCentimos: '200',
      variacionCentimos: '200',
      variacionBps: null,
    });
    expect(det.meses[1]).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: '-200',
    });
    expect(det.ytd).toMatchObject({
      estado: 'parcial',
      actualCentimos: '0',
      anteriorCentimos: null,
      variacionCentimos: null,
      mesesSinBaseAnterior: [2],
    });
    expect(
      r.series.find((s) => s.clave === general)?.meses[0].actualCentimos,
    ).toBe('500');
    const filtrado = await consultar({
      mes: 2,
      agrupacion: '629',
      centro: especifico,
    });
    expect(filtrado.series[0].ytd).toEqual(det.ytd);
    expect(
      (await consultar({ mes: 2, cuenta: '6291' })).series[0].ytd
        .actualCentimos,
    ).toBe('500');
  });

  it('excluye los periodos 0 y 13 incluso tras revertir el cierre de ejercicio', async () => {
    const estructura = await centro('EST', { cuentas: ['629'] });
    await gasto('2025-01-03', 6);
    const foto = async () => ({
      banco: await consultar({ cuenta: '5720', mes: 12 }),
      servicio: await consultar({ cuenta: '6291', mes: 12 }),
      centro: await consultar({ centro: estructura, mes: 12 }),
    });
    const antes = await foto();
    expect(antes.banco.series[0].meses[0].actualCentimos).toBeNull();
    expect(antes.centro.series[0].meses[11].anteriorCentimos).toBeNull();
    const cierre = await api()
      .post('/contabilidad/ejercicios/2025/cerrar')
      .expect(200);
    expect(await foto()).toEqual(antes);
    await api()
      .post('/contabilidad/ejercicios/2025/revertir')
      .set('If-Match', String(cierre.body.version))
      .send({ motivo: 'Revisión sintética del cierre' })
      .expect(200);
    expect(await foto()).toEqual(antes);
  });

  it('traslada solo repartos contabilizados, sin duplicar empresa ni mantener repartos revertidos', async () => {
    const emisor = await centro('EMI');
    const receptor = await centro('REC');
    const obra = (await createProject(app, admin)).id;
    const destino = await centro('OBR', { obraId: obra });
    await gasto('2026-01-02', 3, { costCenterId: emisor });
    const ciclo = await api()
      .post('/control-analitico/ciclos')
      .set('Idempotency-Key', randomUUID())
      .send({
        codigo: 'DIST',
        nombre: 'Distribución sintética',
        tipo: 'distribucion',
        criterio: 'porcentaje',
        emisores: [emisor],
        receptores: [
          { costCenterId: receptor, pesoPct: 60 },
          { projectId: obra, pesoPct: 40 },
        ],
      })
      .expect(201);
    const run = await api()
      .post(`/control-analitico/ciclos/${ciclo.body.id}/ejecutar`)
      .set('Idempotency-Key', randomUUID())
      .send({ desde: '2026-01-01', hasta: '2026-01-31' })
      .expect(201);
    const r = await consultar({ agrupacion: 'centro' });
    const actual = (id: string) =>
      r.series.find((s) => s.clave === id)?.ytd.actualCentimos;
    expect([actual(emisor), actual(receptor), actual(destino)]).toEqual([
      '0',
      '180',
      '120',
    ]);
    expect((await consultar({ obra })).series[0].ytd.actualCentimos).toBe(
      '120',
    );
    expect(
      (await consultar({ cuenta: '6291' })).series[0].ytd.actualCentimos,
    ).toBe('300');
    await api()
      .post(`/control-analitico/ejecuciones/${run.body.id}/revertir`)
      .set('If-Match', String(run.body.version))
      .send({ motivo: 'Revisión sintética' })
      .expect(200);
    const corregido = await consultar({ agrupacion: 'centro' });
    expect(
      corregido.series.find((s) => s.clave === emisor)?.ytd.actualCentimos,
    ).toBe('300');
    expect(
      corregido.series.find((s) => s.clave === receptor)?.ytd.actualCentimos,
    ).toBeNull();
  });

  it('restringe el acceso a la obra concedida y oculta los demás centros y obras', async () => {
    const obraA = (await createProject(app, admin, { code: 'A-YOY' })).id;
    const obraB = (await createProject(app, admin, { code: 'B-YOY' })).id;
    const a = await centro('OBA', { obraId: obraA });
    const b = await centro('OBB', { obraId: obraB });
    const general = await centro('GEN');
    const token = (await createObraUser(app, admin, [obraA])).tokens
      .accessToken;
    await gasto('2025-01-09', 7, { projectId: obraB });
    await gasto('2026-01-09', 5, { projectId: obraA });
    await gasto('2026-01-10', 2, { costCenterId: general });
    const consulta = (datos: Record<string, string>, url = ruta) =>
      api(token)
        .get(url)
        .query({ ejercicio: 2026, mes: 1, ...datos });
    problema(await consulta({}), 'PERMISSION_DENIED', 403);
    problema(await consulta({ obra: obraA }, pyg), 'PERMISSION_DENIED', 403);
    problema(await consulta({ obra: obraB }), 'PROJECT_NOT_FOUND', 404);
    for (const id of [b, general]) {
      problema(await consulta({ centro: id }), 'COST_CENTER_NOT_FOUND', 404);
    }
    const r = await consultar({ obra: obraA, agrupacion: 'centro' }, token);
    expect(r.series).toMatchObject([
      {
        clave: a,
        ytd: {
          estado: 'sin_base_anterior',
          actualCentimos: '500',
          anteriorCentimos: null,
        },
      },
    ]);
    const propia = await consultar({ centro: a, agrupacion: '629' }, token);
    expect(propia.series).toMatchObject([
      { clave: '6291', ytd: r.series[0].ytd },
    ]);
  });

  it('aísla dos empresas con el mismo código PGC, incluso al consultar la vista analítica', async () => {
    const estructura = await centro('ADM', { cuentas: ['629'] });
    const obra = (await createProject(app, admin)).id;
    await gasto('2025-01-03', 7);
    await gasto('2026-01-03', 2);
    const companyId = randomUUID();
    const usuario = randomUUID();
    const email = `${usuario}@prueba.invalid`;
    await getDb()
      .insert(companies)
      .values({ id: companyId, name: 'Empresa sintética', taxId: companyId });
    await getDb().insert(users).values({
      id: usuario,
      companyId,
      email,
      fullName: 'Admin de prueba',
      role: 'admin',
      passwordHash: 'fixture',
    });
    const iat = Math.floor(Date.now() / 1000);
    const token = signJwt(
      { sub: usuario, companyId, role: 'admin', email, iat, exp: iat + 3600 },
      TEST_JWT_SECRET,
    );
    await api(token).post('/contabilidad/cuentas/inicializar').expect(200);
    await api(token)
      .post('/contabilidad/pgc/inicializar')
      .set('Idempotency-Key', randomUUID())
      .send({ plantilla: 'normal' })
      .expect(200);
    const otra = await api(token)
      .post('/control-analitico/centros')
      .set('Idempotency-Key', randomUUID())
      .send({ codigo: 'ADM', nombre: 'Otro centro', cuentas: ['629'] })
      .expect(201);
    await gasto('2026-01-06', 1, {}, token);
    const r = await consultar({ cuenta: '6291' }, token);
    expect(r.series[0].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      anteriorCentimos: null,
      actualCentimos: '100',
    });
    const analitica = await consultar({ agrupacion: 'centro' }, token);
    expect(analitica.series).toMatchObject([
      { clave: otra.body.id, ytd: r.series[0].ytd },
    ]);
    expect((await consultar({ cuenta: '6291' })).series[0].ytd).toMatchObject({
      estado: 'comparable',
      anteriorCentimos: '700',
      actualCentimos: '200',
    });
    problema(
      await api(token)
        .get(ruta)
        .query({ ejercicio: 2026, mes: 1, centro: estructura }),
      'COST_CENTER_NOT_FOUND',
      404,
    );
    problema(
      await api(token).get(ruta).query({ ejercicio: 2026, mes: 1, obra }),
      'PROJECT_NOT_FOUND',
      404,
    );
  });

  it('rechaza parámetros ambiguos, periodos especiales y suplantación con RFC 7807', async () => {
    for (const extra of [
      { ejercicio: '2025.5' },
      { mes: 0 },
      { mes: 13 },
      { cuenta: '6%' },
      { agrupacion: 'extrapolada' },
      { centro: randomUUID(), obra: randomUUID() },
      { companyId: randomUUID() },
      { grupo: '62', cuenta: '7050' },
    ]) {
      problema(
        await api()
          .get(ruta)
          .query({ ejercicio: 2026, mes: 1, ...extra }),
        'VALIDATION_ERROR',
        400,
      );
    }
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const r = await consultar({ cuenta: '6291', mes: 12 }, lector);
    expect(r.series[0].meses).toHaveLength(12);
    expect(r.series[0].ytd).toMatchObject({
      estado: 'sin_base_anterior',
      actualCentimos: null,
      anteriorCentimos: null,
      variacionCentimos: null,
    });
  });
});
