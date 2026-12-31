import type { INestApplication } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import {
  auditLog,
  certificacionesSubcontrata,
  companies,
  contratosSubcontrata,
  getDb,
  proveedores,
  users,
} from '@erp/db';
import {
  addDays,
  centsToNumeric,
  daysBetween,
  finPeriodoLiquidacion,
  flujosInteresesPolizas,
  periodoLiquidacionPactado,
  hoyMadrid,
  type CockpitCierreDto,
  type LiquidezDto,
  type PeriodoLiquidacionPactado,
  type PropuestaDevengoInteresesDto,
  type UserRole,
} from '@erp/shared';
import { signJwt } from '../../src/auth/jwt';
import {
  activateBudget,
  addBudgetItem,
  authed,
  createBudget,
  createObraUser,
  createProject,
  createTestApp,
  createUserWithRole,
  registerUser,
} from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TEST_JWT_SECRET } from './test-db';

function problema(r: Response, codigo: string, status: number) {
  expect(r.status).toBe(status);
  expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(r.headers['x-request-id']).toBeTruthy();
  expect(r.body).toMatchObject({ errorCode: codigo, status });
}

function mesMas(hoy: string, n: number) {
  const total = Number(hoy.slice(0, 4)) * 12 + Number(hoy.slice(5, 7)) - 1 + n;
  return { ejercicio: Math.floor(total / 12), mes: (total % 12) + 1 };
}
const dia1 = (p: { ejercicio: number; mes: number }) =>
  `${p.ejercicio}-${String(p.mes).padStart(2, '0')}-01`;
const euros = (c: bigint) => Number(centsToNumeric(c));

