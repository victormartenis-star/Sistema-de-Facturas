import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Opción 4 · Fase 41 (Bloque B) — Plan de costes por centro: alta del plan y
 * su línea desde la rejilla, aprobación, seguimiento con semáforo, regla de
 * control, «¿cuánto queda?» y aviso/bloqueo emergente al crear un pedido.
 */
test('plan de costes: rejilla centro × mes, semáforo, regla y aviso/bloqueo emergente en el pedido', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Control' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const r = await request.post(`${apiUrl}/auth/login`, {
    data: { email, password },
  });
  expect(r.status()).toBe(200);
  const admin = (await r.json()) as AuthTokensDto;
  const webOrigin = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  const sesion = (p: Page, tokens: AuthTokensDto) =>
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
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  async function enviar<T>(
    metodo: 'post' | 'patch',
    ruta: string,
    data: object,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await request[metodo](`${apiUrl}${ruta}`, {
      data,
      headers: { ...auth, 'Idempotency-Key': randomUUID(), ...headers },
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return res.json();
  }

  const id = randomUUID().slice(0, 6).toUpperCase();
  const obra = await enviar<{ id: string }>('post', '/projects', {
    code: `PC-${id}`,
    name: `Obra plan ${id}`,
  });
  await enviar('post', '/control-analitico/centros', {
    codigo: `OB${id}`,
    nombre: `Centro obra ${id}`,
    obraId: obra.id,
  });
  await enviar('post', '/contacts', {
    kind: 'proveedor',
    legalName: `Suministros plan ${id}`,
  });
  const centro = `OB${id} · Centro obra ${id}`;

  await sesion(page, admin);
  await page.goto('/plan-costes');
  await expect(
    page.getByRole('heading', { name: 'Plan de costes por centro' }),
  ).toBeVisible();

  // 1. Nuevo plan en borrador y su línea lineal de 1.200 € (100 €/mes).
  await page.getByLabel('Nombre').fill(`Plan ${id}`);
  await page.getByRole('button', { name: 'Crear plan' }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toContainText(
    `Plan ${id} · inicial · borrador`,
  );
  await page.locator('#linea-centro').selectOption({ label: centro });
  await page.locator('#linea-clase').fill('6');
  await page.locator('#linea-anual').fill('1.200');
  await page.getByRole('button', { name: 'Guardar línea' }).click();
  const rejilla = page.getByTestId('rejilla-plan');
  const fila = rejilla.getByRole('row').filter({ hasText: centro });
  await expect(fila).toContainText('100,00 €');
  await expect(fila).toContainText('1200,00 €');

  // 2. Aprobación: seguimiento con semáforo verde (sin gasto).
  await page.getByRole('button', { name: 'Aprobar plan' }).click();
  await expect(page.getByLabel('Plan', { exact: true })).toContainText(
    `Plan ${id} · inicial · aprobado`,
  );
  await expect(
    page.getByTestId('seguimiento-plan').getByRole('row').filter({
      hasText: centro,
    }),
  ).toContainText('En plan');
  await expect(fila).toContainText('En plan');

  // 3. ¿Cuánto queda? del centro.
  await page.locator('#consulta-centro').selectOption({ label: centro });
  await page.getByRole('button', { name: 'Consultar' }).click();
  await expect(page.getByTestId('resultado-disponible')).toContainText(
    'Disponible:',
  );

  // 4. Regla que bloquea el centro sin tolerancia.
  await page.locator('#regla-nivel').selectOption('bloquear');
  await page.locator('#regla-centro').selectOption({ label: centro });
  await page.locator('#regla-umbral').fill('0');
  await page.getByRole('button', { name: 'Crear regla' }).click();
  const filaRegla = page
    .getByTestId('reglas-plan')
    .getByRole('row')
    .filter({ hasText: centro });
  await expect(filaRegla).toContainText('bloquear');

  // 5. Pedido de 5.000 € desde la web: bloqueo emergente.
  await page.goto('/pedidos');
  await page.getByRole('button', { name: 'Nuevo pedido' }).click();
  const form = page.getByRole('dialog').filter({ hasText: 'Qué se pide' });
  await form
    .locator('select')
    .nth(0)
    .selectOption({ label: `PC-${id} · Obra plan ${id}` });
  await form
    .locator('select')
    .nth(1)
    .selectOption({ label: `Suministros plan ${id}` });
  await form
    .getByPlaceholder('Hormigón HA-25 para cimentación')
    .fill('Material plan');
  await form.locator('input[inputmode="decimal"]').first().fill('5000');
  await form.getByRole('button', { name: 'Guardar' }).click();
  const aviso = page.getByTestId('aviso-plan-costes');
  await expect(aviso).toContainText(
    'Operación bloqueada: excede el plan de costes',
  );
  await expect(aviso).toContainText('COST_PLAN_EXCEEDED');
  await page.getByRole('button', { name: 'Entendido' }).click();
  await expect(aviso).toBeHidden();

  // 6. La regla pasa a avisar: el mismo pedido entra con aviso emergente.
  const reglas = (await (
    await request.get(`${apiUrl}/planes-coste/reglas`, { headers: auth })
  ).json()) as { id: string; centroId: string | null; version: number }[];
  const centros = (await (
    await request.get(`${apiUrl}/control-analitico/centros`, { headers: auth })
  ).json()) as { id: string; codigo: string }[];
  const centroId = centros.find((c) => c.codigo === `OB${id}`)!.id;
  const rg = reglas.find((x) => x.centroId === centroId)!;
  await enviar(
    'patch',
    `/planes-coste/reglas/${rg.id}`,
    { nivel: 'avisar' },
    { 'If-Match': `"${rg.version}"` },
  );
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(aviso).toContainText(
    'Aviso: la operación excede el plan de costes',
  );
  await expect(aviso).toContainText('Exceso sobre el plan');
  await page.getByRole('button', { name: 'Entendido' }).click();
  await expect(aviso).toBeHidden();
});
