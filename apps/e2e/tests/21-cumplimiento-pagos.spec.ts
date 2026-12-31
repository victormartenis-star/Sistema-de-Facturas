import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  hoyMadrid,
  type AuthTokensDto,
  type BloqueoCumplimientoDto,
  type EvaluacionCumplimientoPagoDto,
  type PropuestaPagoDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

const IBAN_EMPRESA = 'ES9121000418450200051332';
const IBAN_PROVEEDOR = 'ES7921000813610123456789';

test('semáforo PRL/CAE: bloquea los pagos con documentación caducada y los libera al regularizar', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Cumplimiento' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const r = await request.post(`${apiUrl}/auth/login`, {
    data: { email, password },
  });
  expect(r.status()).toBe(200);
  const tokens = (await r.json()) as AuthTokensDto;
  const webOrigin = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  const sesion = (p: Page) =>
    p.addInitScript(
      ({ tokens, webOrigin }) => {
        if (
          location.origin !== webOrigin ||
          localStorage.getItem('erp.accessToken')
        )
          return;
        localStorage.setItem('erp.accessToken', tokens.accessToken);
        localStorage.setItem('erp.refreshToken', tokens.refreshToken);
        localStorage.setItem('erp.user', JSON.stringify(tokens.user));
      },
      { tokens, webOrigin },
    );
  await sesion(page);
  const auth = { Authorization: `Bearer ${tokens.accessToken}` };

  async function llamar<T>(ruta: string, data?: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...auth, 'Idempotency-Key': randomUUID() },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> =>
    (await (
      await request.get(`${apiUrl}${ruta}`, { headers: auth })
    ).json()) as T;
  const propuestas = () => leer<PropuestaPagoDto[]>('/propuestas-pago');

  const id = randomUUID().slice(0, 6).toUpperCase();
  const hoy = hoyMadrid();
  const obra = await llamar<{ id: string; code: string; name: string }>(
    '/projects',
    { code: `CP-${id}`, name: `Obra cumplimiento ${id}` },
  );
  const proveedor = await llamar<{ id: string; legalName: string }>(
    '/contacts',
    { kind: 'proveedor', legalName: `Andamios ${id}`, iban: IBAN_PROVEEDOR },
  );
  const cuenta = `Banco cumplimiento ${id}`;
  await llamar('/treasury/cuentas', {
    name: cuenta,
    iban: IBAN_EMPRESA,
    bic: 'CAIXESBBXXX',
  });
  // Compra aprobada antes de exigir la homologación (después no se aprobaría).
  const pedido = await llamar<{ id: string; lineas: { id: string }[] }>(
    '/compras/pedidos',
    {
      projectId: obra.id,
      contactId: proveedor.id,
      fecha: addDays(hoy, -5),
      descripcion: 'Montaje de andamio',
      lineas: [
        {
          tipo: 'servicio',
          descripcion: 'Andamio',
          cantidad: 1,
          precioUnitario: 500,
        },
      ],
    },
  );
  const numero = `FC-${id}`;
  const f = await llamar<{ factura: { id: string } }>(
    `/compras/pedidos/${pedido.id}/factura`,
    {
      invoiceNumber: numero,
      issueDate: addDays(hoy, -4),
      lineas: [
        { lineaId: pedido.lineas[0].id, cantidad: 1, precioUnitario: 500 },
      ],
    },
  );
  await llamar(`/invoices/${f.factura.id}/aprobar`);
  // Homologación exigida: el certificado de la Seguridad Social caducó ayer.
  await llamar(`/contacts/${proveedor.id}/cumplimiento/exigir`, {
    required: true,
  });
  const documento = (docType: string, expiresAt: string) =>
    llamar(`/contacts/${proveedor.id}/cumplimiento/documentos`, {
      docType,
      issuedAt: addDays(hoy, -400),
      expiresAt,
    });
  for (const t of ['plan_seguridad', 'seguro_rc', 'rea'])
    await documento(t, addDays(hoy, 200));
  await documento('certificado_ss', addDays(hoy, -1));
  const evaluacion = async () =>
    (
      await leer<EvaluacionCumplimientoPagoDto[]>(
        `/cumplimiento-pagos/evaluacion?contactId=${proveedor.id}`,
      )
    )[0];

  await page.goto('/propuestas-pago');
  const cumplimiento = page.getByRole('region', {
    name: 'Cumplimiento PRL/CAE',
  });
  const bloqueos = page.getByRole('region', { name: 'Bloqueos de pago' });
  const generar = page.getByRole('region', { name: 'Generar propuesta' });
  const lista = page.getByRole('region', { name: 'Propuestas de pago' });
  const fila = cumplimiento.locator(
    `tr[data-cumplimiento-contacto="${proveedor.id}"]`,
  );

  // 1. Incumple pero aún sin bloqueo: semáforo ámbar con el motivo.
  await expect(fila).toHaveAttribute('data-semaforo', 'ambar');
  await expect(fila).toContainText('Incumple · sin sincronizar');
  await expect(fila).toContainText('caducado');
  await expect(fila).toContainText('Documentación (todas las obras)');

  // 2. Sincronizar: bloqueo automático, semáforo rojo e importe retenido.
  await cumplimiento
    .getByRole('button', { name: 'Sincronizar cumplimiento' })
    .click();
  await expect(fila).toHaveAttribute('data-semaforo', 'rojo');
  await expect(fila).toContainText('Pagos bloqueados');
  const ev = await evaluacion();
  expect(ev).toMatchObject({ bloqueosActivos: 1, vencimientosAfectados: 1 });
  expect(BigInt(ev.retenidoCentimos)).toBeGreaterThan(0n);
  const [auto] = await leer<BloqueoCumplimientoDto[]>(
    `/cumplimiento-pagos/bloqueos?contactId=${proveedor.id}`,
  );
  expect(auto).toMatchObject({ estado: 'activo', ambito: 'documentacion' });
  // En la lista de bloqueos de pago figura como automático y no se levanta.
  const filaHold = bloqueos.locator(
    `li[data-bloqueo-id="${auto.bloqueoPagoId}"]`,
  );
  await expect(filaHold).toContainText('Automático PRL/CAE');
  await expect(filaHold.getByRole('button', { name: 'Levantar' })).toHaveCount(
    0,
  );

  // 3. La propuesta de la obra deja fuera el vencimiento bloqueado.
  const etiquetaObra = `${obra.code} · ${obra.name}`;
  const generarPropuesta = async () => {
    await generar
      .getByLabel('Obra de la propuesta')
      .selectOption({ label: etiquetaObra });
    await generar.getByLabel('Cuenta de pago').selectOption({ label: cuenta });
    await generar.getByLabel('Fecha de corte').fill(addDays(hoy, 120));
    await generar.getByLabel('Límite de tesorería (€)').fill('');
    const antes = (await propuestas()).length;
    await generar.getByRole('button', { name: 'Generar propuesta' }).click();
    await expect.poll(async () => (await propuestas()).length).toBe(antes + 1);
    return (await propuestas()).find(
      (p) => p.obraId === obra.id && p.estado === 'borrador',
    )!;
  };
  const vacia = await generarPropuesta();
  expect(vacia.seleccionados).toBe(0);
  expect(vacia.lineas).toEqual([
    expect.objectContaining({
      numeroFactura: numero,
      incluido: false,
      motivoExclusion: 'bloqueado',
      bloqueoId: auto.bloqueoPagoId,
    }),
  ]);
  const filaVacia = lista.locator(`li[data-propuesta-id="${vacia.id}"]`);
  await filaVacia.getByRole('button', { name: vacia.numero }).click();
  await expect(filaVacia.getByText('Pago bloqueado')).toHaveCount(1);
  // Sin vencimientos seleccionados no se aprueba ni llega a la remesa.
  await expect(filaVacia.getByRole('button', { name: 'Aprobar' })).toHaveCount(
    0,
  );
  await lista.getByLabel('Motivo de anulación').fill('Proveedor sin PRL');
  await filaVacia.getByRole('button', { name: 'Anular' }).click();
  await expect(filaVacia).toContainText('anulada');

  // 4. Renovación del certificado: la fila pasa a «ya cumple» y se revisa.
  await documento('certificado_ss', addDays(hoy, 180));
  await page.reload();
  await expect(fila).toContainText('Ya cumple: pendiente de revisar');
  await fila.getByRole('button', { name: 'Revisar' }).click();
  await expect(fila).toHaveAttribute('data-semaforo', 'verde');
  await expect(fila).toContainText('Documentación al día');
  await cumplimiento.getByLabel(/Ver bloqueos resueltos/).check();
  await expect(
    cumplimiento.locator(`li[data-cumplimiento-id="${auto.id}"]`),
  ).toContainText('Regularizada');
  await expect(filaHold).toContainText('levantado');
  expect(await evaluacion()).toMatchObject({
    bloqueosActivos: 0,
    vencimientosAfectados: 0,
    retenidoCentimos: '0',
  });

  // 5. El vencimiento vuelve a ser elegible para la propuesta y la remesa.
  const libre = await generarPropuesta();
  expect(libre.seleccionados).toBe(1);
  expect(libre.lineas).toEqual([
    expect.objectContaining({ numeroFactura: numero, incluido: true }),
  ]);
});
