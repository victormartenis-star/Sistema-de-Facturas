import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  bids,
  budgetItems,
  budgets,
  getDb,
  priceBankItems,
  projectEconomicProfiles,
  projects,
} from '@erp/db';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createContact,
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

const usuarioDe = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())
    .sub as string;

type Op = { token?: string; version?: number; clave?: string };

// Cifras sintéticas. Estudio: 1.000 m3 × 85,00 € + 2.500,500 m2 × 12,34 €
// = 115.856,17 €; con un 12 % sobre la venta, 131.654,74 €.
const LINEAS = [
  {
    codigo: '01.01',
    concepto: 'Hormigón sintético',
    unidad: 'm3',
    cantidadMilesimas: '1000000',
    costeUnitarioCentimos: '8500',
  },
  {
    codigo: '01.02',
    concepto: 'Solado sintético',
    unidad: 'm2',
    cantidadMilesimas: '2500500',
    costeUnitarioCentimos: '1234',
  },
];

const BC3 = [
  '~V|FIEBDC-3/2016|Prueba sintética|',
  '~C|OBR##||Obra sintética|0|',
  '~C|CAP01#||Capítulo 1|0|',
  '~C|P1|m2|Partida uno|100|',
  '~C|P2|m3|Partida dos|0|',
  '~D|OBR##|CAP01#|1|',
  '~D|CAP01#|P1|1|',
  '~D|CAP01#|P2|4|',
].join('\n');

