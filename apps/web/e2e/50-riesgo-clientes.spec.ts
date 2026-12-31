import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

// Datos sintéticos (ninguno de DINTEL ni de FIX); cada motor usa los suyos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
const nombre = `Cliente sintético ${clave}`;
const poliza = `SC50-${clave}`;
let admin: AuthTokensDto,
  gerente: AuthTokensDto,
  lector: AuthTokensDto,
  jefe: AuthTokensDto;
let clienteId: string;

test.beforeAll(async ({ request }) => {
  const login = async (
    email: string,
    password: string,
  ): Promise<AuthTokensDto> => {
    const r = await request.post(`${api}/auth/login`, {
      data: { email, password },
    });
    expect(r.status()).toBe(200);
    return r.json();
  };
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es',
    password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const r = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba riesgo' },
    });
    expect([201, 403]).toContain(r.status());
  }
  admin = await login(email, password);
  const headers = { Authorization: `Bearer ${admin.accessToken}` };
  const post = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, { headers, data });
    expect(r.ok(), r.ok() ? '' : await r.text()).toBe(true);
    return r.json();
  };
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const email = `${role}-${clave}@prueba.invalid`;
    await post('/users', {
      email,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return login(email, contrasena);
  };
  gerente = await usuario('gerente');
  lector = await usuario('lector');
  jefe = await usuario('obra');
  clienteId = (await post('/contacts', { kind: 'cliente', legalName: nombre }))
    .id;
  const obra = await post('/projects', {
    code: `R70-${clave}`,
    name: `Obra sintética ${clave}`,
  });
  const factura = await post('/invoices', {
    kind: 'venta',
    contactId: clienteId,
    invoiceNumber: `FV50-${clave}`,
    issueDate: '2026-01-02',
    dueDate: '2026-01-10',
    lines: [
      {
        description: 'Obra sintética',
        baseAmount: 10_000,
        vatPct: 21,
        projectId: obra.id,
      },
    ],
  });
  await post(`/invoices/${factura.id}/aprobar`, {});
});
async function entrar(page: Page, tokens: AuthTokensDto) {
  page.setDefaultTimeout(20_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await page.goto('/riesgo-clientes');
}
const cabecera = (page: Page) =>
  page.getByRole('heading', { name: 'Riesgo de clientes y cobros' });
const dialogo = (page: Page) => page.getByRole('dialog');
const region = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });
const fila = (page: Page, tabla: string, texto = nombre) =>
  page
    .getByRole('table', { name: tabla, exact: true })
    .getByRole('row')
    .filter({ hasText: texto })
    .first();
const abrir = async (page: Page, tokens: AuthTokensDto) => {
  await entrar(page, tokens);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
};

