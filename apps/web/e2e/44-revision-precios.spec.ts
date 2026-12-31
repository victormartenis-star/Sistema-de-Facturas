import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Cifras sintéticas (las del test de oro: Kt 1,035 sobre 150.000 €). Cada
// pasada usa códigos propios porque la base se conserva entre ejecuciones.
const clave = randomUUID().slice(0, 6).toUpperCase();
const obraCodigo = `OB67-${clave}`;
const cliente = `Administración sintética ${clave}`;
const referencia = `Fórmula sintética ${clave}`;
const [C, S, E] = ['C', 'S', 'E'].map((l) => `${l}${clave}`);
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let gerente2: AuthTokensDto;
let administracion: AuthTokensDto;
let jefe: AuthTokensDto;

const cabeceras = (t: AuthTokensDto, version?: number) => ({
  Authorization: `Bearer ${t.accessToken}`,
  'Idempotency-Key': randomUUID(),
  ...(version === undefined ? {} : { 'If-Match': `"${version}"` }),
});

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
      data: { email, password, fullName: 'Prueba revisión de precios' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const enviar = async (
    metodo: 'post' | 'put' | 'patch',
    ruta: string,
    data: object,
    version?: number,
  ): Promise<{ id: string; version: number }> => {
    const r = await request[metodo](`${api}${ruta}`, {
      headers: cabeceras(admin, version),
      data,
    });
    const texto = await r.text();
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${texto}`).toBe(true);
    return texto ? JSON.parse(texto) : { id: '', version: 0 };
  };
  const leer = async (ruta: string) => {
    const r = await request.get(`${api}${ruta}`, {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return r.json();
  };

  // Obra de 1.000.000 € con contrato firmado en enero de 2024 y una
  // certificación de marzo de 2026 al 35 %: 350.000 € a origen.
  const obra = await enviar('post', '/projects', {
    code: obraCodigo,
    name: `Obra sintética ${clave}`,
    contractAmount: 1_000_000,
  });
  const contacto = await enviar('post', '/contacts', {
    kind: 'cliente',
    legalName: cliente,
  });
  await enviar('post', '/contratos-obra', {
    projectId: obra.id,
    contactId: contacto.id,
    tipo: 'cliente',
    importe: 1_000_000,
    fechaFirma: '2024-01-10',
    retencionPct: 0,
  });
  const b = await enviar('post', `/projects/${obra.id}/budgets`, {
    name: 'Presupuesto sintético',
  });
  await enviar('post', `/budgets/${b.id}/items`, {
    code: `P-${clave}`,
    name: 'Partida sintética',
    unit: 'm2',
    unitPrice: 10,
    quantity: 80_000,
    level: 3,
  });
  const actual = await leer(`/budgets/${b.id}`);
  await enviar(
    'patch',
    `/budgets/${b.id}`,
    { status: 'activo' },
    actual.version,
  );
  await enviar('post', '/certifications', {
    projectId: obra.id,
    certDate: '2026-03-31',
    cumulativePct: 35,
  });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string, n = '') => {
    const correo = `${role}${n}-r67-${clave.toLowerCase()}@prueba.invalid`;
    const u = await enviar('post', '/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}${n} ${clave}`,
    });
    if (role === 'obra')
      await enviar('put', `/users/${u.id}/acceso-obras`, {
        projectIds: [obra.id],
      });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
  gerente2 = await usuario('gerente', '2');
  administracion = await usuario('administracion');
  jefe = await usuario('obra');
});

async function entrar(page: Page, tokens: AuthTokensDto, vista?: string) {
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
  await page.goto('/revision-precios');
  if (vista)
    await page
      .getByRole('navigation', { name: 'Apartados' })
      .getByRole('button', { name: vista, exact: true })
      .click();
}
const dialogo = (page: Page) => page.getByRole('dialog');
// La etiqueta envuelve el control: su texto incluye las opciones del select.
const campo = (page: Page, etiqueta: string) =>
  dialogo(page).getByLabel(
    new RegExp(`^${etiqueta.replace(/[.*+?^${}()|[\]\\%,]/g, '\\$&')}`),
  );
async function elegirContrato(page: Page) {
  await page
    .getByRole('combobox', { name: /^Contrato con el cliente/ })
    .selectOption({ label: `${obraCodigo} · ${cliente}` });
}
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest((r) => r.method() !== 'GET');
  await dialogo(page).getByRole('button', { name: texto, exact: true }).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}

