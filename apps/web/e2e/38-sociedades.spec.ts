import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 150_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Cada pasada usa un ejercicio libre, lejos de los de las specs 36 y 37 y
// separado tres años del anterior: un 202 toma su referencia de los dos previos.
const EJERCICIOS = [2001, 2004, 2007, 2010, 2013, 2016];
let ejercicio = 0;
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
      data: { email, password, fullName: 'Prueba fiscal' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  const admin = await login(email, password);
  const crear = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, {
      headers: cabeceras(admin),
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${await r.text()}`).toBe(
      true,
    );
  };
  for (const a of EJERCICIOS) {
    if (ejercicio) break;
    const r = await request.get(`${api}/fiscal/parametros/${a}`, {
      headers: cabeceras(admin),
    });
    // Otras specs apuntan en años al azar: sin asientos, las cifras son exactas.
    const diario = await request.get(
      `${api}/contabilidad/asientos?desde=${a}-01-01&hasta=${a}-12-31&limit=1`,
      { headers: cabeceras(admin) },
    );
    expect(diario.ok()).toBe(true);
    const { total } = (await diario.json()) as { total: number };
    if (r.status() === 404 && total === 0) ejercicio = a;
  }
  expect(ejercicio, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  await crear('/contabilidad/asientos', {
    fecha: `${ejercicio}-02-10`,
    concepto: `Ingreso sintético ${clave}`,
    lineas: [
      { cuenta: '5720', debe: 100_000 },
      { cuenta: '7050', haber: 100_000 },
    ],
  });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-r57-${clave.toLowerCase()}@prueba.invalid`;
    await crear('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
  administracion = await usuario('administracion');
  jefe = await usuario('obra');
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
  await page.goto('/sociedades');
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ejercicio));
}
const apartado = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Apartados del impuesto' })
    .getByRole('button', { name, exact: true })
    .click();
const confirmar = (page: Page) =>
  page.getByRole('dialog').getByRole('button', { name: 'Confirmar' });
const modelo = (page: Page, nombre: string) =>
  page.getByRole('region', { name: `Modelo ${nombre}`, exact: true });
const fila = (page: Page, tabla: string, concepto: string) =>
  page
    .getByRole('region', { name: tabla, exact: true })
    .getByRole('row')
    .filter({ hasText: concepto });
const sinDesborde = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

async function presentarYPagar(page: Page, nombre: string, fecha: string) {
  const m = modelo(page, nombre);
  await m.getByRole('button', { name: 'Anotar la presentación' }).click();
  await page.getByLabel('Justificante').fill(`JUST-${clave}`);
  await page.getByRole('dialog').getByLabel('Fecha').fill(fecha);
  const peticion = page.waitForRequest((r) => r.url().endsWith('/presentado'));
  await confirmar(page).click();
  const cab = (await peticion).headers();
  expect(cab['if-match']).toMatch(/^"?1"?$/);
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(m).toContainText('Presentado');
  await m.getByRole('button', { name: 'Contabilizar el pago' }).click();
  await page.getByLabel('Cuenta de tesorería').fill('5720');
  await page.getByRole('dialog').getByLabel('Fecha').fill(fecha);
  await confirmar(page).click();
  await expect(m).toContainText('pago contabilizado');
  await expect(m.getByRole('button')).toHaveCount(0);
}