test('propone un límite sin poder decidirlo y ve la exposición', async ({
  page,
}) => {
  await abrir(page, admin);
  await expect(fila(page, 'Exposición por cliente')).toContainText(
    '12.100,00 €',
  );
  await page.getByRole('button', { name: 'Proponer límite' }).click();
  const d = dialogo(page);
  const confirmar = d.getByRole('button', { name: 'Confirmar' });
  await expect(confirmar).toBeDisabled();
  await d.getByRole('combobox', { name: 'Cliente' }).selectOption(clienteId);
  // Tres decimales: el formulario no deja enviar.
  await d.getByLabel('Límite (€)').fill('10000,555');
  await d.getByRole('combobox', { name: 'Modo' }).selectOption('bloqueo');
  await d.getByLabel('Fecha de revisión').fill('2027-06-30');
  await d.getByLabel('Motivo').fill('Límite sintético de prueba');
  await expect(confirmar).toBeDisabled();
  await d.getByLabel('Límite (€)').fill('10.000,00');
  await confirmar.click();
  await expect(d).not.toBeVisible();
  const l = fila(page, 'Límites de riesgo');
  await expect(l).toContainText('10.000,00 €');
  await expect(l).toContainText('Otra persona debe decidir');
  await expect(l.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
});

test('otra persona aprueba el límite: queda superado, con alerta y simulación', async ({
  page,
}) => {
  await abrir(page, gerente);
  const l = fila(page, 'Límites de riesgo');
  await l.getByRole('button', { name: 'Aprobar' }).click();
  await expect(dialogo(page)).toContainText('10.000,00 €');
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(l).toContainText('aprobado');
  const x = fila(page, 'Exposición por cliente');
  await expect(x).toContainText('Límite superado (bloquea)');
  await expect(x).toContainText('121,00 %');
  await expect(
    region(page, 'Alertas de cobro')
      .getByRole('listitem')
      .filter({ hasText: nombre })
      .filter({ hasText: 'Límite superado' }),
  ).toContainText(/2\.?100,00 €/);
  await x.getByRole('button', { name: nombre }).click();
  const ficha = region(page, 'Ficha de riesgo del cliente');
  await expect(ficha).toContainText('Sin seguro de crédito vigente.');
  await ficha.getByLabel('Simular una operación nueva (€)').fill('5.000');
  await expect(ficha).toContainText('Con la operación nueva');
  await expect(ficha).toContainText('17.100,00 €');
});

test('reclama con intereses, prevé el cobro y registra el seguro', async ({
  page,
  request,
}) => {
  // Cada motor reclama un día posterior al último: no se reclama hacia atrás.
  const previas = (await (
    await request.get(`${api}/cobros/reclamaciones`, {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    })
  ).json()) as { fecha: string }[];
  const dia = new Date(`${previas[0]?.fecha ?? '2026-02-14'}T00:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() + 1);
  const fecha = dia.toISOString().slice(0, 10);
  await abrir(page, admin);
  await page.getByRole('button', { name: 'Ejecutar reclamaciones' }).click();
  const d = dialogo(page);
  await d.getByLabel('Fecha de reclamación').fill(fecha);
  await d.getByLabel('Tipo legal de demora (%)').fill('10,15');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  const cartas = region(page, 'Reclamaciones');
  await cartas.locator('summary').filter({ hasText: fecha }).click();
  await expect(
    cartas.getByRole('listitem').filter({ hasText: nombre }),
  ).toContainText('Ley 3/2004');

  await expect(fila(page, 'Previsión por cliente')).toContainText(
    '12.100,00 €',
  );

  await page.getByRole('button', { name: 'Registrar seguro' }).click();
  await d.getByRole('combobox', { name: 'Cliente' }).selectOption(clienteId);
  await d.getByLabel('Aseguradora').fill('Aseguradora sintética');
  await d.getByLabel('Número de póliza').fill(poliza);
  await d.getByLabel('Cobertura máxima (€)').fill('9.000');
  await d.getByLabel('Porcentaje cubierto (%)').fill('90');
  await d.getByLabel('Desde').fill('2026-01-01');
  await d.getByLabel('Hasta').fill('2099-12-31');
  await d.getByLabel('Plazo de aviso (días)').fill('60');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  await expect(fila(page, 'Seguro de crédito', poliza)).toContainText(
    '90,00 %',
  );
  await fila(page, 'Exposición por cliente')
    .getByRole('button', { name: nombre })
    .click();
  await expect(region(page, 'Ficha de riesgo del cliente')).toContainText(
    `Seguro ${poliza}`,
  );
});

test('lector sin acciones', async ({ page }) => {
  await abrir(page, lector);
  await expect(fila(page, 'Límites de riesgo')).toContainText('aprobado');
  for (const name of [
    'Proponer límite',
    'Ejecutar reclamaciones',
    'Registrar seguro',
  ])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
});

test('jefe de obra sin acceso', async ({ page }) => {
  await entrar(page, jefe);
  await expect(
    page.getByText('No tienes permiso para consultar el riesgo de clientes.'),
  ).toBeVisible({ timeout: 60_000 });
});
