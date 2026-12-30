import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  bankAccounts,
  bankTransactions,
  companies,
  escenariosWhatIf,
  getDb,
  idempotencyKeys,
  invoiceLines,
  projects,
  setQueryObserver,
} from '@erp/db';
import { medirLote, hoyMadrid } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'supertest';
import { AuditService } from '../../src/audit/audit.service';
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

function esperarProblema(res: Response, status: number, errorCode: string) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(res.headers['x-request-id']).toBeTruthy();
  expect(res.body).toMatchObject({
    status,
    errorCode,
    correlationId: res.headers['x-request-id'],
  });
}

describe('Fase 30: resiliencia y rendimiento', () => {
  let app: INestApplication;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
  });

  it('agrega 1.440 líneas con el mismo número de consultas para una y 24 obras', async () => {
    const { accessToken } = await registerUser(app);
    const api = () => authed(app, accessToken);
    const contacto = await createContact(app, accessToken, {
      kind: 'proveedor',
    });
    const [primera, ...otras] = await getDb()
      .insert(projects)
      .values(
        Array.from({ length: 24 }, (_, i) => ({
          companyId,
          code: `CARGA-${i}`,
          name: `Cartera de carga ${i}`,
          contractAmount: '10000',
        })),
      )
      .returning({ id: projects.id, code: projects.code });
    const factura = await api()
      .post('/invoices')
      .send({
        kind: 'compra',
        contactId: contacto.id,
        invoiceNumber: 'CARGA-30',
        issueDate: hoyMadrid(),
        lines: [
          {
            description: 'Suministro',
            baseAmount: 1.01,
            vatPct: 21,
            projectId: primera.id,
          },
        ],
      })
      .expect(201);

    await getDb()
      .insert(invoiceLines)
      .values(
        [primera, ...otras].flatMap((obra, i) =>
          Array.from({ length: i === 0 ? 59 : 60 }, () => ({
            invoiceId: factura.body.id,
            description: 'Coste imputado',
            baseAmount: '1.01',
            projectId: obra.id,
          })),
        ),
      );

    const medirCuadro = async (q: string) => {
      let consultas = 0;
      setQueryObserver((_duracion, consulta) => {
        if (/^select\b/i.test(consulta)) consultas++;
      });
      const inicio = process.hrtime.bigint();
      try {
        const { body } = await api()
          .get('/analitica-ejecutiva/cuadro')
          .query({ q })
          .expect(200);
        return {
          consultas,
          body,
          micros: (process.hrtime.bigint() - inicio) / 1000n,
        };
      } finally {
        setQueryObserver(undefined);
      }
    };
    const una = await medirCuadro(primera.code);
    const cartera = await medirCuadro('CARGA-');
    expect(una.body.sociedades[0].obras).toHaveLength(1);
    expect(cartera.body.sociedades[0].obras).toHaveLength(24);
    expect(una.consultas).toBeGreaterThan(0);
    expect(cartera.consultas).toBe(una.consultas);
    expect(cartera.consultas).toBeLessThan(80);
    for (const obra of cartera.body.sociedades[0].obras)
      expect(obra.evm).toMatchObject({ ac: 60.6, bac: 10000 });
    const individual = await api()
      .get(`/projects/${primera.id}/evm`)
      .expect(200);
    expect(una.body.sociedades[0].obras[0].evm).toEqual(individual.body.actual);

    const medicion = medirLote({
      elementos: 24n,
      duracionesMicros: [cartera.micros],
    });
    expect(medicion.p95Micros).toBeLessThan(5_000_000n);
    process.stdout.write(
      `Carga Fase 30: ${cartera.consultas} consultas, ${cartera.micros} us, ${medicion.elementosPorSegundo} obras/s\n`,
    );
  });

  it('pagina 1.024 movimientos por cuenta y fecha con desempate estable', async () => {
    const { accessToken } = await registerUser(app);
    const [cuenta, segunda] = await getDb()
      .insert(bankAccounts)
      .values([
        { companyId, name: 'Banco F30' },
        { companyId, name: 'Otro banco F30' },
      ])
      .returning();
    const dia = hoyMadrid();
    const lote = await getDb()
      .insert(bankTransactions)
      .values(
        Array.from({ length: 1_024 }, (_, i) => ({
          companyId,
          bankAccountId: cuenta.id,
          transactionDate: dia,
          amount: '1.01',
          concept: 'Movimiento de carga ' + i,
        })),
      )
      .returning({ id: bankTransactions.id });
    await getDb().insert(bankTransactions).values({
      companyId,
      bankAccountId: segunda.id,
      transactionDate: dia,
      amount: '1.01',
      concept: 'Movimiento de otra cuenta',
    });
    const movimientos = (offset: number) =>
      authed(app, accessToken)
        .get('/bank-reconciliation/transacciones')
        .query({
          bankAccountId: cuenta.id,
          reconciled: false,
          limit: 25,
          offset,
        })
        .expect(200);
    const paginaA = await movimientos(0);
    const paginaB = await movimientos(25);
    expect(
      [...paginaA.body, ...paginaB.body].map((fila: { id: string }) => fila.id),
    ).toEqual(
      lote
        .map((m) => m.id)
        .sort()
        .reverse()
        .slice(0, 50),
    );
  });

  it('serializa la misma versión y conserva el resultado idempotente por actor y precondición', async () => {
    const { accessToken } = await registerUser(app);
    const api = () => authed(app, accessToken);
    const obra = await createProject(app, accessToken);
    const url = '/analitica-ejecutiva/escenarios';
    const crear = (clave: string) =>
      api()
        .post(url)
        .set('Idempotency-Key', clave)
        .send({
          nombre: 'Carga concurrente F30',
          projectIds: [obra.id],
          parametros: {},
        });
    const clave = randomUUID();
    const altas = await Promise.all([crear(clave), crear(clave)]);
    const alta = altas.find(
      (r) => r.status === 201 && !r.headers['idempotent-replayed'],
    )!;
    expect(alta).toBeDefined();
    for (const r of altas) {
      if (r.status !== 201) esperarProblema(r, 409, 'IDEMPOTENCY_IN_PROGRESS');
    }
    const replay = await crear(clave).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(alta.body);

    const ruta = `${url}/${alta.body.id}`;
    const version = alta.body.version;
    esperarProblema(
      await api().patch(ruta).send({ nombre: 'Sin versión' }),
      428,
      'PRECONDITION_REQUIRED',
    );
    const editar = (nombre: string, claveEdicion: string, esperada: number) =>
      api()
        .patch(ruta)
        .set('Idempotency-Key', claveEdicion)
        .set('If-Match', ifMatch(esperada))
        .send({ nombre });
    const claveA = randomUUID();
    const claveB = randomUUID();
    const cambios = await Promise.all([
      editar('A', claveA, version),
      editar('B', claveB, version),
    ]);
    const i = cambios.findIndex((r) => r.status === 200);
    expect(i).toBeGreaterThanOrEqual(0);
    esperarProblema(cambios[1 - i], 409, 'VERSION_CONFLICT');
    const [nombre, claveGanadora] = i === 0 ? ['A', claveA] : ['B', claveB];
    const repetida = await editar(nombre, claveGanadora, version).expect(200);
    expect(repetida.headers['idempotent-replayed']).toBe('true');
    esperarProblema(
      await editar(nombre, claveGanadora, version + 1),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );

    const otro = await createUserWithRole(app, accessToken, 'administracion');
    const ajena = await authed(app, otro.accessToken)
      .patch(ruta)
      .set('Idempotency-Key', claveGanadora)
      .set('If-Match', ifMatch(version))
      .send({ nombre });
    esperarProblema(ajena, 409, 'IDEMPOTENCY_KEY_REUSED');
    expect(ajena.headers['idempotent-replayed']).toBeUndefined();

    const entradas = await api()
      .get('/audit')
      .query({ entityId: alta.body.id })
      .expect(200);
    expect(entradas.body).toHaveLength(2);
    expect(entradas.body[0]).toMatchObject({
      action: 'update',
      oldData: { nombre: 'Carga concurrente F30', version },
      newData: { nombre, version: version + 1 },
    });
    const claveBorrado = randomUUID();
    const borrar = () =>
      api()
        .delete(ruta)
        .set('If-Match', ifMatch(version + 1))
        .set('Idempotency-Key', claveBorrado);
    await borrar().expect(204);
    expect((await borrar().expect(204)).headers['idempotent-replayed']).toBe(
      'true',
    );
  });

  it('limita el bloqueo, informa del resultado incierto y conserva la fila', async () => {
    const { accessToken } = await registerUser(app);
    const api = () => authed(app, accessToken);
    const obra = await createProject(app, accessToken);
    const creada = await api()
      .post('/analitica-ejecutiva/escenarios')
      .send({ nombre: 'Bloqueo', projectIds: [obra.id], parametros: {} })
      .expect(201);
    const clave = randomUUID();
    const mutar = () =>
      api()
        .patch(`/analitica-ejecutiva/escenarios/${creada.body.id}`)
        .set('If-Match', ifMatch(creada.body.version))
        .set('Idempotency-Key', clave)
        .send({ nombre: 'Otro nombre' });

    await getDb().transaction(async (tx) => {
      await tx
        .select({ id: escenariosWhatIf.id })
        .from(escenariosWhatIf)
        .where(eq(escenariosWhatIf.id, creada.body.id))
        .for('update');
      const ocupado = await mutar();
      esperarProblema(ocupado, 503, 'DB_TRANSACTION_BUSY');
      expect(ocupado.body.detail).toBe(
        'La operación encontró contención transaccional',
      );
      expect(ocupado.headers['retry-after']).toBe('1');
    });

    await getDb()
      .update(idempotencyKeys)
      .set({ lockedUntil: new Date(0) })
      .where(eq(idempotencyKeys.key, clave));
    esperarProblema(await mutar(), 409, 'IDEMPOTENCY_OUTCOME_UNKNOWN');
    const vigente = await api()
      .get(`/analitica-ejecutiva/escenarios/${creada.body.id}`)
      .expect(200);
    expect(vigente.body).toMatchObject({
      nombre: 'Bloqueo',
      version: creada.body.version,
    });
  });

  it('aplica perímetro y cabeceras, valida la paginación y recorre más de un lote de auditoría', async () => {
    const admin = await registerUser(app);
    const api = () => authed(app, admin.accessToken);
    const visible = await createProject(app, admin.accessToken);
    const oculta = await createProject(app, admin.accessToken);
    const obra = await createObraUser(app, admin.accessToken, [visible.id]);
    const [otra] = await getDb()
      .insert(companies)
      .values({ name: 'Empresa auxiliar F30', taxId: 'B00000030' })
      .returning();
    const [ajena] = await getDb()
      .insert(projects)
      .values({ companyId: otra.id, code: 'F30-AJENA', name: 'Ajena' })
      .returning();
    const comoObra = () => authed(app, obra.tokens.accessToken);
    esperarProblema(
      await comoObra().get('/bank-reconciliation/transacciones'),
      403,
      'PERMISSION_DENIED',
    );
    const cuadro = await comoObra()
      .get('/analitica-ejecutiva/cuadro')
      .expect(200);
    expect(
      cuadro.body.sociedades[0].obras.map(
        (o: { projectId: string }) => o.projectId,
      ),
    ).toEqual([visible.id]);
    esperarProblema(
      await comoObra().get(`/projects/${oculta.id}/evm`),
      404,
      'PROJECT_NOT_FOUND',
    );
    esperarProblema(
      await api().get(`/projects/${ajena.id}/evm`),
      404,
      'PROJECT_NOT_FOUND',
    );
    expect((await comoObra().get('/audit/verify-integrity')).status).toBe(403);
    esperarProblema(
      await api().get('/audit?limit=201'),
      400,
      'VALIDATION_ERROR',
    );
    esperarProblema(
      await api().get('/bank-reconciliation/transacciones?reconciled=otro'),
      400,
      'VALIDATION_ERROR',
    );

    const auditoria = app.get(AuditService);
    await getDb().transaction(async (tx) => {
      await auditoria.registrar(
        tx,
        Array.from({ length: 2005 }, (_, i) => ({
          entityType: 'project',
          entityId: visible.id,
          action: 'update' as const,
          oldData: { i },
          newData: { i: i + 1 },
        })),
        { companyId },
      );
      await auditoria.registrar(
        tx,
        {
          entityType: 'project',
          entityId: ajena.id,
          action: 'create',
          newData: { code: ajena.code },
        },
        { companyId: otra.id },
      );
    });
    const pagina = await api()
      .get('/audit')
      .set('Origin', 'http://localhost:3000')
      .query({ entityType: 'project', limit: 2, offset: 1 })
      .expect(200);
    expect(pagina.headers['x-content-type-options']).toBe('nosniff');
    expect(pagina.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    expect(pagina.headers['access-control-expose-headers']).toContain(
      'Idempotent-Replayed',
    );
    expect(pagina.body).toHaveLength(2);
    expect(
      pagina.body.every((e: { entityId: string }) => e.entityId === visible.id),
    ).toBe(true);
    const informe = await api().get('/audit/verify-integrity').expect(200);
    expect(informe.body).toMatchObject({
      companyId,
      integra: true,
      primerPuntoRoto: null,
    });
    expect(informe.body.entradasVerificadas).toBeGreaterThanOrEqual(2007);
    expect(informe.body.entradasVerificadas).toBe(informe.body.ultimaSecuencia);
  });
});
