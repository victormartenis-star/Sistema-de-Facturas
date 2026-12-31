import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import {
  auditLog,
  getDb,
  journalEntries,
  payrollImports,
  taxWithholdings,
} from '@erp/db';
import { limpiarEmpresasExtra } from './audit-test-utils';
import {
  authed,
  createPhase,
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
  expect(r.headers['x-request-id']).toBeTruthy();
}

type Op = { token?: string; version?: number; clave?: string };

// Cifras sintéticas (ninguna de DINTEL ni de FIX).
const linea = (trabajadorId: string, o: Record<string, string> = {}) => ({
  trabajadorId,
  devengadoCentimos: '200000',
  ssEmpresaCentimos: '64000',
  ssTrabajadorCentimos: '12700',
  irpfCentimos: '30000',
  netoCentimos: '157300',
  horasPagadasCentesimas: '16000',
  horasAusenciaCentesimas: '800',
  ...o,
});

describe('Fase 58 · Personal y productividad', () => {
  let app: INestApplication;
  let admin: string, administracion: string, lector: string;
  let companyId: string;

  const escribir = (url: string, d: object = {}, op: Op = {}) => {
    const r = authed(app, op.token ?? administracion)
      .post(`/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/${url}`);
  const trabajador = async (d: Record<string, unknown>) =>
    (
      await authed(app, admin)
        .post('/trabajadores')
        .send({ fechaAlta: '2020-01-01', ...d })
        .expect(201)
    ).body.id as string;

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
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
  });
  afterAll(async () => {
    await resetTestDb();
    await limpiarEmpresasExtra(companyId);
    await app.close();
  });

  it('plantilla en FTE, nómina con asiento y 111, indicadores, anulación con SoD y mes cerrado', async () => {
    // Jornada completa, media jornada desde el 16 de abril, una baja en
    // marzo y un subcontratado (no cuenta en la plantilla propia).
    const a = await trabajador({ nombre: 'Trabajador A', sexo: 'H' });
    const b = await trabajador({
      nombre: 'Trabajador B',
      sexo: 'M',
      fechaAlta: '2026-04-16',
      jornadaPb: 5_000,
      tipoContrato: 'temporal',
      centroTrabajo: 'Taller',
    });
    const d = await trabajador({
      nombre: 'Trabajador D',
      fechaBaja: '2026-03-31',
    });
    const s = await trabajador({
      nombre: 'Subcontratado',
      tipo: 'subcontratado',
    });
    const ficha = await leer(`trabajadores/${b}`, admin).expect(200);
    expect(ficha.body).toMatchObject({
      jornadaPb: 5_000,
      tipoContrato: 'temporal',
    });

    // Plantilla de abril: 1 FTE + 15/30 de media jornada = 1,25 FTE.
    problema(
      await escribir(
        'personal/plantilla/calcular',
        { periodo: '2026-04' },
        { token: lector },
      ),
      403,
      'READ_ONLY_PROFILE',
    );
    const clave = randomUUID();
    const p = await escribir(
      'personal/plantilla/calcular',
      { periodo: '2026-04' },
      { clave },
    ).expect(201);
    expect(p.body).toMatchObject({
      periodo: '2026-04',
      personas: 2,
      ftePb: '12500',
      altas: 1,
      bajas: 0,
      sinFechaAlta: 0,
      porSexo: [
        { clave: 'H', ftePb: '10000' },
        { clave: 'M', ftePb: '2500' },
      ],
    });
    const repetida = await escribir(
      'personal/plantilla/calcular',
      { periodo: '2026-04' },
      { clave },
    ).expect(201);
    expect(repetida.body).toEqual(p.body);
    problema(
      await escribir(
        'personal/plantilla/calcular',
        { periodo: '2026-05' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );

    // El lector ve agregados; administración, además, el detalle.
    const pl = await leer('personal/plantilla?periodo=2026-04', lector).expect(
      200,
    );
    expect(pl.body.trabajadores).toBeUndefined();
    expect(pl.body.ftePb).toBe('12500');
    const pa = await leer('personal/plantilla?periodo=2026-04').expect(200);
    expect(pa.body.trabajadores).toHaveLength(2);
    expect(
      pa.body.trabajadores.find(
        (t: { trabajadorId: string }) => t.trabajadorId === b,
      ),
    ).toMatchObject({
      dias: 15,
      jornadaPb: 5000,
      ftePb: 2500,
      alta: true,
      contrato: 'temporal',
    });

    // Parte de 8 horas del trabajador A en una obra.
    const obra = await createProject(app, admin);
    const fase = await createPhase(app, admin, obra.id);
    await authed(app, admin)
      .post('/partes-diarios/personal')
      .send({
        projectId: obra.id,
        phaseId: fase.id,
        workerName: 'Trabajador A',
        trabajadorId: a,
        workDate: '2026-04-10',
        ordinaryHours: 8,
        overtimeHours: 0,
        ordinaryRate: 20,
        overtimeRate: 0,
      })
      .expect(201);

    // Ventas sintéticas de abril: 10.000 €.
    await authed(app, admin)
      .post('/contabilidad/asientos')
      .send({
        fecha: '2026-04-15',
        concepto: 'Venta sintética',
        lineas: [
          { cuenta: '4300', debe: 10_000 },
          { cuenta: '7000', haber: 10_000 },
        ],
      })
      .expect(201);

    // Nómina que no cuadra, trabajador ajeno a la plantilla y de baja.
    const base = { periodo: '2026-04', referencia: 'NOM-2026-04' };
    const lb = linea(b, {
      devengadoCentimos: '50000',
      ssEmpresaCentimos: '16000',
      otrosCentimos: '2000',
      ssTrabajadorCentimos: '3175',
      irpfCentimos: '2500',
      netoCentimos: '46325',
      horasPagadasCentesimas: '6000',
      horasAusenciaCentesimas: '0',
    });
    problema(
      await escribir('personal/nominas', {
        ...base,
        lineas: [linea(a, { netoCentimos: '157301' })],
      }),
      422,
      'PAYROLL_UNBALANCED',
    );
    for (const ajeno of [s, d])
      problema(
        await escribir('personal/nominas', { ...base, lineas: [linea(ajeno)] }),
        422,
        'PAYROLL_WORKER_INVALID',
      );
    problema(
      await escribir(
        'personal/nominas',
        { ...base, lineas: [linea(a)] },
        { token: lector },
      ),
      403,
      'READ_ONLY_PROFILE',
    );

    // Nómina buena: asiento cuadrado y retención del trabajo para el 111.
    const n = await escribir('personal/nominas', {
      ...base,
      notas: 'Nota libre de prueba con Trabajador B',
      lineas: [linea(a), lb],
    }).expect(201);
    expect(n.body).toMatchObject({
      estado: 'registrada',
      fecha: '2026-04-30',
      trabajadores: 2,
      devengadoCentimos: '250000',
      ssEmpresaCentimos: '80000',
      otrosCentimos: '2000',
      netoCentimos: '203625',
      costeCentimos: '332000',
      version: 1,
    });
    expect(n.body.lineas).toBeUndefined();
    const db = getDb();
    const { rows: apuntes } = await db.execute<{
      cuenta: string;
      debe: string;
      haber: string;
    }>(sql`
      select a.code as cuenta, l.debit::text as debe, l.credit::text as haber
      from journal_entry_lines l join ledger_accounts a on a.id = l.account_id
      where l.entry_id = ${n.body.asientoId} order by a.code`);
    expect(apuntes).toEqual([
      { cuenta: '4650', debe: '0.00', haber: '2036.25' },
      { cuenta: '4751', debe: '0.00', haber: '325.00' },
      { cuenta: '4760', debe: '0.00', haber: '958.75' },
      { cuenta: '6400', debe: '2500.00', haber: '0.00' },
      { cuenta: '6420', debe: '800.00', haber: '0.00' },
      { cuenta: '6490', debe: '20.00', haber: '0.00' },
    ]);
    const [ret] = await db
      .select()
      .from(taxWithholdings)
      .where(eq(taxWithholdings.id, n.body.retencionId));
    expect(ret).toMatchObject({
      model: '111',
      perceptionKey: 'trabajo',
      recipients: 2,
      baseCents: 250_000n,
      withheldCents: 32_500n,
      status: 'activa',
    });
    problema(
      await escribir('personal/nominas', { ...base, lineas: [linea(a)] }),
      409,
      'PAYROLL_REFERENCE_TAKEN',
    );

    // Lista para el lector; el desglose personal solo para administración.
    const lista = await leer('personal/nominas?ejercicio=2026', lector).expect(
      200,
    );
    expect(lista.body.items).toHaveLength(1);
    expect(JSON.stringify(lista.body)).not.toContain('Trabajador B');
    problema(
      await leer(`personal/nominas/${n.body.id}`, lector),
      403,
      'PERMISSION_DENIED',
    );
    const det = await leer(`personal/nominas/${n.body.id}`).expect(200);
    expect(det.body.lineas).toHaveLength(2);
    expect(det.body.notas).toBe('Nota libre de prueba con Trabajador B');

    // El asiento y la retención de la nómina no se anulan por separado.
    problema(
      await authed(app, admin)
        .post(`/contabilidad/asientos/${n.body.asientoId}/anular`)
        .set('If-Match', '"1"')
        .send({ motivo: 'Intento de anular el asiento suelto' }),
      409,
      'PAYROLL_REVERSE_FROM_IMPORT',
    );
    problema(
      await authed(app, admin)
        .patch(`/fiscal/retenciones/${n.body.retencionId}`)
        .set('If-Match', '"1"')
        .set('Idempotency-Key', randomUUID())
        .send({ motivo: 'Intento de anular la retención suelta' }),
      409,
      'PAYROLL_REVERSE_FROM_IMPORT',
    );

    // Indicadores del año (solo abril tiene plantilla).
    const ind = await leer(
      'personal/indicadores?ejercicio=2026',
      lector,
    ).expect(200);
    expect(ind.body.anual).toMatchObject({
      mesesComputados: 1,
      fteMedioPb: '12500',
      costeCentimos: '332000',
      costeMedioFteCentimos: '265600',
      ventasCentimos: '1000000',
      ventasPorFteCentimos: '800000',
      resultadoPorFteCentimos: '534400',
      ratioSsSueldosPb: '3200',
      costeHoraRealCentimos: '1509',
      absentismoPb: '364',
      coberturaHorasObraPb: '364',
      gastoPersonalMayorCentimos: '332000',
      diferenciaMayorCentimos: '0',
      plantillaMediaPorCategoria: [{ clave: null, ftePb: '12500' }],
    });
    expect(ind.body.anterior).toMatchObject({
      mesesComputados: 0,
      costeMedioFteCentimos: null,
    });
    expect(ind.body.variacion.costeCentimos).toBeNull();
    expect(JSON.stringify(ind.body)).not.toContain('Trabajador A');

    // Anulación: If-Match obligatorio, SoD y versión.
    problema(
      await escribir(`personal/nominas/${n.body.id}/anular`, {
        motivo: 'Importación con error de prueba',
      }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        `personal/nominas/${n.body.id}/anular`,
        { motivo: 'Importación con error de prueba' },
        { version: 1 },
      ),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(
        `personal/nominas/${n.body.id}/anular`,
        { motivo: 'Importación con error de prueba' },
        { version: 7, token: admin },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const an = await escribir(
      `personal/nominas/${n.body.id}/anular`,
      { motivo: 'Importación con error de prueba' },
      { version: 1, token: admin },
    ).expect(201);
    expect(an.body).toMatchObject({ estado: 'anulada', version: 2 });
    expect(an.body.asientoAnulacionId).toBeTruthy();
    const [retAnulada] = await db
      .select({ status: taxWithholdings.status })
      .from(taxWithholdings)
      .where(eq(taxWithholdings.id, n.body.retencionId));
    expect(retAnulada.status).toBe('anulada');
    const [contra] = await db
      .select({ reversesId: journalEntries.reversesId })
      .from(journalEntries)
      .where(eq(journalEntries.id, an.body.asientoAnulacionId));
    expect(contra.reversesId).toBe(n.body.asientoId);

    // La referencia queda libre y el mayor sigue cuadrando con las nóminas.
    await escribir('personal/nominas', {
      ...base,
      lineas: [linea(a), lb],
    }).expect(201);
    const ind2 = await leer('personal/indicadores?ejercicio=2026').expect(200);
    expect(ind2.body.anual).toMatchObject({
      costeCentimos: '332000',
      diferenciaMayorCentimos: '0',
    });

    // Auditoría en la transacción, sin el desglose por trabajador.
    const eventos = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'payroll_import'),
          eq(auditLog.entityId, n.body.id),
        ),
      );
    expect(eventos.map((e) => e.action).sort()).toEqual(['create', 'update']);
    expect(JSON.stringify(eventos)).not.toContain(a);
    expect(JSON.stringify(eventos)).not.toContain('Trabajador B');

    // Un mes calculado sin nadie de alta cuenta en los indicadores.
    const vacio = await escribir('personal/plantilla/calcular', {
      periodo: '2019-06',
    }).expect(201);
    expect(vacio.body).toMatchObject({
      calculada: true,
      personas: 0,
      ftePb: '0',
    });
    const ind19 = await leer('personal/indicadores?ejercicio=2019').expect(200);
    expect(ind19.body.anual).toMatchObject({
      mesesComputados: 1,
      fteMedioPb: '0',
    });

    // Con abril cerrado la plantilla ya no cambia, ni siquiera en la base.
    await authed(app, admin)
      .post('/contabilidad/periodos/2026/4/cerrar')
      .expect(200);
    problema(
      await escribir('personal/plantilla/calcular', { periodo: '2026-04' }),
      409,
      'WORKFORCE_PERIOD_CLOSED',
    );
    for (const tabla of ['workforce_monthly', 'workforce_months'])
      await expect(
        db.execute(
          sql`delete from ${sql.identifier(tabla)} where month = '2026-04'`,
        ),
      ).rejects.toThrow(/cerrada/);
    // Tampoco se puede mover una fila de un mes abierto al cerrado.
    await escribir('personal/plantilla/calcular', {
      periodo: '2026-05',
    }).expect(201);
    await expect(
      db.execute(
        sql`update workforce_months set month = '2026-04' where month = '2026-05'`,
      ),
    ).rejects.toThrow(/cerrada/);
    await expect(
      db.delete(payrollImports).where(eq(payrollImports.id, n.body.id)),
    ).rejects.toThrow(/no admite/);
  });
});
