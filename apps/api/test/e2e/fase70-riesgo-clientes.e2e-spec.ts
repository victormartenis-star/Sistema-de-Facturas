import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb } from '@erp/db';
import { interesesDemora, probabilidadCobro, toCents } from '@erp/shared';
import { ReclamacionesSchedulerService } from '../../src/fase70/reclamaciones-scheduler.service';
import { limpiarEmpresasExtra } from './audit-test-utils';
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

function problema(r: Response, status: number, errorCode: string) {
  expect({ status: r.status, errorCode: r.body.errorCode }).toEqual({
    status,
    errorCode,
  });
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
}

type Op = { token?: string; version?: number; clave?: string; put?: boolean };

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
describe('Fase 70 · Riesgo de crédito de clientes y gestión del cobro', () => {
  let app: INestApplication;
  let admin: string, administracion: string, gerente: string, lector: string;
  let companyId: string;

  const escribir = (url: string, d: object = {}, op: Op = {}) => {
    const a = authed(app, op.token ?? administracion);
    const r = (op.put ? a.put(`/${url}`) : a.post(`/${url}`)).set(
      'Idempotency-Key',
      op.clave ?? randomUUID(),
    );
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/${url}`);
  const cliente = async (nombre = 'Promotora Sintética 70') =>
    createContact(app, admin, { kind: 'cliente', legalName: nombre });
  const facturaVenta = async (
    contactId: string,
    emision: string,
    vencimiento: string,
  ) => {
    const obra = await createProject(app, admin);
    const f = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId,
          invoiceNumber: `FV70-${randomUUID().slice(0, 8)}`,
          issueDate: emision,
          dueDate: vencimiento,
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Obra sintética',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await authed(app, admin).post(`/invoices/${f.id}/aprobar`).expect(201);
    return f.id;
  };
  const vencimientos = async (invoiceId: string) => {
    const r = await getDb().execute(sql`
      select kind::text as kind, amount::text as amount, due_date::text as due
      from payment_milestones where invoice_id = ${invoiceId}`);
    const rows = r.rows as { kind: string; amount: string; due: string }[];
    const de = (k: string) => rows.find((x) => x.kind === k)!;
    return {
      ordinario: toCents(de('ordinario').amount),
      retencion: toCents(de('retencion').amount),
      vencRetencion: de('retencion').due,
    };
  };
  const limite = (importe: string, modo = 'bloqueo') => ({
    importeCentimos: importe,
    modo,
    fechaRevision: '2027-06-30',
    motivo: 'Límite sintético de prueba',
  });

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

  it('límite: propuesta, SoD, aprobación con If-Match y bloqueo al facturar una certificación', async () => {
    const c = await cliente();
    const fv = await facturaVenta(c.id, '2026-01-10', '2026-01-31');
    const v = await vencimientos(fv);

    const r0 = (
      await leer(`clientes/${c.id}/riesgo?fecha=2026-03-01`).expect(200)
    ).body;
    expect(r0.exposicion.pendienteCobro).toBe(v.ordinario.toString());
    expect(r0.exposicion.retenciones).toBe(v.retencion.toString());
    expect(r0.exposicion.total).toBe((v.ordinario + v.retencion).toString());
    expect(r0.evaluacion.estado).toBe('sin_limite');
    expect(
      r0.vencimientos.find((x: { kind: string }) => x.kind === 'ordinario')
        .nivel,
    ).toBe(1);

    // Permisos, idempotencia y validación.
    problema(
      await escribir(`clientes/${c.id}/limite`, limite('100000'), {
        put: true,
        token: lector,
      }),
      403,
      'READ_ONLY_PROFILE',
    );
    problema(
      await authed(app, administracion)
        .put(`/clientes/${c.id}/limite`)
        .send(limite('100000')),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    problema(
      await escribir(
        `clientes/${c.id}/limite`,
        { ...limite('100000'), companyId },
        { put: true },
      ),
      400,
      'VALIDATION_ERROR',
    );
    const proveedor = await createContact(app, admin, { kind: 'proveedor' });
    problema(
      await escribir(`clientes/${proveedor.id}/limite`, limite('1'), {
        put: true,
      }),
      404,
      'CUSTOMER_NOT_FOUND',
    );
    problema(
      await leer(`clientes/${randomUUID()}/riesgo`),
      404,
      'CUSTOMER_NOT_FOUND',
    );

    const clave = randomUUID();
    const l1 = (
      await escribir(`clientes/${c.id}/limite`, limite('100000'), {
        put: true,
        clave,
      }).expect(200)
    ).body;
    expect(l1).toMatchObject({
      estado: 'propuesto',
      importe: '100000',
      modo: 'bloqueo',
      version: 1,
    });
    const rep = (
      await escribir(`clientes/${c.id}/limite`, limite('100000'), {
        put: true,
        clave,
      }).expect(200)
    ).body;
    expect(rep.id).toBe(l1.id);
    problema(
      await escribir(`clientes/${c.id}/limite`, limite('9'), {
        put: true,
        clave,
      }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir(`clientes/${c.id}/limite`, limite('200000'), {
        put: true,
      }),
      409,
      'CREDIT_LIMIT_OPEN',
    );

    // Decide otra persona, con If-Match.
    problema(
      await escribir(`clientes/limites/${l1.id}/aprobar`, {}, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(
        `clientes/limites/${l1.id}/aprobar`,
        {},
        { token: gerente },
      ),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        `clientes/limites/${l1.id}/aprobar`,
        {},
        { token: gerente, version: 7 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    problema(
      await escribir(
        `clientes/limites/${l1.id}/aprobar`,
        {},
        { token: lector, version: 1 },
      ),
      403,
      'READ_ONLY_PROFILE',
    );
    const a1 = (
      await escribir(
        `clientes/limites/${l1.id}/aprobar`,
        {},
        { token: gerente, version: 1 },
      ).expect(201)
    ).body;
    expect(a1).toMatchObject({ estado: 'aprobado', version: 2 });
    problema(
      await escribir(
        `clientes/limites/${l1.id}/rechazar`,
        { motivo: 'Ya no está propuesto' },
        { token: gerente, version: 2 },
      ),
      409,
      'CREDIT_LIMIT_INVALID_STATE',
    );

    const r1 = (
      await leer(
        `clientes/${c.id}/riesgo?fecha=2026-03-01&importe=5000`,
      ).expect(200)
    ).body;
    expect(r1.evaluacion).toMatchObject({
      estado: 'superado',
      bloquea: true,
      limite: '100000',
    });
    expect(r1.evaluacion.exposicion).toBe(
      (v.ordinario + v.retencion + 5000n).toString(),
    );

    // Una certificación por encima del límite no se emite (ni su factura).
    const obra = await createProject(app, admin, { contractAmount: 100_000 });
    const cert = (
      await authed(app, admin)
        .post('/certifications')
        .send({ projectId: obra.id, certDate: '2026-03-01', cumulativePct: 40 })
        .expect(201)
    ).body;
    const facturar = () =>
      authed(app, admin)
        .post(`/certifications/${cert.id}/facturar`)
        .send({
          contactId: c.id,
          invoiceNumber: `CERT70-${randomUUID().slice(0, 6)}`,
          issueDate: '2026-03-01',
          isp: true,
        });
    problema(await facturar(), 409, 'CREDIT_LIMIT_EXCEEDED');
    const n = await getDb().execute(
      sql`select count(*)::int n from invoices where contact_id = ${c.id}`,
    );
    expect((n.rows[0] as { n: number }).n).toBe(1);
    const st = await getDb().execute(
      sql`select status::text s from certifications where id = ${cert.id}`,
    );
    expect((st.rows[0] as { s: string }).s).toBe('borrador');

    // La autorización es un límite mayor aprobado: el anterior queda sustituido.
    const l2 = (
      await escribir(`clientes/${c.id}/limite`, limite('10000000'), {
        put: true,
      }).expect(200)
    ).body;
    const rechazo = (
      await escribir(
        `clientes/limites/${l2.id}/rechazar`,
        { motivo: 'Falta el informe comercial' },
        { token: gerente, version: 1 },
      ).expect(201)
    ).body;
    expect(rechazo.estado).toBe('rechazado');
    const l3 = (
      await escribir(`clientes/${c.id}/limite`, limite('10000000'), {
        put: true,
      }).expect(200)
    ).body;
    await escribir(
      `clientes/limites/${l3.id}/aprobar`,
      {},
      { token: gerente, version: 1 },
    ).expect(201);
    const hist = (await leer(`clientes/limites`).expect(200)).body as {
      id: string;
      estado: string;
    }[];
    expect(Object.fromEntries(hist.map((x) => [x.id, x.estado]))).toEqual({
      [l1.id]: 'sustituido',
      [l2.id]: 'rechazado',
      [l3.id]: 'aprobado',
    });
    expect((await facturar().expect(201)).body.status).toBe('facturada');

    // Lista de riesgos y alcance: un usuario de obra no lo ve.
    const lista = (
      await leer('clientes/riesgo?fecha=2026-03-01', lector).expect(200)
    ).body;
    expect(
      lista.find((x: { contactId: string }) => x.contactId === c.id).evaluacion
        .estado,
    ).toBe('dentro');
    const obraUser = await createObraUser(app, admin, [obra.id]);
    expect(
      (await leer(`clientes/${c.id}/riesgo`, obraUser.tokens.accessToken))
        .status,
    ).toBe(403);

    // Un límite decidido no se modifica ni se borra (trigger).
    await expect(
      getDb().execute(
        sql`update customer_credit_limits set limit_cents = 1, version = version + 1 where id = ${l3.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(
        sql`delete from customer_credit_limits where id = ${l2.id}`,
      ),
    ).rejects.toThrow();
  });

  it('rectificativa al alza: consume límite, se bloquea por encima y a la baja nunca', async () => {
    const c = await cliente('Promotora Rectificada Sintética');
    const obra = await createProject(app, admin, { contractAmount: 100_000 });
    const facturar = (id: string) =>
      authed(app, admin)
        .post(`/certifications/${id}/facturar`)
        .send({
          contactId: c.id,
          invoiceNumber: `REC70-${randomUUID().slice(0, 6)}`,
          issueDate: '2026-03-02',
        });
    const fijarLimite = async (importe: string) => {
      const l = (
        await escribir(`clientes/${c.id}/limite`, limite(importe), {
          put: true,
        }).expect(200)
      ).body;
      await escribir(
        `clientes/limites/${l.id}/aprobar`,
        {},
        { token: gerente, version: 1 },
      ).expect(201);
    };
    const total = async () =>
      BigInt(
        (await leer(`clientes/${c.id}/riesgo`).expect(200)).body.exposicion
          .total,
      );
    const facturas = async () =>
      (
        (
          await getDb().execute(
            sql`select count(*)::int n from invoices where contact_id = ${c.id}`,
          )
        ).rows[0] as { n: number }
      ).n;
    const c1 = (
      await authed(app, admin)
        .post('/certifications')
        .send({ projectId: obra.id, certDate: '2026-03-01', cumulativePct: 40 })
        .expect(201)
    ).body;
    await facturar(c1.id).expect(201);
    const antes = await total();
    const rectificar = async (cumulativePct: number) =>
      (
        await authed(app, admin)
          .post(`/certifications/${c1.id}/rectificar`)
          .send({
            certDate: '2026-03-02',
            rectificationMotive: 'R4',
            rectificationType: 'I',
            facturaeReasonCode: '16',
            cumulativePct,
            motivo: 'Medición sintética corregida',
          })
          .expect(201)
      ).body;

    // El % no puede subir: el alza viene de un contrato corregido a más importe.
    // Cabe la factura original, pero no el aumento.
    await fijarLimite((antes + 100n).toString());
    await authed(app, admin)
      .patch(`/projects/${obra.id}`)
      .set(
        'If-Match',
        `"${(await authed(app, admin).get(`/projects/${obra.id}`).expect(200)).body.version}"`,
      )
      .send({ contractAmount: 150_000 })
      .expect(200);
    const alza = await rectificar(40);
    expect(alza.periodAmount).toBe(20_000);
    problema(await facturar(alza.id), 409, 'CREDIT_LIMIT_EXCEEDED');
    expect(await facturas()).toBe(1);
    const st = await getDb().execute(
      sql`select status::text s from certifications where id = ${alza.id}`,
    );
    expect((st.rows[0] as { s: string }).s).toBe('borrador');

    // Con un límite mayor aprobado se emite y la exposición sube.
    await fijarLimite((antes * 2n).toString());
    expect((await facturar(alza.id).expect(201)).body.status).toBe('facturada');
    expect(await facturas()).toBe(2);
    const despues = await total();
    expect(despues).toBeGreaterThan(antes);

    // A la baja se emite aunque el límite ya esté superado.
    await fijarLimite('1');
    const baja = await rectificar(30);
    expect(baja.periodAmount).toBeLessThan(0);
    expect((await facturar(baja.id).expect(201)).body.status).toBe('facturada');
    // El abono en firme resta de la exposición.
    const e = (
      await leer(`clientes/${c.id}/riesgo?fecha=2026-03-31`).expect(200)
    ).body.exposicion;
    expect(BigInt(e.abonosPendientes)).toBeGreaterThan(0n);
    expect(BigInt(e.total)).toBe(
      BigInt(e.pendienteCobro) +
        BigInt(e.retenciones) -
        BigInt(e.abonosPendientes),
    );
    expect(await total()).toBeLessThan(despues);
  });

  it('reclamación escalonada, intereses de demora, scoring, previsión, alertas y seguro de crédito', async () => {
    const c = await cliente('Constructora Cliente Sintética');
    const fv = await facturaVenta(c.id, '2026-01-02', '2026-01-10');
    const v = await vencimientos(fv);
    const ejecutar = (fecha: string, op: Op = {}) =>
      escribir(
        'cobros/reclamaciones/ejecutar',
        { fecha, tipoDemoraPb: 1015 },
        op,
      );

    problema(
      await ejecutar('2026-01-20', { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    problema(
      await escribir('cobros/reclamaciones/ejecutar', {
        fecha: '2026-01-20',
        tipoDemoraPb: 5000,
      }),
      400,
      'VALIDATION_ERROR',
    );

    // 10 días: recordatorio sin intereses.
    const clave = randomUUID();
    const e1 = (await ejecutar('2026-01-20', { clave }).expect(201)).body;
    expect(e1).toMatchObject({
      origen: 'manual',
      cartas: 1,
      tipoDemoraPb: 1015,
    });
    expect(e1.detalle[0]).toMatchObject({
      nivel: 1,
      plantilla: 'recordatorio',
      intereses: '0',
      indemnizacion: '0',
      pendiente: v.ordinario.toString(),
    });
    expect((await ejecutar('2026-01-20', { clave }).expect(201)).body.id).toBe(
      e1.id,
    );
    problema(await ejecutar('2026-01-20'), 409, 'DUNNING_RUN_EXISTS');

    // 36 días: reclamación con intereses y la indemnización de 40 €.
    const e2 = (await ejecutar('2026-02-15').expect(201)).body;
    expect(e2.detalle[0]).toMatchObject({
      nivel: 2,
      plantilla: 'reclamacion',
      intereses: interesesDemora(
        v.ordinario,
        '2026-01-10',
        '2026-02-15',
        1015,
      ).toString(),
      indemnizacion: '4000',
    });
    expect(e2.detalle[0].texto).toContain('Ley 3/2004');
    // Mismo nivel: no se repite la carta.
    expect((await ejecutar('2026-02-20').expect(201)).body.cartas).toBe(0);
    // 64 días: requerimiento formal sin repetir la indemnización.
    const e4 = (await ejecutar('2026-03-15').expect(201)).body;
    expect(e4.detalle[0]).toMatchObject({
      nivel: 3,
      plantilla: 'requerimiento',
      indemnizacion: '0',
    });
    // No se reclama hacia atrás ni a una fecha futura.
    problema(await ejecutar('2026-03-01'), 409, 'DUNNING_RUN_OUT_OF_ORDER');
    problema(await ejecutar('2099-01-01'), 422, 'CREDIT_RISK_INVALID');
    // El requerimiento ya cuenta en el scoring fechado de esa ejecución: de C a D.
    const al1 = (
      await leer('cobros/alertas?fecha=2026-03-15', lector).expect(200)
    ).body as { tipo: string; contactId: string; detalle: string }[];
    expect(
      al1
        .filter((x) => x.contactId === c.id)
        .map((x) => x.tipo)
        .sort(),
    ).toEqual(['cobro_no_producido', 'scoring_empeora']);
    expect(al1.find((x) => x.tipo === 'scoring_empeora')!.detalle).toMatch(
      /de C .* a D/,
    );

    // Previsión a 2026-03-01: el ordinario vencido 50 días y la retención posterior.
    const p = (
      await leer('cobros/prevision?fecha=2026-03-01&meses=3').expect(200)
    ).body;
    const pOrd = probabilidadCobro(
      { importe: v.ordinario, vencimiento: '2026-01-10' },
      0,
      '2026-03-01',
    );
    const pRet = probabilidadCobro(
      { importe: v.retencion, vencimiento: v.vencRetencion },
      0,
      '2026-03-01',
    );
    expect(p.esperado).toBe((pOrd.esperado + pRet.esperado).toString());
    expect(p.porMes).toEqual([
      {
        mes: '2026-03',
        pendiente: v.ordinario.toString(),
        esperado: pOrd.esperado.toString(),
      },
    ]);
    expect(p.posterior).toEqual({
      pendiente: v.retencion.toString(),
      esperado: pRet.esperado.toString(),
    });

    // Tarea programada a los seis meses: usa el último tipo manual, no repite carta y propone dudoso.
    await app.get(ReclamacionesSchedulerService).handleCron('2026-07-10');
    const runs = (
      await leer('cobros/reclamaciones?desde=2026-07-01').expect(200)
    ).body;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      origen: 'automatico',
      tipoDemoraPb: 1015,
      cartas: 0,
      candidatosDudoso: 1,
      creadoPor: null,
    });
    await app.get(ReclamacionesSchedulerService).handleCron('2026-07-10');
    expect(
      (await leer('cobros/reclamaciones?desde=2026-07-01').expect(200)).body,
    ).toHaveLength(1);

    // Sigue en D: solo queda la alerta del cobro no producido.
    const al = (
      await leer('cobros/alertas?fecha=2026-07-10', lector).expect(200)
    ).body as { tipo: string; contactId: string }[];
    expect(al.filter((x) => x.contactId === c.id).map((x) => x.tipo)).toEqual([
      'cobro_no_producido',
    ]);
    const ficha = (
      await leer(`clientes/${c.id}/riesgo?fecha=2026-07-10`).expect(200)
    ).body;
    expect(ficha.scoring).toMatchObject({
      clase: 'D',
      anterior: { clase: 'D' },
    });
    expect(ficha.cartas).toHaveLength(3);
    expect(ficha.tipoDemoraPb).toBe(1015);

    // Seguro de crédito: alta idempotente, póliza única e impagados a comunicar.
    const seguro = {
      contactId: c.id,
      aseguradora: 'Aseguradora Sintética',
      poliza: 'SC70-1',
      coberturaCentimos: '50000',
      coberturaPb: 9000,
      desde: '2026-01-01',
      hasta: '2026-12-31',
      plazoAvisoDias: 60,
    };
    problema(
      await escribir('cobros/seguros-credito', seguro, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    await escribir('cobros/seguros-credito', seguro).expect(201);
    problema(
      await escribir('cobros/seguros-credito', seguro),
      409,
      'CREDIT_INSURANCE_EXISTS',
    );
    const fs = (
      await leer(`clientes/${c.id}/riesgo?fecha=2026-03-01`).expect(200)
    ).body;
    expect(fs.seguro).toMatchObject({ poliza: 'SC70-1', cubierto: '50000' });
    expect(fs.seguro.impagadosAComunicar).toEqual([
      expect.objectContaining({
        invoiceId: fv,
        fechaLimiteAviso: '2026-03-11',
        plazoVencido: false,
      }),
    ]);
    expect(
      (await leer('cobros/seguros-credito?fecha=2027-01-01').expect(200)).body,
    ).toHaveLength(0);

    // Ejecuciones, cartas y scorings son inmutables.
    await expect(
      getDb().execute(
        sql`update dunning_letters set body = 'x' where company_id = ${companyId}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(
        sql`delete from dunning_runs where company_id = ${companyId}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(
        sql`delete from customer_scores where company_id = ${companyId}`,
      ),
    ).rejects.toThrow();
  });
});