describe('Opción 3 · Fase 39 · Periodicidad de liquidación por póliza y checklist con complementaria y CO-PA', () => {
  let app: INestApplication;
  let admin: string;
  let gerente: string;
  let administracion: string;
  let lector: string;
  let obraUser: string;
  let otro: string;
  let empresaId: string;
  let obraA: string;
  const hoy = hoyMadrid();
  const pm = mesMas(hoy, -1);
  const pm2 = mesMas(hoy, -2);
  const inicioT = dia1(mesMas(hoy, -7));
  const u = () => randomUUID().slice(0, 8);
  const api = (token = admin) => authed(app, token);
  const cockpit = async (
    p: { ejercicio: number; mes: number },
    token = admin,
  ) =>
    (await api(token).get(`/cierre/${p.ejercicio}/${p.mes}`).expect(200))
      .body as CockpitCierreDto;
  const tarea = (c: CockpitCierreDto, codigo: string) =>
    c.tareas.find((t) => t.codigo === codigo)!;
  const alta = (token: string, body: Record<string, unknown>) =>
    api(token)
      .post('/tesoreria/polizas')
      .set('Idempotency-Key', randomUUID())
      .send({
        entidad: 'Banco Uno',
        limite: 100000,
        dispuesto: 36000,
        vencimiento: addDays(hoy, 800),
        tipoInteresPct: 3.6,
        ...body,
      });

  async function intruso() {
    const otra = randomUUID();
    await getDb().insert(companies).values({
      id: otra,
      name: 'Fase 39 · Otra',
      taxId: otra,
      createdByCompanyId: otra,
    });
    const ajeno = randomUUID();
    const role: UserRole = 'admin';
    await getDb()
      .insert(users)
      .values({
        id: ajeno,
        companyId: otra,
        email: `${ajeno}@prueba.invalid`,
        fullName: 'Fase 39',
        passwordHash: 'fixture',
        role,
      });
    const iat = Math.floor(Date.now() / 1000);
    return signJwt(
      {
        sub: ajeno,
        companyId: otra,
        role,
        email: `${ajeno}@prueba.invalid`,
        iat,
        exp: iat + 3600,
      },
      TEST_JWT_SECRET,
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
    await resetTestDb();
    admin = (await registerUser(app)).accessToken;
    gerente = (await createUserWithRole(app, admin, 'gerente')).accessToken;
    administracion = (await createUserWithRole(app, admin, 'administracion'))
      .accessToken;
    lector = (await createUserWithRole(app, admin, 'lector')).accessToken;
    obraA = (await createProject(app, admin)).id;
    obraUser = (await createObraUser(app, admin, [obraA])).tokens.accessToken;
    otro = await intruso();
    const [me] = await getDb()
      .select({ c: users.companyId })
      .from(users)
      .limit(1);
    empresaId = me.c;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('(a) alta y edición de la periodicidad: contrato, If-Match, roles, auditoría y aislamiento', async () => {
    problema(
      await alta(administracion, {
        referencia: 'POL-X',
        inicio: inicioT,
        periodicidadIntereses: 'quincenal',
      }),
      'VALIDATION_ERROR',
      400,
    );
    problema(
      await alta(lector, { referencia: 'POL-X', inicio: inicioT }),
      'READ_ONLY_PROFILE',
      403,
    );
    const mensual = (
      await alta(administracion, {
        referencia: 'POL-M',
        inicio: inicioT,
      }).expect(201)
    ).body;
    expect(mensual).toMatchObject({
      periodicidadIntereses: 'mensual',
      version: 1,
    });

    const ruta = `/tesoreria/polizas/${mensual.id}`;
    // Edición: If-Match obligatorio, entero positivo y vigente.
    expect(
      (await api().patch(ruta).send({ periodicidadIntereses: 'semestral' }))
        .status,
    ).toBe(428);
    expect(
      (
        await api()
          .patch(ruta)
          .set('If-Match', '"0"')
          .send({ periodicidadIntereses: 'semestral' })
      ).status,
    ).toBe(400);
    expect(
      (
        await api()
          .patch(ruta)
          .set('If-Match', '"7"')
          .send({ periodicidadIntereses: 'semestral' })
      ).body,
    ).toMatchObject({ errorCode: 'VERSION_CONFLICT' });
    // Otra empresa: la póliza no existe para ella.
    expect(
      (
        await api(otro)
          .patch(ruta)
          .set('If-Match', '"1"')
          .send({ periodicidadIntereses: 'semestral' })
      ).status,
    ).toBe(404);
    const editada = (
      await api(administracion)
        .patch(ruta)
        .set('If-Match', '"1"')
        .send({ periodicidadIntereses: 'semestral' })
        .expect(200)
    ).body;
    expect(editada).toMatchObject({
      periodicidadIntereses: 'semestral',
      version: 2,
    });
    const [aud] = await getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, 'credit_line'),
          eq(auditLog.entityId, mensual.id),
          eq(auditLog.action, 'update'),
        ),
      )
      .orderBy(desc(auditLog.sequenceNumber))
      .limit(1);
    expect(aud.oldData).toMatchObject({
      interestSettlementFrequency: 'mensual',
    });
    expect(aud.newData).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          campo: 'interestSettlementFrequency',
          antes: 'mensual',
          despues: 'semestral',
        }),
      ]),
    );
    const lista = (await api(lector).get('/tesoreria/polizas').expect(200))
      .body as { id: string; periodicidadIntereses: string }[];
    expect(lista.find((l) => l.id === mensual.id)?.periodicidadIntereses).toBe(
      'semestral',
    );
    expect(
      (
        (await api(otro).get('/tesoreria/polizas').expect(200))
          .body as unknown[]
      ).length,
    ).toBe(0);
  });

  it('(b) liquidación del periodo pactado trimestral: periodos encadenados, importe y periodo abierto', async () => {
    const pol = (
      await alta(administracion, {
        referencia: 'POL-T',
        inicio: inicioT,
        periodicidadIntereses: 'trimestral',
      }).expect(201)
    ).body as { id: string; version: number; vencimiento: string };
    const mov = (version: number, body: Record<string, unknown>) =>
      api(administracion)
        .post(`/tesoreria/polizas/${pol.id}/movimientos`)
        .set('Idempotency-Key', randomUUID())
        .set('If-Match', `"${version}"`)
        .send({ tipo: 'intereses', fecha: hoy, ...body });

    // Contrato: el periodo pactado excluye las fechas y solo vale en intereses.
    expect(
      (
        await mov(pol.version, {
          periodoPactado: true,
          periodoDesde: inicioT,
          periodoHasta: addDays(inicioT, 10),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await mov(pol.version, {
          tipo: 'comision',
          importe: 5,
          periodoPactado: true,
        })
      ).status,
    ).toBe(400);

    let version = pol.version;
    let liquidadoHasta: string | null = null;
    let liquidados = 0;
    for (;;) {
      const esperado: PeriodoLiquidacionPactado = periodoLiquidacionPactado({
        inicio: inicioT,
        vencimiento: pol.vencimiento,
        liquidadoHasta,
        periodicidad: 'trimestral',
      })!;
      expect(esperado.fechaLiquidacion).toBe(
        finPeriodoLiquidacion(esperado.desde, 'trimestral'),
      );
      if (esperado.fechaLiquidacion > hoy) {
        // El trimestre en curso aún no ha terminado: 422 con el periodo.
        problema(
          await mov(version, { periodoPactado: true }),
          'CREDIT_INTEREST_PERIOD_OPEN',
          422,
        );
        break;
      }
      const r = await mov(version, { periodoPactado: true }).expect(201);
      const dias = daysBetween(esperado.desde, esperado.hasta);
      expect(r.body.movimiento).toMatchObject({
        tipo: 'intereses',
        periodoDesde: esperado.desde,
        periodoHasta: esperado.hasta,
      });
      // 36.000 € al 3,6 % / 360 → 3,60 € por día.
      expect(Number(r.body.movimiento.importe)).toBe(euros(BigInt(360 * dias)));
      version = r.body.poliza.version;
      liquidadoHasta = esperado.hasta;
      liquidados++;
    }
    expect(liquidados).toBeGreaterThanOrEqual(1);

    // El devengo del mes anterior informa la liquidación prevista a fin de
    // trimestre y acumula desde la última liquidación.
    const prop = (
      await api(lector)
        .get(
          `/devengo-intereses-polizas/periodos/${pm.ejercicio}/${pm.mes}/propuesta`,
        )
        .expect(200)
    ).body as PropuestaDevengoInteresesDto;
    const linea = prop.lineas.find((l) => l.referencia === 'POL-T');
    if (liquidadoHasta! <= prop.fechaCorte) {
      expect(linea).toMatchObject({
        desde: liquidadoHasta,
        liquidacionPrevista: finPeriodoLiquidacion(
          liquidadoHasta!,
          'trimestral',
          pol.vencimiento,
        ),
      });
    } else {
      expect(linea).toBeUndefined();
    }
  });

  it('(c) previsión de liquidez: los intereses trimestrales salen a fin de trimestre', async () => {
    // En la otra empresa (sin más pólizas) para aislar el cálculo.
    const inicio = dia1(pm);
    const vencimiento = addDays(hoy, 800);
    await api(otro)
      .post('/tesoreria/polizas')
      .set('Idempotency-Key', randomUUID())
      .send({
        entidad: 'Banco Dos',
        referencia: 'POL-Q',
        limite: 100000,
        dispuesto: 36000,
        inicio,
        vencimiento,
        tipoInteresPct: 3.6,
        periodicidadIntereses: 'trimestral',
      })
      .expect(201);
    const hasta = addDays(hoy, 120);
    const poliza = {
      creditLineId: randomUUID(),
      referencia: 'POL-Q',
      entidad: 'Banco Dos',
      tipoInteres: '3.600',
      inicio,
      vencimiento,
      dispuestoActual: 3_600_000n,
      movimientos: [],
      liquidadoHasta: null,
    };
    const trimestral = flujosInteresesPolizas({
      desde: hoy,
      hasta,
      base: 360,
      polizas: [{ ...poliza, periodicidad: 'trimestral' }],
    });
    const mensual = flujosInteresesPolizas({
      desde: hoy,
      hasta,
      base: 360,
      polizas: [poliza],
    });
    expect(trimestral.total).toBeLessThanOrEqual(mensual.total);
    for (const f of trimestral.flujos)
      expect(f.fecha).toBe(finPeriodoLiquidacion(f.fecha, 'trimestral'));
    const d = (
      await api(otro).get('/tesoreria/liquidez?horizontes=7,120').expect(200)
    ).body as LiquidezDto;
    expect(
      d.horizontes[d.horizontes.length - 1].porCategoria.intereses_polizas
        .salidas,
    ).toBe(euros(trimestral.total));
  });

  it('(d) checklist: complementaria y CO-PA obligatorios, SoD, orden y excepción', async () => {
    problema(
      await api(obraUser).get(`/cierre/${pm.ejercicio}/${pm.mes}`),
      'PERMISSION_DENIED',
      403,
    );
    const c0 = await cockpit(pm, lector);
    expect(c0.tareas).toHaveLength(24);
    expect(tarea(c0, 'periodificacion_complementaria')).toMatchObject({
      tipo: 'automatica',
      obligatoria: true,
      admiteExcepcion: true,
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle:
          'Sin servicios de subcontrata devengados ni complementaria en curso',
      },
    });
    expect(tarea(c0, 'cierre_copa')).toMatchObject({
      satisfecha: true,
      automatico: { estado: 'ok', detalle: 'Sin obras con presupuesto activo' },
    });

    // Presupuesto activo en la obra A y certificación de subcontrata
    // aprobada sin factura (450 €) a día 1 del mes anterior.
    const b = await createBudget(app, admin, obraA);
    await addBudgetItem(app, admin, b.id, {
      code: '01.01',
      unitPrice: 60,
      quantity: 100,
    });
    await activateBudget(app, admin, b.id);
    const [prov] = await getDb()
      .insert(proveedores)
      .values({
        companyId: empresaId,
        razonSocial: `Subcontratas ${u()}`,
        cifNif: `B${u()}`,
      })
      .returning({ id: proveedores.id });
    const [contrato] = await getDb()
      .insert(contratosSubcontrata)
      .values({
        companyId: empresaId,
        proveedorId: prov.id,
        proyectoId: obraA,
        numeroContrato: `SUB-${u()}`,
        fechaInicio: dia1(pm),
        fechaFinPrevista: hoy,
        importeTotal: '1000.00',
        importeEjecutado: '450.00',
        status: 'activo',
      })
      .returning({ id: contratosSubcontrata.id });
    await getDb()
      .insert(certificacionesSubcontrata)
      .values({
        companyId: empresaId,
        contratoId: contrato.id,
        numero: 1,
        fecha: dia1(pm),
        periodoDesde: dia1(pm),
        periodoHasta: dia1(pm),
        importeOrigen: '450.00',
        importeAnterior: '0.00',
        importePeriodo: '450.00',
        retencionPct: '0.00',
        retencionImporte: '0.00',
        importeLiquido: '450.00',
        status: 'aprobada',
        aprobadaAt: new Date(),
      });

    const c1 = await cockpit(pm);
    expect(tarea(c1, 'periodificacion_complementaria')).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle:
          '1 servicio(s) de subcontrata devengado(s) sin facturar sin complementaria aprobada',
        incidencias: 1,
        importe: 450,
      },
    });
    expect(tarea(c1, 'cierre_copa')).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle: 'CO-PA del mes sin cerrar (1 obra(s) con presupuesto activo)',
        incidencias: 1,
      },
    });
    expect(c1.bloqueos).toEqual(
      expect.arrayContaining(['periodificacion_complementaria', 'cierre_copa']),
    );
    // El cierre atómico rechaza el mes con las tareas pendientes.
    const cerrar = await api(gerente)
      .post(`/cierre/${pm.ejercicio}/${pm.mes}/cerrar`)
      .set('Idempotency-Key', randomUUID());
    problema(cerrar, 'CLOSE_BLOCKED', 409);
    expect(cerrar.body.bloqueos).toEqual(
      expect.arrayContaining(['periodificacion_complementaria', 'cierre_copa']),
    );

    // Complementaria en borrador: sigue pendiente; aprobar exige otra persona
    // con rol de dirección (SoD).
    const rutaMes = `/cierre-mensual/${pm.ejercicio}/${pm.mes}`;
    const comp = (
      await api(administracion)
        .post(`${rutaMes}/complementaria`)
        .set('Idempotency-Key', randomUUID())
        .send({})
        .expect(201)
    ).body as { id: string };
    expect(
      tarea(await cockpit(pm), 'periodificacion_complementaria'),
    ).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle:
          'Periodificación complementaria en borrador sin aprobar (450.00 €)',
      },
    });
    problema(
      await api(administracion)
        .post(`/cierre-mensual/complementarias/${comp.id}/aprobar`)
        .set('If-Match', '"1"'),
      'PERMISSION_DENIED',
      403,
    );
    await api(gerente)
      .post(`/cierre-mensual/complementarias/${comp.id}/aprobar`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    expect(
      tarea(await cockpit(pm), 'periodificacion_complementaria'),
    ).toMatchObject({
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle: 'Periodificación complementaria aprobada (450.00 €)',
      },
    });

    // CO-PA congelado después de la complementaria → en orden.
    await api(administracion)
      .post('/control-presupuestario/copa/cierres')
      .set('Idempotency-Key', randomUUID())
      .send(pm)
      .expect(201);
    expect(tarea(await cockpit(pm), 'cierre_copa')).toMatchObject({
      satisfecha: true,
      automatico: {
        estado: 'ok',
        detalle: 'CO-PA del mes cerrado (1 obra(s))',
      },
    });

    // Otra empresa: sin obras ni servicios, ambos controles en orden.
    const cOtra = await cockpit(pm, otro);
    expect(tarea(cOtra, 'periodificacion_complementaria').satisfecha).toBe(
      true,
    );
    expect(tarea(cOtra, 'cierre_copa').satisfecha).toBe(true);
  });

  it('(e) CO-PA congelado antes de aprobar la complementaria: pendiente hasta firmar la excepción', async () => {
    await api(administracion)
      .post('/control-presupuestario/copa/cierres')
      .set('Idempotency-Key', randomUUID())
      .send(pm2)
      .expect(201);
    expect(tarea(await cockpit(pm2), 'cierre_copa').satisfecha).toBe(true);
    const comp = (
      await api(administracion)
        .post(`/cierre-mensual/${pm2.ejercicio}/${pm2.mes}/complementaria`)
        .set('Idempotency-Key', randomUUID())
        .send({
          produccion: [
            {
              projectId: obraA,
              capitulo: '01',
              ejecutadoOrigenCentimos: '100000',
            },
          ],
        })
        .expect(201)
    ).body as { id: string };
    await api(gerente)
      .post(`/cierre-mensual/complementarias/${comp.id}/aprobar`)
      .set('If-Match', '"1"')
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    const c = await cockpit(pm2);
    expect(tarea(c, 'cierre_copa')).toMatchObject({
      satisfecha: false,
      automatico: {
        estado: 'pendiente',
        detalle:
          'CO-PA congelado antes de aprobar la periodificación complementaria: no recoge su coste (requiere excepción)',
      },
    });
    expect(c.bloqueos).toContain('cierre_copa');
    const ruta = `/cierre/${pm2.ejercicio}/${pm2.mes}/tareas/cierre_copa`;
    problema(
      await api(lector).put(ruta).send({
        estado: 'completada',
        evidencia: 'CO-PA anterior a la complementaria',
      }),
      'READ_ONLY_PROFILE',
      403,
    );
    const firmada = (
      await api(gerente)
        .put(ruta)
        .send({
          estado: 'completada',
          evidencia:
            'Diferencia asumida: se corrige en el CO-PA del mes siguiente',
        })
        .expect(200)
    ).body as CockpitCierreDto;
    expect(tarea(firmada, 'cierre_copa')).toMatchObject({
      satisfecha: true,
      firma: { estado: 'completada' },
    });
    expect(firmada.bloqueos).not.toContain('cierre_copa');

    const integ = await api().get('/audit/verify-integrity').expect(200);
    expect(integ.body.integra).toBe(true);
  });
});