test('parámetros: nada legal viene puesto y los errores dicen la línea', async ({
  page,
}) => {
  await abrir(page, administracion);
  await expect(page.getByTestId('alerta-sin_parametros')).toBeVisible();
  await expect(
    page.getByText('Fija antes los parámetros del ejercicio'),
  ).toBeVisible();
  await apartado(page, 'Parámetros');
  await page.getByRole('button', { name: 'Fijar los parámetros' }).click();
  const guardar = page.getByRole('button', { name: 'Guardar parámetros' });
  await expect(guardar).toBeDisabled();
  const tramos = page.getByLabel('Tramos: tope (€) y tipo (%)');
  await expect(tramos).toHaveValue('');
  await tramos.fill('50.000 21\n40.000 22\nresto 23');
  await expect(
    page.getByText('Los topes de los tramos deben crecer'),
  ).toBeVisible();
  await tramos.fill('50.000 21\nresto 22');
  for (const [campo, valor] of [
    ['Tipo del impuesto diferido (%)', '25'],
    ['Límite de bases negativas (% de la base)', '70'],
    ['Bases negativas admitidas siempre (€)', '1.000.000'],
    ['Límite de deducciones (% de la cuota)', '25'],
    ['Capitalización: reducción (%)', '20'],
    ['Capitalización: límite (% de la base)', '20'],
    ['Capitalización: años de mantenimiento', '3'],
    ['Capitalización: años para aplicar el exceso', '2'],
    ['Nivelación: minoración (% de la base)', '10'],
    ['Nivelación: máximo (€)', '1.000.000'],
    ['Nivelación: años hasta la adición', '5'],
    ['Umbral de reducida dimensión (€)', '10.000.000'],
    ['Cifra de negocios del año anterior (€), si se conoce', '5.000.000'],
    ['202: umbral de la modalidad de base (€)', '6.000.000'],
    ['202: porcentaje sobre la cuota', '18'],
    ['202: porcentaje sobre la base', '17'],
    ['202: umbral del pago mínimo (€)', '10.000.000'],
    ['202: pago mínimo (% del resultado)', '23'],
    ['202: cuota de referencia del 1P (€), si no hay 200', '10.000'],
    ['Norma que lo respalda', 'Norma sintética de prueba'],
  ])
    await page.getByLabel(campo, { exact: true }).fill(valor);
  const plazos = page.getByLabel('Plazos: modelo, periodo y límite');
  await plazos.fill('202 1P');
  await expect(page.getByText('Plazos, línea 1')).toBeVisible();
  await expect(guardar).toBeDisabled();
  await plazos.fill(`202 1P ${ejercicio}-04-20`);
  const peticion = page.waitForRequest((r) => r.method() === 'PUT');
  await guardar.click();
  expect((await peticion).headers()['idempotency-key']).toBeTruthy();
  await expect(
    fila(page, `Parámetros de ${ejercicio}`, 'Tipo del tramo 2'),
  ).toContainText('22,00 %');
  await expect(page.getByTestId('alerta-sin_parametros')).toHaveCount(0);
  await expect(page.getByTestId('alerta-plazo_vencido')).toContainText(
    '202 · 1P',
  );
});

