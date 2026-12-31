import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

// El servidor guarda, la respuesta se pierde, se cierra el formulario y se
// repite: misma clave y un solo registro. Datos sintéticos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 120_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
let admin: AuthTokensDto;

test.beforeAll(async ({ request }) => {
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es',
    password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const r = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba reintentos' },
    });
    expect([201, 403]).toContain(r.status());
  }
  const r = await request.post(`${api}/auth/login`, {
    data: { email, password },
  });
  expect(r.status()).toBe(200);
  admin = await r.json();
});

async function entrar(page: Page, ruta: string) {
  page.setDefaultTimeout(20_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens: admin, origen },
  );
  await page.goto(ruta);
}

async function repetirTrasCorte(
  page: Page,
  endpoint: string,
  boton: string,
  rellenar: () => Promise<void>,
) {
  const claves: (string | undefined)[] = [];
  const guardados: string[] = [];
  await page.route(`${api}${endpoint}`, async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    claves.push(r.request().headers()['idempotency-key']);
    const respuesta = await r.fetch();
    expect(respuesta.status()).toBe(201);
    guardados.push(await respuesta.text());
    if (claves.length === 1) return r.abort();
    return r.fulfill({ response: respuesta });
  });
  const dialogo = page.getByRole('dialog');
  const enviar = dialogo.getByRole('button', { name: boton, exact: true });
  await rellenar();
  await enviar.click();
  await expect.poll(() => guardados.length).toBe(1);
  await expect(enviar).toBeEnabled();
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).not.toBeVisible();
  await rellenar();
  await enviar.click();
  await expect(dialogo).not.toBeVisible();
  await expect(page.getByText('consta una sola vez')).toBeVisible();
  expect(claves).toHaveLength(2);
  expect(claves[0]).toBeTruthy();
  expect(claves[1]).toBe(claves[0]);
  expect(JSON.parse(guardados[1]!)).toEqual(JSON.parse(guardados[0]!));
}

test('contactos: repetir el alta tras perder la respuesta no duplica', async ({
  page,
}) => {
  const nombre = `Contacto sintético ${clave}`;
  await entrar(page, '/contactos');
  await repetirTrasCorte(page, '/contacts', 'Crear contacto', async () => {
    await page
      .getByRole('button', { name: 'Nuevo contacto', exact: true })
      .first()
      .click();
    const razonSocial = page.getByLabel('Razón social *');
    // El formulario se vacía al abrirse: escribir antes se perdería.
    await expect(razonSocial).toHaveValue('');
    await razonSocial.fill(nombre);
  });
  await expect(page.getByRole('row').filter({ hasText: nombre })).toHaveCount(
    1,
  );
});

test('bancos: repetir una colocación tras perder la respuesta no duplica', async ({
  page,
}) => {
  const referencia = `DEP53-${clave}`;
  await entrar(page, '/bancos');
  await repetirTrasCorte(
    page,
    '/bancos/colocaciones',
    'Confirmar',
    async () => {
      await page
        .getByRole('button', { name: 'Proponer colocación', exact: true })
        .click();
      for (const [etiqueta, valor] of Object.entries({
        Referencia: referencia,
        Entidad: `Banco sintético ${clave}`,
        'Principal (€)': '40.000',
        'Tipo de interés (%)': '2,5',
        'Fecha de inicio': '2025-02-01',
        Vencimiento: '2025-08-01',
      }))
        await page
          .getByRole('dialog')
          .getByLabel(etiqueta, { exact: true })
          .fill(valor);
    },
  );
  await expect(
    page
      .getByRole('table', { name: 'Colocaciones', exact: true })
      .getByRole('row')
      .filter({ hasText: referencia }),
  ).toHaveCount(1);
});
