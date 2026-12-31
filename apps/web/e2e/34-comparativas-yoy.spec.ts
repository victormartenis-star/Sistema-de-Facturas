import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 120_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
let admin: AuthTokensDto;
let jefe: AuthTokensDto;
let obra: string;
let centro: string;
let ajena: string;

// Cada pasada tiene su obra, incluso al compartir empresa entre navegadores.
// Las líneas de banco no se imputan a la obra.
test.beforeAll(async ({ request }) => {
  const clave = randomUUID().slice(0, 8);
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
      data: { email, password, fullName: 'Prueba de comparativas' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  async function crear(ruta: string, data: object) {
    const r = await request.post(`${api}${ruta}`, {
      headers: { ...auth, 'Idempotency-Key': randomUUID() },
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return (await r.json()) as { id: string };
  }
  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  obra = (
    await crear('/projects', { code: `YOY-${clave}`, name: 'Obra comparativa' })
  ).id;
  ajena = (
    await crear('/projects', { code: `EXT-${clave}`, name: 'Otra obra' })
  ).id;
  centro = (
    await crear('/control-analitico/centros', {
      codigo: `C${clave}`,
      nombre: 'Centro de comparativas',
      obraId: obra,
    })
  ).id;
  for (const [fecha, cuenta, importe] of [
    ['2031-01-03', '6291', 3],
    ['2031-02-03', '6291', 1],
    ['2032-01-03', '6291', 2],
    ['2032-02-03', '6291', 4],
    ['2032-03-03', '6291', 20],
    ['2032-02-04', '6299', 5],
    ['2032-01-04', '6292', 1],
  ] as const) {
    await crear('/contabilidad/asientos', {
      fecha,
      concepto: `Gasto sintético ${clave}`,
      lineas: [
        { cuenta, debe: importe, projectId: obra },
        { cuenta: '5720', haber: importe },
      ],
    });
  }
  await crear('/contabilidad/asientos', {
    fecha: '2031-01-05',
    concepto: 'Base con movimiento y neto cero',
    lineas: [
      { cuenta: '6292', debe: 1, projectId: obra },
      { cuenta: '6292', haber: 1, projectId: obra },
    ],
  });
  const correo = `yoy-${clave}@prueba.invalid`;
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = await crear('/users', {
    email: correo,
    password: contrasena,
    role: 'obra',
    fullName: 'Prueba de obra',
  });
  const acceso = await request.put(`${api}/users/${usuario.id}/acceso-obras`, {
    headers: auth,
    data: { projectIds: [obra] },
  });
  expect(acceso.status()).toBe(204);
  jefe = await login(correo, contrasena);
});

async function abrir(page: Page, tokens: AuthTokensDto) {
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
  await page.goto('/analisis-financiero');
  await expect(
    page.getByRole('heading', { name: 'Análisis financiero' }),
  ).toBeVisible();
  await page.getByLabel('Ejercicio').fill('2032');
  await page.getByLabel('Mes de corte').selectOption('2');
}

const fila = (page: Page, texto: string) =>
  page.getByRole('row').filter({ hasText: texto }).getByRole('cell');

test('YoY por obra y PyG por epígrafe y centro conservan el signo, el mes y el YTD', async ({
  page,
}) => {
  await abrir(page, admin);
  await expect(
    page.getByRole('link', { name: 'Análisis financiero' }),
  ).toHaveAttribute('href', '/analisis-financiero');
  await page
    .getByRole('combobox', { name: 'Obra', exact: true })
    .selectOption(obra);
  await page.getByLabel('Grupo', { exact: true }).fill('62');
  await page.getByLabel('Cuenta exacta').fill('6291');
  await expect(fila(page, 'Febrero')).toHaveText([
    '1,00 €',
    '4,00 €',
    '+3,00 €',
    '+300,00 %',
    'Comparable',
  ]);
  await expect(fila(page, 'Acum. YTD')).toHaveText([
    '4,00 €',
    '6,00 €',
    '+2,00 €',
    '+50,00 %',
    'Comparable',
  ]);
  await page.getByLabel('Mostrar todos los meses').check();
  await expect(fila(page, 'Enero')).toHaveText([
    '3,00 €',
    '2,00 €',
    '−1,00 €',
    '−33,33 %',
    'Comparable',
  ]);
  await page.getByRole('button', { name: 'PyG comparable' }).click();
  await page
    .getByRole('combobox', { name: 'Epígrafe', exact: true })
    .selectOption('otrosGastosExplotacion');
  await expect(fila(page, 'Acum. YTD')).toHaveText([
    '−4,00 €',
    '−6,00 €',
    '−2,00 €',
    '−50,00 %',
    'Comparable',
  ]);
  const respuesta = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === '/analisis-financiero/pyg' &&
      url.searchParams.get('centro') === centro &&
      r.request().method() === 'GET'
    );
  });
  await page
    .getByRole('combobox', { name: 'Centro de coste', exact: true })
    .selectOption(centro);
  const r = await respuesta;
  expect(r.status()).toBe(200);
  expect(new URL(r.url()).searchParams.has('obra')).toBe(false);
  expect(r.request().headers()['if-match']).toBeUndefined();
  await expect(fila(page, 'Febrero')).toHaveText([
    '−1,00 €',
    '−4,00 €',
    '−3,00 €',
    '−300,00 %',
    'Comparable',
  ]);
});

