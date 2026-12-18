import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  bankGuarantees,
  certificacionesSubcontrata,
  certifications,
  contratosObra,
  contratosSubcontrata,
  getDb,
  invoiceLines,
  invoices,
  proveedores,
  users,
} from '@erp/db';
import { signJwt } from '../../src/auth/jwt';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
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

type Op = { token?: string; version?: number; clave?: string };

// Cifras sintéticas. Fórmula: 0,15·C + 0,20·S + 0,10·E + 0,55 fija, con
// base en diciembre de 2023 y formalización el 10-01-2024.
const FORMULA = {
  tipo: 'oficial',
  referencia: 'Fórmula sintética 01',
  terminos: [
    { indice: 'C', coeficientePb: 1_500 },
    { indice: 'S', coeficientePb: 2_000 },
    { indice: 'E', coeficientePb: 1_000 },
  ],
  fijoPb: 5_500,
  periodoBase: '2023-12',
  fechaFormalizacion: '2024-01-10',
};
const INDICES = {
  fuente: 'Serie sintética de pruebas',
  indices: [
    { codigo: 'C', periodo: '2023-12', valor: '1.2', definitivo: true },
    { codigo: 'S', periodo: '2023-12', valor: '2', definitivo: true },
    { codigo: 'E', periodo: '2023-12', valor: '1.5', definitivo: true },
    { codigo: 'C', periodo: '2026-03', valor: '1.32', definitivo: true },
    { codigo: 'S', periodo: '2026-03', valor: '2.3', definitivo: true },
    { codigo: 'E', periodo: '2026-03', valor: '1.35' },
  ],
};

