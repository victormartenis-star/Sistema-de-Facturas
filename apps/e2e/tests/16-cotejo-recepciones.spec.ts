import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  hoyMadrid,
  type AuthTokensDto,
  type PedidoCompraDetalleDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

test('recibe material en obra, muestra el kárdex y coteja facturas antes de aprobar', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Compras' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const login = await request.post(`${apiUrl}/auth/login`, {
    data: { email, password },
  });
  expect(login.status()).toBe(200);
  const tokens: AuthTokensDto = await login.json();
  const webOrigin = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  await page.addInitScript(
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

  async function escribir<T>(ruta: string, data: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'Idempotency-Key': randomUUID(),
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }

  const id = randomUUID().slice(0, 8);
  const fecha = hoyMadrid();
  const obra = await escribir<{ id: string }>('/projects', {
    code: `F35-${id}`,
    name: 'Obra F35 E2E',
  });
  const proveedor = await escribir<{ id: string }>('/contacts', {
    kind: 'proveedor',
    legalName: `Materiales ${id}`,
  });
  const almacen = await escribir<{ id: string }>('/almacen/almacenes', {
    codigo: `F35-${id}`,
    nombre: 'Almacén F35',
    tipo: 'obra',
    projectId: obra.id,
  });
  const articulo = await escribir<{ id: string }>('/almacen/articulos', {
    codigo: `F35-${id}`,
    nombre: `Cemento ${id}`,
    unidad: 'ud',
  });
  const pedido = await escribir<PedidoCompraDetalleDto>('/compras/pedidos', {
    projectId: obra.id,
    contactId: proveedor.id,
    fecha,
    descripcion: 'Compra para obra',
    lineas: [
      {
        tipo: 'material',
        articuloId: articulo.id,
        descripcion: `Cemento ${id}`,
        unidad: 'ud',
        cantidad: 4,
        precioUnitario: 10,
      },
    ],
  });

  await page.goto('/compras');
  await page
    .getByRole('button', { name: 'Pedidos, recepciones y facturas' })
    .click();
  await page.getByText(pedido.numero, { exact: true }).click();
  await page.getByLabel('Cantidad a recibir').fill('2');
  await page.getByLabel('Número de albarán').fill(`ALB-${id}`);
  await page.getByLabel('Almacén de entrada').selectOption(almacen.id);
  const recibo = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/compras/pedidos/${pedido.id}/recepciones-obra`) &&
      r.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Registrar recepción en obra' })
    .click();
  const recepcion = await recibo;
  expect(recepcion.status(), await recepcion.text()).toBe(201);
  expect(recepcion.request().headers()['if-match']).toBe(`"${pedido.version}"`);
  expect(recepcion.request().headers()['idempotency-key']).toBeTruthy();
  const saldo = page.getByRole('region', { name: 'Kárdex de la recepción' });
  await expect(saldo).toContainText(/20\s*€/);
  await expect(saldo).toContainText('Saldo: 2.000');

  const factura = async (numero: string, cantidad: string, precio: string) => {
    await page.getByLabel('Cantidad facturada').fill(cantidad);
    await page.getByLabel('Precio facturado').fill(precio);
    await page.getByLabel('Número de factura').fill(numero);
    await page.getByRole('button', { name: 'Verificar factura' }).click();
  };
  await factura(`DIS-${id}`, '3', '10');
  const cotejo = page.getByRole('region', { name: 'Cotejo a tres bandas' });
  await expect(cotejo).toContainText('Factura bloqueada en borrador');
  await expect(cotejo).toContainText('Sin recibir: 1.000');
  await expect(cotejo).toContainText('Sin impacto');
  await expect(
    cotejo.getByRole('button', { name: 'Aprobar cotejo y factura' }),
  ).toHaveCount(0);

  await factura(`OK-${id}`, '2', '10.10');
  await expect(cotejo).toContainText(
    'El coste directo se aplicará al aprobar.',
  );
  await expect(cotejo).toContainText('0,20');
  const aprobacion = page.waitForResponse(
    (r) =>
      r.url().endsWith('/aprobar-cotejo-recepciones') &&
      r.request().method() === 'POST',
  );
  await cotejo
    .getByRole('button', { name: 'Aprobar cotejo y factura' })
    .click();
  const aprobada = await aprobacion;
  expect(aprobada.status(), await aprobada.text()).toBe(200);
  expect(aprobada.request().headers()['if-match']).toMatch(/^"[1-9]\d*"$/);
  expect(aprobada.request().headers()['idempotency-key']).toBeTruthy();
  await expect(cotejo).toContainText('Cotejo aplicado');

  await page.goto('/facturas');
  const fila = page.getByRole('row').filter({ hasText: `DIS-${id}` });
  await fila.getByRole('button', { name: 'Revisar cotejo' }).click();
  await expect(cotejo).toContainText('Factura bloqueada en borrador');

  await page.goto('/almacen');
  await page.getByRole('button', { name: 'Movimientos', exact: true }).click();
  const movimiento = page.getByRole('row').filter({ hasText: `Cemento ${id}` });
  await expect(movimiento).toContainText(/20\s*€/);
  await expect(
    page.getByRole('columnheader', { name: 'Saldo de kárdex' }),
  ).toBeVisible();
});
