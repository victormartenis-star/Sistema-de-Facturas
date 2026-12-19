import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Datos sintéticos con un año y una referencia propios por pasada: la base
// se conserva entre pasadas y la plantilla de un mes es de toda la empresa.
const clave = randomUUID().slice(0, 6).toUpperCase();
const anio = String(2040 + Math.floor(Math.random() * 50));
const periodo = `${anio}-04`;
const referencia = `NOM58-${clave}`;
const nombre = `Trabajador P58 ${clave}`;
let administracion: AuthTokensDto;
let gerente: AuthTokensDto;
let lector: AuthTokensDto;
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
      data: { email, password, fullName: 'Prueba personal' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  const admin = await login(email, password);
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-p58-${clave.toLowerCase()}@prueba.invalid`;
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
  lector = await usuario('lector');
  jefe = await usuario('obra');
  const t = await request.post(`${api}/trabajadores`, {
    headers: { Authorization: `Bearer ${admin.accessToken}` },
    data: {
      nombre,
      fechaAlta: '2020-01-01',
      sexo: 'M',
      jornadaPb: 5_000,
      tipoContrato: 'temporal',
    },
  });
  expect(t.ok(), await t.text()).toBe(true);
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
  await page.goto('/personal');
  await page.getByLabel('Ejercicio').fill(anio);
  await page.getByLabel('Mes de la plantilla').fill(periodo);
}
const dialogo = (page: Page) => page.getByRole('dialog');
const fila = (page: Page, tabla: string, texto: string) =>
  page
    .getByRole('region', { name: tabla, exact: true })
    .getByRole('row', { name: texto });

test('administración calcula la plantilla, importa la nómina y ve el detalle; no anula la suya', async ({
  page,
}) => {
  await entrar(page, administracion);
  const calculo = page.waitForRequest((r) => r.method() === 'POST');
  await page.getByRole('button', { name: 'Calcular plantilla' }).click();
  expect((await calculo).headers()['idempotency-key']).toBeTruthy();
  // Media jornada todo el mes: 0,50 FTE.
  await expect(
    fila(page, 'Plantilla por trabajador', nombre).getByRole('cell').nth(4),
  ).toHaveText('0,50');
  await expect(
    page.getByRole('button', { name: 'Recalcular plantilla' }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: `Importar nómina de ${periodo}` })
    .click();
  const d = dialogo(page);
  await d.getByLabel('Referencia').fill(referencia);
  const celda = (c: string) => d.getByLabel(`${c} de ${nombre}`);
  await celda('Devengado €').fill('1.000');
  await celda('SS empresa €').fill('320');
  await celda('SS trabajador €').fill('63,50');
  await celda('IRPF €').fill('100');
  await celda('Horas pagadas').fill('80');
  await celda('Horas de ausencia').fill('4');
  await expect(
    d
      .getByRole('row', { name: new RegExp(nombre) })
      .getByRole('cell')
      .last(),
  ).toHaveText(/836,50/);
  await d.getByLabel(/^Notas/).fill(`Nota sintética ${clave}`);
  const alta = page.waitForRequest((r) => r.method() === 'POST');
  await d
    .getByRole('button', { name: 'Registrar nómina', exact: true })
    .click();
  const cab = (await alta).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  expect(cab['if-match']).toBeUndefined();
  await expect(d).toHaveCount(0);
  const linea = fila(page, 'Nóminas', referencia);
  await expect(linea).toContainText('Registrada');
  await expect(linea).toContainText(/1\.?320,00/);

  // Indicadores del año: solo esta nómina, cuadrada con el mayor.
  await expect(page.getByTestId('kpi-coste')).toContainText(/1\.?320,00/);
  await expect(page.getByTestId('kpi-absentismo')).toContainText('5,00 %');
  await expect(page.getByText('Nóminas cuadradas con el mayor')).toBeVisible();

  // Detalle con datos personales.
  await page.getByRole('button', { name: `Ver ${referencia}` }).click();
  await expect(dialogo(page)).toContainText(`Nota sintética ${clave}`);
  await expect(
    dialogo(page).getByRole('row', { name: new RegExp(nombre) }),
  ).toBeVisible();
  await dialogo(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialogo(page)).toHaveCount(0);

  // Quien la registró no puede anularla (SoD).
  await page.getByRole('button', { name: `Anular ${referencia}` }).click();
  await dialogo(page)
    .getByLabel(/^Motivo/)
    .fill('Prueba sintética de segregación');
  await dialogo(page)
    .getByRole('button', { name: 'Anular nómina', exact: true })
    .click();
  await expect(dialogo(page).getByRole('alert')).toContainText(
    /otra persona|segregación|registró/i,
  );
});

test('el lector ve agregados sin datos personales ni acciones', async ({
  page,
}) => {
  await entrar(page, lector);
  await expect(page.getByTestId('kpi-coste')).toContainText(/1\.?320,00/);
  await expect(page.getByTestId('kpi-plantilla-fte')).toBeVisible();
  await expect(fila(page, 'Nóminas', referencia)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Plantilla por trabajador' }),
  ).toHaveCount(0);
  await expect(page.getByText(nombre)).toHaveCount(0);
  await expect(page.getByText(`Nota sintética ${clave}`)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Calcular plantilla|Importar nómina/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: `Ver ${referencia}` }),
  ).toHaveCount(0);
});

test('dirección anula la nómina con If-Match y el jefe de obra no entra', async ({
  page,
}) => {
  await entrar(page, gerente);
  await page.getByRole('button', { name: `Anular ${referencia}` }).click();
  await dialogo(page)
    .getByLabel(/^Motivo/)
    .fill('Importación sintética con error');
  const anula = page.waitForRequest((r) => r.method() === 'POST');
  await dialogo(page)
    .getByRole('button', { name: 'Anular nómina', exact: true })
    .click();
  const cab = (await anula).headers();
  expect(cab['if-match']).toBe('"1"');
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  await expect(fila(page, 'Nóminas', referencia)).toContainText('Anulada');
  await expect(
    page.getByRole('button', { name: `Anular ${referencia}` }),
  ).toHaveCount(0);

  const otra = await page
    .context()
    .browser()!
    .newContext({
      baseURL: origen,
      storageState: { cookies: [], origins: [] },
    });
  const p2 = await otra.newPage();
  await p2.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens: jefe, origen },
  );
  await p2.goto('/personal');
  await expect(
    p2.getByText('No tienes permiso para consultar el personal'),
  ).toBeVisible();
  await otra.close();
});
