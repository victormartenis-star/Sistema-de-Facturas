import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  calcularFacturaB2b,
  hoyMadrid,
  type AuthTokensDto,
  type FacturaB2bDto,
  type TransporteDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

/** DNI válido y único por ejecución (los contactos son únicos por NIF). */
function dni(): string {
  const n =
    Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 7), 16) % 1e8;
  return `${String(n).padStart(8, '0')}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
}

test('crea series, emite y rectifica una factura B2B y factura su transporte fiscal', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Facturación' },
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
  const cabeceras = {
    Authorization: `Bearer ${tokens.accessToken}`,
  };
  async function crear<T>(ruta: string, data: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...cabeceras, 'Idempotency-Key': randomUUID() },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }
  const facturas = async () =>
    (await (
      await request.get(`${apiUrl}/facturacion-b2b/facturas`, {
        headers: cabeceras,
      })
    ).json()) as FacturaB2bDto[];

  const id = randomUUID().slice(0, 5).toUpperCase();
  const anio = hoyMadrid().slice(0, 4);
  const obra = await crear<{ id: string; code: string; name: string }>(
    '/projects',
    { code: `F37-${id}`, name: `Obra F37 ${id}` },
  );
  const cliente = await crear<{ id: string; legalName: string }>('/contacts', {
    kind: 'cliente',
    legalName: `Promotora F37 ${id}`,
    taxId: dni(),
  });
  const transportista = await crear<{ id: string }>('/contacts', {
    kind: 'proveedor',
    legalName: `Transportes F37 ${id}`,
    taxId: dni(),
  });

  // Series ordinaria y rectificativa desde la vista.
  await page.goto('/facturacion-b2b');
  const series = page.getByRole('region', { name: 'Series de facturación' });
  const fb = `F${id}`;
  const rb = `R${id}`;
  for (const [codigo, rectificativa] of [
    [fb, false],
    [rb, true],
  ] as const) {
    await series.getByLabel('Código de serie').fill(codigo);
    await series.getByLabel('Nombre de serie').fill(`Serie ${codigo}`);
    await series.getByLabel('Rectificativa').setChecked(rectificativa);
    await series.getByRole('button', { name: 'Crear serie' }).click();
    await expect(series.getByText(`${codigo} · Serie ${codigo}`)).toBeVisible();
  }

  // Borrador con 2,5 ud × 1.000,0050 € al 21 % y retención del 5 %.
  const panel = page.getByRole('region', { name: 'Facturas B2B' });
  await panel.getByLabel('Serie', { exact: true }).selectOption({ label: fb });
  await panel.getByLabel('Cliente').selectOption({ label: cliente.legalName });
  await panel
    .getByLabel('Obra de la factura')
    .selectOption({ label: `${obra.code} · ${obra.name}` });
  await panel.getByLabel('Retención (%)').fill('5');
  await panel.getByLabel('Descripción de la línea').fill('Estructura metálica');
  await panel.getByLabel('Cantidad').fill('2,5');
  await panel.getByLabel('Precio unitario (€)').fill('1000,0050');
  await panel.getByRole('button', { name: 'Crear borrador' }).click();
  await expect
    .poll(async () =>
      (await facturas()).some((f) => f.contactId === cliente.id),
    )
    .toBe(true);
  const borrador = (await facturas()).find((f) => f.contactId === cliente.id)!;
  const esperado = calcularFacturaB2b({
    lineas: [
      {
        cantidadMilesimas: '2500',
        precioDiezmilesimas: '10000050',
        tipoIvaBp: 2100,
      },
    ],
    isp: false,
    retencionBp: 500,
  });
  expect(borrador).toMatchObject({
    baseCentimos: esperado.base.toString(),
    ivaCentimos: esperado.iva.toString(),
    retencionCentimos: esperado.retencion.toString(),
    totalCentimos: esperado.total.toString(),
  });

  const fila = panel.locator(`tr[data-factura-id="${borrador.id}"]`);
  await fila.getByRole('button', { name: 'Emitir' }).click();
  await expect(fila.getByText(`${fb}-${anio}-000001`)).toBeVisible();

  // Rectificativa por diferencias (R1 · 80) con su propia serie.
  await fila.getByRole('button', { name: 'Rectificar' }).click();
  const rect = fila.getByRole('group', { name: 'Rectificación' });
  await rect.getByLabel('Serie rectificativa').selectOption({ label: rb });
  await rect.getByLabel('Motivo R1-R4').selectOption('R1');
  await rect.getByLabel('Código Facturae').selectOption('80');
  await rect.getByLabel('Motivo de la rectificación').fill('Descuento pactado');
  await rect.getByLabel('Descripción de la línea').fill('Descuento');
  await rect.getByLabel('Cantidad').fill('-1');
  await rect.getByLabel('Precio unitario (€)').fill('100');
  await rect.getByRole('button', { name: 'Crear rectificativa' }).click();
  await expect
    .poll(async () =>
      (await facturas()).some((f) => f.rectificaId === borrador.id),
    )
    .toBe(true);
  const rectificativa = (await facturas()).find(
    (f) => f.rectificaId === borrador.id,
  )!;
  expect(rectificativa).toMatchObject({
    claseRectificacion: 'diferencias',
    motivoRectificacion: 'R1',
    baseCentimos: '-10000',
  });
  const filaRect = panel.locator(`tr[data-factura-id="${rectificativa.id}"]`);
  await filaRect.getByRole('button', { name: 'Emitir' }).click();
  await expect(filaRect.getByText(`${rb}-${anio}-000001`)).toBeVisible();

  // Transporte fiscal: alta por API, expedición, entrega y vinculación.
  const transporte = await crear<TransporteDto>(
    '/facturacion-b2b/transportes',
    {
      projectId: obra.id,
      cargadorNombre: 'Aceros del Norte SL',
      cargadorNif: dni(),
      transportistaId: transportista.id,
      consignatarioId: cliente.id,
      matricula: '1234 BCD',
      origenDireccion: 'Polígono Norte 4',
      origenCp: '48001',
      destinoDireccion: `Obra F37 ${id}`,
      destinoCp: '28001',
      fechaCarga: hoyMadrid(),
      lineas: [
        {
          descripcion: 'Perfiles HEB',
          cantidadMilesimas: '2500',
          unidad: 't',
          pesoGramos: '2500000',
          valorCentimos: '250001',
        },
      ],
    },
  );
  const tp = page.getByRole('region', { name: 'Transporte fiscal' });
  await tp
    .getByLabel('Obra del transporte')
    .selectOption({ label: `${obra.code} · ${obra.name}` });
  const item = tp.locator(`li[data-transporte-id="${transporte.id}"]`);
  await item.getByRole('button', { name: 'Expedir' }).click();
  await expect(item.getByText(/CP-\d{4}-\d{6}/)).toBeVisible();
  await expect(item.getByText('expedido · sin_factura')).toBeVisible();
  await item.getByRole('button', { name: 'Marcar entregado' }).click();
  await expect(item.getByText('entregado · sin_factura')).toBeVisible();
  await tp
    .getByLabel('Factura B2B a vincular')
    .selectOption({ label: `${fb}-${anio}-000001` });
  await item.getByRole('button', { name: 'Vincular factura' }).click();
  await expect(item.getByText('entregado · facturado')).toBeVisible();
  await expect(
    item.getByRole('button', { name: 'Anular transporte' }),
  ).toHaveCount(0);
});
