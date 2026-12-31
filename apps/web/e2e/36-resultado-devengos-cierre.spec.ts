import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  ebitdaDtoSchema,
  hoyMadrid,
  type AuthTokensDto,
  type CockpitCierreDto,
  type DevengosMesDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 150_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Un ejercicio pasado por pasada: el mes ya ha terminado y debe avisar.
// Se usa el primero sin asientos (uno cerrado siempre los tiene); la lista no
// pisa los de las specs 37, 39 y 40, ni el anterior a los de la 40.
const EJERCICIOS = [2019, 2016, 2013, 2010, 2007, 2004];
let pasado = 0;
// El cierre mensual solo ofrece tres ejercicios. El siguiente no lo usa otra spec.
const siguiente = Number(hoyMadrid().slice(0, 4)) + 1;
const MESES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let administracion: AuthTokensDto;
let jefe: AuthTokensDto;

const cabeceras = (t: AuthTokensDto) => ({
  Authorization: `Bearer ${t.accessToken}`,
  'Idempotency-Key': randomUUID(),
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
      data: { email, password, fullName: 'Prueba de resultado' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const crear = async <T = { id: string }>(ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, {
      headers: cabeceras(admin),
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${await r.text()}`).toBe(
      true,
    );
    return (await r.json()) as T;
  };
  for (const a of EJERCICIOS) {
    const r = await request.get(
      `${api}/contabilidad/asientos?desde=${a}-01-01&hasta=${a}-12-31&limit=1`,
      { headers: cabeceras(admin) },
    );
    expect(r.ok()).toBe(true);
    if (((await r.json()) as { total: number }).total === 0) {
      pasado = a;
      break;
    }
  }
  expect(pasado, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  for (const [dia, debe, haber, importe] of [
    ['10', '5720', '7050', 1000],
    ['11', '6250', '5720', 200],
  ] as const)
    await crear('/contabilidad/asientos', {
      fecha: `${pasado}-03-${dia}`,
      concepto: `Asiento sintético ${clave}`,
      lineas: [
        { cuenta: debe, debe: importe },
        { cuenta: haber, haber: importe },
      ],
    });
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-r56-${clave.toLowerCase()}@prueba.invalid`;
    const { id } = await crear('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return { id, correo };
  };
  gerente = await login((await usuario('gerente')).correo, contrasena);
  administracion = await login(
    (await usuario('administracion')).correo,
    contrasena,
  );
  jefe = await login((await usuario('obra')).correo, contrasena);
});

async function sesion(page: Page, tokens: AuthTokensDto) {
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
}
async function abrirResultado(page: Page, tokens: AuthTokensDto) {
  await sesion(page, tokens);
  await page.goto('/resultado');
  await page.getByLabel('Ejercicio').fill(String(pasado));
  await page
    .getByRole('combobox', { name: 'Mes', exact: true })
    .selectOption('3');
  await expect(
    page.getByRole('region', { name: 'Puente al EBITDA recurrente' }),
  ).toBeVisible();
}
const puente = (page: Page, concepto: string) =>
  page
    .getByRole('region', { name: 'Puente al EBITDA recurrente' })
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: concepto }) })
    .last()
    .getByRole('cell');