test('índices, fórmula puesta en vigor por otra persona y revisión calculada', async ({
  page,
}) => {
  await entrar(page, administracion, 'Índices oficiales');
  await page.getByRole('button', { name: 'Importar índices' }).click();
  await campo(page, 'Fuente').fill('Serie sintética de pruebas');
  await campo(page, 'Valores').fill(
    [
      `${C}; 2023-12; 1,2; definitivo`,
      `${S}; 2023-12; 2; definitivo`,
      `${E}; 2023-12; 1,5; definitivo`,
      `${C}; 2026-03; 1,32; definitivo`,
      `${S}; 2026-03; 2,3; definitivo`,
      `${E}; 2026-03; 1,35`,
    ].join('\n'),
  );
  expect((await enviar(page, 'Importar'))['if-match']).toBeUndefined();
  await page.getByLabel('Índice', { exact: true }).fill(E);
  await expect(page.getByTestId(`indice-${E}-2026-03`)).toContainText(
    'Provisional',
  );

  // Gerente prepara la fórmula; no puede ponerla en vigor él mismo.
  const g = await page.context().newPage();
  await entrar(g, gerente);
  await elegirContrato(g);
  await g.getByRole('button', { name: 'Nueva fórmula' }).click();
  await campo(g, 'Referencia').fill(referencia);
  await campo(g, 'Términos').fill(`${C}; 15\n${S}; 20\n${E}; 10`);
  await campo(g, 'Parte fija').fill('50');
  await expect(
    dialogo(g).getByRole('button', { name: 'Guardar', exact: true }),
  ).toBeDisabled();
  await campo(g, 'Parte fija').fill('55');
  await campo(g, 'Mes base').fill('2023-12');
  await campo(g, 'Formalización').fill('2024-01-10');
  await enviar(g, 'Guardar');
  const fila = g.getByTestId(`formula-${referencia}`);
  await expect(fila).toContainText('Borrador');
  await fila.getByRole('button', { name: 'Poner en vigor' }).click();
  await expect(fila).toContainText('Borrador');

  const g2 = await page.context().newPage();
  await entrar(g2, gerente2);
  await elegirContrato(g2);
  const fila2 = g2.getByTestId(`formula-${referencia}`);
  const activar = g2.waitForRequest((r) => r.url().endsWith('/activar'));
  await fila2.getByRole('button', { name: 'Poner en vigor' }).click();
  expect((await activar).headers()['if-match']).toBe('"1"');
  await expect(fila2).toContainText('Vigente');

  // Administración calcula la revisión de la certificación pendiente.
  await entrar(page, administracion);
  await elegirContrato(page);
  await page.getByRole('button', { name: 'Calcular revisión' }).click();
  const revision = page.getByTestId('revision-2026-03');
  await expect(revision).toContainText('1,035');
  await expect(revision).toContainText('5250,00');
  await expect(revision).toContainText('Índices provisionales');
  await expect(
    page.getByRole('button', { name: 'Calcular revisión' }),
  ).toHaveCount(0);
  // Administración no pone fórmulas en vigor ni las anula.
  await expect(
    page.getByRole('button', { name: 'Poner en vigor' }),
  ).toHaveCount(0);

  // Garantías: la definitiva es el 5 % de 1.000.000 € y no hay avales.
  const garantias = page.getByRole('region', { name: 'Garantías' });
  await expect(garantias).toContainText('50.000,00');
  await expect(garantias).toContainText('Sin avales en este contrato.');
});

test('clasificación del contratista y requisito para licitar', async ({
  page,
}) => {
  await entrar(page, gerente, 'Clasificación');
  await page.getByRole('button', { name: 'Registrar clasificación' }).click();
  await campo(page, 'Grupo').fill('C');
  await campo(page, 'Subgrupo').fill('2');
  await campo(page, 'Categoría').fill('3');
  await campo(page, 'Fecha de resolución').fill('2025-01-01');
  await campo(page, 'Caducidad').fill('2099-01-01');
  await enviar(page, 'Registrar');
  await expect(page.getByTestId('clasificacion-C2')).toContainText('Vigente');

  await page.getByLabel('Grupo (A–K)').fill('C');
  await page.getByLabel('Subgrupo', { exact: true }).fill('2');
  await page.getByLabel('Valor estimado sin IVA (€)').fill('600.000');
  await page.getByLabel('Plazo (meses)').fill('12');
  await expect(page.getByTestId('requisito')).toContainText('categoría 3');
  await expect(page.getByTestId('requisito')).toContainText('Cumplimos.');
  await page.getByLabel('Valor estimado sin IVA (€)').fill('3.000.000');
  await expect(page.getByTestId('requisito')).toContainText('No cumplimos.');

  // Administración consulta pero no registra la clasificación.
  const a = await page.context().newPage();
  await entrar(a, administracion, 'Clasificación');
  await expect(a.getByTestId('clasificacion-C2')).toBeVisible();
  await expect(
    a.getByRole('button', { name: 'Registrar clasificación' }),
  ).toHaveCount(0);
});

test('el jefe de obra consulta la revisión sin escribir ni ver garantías', async ({
  page,
}) => {
  await entrar(page, jefe);
  await elegirContrato(page);
  await expect(page.getByTestId(`formula-${referencia}`)).toContainText(
    'Vigente',
  );
  await expect(page.getByTestId('revision-2026-03')).toContainText('5250,00');
  await expect(page.getByRole('heading', { name: 'Garantías' })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Intereses de demora' }),
  ).toHaveCount(0);
  for (const boton of ['Nueva fórmula', 'Anular', 'Facturar', 'Corregir'])
    await expect(page.getByRole('button', { name: boton })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: 'Índices oficiales', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Importar índices' }),
  ).toHaveCount(0);
});
