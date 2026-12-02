import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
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

/**
 * Fase 22:
 *  1. El coste imputado solo recoge partes APROBADOS; lo pendiente se expone
 *     aparte. Los partes de maquinaria son coherentes con el maestro de
 *     equipos (tarifa interna TCO, baja, asignación a obra y propiedad).
 *  2. Rectificación total de una factura con retención liberada (parcial)
 *     sin errores de clave foránea; la liberación ya no se puede deshacer.
 *  3. Umbrales P2P por empresa (solicitudes y hojas de servicio) y hojas de
 *     servicio en la trazabilidad pedido-recepción-factura.
 */
describe('Fase 22: costes aprobados, rectificación con retenciones y umbrales P2P (integración)', () => {
  let app: INestApplication;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    await seedCompany();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    token = (await registerUser(app)).accessToken;
  });

  const api = () => authed(app, token);
  const u = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  /* ───────────── 1. partes aprobados y coherencia con equipos ───────────── */

  it('coste imputado: solo partes aprobados; pendientes expuestos sin sumar', async () => {
    const obra = await createProject(app, token);
    const pp = (
      await api()
        .post('/partes-diarios/personal')
        .send({
          projectId: obra.id,
          workerName: 'Ana Ruiz',
          workDate: '2026-11-10',
          ordinaryHours: 8,
          overtimeHours: 0,
          ordinaryRate: 25,
          overtimeRate: 0,
        })
        .expect(201)
    ).body; // 200
    const pm = (
      await api()
        .post('/partes-diarios/maquinaria')
        .set('Idempotency-Key', randomUUID())
        .send({
          projectId: obra.id,
          machineName: 'Dumper',
          ownership: 'alquilada',
          workDate: '2026-11-10',
          hoursUsed: 5,
          hourlyRate: 30,
        })
        .expect(201)
    ).body; // 150
    expect(pp.estadoAprobacion).toBe('pendiente');
    expect(pm.estadoAprobacion).toBe('pendiente');

    const cc0 = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    expect(cc0.ac).toBe(0);
    expect(cc0.acBreakdown).toMatchObject({
      partesPersonal: 0,
      partesMaquinaria: 0,
    });
    expect(cc0.partesPendientes).toEqual({
      partesPersonal: 200,
      partesMaquinaria: 150,
      total: 350,
      numPartesPersonal: 1,
      numPartesMaquinaria: 1,
    });
    const eco0 = (await api().get(`/projects/${obra.id}/economics`).expect(200))
      .body;
    expect(eco0.partesPendientes.total).toBe(350);

    // Se aprueba el de personal: pasa a coste; el de maquinaria sigue aparte.
    await api()
      .post(`/partes-diarios/personal/${pp.id}/aprobar`)
      .set('If-Match', `"${pp.version}"`)
      .expect(201);
    const cc1 = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    expect(cc1.ac).toBe(200);
    expect(cc1.acBreakdown.partesPersonal).toBe(200);
    expect(cc1.partesPendientes).toMatchObject({
      partesPersonal: 0,
      partesMaquinaria: 150,
      total: 150,
    });
    const aprobado = (
      await api()
        .post(`/partes-diarios/maquinaria/${pm.id}/aprobar`)
        .set('If-Match', `"${pm.version}"`)
        .expect(201)
    ).body;
    expect(aprobado.estadoAprobacion).toBe('aprobado');
    const cc2 = (
      await api().get(`/projects/${obra.id}/cost-control`).expect(200)
    ).body;
    expect(cc2.ac).toBe(350);
    expect(cc2.partesPendientes.total).toBe(0);
  });

  it('parte de maquinaria: tarifa interna del equipo, baja, otra obra y propiedad', async () => {
    const obra = await createProject(app, token);
    const otra = await createProject(app, token);
    const grua = (
      await api().post('/equipos').send({ nombre: 'Grúa GT-22' }).expect(201)
    ).body;
    const parte = (body: Record<string, unknown>) =>
      api()
        .post('/partes-diarios/maquinaria')
        .send({
          projectId: obra.id,
          machineName: 'Grúa GT-22',
          equipoId: grua.id,
          workDate: '2026-11-10',
          hoursUsed: 4,
          ...body,
        });

    // Sin tarifa manual ni tarifa interna: 422.
    const sinTarifa = await parte({});
    expect(sinTarifa.status).toBe(422);
    expect(sinTarifa.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(sinTarifa.body.errorCode).toBe('PARTE_MAQUINARIA_TARIFA_REQUERIDA');

    // Tarifa interna (TCO) desde el 1 de noviembre.
    const ficha = (await api().get(`/eam/equipos/${grua.id}`).expect(200)).body;
    await api()
      .post(`/eam/equipos/${grua.id}/tarifa`)
      .set('If-Match', `"${ficha.version}"`)
      .set('Idempotency-Key', `tar-${u()}`)
      .send({ tarifaHora: 57.5, desde: '2026-11-01', motivo: 'TCO octubre' })
      .expect(200);
    const conTco = (await parte({}).expect(201)).body;
    expect(conTco).toMatchObject({
      hourlyRate: 57.5,
      totalCost: 230,
      ownership: 'propia',
    });
    // Antes de la vigencia de la tarifa interna, sigue siendo obligatoria.
    expect((await parte({ workDate: '2026-10-20' })).body.errorCode).toBe(
      'PARTE_MAQUINARIA_TARIFA_REQUERIDA',
    );
    // La tarifa manual manda sobre la interna.
    expect((await parte({ hourlyRate: 40 }).expect(201)).body.hourlyRate).toBe(
      40,
    );
    // Propiedad distinta de la del maestro: 422.
    const prop = await parte({ ownership: 'alquilada' });
    expect(prop.status).toBe(422);
    expect(prop.body.errorCode).toBe('PARTE_MAQUINARIA_PROPIEDAD_INCOHERENTE');

    // Asignado a otra obra ese día: 409; dentro de su obra, admitido.
    await api()
      .post(`/eam/equipos/${grua.id}/asignaciones`)
      .set('Idempotency-Key', `as-${u()}`)
      .send({ projectId: otra.id, desde: '2026-11-15', hasta: '2026-11-20' })
      .expect(201);
    const enOtra = await parte({ workDate: '2026-11-16' });
    expect(enOtra.status).toBe(409);
    expect(enOtra.body.errorCode).toBe('PARTE_MAQUINARIA_EQUIPO_EN_OTRA_OBRA');
    await api()
      .post('/partes-diarios/maquinaria')
      .send({
        projectId: otra.id,
        machineName: 'Grúa GT-22',
        equipoId: grua.id,
        workDate: '2026-11-16',
        hoursUsed: 2,
      })
      .expect(201);

    // Equipo de baja: no admite partes posteriores a la baja.
    const vieja = (
      await api()
        .post('/equipos')
        .send({
          nombre: 'Retro antigua',
          estado: 'baja',
          fechaBaja: '2026-10-31',
        })
        .expect(201)
    ).body;
    const baja = await api().post('/partes-diarios/maquinaria').send({
      projectId: obra.id,
      machineName: 'Retro antigua',
      equipoId: vieja.id,
      workDate: '2026-11-10',
      hoursUsed: 3,
      hourlyRate: 20,
    });
    expect(baja.status).toBe(422);
    expect(baja.body.errorCode).toBe('PARTE_MAQUINARIA_EQUIPO_BAJA');

    // Auditoría: el alta registra el origen de la tarifa.
    const audit = (
      await api()
        .get(`/audit?entityType=parte_maquinaria&entityId=${conTco.id}`)
        .expect(200)
    ).body as { action: string; meta?: Record<string, unknown> | null }[];
    const alta = audit.find((a) => a.action === 'create');
    expect(alta).toBeDefined();
    if (alta?.meta) expect(alta.meta.origenTarifa).toBe('tarifa_interna');
  });

  it('multitenancy por obra: el jefe no registra partes en obras ajenas', async () => {
    const propia = await createProject(app, token);
    const ajena = await createProject(app, token);
    const jefe = await createObraUser(app, token, [propia.id]);
    const jefeApi = () => authed(app, jefe.tokens.accessToken);
    const cuerpo = (projectId: string) => ({
      projectId,
      machineName: 'Dumper',
      workDate: '2026-11-10',
      hoursUsed: 1,
      hourlyRate: 10,
    });
    await jefeApi()
      .post('/partes-diarios/maquinaria')
      .send(cuerpo(propia.id))
      .expect(201);
    const fuera = await jefeApi()
      .post('/partes-diarios/maquinaria')
      .send(cuerpo(ajena.id));
    expect([403, 404]).toContain(fuera.status);
    expect(fuera.headers['content-type']).toContain('application/problem+json');
  });

  /* ───────────── 2. rectificación total con retención liberada ───────────── */

  it('rectificación total con retención liberada en parte: sin FK, cierra vencimientos y bloquea deshacer', async () => {
    const obra = await createProject(app, token);
    const cli = await createContact(app, token, {
      kind: 'cliente',
      legalName: 'Promotora Norte SA',
    });
    const fv = (
      await api()
        .post('/invoices')
        .send({
          kind: 'venta',
          contactId: cli.id,
          invoiceNumber: `FV-${u()}`,
          issueDate: '2026-11-02',
          dueDate: '2026-12-02',
          retentionPct: 5,
          retentionReleaseDate: '2027-06-30',
          lines: [
            {
              description: 'Certificación',
              baseAmount: 1000,
              vatPct: 21,
              projectId: obra.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await api().post(`/invoices/${fv.id}/aprobar`).expect(201);
    const ret = (
      await api()
        .get(`/project-system/obras/${obra.id}/retenciones`)
        .expect(200)
    ).body;
    const rCobro = ret.retenciones.find(
      (r: { lado: string }) => r.lado === 'cobro',
    );
    expect(rCobro.pendiente).toBe(50);

    // Liberación parcial por hito (20 de 50): divide el vencimiento.
    const lib = (
      await api()
        .post(`/project-system/obras/${obra.id}/liberaciones`)
        .set('Idempotency-Key', `lib-${u()}`)
        .send({
          tipo: 'hito',
          fecha: '2026-11-25',
          vencimientoIds: [rCobro.vencimientoId],
          importes: [{ vencimientoId: rCobro.vencimientoId, importe: 20 }],
          motivo: 'Recepción parcial',
        })
        .expect(201)
    ).body;
    const separado = lib.lineas[0].vencimientoId as string;
    expect(separado).not.toBe(rCobro.vencimientoId);

    // Rectificación total: antes fallaba por la FK de las líneas de liberación.
    const rect = (
      await api()
        .post(`/invoices/${fv.id}/rectificar`)
        .send({
          clase: 'total',
          rectificationMotive: 'R4',
          rectificationType: 'S',
          facturaeReasonCode: '16',
          issueDate: '2026-11-26',
          motivo: 'Cliente equivocado',
        })
        .expect(201)
    ).body;
    await api().post(`/invoices/${rect.id}/aprobar`).expect(201);
    expect(
      (await api().get(`/invoices/${fv.id}`).expect(200)).body.status,
    ).toBe('rectificada');

    // Los vencimientos referenciados se cierran por lo liquidado (0): sin
    // saldo vivo y conservando la traza de la liberación.
    for (const id of [rCobro.vencimientoId, separado]) {
      const m = (await api().get(`/treasury/milestones/${id}`).expect(200))
        .body;
      expect(m).toMatchObject({ status: 'pagado', pendingAmount: 0 });
    }
    // El ordinario (sin referencias) se borró.
    const vivos = (
      (await api().get('/treasury/milestones').expect(200)).body as {
        invoiceId: string;
        status: string;
      }[]
    ).filter((m) => m.invoiceId === fv.id && m.status === 'previsto');
    expect(vivos).toHaveLength(0);

    // Deshacer la liberación de una factura rectificada: 409 RFC 7807.
    const deshacer = await api()
      .post(`/project-system/liberaciones/${lib.id}/anular`)
      .set('If-Match', `"${lib.version}"`)
      .send({ motivo: 'Intento de deshacer' });
    expect(deshacer.status).toBe(409);
    expect(deshacer.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(deshacer.body.errorCode).toBe('PS_RELEASE_INVOICE_RECTIFIED');

    // Auditoría con antes/después de los vencimientos cerrados.
    const audit = (
      await api().get(`/audit?entityType=invoice&entityId=${fv.id}`).expect(200)
    ).body as {
      oldData: { vencimientos?: { id: string }[] } | null;
      newData: { vencimientos?: { id: string; status: string }[] } | null;
    }[];
    const cierre = audit.find((a) => a.newData?.vencimientos !== undefined);
    expect(cierre).toBeDefined();
    expect(cierre!.newData!.vencimientos!.map((v) => v.id).sort()).toEqual(
      [rCobro.vencimientoId, separado].sort(),
    );
    expect(cierre!.oldData!.vencimientos).toHaveLength(2);
  });

  /* ───────────── 3. umbrales P2P y trazabilidad de servicios ───────────── */

  async function solicitud(projectId: string, precio: number) {
    return (
      await api()
        .post('/compras/solicitudes')
        .set('Idempotency-Key', `sc-${u()}`)
        .send({
          projectId,
          titulo: 'Material de obra',
          enviar: true,
          lineas: [
            {
              tipo: 'servicio',
              descripcion: 'Servicio',
              cantidad: 1,
              precioEstimado: precio,
            },
          ],
        })
        .expect(201)
    ).body;
  }

  it('umbral de solicitud de compra: sin reglas no cambia; con regla exige aprobación', async () => {
    const obra = await createProject(app, token);
    const gerente = await createUserWithRole(app, token, 'gerente');
    const ger = () => authed(app, gerente.accessToken);

    // Sin reglas: se aprueba directamente.
    const libre = await solicitud(obra.id, 5000);
    await ger()
      .post(`/compras/solicitudes/${libre.id}/aprobar`)
      .set('If-Match', `"${libre.version}"`)
      .expect(200);

    await api()
      .post('/aprobaciones/reglas')
      .send({
        nombre: 'Solicitudes grandes',
        operacion: 'solicitud_compra',
        importeMinimo: 1000,
        rolRequerido: 'gerente',
      })
      .expect(201);

    // Por debajo del umbral: sin cambios.
    const pequena = await solicitud(obra.id, 300);
    await ger()
      .post(`/compras/solicitudes/${pequena.id}/aprobar`)
      .set('If-Match', `"${pequena.version}"`)
      .expect(200);

    // Por encima: queda pendiente de la aprobación por umbral.
    const grande = await solicitud(obra.id, 1500);
    const bloqueada = await ger()
      .post(`/compras/solicitudes/${grande.id}/aprobar`)
      .set('If-Match', `"${grande.version}"`);
    expect(bloqueada.status).toBe(409);
    expect(bloqueada.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(bloqueada.body.errorCode).toBe('APPROVAL_PENDING');
    const sol = (
      (
        await ger()
          .get('/aprobaciones/solicitudes?operacion=solicitud_compra')
          .expect(200)
      ).body as {
        id: string;
        entidadId: string;
        importe: number;
        version: number;
      }[]
    ).find((s) => s.entidadId === grande.id)!;
    expect(sol.importe).toBe(1500);
    await ger()
      .post(`/aprobaciones/solicitudes/${sol.id}/aprobar`)
      .set('If-Match', `"${sol.version}"`)
      .send({})
      .expect(200);
    const ap = (
      await ger()
        .post(`/compras/solicitudes/${grande.id}/aprobar`)
        .set('If-Match', `"${grande.version}"`)
        .expect(200)
    ).body;
    expect(ap.estado).toBe('aprobada');
  });

  it('umbral de hoja de servicio y trazabilidad: lo pendiente se informa, lo aceptado se provisiona', async () => {
    const obra = await createProject(app, token);
    const prov = await createContact(app, token, {
      kind: 'proveedor',
      legalName: 'Topografía Levante SL',
    });
    const po = (
      await api()
        .post('/compras/pedidos')
        .set('Idempotency-Key', `po-${u()}`)
        .send({
          projectId: obra.id,
          contactId: prov.id,
          fecha: '2026-11-02',
          descripcion: 'Topografía',
          lineas: [
            {
              tipo: 'servicio',
              descripcion: 'Topografía (horas)',
              unidad: 'h',
              cantidad: 10,
              precioUnitario: 100,
              exigeConformidad: true,
            },
          ],
        })
        .expect(201)
    ).body;
    await api()
      .post('/aprobaciones/reglas')
      .send({
        nombre: 'Conformidades grandes',
        operacion: 'hoja_servicio',
        importeMinimo: 500,
        rolRequerido: 'gerente',
      })
      .expect(201);
    const ses = (
      await api()
        .post(`/compras/pedidos/${po.id}/hojas-servicio`)
        .set('Idempotency-Key', `ses-${u()}`)
        .send({
          fecha: '2026-11-10',
          lineas: [{ lineaId: po.lineas[0].id, cantidad: 6 }],
        })
        .expect(201)
    ).body;

    const fila = async () =>
      (
        await api()
          .get(`/purchase-orders/trazabilidad?projectId=${obra.id}`)
          .expect(200)
      ).body as {
        rows: Record<string, unknown>[];
        totalServicePending: number;
        totalServiceAccepted: number;
      };
    const t0 = await fila();
    expect(t0.rows[0]).toMatchObject({
      serviceAcceptedAmount: 0,
      servicePendingAmount: 600,
      deliveredAmount: 0,
      accrualAmount: 0,
    });
    expect(t0.totalServicePending).toBe(600);

    const gerente = await createUserWithRole(app, token, 'gerente');
    const ger = () => authed(app, gerente.accessToken);
    const pendiente = await ger()
      .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
      .set('If-Match', `"${ses.version}"`);
    expect(pendiente.status).toBe(409);
    expect(pendiente.body.errorCode).toBe('APPROVAL_PENDING');

    const sol = (
      (
        await ger()
          .get('/aprobaciones/solicitudes?operacion=hoja_servicio')
          .expect(200)
      ).body as { id: string; entidadId: string; version: number }[]
    ).find((s) => s.entidadId === ses.id)!;
    await ger()
      .post(`/aprobaciones/solicitudes/${sol.id}/aprobar`)
      .set('If-Match', `"${sol.version}"`)
      .send({})
      .expect(200);
    await ger()
      .post(`/compras/hojas-servicio/${ses.id}/aceptar`)
      .set('If-Match', `"${ses.version}"`)
      .set('Idempotency-Key', `acc-${u()}`)
      .expect(200);

    const t1 = await fila();
    expect(t1.rows[0]).toMatchObject({
      hasDeliveryNote: true,
      serviceAcceptedAmount: 600,
      servicePendingAmount: 0,
      deliveredAmount: 600,
      accrualAmount: 600,
    });
    expect(t1.totalServiceAccepted).toBe(600);
    expect(t1.totalServicePending).toBe(0);
  });
});