test('EBITDA recurrente, resultado no devengado y ajuste aprobado por otra persona', async ({
  page,
  browser,
  request,
}) => {
  await abrirResultado(page, administracion);
  await expect(puente(page, 'EBITDA recurrente')).toHaveText([
    '800,00 €',
    '800,00 €',
  ]);
  await expect(page.getByText('Resultado no devengado')).toBeVisible();
  await expect(page.getByText('sin base para estimarlo')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Umbral de rentabilidad' }),
  ).toBeVisible();
  await expect(page.getByTestId('alerta-sin_devengar')).toContainText(
    'Impuesto',
  );
  await expect(page.getByTestId('alerta-faltan_parametros')).toBeVisible();
  await expect(page.getByTestId('alerta-cierre_fuera_de_plazo')).toBeVisible();

  const proponer = page.getByRole('button', { name: 'Proponer ajuste' });
  await expect(proponer).toBeDisabled();
  await page.getByLabel('Fecha del asiento').fill(`${pasado}-03-11`);
  const apunte = page.getByRole('combobox', { name: 'Apunte' });
  await expect(apunte.locator('option')).toHaveCount(2);
  await apunte.selectOption({ index: 1 });
  await page.getByLabel('Parte no recurrente (€)').fill('50');
  await page.getByLabel('Motivo (mínimo').fill('Siniestro sintético aislado');
  await page.getByLabel('Documento de referencia').fill(`EXP-${clave}`);
  const alta = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/ajustes-ebitda'),
  );
  await proponer.click();
  expect((await alta).headers()['idempotency-key']).toBeTruthy();
  const fila = (p: Page) =>
    p
      .getByRole('region', { name: 'Ajustes de EBITDA del mes' })
      .getByRole('row')
      .filter({ hasText: `EXP-${clave}` });
  await expect(fila(page)).toContainText('Debe aprobarlo otra persona');
  await expect(fila(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('alerta-ajustes_sin_decidir')).toBeVisible();

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrirResultado(revisor, gerente);
  await fila(revisor).getByRole('button', { name: 'Aprobar' }).click();
  const decision = revisor.waitForRequest((r) => r.method() === 'PATCH');
  await revisor
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  const enviadas = (await decision).headers();
  expect(enviadas['if-match']).toMatch(/^"?1"?$/);
  expect(enviadas['idempotency-key']).toBeTruthy();
  await expect(fila(revisor)).toContainText('Aprobada');
  await expect(puente(revisor, 'EBITDA recurrente')).toHaveText([
    '850,00 €',
    '850,00 €',
  ]);
  await contexto.close();

  const r = await request.get(
    `${api}/analisis-financiero/ebitda?ejercicio=${pasado}&mes=3`,
    { headers: cabeceras(admin) },
  );
  expect(ebitdaDtoSchema.parse(await r.json()).delMes).toMatchObject({
    ebitdaCentimos: '80000',
    ajustesCentimos: '5000',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

test('cierre mensual: parámetros, devengos con segregación y 24 tareas', async ({
  page,
  browser,
  request,
}) => {
  // Cada navegador usa el primer mes sin devengos del ejercicio siguiente.
  const leer = async <T>(ruta: string) => {
    const r = await request.get(`${api}${ruta}`, { headers: cabeceras(admin) });
    expect(r.status(), await r.text()).toBe(200);
    return (await r.json()) as T;
  };
  let mes = 1;
  while (
    (await leer<DevengosMesDto>(`/cierre-mensual/${siguiente}/${mes}/devengos`))
      .documentos.length
  )
    mes++;
  expect(mes).toBeLessThanOrEqual(12);
  const asiento = await request.post(`${api}/contabilidad/asientos`, {
    headers: cabeceras(admin),
    data: {
      fecha: `${siguiente}-${String(mes).padStart(2, '0')}-10`,
      concepto: `Ingreso sintético ${clave}`,
      lineas: [
        // Muy por encima de los contra-asientos que dejan otras specs en enero.
        { cuenta: '5720', debe: 100_000 },
        { cuenta: '7050', haber: 100_000 },
      ],
    },
  });
  expect(asiento.status(), await asiento.text()).toBe(201);

  const abrir = async (p: Page, tokens: AuthTokensDto) => {
    await sesion(p, tokens);
    await p.goto('/cierre-mensual');
    await p.getByLabel('Ejercicio').selectOption(String(siguiente));
    await p
      .getByRole('button', { name: new RegExp(`^${MESES[mes - 1]}`) })
      .click();
    const panel = p.getByRole('region', { name: 'Devengos del mes' });
    await expect(panel).toBeVisible();
    return panel;
  };
  const panel = await abrir(page, admin);
  const cockpit = await leer<CockpitCierreDto>(`/cierre/${siguiente}/${mes}`);
  expect(cockpit.tareas).toHaveLength(24);
  for (const codigo of [
    'devengo_seguros',
    'devengo_pagas_extra',
    'impuesto_devengado',
    'no_recurrentes',
  ])
    await expect(
      page
        .getByRole('listitem')
        .filter({
          hasText: cockpit.tareas.find((t) => t.codigo === codigo)!.etiqueta,
        })
        .first(),
    ).toBeVisible();

  // El admin fija los parámetros, así que después no podrá aprobar su efecto.
  const parametros = panel.getByRole('group', {
    name: 'Parámetros de devengo',
  });
  await parametros.getByRole('button', { name: /parámetros$/ }).click();
  await parametros.getByLabel('Tipo del impuesto (%)').fill('10');
  await parametros.getByLabel('Pagas extra al año (€)').fill('0');
  await parametros.getByLabel('Norma y convenio').fill(`Norma ${clave}`);
  await parametros.getByRole('button', { name: 'Guardar parámetros' }).click();
  await expect(parametros).toContainText(`Impuesto 10,00 %`);
  await expect(parametros).toContainText(`Norma ${clave}`);
  await expect(panel.getByText(/Faltan parámetros/)).toHaveCount(0);

  const ctxA = await browser.newContext();
  const preparador = await ctxA.newPage();
  const panelA = await abrir(preparador, administracion);
  // Otras specs dejan contra-asientos del cierre de diciembre en enero, así
  // que la cuota se deduce del resultado acumulado: 10 % menos lo contabilizado.
  const { acumulado } = ebitdaDtoSchema.parse(
    await leer(`/analisis-financiero/ebitda?ejercicio=${siguiente}&mes=${mes}`),
  );
  const contabilizado = BigInt(acumulado.impuestoCentimos);
  const antes = BigInt(acumulado.resultadoCentimos) + contabilizado;
  const cuota = (antes + 5n) / 10n - contabilizado;
  expect(cuota > 0n).toBe(true);
  await expect(panelA).toContainText(
    `${(cuota / 100n).toLocaleString('es-ES')},${String(cuota % 100n).padStart(2, '0')} €`,
  );
  await panelA
    .getByRole('button', { name: 'Calcular amortización y preparar' })
    .click();
  const documento = (p: typeof panel) => p.getByTestId('documento-devengo');
  await expect(documento(panelA)).toContainText('Los preparaste tú');
  await expect(documento(panelA).getByRole('button')).toHaveCount(0);
  await expect(
    preparador.getByTestId('alerta-devengo_sin_aprobar'),
  ).toBeVisible();
  await ctxA.close();

  const panelAdmin = await abrir(page, admin);
  await expect(documento(panelAdmin)).toContainText('Fijaste los parámetros');
  await expect(
    documento(panelAdmin).getByRole('button', { name: /^Aprobar/ }),
  ).toHaveCount(0);
  // La regla es de la API, no solo del botón.
  const [d] = (
    await leer<DevengosMesDto>(`/cierre-mensual/${siguiente}/${mes}/devengos`)
  ).documentos;
  const propia = await request.patch(`${api}/cierre-mensual/devengos/${d.id}`, {
    headers: { ...cabeceras(admin), 'If-Match': `"${d.version}"` },
    data: { estado: 'aprobada' },
  });
  expect(propia.status()).toBe(403);
  expect(await propia.json()).toMatchObject({ errorCode: 'SOD_CONFLICT' });

  const ctxG = await browser.newContext();
  const revisor = await ctxG.newPage();
  const panelG = await abrir(revisor, gerente);
  await documento(panelG)
    .getByRole('button', { name: 'Aprobar y contabilizar' })
    .click();
  await revisor
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await expect(documento(panelG)).toContainText('Aprobado');
  await expect(revisor.getByTestId('alerta-devengo_sin_aprobar')).toHaveCount(
    0,
  );
  await ctxG.close();
  const tras = await leer<CockpitCierreDto>(`/cierre/${siguiente}/${mes}`);
  expect(
    tras.tareas.find((t) => t.codigo === 'impuesto_devengado'),
  ).toMatchObject({ satisfecha: true });
});

test('obra no ve el resultado, los devengos ni las alertas', async ({
  page,
  request,
}) => {
  const rutas: string[] = [];
  page.on('request', (r) => rutas.push(new URL(r.url()).pathname));
  await sesion(page, jefe);
  await page.goto('/resultado');
  await expect(
    page.getByText('No tienes permiso para consultar el resultado recurrente.'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Resultado recurrente' }),
  ).toHaveCount(0);
  const consultas = [
    `/analisis-financiero/ebitda`,
    `/analisis-financiero/umbral`,
    `/cierre-mensual/alertas`,
  ];
  for (const ruta of consultas) {
    expect(rutas).not.toContain(ruta);
    const r = await request.get(`${api}${ruta}?ejercicio=${pasado}&mes=3`, {
      headers: cabeceras(jefe),
    });
    expect(r.status()).toBe(403);
    expect(r.headers()['x-request-id']).toBeTruthy();
    expect(await r.json()).toMatchObject({ errorCode: 'PERMISSION_DENIED' });
  }
});