test('629 distingue base cero, sin base y acumulado parcial sin anualización', async ({
  page,
}) => {
  await abrir(page, admin);
  await page
    .getByRole('combobox', { name: 'Obra', exact: true })
    .selectOption(obra);
  await page.getByLabel('Agrupación').selectOption('629');
  const subcuenta = page.getByLabel('Subcuenta 629');
  await subcuenta.selectOption('6299');
  await expect(fila(page, 'Febrero')).toHaveText([
    '—',
    '5,00 €',
    '—',
    '—',
    'Sin base anterior',
  ]);
  await expect(fila(page, 'Acum. YTD')).toHaveText([
    '—',
    '—',
    '—',
    '—',
    /Sin base anterior/,
  ]);
  await page.getByLabel('Mes de corte').selectOption('3');
  await expect(subcuenta).toHaveValue('6299');
  await subcuenta.selectOption('6291');
  await expect(fila(page, 'Marzo')).toHaveText([
    '—',
    '20,00 €',
    '—',
    '—',
    'Sin base anterior',
  ]);
  await expect(fila(page, 'Acum. YTD')).toHaveText([
    '—',
    '26,00 €',
    '—',
    '—',
    /Parcial.*2031 · Mar/,
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  const tabla = page.getByRole('region', {
    name: 'Comparativa mensual y acumulada',
  });
  await expect(tabla.getByText('Parcial', { exact: true })).toBeVisible();
  expect(await tabla.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.getByLabel('Mes de corte').selectOption('1');
  await subcuenta.selectOption('6292');
  await expect(fila(page, 'Enero')).toHaveText([
    '0,00 €',
    '1,00 €',
    '+1,00 €',
    /Base cero/,
    'Comparable',
  ]);
  await expect(page.getByRole('table')).not.toContainText('0,00 %');
  await page.getByLabel('Grupo', { exact: true }).fill('7');
  await expect(
    page.getByText('El desglose solo admite subcuentas 6291–6299'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('obra no consulta PyG ni catálogos generales y solo ve su centro', async ({
  page,
  request,
}) => {
  const consultas: URL[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (r.method() === 'GET' && u.origin === new URL(api).origin)
      consultas.push(u);
  });
  await abrir(page, jefe);
  await expect(
    page.getByRole('button', { name: 'PyG comparable' }),
  ).toHaveCount(0);
  await expect(page.getByText(/Selecciona una de tus obras/)).toBeVisible();
  const obras = page.getByRole('combobox', { name: 'Obra', exact: true });
  await obras.selectOption(obra);
  await expect(obras.locator(`option[value="${ajena}"]`)).toHaveCount(0);
  await page
    .getByRole('combobox', { name: 'Centro de coste', exact: true })
    .selectOption(centro);
  await page.getByLabel('Cuenta exacta').fill('6291');
  await expect(fila(page, 'Acum. YTD')).toHaveText([
    '4,00 €',
    '6,00 €',
    '+2,00 €',
    '+50,00 %',
    'Comparable',
  ]);
  expect(
    consultas.some((u) =>
      ['/control-analitico/centros', '/analisis-financiero/pyg'].includes(
        u.pathname,
      ),
    ),
  ).toBe(false);
  const yoy = consultas.filter(
    (u) => u.pathname === '/analisis-financiero/yoy',
  );
  expect(yoy.some((u) => u.searchParams.get('centro') === centro)).toBe(true);
  for (const { searchParams: q } of yoy) {
    expect(q.get('obra') === obra || q.get('centro') === centro).toBe(true);
    expect(q.has('obra') && q.has('centro')).toBe(false);
  }
  const r = await request.get(
    `${api}/analisis-financiero/pyg?ejercicio=2032&mes=2&obra=${obra}`,
    {
      headers: { Authorization: `Bearer ${jefe.accessToken}` },
    },
  );
  expect(r.status()).toBe(403);
  expect(r.headers()['content-type']).toContain('application/problem+json');
  expect(r.headers()['x-request-id']).toBeTruthy();
  expect(await r.json()).toMatchObject({ errorCode: 'PERMISSION_DENIED' });
});
