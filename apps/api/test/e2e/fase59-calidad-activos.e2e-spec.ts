import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb } from '@erp/db';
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

type Op = { token?: string; version?: number; clave?: string };

// Cifras y nombres sintéticos (ninguno de DINTEL ni de FIX).
describe('Fase 59 · Calidad de activos', () => {
  let app: INestApplication;
  let admin: string, administracion: string, gerente: string, lector: string;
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
  /** Líneas del asiento como «cuenta:debe/haber» en céntimos. */
  const asiento = async (id: string) =>
    (
      await getDb().execute(sql`
        select la.code, (l.debit * 100)::bigint::text as d, (l.credit * 100)::bigint::text as h
        from journal_entry_lines l join ledger_accounts la on la.id = l.account_id
        where l.entry_id = ${id} order by l.line_no`)
    ).rows.map(
      (x) =>
        `${(x as { code: string }).code}:${(x as { d: string }).d}/${(x as { h: string }).h}`,
    );
  const ajuste = async (id: string) =>
    (
      await getDb().execute(sql`
        select kind, amount_cents::text as importe, status from tax_adjustments where id = ${id}`)
    ).rows[0];
  const conciliacion = async (fecha: string) =>
    (await leer(`contabilidad/conciliacion?fecha=${fecha}`, admin).expect(200))
      .body as {
      partidas: {
        clave: string;
        cuadra: boolean;
        diferencia: number;
        cuentas: string;
      }[];
    };
  const facturaVenta = async (o: {
    projectId: string;
    contactId: string;
    emision: string;
    vencimiento: string;
    contabilizar?: boolean;
    otraObra?: string;
  }) => {
    const f = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: o.contactId,
          invoiceNumber: `FV59-${randomUUID().slice(0, 8)}`,
          issueDate: o.emision,
          dueDate: o.vencimiento,
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Certificación sintética',
              baseAmount: 1000,
              vatPct: 21,
              projectId: o.projectId,
            },
            ...(o.otraObra
              ? [
                  {
                    description: 'Certificación sintética de otra obra',
                    baseAmount: 500,
                    vatPct: 21,
                    projectId: o.otraObra,
                  },
                ]
              : []),
          ],
        })
        .expect(201)
    ).body as { id: string };
    await authed(app, admin).post(`/invoices/${f.id}/aprobar`).expect(201);
    if (o.contabilizar !== false) await interfaz();
    return f.id;
  };
  const interfaz = () =>
    authed(app, admin).post('/contabilidad/interfaz/contabilizar').expect(200);
  const vencimiento = async (
    invoiceId: string,
    kind: 'ordinario' | 'retencion',
  ) =>
    (
      await getDb().execute(sql`
        select id, version from payment_milestones where invoice_id = ${invoiceId} and kind = ${kind}`)
    ).rows[0] as { id: string; version: number };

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

  it('existencias: propuesta, SoD, aprobación con asiento, reversión, histórico y revisión trimestral', async () => {
    const obra = await createProject(app, admin);
    const propuesta = {
      referencia: 'DET59-E1',
      tipo: 'existencias',
      cuenta: '3930',
      projectId: obra.id,
      fecha: '2026-09-10',
      motivo: 'Obra paralizada: valor neto realizable inferior al coste',
      valorContableCentimos: '100000',
      valorRecuperableCentimos: '60000',
    };
    problema(
      await escribir('deterioros', propuesta, { token: lector }),
      403,
      'READ_ONLY_PROFILE',
    );
    const clave = randomUUID();
    const p = await escribir('deterioros', propuesta, { clave });
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({
      estado: 'propuesto',
      importeCentimos: '40000',
      version: 1,
      asientoId: null,
    });
    // Idempotencia: misma clave y cuerpo, misma respuesta; otro cuerpo, 409.
    const replay = await escribir('deterioros', propuesta, { clave });
    expect(replay.body.id).toBe(p.body.id);
    problema(
      await escribir(
        'deterioros',
        { ...propuesta, referencia: 'DET59-E9' },
        { clave },
      ),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(
      await escribir('deterioros', propuesta),
      409,
      'IMPAIRMENT_REFERENCE_TAKEN',
    );
    problema(
      await escribir('deterioros', {
        ...propuesta,
        referencia: 'DET59-E8',
        valorRecuperableCentimos: '100000',
      }),
      400,
      'VALIDATION_ERROR',
    );
    const id = p.body.id as string;

    // Quien propone no aprueba; sin If-Match, 428; versión vieja, 409.
    problema(
      await escribir(`deterioros/${id}/aprobar`, {}, { version: 1 }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(`deterioros/${id}/aprobar`, {}, { token: gerente }),
      428,
      'PRECONDITION_REQUIRED',
    );
    problema(
      await escribir(
        `deterioros/${id}/aprobar`,
        {},
        { token: gerente, version: 9 },
      ),
      409,
      'VERSION_CONFLICT',
    );
    const a = await escribir(
      `deterioros/${id}/aprobar`,
      {},
      { token: gerente, version: 1 },
    );
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({
      estado: 'aprobado',
      version: 2,
      deducible: true,
      ajusteFiscalId: null,
    });
    expect(await asiento(a.body.asientoId)).toEqual([
      '6930:40000/0',
      '3930:0/40000',
    ]);

    // El asiento no se anula desde contabilidad.
    problema(
      await authed(app, admin)
        .post(`/contabilidad/asientos/${a.body.asientoId}/anular`)
        .set('Idempotency-Key', randomUUID())
        .send({ motivo: 'Intento de anulación directa' }),
      409,
      'IMPAIRMENT_REVERSE_FROM_FILE',
    );

    // Reversión parcial, exceso y total.
    const r1 = await escribir(
      `deterioros/${id}/revertir`,
      {
        fecha: '2026-10-05',
        importeCentimos: '15000',
        motivo: 'Venta parcial a mejor precio',
      },
      { token: gerente, version: 2 },
    );
    expect(r1.body).toMatchObject({
      estado: 'aprobado',
      revertidoCentimos: '15000',
      vigenteCentimos: '25000',
      version: 3,
    });
    expect(await asiento(r1.body.asientoReversionId)).toEqual([
      '3930:15000/0',
      '7930:0/15000',
    ]);
    problema(
      await escribir(
        `deterioros/${id}/revertir`,
        {
          fecha: '2026-10-06',
          importeCentimos: '30000',
          motivo: 'Reversión que supera lo vigente',
        },
        { token: gerente, version: 3 },
      ),
      422,
      'IMPAIRMENT_AMOUNT_INVALID',
    );
    const r2 = await escribir(
      `deterioros/${id}/revertir`,
      {
        fecha: '2026-10-06',
        importeCentimos: '25000',
        motivo: 'Recuperación total del valor',
      },
      { token: gerente, version: 3 },
    );
    expect(r2.body).toMatchObject({
      estado: 'revertido',
      vigenteCentimos: '0',
    });
    // Estado final: la base de datos no admite cambios ni borrado.
    await expect(
      getDb().execute(
        sql`update impairment_files set reason = 'x' where id = ${id}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(sql`delete from impairment_files where id = ${id}`),
    ).rejects.toThrow();

    // Histórico: documenta un saldo ya contabilizado, sin asiento nuevo.
    const h = await escribir('deterioros', {
      referencia: 'DET59-H1',
      tipo: 'existencias',
      cuenta: '3950',
      projectId: obra.id,
      fecha: '2026-08-31',
      motivo: 'Saldo de la 3950 heredado de la importación',
      valorContableCentimos: '50000',
      valorRecuperableCentimos: '0',
      historico: true,
    });
    const ha = await escribir(
      `deterioros/${h.body.id}/aprobar`,
      {},
      { token: gerente, version: 1 },
    );
    expect(ha.body).toMatchObject({
      estado: 'aprobado',
      asientoId: null,
      historico: true,
    });
    // Decidido, sus datos de aprobación no cambian ni los contadores bajan.
    await expect(
      getDb().execute(
        sql`update impairment_files set tax_deductible = false, version = version + 1 where id = ${h.body.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      getDb().execute(
        sql`update impairment_files set reversed_cents = 0, status = 'aprobado' where id = ${h.body.id}`,
      ),
    ).rejects.toThrow();

    // Revisión trimestral: no se firma con expedientes sin decidir.
    const abierto = await escribir('deterioros', {
      ...propuesta,
      referencia: 'DET59-E2',
      fecha: '2026-09-20',
    });
    const rev = await leer(
      'deterioros/revision?trimestre=2026-T3',
      lector,
    ).expect(200);
    expect(rev.body.expedientesAbiertos).toHaveLength(1);
    expect(rev.body.deterioroSinExpediente[0]).toMatchObject({
      clave: 'existencias',
      // E1 dotado el 10-sep (sus reversiones son de octubre) + histórico H1.
      mayorCentimos: '40000',
      expedientesCentimos: '90000',
      diferenciaCentimos: '-50000',
    });
    expect(rev.body.firmada).toBeNull();
    problema(
      await escribir(
        'deterioros/revision',
        { trimestre: 'X' },
        { token: gerente },
      ),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir(
        'deterioros/revision',
        { trimestre: '2026-T3' },
        { token: gerente },
      ),
      409,
      'ASSET_REVIEW_OPEN_FILES',
    );
    problema(
      await escribir(
        `deterioros/${abierto.body.id}/rechazar`,
        { motivo: 'corto' },
        { token: gerente, version: 1 },
      ),
      400,
      'VALIDATION_ERROR',
    );
    await escribir(
      `deterioros/${abierto.body.id}/rechazar`,
      { motivo: 'Duplicado del expediente DET59-E1' },
      { token: gerente, version: 1 },
    ).expect(201);
    const firma = await escribir(
      'deterioros/revision',
      { trimestre: '2026-T3', notas: 'Revisado' },
      { token: gerente },
    );
    expect(firma.status).toBe(201);
    expect(firma.body.checklist.expedientesAbiertos).toEqual([]);
    problema(
      await escribir(
        'deterioros/revision',
        { trimestre: '2026-T3' },
        { token: gerente },
      ),
      409,
      'ASSET_REVIEW_ALREADY_SIGNED',
    );
    expect(
      (await leer('deterioros/revision?trimestre=2026-T3').expect(200)).body
        .firmada,
    ).toMatchObject({
      notas: 'Revisado',
    });

    // Auditoría transaccional del circuito.
    const audit = await getDb().execute(sql`
      select action from audit_log where entity_type = 'impairment_file' and entity_id = ${id}`);
    expect(audit.rows.length).toBeGreaterThanOrEqual(4);
    const lista = await leer('deterioros?tipo=existencias', lector).expect(200);
    expect(
      lista.body.items.map((x: { referencia: string }) => x.referencia).sort(),
    ).toEqual(['DET59-E1', 'DET59-E2', 'DET59-H1']);
  });

  it('crédito: reclasificación a dudoso, gestiones, ajuste a la 57, cobro parcial, baja definitiva y conciliación', async () => {
    const obra = await createProject(app, admin);
    const cliente = await createContact(app, admin, {
      legalName: 'Cliente Sintético Moroso SL',
    });
    const fv = await facturaVenta({
      projectId: obra.id,
      contactId: cliente.id,
      emision: '2026-03-02',
      vencimiento: '2026-04-01',
    });
    const propuesta = {
      referencia: 'DET59-C1',
      tipo: 'credito',
      invoiceId: fv,
      fecha: '2026-09-15',
      motivo: 'Cliente con impagos reiterados y sin respuesta',
      valorRecuperableCentimos: '16000',
    };
    const p = await escribir('deterioros', propuesta);
    expect(p.status).toBe(201);
    // Pendiente ordinario: 1.210 − 50 de retención = 1.160.
    expect(p.body).toMatchObject({
      cuenta: '4900',
      valorContableCentimos: '116000',
      importeCentimos: '100000',
      contactId: cliente.id,
    });
    problema(
      await escribir('deterioros', { ...propuesta, referencia: 'DET59-C2' }),
      409,
      'IMPAIRMENT_INVALID_STATE',
    );
    const id = p.body.id as string;
    // Una factura que la interfaz aún no ha contabilizado no se reclasifica.
    const sinAsiento = await facturaVenta({
      projectId: obra.id,
      contactId: cliente.id,
      emision: '2026-03-02',
      vencimiento: '2026-04-01',
      contabilizar: false,
    });
    problema(
      await escribir('deterioros', {
        ...propuesta,
        referencia: 'DET59-C3',
        invoiceId: sinAsiento,
      }),
      422,
      'IMPAIRMENT_INVOICE_INVALID',
    );
    await interfaz();

    // A 15-sep aún no han pasado seis meses desde el vencimiento: no deducible.
    const a = await escribir(
      `deterioros/${id}/aprobar`,
      {},
      { token: gerente, version: 1 },
    );
    expect(a.body).toMatchObject({
      estado: 'aprobado',
      deducible: false,
      reclasificadoCentimos: '116000',
    });
    expect(await asiento(a.body.asientoId)).toEqual([
      '4360:116000/0',
      '4300:0/116000',
      '6940:100000/0',
      '4900:0/100000',
    ]);
    expect(await ajuste(a.body.ajusteFiscalId)).toEqual({
      kind: 'temporaria',
      importe: '100000',
      status: 'propuesta',
    });
    const cuadraClientes = async (fecha: string) =>
      (await conciliacion(fecha)).partidas.find((x) => x.clave === 'clientes');
    expect(await cuadraClientes('2026-09-30')).toMatchObject({
      cuentas: '4300 + 4360',
      cuadra: true,
    });

    // Gestiones: administración anota; el lector no.
    problema(
      await escribir(
        `dudoso-cobro/${id}/gestiones`,
        { fecha: '2026-10-05', tipo: 'burofax', resultado: 'Entregado' },
        { token: lector },
      ),
      403,
      'READ_ONLY_PROFILE',
    );
    const g = await escribir(`dudoso-cobro/${id}/gestiones`, {
      fecha: '2026-10-05',
      tipo: 'burofax',
      resultado: 'Burofax entregado sin respuesta',
      proximaAccion: 'Reclamación judicial',
      proximaFecha: '2026-11-05',
    });
    expect(g.status).toBe(201);
    const d = await leer('dudoso-cobro?fecha=2026-12-15', lector).expect(200);
    expect(d.body.items).toHaveLength(1);
    expect(d.body.items[0]).toMatchObject({
      referencia: 'DET59-C1',
      cliente: 'Cliente Sintético Moroso SL',
      gestiones: 1,
      ultimaGestion: '2026-10-05',
      proximaAccion: 'Reclamación judicial',
      diasSinGestion: 71,
      sinGestion: true,
      pendienteDudosoCentimos: '116000',
      requisitosHoy: { deducible: true },
    });
    expect(d.body.sinGestion).toBe(1);

    // Cobro parcial de 300 €: vuelve 300 de 4360 a 4300 y revierte 200 de deterioro.
    const ord = await vencimiento(fv, 'ordinario');
    await authed(app, admin)
      .post(`/treasury/milestones/${ord.id}/liquidaciones`)
      .send({ importe: 300, fecha: '2026-11-10' })
      .expect(201);
    await interfaz();
    // Con un cobro sin devolver de 4360, la baja no se admite.
    problema(
      await escribir(
        `deterioros/${id}/baja`,
        {
          fecha: '2026-11-10',
          motivo: 'Baja con un cobro pendiente de reclasificar',
        },
        { token: gerente, version: 2 },
      ),
      409,
      'IMPAIRMENT_NOTHING_PENDING',
    );
    problema(
      await escribir(
        `deterioros/${id}/revertir`,
        {
          fecha: '2026-11-10',
          importeCentimos: '20000',
          cobradoCentimos: '40000',
          motivo: 'Cobro mayor que lo cobrado en tesorería',
        },
        { token: gerente, version: 2 },
      ),
      422,
      'IMPAIRMENT_AMOUNT_INVALID',
    );
    const r = await escribir(
      `deterioros/${id}/revertir`,
      {
        fecha: '2026-11-10',
        importeCentimos: '20000',
        cobradoCentimos: '30000',
        motivo: 'Cobro parcial del cliente',
      },
      { token: gerente, version: 2 },
    );
    expect(r.body).toMatchObject({
      estado: 'aprobado',
      recuperadoCentimos: '30000',
      vigenteCentimos: '80000',
    });
    expect(await asiento(r.body.asientoReversionId)).toEqual([
      '4900:20000/0',
      '7940:0/20000',
      '4300:30000/0',
      '4360:0/30000',
    ]);
    expect(await cuadraClientes('2026-11-30')).toMatchObject({ cuadra: true });

    // Baja definitiva: 800 contra el deterioro y 60 a 650; ajuste negativo a la 57.
    const b = await escribir(
      `deterioros/${id}/baja`,
      { fecha: '2026-12-01', motivo: 'Insolvencia definitiva del deudor' },
      { token: gerente, version: 3 },
    );
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({
      estado: 'baja',
      bajaEn: '2026-12-01',
      version: 4,
    });
    expect(await asiento(b.body.asientoBajaId)).toEqual([
      '4900:80000/0',
      '6500:6000/0',
      '4360:0/86000',
    ]);
    const ajustes = await getDb().execute(sql`
      select amount_cents::text as v from tax_adjustments where reference = 'Deterioro DET59-C1' order by amount_cents`);
    expect(ajustes.rows.map((x) => (x as { v: string }).v)).toEqual([
      '-80000',
      '-20000',
      '100000',
    ]);
    expect(await cuadraClientes('2026-12-15')).toMatchObject({ cuadra: true });

    // Cerrado: sin gestiones ni más movimientos; fuera del dudoso abierto
    // (salvo consultado a una fecha anterior a la baja); no se deteriora otra vez.
    problema(
      await escribir('deterioros', {
        ...propuesta,
        referencia: 'DET59-C4',
        fecha: '2026-12-02',
      }),
      409,
      'IMPAIRMENT_INVALID_STATE',
    );
    expect(
      (await leer('dudoso-cobro?fecha=2026-11-30').expect(200)).body.items,
    ).toHaveLength(1);
    problema(
      await escribir(`dudoso-cobro/${id}/gestiones`, {
        fecha: '2026-12-02',
        tipo: 'llamada',
        resultado: 'Sin respuesta',
      }),
      409,
      'IMPAIRMENT_INVALID_STATE',
    );
    problema(
      await escribir(
        `deterioros/${id}/baja`,
        { fecha: '2026-12-02', motivo: 'Segunda baja del mismo crédito' },
        { token: gerente, version: 4 },
      ),
      409,
      'IMPAIRMENT_INVALID_STATE',
    );
    expect(
      (await leer('dudoso-cobro?fecha=2026-12-15').expect(200)).body.items,
    ).toEqual([]);
    await expect(
      getDb().execute(
        sql`delete from collection_actions where impairment_file_id = ${id}`,
      ),
    ).rejects.toThrow();
  });

  it('retenciones de obra: antigüedad, liberación con el acta, previsión manual con If-Match y alcance por obra', async () => {
    const obraA = await createProject(app, admin);
    const obraB = await createProject(app, admin);
    const cliente = await createContact(app, admin);
    const fa = await facturaVenta({
      projectId: obraA.id,
      contactId: cliente.id,
      emision: '2025-01-15',
      vencimiento: '2025-02-15',
    });
    const fb = await facturaVenta({
      projectId: obraB.id,
      contactId: cliente.id,
      emision: '2026-06-01',
      vencimiento: '2026-07-01',
    });
    const ver = async (token = lector) =>
      (await leer('retenciones-obra?fecha=2026-12-15', token).expect(200))
        .body as {
        items: {
          invoiceId: string;
          prevista: string;
          fuente: string;
          vencida: boolean;
          pendienteCentimos: string;
          version: number;
        }[];
        vencidasCentimos: string;
        totalCentimos: string;
        tramos: { tramo: string; partidas: number }[];
        previsionCobro: { mes: string; centimos: string }[];
      };
    let v = await ver();
    expect(v.totalCentimos).toBe('10000');
    expect(v.items.map((x) => x.fuente)).toEqual([
      'vencimiento',
      'vencimiento',
    ]);
    expect(v.tramos.find((t) => t.tramo === '1_2')?.partidas).toBe(1);

    // El acta solo cuenta firmada.
    const acta = async (
      projectId: string,
      tipo: string,
      fecha: string,
      firmar = true,
    ) => {
      const x = (
        await authed(app, admin)
          .post('/actas-recepcion')
          .send({ projectId, tipo, fecha })
          .expect(201)
      ).body;
      if (firmar)
        await authed(app, admin)
          .post(`/actas-recepcion/${x.id}/firmar`)
          .set('Idempotency-Key', randomUUID())
          .expect(201);
    };
    await acta(obraA.id, 'provisional', '2026-03-01', false);
    v = await ver();
    expect(v.items.find((x) => x.invoiceId === fa)?.fuente).toBe('vencimiento');
    await acta(obraA.id, 'provisional', '2026-03-01');
    await acta(obraB.id, 'definitiva', '2026-11-30');
    v = await ver();
    expect(v.items.find((x) => x.invoiceId === fa)).toMatchObject({
      prevista: '2027-03-01',
      fuente: 'fin_garantia',
      vencida: false,
    });
    expect(v.items.find((x) => x.invoiceId === fb)).toMatchObject({
      prevista: '2026-11-30',
      fuente: 'acta_definitiva',
      vencida: true,
    });
    expect(v.vencidasCentimos).toBe('5000');
    expect(v.previsionCobro).toEqual([
      { mes: '2026-12', centimos: '5000' },
      { mes: '2027-03', centimos: '5000' },
    ]);

    // Previsión manual: If-Match con la versión del vencimiento.
    const ret = await vencimiento(fa, 'retencion');
    const url = `retenciones-obra/${ret.id}/prevision`;
    const cuerpo = {
      fechaPrevista: '2027-01-31',
      motivo: 'Pactado con la propiedad',
    };
    problema(await escribir(url, cuerpo), 428, 'PRECONDITION_REQUIRED');
    problema(
      await escribir(url, cuerpo, { token: lector, version: ret.version }),
      403,
      'READ_ONLY_PROFILE',
    );
    const m = await escribir(url, cuerpo, { version: ret.version });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({
      fechaPrevista: '2027-01-31',
      version: ret.version + 1,
    });
    problema(
      await escribir(url, cuerpo, { version: ret.version }),
      409,
      'VERSION_CONFLICT',
    );
    v = await ver();
    expect(v.items.find((x) => x.invoiceId === fa)).toMatchObject({
      prevista: '2027-01-31',
      fuente: 'manual',
    });

    // Una factura con varias obras solo la ve quien accede a todas.
    await facturaVenta({
      projectId: obraA.id,
      otraObra: obraB.id,
      contactId: cliente.id,
      emision: '2026-06-01',
      vencimiento: '2026-07-01',
    });
    // El jefe de obra ve solo sus obras y no entra en deterioros.
    const jefe = (await createObraUser(app, admin, [obraA.id])).tokens
      .accessToken;
    const suyas = await ver(jefe);
    expect(suyas.items.map((x) => x.invoiceId)).toEqual([fa]);
    problema(await leer('deterioros', jefe), 403, 'PERMISSION_DENIED');
    problema(await leer('dudoso-cobro', jefe), 403, 'PERMISSION_DENIED');
  });
});
