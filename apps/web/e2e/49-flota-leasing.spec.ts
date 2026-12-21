import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

// Datos sintéticos (ninguno de DINTEL ni de FIX); cada motor usa los suyos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
const referencia = `LEA42-${clave}`;
const nombreEquipo = `Excavadora sintética ${clave}`;
let admin: AuthTokensDto,
  gerente: AuthTokensDto,
  lector: AuthTokensDto,
  jefe: AuthTokensDto;
let equipoId: string;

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
      data: { email, password, fullName: 'Prueba flota' },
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
  equipoId = (await post('/equipos', { nombre: nombreEquipo })).id;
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
  await page.goto('/flota-leasing');
}
const cabecera = (page: Page) =>
  page.getByRole('heading', { name: 'Flota y leasing', exact: true });
const dialogo = (page: Page) => page.getByRole('dialog');
const contratos = (page: Page) =>
  page.getByRole('region', { name: 'Contratos de leasing' });
const estudios = (page: Page) =>
  page.getByRole('region', { name: 'Estudios de leasing' });
const filaContrato = (page: Page) =>
  contratos(page).getByRole('row').filter({ hasText: referencia }).first();
const filaEstudio = (page: Page) =>
  estudios(page)
    .getByRole('row')
    .filter({ hasText: `del leasing ${referencia}` })
    .first();

test('alta de leasing con cuadro y estudio de cancelación sin aprobación propia', async ({
  page,
}) => {
  await entrar(page, admin);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Alta de leasing' }).click();
  const d = dialogo(page);
  await expect(d.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  await d.getByLabel('Referencia del contrato').fill(referencia);
  await d.getByRole('combobox', { name: 'Equipo' }).selectOption(equipoId);
  await d.getByLabel('Primera cuota').fill('2026-01-15');
  await d.getByLabel('Plazo (meses)').fill('48');
  // Decimales: el formulario no deja enviar.
  await d.getByLabel('Principal (céntimos)').fill('6000000.5');
  await d.getByLabel('Tipo de interés (pb)').fill('450');
  await expect(d.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  await d.getByLabel('Principal (céntimos)').fill('6000000');
  await d.getByLabel('Opción de compra (céntimos)').fill('600000');
  await d.getByLabel('Comisión de cancelación (pb)').fill('100');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  await expect(filaContrato(page)).toContainText('vigente');

  await filaContrato(page).getByRole('button', { name: referencia }).click();
  const cuadro = page.getByRole('region', { name: 'Cuadro de amortización' });
  await expect(cuadro).toContainText(`Cuadro de ${referencia}`);
  await expect(cuadro).toContainText('4,50 %');
  await expect(cuadro.getByRole('row')).toHaveCount(50);

  await filaContrato(page)
    .getByRole('button', { name: 'Estudiar cancelación' })
    .click();
  await d.getByLabel('Fecha de cancelación').fill('2026-06-20');
  await d.getByLabel('Rentabilidad de la caja (pb)').fill('100');
  await d.getByLabel('Caja disponible (céntimos)').fill('50000000');
  await d.getByLabel('Colchón mínimo de caja (céntimos)').fill('10000000');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  await expect(filaEstudio(page)).toContainText('propuesto');
  await expect(filaEstudio(page)).toContainText('Otra persona debe decidir');
  await expect(
    filaEstudio(page).getByRole('button', { name: 'Aprobar', exact: true }),
  ).toHaveCount(0);
});

test('otra persona aprueba la cancelación y el contrato queda cancelado', async ({
  page,
}) => {
  await entrar(page, gerente);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
  await expect(filaEstudio(page)).toContainText('cancelar');
  await filaEstudio(page)
    .getByRole('button', { name: 'Aprobar', exact: true })
    .click();
  await expect(dialogo(page)).toContainText(
    'Al aprobarlo se cancela el contrato',
  );
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(filaEstudio(page)).toContainText('aprobado');
  await expect(filaContrato(page)).toContainText('cancelado');
});

test('coste por hora, previsión y seguros de flota del equipo', async ({
  page,
}) => {
  await entrar(page, admin);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
  const coste = page.getByRole('region', {
    name: 'Coste por hora y revisiones del equipo',
  });
  await coste.getByRole('combobox', { name: 'Equipo' }).selectOption(equipoId);
  await coste.getByLabel('Desde').fill('2026-01-01');
  await coste.getByLabel('Hasta').fill('2026-06-30');
  await coste.getByLabel('Margen (pb)').fill('1000');
  await expect(coste).toContainText('Intereses del leasing');
  await expect(coste).toContainText('Tarifa con margen (obras y ofertas)');
  await expect(coste).toContainText('Sin planes de mantenimiento activos.');
  const seguros = page.getByRole('region', { name: 'Seguros de flota' });
  await expect(
    seguros.getByRole('row').filter({ hasText: nombreEquipo }),
  ).toContainText('No');
  await expect(seguros).toContainText('Equipos sin seguro vigente');
});

test('lector sin acciones y jefe de obra sin acceso', async ({ page }) => {
  await entrar(page, lector);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
  await expect(filaContrato(page)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Alta de leasing' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Estudiar cancelación' }),
  ).toHaveCount(0);
  await page.evaluate(() => localStorage.clear());
  await entrar(page, jefe);
  await expect(
    page.getByText('No tienes permiso para consultar la flota y el leasing.'),
  ).toBeVisible({ timeout: 60_000 });
});
