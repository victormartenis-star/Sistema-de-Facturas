import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AuthTokensDto,
  BudgetDto,
  BudgetItemDto,
  CertSubcontrataDto,
  ExpedienteSubcontrataDto,
  LineaBaseDto,
  PhaseDto,
  ProjectDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

test('atribuye medición e histórico a la EDT y concilia el avance de obra', async ({
  page,
  request,
}) => {
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Subcontratas' },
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

  async function escribir<T>(
    ruta: string,
    data?: object,
    opciones?: { version?: number; method?: 'POST' | 'PATCH'; estado?: number },
  ): Promise<T> {
    const method = opciones?.method ?? 'POST';
    const res = await request.fetch(`${apiUrl}${ruta}`, {
      method,
      data,
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        ...(opciones?.version && { 'If-Match': `"${opciones.version}"` }),
      },
    });
    expect(res.status(), await res.text()).toBe(
      opciones?.estado ?? (method === 'POST' ? 201 : 200),
    );
    return res.json();
  }

  const id = randomUUID().slice(0, 8);
  const obra = await escribir<ProjectDto>('/projects', {
    code: `EDT-${id}`,
    name: 'Obra EDT E2E',
    contractAmount: 100,
  });
  const proyecto = `/projects/${obra.id}`;
  const actividad = await escribir<PhaseDto>(`${proyecto}/phases`, {
    code: 'A',
    name: 'Estructura',
    plannedStartDate: '2026-09-01',
    plannedEndDate: '2026-10-31',
  });
  const presupuesto = await escribir<BudgetDto>(`${proyecto}/budgets`, {
    name: 'Presupuesto EDT',
  });
  const partida = await escribir<BudgetItemDto>(
    `/budgets/${presupuesto.id}/items`,
    {
      code: 'A1',
      name: 'Hormigonado',
      unit: 'm2',
      unitPrice: 0.3333,
      quantity: 12,
      phaseId: actividad.id,
    },
  );
  await escribir(
    `/budgets/${presupuesto.id}`,
    { status: 'activo' },
    { method: 'PATCH', version: presupuesto.version },
  );
  const base = await escribir<LineaBaseDto>(`${proyecto}/lineas-base`);
  await escribir(`${proyecto}/lineas-base/${base.id}/aprobar`, undefined, {
    version: base.version,
    estado: 200,
  });
  const proveedor = await escribir<{ id: string }>('/proveedores', {
    razonSocial: `Subcontrata EDT ${id}`,
    cifNif: `EDT${id}`,
    tipo: 'subcontrata',
  });
  const numeroContrato = `EDT-${id}`;
  const contrato = await escribir<{ id: string }>(
    `/proveedores/${proveedor.id}/contratos`,
    {
      proveedorId: proveedor.id,
      proyectoId: obra.id,
      numeroContrato,
      fechaInicio: '2026-09-01',
      fechaFinPrevista: '2027-03-31',
      importeTotal: 100,
    },
  );
  await escribir(
    `/proveedores/contratos/${contrato.id}`,
    { status: 'activo' },
    { method: 'PATCH' },
  );
  const periodo = (mes: string) => ({
    fecha: `2026-${mes}-30`,
    periodoDesde: `2026-${mes}-01`,
    periodoHasta: `2026-${mes}-30`,
  });
  const historica = await escribir<CertSubcontrataDto>(
    `/subcontratas/contratos/${contrato.id}/certificaciones`,
    {
      ...periodo('09'),
      importeOrigen: 0.25,
    },
  );
  await escribir(
    `/subcontratas/certificaciones/${historica.id}/aprobar`,
    undefined,
    { version: historica.version },
  );

  await page.goto('/subcontratas');
  await page.getByText(numeroContrato, { exact: true }).last().click();
  await page
    .getByRole('button', { name: 'Imputaciones EDT', exact: true })
    .click();
  const editor = page.getByRole('region', {
    name: 'Imputaciones EDT del certificado',
  });
  await expect(editor).toContainText('0,25 €');
  await editor.getByRole('button', { name: 'Añadir imputación' }).click();
  await editor.getByLabel('Actividad EDT').selectOption(actividad.id);
  await editor.getByLabel('Importe histórico (€)').fill('0,20');
  await editor
    .getByLabel('Partida para cantidad documentada (opcional)')
    .selectOption(partida.id);
  await editor.getByLabel('Cantidad', { exact: true }).fill('1');
  await editor.getByRole('button', { name: 'Guardar imputaciones' }).click();
  await expect(editor.getByText('0,05 €', { exact: true })).toBeVisible();

  const medida = await escribir<ExpedienteSubcontrataDto>(
    `/subcontratas/contratos/${contrato.id}/mediciones`,
    {
      ...periodo('10'),
      lineas: [
        { origen: 'presupuesto', origenId: partida.id, cantidadOrigen: '3' },
      ],
    },
  );
  const certId = medida.certificacion.id;
  await page.goto(`/obras/${obra.id}`);
  await page
    .getByRole('button', { name: 'Certificados e imputaciones EDT' })
    .click();
  await page.getByLabel('Contrato de subcontrata').selectOption(contrato.id);
  await page.getByLabel('Certificado de subcontrata').selectOption(certId);
  await editor
    .getByLabel('Línea base aprobada (opcional)')
    .selectOption(base.id);
  await editor.getByRole('button', { name: 'Añadir imputación' }).click();
  await editor
    .getByLabel('Línea de medición')
    .selectOption(medida.lineas[0].lineaMedicionId!);
  await expect(editor.getByLabel('Cantidad', { exact: true })).toHaveValue(
    '2.0000',
  );
  await editor.getByLabel('Actividad EDT').selectOption(actividad.id);
  const peticion = page.waitForRequest(
    (req) =>
      req.method() === 'PUT' &&
      req.url().endsWith(`/certificaciones/${certId}/edt`),
  );
  await editor.getByRole('button', { name: 'Guardar imputaciones' }).click();
  expect((await peticion).headers()).toMatchObject({
    'if-match': '"1"',
    'idempotency-key': expect.any(String),
  });
  await expect(
    editor.getByRole('list', { name: 'Imputaciones guardadas' }),
  ).toContainText('0,67 €');
  await escribir(`/subcontratas/certificaciones/${certId}/aprobar`, undefined, {
    version: 2,
  });

  await page.reload();
  const avance = page.getByRole('region', {
    name: 'Avance EDT de subcontratas',
  });
  const actividadEdt = avance
    .getByRole('row')
    .filter({ hasText: 'A · Estructura' });
  await expect(actividadEdt).toContainText('0,67 €');
  await expect(actividadEdt).toContainText('2.0000 medidas');
  await avance.getByLabel('Mes del avance EDT').selectOption('2026-09');
  await expect(actividadEdt).toContainText('1.0000 históricas');
  await expect(avance.getByText('0,05 €', { exact: true })).toBeVisible();
  await expect(avance.getByText('0,25 €', { exact: true })).toHaveCount(2);
});