test('ajuste entre dos personas, saldo inicial, conciliación y simulador', async ({
  page,
  browser,
}) => {
  await abrir(page, administracion);
  await apartado(page, 'Ajustes');
  const f = page.getByRole('form', { name: 'Proponer ajuste' });
  await f.getByLabel('Importe (€)').fill('2.000');
  await f.getByLabel('Referencia del documento').fill(`DOC-${clave}`);
  await f.getByLabel('Motivo del ajuste').fill('Sanción sintética');
  await f.getByRole('button', { name: 'Proponer ajuste' }).click();
  const propio = fila(page, 'Ajustes extracontables', `DOC-${clave}`);
  await expect(propio).toContainText('Propuesto');
  await expect(propio.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
  await expect(page.getByTestId('alerta-ajustes_sin_decidir')).toBeVisible();

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrir(revisor, gerente);
  await expect(
    modelo(revisor, `200 · ${ejercicio}`).getByRole('button', {
      name: 'Cerrar el modelo',
    }),
  ).toHaveCount(0);
  await apartado(revisor, 'Ajustes');
  const ajeno = fila(revisor, 'Ajustes extracontables', `DOC-${clave}`);
  await ajeno.getByRole('button', { name: 'Aprobar' }).click();
  await confirmar(revisor).click();
  await expect(ajeno).toContainText('Aprobado');
  await contexto.close();

  await apartado(page, 'Reservas y créditos');
  const r = page.getByRole('form', { name: 'Registrar saldo fiscal' });
  await r.getByLabel('Ejercicio de origen').fill(String(ejercicio - 1));
  await r.getByLabel('Importe del saldo (€)').fill('1.000');
  await r.getByLabel('Descripción').fill(`Saldo ${clave}`);
  await r
    .getByRole('combobox', { name: 'Clase de saldo' })
    .selectOption('nivelacion');
  await expect(r.getByRole('alert')).toContainText(
    'necesita su ejercicio límite',
  );
  await r
    .getByRole('combobox', { name: 'Clase de saldo' })
    .selectOption('base_negativa');
  await r.getByRole('button', { name: 'Registrar saldo' }).click();
  const saldo = fila(page, 'Saldos fiscales', `Saldo ${clave}`);
  await expect(saldo).toContainText('1000,00 €');

  await apartado(page, 'Conciliación');
  const paso = (texto: string) => fila(page, 'Del resultado a la cuota', texto);
  await expect(paso('Ajustes permanentes')).toContainText('2000,00 €');
  await expect(paso('Bases negativas compensadas')).toContainText('−1000,00 €');
  await expect(paso('Base imponible')).toContainText('101.000,00 €');
  await page.getByRole('combobox', { name: 'Hasta el mes' }).selectOption('1');
  await expect(paso('Base imponible').getByRole('cell')).toHaveText('0,00 €');

  // El saldo era solo para verlo aplicado: sin él, la cuota es redonda.
  await apartado(page, 'Reservas y créditos');
  await saldo.getByRole('button', { name: 'Anular' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Motivo/)
    .fill('Saldo de prueba sintético');
  await confirmar(page).click();
  await expect(saldo).toHaveCount(0);

  // Revertir un saldo fija el signo; pasar a permanente lo libera.
  await r
    .getByRole('combobox', { name: 'Clase de saldo' })
    .selectOption('temporaria_deducible');
  await r.getByLabel('Ejercicio de origen').fill(String(ejercicio - 1));
  await r.getByLabel('Importe del saldo (€)').fill('500');
  await r.getByLabel('Descripción').fill(`Temporaria ${clave}`);
  await r.getByRole('button', { name: 'Registrar saldo' }).click();
  const temporaria = fila(page, 'Saldos fiscales', `Temporaria ${clave}`);
  await expect(temporaria).toBeVisible();
  await apartado(page, 'Ajustes');
  await f.getByRole('combobox', { name: 'Clase' }).selectOption('temporaria');
  await f
    .getByRole('combobox', { name: 'Saldo que revierte' })
    .selectOption({ index: 1 });
  const efecto = f.getByRole('combobox', { name: 'Efecto en la base' });
  await expect(efecto).toBeDisabled();
  await expect(efecto).toHaveValue('reduce');
  await f.getByRole('combobox', { name: 'Clase' }).selectOption('permanente');
  await expect(efecto).toBeEnabled();
  await expect(efecto).toHaveValue('aumenta');
  await apartado(page, 'Reservas y créditos');
  await temporaria.getByRole('button', { name: 'Anular' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Motivo/)
    .fill('Saldo de prueba sintético');
  await confirmar(page).click();
  await expect(temporaria).toHaveCount(0);

  await apartado(page, 'Simulador');
  const s = page.getByRole('form', { name: 'Simular la cuota' });
  await s.getByLabel('Incremento de fondos propios (€)').fill('40.000');
  await s.getByRole('button', { name: 'Simular' }).click();
  // 20 % de 40.000 reduce 8.000 la base, al 22 %.
  await expect(page.getByText('Ahorro en la cuota')).toContainText('1760,00 €');
  await expect(
    page.getByText('Hay que dotar la reserva de capitalización'),
  ).toBeVisible();
});

test('202: cierre, presentación por otra persona y pago', async ({
  page,
  browser,
}) => {
  await abrir(page, administracion);
  await apartado(page, 'Pagos fraccionados (202)');
  const uno = modelo(page, '202 · 1P');
  await expect(uno).toContainText('1800,00 €');
  await expect(modelo(page, '202 · 2P')).toContainText(
    'Falta la cuota de referencia',
  );
  await expect(modelo(page, '202 · 2P')).toContainText('Sin calcular');
  await uno.getByRole('button', { name: 'Cerrar el modelo' }).click();
  await confirmar(page).click();
  await expect(uno).toContainText('debe presentarlo otra persona');
  await expect(
    uno.getByRole('button', { name: 'Anotar la presentación' }),
  ).toHaveCount(0);

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrir(revisor, gerente);
  await apartado(revisor, 'Pagos fraccionados (202)');
  await presentarYPagar(revisor, '202 · 1P', `${ejercicio}-04-20`);
  await expect(revisor.getByTestId('alerta-plazo_vencido')).toHaveCount(0);
  await contexto.close();
});

test('200: desfase tras el cierre, reapertura, presentación y pago', async ({
  page,
  browser,
  request,
}) => {
  await abrir(page, administracion);
  const nombre = `200 · ${ejercicio}`;
  const m = modelo(page, nombre);
  const liquidacion = (texto: string) =>
    fila(page, 'Liquidación del 200', texto);
  // 102.000,00: 10.500 + 22 % de 52.000 = 21.940; menos 1.800 del 202.
  await expect(liquidacion('Cuota líquida')).toContainText('21.940,00 €');
  await expect(liquidacion('Cuota diferencial')).toContainText('20.140,00 €');
  await expect(fila(page, 'Asiento previsto', '4752')).toContainText(
    '20.140,00 €',
  );

  // Las decisiones solo cuentan al recalcular, y viajan en el cierre.
  await page.getByLabel('Bonificaciones (€)').fill('40');
  await page.getByRole('button', { name: 'Recalcular el borrador' }).click();
  await expect(liquidacion('Cuota líquida')).toContainText('21.900,00 €');
  const cierre = page.waitForRequest((r) => r.url().endsWith('/cerrar'));
  await m.getByRole('button', { name: 'Cerrar el modelo' }).click();
  await confirmar(page).click();
  const enviado = await cierre;
  expect(enviado.headers()['idempotency-key']).toBeTruthy();
  expect(enviado.postDataJSON()).toMatchObject({
    huella: expect.stringMatching(/^[0-9a-f]{64}$/),
    bonificacionesCentimos: '4000',
  });
  await expect(m).toContainText('Revisado');
  await expect(liquidacion('Cuota líquida')).toContainText('21.900,00 €');

  // Un apunte posterior lo deja desfasado: lo congelado no cambia.
  const apunte = await request.post(`${api}/contabilidad/asientos`, {
    headers: cabeceras(administracion),
    data: {
      fecha: `${ejercicio}-12-31`,
      concepto: `Ingreso posterior ${clave}`,
      lineas: [
        { cuenta: '5720', debe: 1_000 },
        { cuenta: '7050', haber: 1_000 },
      ],
    },
  });
  expect(apunte.status(), await apunte.text()).toBe(201);
  await page.reload();
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ejercicio));
  await expect(page.getByTestId('alerta-desfasado')).toContainText(nombre);
  await expect(m).toContainText('han cambiado desde el cierre');
  await expect(liquidacion('Cuota líquida')).toContainText('21.900,00 €');
  await m.getByRole('button', { name: 'Reabrir' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Motivo/)
    .fill('Ingreso contabilizado tarde');
  await confirmar(page).click();
  await expect(m).toContainText('Sin preparar');
  await expect(page.getByTestId('alerta-desfasado')).toHaveCount(0);
  await expect(liquidacion('Cuota líquida')).toContainText('22.160,00 €');

  // Al reabrir sin recargar, el formulario enseña las decisiones que se aplican.
  const bonificacion = page.getByLabel('Bonificaciones (€)');
  const recalcular = page.getByRole('button', {
    name: 'Recalcular el borrador',
  });
  const cerrar = async () => {
    await m.getByRole('button', { name: 'Cerrar el modelo' }).click();
    await confirmar(page).click();
    await expect(m).toContainText('Revisado');
  };
  await bonificacion.fill('40');
  await recalcular.click();
  await expect(liquidacion('Cuota líquida')).toContainText('22.120,00 €');
  await cerrar();
  await m.getByRole('button', { name: 'Reabrir' }).click();
  await page
    .getByRole('dialog')
    .getByLabel(/Motivo/)
    .fill('La bonificación no procede');
  await confirmar(page).click();
  await expect(bonificacion).toHaveValue('40,00');
  await expect(liquidacion('Cuota líquida')).toContainText('22.120,00 €');
  await bonificacion.fill('');
  await recalcular.click();
  await expect(liquidacion('Cuota líquida')).toContainText('22.160,00 €');
  await cerrar();

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrir(revisor, gerente);
  await presentarYPagar(revisor, nombre, `${ejercicio + 1}-07-20`);
  await expect(fila(revisor, 'Modelos del ejercicio', nombre)).toContainText(
    'Contabilizado',
  );
  await revisor.setViewportSize({ width: 390, height: 844 });
  for (const v of [
    'Pagos fraccionados (202)',
    'Ajustes',
    'Reservas y créditos',
    'Conciliación',
    'Parámetros',
    'Modelo 200',
  ]) {
    await apartado(revisor, v);
    expect(await sinDesborde(revisor), v).toBe(true);
  }
  await contexto.close();
});

test('obra no ve el impuesto ni llama a su API', async ({ page }) => {
  const llamadas: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${api}/fiscal`)) llamadas.push(r.url());
  });
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens: jefe, origen },
  );
  await page.goto('/sociedades');
  await expect(
    page.getByText('No tienes permiso para consultar el Impuesto'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Impuesto sobre Sociedades' }),
  ).toHaveCount(0);
  expect(llamadas).toEqual([]);
});