describe('Fase 68 · Comercial: embudo, ofertas y adjudicación', () => {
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

  async function oportunidad(extra: Record<string, unknown> = {}) {
    const cliente = await createContact(app, admin, {
      kind: 'cliente',
      legalName: `Promotora sintética ${randomUUID().slice(0, 6)}`,
    });
    const r = await escribir('post', 'comercial/oportunidades', {
      codigo: `OP-${randomUUID().slice(0, 6)}`,
      titulo: 'Edificio sintético de viviendas',
      clienteId: cliente.id,
      tipologia: 'residencial',
      contratacion: 'privada',
      importeEstimadoCentimos: '15000000',
      probabilidadPb: 4_000,
      fechaDecision: '2027-02-15',
      ...extra,
    }).expect(201);
    return r.body as { id: string; version: number; code: string };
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

  it('hecho cuando: la oferta se estudia, se aprueba, se adjudica y se convierte en obra con su presupuesto', async () => {
    const op = await oportunidad();
    expect(op).toMatchObject({ stage: 'prospecto', probabilityBps: 4000 });

    // Estudio de costes con un 12 % de margen objetivo.
    const v1 = (
      await escribir('post', `comercial/oportunidades/${op.id}/ofertas`, {
        lineas: LINEAS,
        margenObjetivoPb: 1_200,
      }).expect(201)
    ).body;
    expect(v1).toMatchObject({
      number: 1,
      status: 'borrador',
      costCents: '11585617',
      saleCents: '13165474',
      marginBps: 1200,
      unpricedLines: 0,
    });

    // Gerencia sube el margen mínimo al 15 %: la oferta necesita su visto bueno.
    await escribir(
      'put',
      'comercial/parametros',
      { margenMinimoPb: 1_500 },
      { token: gerente },
    ).expect(200);
    problema(
      await escribir(
        'put',
        'comercial/parametros',
        { margenMinimoPb: 1_400 },
        { token: administracion, version: 1 },
      ),
      403,
      'PERMISSION_DENIED',
    );
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/presentar`,
        {},
        {
          version: v1.version,
        },
      ),
      409,
      'BID_MARGIN_APPROVAL_REQUIRED',
    );
    // Quien preparó la oferta no aprueba su margen.
    const yo = usuarioDe(administracion);
    expect(v1.createdBy).toBe(yo);
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/aprobar-margen`,
        {},
        {
          token: administracion,
          version: v1.version,
        },
      ),
      403,
      'PERMISSION_DENIED',
    );
    const aprobada = (
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/aprobar-margen`,
        {},
        {
          token: gerente,
          version: v1.version,
        },
      ).expect(201)
    ).body;
    expect(aprobada.marginApprovedBy).toBe(usuarioDe(gerente));

    // Regla del módulo general de aprobaciones: ofertas desde 100.000 €.
    await authed(app, admin)
      .post('/aprobaciones/reglas')
      .send({
        nombre: 'Ofertas grandes',
        operacion: 'oferta',
        importeMinimo: 100_000,
        rolRequerido: 'gerente',
      })
      .expect(201);
    const bloqueo = await escribir(
      'post',
      `comercial/ofertas/${v1.id}/presentar`,
      {},
      { version: aprobada.version },
    );
    problema(bloqueo, 409, 'APPROVAL_REQUIRED');
    expect(bloqueo.body).toMatchObject({
      operacion: 'oferta',
      importe: 131654.74,
    });
    const sol = await authed(app, administracion)
      .post('/aprobaciones/solicitudes')
      .send({ operacion: 'oferta', entidadId: v1.id })
      .expect(201);
    await authed(app, gerente)
      .post(`/aprobaciones/solicitudes/${sol.body.id}/aprobar`)
      .set('If-Match', `"${sol.body.version}"`)
      .send({ comentario: 'Conforme' })
      .expect(200);

    // Presentar: idempotente con la misma clave; otra carga con la misma clave, 409.
    const clave = randomUUID();
    const presentada = (
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/presentar`,
        {},
        {
          version: aprobada.version,
          clave,
        },
      ).expect(201)
    ).body;
    expect(presentada).toMatchObject({ status: 'presentada', submittedBy: yo });
    const repetida = await escribir(
      'post',
      `comercial/ofertas/${v1.id}/presentar`,
      {},
      { version: aprobada.version, clave },
    ).expect(201);
    expect(repetida.body).toEqual(presentada);
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/competidores`,
        { nombre: 'Competidor sintético A' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    await escribir('post', `comercial/ofertas/${v1.id}/competidores`, {
      nombre: 'Competidor sintético A',
      importeCentimos: '13900000',
    }).expect(201);
    const det = (await leer(`comercial/oportunidades/${op.id}`).expect(200))
      .body;
    expect(det).toMatchObject({ stage: 'presentada', margenMinimoPb: 1500 });
    expect(det.ofertas[0].competidores).toHaveLength(1);

    // Adjudicar: solo dirección y con la versión vigente.
    const adj = {
      codigoObra: 'OB-68-01',
      fechaAdjudicacion: '2026-12-10',
      fechaInicio: '2027-01-11',
      fechaFin: '2027-12-20',
    };
    problema(
      await escribir('post', `comercial/ofertas/${v1.id}/adjudicar`, adj, {
        version: presentada.version,
      }),
      403,
      'PERMISSION_DENIED',
    );
    problema(
      await escribir('post', `comercial/ofertas/${v1.id}/adjudicar`, adj, {
        token: gerente,
        version: presentada.version - 1,
      }),
      409,
      'VERSION_CONFLICT',
    );
    const ganada = (
      await escribir('post', `comercial/ofertas/${v1.id}/adjudicar`, adj, {
        token: gerente,
        version: presentada.version,
      }).expect(201)
    ).body;
    expect(ganada).toMatchObject({
      status: 'adjudicada',
      decisionDate: '2026-12-10',
      obra: {
        code: 'OB-68-01',
        status: 'adjudicada',
        contractAmount: '131654.74',
      },
    });

    const db = getDb();
    const [obra] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, ganada.obra.id));
    expect(obra).toMatchObject({
      startDate: '2027-01-11',
      expectedEnd: '2027-12-20',
    });
    const [presupuesto] = await db
      .select()
      .from(budgets)
      .where(eq(budgets.projectId, obra!.id));
    expect(presupuesto).toMatchObject({ status: 'activo', source: 'manual' });
    const partidas = await db
      .select()
      .from(budgetItems)
      .where(eq(budgetItems.budgetId, presupuesto!.id))
      .orderBy(budgetItems.sortOrder);
    expect(
      partidas.map((p) => [p.code, p.quantity, p.unitPrice, p.totalAmount]),
    ).toEqual([
      ['01.01', '1000.0000', '85.0000', '85000.00'],
      ['01.02', '2500.5000', '12.3400', '30856.17'],
    ]);
    const [perfil] = await db
      .select()
      .from(projectEconomicProfiles)
      .where(eq(projectEconomicProfiles.projectId, obra!.id));
    expect(perfil).toMatchObject({
      typology: 'residencial',
      bidSaleCents: 13_165_474n,
      bidCostCents: 11_585_617n,
      targetMarginBp: 1200,
    });
    const final = (await leer(`comercial/oportunidades/${op.id}`).expect(200))
      .body;
    expect(final).toMatchObject({ stage: 'adjudicada', projectId: obra!.id });

    // Auditoría en la misma transacción y nada decidido se toca.
    const eventos = await db
      .select({ tipo: auditLog.entityType })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.companyId, companyId),
          sql`${auditLog.meta}->>'fase' = '68'`,
        ),
      );
    expect(new Set(eventos.map((e) => e.tipo))).toEqual(
      new Set([
        'opportunity',
        'bid',
        'bid_competitor',
        'project',
        'commercial_settings',
      ]),
    );
    await expect(
      db.update(bids).set({ saleCents: 1n }).where(eq(bids.id, v1.id)),
    ).rejects.toThrow(/no admite ese cambio/);

    // Indicadores: 1 de 1 en número e importe; la cartera incluye la obra.
    const ind = (
      await leer('comercial/indicadores?periodo=2026-12&meses=3').expect(200)
    ).body;
    expect(ind.tasaExito.total).toMatchObject({
      decididas: 1,
      adjudicadas: 1,
      tasaNumeroPb: 10000,
      tasaImportePb: 10000,
    });
    expect(ind.tasaExito.porTipologia).toEqual([
      expect.objectContaining({ clave: 'residencial', adjudicadas: 1 }),
    ]);
    expect(ind.margenOfertadoVsReal.obras).toEqual([
      expect.objectContaining({ ofertadoPb: 1200, oportunidad: op.code }),
    ]);
    expect(
      ind.embudo.find((e: { etapa: string }) => e.etapa === 'adjudicada'),
    ).toMatchObject({ oportunidades: 1, importeCentimos: '13165474' });
  });

  it('BC3 con el banco de precios, versiones, pérdida con competidores y licitación', async () => {
    const lic = (
      await escribir('post', 'comercial/licitaciones', {
        expediente: 'EXP-SINT-01',
        organismo: 'Organismo sintético',
        titulo: 'Urbanización sintética',
        tipologia: 'obra_civil',
        valorEstimadoCentimos: '60000000',
        plazoMeses: 10,
        fechaLimite: '2027-01-20',
        grupo: 'G',
        subgrupo: 6,
        garantiaProvisionalCentimos: '0',
      }).expect(201)
    ).body;
    problema(
      await escribir('post', 'comercial/licitaciones', {
        expediente: 'EXP-SINT-01',
        organismo: 'Organismo sintético',
        titulo: 'Repetida',
        tipologia: 'obra_civil',
        valorEstimadoCentimos: '1',
        plazoMeses: 1,
        fechaLimite: '2027-01-20',
      }),
      409,
      'TENDER_REFERENCE_TAKEN',
    );
    const op = await oportunidad({
      contratacion: 'publica',
      licitacionId: lic.id,
      tipologia: 'obra_civil',
      probabilidadPb: 2_500,
    });
    problema(
      await escribir('post', 'comercial/oportunidades', {
        codigo: 'OP-OTRA',
        titulo: 'Otra oportunidad',
        tipologia: 'obra_civil',
        contratacion: 'publica',
        licitacionId: lic.id,
        probabilidadPb: 1_000,
      }),
      409,
      'TENDER_REFERENCE_TAKEN',
    );

    // Banco de precios (Fase 66): tres precios de «Partida dos» en m3.
    const db = getDb();
    const yo = usuarioDe(admin);
    await db.insert(priceBankItems).values(
      [4_000n, 5_000n, 7_000n].map((p) => ({
        companyId,
        createdBy: yo,
        source: 'manual',
        unit: 'm3',
        concept: 'Partida dos',
        conceptKey: 'partida dos',
        priceDate: '2026-10-01',
        unitPriceCents: p,
      })),
    );

    const v1 = (
      await escribir('post', `comercial/oportunidades/${op.id}/ofertas`, {
        ventaCentimos: '50000',
      }).expect(201)
    ).body;
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/presentar`,
        {},
        {
          version: v1.version,
        },
      ),
      409,
      'BID_STUDY_INCOMPLETE',
    );
    const sinBanco = (
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/bc3`,
        { contenido: BC3, usarBanco: false },
        { version: v1.version },
      ).expect(201)
    ).body;
    expect(sinBanco).toMatchObject({ unpricedLines: 1, costCents: '10000' });
    const conBanco = (
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/bc3`,
        { contenido: BC3 },
        { version: sinBanco.version },
      ).expect(201)
    ).body;
    // 1 × 100,00 € + 4 × 50,00 € (mediana del banco) = 300,00 €; venta 500,00 €.
    expect(conBanco).toMatchObject({
      unpricedLines: 0,
      costCents: '30000',
      saleCents: '50000',
      marginBps: 4000,
    });
    expect(conBanco.lines.map((l: { origen: string }) => l.origen)).toEqual([
      'bc3',
      'banco',
    ]);
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/bc3`,
        { contenido: '~V|FIEBDC-3/2016|Vacío|\n' },
        { version: conBanco.version },
      ),
      422,
      'BID_BC3_INVALID',
    );
    await escribir(
      'post',
      `comercial/ofertas/${v1.id}/presentar`,
      {},
      {
        version: conBanco.version,
      },
    ).expect(201);

    // Versión 2: la 1 queda sustituida y la oportunidad vuelve a estudio;
    // hace falta la versión de la oferta que se sustituye.
    const nueva = { lineas: conBanco.lines, ventaCentimos: '45000' };
    const urlOfertas = `comercial/oportunidades/${op.id}/ofertas`;
    problema(
      await escribir('post', urlOfertas, nueva),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir('post', urlOfertas, nueva, { version: conBanco.version }),
      409,
      'VERSION_CONFLICT',
    );
    const v2 = (
      await escribir('post', urlOfertas, nueva, {
        version: conBanco.version + 1,
      }).expect(201)
    ).body;
    expect(v2).toMatchObject({ number: 2, marginBps: 3333 });
    let det = (await leer(`comercial/oportunidades/${op.id}`).expect(200)).body;
    expect(det.stage).toBe('estudio');
    expect(det.ofertas.map((o: { status: string }) => o.status)).toEqual([
      'borrador',
      'sustituida',
    ]);
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${v1.id}/presentar`,
        {},
        {
          version: det.ofertas[1].version,
        },
      ),
      409,
      'BID_NOT_DRAFT',
    );
    await escribir(
      'post',
      `comercial/ofertas/${v2.id}/presentar`,
      {},
      {
        version: v2.version,
      },
    ).expect(201);
    det = (await leer(`comercial/oportunidades/${op.id}`).expect(200)).body;
    problema(
      await escribir(
        'post',
        `comercial/licitaciones/${lic.id}/descartar`,
        {
          motivo: 'Sin interés comercial sintético',
        },
        { version: lic.version },
      ),
      409,
      'TENDER_CLOSED',
    );

    // Perdida frente a un ganador; un segundo ganador no cabe.
    const perdida = (
      await escribir(
        'post',
        `comercial/oportunidades/${op.id}/perder`,
        {
          motivo: 'Precio sintético superior al ganador',
          ganador: 'Constructora sintética B',
          importeGanadorCentimos: '42000',
        },
        { version: det.version },
      ).expect(201)
    ).body;
    expect(perdida).toMatchObject({
      stage: 'perdida',
      winnerName: 'Constructora sintética B',
      winnerAmountCents: '42000',
    });
    await escribir('post', `comercial/ofertas/${v2.id}/competidores`, {
      nombre: 'Constructora sintética B',
      importeCentimos: '42000',
      ganador: true,
    }).expect(201);
    problema(
      await escribir('post', `comercial/ofertas/${v2.id}/competidores`, {
        nombre: 'Otra sintética',
        ganador: true,
      }),
      409,
      'BID_WINNER_EXISTS',
    );
    problema(
      await escribir('post', `comercial/oportunidades/${op.id}/ofertas`, {
        ventaCentimos: '1',
      }),
      409,
      'OPPORTUNITY_CLOSED',
    );
    const lics = (await leer('comercial/licitaciones').expect(200)).body;
    expect(lics).toEqual([
      expect.objectContaining({ id: lic.id, resultado: 'perdida' }),
    ]);
    await escribir(
      'post',
      `comercial/licitaciones/${lic.id}/descartar`,
      { motivo: 'Licitación cerrada sin adjudicar' },
      { version: lic.version },
    ).expect(201);

    const ind = (await leer('comercial/indicadores').expect(200)).body;
    expect(ind.tasaExito.total).toMatchObject({
      decididas: 1,
      adjudicadas: 0,
      tasaNumeroPb: 0,
    });
    expect(ind.tasaExito.porCliente[0].nombre).toMatch(/^Promotora sintética/);
  });

  it('roles, If-Match, validación, previsión ponderada y descarte', async () => {
    const op = await oportunidad();
    await leer('comercial/oportunidades', lector).expect(200);
    problema(
      await escribir('post', 'comercial/oportunidades', {}, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    problema(
      await authed(app, administracion).post('/comercial/oportunidades').send({
        codigo: 'OP-SIN-CLAVE',
        titulo: 'Sin clave de idempotencia',
        tipologia: 'otra',
        contratacion: 'privada',
        probabilidadPb: 100,
      }),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    problema(
      await escribir('post', 'comercial/oportunidades', {
        codigo: op.code,
        titulo: 'Repetida sintética',
        tipologia: 'otra',
        contratacion: 'privada',
        probabilidadPb: 100,
      }),
      409,
      'OPPORTUNITY_CODE_TAKEN',
    );
    problema(
      await escribir('post', 'comercial/oportunidades', {
        codigo: 'OP-X1',
        titulo: 'Probabilidad imposible',
        tipologia: 'otra',
        contratacion: 'privada',
        probabilidadPb: 10_001,
      }),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir('put', `comercial/oportunidades/${op.id}`, {
        codigo: op.code,
        titulo: 'Sin versión',
        tipologia: 'residencial',
        contratacion: 'privada',
        probabilidadPb: 4_000,
      }),
      428,
      'PRECONDITION_REQUIRED',
    );
    const editada = (
      await escribir(
        'put',
        `comercial/oportunidades/${op.id}`,
        {
          codigo: op.code,
          titulo: 'Edificio sintético corregido',
          tipologia: 'residencial',
          contratacion: 'privada',
          importeEstimadoCentimos: '20000000',
          probabilidadPb: 5_000,
          fechaDecision: '2027-01-20',
        },
        { version: op.version },
      ).expect(200)
    ).body;
    expect(editada.version).toBe(op.version + 1);

    // Previsión: 200.000 € × 50 % en enero de 2027.
    const ind = (
      await leer('comercial/indicadores?periodo=2026-12&meses=3').expect(200)
    ).body;
    expect(ind.prevision.meses[1]).toEqual({
      periodo: '2027-01',
      importeCentimos: '20000000',
      ponderadoCentimos: '10000000',
      oportunidades: 1,
    });
    expect(ind.embudoPonderadoCentimos).toBe('10000000');
    expect(ind.tasaExito.total.tasaNumeroPb).toBeNull();

    problema(
      await escribir(
        'post',
        `comercial/oportunidades/${op.id}/perder`,
        {
          motivo: 'Sin oferta presentada aún',
        },
        { version: editada.version },
      ),
      409,
      'BID_NOT_SUBMITTED',
    );
    // SoD: quien prepara la oferta (aunque sea dirección) no aprueba su margen.
    const propia = (
      await escribir(
        'post',
        `comercial/oportunidades/${op.id}/ofertas`,
        { lineas: LINEAS, margenObjetivoPb: 500 },
        { token: gerente },
      ).expect(201)
    ).body;
    problema(
      await escribir(
        'post',
        `comercial/ofertas/${propia.id}/aprobar-margen`,
        {},
        {
          token: gerente,
          version: propia.version,
        },
      ),
      403,
      'SOD_CONFLICT',
    );
    const enEstudio = (await leer(`comercial/oportunidades/${op.id}`)).body;
    const descartada = (
      await escribir(
        'post',
        `comercial/oportunidades/${op.id}/descartar`,
        { motivo: 'El cliente sintético aplaza la obra' },
        { version: enEstudio.version },
      ).expect(201)
    ).body;
    expect(descartada).toMatchObject({
      stage: 'descartada',
      closeReason: 'El cliente sintético aplaza la obra',
    });
    problema(
      await escribir(
        'put',
        `comercial/oportunidades/${op.id}`,
        {
          codigo: op.code,
          titulo: 'Tarde',
          tipologia: 'residencial',
          contratacion: 'privada',
          probabilidadPb: 4_000,
        },
        { version: descartada.version },
      ),
      409,
      'OPPORTUNITY_CLOSED',
    );
    problema(
      await leer(`comercial/oportunidades/${randomUUID()}`),
      404,
      'OPPORTUNITY_NOT_FOUND',
    );
  });
});
