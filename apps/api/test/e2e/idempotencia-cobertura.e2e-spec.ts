import { INestApplication, RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import {
  companies,
  getDb,
  idempotencyKeys,
  projects,
  userProjectAccess,
  users,
} from '@erp/db';
import type { UserRole } from '@erp/shared';
import { eq, like } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { signJwt } from '../../src/auth/jwt';
import {
  hashCuerpo,
  IdempotenciaInterceptor,
} from '../../src/common/idempotencia/idempotencia.interceptor';
import {
  authed,
  createObraUser,
  createProject,
  createTestApp,
  ifMatch,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

/**
 * Escrituras sin `Idempotency-Key` a propósito. Una ruta nueva debe admitirla
 * o justificarse aquí.
 */
const SIN_CLAVE = [
  // Sin identidad: la clave se guarda por empresa y las respuestas son tokens.
  'POST auth/register',
  'POST auth/login',
  'POST auth/refresh',
  'POST auth/logout',
  // Consultas y simulaciones por POST: no guardan nada.
  'POST comparativos/ahorro/resumen',
  'POST contabilidad/saldos/verificar',
  'POST control-analitico/ciclos/:id/simular',
  'POST copiloto/query',
  'POST copiloto/query/stream',
  'POST fiscal/simulador',
  'POST informes/mensual',
  'POST plan-financiero/:id/simular',
  'POST planes-coste/control-preventivo',
  'POST pronto-pago/simular',
];

describe('Idempotencia (integración) — cobertura de las escrituras', () => {
  let app: INestApplication;
  let token: string;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    await resetTestDb();
    token = (await registerUser(app, { email: 'admin@test.dintel.es' }))
      .accessToken;
  });

  const contar = async (nombre: string) =>
    (
      await getDb()
        .select({ id: projects.id })
        .from(projects)
        .where(like(projects.name, nombre))
    ).length;

  it('toda escritura admite la clave salvo las excepciones justificadas', () => {
    const sinClave: string[] = [];
    let escrituras = 0;
    for (const modulo of app.get(ModulesContainer).values()) {
      for (const { metatype } of modulo.controllers.values()) {
        if (!metatype) continue;
        const clase = metatype as { prototype: Record<string, object> };
        for (const nombre of Object.getOwnPropertyNames(clase.prototype)) {
          const fn = clase.prototype[nombre];
          const metodo = Reflect.getMetadata('method', fn) as
            RequestMethod | undefined;
          if (!metodo) continue; // GET es 0; lo que no es ruta, undefined
          escrituras += 1;
          const interceptores = [clase, fn].flatMap(
            (x) =>
              (Reflect.getMetadata('__interceptors__', x) ?? []) as object[],
          );
          const args = Object.values(
            (Reflect.getMetadata('__routeArguments__', clase, nombre) ??
              {}) as Record<string, { data?: unknown }>,
          );
          if (
            interceptores.includes(IdempotenciaInterceptor) ||
            args.some((a) => String(a.data).toLowerCase() === 'idempotency-key')
          )
            continue;
          const ruta = [clase, fn]
            .map((x) => String(Reflect.getMetadata('path', x) ?? ''))
            .filter((p) => p && p !== '/')
            .join('/');
          sinClave.push(`${RequestMethod[metodo]} ${ruta}`);
        }
      }
    }
    expect(escrituras).toBeGreaterThan(600);
    expect(sinClave.sort()).toEqual([...SIN_CLAVE].sort());
  });

  it('obras: repetir crea una; otro cuerpo da 409; If-Match forma parte', async () => {
    const clave = randomUUID();
    const cuerpo = { code: 'IDEM-1', name: 'Obra idempotente' };
    const crear = (c: object) =>
      authed(app, token)
        .post('/projects')
        .set('Idempotency-Key', clave)
        .send(c);
    const a = await crear(cuerpo);
    expect(a.status).toBe(201);
    const b = await crear(cuerpo);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await contar('Obra idempotente')).toBe(1);
    const c = await crear({ ...cuerpo, name: 'Otra obra' });
    expect(c.status).toBe(409);
    expect(c.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const editar = randomUUID();
    const patch = (version: number) =>
      authed(app, token)
        .patch(`/projects/${a.body.id}`)
        .set('Idempotency-Key', editar)
        .set('If-Match', ifMatch(version))
        .send({ name: 'Obra editada' });
    const e1 = await patch(a.body.version);
    expect(e1.status).toBe(200);
    // Sin la clave, repetir con la versión vieja sería un conflicto.
    const e2 = await patch(a.body.version);
    expect(e2.status).toBe(200);
    expect(e2.body).toEqual(e1.body);
    const e3 = await patch(e1.body.version);
    expect(e3.status).toBe(409);
    expect(e3.body.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const borrar = randomUUID();
    const quitar = () =>
      authed(app, token)
        .delete(`/projects/${a.body.id}`)
        .set('Idempotency-Key', borrar)
        .set('If-Match', ifMatch(e1.body.version));
    expect((await quitar()).status).toBe(204);
    const repetido = await quitar();
    expect(repetido.status).toBe(204);
    expect(repetido.headers['idempotent-replayed']).toBe('true');
  });

  it('la misma clave en otra empresa es otra operación', async () => {
    const otra = randomUUID(),
      sub = randomUUID();
    const role: UserRole = 'admin';
    await getDb().insert(companies).values({
      id: otra,
      name: 'Idempotencia · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    await getDb()
      .insert(users)
      .values({
        id: sub,
        companyId: otra,
        email: `${sub}@prueba.invalid`,
        fullName: 'Otra empresa',
        passwordHash: 'fixture',
        role,
      });
    const clave = randomUUID();
    const post = (t: string) =>
      authed(app, t)
        .post('/equipos')
        .set('Idempotency-Key', clave)
        .send({ nombre: 'Grúa idempotente' });
    const mia = await post(token);
    expect(mia.status).toBe(201);
    const ajena = await post(tokenDe(sub, otra, role));
    expect(ajena.headers['idempotent-replayed']).toBeUndefined();
    expect(ajena.body.id).not.toBe(mia.body.id);
    const filas = await getDb()
      .select({ empresa: idempotencyKeys.companyId })
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, clave));
    expect(filas.map((f) => f.empresa).sort()).toEqual(
      [companyId, otra].sort(),
    );
  });

  it('usuarios: repetir no duplica y la contraseña no deja huella rápida', async () => {
    const clave = randomUUID();
    const cuerpo = {
      email: 'idem@test.dintel.es',
      password: 'Sintetica-1234!',
      fullName: 'Usuario idempotente',
      role: 'lector',
    };
    const crear = (c: object) =>
      authed(app, token).post('/users').set('Idempotency-Key', clave).send(c);
    const a = await crear(cuerpo);
    expect(a.status).toBe(201);
    const b = await crear(cuerpo);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    const c = await crear({ ...cuerpo, password: 'Sintetica-9999!' });
    expect(c.status).toBe(409);
    expect(c.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const [fila] = await getDb()
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, clave));
    expect(fila.requestHash).not.toBe(hashCuerpo(cuerpo));
    expect(JSON.stringify(fila.responseBody)).not.toContain('Sintetica');
  });

  it('documentos: el contenido del fichero forma parte de la petición', async () => {
    const clave = randomUUID();
    const subir = (contenido: string) =>
      authed(app, token)
        .post('/documents')
        .set('Idempotency-Key', clave)
        .attach('file', Buffer.from(`%PDF-1.4\n${contenido}`), {
          filename: 'albaran.pdf',
          contentType: 'application/pdf',
        });
    const a = await subir('uno');
    expect(a.status).toBe(201);
    const b = await subir('uno');
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    const c = await subir('dos');
    expect(c.status).toBe(409);
    expect(c.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('no repite la respuesta a quien ha perdido el acceso a la obra', async () => {
    const obra = await createProject(app, token);
    const jefe = (await createObraUser(app, token, [obra.id])).tokens
      .accessToken;
    const clave = randomUUID();
    const crear = () =>
      authed(app, jefe)
        .post(`/projects/${obra.id}/phases`)
        .set('Idempotency-Key', clave)
        .send({ code: 'F-IDEM', name: 'Cimentación' });
    expect((await crear()).status).toBe(201);
    expect((await crear()).headers['idempotent-replayed']).toBe('true');
    await getDb()
      .delete(userProjectAccess)
      .where(eq(userProjectAccess.projectId, obra.id));
    const r = await crear();
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('PROJECT_ACCESS_DENIED');
  });

  const tokenDe = (sub: string, empresa: string, role: UserRole) => {
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub,
        companyId: empresa,
        role,
        email: `${sub}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  };
});
