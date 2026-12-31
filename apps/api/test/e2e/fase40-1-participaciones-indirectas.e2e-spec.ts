import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { companies, corporateGroupMembers, getDb, users } from '@erp/db';
import {
  authed,
  createTestApp,
  createUserWithRole,
  loginUser,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';

/**
 * Opción 3 · Fase 40.1 (Bloque A): participaciones indirectas. A (dominante)
 * tiene el 80 % de B y B el 60 % de C (efectivo 48 %). La eliminación
 * inversión–PN de C se hace contra la inversión de B (60 % directo) y la
 * variación posterior del PN de C va a socios externos con el 52 % efectivo
 * (40 % directos + 12 % indirectos). Validación de la cadena (ciclos,
 * titular fuera del perímetro o no global, método), If-Match, idempotencia,
 * permisos, aislamiento, CHECK de BD, RFC 7807 y auditoría.
 */
describe('Fase 40.1: participaciones indirectas (integración)', () => {
  let app: INestApplication;
  let companyB: string;
  let companyC: string;
  const PASSWORD = 'Test1234!';
  let tokenA: string;
  let emailA: string;
  let tokenB: string;
  let tokenC: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    const db = getDb();
    const [b] = await db
      .insert(companies)
      .values({
        name: 'Filial Fase 40.1 SL',
        taxId: 'B-40.100.001',
        createdAt: new Date('2000-01-01T00:00:00Z'),
      })
      .returning();
    const [c] = await db
      .insert(companies)
      .values({
        name: 'Nieta Fase 40.1 SL',
        taxId: 'B-40.100.002',
        createdAt: new Date('2000-01-01T00:00:00Z'),
      })
      .returning();
    companyB = b.id;
    companyC = c.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    const db = getDb();
    emailA = `f401-a-${Date.now()}@test.dintel.es`;
    tokenA = (await registerUser(app, { email: emailA, password: PASSWORD }))
      .accessToken;
    const [ua] = await db.select().from(users).where(eq(users.email, emailA));
    const alta = async (companyId: string, pref: string) => {
      const email = `${pref}-${Date.now()}@test.dintel.es`;
      await db.insert(users).values({
        companyId,
        email,
        passwordHash: ua.passwordHash,
        fullName: `Admin ${pref}`,
        role: 'admin',
      });
      return (await loginUser(app, email, PASSWORD)).accessToken;
    };
    tokenB = await alta(companyB, 'f401-b');
    tokenC = await alta(companyC, 'f401-c');
  });

  const A = () => authed(app, tokenA);
  const B = () => authed(app, tokenB);
  const C = () => authed(app, tokenC);
  type Cliente = ReturnType<typeof A>;
  const PERIODO = 'desde=2026-01-01&hasta=2026-12-31';
  const rfc7807 = (r: { headers: Record<string, string> }) => {
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers['x-request-id']).toEqual(expect.any(String));
  };
  const codigo = (r: { body: { errorCode?: string; code?: string } }) =>
    r.body.errorCode ?? r.body.code;

  const asiento = (
    c: Cliente,
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    c
      .post('/contabilidad/asientos')
      .send({ fecha, concepto: 'Asiento de prueba', lineas })
      .expect(201);

  type Grupo = {
    id: string;
    miembros: {
      id: string;
      companyId: string;
      titularCompanyId: string | null;
      version: number;
    }[];
  };
  const miembro = (g: Grupo, companyId: string) =>
    g.miembros.find((m) => m.companyId === companyId)!;

  /** Mayores de A, B y C; grupo con B (80 %) integrado y permisos de C. */
  async function escenario(): Promise<Grupo> {
    for (const c of [A(), B(), C()]) {
      await c.post('/contabilidad/cuentas/inicializar').expect(200);
    }
    await asiento(A(), '2026-01-01', [
      { cuenta: '5720', debe: 10000 },
      { cuenta: '1000', haber: 10000 },
    ]);
    await asiento(A(), '2026-01-02', [
      { cuenta: '2403', debe: 800 },
      { cuenta: '5720', haber: 800 },
    ]);
    await asiento(B(), '2026-01-01', [
      { cuenta: '5720', debe: 1000 },
      { cuenta: '1000', haber: 1000 },
    ]);
    await asiento(B(), '2026-01-02', [
      { cuenta: '2403', debe: 700 },
      { cuenta: '5720', haber: 700 },
    ]);
    // C: PN 1.000 a la toma de control, +500 de reservas y 200 de resultado.
    await asiento(C(), '2026-01-01', [
      { cuenta: '5720', debe: 1000 },
      { cuenta: '1000', haber: 1000 },
    ]);
    await asiento(C(), '2026-06-01', [
      { cuenta: '5720', debe: 500 },
      { cuenta: '1130', haber: 500 },
    ]);
    await asiento(C(), '2026-07-01', [
      { cuenta: '5720', debe: 200 },
      { cuenta: '7050', haber: 200 },
    ]);
    await B().post('/holding/permisos').send({ email: emailA }).expect(201);
    await C().post('/holding/permisos').send({ email: emailA }).expect(201);
    const g = await A()
      .post('/holding/grupos')
      .send({ nombre: `Grupo indirecto ${Date.now()}` })
      .expect(201);
    const r = await A()
      .post(`/holding/grupos/${g.body.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        companyId: companyB,
        participacionPct: 80,
        fechaAlta: '2026-01-01',
        fechaAdquisicion: '2026-01-01',
        costeInversion: 800,
        patrimonioAdquisicion: 1000,
      })
      .expect(201);
    return r.body as Grupo;
  }

  const cuerpoC = (extra: Record<string, unknown> = {}) => ({
    companyId: companyC,
    titularCompanyId: companyB,
    participacionPct: 60,
    fechaAlta: '2026-01-01',
    fechaAdquisicion: '2026-01-01',
    costeInversion: 700,
    patrimonioAdquisicion: 1000,
    ...extra,
  });

  it('cadena A → B 80 % → C 60 %: 48 % efectivo, eliminación contra B y socios externos indirectos', async () => {
    const g0 = await escenario();
    const clave = crypto.randomUUID();
    const alta = await A()
      .post(`/holding/grupos/${g0.id}/miembros`)
      .set('Idempotency-Key', clave)
      .send(cuerpoC())
      .expect(201);
    const g = alta.body as Grupo;
    expect(miembro(g, companyC).titularCompanyId).toBe(companyB);
    expect(miembro(g, companyB).titularCompanyId).toBeNull();
    // Idempotencia: misma clave y cuerpo → misma respuesta; otro cuerpo → 409.
    const replay = await A()
      .post(`/holding/grupos/${g.id}/miembros`)
      .set('Idempotency-Key', clave)
      .send(cuerpoC())
      .expect(201);
    expect(replay.body).toEqual(alta.body);
    const reutilizada = await A()
      .post(`/holding/grupos/${g.id}/miembros`)
      .set('Idempotency-Key', clave)
      .send(cuerpoC({ participacionPct: 61 }));
    expect(reutilizada.status).toBe(409);
    expect(codigo(reutilizada)).toBe('IDEMPOTENCY_KEY_REUSED');

    const part = await A()
      .get(`/holding/grupos/${g.id}/participaciones?hasta=2026-12-31`)
      .expect(200);
    expect(part.body.miembros).toEqual([
      expect.objectContaining({
        companyId: companyB,
        titularCompanyId: null,
        nivel: 1,
        participacionDirectaPct: '80.00',
        participacionEfectivaPct: '80.000000',
        sociosExternosPct: '20.000000',
      }),
      expect.objectContaining({
        companyId: companyC,
        titularCompanyId: companyB,
        titularNombre: 'Filial Fase 40.1 SL',
        nivel: 2,
        participacionDirectaPct: '60.00',
        participacionEfectivaPct: '48.000000',
        sociosExternosPct: '52.000000',
        version: 1,
      }),
    ]);
    expect(part.body.miembros[1].cadena).toHaveLength(3);
    expect(part.body.miembros[1].cadena.slice(1)).toEqual([companyB, companyC]);

    const e = await A()
      .get(`/holding/grupos/${g.id}/estados?${PERIODO}`)
      .expect(200);
    const invC = e.body.inversionPatrimonio.find(
      (i: { companyId: string }) => i.companyId === companyC,
    );
    expect(invC).toMatchObject({
      participacionPct: 60,
      titularCompanyId: companyB,
      participacionEfectivaPct: '48.000000',
      costeInversion: 700,
      participacionAdquirida: 600,
      fondoComercio: 100,
      sociosExternosAdquisicion: 400,
      sociosExternosPosteriores: 200,
      sociosExternosIndirectosCentimos: '6000',
    });
    expect(
      invC.ajustes.find((a: { concepto: string }) =>
        a.concepto.startsWith('Socios externos indirectos'),
      ).lineas,
    ).toEqual([
      { cuenta: '1135', debe: 60, haber: 0 },
      { cuenta: '1160', debe: 0, haber: 60 },
    ]);
    const invB = e.body.inversionPatrimonio.find(
      (i: { companyId: string }) => i.companyId === companyB,
    );
    expect(invB).toMatchObject({
      titularCompanyId: null,
      participacionEfectivaPct: '80.000000',
      sociosExternosIndirectosCentimos: null,
    });
    // Resultado de C (200) atribuido a socios externos al 52 % efectivo.
    expect(
      e.body.sociosExternos.porSociedad.find(
        (s: { companyId: string }) => s.companyId === companyC,
      ),
    ).toMatchObject({ resultado: 104 });
    expect(e.body.totales.descuadreBalance).toBe(0);
  });

  it('validación de la cadena: titular fuera, ciclo, titular no global, método y baja del titular', async () => {
    const g = await escenario();
    const fuera = await A()
      .post(`/holding/grupos/${g.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(cuerpoC({ titularCompanyId: crypto.randomUUID() }));
    expect(fuera.status).toBe(422);
    expect(codigo(fuera)).toBe('OWNERSHIP_PARENT_NOT_MEMBER');
    rfc7807(fuera);
    const pe = await A()
      .post(`/holding/grupos/${g.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(
        cuerpoC({
          metodo: 'puesta_equivalencia',
          costeInversion: 700,
        }),
      );
    expect(pe.status).toBe(422);
    expect(codigo(pe)).toBe('OWNERSHIP_INDIRECT_METHOD_UNSUPPORTED');

    const conC = (
      await A()
        .post(`/holding/grupos/${g.id}/miembros`)
        .set('Idempotency-Key', crypto.randomUUID())
        .send(cuerpoC())
        .expect(201)
    ).body as Grupo;
    const mb = miembro(conC, companyB);
    const rutaB = `/holding/grupos/${g.id}/miembros/${mb.id}`;
    const patchB = (body: Record<string, unknown>, v = mb.version) =>
      A().patch(rutaB).set('If-Match', `"${v}"`).send(body);

    const ciclo = await patchB({ titularCompanyId: companyC });
    expect(ciclo.status).toBe(422);
    expect(codigo(ciclo)).toBe('OWNERSHIP_CHAIN_CYCLE');
    rfc7807(ciclo);
    const noGlobal = await patchB({ metodo: 'proporcional' });
    expect(noGlobal.status).toBe(422);
    expect(codigo(noGlobal)).toBe('OWNERSHIP_PARENT_NOT_GLOBAL');
    const baja = await patchB({ fechaBaja: '2026-06-30' });
    expect(baja.status).toBe(422);
    expect(codigo(baja)).toBe('OWNERSHIP_PARENT_NOT_MEMBER');

    // If-Match: falta → 428; mal formado → 400; versión vieja → 409.
    const sinIfMatch = await A().patch(rutaB).send({ participacionPct: 90 });
    expect(sinIfMatch.status).toBe(428);
    rfc7807(sinIfMatch);
    const malo = await A()
      .patch(rutaB)
      .set('If-Match', '"abc"')
      .send({ participacionPct: 90 });
    expect(malo.status).toBe(400);
    const vieja = await patchB({ participacionPct: 90 }, mb.version + 5);
    expect(vieja.status).toBe(409);
    expect(codigo(vieja)).toBe('VERSION_CONFLICT');

    // Cambio válido: C pasa a ser directa de la dominante (efectivo 60 %).
    const mc = miembro(conC, companyC);
    const directa = await A()
      .patch(`/holding/grupos/${g.id}/miembros/${mc.id}`)
      .set('If-Match', `"${mc.version}"`)
      .send({ titularCompanyId: null })
      .expect(200);
    expect(miembro(directa.body as Grupo, companyC)).toMatchObject({
      titularCompanyId: null,
      version: mc.version + 1,
    });
    const part = await A()
      .get(`/holding/grupos/${g.id}/participaciones?hasta=2026-12-31`)
      .expect(200);
    expect(
      part.body.miembros.find(
        (x: { companyId: string }) => x.companyId === companyC,
      ),
    ).toMatchObject({ nivel: 1, participacionEfectivaPct: '60.000000' });
    const traza = (
      await A()
        .get(
          `/audit?entityType=corporate_group_member&entityId=${mc.id}&limit=200`,
        )
        .expect(200)
    ).body as {
      action: string;
      oldData: { parentCompanyId?: string | null } | null;
      newData: { parentCompanyId?: string | null } | null;
    }[];
    const upd = traza.find((t) => t.action === 'update')!;
    expect(upd.oldData?.parentCompanyId).toBe(companyB);
    expect(upd.newData?.parentCompanyId).toBeNull();
    expect(
      (await A().get('/audit/verify-integrity').expect(200)).body.integra,
    ).toBe(true);
  });

  it('seguridad: permisos, aislamiento y CHECK de autoparticipación', async () => {
    const g = await escenario();
    const lector = await createUserWithRole(app, tokenA, 'lector');
    const L = authed(app, lector.accessToken);
    const prohibido = await L.post(`/holding/grupos/${g.id}/miembros`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send(cuerpoC());
    expect(prohibido.status).toBe(403);
    rfc7807(prohibido);
    // Sin permiso de consolidación sobre B y C, el lector no ve sus datos.
    const sinAcceso = await L.get(
      `/holding/grupos/${g.id}/participaciones?hasta=2026-12-31`,
    );
    expect(sinAcceso.status).toBe(403);
    expect(codigo(sinAcceso)).toBe('HOLDING_COMPANY_ACCESS_DENIED');
    const ajeno = await B().get(
      `/holding/grupos/${g.id}/participaciones?hasta=2026-12-31`,
    );
    expect(ajeno.status).toBe(404);
    rfc7807(ajeno);
    const malaFecha = await A().get(
      `/holding/grupos/${g.id}/participaciones?hasta=31-12-2026`,
    );
    expect(malaFecha.status).toBe(400);

    await expect(
      getDb()
        .update(corporateGroupMembers)
        .set({ parentCompanyId: companyB })
        .where(eq(corporateGroupMembers.id, miembro(g, companyB).id)),
    ).rejects.toThrow();
  });
});