describe('Fase 67 · Revisión de precios y contratación pública', () => {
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
      [metodo](`/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = admin) =>
    authed(app, token).get(`/${url}`);

  /** Obra, cliente y contrato de 1.000.000 € con el cliente. */
  async function contrato(tipo: 'cliente' | 'subcontrata' = 'cliente') {
    const obra = await createProject(app, admin);
    const cliente = await createContact(app, admin, {
      kind: 'cliente',
      legalName: `Administración sintética ${randomUUID().slice(0, 6)}`,
    });
    const [c] = await getDb()
      .insert(contratosObra)
      .values({
        companyId,
        projectId: obra.id,
        contactId: cliente.id,
        tipo,
        importe: '1000000.00',
        fechaFirma: '2024-01-10',
        retencionPct: '0.00',
      })
      .returning();
    return {
      obraId: obra.id as string,
      clienteId: cliente.id as string,
      id: c!.id,
    };
  }

  async function certificacion(
    projectId: string,
    seq: number,
    fecha: string,
    origen: string,
    periodo: string,
  ) {
    const [c] = await getDb()
      .insert(certifications)
      .values({
        companyId,
        projectId,
        seq,
        certDate: fecha,
        cumulativePct: '0.00',
        cumulativeAmount: origen,
        periodAmount: periodo,
      })
      .returning();
    return c!.id;
  }

  /** Fórmula creada por gerente y activada por gerente2 (SoD). */
  async function formulaVigente(contratoId: string) {
    const f = (
      await escribir(
        'post',
        `contratos/${contratoId}/revision-precios`,
        FORMULA,
        {
          token: gerente,
        },
      ).expect(201)
    ).body;
    return (
      await escribir(
        'post',
        `contratos/${contratoId}/revision-precios/${f.id}/activar`,
        {},
        { token: gerente2, version: f.version },
      ).expect(201)
    ).body;
  }

  const lineasAsiento = async (entryId: string) =>
    (
      await getDb().execute<{ code: string; debit: string; credit: string }>(
        sql`SELECT a.code, l.debit, l.credit FROM journal_entry_lines l JOIN ledger_accounts a ON a.id = l.account_id WHERE l.entry_id = ${entryId} ORDER BY l.line_no`,
      )
    ).rows.map((l) => `${l.code}:${l.debit}:${l.credit}`);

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

  it('test de oro: Kt 1,035 sobre 150.000 € revisables factura 5.250,00 € con asiento 430/705/477', async () => {
    await escribir('post', 'indices/importar', INDICES, {
      token: administracion,
    }).expect(201);
    const c = await contrato();
    const base = `contratos/${c.id}/revision-precios`;
    const borrador = (
      await escribir('post', base, FORMULA, { token: gerente }).expect(201)
    ).body;
    expect(borrador).toMatchObject({
      status: 'borrador',
      minMonths: 24,
      minExecutedBps: 2000,
    });
    problema(
      await escribir('post', base, FORMULA, { token: gerente }),
      409,
      'PRICE_REVISION_FORMULA_EXISTS',
    );
    // Quien la prepara no la activa; administración tampoco.
    problema(
      await escribir(
        'post',
        `${base}/${borrador.id}/activar`,
        {},
        {
          token: gerente,
          version: borrador.version,
        },
      ),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(
        'post',
        `${base}/${borrador.id}/activar`,
        {},
        {
          token: administracion,
          version: borrador.version,
        },
      ),
      403,
      'PERMISSION_DENIED',
    );
    const vigente = (
      await escribir(
        'post',
        `${base}/${borrador.id}/activar`,
        {},
        {
          token: gerente2,
          version: borrador.version,
        },
      ).expect(201)
    ).body;
    expect(vigente.status).toBe('vigente');
    expect(
      vigente.terms.map((t: { baseMicro: string }) => t.baseMicro),
    ).toEqual(['1200000', '2000000', '1500000']);
    problema(
      await escribir('put', `${base}/${vigente.id}`, FORMULA, {
        token: gerente,
        version: vigente.version,
      }),
      409,
      'PRICE_REVISION_FORMULA_NOT_DRAFT',
    );

    // Certificación de marzo de 2026: de 150.000 € a 350.000 € a origen. El
    // umbral del 20 % son 200.000 €: se revisan 150.000 €.
    const certId = await certificacion(
      c.obraId,
      1,
      '2026-03-31',
      '350000.00',
      '200000.00',
    );
    expect((await leer(base).expect(200)).body.pendientes).toHaveLength(1);
    const rev = (
      await escribir(
        'post',
        `${base}/calcular`,
        { certificationId: certId },
        {
          token: administracion,
        },
      ).expect(201)
    ).body;
    expect(rev).toMatchObject({
      period: '2026-03',
      applies: true,
      previousCents: '15000000',
      cumulativeCents: '35000000',
      revisableCents: '15000000',
      excludedCents: '5000000',
      ktMicro: '1035000',
      amountCents: '525000',
      provisional: true,
      status: 'calculada',
    });
    problema(
      await escribir('post', `${base}/calcular`, { certificationId: certId }),
      409,
      'PRICE_REVISION_ALREADY_CALCULATED',
    );
    expect((await leer(base).expect(200)).body.pendientes).toHaveLength(0);

    const factura = {
      invoiceNumber: `REV-${randomUUID().slice(0, 8)}`,
      issueDate: '2026-04-15',
    };
    problema(
      await escribir('post', `${base}/revisiones/${rev.id}/facturar`, factura, {
        token: administracion,
        version: rev.version,
      }),
      403,
      'SOD_CONFLICT',
    );
    // Otro contrato de cliente de la misma obra no alcanza esta revisión.
    const [otro] = await getDb()
      .insert(contratosObra)
      .values({
        companyId,
        projectId: c.obraId,
        contactId: c.clienteId,
        tipo: 'cliente',
        importe: '10000.00',
      })
      .returning();
    problema(
      await escribir(
        'post',
        `contratos/${otro!.id}/revision-precios/revisiones/${rev.id}/facturar`,
        factura,
        { token: gerente2, version: rev.version },
      ),
      404,
      'PRICE_REVISION_NOT_FOUND',
    );
    // Sin facturar la certificación de origen no se factura su revisión.
    problema(
      await escribir('post', `${base}/revisiones/${rev.id}/facturar`, factura, {
        token: gerente2,
        version: rev.version,
      }),
      409,
      'PRICE_REVISION_CERTIFICATION_NOT_INVOICED',
    );
    await getDb().execute(
      sql`UPDATE certifications SET status = 'facturada' WHERE id = ${certId}`,
    );
    const facturada = (
      await escribir('post', `${base}/revisiones/${rev.id}/facturar`, factura, {
        token: gerente2,
        version: rev.version,
      }).expect(201)
    ).body;
    expect(facturada.status).toBe('facturada');
    const [f] = (
      await getDb().execute<{
        base_amount: string;
        vat_amount: string;
        total_amount: string;
        status: string;
      }>(
        sql`SELECT base_amount, vat_amount, total_amount, status FROM invoices WHERE id = ${facturada.invoiceId}`,
      )
    ).rows;
    expect(f).toEqual({
      base_amount: '5250.00',
      vat_amount: '1102.50',
      total_amount: '6352.50',
      status: 'aprobada',
    });
    expect((await lineasAsiento(facturada.journalEntryId)).sort()).toEqual(
      ['4300:6352.50:0.00', '4770:0.00:1102.50', '7050:0.00:5250.00'].sort(),
    );

    // Antes del plazo de dos años no hay revisión ni factura.
    const temprana = await certificacion(
      c.obraId,
      2,
      '2025-06-30',
      '100000.00',
      '50000.00',
    );
    const r2 = (
      await escribir('post', `${base}/calcular`, {
        certificationId: temprana,
      }).expect(201)
    ).body;
    expect(r2).toMatchObject({
      applies: false,
      reason: 'plazo_minimo',
      amountCents: '0',
      ktMicro: '1000000',
    });
    problema(
      await escribir('post', `${base}/revisiones/${r2.id}/facturar`, factura, {
        token: gerente2,
        version: r2.version,
      }),
      409,
      'PRICE_REVISION_NOT_INVOICEABLE',
    );
    await escribir(
      'post',
      `${base}/revisiones/${r2.id}/anular`,
      { motivo: 'Calculada por error de pruebas' },
      {
        version: r2.version,
      },
    ).expect(201);
    // Sin el índice del mes no se calcula.
    const abril = await certificacion(
      c.obraId,
      3,
      '2026-04-30',
      '400000.00',
      '50000.00',
    );
    problema(
      await escribir('post', `${base}/calcular`, { certificationId: abril }),
      409,
      'PRICE_REVISION_INDEX_MISSING',
    );

    await rechazaSql(
      sql`UPDATE price_revisions SET amount_cents = 1 WHERE id = ${rev.id}`,
    );
    await rechazaSql(sql`DELETE FROM price_indices WHERE code = 'C'`);
    await rechazaSql(
      sql`UPDATE price_revision_formulas SET fixed_bps = 0 WHERE id = ${vigente.id}`,
    );
  });

  it('índices con revisiones y definitivos; traslado de la revisión a una subcontrata', async () => {
    await escribir('post', 'indices/importar', INDICES).expect(201);
    const cambio = {
      fuente: 'Corrección sintética',
      indices: [{ codigo: 'E', periodo: '2026-03', valor: '1.36' }],
    };
    expect(
      (await escribir('post', 'indices/importar', cambio).expect(201)).body,
    ).toMatchObject({
      importados: 1,
      sinCambios: 0,
    });
    expect(
      (await escribir('post', 'indices/importar', cambio).expect(201)).body,
    ).toMatchObject({
      importados: 0,
      sinCambios: 1,
    });
    problema(
      await escribir('post', 'indices/importar', {
        fuente: 'Corrección sintética',
        indices: [{ codigo: 'C', periodo: '2026-03', valor: '1.33' }],
      }),
      409,
      'PRICE_INDEX_DEFINITIVE',
    );
    const e = (await leer('indices?codigo=E&desde=2026-01').expect(200)).body;
    expect(e).toEqual([
      expect.objectContaining({
        period: '2026-03',
        revision: 2,
        valueMicro: '1360000',
      }),
    ]);
    // Vuelta al valor del test de oro para el traslado.
    await escribir('post', 'indices/importar', {
      fuente: 'Definitivo sintético',
      indices: [
        { codigo: 'E', periodo: '2026-03', valor: '1.35', definitivo: true },
      ],
    }).expect(201);

    const c = await contrato();
    const madre = await formulaVigente(c.id);
    const base = `contratos/${c.id}/revision-precios`;
    const [prov] = await getDb()
      .insert(proveedores)
      .values({
        companyId,
        razonSocial: 'Subcontrata sintética SL',
        cifNif: 'B00000000',
      })
      .returning();
    const [sub] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId,
        proveedorId: prov!.id,
        proyectoId: c.obraId,
        numeroContrato: 'SUB-01',
        fechaInicio: '2024-01-10',
        fechaFinPrevista: '2027-01-10',
        importeTotal: '200000.00',
        status: 'activo',
      })
      .returning();
    const [cs] = await getDb()
      .insert(certificacionesSubcontrata)
      .values({
        companyId,
        contratoId: sub!.id,
        numero: 1,
        fecha: '2026-03-31',
        periodoDesde: '2026-03-01',
        periodoHasta: '2026-03-31',
        importeOrigen: '120000.00',
        importeAnterior: '40000.00',
        importePeriodo: '80000.00',
        retencionPct: '5.00',
        retencionImporte: '4000.00',
        importeLiquido: '76000.00',
        status: 'aprobada',
        aprobadaAt: new Date(),
      })
      .returning();
    const traslado = (
      await escribir(
        'post',
        `${base}/${madre.id}/traslados`,
        {
          contratoSubcontrataId: sub!.id,
          trasladoPb: 5_000,
        },
        { token: gerente },
      ).expect(201)
    ).body;
    expect(traslado).toMatchObject({
      status: 'borrador',
      transferBps: 5000,
      parentFormulaId: madre.id,
    });
    problema(
      await escribir('post', `${base}/calcular`, { certSubcontrataId: cs!.id }),
      409,
      'PRICE_REVISION_TRANSFER_NOT_SUBCONTRACT',
    );
    await escribir(
      'post',
      `${base}/${traslado.id}/activar`,
      {},
      {
        token: gerente2,
        version: traslado.version,
      },
    ).expect(201);
    // Umbral 40.000 €: se revisan 80.000 € × 0,035 = 2.800 €, la mitad 1.400 €.
    const r = (
      await escribir('post', `${base}/calcular`, {
        certSubcontrataId: cs!.id,
      }).expect(201)
    ).body;
    expect(r).toMatchObject({
      formulaId: traslado.id,
      revisableCents: '8000000',
      ktMicro: '1035000',
      amountCents: '140000',
      provisional: false,
    });
    problema(
      await escribir(
        'post',
        `${base}/revisiones/${r.id}/facturar`,
        {
          invoiceNumber: 'NO-SE-EMITE',
          issueDate: '2026-04-15',
        },
        { token: gerente2, version: r.version },
      ),
      409,
      'PRICE_REVISION_NOT_INVOICEABLE',
    );
    problema(
      await escribir(
        'post',
        `${base}/${madre.id}/anular`,
        { motivo: 'Cambio de fórmula pactada' },
        {
          version: madre.version,
        },
      ),
      409,
      'PRICE_REVISION_FORMULA_NOT_ACTIVE',
    );
  });

  it('clasificación con aviso antes de licitar, garantías e intereses de demora con asiento 5720/7690', async () => {
    const clas = {
      grupo: 'C',
      subgrupo: 2,
      categoria: 3,
      fechaResolucion: '2025-06-01',
      caducidad: '2099-06-30',
    };
    problema(
      await escribir('post', 'clasificacion-contratista', clas, {
        token: administracion,
      }),
      403,
      'PERMISSION_DENIED',
    );
    const c1 = (
      await escribir('post', 'clasificacion-contratista', clas, {
        token: gerente,
      }).expect(201)
    ).body;
    const req = (
      await leer(
        'clasificacion-contratista/requisito?grupo=C&subgrupo=2&valorEstimadoCentimos=120000000&plazoMeses=6',
      ).expect(200)
    ).body;
    expect(req).toMatchObject({
      exigible: true,
      categoriaExigida: 4,
      categoriaPropia: 3,
      cumple: false,
    });
    const c2 = (
      await escribir(
        'post',
        'clasificacion-contratista',
        { ...clas, categoria: 4, fechaResolucion: '2026-06-01' },
        {
          token: gerente,
        },
      ).expect(201)
    ).body;
    const lista = (
      await leer('clasificacion-contratista', administracion).expect(200)
    ).body;
    expect(lista).toEqual([
      expect.objectContaining({ id: c2.id, category: 4, estado: 'vigente' }),
    ]);
    const [antigua] = (
      await getDb().execute<{ superseded_by: string }>(
        sql`SELECT superseded_by FROM contractor_classifications WHERE id = ${c1.id}`,
      )
    ).rows;
    expect(antigua!.superseded_by).toBe(c2.id);
    expect(
      (
        await leer(
          'clasificacion-contratista/requisito?grupo=C&subgrupo=2&valorEstimadoCentimos=120000000&plazoMeses=6',
        ).expect(200)
      ).body.cumple,
    ).toBe(true);
    await rechazaSql(
      sql`UPDATE contractor_classifications SET category = 6 WHERE id = ${c1.id}`,
    );

    const c = await contrato();
    await getDb().insert(bankGuarantees).values({
      companyId,
      reference: 'AV-SINT-01',
      type: 'garantia_definitiva',
      direction: 'emitido',
      issuer: 'Banco sintético',
      projectId: c.obraId,
      contratoObraId: c.id,
      amount: '30000.00',
      outstandingAmount: '30000.00',
      commissionsAmount: '150.00',
      issueDate: '2024-01-05',
    });
    expect(
      (await leer(`contratos/${c.id}/garantias`).expect(200)).body,
    ).toMatchObject({
      definitivaExigible: '50000.00',
      definitivaCubierta: '30000.00',
      faltaDefinitiva: '20000.00',
      costeAvales: '150.00',
    });

    // Factura de 121.000 € de una certificación del 31-01-2026: vencía el
    // 01-04-2026 y se cobró el 30-06-2026 (90 días al 12,15 %).
    const factura = async (total: string) => {
      const [f] = await getDb()
        .insert(invoices)
        .values({
          companyId,
          kind: 'venta',
          status: 'aprobada',
          contactId: c.clienteId,
          invoiceNumber: randomUUID(),
          issueDate: '2026-01-31',
          baseAmount: '100000.00',
          vatAmount: '21000.00',
          totalAmount: total,
        })
        .returning();
      await getDb().insert(invoiceLines).values({
        invoiceId: f!.id,
        description: 'Certificación sintética',
        baseAmount: '100000.00',
        projectId: c.obraId,
      });
      return f!.id;
    };
    const tarde = await factura('121000.00');
    const url = `contratos/${c.id}/intereses-demora`;
    const reclamacion = {
      invoiceId: tarde,
      fechaCertificacion: '2026-01-31',
      fechaPago: '2026-06-30',
      tipoPb: 1_215,
    };
    const rec = (
      await escribir('post', url, reclamacion, {
        token: administracion,
      }).expect(201)
    ).body;
    expect(rec).toMatchObject({
      dueDate: '2026-04-01',
      days: 90,
      principalCents: '12100000',
      amountCents: '362503',
      status: 'reclamada',
    });
    problema(
      await escribir('post', url, reclamacion),
      409,
      'LATE_INTEREST_CLAIM_EXISTS',
    );
    problema(
      await escribir('post', url, {
        ...reclamacion,
        invoiceId: await factura('121000.00'),
        fechaPago: '2026-03-15',
      }),
      409,
      'LATE_INTEREST_NOT_DUE',
    );
    problema(
      await escribir(
        'post',
        `${url}/${rec.id}/cobrar`,
        { fechaCobro: '2026-07-15' },
        {
          token: administracion,
          version: rec.version,
        },
      ),
      403,
      'SOD_CONFLICT',
    );
    const cobrada = (
      await escribir(
        'post',
        `${url}/${rec.id}/cobrar`,
        { fechaCobro: '2026-07-15' },
        {
          token: gerente,
          version: rec.version,
        },
      ).expect(201)
    ).body;
    expect(cobrada.status).toBe('cobrada');
    expect(await lineasAsiento(cobrada.journalEntryId)).toEqual([
      '5720:3625.03:0.00',
      '7690:0.00:3625.03',
    ]);
    expect((await leer(url).expect(200)).body).toHaveLength(1);
  });

  it('roles, obras, empresas, versión, idempotencia y errores RFC 7807', async () => {
    const c = await contrato();
    const base = `contratos/${c.id}/revision-precios`;
    const lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    await leer(base, lector).expect(200);
    expect(
      (await escribir('post', base, FORMULA, { token: lector })).status,
    ).toBe(403);
    const ajenoObra = await createObraUser(app, admin, []);
    problema(
      await leer(base, ajenoObra.tokens.accessToken),
      404,
      'CONTRACT_NOT_FOUND',
    );
    const jefe = await createObraUser(app, admin, [c.obraId]);
    await leer(base, jefe.tokens.accessToken).expect(200);
    problema(
      await leer(`contratos/${c.id}/garantias`, jefe.tokens.accessToken),
      403,
      'PERMISSION_DENIED',
    );
    const ajeno = await tokenAjeno();
    problema(await leer(base, ajeno), 404, 'CONTRACT_NOT_FOUND');
    expect((await leer('indices', ajeno).expect(200)).body).toEqual([]);

    problema(
      await authed(app, admin).post(`/${base}`).send(FORMULA),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    problema(
      await escribir('post', base, { ...FORMULA, fijoPb: 5_000 }),
      400,
      'VALIDATION_ERROR',
    );
    const sub = await contrato('subcontrata');
    problema(
      await escribir('post', `contratos/${sub.id}/revision-precios`, FORMULA),
      409,
      'PRICE_REVISION_CONTRACT_NOT_CLIENT',
    );
    const clave = randomUUID();
    const f1 = (
      await escribir('post', base, FORMULA, { token: gerente, clave }).expect(
        201,
      )
    ).body;
    expect(
      (
        await escribir('post', base, FORMULA, { token: gerente, clave }).expect(
          201,
        )
      ).body,
    ).toEqual(f1);
    problema(
      await escribir(
        'post',
        base,
        { ...FORMULA, referencia: 'Otra' },
        { token: gerente, clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir(
        'post',
        `${base}/${f1.id}/activar`,
        {},
        { token: gerente2, version: f1.version + 1 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    problema(
      await escribir(
        'post',
        `${base}/${f1.id}/activar`,
        {},
        { token: gerente2 },
      ),
      428,
      'PRECONDITION_REQUIRED',
    );
    // Sin los índices del mes base no se activa.
    problema(
      await escribir(
        'post',
        `${base}/${f1.id}/activar`,
        {},
        { token: gerente2, version: f1.version },
      ),
      409,
      'PRICE_REVISION_INDEX_MISSING',
    );
    const editada = (
      await escribir(
        'put',
        `${base}/${f1.id}`,
        { ...FORMULA, franquiciaPb: 100 },
        {
          token: administracion,
          version: f1.version,
        },
      ).expect(200)
    ).body;
    expect(editada).toMatchObject({
      franchiseBps: 100,
      version: f1.version + 1,
    });
    const [auditado] = (
      await getDb().execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'price_revision_formula' AND entity_id = ${f1.id}`,
      )
    ).rows;
    expect(auditado!.n).toBe('2');
  });
});
