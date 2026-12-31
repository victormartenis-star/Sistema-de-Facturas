import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'supertest';
import { getDb } from '@erp/db';
import { addDays, hoyMadrid } from '@erp/shared';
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
const sub = (token: string) =>
  (
    JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
      sub: string;
    }
  ).sub;
const HOY = hoyMadrid();
const dia = (n: number) => addDays(HOY, n);
const MOTIVO = 'Motivo sintético suficiente';

// Riesgos, pólizas y contratos sintéticos: los datos reales de la fila del
// Anexo C (pólizas por obra y riesgos críticos) siguen pendientes.
describe('Fase 72 · Riesgos, controles, seguros y continuidad', () => {
  let app: INestApplication;
  let admin: string, administracion: string, gerente: string, lector: string;
  let companyId: string;
  let numero = 0;

  const escribir = (url: string, d: object = {}, op: Op = {}) => {
    const r = authed(app, op.token ?? administracion)
      [op.metodo ?? 'post'](`/${url}`)
      .set('Idempotency-Key', op.clave ?? randomUUID());
    if (op.version !== undefined) void r.set('If-Match', `"${op.version}"`);
    return r.send(d);
  };
  const leer = (url: string, token = administracion) =>
    authed(app, token).get(`/${url}`);
  const filas = async (q: ReturnType<typeof sql>) =>
    (await getDb().execute(q)).rows as Record<string, string | null>[];

  const riesgo = (extra: object = {}, op: Op = {}) =>
    escribir(
      'riesgos',
      {
        codigo: `X-${++numero}`,
        ambito: 'empresa',
        categoria: 'operativo',
        titulo: 'Riesgo sintético',
        descripcion: 'Descripción sintética',
        responsableId: sub(gerente),
        ...extra,
      },
      op,
    );
  const control = (riesgoId: string, extra: object = {}) =>
    escribir('controles', {
      riesgoId,
      codigo: `K-${++numero}`,
      nombre: 'Conciliación bancaria mensual',
      descripcion: 'Cotejar extracto y mayor',
      responsableId: sub(gerente),
      frecuencia: 'mensual',
      mitigacionPb: 5000,
      fechaInicio: dia(-90),
      ...extra,
    });

  /** Póliza de la Fase 56, con su factura. */
  const poliza = async (desde: string, hasta: string) => {
    const aseguradora = await createContact(app, admin, {
      legalName: 'Aseguradora sintética 72',
    });
    const f = (
      await authed(app, admin)
        .post('/invoices')
        .send({
          kind: 'compra',
          contactId: aseguradora.id,
          invoiceNumber: `S72-${++numero}`,
          issueDate: '2026-01-01',
          dueDate: '2026-02-01',
          lines: [{ description: 'Prima', baseAmount: 365, vatPct: 0 }],
        })
        .expect(201)
    ).body as { id: string };
    const [p] = await filas(sql`
      insert into insurance_policies (company_id, created_by, contact_id, invoice_id, policy_number,
        description, expense_account, premium_cents, start_date, end_date)
      values (${companyId}, ${sub(admin)}, ${aseguradora.id}, ${f.id}, ${`POL72-${numero}`}, 'Póliza sintética',
        '6250', 36500, ${desde}, ${hasta}) returning id`);
    return p!.id!;
  };
  const cobertura = (polizaId: string, extra: object = {}) =>
    escribir('seguros', {
      polizaId,
      tipo: 'todo_riesgo_construccion',
      sumaCentimos: '100000000',
      franquiciaCentimos: '300000',
      ...extra,
    });
  const requisito = {
    tipo: 'todo_riesgo_construccion',
    minimoCentimos: '100000000',
    origen: 'Cláusula 12 del contrato sintético',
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
    await app.close();
  });

  it('carga los nueve riesgos del informe con dueño, control y alerta, una sola vez', async () => {
    const cuerpo = {
      responsableId: sub(gerente),
      responsableControlesId: sub(administracion),
    };
    expect((await escribir('riesgos/plantilla', cuerpo)).status).toBe(403);
    const clave = randomUUID();
    const r = await escribir('riesgos/plantilla', cuerpo, {
      token: gerente,
      clave,
    }).expect(201);
    expect(r.body.creados).toHaveLength(9);
    // Misma clave: misma respuesta. Otra clave: no duplica.
    expect(
      (await escribir('riesgos/plantilla', cuerpo, { token: gerente, clave }))
        .body,
    ).toEqual(r.body);
    expect(
      (await escribir('riesgos/plantilla', cuerpo, { token: gerente })).body,
    ).toEqual({ creados: [] });
    const { riesgos } = (await leer('riesgos', lector).expect(200)).body;
    expect(riesgos).toHaveLength(9);
    expect(riesgos.map((x: { alertas: number[] }) => x.alertas[0])).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    for (const x of riesgos) {
      expect(x.responsableId).toBe(sub(gerente));
      expect(x.controles).toHaveLength(1);
      expect(x.residual).toBeNull();
    }
    const [n] = await filas(
      sql`select count(*)::text n from audit_log where entity_type in ('risk', 'internal_control')`,
    );
    expect(n!.n).toBe('18');
    expect(
      (await leer('riesgos/alertas').expect(200)).body.riesgosSinEvaluar,
    ).toBe(9);
  });

  it('un control solo baja el riesgo cuando está probado, es eficaz y no ha caducado', async () => {
    const r = (await riesgo().expect(201)).body;
    const c = (await control(r.id).expect(201)).body;
    const evaluacion = {
      fecha: HOY,
      probabilidad: 4,
      impacto: 5,
      justificacion: 'Criterio sintético',
    };
    const e1 = await escribir(
      `riesgos/${r.id}/evaluaciones`,
      evaluacion,
    ).expect(201);
    expect(e1.body).toMatchObject({
      secuencia: 1,
      inherente: 20,
      residual: 20,
      nivel: 'critico',
      controles: [],
    });
    // Alto sin plan y control sin probar en su plazo.
    const alertas = (await leer('riesgos/alertas').expect(200)).body.alertas;
    expect(alertas.map((a: { codigo: string }) => a.codigo).sort()).toEqual([
      'control_no_probado',
      'riesgo_alto_sin_plan',
    ]);

    const prueba = {
      fecha: HOY,
      resultado: 'eficaz',
      evidencia: 'Conciliación sintética revisada',
    };
    // SoD: el responsable no prueba su control.
    problema(
      await escribir(`controles/${c.id}/pruebas`, prueba, { token: gerente }),
      403,
      'SOD_CONFLICT',
    );
    problema(
      await escribir(`controles/${c.id}/pruebas`, {
        ...prueba,
        fecha: dia(1),
      }),
      422,
      'RISK_DATE_INVALID',
    );
    problema(
      await escribir(`controles/${c.id}/pruebas`, {
        ...prueba,
        documentoId: randomUUID(),
      }),
      422,
      'EVIDENCE_DOCUMENT_INVALID',
    );
    await escribir(`controles/${c.id}/pruebas`, prueba).expect(201);
    let ficha = (await leer(`riesgos/${r.id}`).expect(200)).body;
    expect(ficha).toMatchObject({ inherente: 20, residual: 10, nivel: 'alto' });
    // La evaluación ya hecha no cambia; la siguiente recoge el control.
    expect(ficha.evaluaciones[0].residual).toBe(20);
    const e2 = await escribir(`riesgos/${r.id}/evaluaciones`, evaluacion);
    expect(e2.body).toMatchObject({
      secuencia: 2,
      residual: 10,
      controles: [{ id: c.id, mitigacionPb: 5000 }],
    });
    // A los dos meses sin otra prueba, deja de mitigar.
    ficha = (await leer(`riesgos/${r.id}?fecha=${dia(62)}`).expect(200)).body;
    expect(ficha).toMatchObject({ residual: 20 });
    expect(ficha.controles[0].situacion).toBe('vencido');
    // Una prueba ineficaz tampoco mitiga.
    await escribir(`controles/${c.id}/pruebas`, {
      ...prueba,
      resultado: 'ineficaz',
    }).expect(201);
    expect((await leer(`riesgos/${r.id}`)).body.residual).toBe(20);
    problema(
      await escribir(`controles/${c.id}/pruebas`, {
        ...prueba,
        fecha: dia(-1),
      }),
      422,
      'RISK_DATE_INVALID',
    );
    problema(
      await escribir(`riesgos/${r.id}/evaluaciones`, {
        ...evaluacion,
        fecha: dia(-1),
      }),
      422,
      'RISK_DATE_INVALID',
    );
    const pruebas = (await leer(`controles/${c.id}/pruebas`).expect(200)).body;
    expect(pruebas.pruebas).toHaveLength(2);
    // Reasignar el control un momento no sirve para probarse a uno mismo.
    const propio = (
      await control(r.id, { responsableId: sub(administracion) }).expect(201)
    ).body;
    const ceder = (responsableId: string, version: number) =>
      escribir(
        `controles/${propio.id}`,
        { nombre: propio.nombre, descripcion: 'D', responsableId },
        { metodo: 'put', version },
      ).expect(200);
    await ceder(sub(gerente), 1);
    await escribir(`controles/${propio.id}/pruebas`, prueba).expect(201);
    expect((await leer(`riesgos/${r.id}`)).body.residual).toBe(10);
    await ceder(sub(administracion), 2);
    expect((await leer(`riesgos/${r.id}`)).body.residual).toBe(20);
    // De baja hoy, ayer seguía en marcha.
    await escribir(
      `controles/${propio.id}/baja`,
      { motivo: MOTIVO },
      { token: gerente, version: 3 },
    ).expect(201);
    const situacion = async (fecha: string) =>
      (await leer(`controles/${propio.id}/pruebas?fecha=${fecha}`).expect(200))
        .body.situacion;
    expect(await situacion(HOY)).toBeNull();
    expect(await situacion(dia(-1))).toBe('vencido');
    const lista = (await leer('controles').expect(200)).body;
    expect(lista.controles).toHaveLength(2);
    expect(lista.segregacion.length).toBeGreaterThan(0);
  });

  it('plan, materialización y cierre del riesgo', async () => {
    const r = (await riesgo({ alertas: [7] }).expect(201)).body;
    const c = (await control(r.id).expect(201)).body;
    const a = (
      await escribir(`riesgos/${r.id}/acciones`, {
        descripcion: 'Buscar alternativa',
        responsableId: sub(administracion),
        fechaLimite: dia(30),
      }).expect(201)
    ).body;
    const suceso = {
      fecha: HOY,
      alerta: 7,
      impactoCentimos: '9007199254740993',
      descripcion: 'Ocurrió (sintético)',
    };
    expect(
      (
        await escribir(`riesgos/${r.id}/materializaciones`, {
          ...suceso,
          impactoCentimos: '90071992547409',
        }).expect(201)
      ).body.impactoCentimos,
    ).toBe('90071992547409');
    // Más de 15 cifras no se admite, y la alerta tiene que ser del riesgo.
    problema(
      await escribir(`riesgos/${r.id}/materializaciones`, suceso),
      400,
      'VALIDATION_ERROR',
    );
    problema(
      await escribir(`riesgos/${r.id}/materializaciones`, {
        ...suceso,
        impactoCentimos: '1',
        alerta: 8,
      }),
      422,
      'RISK_INVALID',
    );

    const cerrar = (version?: number, token = gerente) =>
      escribir(
        `riesgos/${r.id}/cerrar`,
        { motivo: MOTIVO },
        { token, version },
      );
    expect((await cerrar(1, administracion)).status).toBe(403);
    problema(await cerrar(), 428, 'PRECONDITION_REQUIRED');
    problema(await cerrar(9), 409, 'VERSION_CONFLICT');
    problema(await cerrar(1), 409, 'RISK_HAS_OPEN_ITEMS');
    await escribir(
      `riesgos/acciones/${a.id}/cerrar`,
      { estado: 'hecha', resultado: MOTIVO },
      { version: 1 },
    ).expect(201);
    expect(
      (
        await escribir(
          `riesgos/acciones/${a.id}/cerrar`,
          { estado: 'cancelada', resultado: MOTIVO },
          { version: 2 },
        )
      ).status,
    ).toBe(409);
    await escribir(
      `controles/${c.id}/baja`,
      { motivo: MOTIVO },
      { token: gerente, version: 1 },
    ).expect(201);
    expect((await cerrar(1).expect(201)).body).toMatchObject({
      estado: 'cerrado',
      version: 2,
    });
    problema(await control(r.id), 409, 'RISK_CLOSED');
    problema(
      await escribir(`controles/${c.id}/pruebas`, {
        fecha: HOY,
        resultado: 'eficaz',
        evidencia: 'x',
      }),
      409,
      'CONTROL_NOT_ACTIVE',
    );
  });

  it('una obra no arranca sin el seguro que exige su contrato', async () => {
    const obra = await createProject(app, admin, { status: 'adjudicada' });
    const otra = await createProject(app, admin, { status: 'adjudicada' });
    const version = async (id: string) =>
      Number(
        (
          await filas(
            sql`select version::text v from projects where id = ${id}`,
          )
        )[0]!.v,
      );
    const arrancar = async (id: string) =>
      authed(app, admin)
        .patch(`/projects/${id}`)
        .set('If-Match', `"${await version(id)}"`)
        .send({ status: 'en_curso' });

    const req = (
      await escribir(`obras/${obra.id}/seguros`, requisito).expect(201)
    ).body;
    expect(req.cobertura.cubierta).toBe(false);
    problema(
      await escribir(`obras/${obra.id}/seguros`, requisito),
      409,
      'INSURANCE_REQUIREMENT_DUPLICATED',
    );
    problema(await arrancar(obra.id), 409, 'PROJECT_INSURANCE_MISSING');
    // El UUID en mayúsculas es la misma obra.
    problema(
      await arrancar(obra.id.toUpperCase()),
      409,
      'PROJECT_INSURANCE_MISSING',
    );
    expect(
      (await leer(`obras/${obra.id.toUpperCase()}/seguros`).expect(200)).body
        .cubierta,
    ).toBe(false);
    // Sin exigencia no se bloquea.
    expect((await arrancar(otra.id)).status).toBe(200);

    // Póliza caducada, suma corta u otra obra: no sirven.
    const caducada = await poliza(dia(-400), dia(-1));
    await cobertura(caducada).expect(201);
    const vigente = await poliza(dia(-10), dia(20));
    await cobertura(vigente, { sumaCentimos: '99999999' }).expect(201);
    await cobertura(vigente, { obraId: otra.id }).expect(201);
    problema(await arrancar(obra.id), 409, 'PROJECT_INSURANCE_MISSING');

    const buena = (await cobertura(vigente, { obraId: obra.id }).expect(201))
      .body;
    expect((await arrancar(obra.id)).status).toBe(200);
    expect(
      (await leer(`obras/${obra.id}/seguros`).expect(200)).body,
    ).toMatchObject({
      cubierta: true,
      detalle: [{ cubierto: true, contratadoCentimos: '100000000' }],
    });
    const codigos = async (url = 'riesgos/alertas') =>
      (await leer(url).expect(200)).body.alertas.map(
        (a: { codigo: string }) => a.codigo,
      );
    // Vence en 20 días.
    expect(await codigos()).toEqual(['poliza_vence']);
    expect(await codigos(`riesgos/alertas?fecha=${dia(21)}`)).toEqual([
      'obra_sin_seguro',
    ]);
    // Dar de baja la cobertura con la obra en curso deja la alerta 28.
    await escribir(
      `seguros/coberturas/${buena.id}/baja`,
      { motivo: MOTIVO },
      { version: 1 },
    ).expect(201);
    expect(await codigos()).toEqual(['obra_sin_seguro', 'poliza_vence']);
    // Quitar la exigencia es cosa de dirección.
    const quitar = (token: string) =>
      escribir(
        `obras/${obra.id}/seguros/${req.id}/baja`,
        { motivo: MOTIVO },
        { token, version: 1 },
      );
    expect((await quitar(administracion)).status).toBe(403);
    await quitar(gerente).expect(201);
    expect(await codigos()).toEqual(['poliza_vence']);
  });

  it('arrancar obra, siniestro y bajas a la vez no se interbloquean', async () => {
    const vigente = await poliza(dia(-10), dia(20));
    for (let i = 0; i < 8; i++) {
      const obra = await createProject(app, admin, { status: 'adjudicada' });
      const req = (
        await escribir(`obras/${obra.id}/seguros`, requisito).expect(201)
      ).body;
      const c = (await cobertura(vigente, { obraId: obra.id }).expect(201))
        .body;
      const [arranque, siniestro, baja, exigencia] = await Promise.all([
        authed(app, admin)
          .patch(`/projects/${obra.id}`)
          .set('If-Match', '"1"')
          .send({ status: 'en_curso' }),
        escribir('seguros/siniestros', {
          coberturaId: c.id,
          obraId: obra.id,
          referencia: `SIN-C${i}`,
          fechaSiniestro: dia(-1),
          fechaParte: HOY,
          descripcion: 'Daños sintéticos',
          reclamadoCentimos: '100',
        }),
        escribir(
          `seguros/coberturas/${c.id}/baja`,
          { motivo: MOTIVO },
          { version: 1 },
        ),
        escribir(
          `obras/${obra.id}/seguros/${req.id}/baja`,
          { motivo: MOTIVO },
          { token: gerente, version: 1 },
        ),
      ]);
      // Un interbloqueo saldría como 500 en alguna de las cuatro.
      expect([200, 409]).toContain(arranque!.status);
      if (arranque!.status === 409)
        expect(arranque!.body.errorCode).toBe('PROJECT_INSURANCE_MISSING');
      expect([201, 409, 422]).toContain(siniestro!.status);
      expect(baja!.status).toBe(201);
      expect(exigencia!.status).toBe(201);
    }
  });

  it('inventario de pólizas, prima periodificada y siniestros', async () => {
    const id = await poliza('2026-01-01', '2026-12-31');
    const c = (
      await cobertura(id, { tipo: 'responsabilidad_civil' }).expect(201)
    ).body;
    problema(await cobertura(randomUUID()), 404, 'INSURANCE_POLICY_NOT_FOUND');
    const s = {
      coberturaId: c.id,
      referencia: 'SIN-1',
      fechaSiniestro: '2026-03-01',
      fechaParte: '2026-03-03',
      descripcion: 'Daños sintéticos',
      reclamadoCentimos: '500000',
    };
    problema(
      await escribir('seguros/siniestros', {
        ...s,
        fechaSiniestro: '2025-12-31',
      }),
      422,
      'RISK_DATE_INVALID',
    );
    const x = (await escribir('seguros/siniestros', s).expect(201)).body;
    problema(
      await escribir('seguros/siniestros', s),
      409,
      'INSURANCE_CLAIM_DUPLICATED',
    );
    const seguir = (d: object, version: number) =>
      escribir(`seguros/siniestros/${x.id}/seguimiento`, d, { version });
    await seguir({ estado: 'en_tramite', nota: 'Perito' }, 1).expect(201);
    expect(
      (await seguir({ estado: 'en_tramite', nota: 'Informe' }, 2).expect(201))
        .body,
    ).toMatchObject({
      estado: 'en_tramite',
      ultimaNota: 'Informe',
      version: 3,
    });
    const cierre = { estado: 'cerrado', nota: 'Pagado' };
    problema(
      await seguir({ ...cierre, indemnizacionCentimos: '500001' }, 3),
      422,
      'RISK_INVALID',
    );
    await expect(
      getDb().execute(
        sql`update insurance_claims set status = 'abierto', version = version + 1 where id = ${x.id}`,
      ),
    ).rejects.toThrow();
    await seguir({ ...cierre, indemnizacionCentimos: '200000' }, 3).expect(201);
    expect((await seguir({ estado: 'en_tramite', nota: 'x' }, 4)).status).toBe(
      409,
    );
    // 365 € de prima: el 30 de junio quedan 184 días.
    const [p] = (await leer('seguros?fecha=2026-06-30').expect(200)).body
      .polizas;
    expect(p).toMatchObject({
      enVigor: true,
      primaCentimos: '36500',
      primaPendienteCentimos: '18400',
      siniestros: [{ indemnizacionCentimos: '200000', estado: 'cerrado' }],
    });
  });

  it('continuidad e informe trimestral inmutable', async () => {
    const d = {
      tipo: 'sistema',
      nombre: 'ERP',
      criticidad: 5,
      plan: 'Restaurar la copia de seguridad',
      responsableId: sub(gerente),
      fechaRevision: dia(90),
    };
    const x = (await escribir('continuidad', d).expect(201)).body;
    problema(
      await escribir('continuidad', d),
      409,
      'BUSINESS_DEPENDENCY_DUPLICATED',
    );
    const { tipo: _t, nombre: _n, ...cambio } = d;
    expect(
      (
        await escribir(
          `continuidad/${x.id}`,
          { ...cambio, criticidad: 4 },
          { metodo: 'put', version: 1 },
        ).expect(200)
      ).body,
    ).toMatchObject({ criticidad: 4, version: 2 });

    const r = (await riesgo().expect(201)).body;
    await escribir(`riesgos/${r.id}/materializaciones`, {
      fecha: HOY,
      impactoCentimos: '12345',
      descripcion: 'Ocurrió (sintético)',
    }).expect(201);
    const cuerpo = {
      ejercicio: Number(HOY.slice(0, 4)),
      trimestre: Math.ceil(Number(HOY.slice(5, 7)) / 3),
    };
    expect((await escribir('riesgos/informes', cuerpo)).status).toBe(403);
    problema(
      await escribir(
        'riesgos/informes',
        { ...cuerpo, ejercicio: cuerpo.ejercicio + 1 },
        { token: gerente },
      ),
      422,
      'RISK_DATE_INVALID',
    );
    const i = (
      await escribir('riesgos/informes', cuerpo, { token: gerente }).expect(201)
    ).body;
    await riesgo().expect(201);
    const dos = (
      await escribir('riesgos/informes', cuerpo, { token: gerente }).expect(201)
    ).body;
    expect([i.edicion, dos.edicion]).toEqual([1, 2]);
    const uno = (await leer(`riesgos/informes/${i.id}`, lector).expect(200))
      .body;
    expect(uno.integro).toBe(true);
    expect(uno.datos.riesgos).toHaveLength(1);
    expect(uno.datos.resumen).toMatchObject({
      abiertos: 1,
      sinEvaluar: 1,
      impactoMaterializadoCentimos: '12345',
    });
    expect(uno.datos.dependencias).toHaveLength(1);
    expect(
      (await leer('riesgos/informes').expect(200)).body.informes,
    ).toHaveLength(2);
  });

  it('permisos: lector, jefe de obra y otra empresa', async () => {
    const obra = await createProject(app, admin);
    const ajena = await createProject(app, admin);
    const jefe = (await createObraUser(app, admin, [obra.id])).tokens
      .accessToken;
    const deObra = (id: string) => ({
      ambito: 'obra',
      obraId: id,
      categoria: 'obra',
    });
    const mio = (await riesgo(deObra(obra.id)).expect(201)).body;
    const suyo = (await riesgo(deObra(ajena.id)).expect(201)).body;
    const general = (await riesgo().expect(201)).body;

    problema(await riesgo({}, { token: lector }), 403, 'READ_ONLY_PROFILE');
    expect((await riesgo({}, { token: jefe })).status).toBe(403);
    expect(
      (await leer('riesgos', jefe).expect(200)).body.riesgos.map(
        (r: { id: string }) => r.id,
      ),
    ).toEqual([mio.id]);
    const suceso = {
      fecha: HOY,
      impactoCentimos: '0',
      descripcion: 'Aviso de obra',
    };
    await escribir(`riesgos/${mio.id}/materializaciones`, suceso, {
      token: jefe,
    }).expect(201);
    for (const id of [suyo.id, general.id]) {
      problema(await leer(`riesgos/${id}`, jefe), 404, 'RISK_NOT_FOUND');
      problema(
        await escribir(`riesgos/${id}/materializaciones`, suceso, {
          token: jefe,
        }),
        404,
        'RISK_NOT_FOUND',
      );
    }
    await leer(`obras/${obra.id}/seguros`, jefe).expect(200);
    problema(
      await leer(`obras/${ajena.id}/seguros`, jefe),
      404,
      'PROJECT_NOT_FOUND',
    );
    await leer('riesgos/alertas', jefe).expect(200);
    for (const u of ['seguros', 'controles', 'continuidad', 'riesgos/informes'])
      expect((await leer(u, jefe)).status).toBe(403);

    // Otra empresa: ni obra ni responsable ni riesgo ajenos.
    const otra = await crearEmpresa('Empresa B 72');
    const [u] =
      await filas(sql`insert into users (company_id, email, password_hash, full_name, role)
      values (${otra}, 'b72@example.test', 'x', 'B', 'gerente') returning id`);
    problema(await riesgo({ responsableId: u!.id }), 422, 'RISK_OWNER_INVALID');
    const [rb] =
      await filas(sql`insert into risks (company_id, created_by, code, title, description, scope, category, owner_id)
      values (${otra}, ${u!.id}, 'B-1', 'B', 'B', 'empresa', 'legal', ${u!.id}) returning id`);
    problema(await leer(`riesgos/${rb!.id}`), 404, 'RISK_NOT_FOUND');
    problema(
      await escribir(`riesgos/${rb!.id}/evaluaciones`, {
        fecha: HOY,
        probabilidad: 1,
        impacto: 1,
        justificacion: 'x',
      }),
      404,
      'RISK_NOT_FOUND',
    );
    expect((await leer('riesgos')).body.riesgos).toHaveLength(3);
  });

  it('idempotencia, concurrencia y triggers', async () => {
    const cuerpo = {
      codigo: 'IDEM',
      ambito: 'empresa',
      categoria: 'legal',
      titulo: 'T',
      descripcion: 'D',
      responsableId: sub(gerente),
    };
    const clave = randomUUID();
    const a = await escribir('riesgos', cuerpo, { clave }).expect(201);
    expect((await escribir('riesgos', cuerpo, { clave })).body).toEqual(a.body);
    problema(
      await escribir('riesgos', { ...cuerpo, titulo: 'Otro' }, { clave }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    problema(await escribir('riesgos', cuerpo), 409, 'RISK_CODE_TAKEN');
    problema(
      await authed(app, administracion).post('/riesgos').send(cuerpo),
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
    const id = a.body.id as string;
    const cambio = {
      titulo: 'Nuevo',
      descripcion: 'D',
      responsableId: sub(gerente),
      seguros: ['decenal'],
    };
    const rs = await Promise.all(
      [1, 2].map(() =>
        escribir(`riesgos/${id}`, cambio, { metodo: 'put', version: 1 }),
      ),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);

    const evaluacion = {
      fecha: HOY,
      probabilidad: 1,
      impacto: 2,
      justificacion: 'x',
    };
    const es = await Promise.all(
      [1, 2].map(() => escribir(`riesgos/${id}/evaluaciones`, evaluacion)),
    );
    expect(es.map((e) => e.body.secuencia).sort()).toEqual([1, 2]);

    const rechaza = async (q: ReturnType<typeof sql>) => {
      const e = await getDb()
        .execute(q)
        .then(
          () => null,
          (x: { cause?: { code?: string }; code?: string }) =>
            x.cause?.code ?? x.code,
        );
      expect(e).toBe('23001');
    };
    await rechaza(sql`delete from risks where id = ${id}`);
    await rechaza(
      sql`update risks set code = 'Z', version = version + 1 where id = ${id}`,
    );
    await rechaza(sql`update risks set title = 'Z' where id = ${id}`);
    await rechaza(
      sql`update risk_assessments set residual = 1 where risk_id = ${id}`,
    );
    await rechaza(sql`delete from risk_assessments where risk_id = ${id}`);
  });
});
