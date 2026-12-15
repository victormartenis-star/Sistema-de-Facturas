import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  ratiosLiquidezDtoSchema,
  type AuthTokensDto,
  type OfertaProntoPagoDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 150_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Un ejercicio par y lejano por pasada. El impar anterior no tiene asientos,
// así que no falta su apertura, y los navegadores no comparten saldos.
const ejercicio = 2042 + 2 * randomInt(0, 28);
const corte = `${ejercicio}-03-31`;
const diasDesde = (fecha: string) =>
  (Date.parse(corte) - Date.parse(fecha)) / 86_400_000;
const clave = randomUUID().slice(0, 6).toUpperCase();
const vencida = `LQ-${clave}-A`;
const futura = `LQ-${clave}-B`;
const proveedor = `Proveedor ${clave}`;
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let jefe: AuthTokensDto;
let obra: string;
let ajena: string;
let tercero: string;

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
      data: { email, password, fullName: 'Prueba de liquidez' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  async function crear<T = { id: string }>(ruta: string, data: object) {
    const r = await request.post(`${api}${ruta}`, {
      headers: { ...auth, 'Idempotency-Key': randomUUID() },
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${await r.text()}`).toBe(
      true,
    );
    return (await r.json()) as T;
  }
  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  obra = (
    await crear('/projects', { code: `LQ-${clave}`, name: 'Obra liquidez' })
  ).id;
  ajena = (await crear('/projects', { code: `LX-${clave}`, name: 'Otra obra' }))
    .id;
  tercero = (
    await crear('/contacts', { kind: 'proveedor', legalName: proveedor })
  ).id;
  await crear('/contabilidad/asientos', {
    fecha: `${ejercicio}-01-02`,
    concepto: 'Aportación sintética',
    lineas: [
      { cuenta: '5720', debe: 1000 },
      { cuenta: '1000', haber: 1000 },
    ],
  });
  // El banco no se imputa a la obra, así que su parte del mayor no cuadra.
  await crear('/contabilidad/asientos', {
    fecha: `${ejercicio}-01-03`,
    concepto: 'Gasto sintético',
    lineas: [
      { cuenta: '6291', debe: 10, projectId: obra },
      { cuenta: '5720', haber: 10 },
    ],
  });
  for (const [numero, precio, issueDate, dueDate] of [
    [vencida, 100, `${ejercicio}-01-02`, `${ejercicio}-02-15`],
    [futura, 200, `${ejercicio}-03-20`, `${ejercicio}-05-01`],
  ] as const) {
    const pedido = await crear<{ id: string; lineas: { id: string }[] }>(
      '/compras/pedidos',
      {
        projectId: obra,
        contactId: tercero,
        fecha: issueDate,
        descripcion: 'Compra sintética',
        lineas: [
          {
            tipo: 'servicio',
            descripcion: 'Servicio sintético',
            cantidad: 1,
            precioUnitario: precio,
          },
        ],
      },
    );
    const { factura } = await crear<{ factura: { id: string } }>(
      `/compras/pedidos/${pedido.id}/factura`,
      {
        invoiceNumber: numero,
        issueDate,
        dueDate,
        lineas: [
          { lineaId: pedido.lineas[0].id, cantidad: 1, precioUnitario: precio },
        ],
      },
    );
    await crear(`/invoices/${factura.id}/aprobar`, {});
  }
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-${clave.toLowerCase()}@prueba.invalid`;
    const { id } = await crear('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return { id, correo };
  };
  gerente = await login((await usuario('gerente')).correo, contrasena);
  const deObra = await usuario('obra');
  const acceso = await request.put(`${api}/users/${deObra.id}/acceso-obras`, {
    headers: auth,
    data: { projectIds: [obra] },
  });
  expect(acceso.status()).toBe(204);
  jefe = await login(deObra.correo, contrasena);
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
  await page.goto('/liquidez');
  await expect(
    page.getByRole('heading', { name: 'Liquidez y morosidad' }),
  ).toBeVisible();
  await page.getByLabel('Fecha de corte').fill(corte);
  await expect(page.getByLabel('Ejercicio')).toHaveValue(String(ejercicio));
}
const indicador = (page: Page, nombre: string) =>
  page.getByText(nombre, { exact: true }).first().locator('..');
const vista = (page: Page, nombre: string) =>
  page
    .getByRole('group', { name: 'Vista' })
    .getByRole('button', { name: nombre })
    .click();
const combo = (page: Page, nombre: string) =>
  page.getByRole('combobox', { name: nombre, exact: true });

test('liquidez, PMP sin IVA, morosidad de más de 60 días y PMP legal incompleto', async ({
  page,
  request,
}) => {
  await abrir(page, admin);
  const ratios = ratiosLiquidezDtoSchema.parse(
    await (
      await request.get(`${api}/analisis-financiero/ratios?fecha=${corte}`, {
        headers: { Authorization: `Bearer ${admin.accessToken}` },
      })
    ).json(),
  );
  expect(ratios).toMatchObject({
    cobertura: 'completa',
    liquidez: { fondoManiobraCentimos: '99000' },
  });
  await expect(page.getByText('Cobertura completa')).toBeVisible();
  await expect(indicador(page, 'Fondo de maniobra')).toContainText('990,00 €');
  await combo(page, 'Obra').selectOption(obra);
  await expect(page.getByText('Cobertura parcial')).toBeVisible();
  await expect(page.getByText('No se calculan ratios')).toBeVisible();

  await vista(page, 'PMC y PMP');
  await combo(page, 'Tercero').selectOption(tercero);
  // Nada pagado: sin base factura a factura y, por saldos, todo el periodo.
  // Con IVA en un solo término saldría un 21 % más.
  await expect(indicador(page, 'PMP')).toContainText('Sin base');
  await combo(page, 'Método').selectOption('saldos');
  await expect(indicador(page, 'PMP')).toContainText(
    `${diasDesde(`${ejercicio}-01-01`) + 1} días`,
  );
  await expect(indicador(page, 'PMP legal (ICAC)')).toContainText('Incompleto');
  await expect(page.getByText(/PMP legal incompleto\./)).toBeVisible();
  const detalle = page.getByRole('region', { name: 'Detalle por factura' });
  await expect(
    detalle.getByRole('row').filter({ hasText: vencida }),
  ).toContainText('100,00 €');

  await vista(page, 'Morosidad');
  await expect(indicador(page, '31–60 días')).toContainText('121,00 €');
  await expect(indicador(page, 'No vencido')).toContainText('242,00 €');
  const fila = page
    .getByRole('region', { name: 'Morosidad por factura' })
    .getByRole('row')
    .filter({ hasText: vencida });
  await expect(fila.getByRole('cell')).toHaveText([
    proveedor,
    String(diasDesde(`${ejercicio}-01-02`)),
    '121,00 €',
    'Sin pacto',
    'Sin base',
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

test('simula, registra y acepta una oferta con segregación de funciones', async ({
  page,
  browser,
  request,
}) => {
  await abrir(page, admin);
  await combo(page, 'Tercero').selectOption(tercero);
  await vista(page, 'Pronto pago');
  const vencimientos = combo(page, 'Vencimiento pendiente');
  await expect(vencimientos.locator('option')).toHaveCount(2);
  await vencimientos.selectOption({ index: 1 });
  await page.getByLabel('Fecha de pago').fill(`${ejercicio}-04-01`);
  await page.getByLabel('Descuento (%)').fill('2');
  await page.getByLabel('Coste anual de la caja (%)').fill('5');
  const registrar = page.getByRole('button', { name: 'Registrar oferta' });
  await expect(registrar).toBeDisabled();
  await page.getByRole('button', { name: 'Simular' }).click();
  const resultado = page.getByRole('group', {
    name: 'Resultado de la simulación',
  });
  await expect(resultado).toContainText('4,84 €');
  await expect(resultado).toContainText('237,16 €');
  await expect(resultado).toContainText('30 días de anticipo');
  // Cambiar una condición obliga a simular de nuevo.
  await page.getByLabel('Descuento (%)').fill('3');
  await expect(registrar).toBeDisabled();
  await page.getByLabel('Descuento (%)').fill('2');
  const alta = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/pronto-pago/ofertas'),
  );
  await registrar.click();
  expect((await alta).headers()['idempotency-key']).toBeTruthy();
  const ofertas = (p: Page) =>
    p
      .getByRole('region', { name: 'Ofertas de pronto pago' })
      .getByRole('row')
      .filter({ hasText: futura });
  await expect(ofertas(page)).toContainText('Debe aceptarla otra persona');
  await expect(
    ofertas(page).getByRole('button', { name: 'Aceptar' }),
  ).toHaveCount(0);
  await expect(
    ofertas(page).getByRole('button', { name: 'Anular' }),
  ).toBeVisible();

  // La regla es de la API, no solo del botón.
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  const [oferta] = (await (
    await request.get(`${api}/pronto-pago/ofertas?terceroId=${tercero}`, {
      headers: auth,
    })
  ).json()) as OfertaProntoPagoDto[];
  const propia = await request.patch(
    `${api}/pronto-pago/ofertas/${oferta.id}`,
    {
      headers: {
        ...auth,
        'If-Match': `"${oferta.version}"`,
        'Idempotency-Key': randomUUID(),
      },
      data: { estado: 'aceptada' },
    },
  );
  expect(propia.status()).toBe(403);
  expect(await propia.json()).toMatchObject({ errorCode: 'SOD_CONFLICT' });

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrir(revisor, gerente);
  await combo(revisor, 'Tercero').selectOption(tercero);
  await vista(revisor, 'Pronto pago');
  await ofertas(revisor).getByRole('button', { name: 'Aceptar' }).click();
  const decision = revisor.waitForRequest((r) => r.method() === 'PATCH');
  await revisor
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  const cabeceras = (await decision).headers();
  expect(cabeceras['if-match']).toMatch(/^"?1"?$/);
  expect(cabeceras['idempotency-key']).toBeTruthy();
  await expect(ofertas(revisor)).toContainText('Aceptada');
  await contexto.close();

  // La pestaña del creador conserva la versión 1 y recibe el conflicto.
  await ofertas(page).getByRole('button', { name: 'Anular' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await page.getByRole('button', { name: 'Recargar' }).click();
  await expect(ofertas(page)).toContainText('Aceptada');
});

test('obra solo ve plazos y morosidad de su obra', async ({
  page,
  request,
}) => {
  const rutas: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'GET') rutas.push(new URL(r.url()).pathname);
  });
  await abrir(page, jefe);
  const vistas = page.getByRole('group', { name: 'Vista' });
  await expect(vistas.getByRole('button')).toHaveText([
    'PMC y PMP',
    'Morosidad',
  ]);
  await expect(page.getByText(/Selecciona una de tus obras/)).toBeVisible();
  await expect(
    combo(page, 'Obra').locator(`option[value="${ajena}"]`),
  ).toHaveCount(0);
  await combo(page, 'Obra').selectOption(obra);
  await vista(page, 'Morosidad');
  await expect(
    page.getByRole('region', { name: 'Morosidad por proveedor' }),
  ).toContainText(proveedor);
  for (const ruta of [
    '/analisis-financiero/ratios',
    '/pronto-pago/ofertas',
    '/control-analitico/centros',
  ])
    expect(rutas).not.toContain(ruta);
  const headers = { Authorization: `Bearer ${jefe.accessToken}` };
  for (const [ruta, estado, errorCode] of [
    [`ratios?fecha=${corte}&obra=${obra}`, 403, 'PERMISSION_DENIED'],
    [`morosidad?fecha=${corte}`, 403, 'PERMISSION_DENIED'],
    [`morosidad?fecha=${corte}&obra=${ajena}`, 404, 'PROJECT_NOT_FOUND'],
  ] as const) {
    const r = await request.get(`${api}/analisis-financiero/${ruta}`, {
      headers,
    });
    expect(r.status()).toBe(estado);
    expect(r.headers()['x-request-id']).toBeTruthy();
    expect(await r.json()).toMatchObject({ errorCode });
  }
});
