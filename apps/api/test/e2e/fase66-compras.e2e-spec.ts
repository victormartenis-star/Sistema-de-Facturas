import type { INestApplication } from '@nestjs/common';
import { hoyMadrid } from '@erp/shared';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb, invoices, users } from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  addBudgetItem,
  authed,
  createBudget,
  createContact,
  createObraUser,
  createPhase,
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

// Cifras sintéticas. La petición se adjudica en un mes ya cerrado; el
// comparativo, hoy.
const MES_PASADO = '2026-11';
const MES_ACTUAL = hoyMadrid().slice(0, 7);
type Op = { token?: string; version?: number; clave?: string };

describe('Fase 66 · Compra estratégica', () => {
  let app: INestApplication;
  let admin: string, gerente: string, gerente2: string, administracion: string;
  let companyId: string;

  const escribir = (
    metodo: 'post' | 'put',
    url: string,
    d: object = {},
    op: Op = {},
  ) => {
    const r = authed(app, op.token ?? admin)
      [metodo](`/compras/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/compras/${url}`);
  const proveedor = async (nombre: string) =>
    (await createContact(app, admin, { kind: 'proveedor', legalName: nombre }))
      .id;

  /** Factura de compra aprobada (base en euros), como en las fases 55 y 60. */
  async function facturaCompra(contactId: string, fecha: string, base: string) {
    await getDb().insert(invoices).values({
      companyId,
      kind: 'compra',
      status: 'aprobada',
      contactId,
      invoiceNumber: randomUUID(),
      issueDate: fecha,
      baseAmount: base,
      vatAmount: '0',
      totalAmount: base,
    });
  }

  /**
   * Comparativo de tabiquería: presupuesto 2.000 €, tres ofertas (1.800,
   * 1.900 y 1.700) y adjudicación a la de 1.900, que no es la más barata.
   */
  async function comparativo() {
    const obra = await createProject(app, admin);
    const fase = await createPhase(app, admin, obra.id);
    const b = await createBudget(app, admin, obra.id);
    const partida = await addBudgetItem(app, admin, b.id, {
      name: 'Tabiquería de ladrillo',
      unit: 'm2',
      unitPrice: 20,
      quantity: 100,
      phaseId: fase.id,
    });
    const c = (
      await authed(app, admin)
        .post('/comparativos')
        .send({ projectId: obra.id, phaseId: fase.id, title: 'Tabiquería' })
        .expect(201)
    ).body;
    const ofertas: Record<string, string> = {};
    for (const [nombre, precio] of [
      ['Tabiques X SL', 18],
      ['Tabiques Y SL', 19],
      ['Tabiques Z SL', 17],
    ] as const) {
      const contactId = await proveedor(nombre);
      ofertas[nombre] = (
        await authed(app, admin)
          .post(`/comparativos/${c.id}/ofertas`)
          .send({
            contactId,
            lineas: [
              { budgetItemId: partida.id, unitPrice: precio, quantity: 100 },
            ],
          })
          .expect(201)
      ).body.id;
    }
    await authed(app, admin)
      .post(`/comparativos/${c.id}/adjudicar`)
      .send({ ofertaId: ofertas['Tabiques Y SL'] })
      .expect(201);
    return { obraId: obra.id as string, comparativoId: c.id as string };
  }

  /**
   * Petición con dos líneas (presupuesto 1.500 €), dos ofertas y
   * adjudicación por líneas al mejor precio de cada una: 1.400 €.
   */
  async function peticion() {
    const obra = await createProject(app, admin);
    const a = await proveedor('Hormigones A SL');
    const b = await proveedor('Bombeos B SL');
    const sc = (
      await escribir('post', 'solicitudes', {
        projectId: obra.id,
        titulo: 'Hormigonado',
        enviar: true,
        lineas: [
          {
            tipo: 'servicio',
            descripcion: 'Bombeo de hormigón',
            cantidad: 1,
            precioEstimado: 900,
          },
          {
            tipo: 'servicio',
            descripcion: 'Alquiler de grúa',
            unidad: 'h',
            cantidad: 10,
            precioEstimado: 60,
          },
        ],
      }).expect(201)
    ).body;
    const ap = (
      await authed(app, gerente)
        .post(`/compras/solicitudes/${sc.id}/aprobar`)
        .set('If-Match', `"${sc.version}"`)
        .expect(200)
    ).body;
    const pet = (
      await escribir(
        'post',
        `solicitudes/${sc.id}/peticion`,
        { proveedores: [a, b], fechaLimite: '2026-12-31' },
        { version: ap.version },
      ).expect(201)
    ).body;
    const [bombeo, grua] = pet.lineas;
    await authed(app, admin)
      .post(`/compras/peticiones/${pet.id}/ofertas`)
      .send({
        contactId: a,
        precios: [
          { lineaId: bombeo.id, precioUnitario: 950 },
          { lineaId: grua.id, precioUnitario: 55 },
        ],
      })
      .expect(200);
    const con = (
      await authed(app, admin)
        .post(`/compras/peticiones/${pet.id}/ofertas`)
        .send({
          contactId: b,
          precios: [
            { lineaId: bombeo.id, precioUnitario: 850 },
            { lineaId: grua.id, precioUnitario: 65 },
          ],
        })
        .expect(200)
    ).body;
    await escribir(
      'post',
      `peticiones/${pet.id}/adjudicar`,
      {
        fecha: `${MES_PASADO}-20`,
        porLinea: [
          { lineaId: bombeo.id, contactId: b },
          { lineaId: grua.id, contactId: a },
        ],
      },
      { version: con.version },
    ).expect(200);
    return { obraId: obra.id as string, peticionId: pet.id as string, a, b };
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
        sub: u!.id,
        companyId: ajena,
        email: u!.email,
        role: 'admin',
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  /** Lo que no admite cambios lo rechaza la base de datos. */
  const rechazaSql = (consulta: ReturnType<typeof sql>) =>
    expect(getDb().execute(consulta)).rejects.toThrow(/no admite ese cambio/);

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    gerente2 = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('banco de precios: cada adjudicación entra una vez, con índices, referencia y anulación', async () => {
    const cmp = await comparativo();
    await peticion();
    const todo = (await leer('banco-precios').expect(200)).body;
    expect(
      todo.items
        .map((i: { origen: string; precioCentimos: string; unidad: string }) =>
          [i.origen, i.unidad, i.precioCentimos].join(' '),
        )
        .sort(),
    ).toEqual(['comparativo m2 1900', 'peticion h 5500', 'peticion ud 85000']);
    // Lo anterior a la Fase 66 se recupera; repetir no duplica.
    expect(
      (await escribir('post', 'banco-precios/sincronizar').expect(201)).body,
    ).toEqual({ incorporados: 0 });

    for (const [precio, fecha] of [
      ['1800', '2026-06-10'],
      ['2600', '2026-06-20'],
    ])
      await escribir('post', 'banco-precios', {
        concepto: 'TABIQUERÍA  de ladrillo',
        unidad: 'm2',
        precioCentimos: precio,
        fecha,
        familia: 'albañilería',
      }).expect(201);
    const tab = (await leer('banco-precios?q=tabiqueria&unidad=M2').expect(200))
      .body;
    expect(tab.items).toHaveLength(3);
    expect(tab.referencia).toEqual({
      n: 3,
      medianaCents: '1900',
      minimoCents: '1800',
      maximoCents: '2600',
    });

    // Índices en milésimas: junio 100, el mes actual 105.
    await escribir('put', 'indices/ipc-obra/2026-06', {
      valorMilesimas: 100_000,
    }).expect(200);
    const idx = (
      await escribir('put', `indices/ipc-obra/${MES_ACTUAL}`, {
        valorMilesimas: 104_000,
      }).expect(200)
    ).body;
    problema(
      await escribir('put', `indices/ipc-obra/${MES_ACTUAL}`, {
        valorMilesimas: 105_000,
      }),
      428,
      'PRECONDITION_REQUIRED',
    );
    await escribir(
      'put',
      `indices/ipc-obra/${MES_ACTUAL}`,
      { valorMilesimas: 105_000 },
      { version: idx.version },
    ).expect(200);
    const act = (
      await leer('banco-precios?q=tabiqueria&unidad=m2&serie=ipc-obra').expect(
        200,
      )
    ).body;
    expect(act.serie).toMatchObject({
      periodo: MES_ACTUAL,
      valorMilesimas: '105000',
    });
    expect(
      act.items
        .map((i: { precioActualizadoCentimos: string }) =>
          Number(i.precioActualizadoCentimos),
        )
        .sort((x: number, y: number) => x - y),
    ).toEqual([1890, 1900, 2730]);
    expect(act.referencia.medianaCents).toBe('1900');

    // Anular: con If-Match y una sola vez; la base no deja tocar el resto.
    const caro = tab.items.find(
      (i: { precioCentimos: string }) => i.precioCentimos === '2600',
    );
    const motivo = { motivo: 'Precio de un suministro urgente atípico' };
    problema(
      await escribir('post', `banco-precios/${caro.id}/anular`, motivo),
      428,
      'PRECONDITION_REQUIRED',
    );
    await escribir('post', `banco-precios/${caro.id}/anular`, motivo, {
      version: 1,
    }).expect(201);
    problema(
      await escribir('post', `banco-precios/${caro.id}/anular`, motivo, {
        version: 2,
      }),
      409,
      'PRICE_BANK_ITEM_VOIDED',
    );
    expect(
      (await leer('banco-precios?q=tabiqueria&unidad=m2').expect(200)).body
        .referencia.n,
    ).toBe(2);
    await rechazaSql(
      sql`UPDATE price_bank_items SET void_reason = 'otro motivo cualquiera' WHERE id = ${caro.id}`,
    );
    await rechazaSql(sql`DELETE FROM price_bank_items WHERE id = ${caro.id}`);

    // El jefe de obra ve los precios sin obra y los de las suyas.
    const otra = await createProject(app, admin);
    const jefe = await createObraUser(app, admin, [otra.id]);
    const suyo = (
      await leer('banco-precios', jefe.tokens.accessToken).expect(200)
    ).body;
    expect(suyo.items.every((i: { obra: unknown }) => i.obra === null)).toBe(
      true,
    );
    problema(
      await leer(
        `banco-precios?projectId=${cmp.obraId}`,
        jefe.tokens.accessToken,
      ),
      404,
      'PROJECT_NOT_FOUND',
    );
    problema(
      await escribir(
        'post',
        'banco-precios',
        {
          concepto: 'Tabiquería',
          unidad: 'm2',
          precioCentimos: '1',
          fecha: '2026-06-01',
        },
        { token: jefe.tokens.accessToken },
      ),
      403,
      'PERMISSION_DENIED',
    );
  });

  it('cuadro de compras: ahorro, disciplina, excepciones con SoD y cierre del mes con huella', async () => {
    const cmp = await comparativo();
    const pet = await peticion();

    const hoy = (await leer('indicadores').expect(200)).body;
    expect(hoy.cerrado).toBe(false);
    expect(hoy.lotes).toHaveLength(1);
    expect(hoy.lotes[0]).toMatchObject({
      lote: 'comparativo',
      id: cmp.comparativoId,
      ahorro: {
        presupuestoCents: '200000',
        adjudicadoCents: '190000',
        ahorroCents: '10000',
        ahorroPb: 500,
      },
      disciplina: {
        numeroOfertas: 3,
        masBaratoCents: '170000',
        noMasBarato: true,
        sinJustificar: ['no_mas_barato'],
      },
    });

    const nov = (await leer(`indicadores?periodo=${MES_PASADO}`).expect(200))
      .body;
    expect(nov.lotes).toHaveLength(1);
    expect(nov.lotes[0]).toMatchObject({
      lote: 'peticion',
      id: pet.peticionId,
      fecha: `${MES_PASADO}-20`,
      adjudicatarios: [pet.a, pet.b].sort(),
      ahorro: {
        presupuestoCents: '150000',
        adjudicadoCents: '140000',
        ahorroPb: 667,
      },
      disciplina: {
        numeroOfertas: 2,
        masBaratoCents: '140000',
        noMasBarato: false,
        sinJustificar: ['pocas_ofertas'],
      },
    });
    expect(nov.disciplina).toEqual({
      lotes: 1,
      conPocasOfertas: 1,
      noMasBarato: 0,
      sinJustificar: 1,
    });
    const alertas = (await leer('alertas').expect(200)).body;
    expect(
      alertas
        .filter((a: { tipo: string }) => a.tipo === 'lote_sin_justificar')
        .map((a: { loteId: string; incumple: string[] }) => [
          a.loteId,
          a.incumple,
        ]),
    ).toEqual(
      expect.arrayContaining([
        [cmp.comparativoId, ['no_mas_barato']],
        [pet.peticionId, ['pocas_ofertas']],
      ]),
    );

    // Excepciones: solo lo que se incumple, una vez, y la decide otro.
    const exc = {
      lote: 'peticion',
      loteId: pet.peticionId,
      tipo: 'pocas_ofertas',
      motivo: 'Solo dos bombas disponibles en la zona esa semana',
    };
    problema(
      await escribir(
        'post',
        'excepciones',
        { ...exc, tipo: 'no_mas_barato' },
        { token: administracion },
      ),
      422,
      'PROCUREMENT_EXCEPTION_NOT_NEEDED',
    );
    problema(
      await escribir(
        'post',
        'excepciones',
        { ...exc, loteId: randomUUID() },
        { token: administracion },
      ),
      409,
      'PROCUREMENT_LOT_NOT_AWARDED',
    );
    const pedida = (
      await escribir('post', 'excepciones', exc, { token: gerente }).expect(201)
    ).body;
    problema(
      await escribir('post', 'excepciones', exc, { token: administracion }),
      409,
      'PROCUREMENT_EXCEPTION_DUPLICATED',
    );
    const decision = { aprobar: true, nota: 'Visto en comité de compras' };
    problema(
      await escribir('post', `excepciones/${pedida.id}/decidir`, decision, {
        token: gerente,
        version: 1,
      }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir('post', `excepciones/${pedida.id}/decidir`, decision, {
        token: administracion,
        version: 1,
      }),
      403,
      'PERMISSION_DENIED',
    );
    expect(
      (
        await escribir('post', `excepciones/${pedida.id}/decidir`, decision, {
          token: gerente2,
          version: 1,
        }).expect(201)
      ).body,
    ).toMatchObject({ estado: 'aprobada', nota: decision.nota });
    problema(
      await escribir('post', `excepciones/${pedida.id}/decidir`, decision, {
        token: gerente2,
        version: 2,
      }),
      409,
      'PROCUREMENT_EXCEPTION_DECIDED',
    );
    await rechazaSql(
      sql`UPDATE procurement_exceptions SET decision_note = 'cambiada' WHERE id = ${pedida.id}`,
    );
    expect(
      (await leer(`indicadores?periodo=${MES_PASADO}`).expect(200)).body
        .disciplina.sinJustificar,
    ).toBe(0);

    // Cierre del mes: dirección, una vez, solo meses terminados.
    problema(
      await escribir(
        'post',
        `indicadores/${MES_PASADO}/cerrar`,
        {},
        {
          token: administracion,
        },
      ),
      403,
      'PERMISSION_DENIED',
    );
    problema(
      await escribir(
        'post',
        `indicadores/${MES_ACTUAL}/cerrar`,
        {},
        {
          token: gerente,
        },
      ),
      400,
      'PROCUREMENT_PERIOD_NOT_CLOSED',
    );
    const clave = randomUUID();
    const cierre = (
      await escribir(
        'post',
        `indicadores/${MES_PASADO}/cerrar`,
        {},
        {
          token: gerente,
          clave,
        },
      ).expect(201)
    ).body;
    expect(cierre.huella).toMatch(/^[0-9a-f]{64}$/);
    expect(
      (
        await escribir(
          'post',
          `indicadores/${MES_PASADO}/cerrar`,
          {},
          {
            token: gerente,
            clave,
          },
        ).expect(201)
      ).body,
    ).toEqual(cierre);
    problema(
      await escribir(
        'post',
        `indicadores/${MES_PASADO}/cerrar`,
        {},
        {
          token: gerente,
        },
      ),
      409,
      'PROCUREMENT_KPIS_ALREADY_CLOSED',
    );
    const leido = (await leer(`indicadores?periodo=${MES_PASADO}`).expect(200))
      .body;
    expect(leido).toMatchObject({ cerrado: true, huella: cierre.huella });
    expect(leido.lotes).toEqual(cierre.lotes);
    await rechazaSql(
      sql`UPDATE procurement_kpis_monthly SET summary = '{}'::jsonb WHERE period = ${MES_PASADO}`,
    );
  });

  it('evaluaciones, concentración, alertas de proveedor y acuerdos marco con rappel y SoD', async () => {
    const pet = await peticion();
    const c = await proveedor('Cerrajería C SL');
    // Compras firmes: A 1.000 €, B 3.000 €, C 6.000 € (en el último año).
    await facturaCompra(pet.a, '2026-10-05', '1000.00');
    await facturaCompra(pet.b, '2026-10-06', '3000.00');
    await facturaCompra(c, '2026-10-07', '6000.00');

    const evaluar = (id: string, d: object, token = administracion) =>
      escribir('post', `proveedores/${id}/evaluaciones`, d, { token });
    const ea = (
      await evaluar(pet.a, {
        fecha: '2026-11-01',
        familia: 'hormigones',
        calidad: 80,
        plazo: 70,
        prl: 90,
        incidencias: 60,
        facturacionProveedorCentimos: '400000',
      }).expect(201)
    ).body;
    // (80·30 + 70·25 + 90·20 + 60·15) / 90 = 76,11 → 7.611 pb
    expect(ea).toMatchObject({
      puntuacionPb: 7611,
      resultado: 'homologado',
      comprasCentimos: '100000',
      dependenciaPb: 2500,
    });
    const eb = (
      await evaluar(pet.b, {
        fecha: '2026-11-01',
        familia: 'hormigones',
        calidad: 90,
        plazo: 90,
        prl: 40,
      }).expect(201)
    ).body;
    expect(eb).toMatchObject({ resultado: 'vetado', motivoVeto: 'prl' });
    await evaluar(c, {
      fecha: '2026-11-02',
      calidad: 75,
      facturacionProveedorCentimos: '1500000',
    }).expect(201);
    problema(
      await evaluar(pet.a, { fecha: '2026-11-01' }),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await evaluar(randomUUID(), { fecha: '2026-11-01', calidad: 50 }),
      404,
      'CONTACT_NOT_FOUND',
    );
    await rechazaSql(
      sql`UPDATE supplier_evaluations SET result = 'homologado' WHERE id = ${eb.id}`,
    );
    expect(
      (await leer(`proveedores/${pet.b}/evaluaciones`).expect(200)).body,
    ).toHaveLength(1);

    const nov = (await leer(`indicadores?periodo=${MES_PASADO}`).expect(200))
      .body;
    expect(nov.concentracion).toMatchObject({
      totalCents: '1000000',
      proveedores: 3,
      top10Pb: 10000,
      hhi: 4600,
    });
    expect(
      nov.concentracion.top.map(
        (t: { contactId: string; cuotaPb: number; alternativas: unknown }) => [
          t.contactId,
          t.cuotaPb,
          t.alternativas,
        ],
      ),
    ).toEqual([
      [c, 6000, null],
      [pet.b, 3000, 1],
      [pet.a, 1000, 0],
    ]);

    const alertas = (await leer('alertas').expect(200)).body;
    expect(alertas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tipo: 'proveedor_mal_evaluado',
          proveedor: expect.objectContaining({ id: pet.b }),
          resultado: 'vetado',
        }),
        expect.objectContaining({
          tipo: 'dependencia_alta',
          proveedorId: c,
          dependenciaPb: 4000,
        }),
      ]),
    );

    // Acuerdo marco: rappel a origen, plazo legal y SoD al activar.
    const acuerdo = {
      codigo: 'AM-HORM-1',
      proveedorId: pet.a,
      familia: 'hormigones',
      desde: '2026-01-01',
      hasta: '2026-12-31',
      plazoPagoDias: 45,
      tramos: [
        { desdeCentimos: '50000', pb: 100 },
        { desdeCentimos: '200000', pb: 200 },
      ],
    };
    problema(
      await escribir(
        'post',
        'acuerdos-marco',
        { ...acuerdo, plazoPagoDias: 61 },
        { token: administracion },
      ),
      400,
      'VALIDATION_ERROR',
    );
    const am = (
      await escribir('post', 'acuerdos-marco', acuerdo, {
        token: administracion,
      }).expect(201)
    ).body;
    problema(
      await escribir('post', 'acuerdos-marco', acuerdo, {
        token: administracion,
      }),
      409,
      'FRAMEWORK_AGREEMENT_CODE_TAKEN',
    );
    const corregido = (
      await escribir(
        'put',
        `acuerdos-marco/${am.id}`,
        { ...acuerdo, plazoPagoDias: 30 },
        { token: gerente, version: am.version },
      ).expect(200)
    ).body;
    // Lo corrigió el gerente y luego administración: el gerente sigue sin
    // poder activarlo, aunque ya no sea el último en tocarlo.
    const recorregido = (
      await escribir(
        'put',
        `acuerdos-marco/${am.id}`,
        { ...acuerdo, plazoPagoDias: 30, notas: 'Revisado por administración' },
        { token: administracion, version: corregido.version },
      ).expect(200)
    ).body;
    problema(
      await escribir(
        'post',
        `acuerdos-marco/${am.id}/activar`,
        {},
        {
          token: gerente,
          version: recorregido.version,
        },
      ),
      403,
      'SOD_CONFLICT',
    );
    const vigente = (
      await escribir(
        'post',
        `acuerdos-marco/${am.id}/activar`,
        {},
        {
          token: gerente2,
          version: recorregido.version,
        },
      ).expect(201)
    ).body;
    expect(vigente).toMatchObject({ estado: 'vigente', plazoPagoDias: 30 });
    const leido = (await leer(`acuerdos-marco/${am.id}`).expect(200)).body;
    expect(leido.rappel).toEqual({
      volumenCents: '100000',
      pb: 100,
      rappelCents: '1000',
      siguiente: { desdeCents: '200000', pb: 200, faltaCents: '100000' },
    });
    expect(
      (await leer(`indicadores?periodo=${MES_PASADO}`).expect(200)).body
        .acuerdos,
    ).toEqual({ vigentes: 1, rappelDevengadoCents: '1000' });
    problema(
      await escribir('put', `acuerdos-marco/${am.id}`, acuerdo, {
        token: administracion,
        version: vigente.version,
      }),
      409,
      'FRAMEWORK_AGREEMENT_NOT_DRAFT',
    );
    await rechazaSql(
      sql`UPDATE framework_agreements SET payment_days = 10 WHERE id = ${am.id}`,
    );
    const solapado = (
      await escribir(
        'post',
        'acuerdos-marco',
        { ...acuerdo, codigo: 'AM-HORM-2', desde: '2026-06-01' },
        { token: administracion },
      ).expect(201)
    ).body;
    problema(
      await escribir(
        'post',
        `acuerdos-marco/${solapado.id}/activar`,
        {},
        {
          token: gerente,
          version: solapado.version,
        },
      ),
      409,
      'FRAMEWORK_AGREEMENT_OVERLAP',
    );
    expect(
      (
        await escribir(
          'post',
          `acuerdos-marco/${am.id}/cancelar`,
          {},
          {
            token: gerente,
            version: vigente.version,
          },
        ).expect(201)
      ).body,
    ).toMatchObject({ estado: 'cancelado' });
    await rechazaSql(
      sql`UPDATE framework_agreements SET status = 'vigente', cancelled_by = NULL, cancelled_at = NULL WHERE id = ${am.id}`,
    );
  });

  it('roles, empresas, idempotencia y errores RFC 7807', async () => {
    await comparativo();
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    const jefe = await createObraUser(app, admin, []);
    await leer('indicadores', lector).expect(200);
    problema(
      await leer('indicadores', jefe.tokens.accessToken),
      403,
      'PERMISSION_DENIED',
    );
    expect(
      (
        await escribir(
          'post',
          'banco-precios/sincronizar',
          {},
          { token: lector },
        )
      ).status,
    ).toBe(403);
    problema(
      await leer(`indicadores?periodo=2999-01`),
      400,
      'PROCUREMENT_PERIOD_IN_FUTURE',
    );
    problema(await leer('banco-precios?zona=x'), 400, 'VALIDATION_ERROR');

    const precio = {
      concepto: 'Pintura plástica',
      unidad: 'm2',
      precioCentimos: '450',
      fecha: '2026-11-03',
    };
    problema(
      await authed(app, admin).post('/compras/banco-precios').send(precio),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const clave = randomUUID();
    const p1 = (
      await escribir('post', 'banco-precios', precio, { clave }).expect(201)
    ).body;
    expect(
      (await escribir('post', 'banco-precios', precio, { clave }).expect(201))
        .body,
    ).toEqual(p1);
    problema(
      await escribir(
        'post',
        'banco-precios',
        { ...precio, precioCentimos: '460' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir('post', 'banco-precios', {
        ...precio,
        fecha: '2999-01-01',
      }),
      422,
      'VALIDATION_ERROR',
    );

    // Otra empresa no ve nada de esta.
    const ajeno = await tokenAjeno();
    const suyo = (await leer('banco-precios', ajeno).expect(200)).body;
    expect(suyo.items).toEqual([]);
    expect((await leer(`indicadores`, ajeno).expect(200)).body.lotes).toEqual(
      [],
    );
    problema(
      await leer(`acuerdos-marco/${randomUUID()}`, ajeno),
      404,
      'FRAMEWORK_AGREEMENT_NOT_FOUND',
    );
    const contacto = await proveedor('Proveedor propio SL');
    problema(
      await leer(`proveedores/${contacto}/evaluaciones`, ajeno),
      404,
      'CONTACT_NOT_FOUND',
    );
    const [auditado] = (
      await getDb().execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'price_bank_item' AND entity_id = ${p1.id}`,
      )
    ).rows;
    expect(auditado!.n).toBe('1');
  });
});
