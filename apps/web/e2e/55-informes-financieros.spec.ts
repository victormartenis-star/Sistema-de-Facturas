import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 120_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
let admin: AuthTokensDto;
let jefe: AuthTokensDto;
let nombreObra: string;
let concepto: string;

// Ejercicio 2041: no lo usa otra spec. Las cifras exactas se miran en la obra
// de cada pasada; las de la empresa se acumulan entre navegadores.
test.beforeAll(async ({ request }) => {
  const clave = randomUUID().slice(0, 8);
  const login = async (email: string, password: string) => {
    const r = await request.post(`${api}/auth/login`, {
      data: { email, password },
    });
    expect(r.status()).toBe(200);
    return (await r.json()) as AuthTokensDto;
  };
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const registro = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba de informes' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const crear = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, {
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Idempotency-Key': randomUUID(),
      },
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return (await r.json()) as { id: string };
  };
  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  nombreObra = `INF-${clave} · Obra de informes`;
  concepto = `Informe sintético ${clave}`;
  const obra = (
    await crear('/projects', {
      code: `INF-${clave}`,
      name: 'Obra de informes',
    })
  ).id;
  // Todos los meses del periodo tienen apuntes: si no, no se estima el año.
  const asiento = (fecha: string, lineas: object[]) =>
    crear('/contabilidad/asientos', { fecha, concepto, lineas });
  await asiento('2041-01-10', [
    { cuenta: '5720', debe: 5000 },
    { cuenta: '1000', haber: 5000 },
  ]);
  await asiento('2041-02-10', [
    { cuenta: '4300', debe: 2000, projectId: obra },
    { cuenta: '7000', haber: 2000, projectId: obra },
  ]);
  await asiento('2041-02-15', [
    { cuenta: '6000', debe: 1200, projectId: obra },
    { cuenta: '5720', haber: 1200 },
  ]);
  const correo = `informes-${clave}@prueba.invalid`;
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  await crear('/users', {
    email: correo,
    password: contrasena,
    role: 'obra',
    fullName: 'Prueba de obra',
  });
  jefe = await login(correo, contrasena);
});

async function abrir(page: Page, tokens: AuthTokensDto) {
  page.setDefaultTimeout(15_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await page.goto('/analisis-financiero');
}

test('balance: cuadra, se desglosa por cuenta y llega a los apuntes', async ({
  page,
}) => {
  await abrir(page, admin);
  await page.getByRole('button', { name: 'Balance', exact: true }).click();
  await page.getByLabel('Fecha', { exact: true }).fill('2041-02-28');
  await expect(page.getByText('El balance cuadra.')).toBeVisible();
  const tabla = page.getByRole('region', { name: 'Balance', exact: true });
  await expect(
    tabla.getByRole('columnheader', { name: /Cierre anterior/ }),
  ).toBeVisible();
  await tabla.getByRole('button', { name: 'Clientes', exact: true }).click();
  await tabla
    .getByRole('button', { name: /^Apuntes de 4300, A la fecha/ })
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Apuntes de la cuenta 4300' })
      .getByText(concepto),
  ).toBeVisible();
});

test('sensibilidad de una obra: cifras exactas y estimación marcada', async ({
  page,
}) => {
  await abrir(page, admin);
  await page.getByRole('button', { name: 'Sensibilidad', exact: true }).click();
  await page.getByLabel('Fecha', { exact: true }).fill('2041-02-28');
  await page.getByRole('combobox', { name: 'Obra', exact: true }).selectOption({
    label: nombreObra,
  });
  const tabla = page.getByRole('region', { name: 'Sensibilidad', exact: true });
  await expect(
    tabla.getByText('Estimación, no es un dato contable'),
  ).toBeVisible();
  const ventas = tabla.getByRole('row', { name: /cifra de negocios/ });
  await expect(ventas).toContainText(/2\.?000,00/);
  await expect(ventas).toContainText(/12\.?000,00/);
  // Un punto de 2.000 € y un 1 % del margen de 800 €.
  await expect(
    tabla.getByRole('row', { name: /Un punto menos/ }),
  ).toContainText('20,00');
  await expect(tabla.getByRole('row', { name: /Un 1 % más/ })).toContainText(
    '8,00',
  );
});

test('patrimonio y flujos cuadran con el balance', async ({ page }) => {
  await abrir(page, admin);
  for (const [informe, nota] of [
    ['Patrimonio', /coincide con el patrimonio neto del balance/],
    ['Flujos', /explican la variación del efectivo/],
  ] as const) {
    await page.getByRole('button', { name: informe, exact: true }).click();
    await page.getByLabel('Desde', { exact: true }).fill('2041-01-01');
    await page.getByLabel('Hasta', { exact: true }).fill('2041-02-28');
    await expect(page.getByText(nota)).toBeVisible();
  }
  // Un periodo de dos ejercicios no se consulta.
  await page.getByLabel('Desde', { exact: true }).fill('2040-12-01');
  await expect(
    page.getByText('Indica dos fechas del mismo ejercicio, en orden.'),
  ).toBeVisible();
});

test('el rol obra no ve estos informes', async ({ page, request }) => {
  await abrir(page, jefe);
  await expect(
    page.getByRole('heading', { name: 'Análisis financiero' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Balance', exact: true }),
  ).toHaveCount(0);
  const r = await request.get(
    `${api}/analisis-financiero/balance?fecha=2041-02-28`,
    { headers: { Authorization: `Bearer ${jefe.accessToken}` } },
  );
  expect(r.status()).toBe(403);
});
