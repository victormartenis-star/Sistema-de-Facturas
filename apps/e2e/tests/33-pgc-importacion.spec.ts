import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto, ResumenImportacionDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

async function abrir(pagina: Page, tokens: AuthTokensDto) {
  await pagina.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await pagina.goto(`${origen}/contabilidad`);
}

test('PGC, mapeo 629, revisión independiente y conciliación mensual', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(120_000);
  async function login(email: string, password: string) {
    const r = await request.post(`${api}/auth/login`, {
      data: { email, password },
    });
    expect(r.status()).toBe(200);
    return (await r.json()) as AuthTokensDto;
  }
  const admin = await login(
    process.env.E2E_EMAIL ?? 'test@dintel.es',
    process.env.E2E_PASSWORD ?? 'Test1234!',
  );
  const headers = { Authorization: `Bearer ${admin.accessToken}` };
  async function crearUsuario(role: 'administracion' | 'lector') {
    const email = `pgc-${randomUUID()}@prueba.invalid`;
    const password = `Prueba-${randomUUID()}-1!`;
    const creado = await request.post(`${api}/users`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: { email, password, role, fullName: `Prueba ${role}` },
    });
    expect(creado.status()).toBe(201);
    return login(email, password);
  }

  await abrir(page, admin);
  await page.getByRole('button', { name: 'Plan contable' }).click();
  const inicializacion = page.waitForResponse(
    (r) =>
      r.url().endsWith('/contabilidad/pgc/inicializar') &&
      r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Completar catálogo' }).click();
  expect((await inicializacion).status()).toBe(200);
  await page.getByRole('searchbox', { name: 'Buscar cuenta' }).fill('6299');
  await page.getByRole('button', { name: 'Abrir cuenta 6299' }).click();
  const ficha = page.getByRole('dialog');
  await ficha.getByLabel('Umbral de desglose').fill('0,50');
  await ficha.getByLabel('Fecha de efecto').fill('2024-01-01');
  await ficha.getByRole('button', { name: 'Guardar atributos' }).click();
  await expect(ficha).toBeHidden();
  await page.getByRole('button', { name: 'Abrir cuenta 6299' }).click();
  await expect(
    ficha.getByText(/Versión \d+ · 2024-01-01/).first(),
  ).toBeVisible();
  await ficha.getByRole('button', { name: 'Cerrar' }).click();

  // La segunda pasada y los reintentos comparten empresa. Nunca reutilizar un mes ocupado.
  const lista = await request.get(`${api}/contabilidad/importaciones`, {
    headers,
  });
  expect(lista.status()).toBe(200);
  const usados = (await lista.json()) as ResumenImportacionDto[];
  const externa = `6290${Date.now().toString().slice(-8)}`;
  const filas = [
    { cuentaExterna: externa, debe: '1.01', haber: '0.00' },
    { cuentaExterna: '57200001', debe: '0.00', haber: '1.01' },
  ];
  let periodo: { ejercicio: number; mes: number } | undefined;
  for (let i = 0; i < 36; i++) {
    const ejercicio = 2024 + Math.floor(i / 12);
    const mes = (i % 12) + 1;
    if (usados.some((u) => u.ejercicio === ejercicio && u.mes === mes))
      continue;
    const previa = await request.post(`${api}/contabilidad/importaciones`, {
      headers,
      data: { ejercicio, mes, filas, dryRun: true },
    });
    if (previa.status() === 409) continue;
    expect(previa.status()).toBe(201);
    periodo = { ejercicio, mes };
    break;
  }
  if (!periodo)
    throw new Error('No queda un mes abierto y libre en la base de pruebas.');
  const { ejercicio, mes } = periodo;
  const etiqueta = `${String(mes).padStart(2, '0')}/${ejercicio}`;
  await page.getByRole('button', { name: 'Importaciones' }).click();
  await page
    .getByRole('combobox', { name: 'Ejercicio' })
    .selectOption(String(ejercicio));
  await page
    .getByRole('combobox', { name: 'Mes', exact: true })
    .selectOption(String(mes));
  await page
    .getByLabel('Pegar filas del mes')
    .fill(`${externa};1,01;0\n57200001;0;1,01`);
  await page.getByRole('button', { name: 'Simular mes' }).click();
  await expect(page.getByText('Cuadra al céntimo')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Revisar mes' }),
  ).toBeDisabled();
  await page
    .getByRole('combobox', { name: 'Cuenta de destino' })
    .selectOption('6299');
  await page.getByRole('button', { name: 'Guardar mapeo' }).click();
  await page.getByRole('button', { name: 'Revisar mes' }).click();
  await expect(
    page.getByRole('row').filter({ hasText: externa }),
  ).toContainText('6299');
  await page.getByRole('button', { name: 'Guardar borrador' }).click();
  await expect(page.getByText(/Otra persona de administración/)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Contabilizar mes' }),
  ).toHaveCount(0);

  const revisor = await browser.newPage();
  try {
    await abrir(revisor, await crearUsuario('administracion'));
    await revisor.getByRole('button', { name: 'Importaciones' }).click();
    await revisor
      .getByRole('button', { name: `${etiqueta} Por revisar` })
      .click();
    await expect(
      revisor.getByRole('row').filter({ hasText: externa }),
    ).toContainText('6299');
    const contabilizar = revisor.getByRole('button', {
      name: 'Contabilizar mes',
    });
    await expect(contabilizar).toBeDisabled();
    await revisor.getByRole('checkbox', { name: /He revisado/ }).check();
    await contabilizar.click();
    await expect(
      revisor.getByText('Sin diferencias con el mayor.'),
    ).toBeVisible();
    await expect(revisor.getByText(/Asiento contabilizado/)).toBeVisible();
    await revisor.getByRole('button', { name: 'Desglose 629' }).click();
    await revisor
      .getByRole('combobox', { name: 'Ejercicio' })
      .selectOption(String(ejercicio));
    await revisor
      .getByRole('combobox', { name: 'Mes', exact: true })
      .selectOption(String(mes));
    const cajon = revisor.getByRole('row').filter({ hasText: '6299' });
    await expect(cajon).toContainText('1,01 €');
    await expect(cajon).toContainText('Supera el umbral');
    await expect(revisor.getByText('100,00 %')).toBeVisible();
  } finally {
    await revisor.close();
  }

  const lector = await browser.newPage();
  try {
    await abrir(lector, await crearUsuario('lector'));
    await lector.getByRole('button', { name: 'Plan contable' }).click();
    await expect(
      lector.getByRole('button', { name: 'Importaciones' }),
    ).toHaveCount(0);
    await expect(
      lector.getByRole('button', { name: 'Completar catálogo' }),
    ).toHaveCount(0);
    await lector.getByRole('searchbox', { name: 'Buscar cuenta' }).fill('6299');
    await lector.getByRole('button', { name: 'Abrir cuenta 6299' }).click();
    await expect(lector.getByLabel('Umbral de desglose')).toBeDisabled();
    await expect(
      lector.getByRole('button', { name: 'Guardar atributos' }),
    ).toHaveCount(0);
  } finally {
    await lector.close();
  }
});
