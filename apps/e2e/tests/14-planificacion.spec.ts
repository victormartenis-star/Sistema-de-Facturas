import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { BudgetDto, PhaseDto, ProjectDto } from '@erp/shared';

test('aprueba dos líneas base y conserva el PV histórico en obra y analítica', async ({
  page,
}) => {
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  await page.goto('/');
  const token = await page.evaluate(() =>
    localStorage.getItem('erp.accessToken'),
  );
  expect(token).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };

  async function crear<T>(ruta: string, data: object): Promise<T> {
    const res = await page.request.post(`${apiUrl}${ruta}`, { headers, data });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }

  const obra = await crear<ProjectDto>('/projects', {
    code: `PLAN-${randomUUID().slice(0, 8)}`,
    name: 'Obra planificación E2E',
    contractAmount: 120,
  });
  const obraRuta = `/projects/${obra.id}`;
  const fase = await crear<PhaseDto>(`${obraRuta}/phases`, {
    code: 'P1',
    name: 'Partida programada',
    plannedStartDate: '2026-01-31',
    plannedEndDate: '2026-03-01',
  });
  const presupuesto = await crear<BudgetDto>(`${obraRuta}/budgets`, {
    name: 'Presupuesto E2E',
  });
  await crear(`/budgets/${presupuesto.id}/items`, {
    code: '1',
    name: 'Presupuesto con fechas',
    quantity: 1,
    unitPrice: 100,
    phaseId: fase.id,
  });
  await crear(`/budgets/${presupuesto.id}/items`, {
    code: '2',
    name: 'Presupuesto sin fechas',
    quantity: 1,
    unitPrice: 18.03,
  });
  const activar = await page.request.patch(
    `${apiUrl}/budgets/${presupuesto.id}`,
    {
      headers: { ...headers, 'If-Match': `"${presupuesto.version}"` },
      data: { status: 'activo' },
    },
  );
  expect(activar.status(), await activar.text()).toBe(200);

  await page.goto(`/obras/${obra.id}`);
  const panel = page.getByRole('region', { name: 'Planificación de obra' });
  const selector = panel.getByLabel('Línea base aprobada');
  const enero = (modo: 'mensuales' | 'acumulados') =>
    panel
      .getByRole('table', {
        name: `Curva S · importes ${modo}`,
      })
      .getByRole('row')
      .filter({ hasText: '2026-01' });

  async function aprobarVersion(numero: number) {
    await panel.getByRole('button', { name: 'Generar borrador' }).click();
    await expect(
      panel
        .getByRole('listitem')
        .filter({ hasText: `Borrador · Versión ${numero}` }),
    ).toContainText('Presupuesto sin programar: 18,03 €');
    const aprobacion = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().endsWith('/aprobar'),
    );
    await panel
      .getByRole('button', { name: `Aprobar versión ${numero}` })
      .click();
    const envio = await aprobacion;
    expect(envio.headers()['if-match']).toBe('"1"');
    expect(envio.headers()['idempotency-key']).toBeTruthy();
    await expect(selector.locator('option:checked')).toHaveText(
      `Versión ${numero}`,
    );
  }

  await aprobarVersion(1);
  await expect(enero('acumulados').getByRole('cell').first()).toHaveText(
    '33,34 €',
  );
  const faseFila = page
    .getByRole('row')
    .filter({ hasText: 'Partida programada' });
  await faseFila.getByTitle('Editar', { exact: true }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Inicio planificado').fill('2026-03-01');
  await dialogo.getByLabel('Fin planificado').fill('2026-04-30');
  await dialogo.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialogo).toBeHidden();
  await aprobarVersion(2);

  await selector.selectOption({ label: 'Versión 1' });
  await panel.getByLabel('Importes de Curva S').selectOption('mensual');
  await expect(enero('mensuales').getByRole('cell').first()).toHaveText(
    '33,34 €',
  );
  await expect(enero('mensuales').getByRole('cell').nth(1)).toHaveText(
    '0,00 €',
  );
  await expect(
    panel.getByText('Presupuesto sin programar · línea base'),
  ).toBeVisible();

  await page.goto('/analitica-ejecutiva');
  await page
    .getByRole('button', { name: `${obra.code} · ${obra.name}` })
    .click();
  await selector.selectOption({ label: 'Versión 1' });
  await panel.getByLabel('Importes de Curva S').selectOption('mensual');
  await expect(enero('mensuales').getByRole('cell').first()).toHaveText(
    '33,34 €',
  );
  await expect(enero('mensuales').getByRole('cell').nth(1)).toHaveText(
    '0,00 €',
  );
});
