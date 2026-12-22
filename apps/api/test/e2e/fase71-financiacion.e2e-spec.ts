import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb } from '@erp/db';
import { cuadroPrestamo, repartoPlazos } from '@erp/shared';
import { crearEmpresa, limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createObraUser,
  createProject,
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
}

type Op = {
  token?: string;
  version?: number;
  clave?: string;
  metodo?: 'post' | 'put';
};
type Fila = Record<string, string | null>;

// Cifras, bancos y contratos sintéticos: la fila del Anexo C de la fase
// (contratos bancarios, covenants y CIRBE reales) sigue pendiente.
describe('Fase 71 · Financiación bancaria, pool y covenants', () => {
  let app: INestApplication;
  let admin: string, administracion: string, gerente: string, lector: string;
  let companyId: string;

  const escribir = (url: string, d: object = {}, op: Op = {}) => {
    const r = authed(app, op.token ?? administracion)
      [op.metodo ?? 'post'](`/bancos/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/bancos/${url}`);
  const filas = async (q: ReturnType<typeof sql>) =>
    (await getDb().execute(q)).rows as Fila[];

  const euros = (c: bigint) => Number(c) / 100;
  const asiento = (
    fecha: string,
    lineas: [cuenta: string, debe: number, haber: number][],
  ) =>
    authed(app, administracion)
      .post('/contabilidad/asientos')
      .send({
        fecha,
        concepto: 'Asiento sintético',
        lineas: lineas.map(([cuenta, debe, haber]) => ({
          cuenta,
          debe,
          haber,
        })),
      })
      .expect(201);
  const cerrarMes = (ejercicio: number, mes: number) =>
    authed(app, admin)
      .post(`/contabilidad/periodos/${ejercicio}/${mes}/cerrar`)
      .send({})
      .expect(200);

  const condiciones = {
    principal: 12_000_000n,
    tipoPb: 600,
    plazoMeses: 24,
    fechaPrimeraCuota: '2025-02-10',
  };
  const k = cuadroPrestamo(condiciones);
  const prestamo = {
    tipo: 'prestamo',
    referencia: 'PR71-1',
    entidad: 'Banco Uno, S.A.',
    codigoEntidad: '9001',
    principalCentimos: '12000000',
    tipoInteresPb: 600,
    plazoMeses: 24,
    fechaInicio: '2025-01-10',
    fechaPrimeraCuota: '2025-02-10',
  };

  /** Capital, préstamo y doce meses de actividad de 2025 en el mayor. */
  const ejercicio2025 = async () => {
    await asiento('2025-01-02', [
      ['5720', 50_000, 0],
      ['1000', 0, 50_000],
    ]);
    await asiento('2025-01-10', [
      ['5720', 120_000, 0],
      ['1700', 0, 120_000],
    ]);
    for (let m = 1; m <= 12; m++) {
      const mes = `2025-${String(m).padStart(2, '0')}`;
      await asiento(`${mes}-05`, [
        ['5720', 10_000, 0],
        ['7050', 0, 10_000],
      ]);
      await asiento(`${mes}-06`, [
        ['6210', 6_000, 0],
        ['5720', 0, 6_000],
      ]);
      const c = k.filas.find((f) => f.fecha.startsWith(mes));
      if (c)
        await asiento(c.fecha, [
          ['1700', euros(c.capital), 0],
          ['6623', euros(c.intereses), 0],
          ['5720', 0, euros(c.importe)],
        ]);
    }
  };

  beforeAll(async () => {
    app = await createTestApp();
    companyId = await seedCompany();
  });
  beforeEach(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    admin = (await registerUser(app)).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('posiciones: permisos, idempotencia, cuadro del préstamo, versión y otra empresa', async () => {
    problema(
      await escribir('posiciones', prestamo, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    const obra = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    problema(await leer('pool', jefe), 403, 'PERMISSION_DENIED');
    problema(
      await authed(app, administracion)
        .post('/bancos/posiciones')
        .send(prestamo),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const clave = randomUUID();
    const p = (await escribir('posiciones', prestamo, { clave }).expect(201))
      .body;
    expect(p).toMatchObject({
      tipo: 'prestamo',
      cuotaCentimos: k.cuota.toString(),
      fechaVencimiento: '2027-01-10',
      version: 1,
    });
    expect(
      (await escribir('posiciones', prestamo, { clave }).expect(201)).body.id,
    ).toBe(p.id);
    problema(
      await escribir(
        'posiciones',
        { ...prestamo, referencia: 'OTRA' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir('posiciones', prestamo),
      409,
      'BANKING_REFERENCE_TAKEN',
    );

    const detalle = (
      await leer(`posiciones/${p.id}?fecha=2025-12-31`).expect(200)
    ).body;
    const r = repartoPlazos(k.filas, '2025-12-31');
    expect(detalle.prestamo).toMatchObject({
      capitalVivoCentimos: r.vivo.toString(),
      cortoPlazoCentimos: r.corto.toString(),
      largoPlazoCentimos: r.largo.toString(),
      costeEfectivoPb: '600',
    });
    expect(detalle.prestamo.cuadro).toHaveLength(24);

    const url = `posiciones/${p.id}`;
    const put = (d: object, version?: number) =>
      escribir(url, d, { metodo: 'put', version });
    problema(
      await put({ codigoEntidad: '9002' }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(await put({ codigoEntidad: '9002' }, 9), 409, 'VERSION_CONFLICT');
    problema(
      await put({ tipoInteresPb: 100 }, 1),
      422,
      'BANK_FACILITY_FIELD_FROM_SOURCE',
    );
    const n = (await put({ comisionAperturaPb: 100 }, 1).expect(200)).body;
    expect(n).toMatchObject({ comisionAperturaPb: 100, version: 2 });
    const baja = { fecha: '2025-06-30', motivo: 'Amortización anticipada' };
    await escribir(`${url}/cancelar`, baja, { version: 2 }).expect(201);
    problema(
      await escribir(`${url}/cancelar`, baja, { version: 3 }),
      409,
      'BANK_FACILITY_NOT_ACTIVE',
    );
    // La base también lo impide, sin pasar por la API.
    for (const q of [
      sql`update bank_facilities set entity = 'Otra', version = version + 1`,
      sql`delete from bank_facilities`,
      sql`update loan_schedules set amount_cents = 1`,
      sql`delete from loan_schedules`,
    ])
      await expect(getDb().execute(q)).rejects.toThrow();

    // Una póliza de otra empresa no se enlaza ni se revela.
    const ajena = await crearEmpresa('Empresa ajena sintética 71');
    const [l] = await filas(sql`
      insert into credit_lines (company_id, entity, reference, limit_amount, start_date, maturity_date)
      values (${ajena}, 'Banco Ajeno', 'AJ-1', 1000, '2025-01-01', '2026-01-01') returning id`);
    problema(
      await escribir('posiciones', {
        tipo: 'poliza',
        referencia: 'AJ',
        origenId: l!.id,
      }),
      404,
      'BANK_FACILITY_SOURCE_NOT_FOUND',
    );
    expect(
      (await leer('pool?fecha=2025-12-31').expect(200)).body.posiciones,
    ).toEqual([]);
    const [a] = await filas(sql`
      select count(*)::text as n from audit_log
      where company_id = ${companyId} and entity_type = 'bank_facility'`);
    expect(a!.n).toBe('3');
  });

  it('el pool completo cuadra con el mayor y con la CIRBE', async () => {
    await asiento('2025-01-02', [
      ['5720', 50_000, 0],
      ['1000', 0, 50_000],
    ]);
    await escribir('posiciones', {
      ...prestamo,
      fechaInicio: '2025-11-10',
      fechaPrimeraCuota: '2025-12-10',
    }).expect(201);
    const c1 = cuadroPrestamo({
      ...condiciones,
      fechaPrimeraCuota: '2025-12-10',
    }).filas[0]!;
    await asiento('2025-11-10', [
      ['5720', 120_000, 0],
      ['1700', 0, 120_000],
    ]);
    await asiento('2025-12-10', [
      ['1700', euros(c1.capital), 0],
      ['6623', euros(c1.intereses), 0],
      ['5720', 0, euros(c1.importe)],
    ]);
    // Póliza con 30 000 € dispuestos en diciembre y otros 5 000 € en 2026.
    const poliza = (
      await authed(app, administracion)
        .post('/tesoreria/polizas')
        .set('Idempotency-Key', randomUUID())
        .send({
          entidad: 'Banco Uno, S.A.',
          referencia: 'POL71',
          limite: 100_000,
          inicio: '2025-06-01',
          vencimiento: '2026-06-01',
          tipoInteresPct: 5,
        })
        .expect(201)
    ).body as { id: string; version: number };
    for (const [fecha, importe] of [
      ['2025-12-01', 30_000],
      ['2026-01-15', 5_000],
    ] as const) {
      const v = (
        await filas(
          sql`select version::text as v from credit_lines where id = ${poliza.id}`,
        )
      )[0]!.v;
      const r = await authed(app, administracion)
        .post(`/tesoreria/polizas/${poliza.id}/movimientos`)
        .set('Idempotency-Key', randomUUID())
        .set('If-Match', `"${v}"`)
        .send({ tipo: 'disposicion', fecha, importe });
      expect({ status: r.status, detalle: r.body.detail }).toEqual({
        status: 201,
        detalle: undefined,
      });
    }
    await escribir('posiciones', {
      tipo: 'poliza',
      referencia: 'POL71-pool',
      origenId: poliza.id,
      codigoEntidad: '9001',
      comisionAperturaPb: 50,
      comisionNoDisposicionPb: 25,
    }).expect(201);
    problema(
      await escribir('posiciones', {
        tipo: 'poliza',
        referencia: 'POL71-otra',
        origenId: poliza.id,
      }),
      409,
      'BANK_FACILITY_ALREADY_LINKED',
    );
    await escribir('posiciones', {
      tipo: 'factoring',
      referencia: 'FAC71',
      entidad: 'Banco Dos',
      limiteCentimos: '4000000',
      dispuestoCentimos: '1000000',
      fechaDispuesto: '2025-12-31',
      tipoInteresPb: 400,
      fechaInicio: '2025-01-01',
      fechaVencimiento: '2026-02-15',
    }).expect(201);
    await asiento('2025-12-20', [
      ['5720', 10_000, 0],
      ['5201', 0, 10_000],
    ]);
    await authed(app, administracion)
      .post('/avales/lineas')
      .send({ entidad: 'Banco Dos', limite: 60_000 })
      .expect(201);
    await authed(app, administracion)
      .post('/avales')
      .send({
        referencia: 'AV71',
        tipo: 'garantia_definitiva',
        direccion: 'emitido',
        entidad: 'Banco Dos',
        importe: 20_000,
        fechaEmision: '2025-03-10',
        fechaVencimiento: '2027-12-31',
      })
      .expect(201);

    const pool = (await leer('pool?fecha=2025-12-31').expect(200)).body;
    const vivo = 12_000_000n - c1.capital;
    expect(pool.totales).toEqual({
      dispuestoCentimos: (vivo + 3_000_000n + 1_000_000n).toString(),
      avalesCentimos: '2000000',
      disponibleCentimos: '10000000', // 70 000 € póliza + 30 000 € factoring
      disponibleAvalesCentimos: '4000000',
      saldoCuentasCentimos: '0',
    });
    expect(pool.entidades.map((e: { entidad: string }) => e.entidad)).toEqual([
      'Banco Dos',
      'Banco Uno, S.A.',
    ]);
    const pol = pool.posiciones.find(
      (p: { tipo: string }) => p.tipo === 'poliza',
    );
    // 1 500 € de intereses + 175 € sin disponer + 500 € de apertura en un año.
    expect(pol).toMatchObject({
      dispuestoCentimos: '3000000',
      costeAnualCentimos: '217500',
      costeEfectivoPb: '725',
    });
    // El factoring se contabilizó en la cuenta de pólizas: el cuadre lo separa.
    const grupo = (g: string) =>
      pool.cuadre.find((x: { grupo: string }) => x.grupo === g)
        .diferenciaCentimos;
    expect(pool.cuadra).toBe(false);
    expect([grupo('prestamos'), grupo('polizas'), grupo('factoring')]).toEqual([
      '0',
      '1000000',
      '-1000000',
    ]);
    await authed(app, administracion)
      .post('/contabilidad/cuentas')
      .send({
        codigo: '5209',
        nombre: 'Deudas por operaciones de factoring',
        tipo: 'pasivo',
      })
      .expect(201);
    await asiento('2025-12-21', [
      ['5201', 10_000, 0],
      ['5209', 0, 10_000],
    ]);
    expect((await leer('pool?fecha=2025-12-31').expect(200)).body.cuadra).toBe(
      true,
    );

    const riesgo = (
      entidad: string,
      clase: string,
      dispuesto: bigint,
      disponible: bigint,
      codigoEntidad?: string,
    ) => ({
      entidad,
      clase,
      dispuestoCentimos: dispuesto.toString(),
      disponibleCentimos: disponible.toString(),
      ...(codigoEntidad ? { codigoEntidad } : {}),
    });
    const informe = {
      fecha: '2025-12-31',
      fichero: 'cirbe-sintetica.pdf',
      lineas: [
        riesgo('B. UNO', 'financiero', vivo + 3_000_000n, 7_000_000n, '9001'),
        riesgo('BANCO DOS S.A.', 'financiero', 1_000_000n, 3_000_000n),
        riesgo('BANCO DOS S.A.', 'avales', 2_000_000n, 4_000_000n),
      ],
    };
    const ok = (await escribir('cirbe/importar', informe).expect(201)).body;
    expect(ok.cuadra).toBe(true);
    expect(ok.lineas).toHaveLength(3);
    const tipos = async (fecha: string) =>
      (await leer(`alertas?fecha=${fecha}`).expect(200)).body.alertas.map(
        (a: { tipo: string }) => a.tipo,
      );
    expect(await tipos('2025-12-31')).toEqual(['linea_vence']); // factoring
    // Un dispuesto nuevo no cambia el pool ni la conciliación de entonces.
    const fac = (
      await leer('pool?fecha=2025-12-31').expect(200)
    ).body.posiciones.find((p: { tipo: string }) => p.tipo === 'factoring');
    const put = (d: object) =>
      escribir(`posiciones/${fac.posicionId}`, d, {
        metodo: 'put',
        version: 1,
      });
    expect((await put({ limiteCentimos: '9000000' })).status).toBe(400);
    await put({
      dispuestoCentimos: '2500000',
      fechaDispuesto: '2026-01-31',
    }).expect(200);
    const dispuestoA = async (fecha: string) =>
      (await leer(`pool?fecha=${fecha}`).expect(200)).body.posiciones.find(
        (p: { tipo: string }) => p.tipo === 'factoring',
      ).dispuestoCentimos;
    expect(await dispuestoA('2025-12-31')).toBe('1000000');
    expect(await dispuestoA('2026-01-31')).toBe('2500000');
    expect((await leer(`cirbe/${ok.id}`).expect(200)).body.cuadra).toBe(true);
    // Un informe posterior con un riesgo que el pool no conoce.
    const mal = (
      await escribir('cirbe/importar', {
        ...informe,
        lineas: [
          ...informe.lineas,
          riesgo('Banco Tres', 'financiero', 500_000n, 0n),
        ],
      }).expect(201)
    ).body;
    expect(mal.cuadra).toBe(false);
    expect(await tipos('2025-12-31')).toEqual([
      'linea_vence',
      'cirbe_descuadrada',
    ]);
    expect((await leer(`cirbe/${mal.id}`).expect(200)).body).toMatchObject({
      cuadra: false,
    });
    expect((await leer('cirbe').expect(200)).body).toHaveLength(2);
    problema(
      await leer(`cirbe/${randomUUID()}`),
      404,
      'CIRBE_IMPORT_NOT_FOUND',
    );
    await expect(
      getDb().execute(sql`delete from cirbe_imports`),
    ).rejects.toThrow();
  });

  it('cierre financiero: corto plazo e intereses, sin duplicar y con sus rechazos', async () => {
    await escribir('posiciones', prestamo).expect(201);
    await ejercicio2025();
    const nov = { fecha: '2025-11-30' };
    const r = repartoPlazos(k.filas, nov.fecha);
    const previa = (await leer('cierre?fecha=2025-11-30').expect(200)).body;
    expect(previa.grupos[0]).toMatchObject({
      grupo: 'prestamos',
      cuadra: true,
      traspasoCentimos: r.corto.toString(),
    });
    problema(
      await escribir('cierre', nov, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    const c = (await escribir('cierre', nov).expect(201)).body;
    const siguiente = k.filas.find((f) => f.fecha === '2025-12-10')!;
    const devengado = (siguiente.intereses * 20n * 2n + 30n) / 60n;
    expect(c.apuntes).toEqual([
      {
        cuenta: '1700',
        debeCentimos: r.corto.toString(),
        haberCentimos: '0',
      },
      {
        cuenta: '5200',
        debeCentimos: '0',
        haberCentimos: r.corto.toString(),
      },
      {
        cuenta: '6623',
        debeCentimos: devengado.toString(),
        haberCentimos: '0',
      },
      {
        cuenta: '5270',
        debeCentimos: '0',
        haberCentimos: devengado.toString(),
      },
    ]);
    // Repetirlo no contabiliza nada: ya está en el mayor.
    expect((await escribir('cierre', nov).expect(201)).body).toMatchObject({
      apuntes: [],
      asientoId: null,
    });

    // Diciembre: la cuota se pagó contra 1700; el cierre deja el mayor como el
    // cuadro y sustituye el devengo de noviembre por el de diciembre.
    await escribir('cierre', { fecha: '2025-12-31' }).expect(201);
    const saldo = async (codigo: string) =>
      (
        await filas(sql`
        select (sum(l.credit - l.debit) * 100)::bigint::text as s
        from journal_entry_lines l
        join journal_entries e on e.id = l.entry_id
        join ledger_accounts a on a.id = l.account_id
        where e.company_id = ${companyId} and a.code = ${codigo}`)
      )[0]!.s;
    const dic = repartoPlazos(k.filas, '2025-12-31');
    const enero = k.filas.find((f) => f.fecha === '2026-01-10')!;
    expect(await saldo('5200')).toBe(dic.corto.toString());
    expect(await saldo('1700')).toBe(dic.largo.toString());
    expect(await saldo('5270')).toBe(
      ((enero.intereses * 21n * 2n + 31n) / 62n).toString(),
    );

    // Uno anterior duplicaría lo ya contabilizado en diciembre.
    problema(
      await escribir('cierre', { fecha: '2025-10-31' }),
      409,
      'FINANCING_CLOSE_OUT_OF_ORDER',
    );

    // Si se anula, el siguiente cierre vuelve a proponer la diferencia.
    const [e] = await filas(sql`
      select id, version::text as version from journal_entries
      where company_id = ${companyId} and source = 'financiacion' and entry_date = '2025-12-31'`);
    await authed(app, administracion)
      .post(`/contabilidad/asientos/${e!.id}/anular`)
      .set('If-Match', `"${e!.version}"`)
      .send({ motivo: 'Cierre repetido en la prueba' })
      .expect(201);
    const otra = (await escribir('cierre', { fecha: '2025-12-31' }).expect(201))
      .body;
    expect(otra.asientoId).not.toBeNull();
    expect(await saldo('5200')).toBe(dic.corto.toString());

    // Un euro de más en el mayor: no se reclasifica una deuda que no cuadra.
    await asiento('2025-12-31', [
      ['5720', 1, 0],
      ['1700', 0, 1],
    ]);
    problema(
      await escribir('cierre', { fecha: '2025-12-31' }),
      409,
      'BANK_LEDGER_MISMATCH',
    );
    await escribir('cierre', {
      fecha: '2025-12-31',
      grupos: ['leasing'],
    }).expect(201);
    await cerrarMes(2025, 11);
    const cerrado = await escribir('cierre', { fecha: '2025-11-30' });
    expect(cerrado.status).toBe(409);
    expect((await escribir('cierre', { fecha: '2025-12-30' })).status).toBe(
      400,
    );
  });

  it('covenants: se evalúan solos al cerrar el mes, con alerta, y quedan inmutables', async () => {
    await escribir('posiciones', prestamo).expect(201);
    await ejercicio2025();
    const base = { entidad: 'Banco Uno, S.A.', fechaInicio: '2025-01-01' };
    const alta = async (nombre: string, metrica: string, umbral: string) =>
      (
        await escribir('covenants', {
          ...base,
          nombre,
          metrica,
          umbral,
        }).expect(201)
      ).body;
    const dfn = await alta('Deuda neta', 'dfn_ebitda', '30000');
    const pn = await alta('Fondos propios', 'fondos_propios', '20000000');
    await alta('Cobertura', 'cobertura_intereses', '20000');
    problema(
      await escribir('covenants', {
        ...base,
        nombre: 'Deuda neta',
        metrica: 'autonomia',
        umbral: '1',
      }),
      409,
      'COVENANT_DUPLICATED',
    );

    // Junio: sin doce meses no hay EBITDA, pero sí balance.
    await cerrarMes(2025, 6);
    const situacion = async () =>
      (await leer('covenants').expect(200)).body as {
        id: string;
        nombre: string;
        mesesSinEvaluar: string[];
        ultimaPrueba: Record<string, unknown> | null;
      }[];
    const prueba = async (nombre: string) =>
      (await situacion()).find((c) => c.nombre === nombre)!.ultimaPrueba;
    expect(await prueba('Deuda neta')).toMatchObject({
      fecha: '2025-06-30',
      origen: 'cierre',
      resultado: 'sin_datos',
    });
    expect(await prueba('Fondos propios')).toMatchObject({
      resultado: 'incumplido',
    });

    await cerrarMes(2025, 12);
    const intereses = k.filas
      .filter((f) => f.fecha < '2026-01-01')
      .reduce((s, f) => s + f.intereses, 0n);
    const patrimonio = 5_000_000n + 4_800_000n - intereses;
    expect(await prueba('Fondos propios')).toMatchObject({
      fecha: '2025-12-31',
      valor: patrimonio.toString(),
      resultado: 'incumplido',
    });
    const d = await prueba('Deuda neta');
    const vivo = repartoPlazos(k.filas, '2025-12-31').vivo;
    const pagado = k.filas
      .filter((f) => f.fecha < '2026-01-01')
      .reduce((s, f) => s + f.importe, 0n);
    const caja = 5_000_000n + 12_000_000n + 4_800_000n - pagado;
    expect(d).toMatchObject({
      numeradorCentimos: (vivo - caja).toString(),
      denominadorCentimos: '4800000',
      resultado: 'cumple', // caja neta
    });
    expect(
      (await situacion()).every((c) => c.mesesSinEvaluar.length === 0),
    ).toBe(true);
    const alertas = (await leer('alertas?fecha=2025-12-31').expect(200)).body
      .alertas;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({
      tipo: 'covenant_en_riesgo',
      prioridad: 'alta',
      referenciaId: pn.id,
    });

    // A petición: otra prueba, sin tocar la anterior.
    const clave = randomUUID();
    const pedir = () =>
      escribir('covenants/evaluar', { ejercicio: 2025, mes: 12 }, { clave });
    expect((await pedir().expect(201)).body.pruebas).toHaveLength(3);
    await pedir().expect(201);
    const historial = (await leer(`covenants/${dfn.id}`).expect(200)).body;
    expect(
      historial.pruebas.map((p: { origen: string; fecha: string }) => [
        p.fecha,
        p.origen,
      ]),
    ).toEqual([
      ['2025-12-31', 'manual'],
      ['2025-12-31', 'cierre'],
      ['2025-06-30', 'cierre'],
    ]);
    for (const q of [
      sql`update covenant_tests set result = 'cumple'`,
      sql`delete from covenant_tests`,
      sql`update covenants set threshold = 1, version = version + 1`,
    ])
      await expect(getDb().execute(q)).rejects.toThrow();
    const motivo = { motivo: 'Préstamo cancelado con el banco' };
    problema(
      await escribir(`covenants/${dfn.id}/baja`, motivo, { version: 4 }),
      409,
      'VERSION_CONFLICT',
    );
    await escribir(`covenants/${dfn.id}/baja`, motivo, { version: 1 }).expect(
      201,
    );
    problema(
      await escribir(`covenants/${dfn.id}/baja`, motivo, { version: 2 }),
      409,
      'COVENANT_INVALID_STATE',
    );
    expect((await leer('covenants/proyeccion').expect(200)).body).toEqual({
      plan: null,
      covenants: [],
    });

    const pack = (await leer('pack?fecha=2025-12-31', gerente).expect(200))
      .body;
    expect(pack.estados.cobertura).toBe('completa');
    expect(pack.covenants).toHaveLength(2);
    expect(pack.pool.posiciones).toHaveLength(1);
  });

  it('covenants: un fallo al evaluar no impide cerrar el mes y se avisa', async () => {
    await escribir('covenants', {
      nombre: 'Autonomía',
      entidad: 'Banco Uno',
      metrica: 'autonomia',
      umbral: '3000',
      fechaInicio: '2025-01-01',
    }).expect(201);
    await getDb().execute(sql`
      create function prueba_fase71_falla() returns trigger language plpgsql as $$
      begin raise exception 'fallo forzado'; end $$`);
    try {
      await getDb().execute(sql`
        create trigger prueba_fase71_falla before insert on covenant_tests
        for each row execute function prueba_fase71_falla()`);
      await cerrarMes(2025, 3);
    } finally {
      await getDb().execute(sql`drop function prueba_fase71_falla() cascade`);
    }
    const [c] = (await leer('covenants').expect(200)).body;
    expect(c).toMatchObject({
      mesesSinEvaluar: ['2025-03-31'],
      ultimaPrueba: null,
    });
    expect(
      (await leer('alertas?fecha=2025-03-31').expect(200)).body.alertas[0],
    ).toMatchObject({ tipo: 'covenant_sin_evaluar' });
    // Una prueba de otro mes no tapa el que falta; la de ese mes, sí.
    const sinEvaluar = async (mes: number) => {
      await escribir('covenants/evaluar', { ejercicio: 2025, mes }).expect(201);
      return (await leer('covenants').expect(200)).body[0].mesesSinEvaluar;
    };
    expect(await sinEvaluar(4)).toEqual(['2025-03-31']);
    expect(await sinEvaluar(3)).toEqual([]);
  });

  it('covenants: proyección con el plan financiero aprobado', async () => {
    await escribir('covenants', {
      nombre: 'Deuda neta',
      entidad: 'Banco Uno',
      metrica: 'dfn_ebitda',
      umbral: '30000',
      fechaInicio: '2026-01-01',
    }).expect(201);
    const [u] = await filas(sql`select id from users limit 1`);
    const [p] = await filas(sql`
      insert into financial_plans (company_id, code, name, kind, start_month, months, opening,
        opening_source, created_by, updated_by)
      values (${companyId}, 'PL71', 'Plan sintético', 'presupuesto', '2026-01', 12, '{}', 'manual',
        ${u!.id}, ${u!.id}) returning id`);
    const [run] = await filas(sql`
      insert into forecast_runs (company_id, plan_id, kind, plan_version, inputs_hash,
        summary, max_imbalance_cents, created_by)
      values (${companyId}, ${p!.id}, 'calculo', 1, ${'0'.repeat(64)}, '{}', 0, ${u!.id}) returning id`);
    for (let m = 1; m <= 12; m++) {
      const mes = `2026-${String(m).padStart(2, '0')}`;
      await getDb().execute(sql`
        insert into financial_plan_lines (company_id, run_id, month, statement, concept, amount_cents)
        values (${companyId}, ${run!.id}, ${mes}, 'pyg', 'ebitda', 100000),
          (${companyId}, ${run!.id}, ${mes}, 'pyg', 'gastosFinancieros', 1000),
          (${companyId}, ${run!.id}, ${mes}, 'balance', 'deuda', 5000000),
          (${companyId}, ${run!.id}, ${mes}, 'balance', 'caja', 200000),
          (${companyId}, ${run!.id}, ${mes}, 'balance', 'totalActivo', 9000000),
          (${companyId}, ${run!.id}, ${mes}, 'balance', 'patrimonioNeto', 3000000)`);
    }
    await getDb().execute(sql`
      update financial_plans set status = 'aprobado', approved_by = ${u!.id}, approved_at = now(),
        approved_run_id = ${run!.id}, version = version + 1 where id = ${p!.id}`);
    const r = (await leer('covenants/proyeccion').expect(200)).body;
    expect(r.plan).toMatchObject({ codigo: 'PL71', meses: 12 });
    const meses = r.covenants[0].meses;
    // Hasta diciembre faltan meses reales de 2025 para completar los doce.
    expect(meses[0]).toMatchObject({ mes: '2026-01', resultado: 'sin_datos' });
    // 48 000 € de deuda neta entre 12 000 € de EBITDA: 4,00 veces.
    expect(meses[11]).toEqual({
      mes: '2026-12',
      valor: '40000',
      holguraPb: '-3333',
      resultado: 'incumplido',
    });
  });

  it('excedentes: propuesta y aprobación por otra persona, asientos, liquidación y anulación', async () => {
    await asiento('2025-01-02', [
      ['5720', 50_000, 0],
      ['1000', 0, 50_000],
    ]);
    const deposito = {
      referencia: 'DEP71',
      tipo: 'deposito',
      entidad: 'Banco Dos',
      principalCentimos: '4000000',
      tipoInteresPb: 250,
      fechaInicio: '2025-02-01',
      fechaVencimiento: '2025-08-01',
    };
    const c = (
      await escribir('colocaciones', deposito, { token: gerente }).expect(201)
    ).body;
    const url = `colocaciones/${c.id}`;
    problema(
      await escribir(`${url}/aprobar`, {}, { token: gerente, version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(`${url}/aprobar`, {}, { token: admin }),
      428,
      'PRECONDITION_REQUIRED',
    );
    const v = (
      await escribir(`${url}/aprobar`, {}, { token: admin, version: 1 }).expect(
        201,
      )
    ).body;
    expect(v).toMatchObject({
      estado: 'vigente',
      interesesEsperadosCentimos: '49589', // 181 días al 2,50 %
      version: 2,
    });
    // El 15 de enero había 50 000 €, pero desde febrero solo quedan 10 000 €.
    const c2 = (
      await escribir('colocaciones', {
        ...deposito,
        referencia: 'DEP71-2',
        principalCentimos: '2000000',
        fechaInicio: '2025-01-15',
        fechaVencimiento: '2025-07-15',
      }).expect(201)
    ).body;
    problema(
      await escribir(
        `colocaciones/${c2.id}/aprobar`,
        {},
        { token: admin, version: 1 },
      ),
      409,
      'CASH_INVESTMENT_INSUFFICIENT_CASH',
    );
    await escribir(
      `colocaciones/${c2.id}/rechazar`,
      { motivo: 'Sin caja suficiente' },
      { token: admin, version: 1 },
    ).expect(201);

    const ex = (
      await leer('excedentes?fecha=2025-02-28&colchonCentimos=400000').expect(
        200,
      )
    ).body;
    expect(ex).toMatchObject({
      cajaCentimos: '1000000',
      excedenteCentimos: '600000',
      colocadoCentimos: '4000000',
      rendimientoMedioPb: '250',
      prontoPago: [],
    });
    // Intereses devengados a fin de febrero: 27 días.
    const feb = (await escribir('cierre', { fecha: '2025-02-28' }).expect(201))
      .body;
    expect(feb.apuntes).toEqual([
      { cuenta: '5470', debeCentimos: '7397', haberCentimos: '0' },
      { cuenta: '7690', debeCentimos: '0', haberCentimos: '7397' },
    ]);

    // Su asiento no se anula desde el diario.
    problema(
      await authed(app, administracion)
        .post(`/contabilidad/asientos/${v.asientoId}/anular`)
        .set('If-Match', '"1"')
        .send({ motivo: 'No procede desde aquí' }),
      409,
      'CASH_INVESTMENT_REVERSE_FROM_SOURCE',
    );
    const l = (
      await escribir(
        `${url}/liquidar`,
        {
          fecha: '2025-08-01',
          interesesCentimos: '49589',
          retencionCentimos: '9422',
        },
        { version: 2 },
      ).expect(201)
    ).body;
    expect(l).toMatchObject({ estado: 'liquidada', version: 3 });
    const lineas = await filas(sql`
      select a.code, l.debit::text as debe, l.credit::text as haber
      from journal_entry_lines l join ledger_accounts a on a.id = l.account_id
      where l.entry_id = ${l.asientoLiquidacionId} order by a.code`);
    expect(lineas).toEqual([
      { code: '4730', debe: '94.22', haber: '0.00' },
      { code: '5480', debe: '0.00', haber: '40000.00' },
      { code: '5720', debe: '40401.67', haber: '0.00' },
      { code: '7690', debe: '0.00', haber: '495.89' },
    ]);
    // El siguiente cierre deshace el devengo: el ingreso no se duplica.
    const ago = (await escribir('cierre', { fecha: '2025-08-31' }).expect(201))
      .body;
    expect(ago.apuntes).toEqual([
      { cuenta: '5470', debeCentimos: '0', haberCentimos: '7397' },
      { cuenta: '7690', debeCentimos: '7397', haberCentimos: '0' },
    ]);

    const c3 = (
      await escribir('colocaciones', {
        ...deposito,
        referencia: 'LET71',
        tipo: 'letras',
        fechaInicio: '2025-09-01',
        fechaVencimiento: '2025-12-01',
      }).expect(201)
    ).body;
    await escribir(
      `colocaciones/${c3.id}/aprobar`,
      {},
      { token: admin, version: 1 },
    ).expect(201);
    await escribir(
      `colocaciones/${c3.id}/anular`,
      { motivo: 'Orden no ejecutada por el banco' },
      { token: admin, version: 2 },
    ).expect(201);
    expect(
      (await leer('excedentes?fecha=2025-09-30').expect(200)).body,
    ).toMatchObject({ cajaCentimos: '5040167', colocadoCentimos: '0' });
    await expect(
      getDb().execute(
        sql`update cash_investments set principal_cents = 1, version = version + 1`,
      ),
    ).rejects.toThrow();
    // Ni nace aprobada saltándose la propuesta.
    await expect(
      getDb().execute(sql`
        insert into cash_investments (company_id, reference, kind, entity, principal_cents, rate_bp,
          start_date, maturity_date, status, created_by, reviewed_by, reviewed_at, entry_id)
        select company_id, 'X', kind, entity, principal_cents, rate_bp, start_date, maturity_date,
          'vigente', created_by, reviewed_by, reviewed_at, entry_id
        from cash_investments where reference = 'DEP71'`),
    ).rejects.toThrow();
    // Cada paso queda en la auditoría.
    const [a] = await filas(sql`
      select count(*)::text as n from audit_log
      where company_id = ${companyId} and entity_type = 'cash_investment'`);
    expect(a!.n).toBe('8');
  });
});
