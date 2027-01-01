import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { hoyMadrid, type AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

test('saldos, correlatividad y exportación de libros oficiales', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const login = await request.post(`${apiUrl}/auth/login`, {
    data: {
      email: process.env.E2E_EMAIL ?? 'test@dintel.es',
      password: process.env.E2E_PASSWORD ?? 'Test1234!',
    },
  });
  expect(login.status()).toBe(200);
  const tokens = (await login.json()) as AuthTokensDto;
  const headers = { Authorization: `Bearer ${tokens.accessToken}` };
  const enviar = async (ruta: string, data: object) => {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return res.json();
  };
  await enviar('/contabilidad/cuentas/inicializar', {});
  await enviar('/contabilidad/asientos', {
    fecha: hoyMadrid(),
    concepto: `Prueba libros ${randomUUID()}`,
    lineas: [
      { cuenta: '6210', debe: 1 },
      { cuenta: '5720', haber: 1 },
    ],
  });
  const libro = (await enviar('/contabilidad/libros', {
    ejercicio: Number(hoyMadrid().slice(0, 4)),
    libro: 'diario',
    oficial: false,
  })) as { id: string; hash: string };
  const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await page.goto('/contabilidad');
  await page.getByRole('button', { name: 'Libros oficiales' }).click();
  await expect(
    page.getByRole('region', { name: 'Correlatividad' }),
  ).toContainText('Sin huecos');
  await expect(
    page.getByRole('region', { name: 'Saldos mensuales' }),
  ).toContainText('6210');
  const ediciones = page.getByRole('region', {
    name: 'Ediciones de libros oficiales',
  });
  await expect(ediciones).toContainText(libro.hash);
  await ediciones.getByRole('button', { name: 'TXT' }).first().click();
  await expect(page.getByText(/SHA-256:/)).toBeVisible();
  const txt = await request.get(
    `${apiUrl}/contabilidad/libros/${libro.id}/exportar?formato=txt`,
    { headers },
  );
  expect(txt.status()).toBe(200);
  expect(txt.headers()['x-content-sha256']).toBe(libro.hash);
});
