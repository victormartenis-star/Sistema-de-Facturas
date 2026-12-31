import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Datos sintéticos con códigos propios por pasada: la base se conserva.
const clave = randomUUID().slice(0, 6).toUpperCase();
const codigo = `PF69-${clave}`;
const codigoGerente = `PFG69-${clave}`;
let administracion: AuthTokensDto;
let gerente: AuthTokensDto;
let jefe: AuthTokensDto;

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
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const registro = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba plan financiero' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  const admin = await login(email, password);
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-p69-${clave.toLowerCase()}@prueba.invalid`;
    const r = await request.post(`${api}/users`, {
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Idempotency-Key': randomUUID(),
      },
      data: {
        email: correo,
        password: contrasena,
        role,
        fullName: `Prueba ${role} ${clave}`,
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return login(correo, contrasena);
  };
  administracion = await usuario('administracion');
  gerente = await usuario('gerente');
  jefe = await usuario('obra');
});

async function entrar(page: Page, tokens: AuthTokensDto) {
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
  await page.goto('/plan-financiero');
}
const dialogo = (page: Page) => page.getByRole('dialog');
// La etiqueta envuelve el control: su texto incluye las opciones del select.
const campo = (page: Page, etiqueta: string) =>
  dialogo(page).getByLabel(
    new RegExp(`^${etiqueta.replace(/[.*+?^${}()|[\]\\%,/]/g, '\\$&')}`),
  );
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest((r) => r.method() !== 'GET');
  await dialogo(page).getByRole('button', { name: texto, exact: true }).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}
async function abrir(page: Page, cod = codigo) {
  await page.getByRole('button', { name: `Abrir ${cod}`, exact: true }).click();
  await expect(
    page.getByRole('heading', { name: new RegExp(cod) }),
  ).toBeVisible();
}
const pestana = (page: Page, nombre: string) =>
  page
    .getByRole('navigation', { name: 'Apartados del plan' })
    .getByRole('button', { name: nombre, exact: true })
    .click();

test('presupuesto con sugerencias del ERP, corrección, escenario, simulación y comparativa', async ({
  page,
}) => {
  await entrar(page, administracion);
  await page.getByRole('button', { name: 'Nuevo plan' }).click();
  await campo(page, 'Código').fill(codigo);
  await campo(page, 'Nombre').fill(`Presupuesto sintético ${clave}`);
  await campo(page, 'Primer mes').fill('2027-01');
  await dialogo(page)
    .getByRole('button', { name: 'Sugerir desde el ERP' })
    .click();
  await expect(dialogo(page).getByTestId('fuentes')).toBeVisible();
  await campo(page, 'Ventas sin IVA').fill('100.000');
  await campo(page, 'Coste de ventas').fill('60');
  await campo(page, 'Personal mensual').fill('15.000');
  await campo(page, 'Estructura mensual').fill('5.000');
  await campo(page, 'Amortización mensual').fill('0');
  await campo(page, 'Tipo de interés').fill('0');
  await campo(page, 'Caja mínima exigida').fill('0');
  await campo(page, 'Cobro a clientes').fill('400');
  await expect(
    dialogo(page).getByRole('button', {
      name: 'Crear y calcular',
      exact: true,
    }),
  ).toBeDisabled();
  await campo(page, 'Cobro a clientes').fill('30');
  await campo(page, 'Pago a proveedores').fill('30');
  expect((await enviar(page, 'Crear y calcular'))['if-match']).toBeUndefined();

  await abrir(page);
  await expect(page.getByTestId('kpi-ventas')).toContainText('1.200.000,00');
  await expect(
    page.getByRole('region', { name: 'Cuenta de resultados' }),
  ).toContainText('2027-12');
  // El balance cuadra todos los meses.
  await page
    .getByRole('combobox', { name: /^Estado financiero/ })
    .selectOption('balance');
  const balance = page.getByRole('region', { name: 'Balance' });
  await expect(balance.locator('tbody tr')).toHaveCount(12);
  for (const fila of await balance.locator('tbody tr').all())
    await expect(fila.locator('td').last()).toHaveText('0,00 €');
  // Administración prepara pero no aprueba.
  await expect(
    page.getByRole('button', { name: 'Aprobar presupuesto' }),
  ).toHaveCount(0);

  // Corrección del borrador con If-Match.
  await page.getByRole('button', { name: 'Corregir palancas' }).click();
  await expect(campo(page, 'Ventas sin IVA')).toHaveValue('100000,00');
  await campo(page, 'Ventas sin IVA').fill('110.000');
  expect((await enviar(page, 'Guardar y recalcular'))['if-match']).toBe('"1"');
  await expect(page.getByTestId('kpi-ventas')).toContainText('1.320.000,00');

  // Escenario pesimista derivado.
  await page.getByRole('button', { name: 'Añadir escenario' }).click();
  await enviar(page, 'Crear y calcular');
  await pestana(page, 'Escenarios');
  const esc = page.getByRole('region', { name: 'Escenarios' });
  await expect(esc).toContainText('Pesimista');
  await expect(esc).toContainText(`${codigo}-PES`);

  // Simulación: no guarda nada.
  await pestana(page, 'Simulación y tensión');
  await page.getByLabel('Importe (€)', { exact: true }).fill('10.000');
  await page.getByLabel('Mes (AAAA-MM)', { exact: true }).fill('2027-06');
  await page.getByRole('button', { name: 'Añadir decisión' }).click();
  await expect(
    page.getByRole('list', { name: 'Decisiones añadidas' }),
  ).toContainText('Dividendo de 10.000,00 € en 2027-06');
  await page.getByLabel('Caída de ventas (%)', { exact: true }).fill('20');
  const sim = page.waitForRequest((r) => r.url().endsWith('/simular'));
  await page.getByRole('button', { name: 'Simular (no guarda nada)' }).click();
  expect((await sim).headers()['idempotency-key']).toBeUndefined();
  await expect(page.getByTestId('sim-efecto-caja')).toContainText('10.000,00');
  await expect(
    page.getByRole('region', { name: 'Pruebas de tensión' }),
  ).toContainText('Caída de ventas');

  await pestana(page, 'Comparativa');
  await expect(
    page.getByRole('region', { name: 'Real, presupuesto y forecast' }),
  ).toContainText('1.320.000,00');

  // Sin un cierre dentro del plan no se reestima.
  await page.getByRole('button', { name: 'Reestimar tras el cierre' }).click();
  await dialogo(page)
    .getByRole('button', { name: 'Reestimar', exact: true })
    .click();
  await expect(
    page.getByText(/ningún mes cerrado|tiene que estar entre/).first(),
  ).toBeVisible();
});

test('dirección aprueba y congela; quien prepara no aprueba; permisos', async ({
  page,
  request,
}) => {
  // Gerente aprueba el plan que preparó administración.
  await entrar(page, gerente);
  await abrir(page);
  await page.getByRole('button', { name: 'Aprobar presupuesto' }).click();
  expect((await enviar(page, 'Aprobar y congelar'))['if-match']).toBe('"2"');
  await expect(page.getByTestId('congelado')).toBeVisible();
  await expect(page.getByText('Aprobado (congelado)')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Corregir palancas' }),
  ).toHaveCount(0);

  // Un plan que prepara el propio gerente no lo puede aprobar él (SoD).
  const r = await request.post(`${api}/plan-financiero`, {
    headers: {
      Authorization: `Bearer ${gerente.accessToken}`,
      'Idempotency-Key': randomUUID(),
    },
    data: {
      codigo: codigoGerente,
      nombre: `Presupuesto de gerencia ${clave}`,
      tipo: 'presupuesto',
      inicio: '2027-01',
      meses: 12,
      palancas: {
        ventas: Array.from({ length: 12 }, () => '5000000'),
        costeVentasPb: 6_000,
        personalMensualCentimos: '0',
        estructuraMensualCentimos: '0',
        amortizacionMensualCentimos: '0',
        pmcDias: 30,
        pmpDias: 30,
        tipoInteresPb: 0,
        amortizacionDeudaMensualCentimos: '0',
      },
    },
  });
  expect(r.status(), await r.text()).toBe(201);
  await page.getByRole('button', { name: '← Volver a los planes' }).click();
  await abrir(page, codigoGerente);
  await page.getByRole('button', { name: 'Aprobar presupuesto' }).click();
  await dialogo(page)
    .getByRole('button', { name: 'Aprobar y congelar', exact: true })
    .click();
  await expect(
    page.getByText('El presupuesto lo aprueba quien no lo preparó').first(),
  ).toBeVisible();

  // El jefe de obra no entra en el plan financiero.
  const j = await page.context().newPage();
  await entrar(j, jefe);
  await expect(
    j.getByRole('alert').filter({ hasText: 'plan financiero' }),
  ).toContainText('No tienes permiso para consultar el plan financiero.');
});
