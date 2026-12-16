import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 150_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Cada pasada usa un ejercicio libre, distinto de los de la spec 38.
const EJERCICIOS = [2002, 2005, 2008, 2011, 2014, 2017];
let medido = 0;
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
      data: { email, password, fullName: 'Prueba cumplimiento' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  const admin = await login(email, password);
  const leer = async (ruta: string) => {
    const r = await request.get(`${api}${ruta}`, { headers: cabeceras(admin) });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return r.json();
  };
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
    if (medido) break;
    const { total } = await leer(
      `/contabilidad/asientos?desde=${a}-01-01&hasta=${a}-12-31&limit=1`,
    );
    const { umbrales } = await leer(
      `/cumplimiento/umbrales/catalogo?ejercicio=${a + 1}`,
    );
    const { obligaciones } = await leer(
      `/cumplimiento/calendario?ejercicio=${a}`,
    );
    if (!total && !umbrales.length && !obligaciones.length) medido = a;
  }
  expect(medido, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  await crear('/contabilidad/asientos', {
    fecha: `${medido}-02-10`,
    concepto: `Ingreso sintético ${clave}`,
    lineas: [
      { cuenta: '5720', debe: 60_000 },
      { cuenta: '7050', haber: 60_000 },
    ],
  });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-r63-${clave.toLowerCase()}@prueba.invalid`;
    await crear('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role} ${clave}`,
    });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
  administracion = await usuario('administracion');
  jefe = await usuario('obra');
});

async function abrir(page: Page, tokens: AuthTokensDto, ejercicio: number) {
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
  await page.goto('/umbrales');
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ejercicio));
}
const apartado = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Apartados de cumplimiento' })
    .getByRole('button', { name, exact: true })
    .click();
const dialogo = (page: Page) => page.getByRole('dialog');
const obligacion = (page: Page, tipo: string) =>
  page.getByTestId(`obligacion-${tipo}`);
const UMBRAL = 'umbral-fraccionado_base';

async function decidir(page: Page, motivo?: string) {
  if (motivo) await dialogo(page).getByLabel('Motivo').fill(motivo);
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo(page)).toHaveCount(0);
}

test('límites: nada viene puesto; al cargarlos avisa del umbral cruzado', async ({
  page,
}) => {
  await abrir(page, administracion, medido + 1);
  await expect(page.getByTestId('alerta-sin_catalogo')).toBeVisible();
  await expect(page.getByText('añádelos en «Límites»')).toBeVisible();
  await apartado(page, 'Límites');
  await page
    .getByTestId('limite-fraccionado_base')
    .getByRole('button', { name: 'Añadir' })
    .click();
  const form = page.getByRole('form', { name: /Pago fraccionado por base/ });
  const guardar = form.getByRole('button', { name: 'Guardar umbral' });
  await expect(guardar).toBeDisabled();
  const cifra = form.getByLabel('Cifra de negocios (€)');
  await expect(cifra).toHaveValue('');
  await cifra.fill('cincuenta mil');
  await form.getByLabel('Límites que hay que superar').fill('1');
  await form.getByLabel('Ejercicios seguidos').fill('1');
  await form.getByLabel('Ejercicio que se mide').selectOption('anterior');
  await form.getByLabel('Se supera al').selectOption('mayor');
  await form.getByLabel('La consecuencia rige si').selectOption('superado');
  await form.getByLabel('Consecuencia', { exact: true }).fill('Sintética');
  await form.getByLabel('Norma').fill('Norma sintética');
  await expect(guardar).toBeDisabled();
  await cifra.fill('50.000');
  const peticion = page.waitForRequest((r) => r.method() === 'PUT');
  await guardar.click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  expect(cab['if-match']).toBeUndefined();
  await expect(form).toHaveCount(0);

  await apartado(page, 'Umbrales');
  const fila = page.getByTestId(UMBRAL);
  await expect(fila).toContainText(`Mide ${medido}`);
  await expect(fila).toContainText(/60\.?000,00/);
  await expect(fila).toContainText('Rige');
  await expect(page.getByTestId('alerta-umbral_cruzado')).toContainText(
    'Pago fraccionado por base (se supera)',
  );
});

test('cifras: las declara uno y las aprueba otra persona', async ({
  page,
  browser,
}) => {
  await abrir(page, administracion, medido);
  await apartado(page, 'Cifras y evaluación');
  const form = page.getByRole('form', { name: 'Proponer cifras' });
  await form.getByLabel('Cifra de negocios (€)').fill('40.000');
  await form.getByLabel('Documento del que salen').fill(`Cuentas ${clave}`);
  await form.getByRole('button', { name: 'Proponer cifras' }).click();
  const fila = page.getByRole('row').filter({ hasText: `Cuentas ${clave}` });
  await expect(fila).toContainText('Propuesta');
  await expect(fila).toContainText('La aprueba otra persona');
  await expect(fila.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await abrir(otra, gerente, medido);
  await apartado(otra, 'Cifras y evaluación');
  const suya = otra.getByRole('row').filter({ hasText: `Cuentas ${clave}` });
  await suya.getByRole('button', { name: 'Aprobar' }).click();
  await decidir(otra);
  await expect(suya).toContainText('Aprobada');
  await expect(
    otra.getByRole('region', { name: 'Cifras por ejercicio' }),
  ).toContainText('declarada; el ERP calcula');
  // Con lo declarado ya no se supera el límite.
  await otra.getByLabel('Ejercicio', { exact: true }).fill(`${medido + 1}`);
  await apartado(otra, 'Umbrales');
  await expect(otra.getByTestId(UMBRAL)).toContainText('No rige');
  await expect(otra.getByTestId('alerta-umbral_cruzado')).toHaveCount(0);
  await contexto.close();
});

test('calendario: responsable, evidencia, orden y depósito', async ({
  page,
}) => {
  await abrir(page, administracion, medido + 1);
  await apartado(page, 'Calendario societario');
  await page.getByRole('button', { name: 'Añadir obligaciones' }).click();
  const form = page.getByRole('form', { name: 'Añadir obligaciones' });
  await expect(form.getByLabel('Cuentas del ejercicio')).toHaveValue(
    String(medido),
  );
  const crear = form.getByRole('button', { name: 'Crear obligaciones' });
  for (const [nombre, meses, desde] of [
    ['Formulación de cuentas', '3', 'cierre'],
    ['Aprobación de cuentas', '6', 'cierre'],
    ['Depósito de cuentas', '1', 'aprobacion'],
  ]) {
    const g = form.getByRole('group', { name: nombre });
    await g.getByLabel(nombre).check();
    await expect(crear).toBeDisabled();
    await g.getByLabel('Plazo en meses').fill(meses);
    await g.getByLabel('Cuenta desde').selectOption(desde);
    await g.getByLabel('Norma').fill('Norma sintética');
  }
  await crear.click();
  await expect(form).toHaveCount(0);
  const formulacion = obligacion(page, 'formulacion');
  const aprobacion = obligacion(page, 'aprobacion');
  const deposito = obligacion(page, 'deposito');
  await expect(formulacion).toContainText(`${medido + 1}-03-31`);
  await expect(formulacion).toContainText('Vencida');
  await expect(formulacion).toContainText('Sin asignar');
  await expect(deposito).toContainText(`${medido + 1}-07-30 (estimado)`);
  await expect(page.getByTestId('alerta-obligacion_vencida')).toBeVisible();

  await formulacion.getByRole('button', { name: 'Cambiar' }).click();
  const persona = `Prueba administracion ${clave}`;
  await dialogo(page)
    .getByLabel('Responsable')
    .selectOption({ label: persona });
  await dialogo(page).getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(formulacion).toContainText(persona);

  // Aprobar sin haber formulado no es posible.
  const aportar = async (fila: typeof formulacion, fecha: string) => {
    await fila.getByRole('button', { name: 'Aportar evidencia' }).click();
    const d = dialogo(page);
    await d.getByLabel('O buscar uno ya subido').fill(`acta-${clave}`);
    await d.locator('select').selectOption({ label: `acta-${clave}.pdf` });
    await d.getByLabel('Fecha del hecho').fill(fecha);
    await d.getByLabel('Referencia').fill(`Acta ${clave}`);
    await d.getByRole('button', { name: 'Dar por cumplida' }).click();
  };
  await formulacion.getByRole('button', { name: 'Aportar evidencia' }).click();
  const d = dialogo(page);
  const cumplida = d.getByRole('button', { name: 'Dar por cumplida' });
  await d.getByLabel('Subir documento').setInputFiles({
    name: `acta-${clave}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% Documento sintético ${clave}\n%%EOF`),
  });
  await expect(d.locator('select')).not.toHaveValue('');
  await expect(cumplida).toBeDisabled();
  await d.getByRole('button', { name: 'Cancelar' }).click();

  await aportar(aprobacion, `${medido + 1}-05-15`);
  await expect(page.getByText('Antes hay que cumplir')).toBeVisible();
  await dialogo(page).getByRole('button', { name: 'Cancelar' }).click();
  await aportar(formulacion, `${medido + 1}-03-30`);
  await expect(formulacion).toContainText('Cumplida');
  await expect(formulacion).toContainText('SHA-256');
  await aportar(aprobacion, `${medido + 1}-05-15`);
  await expect(aprobacion).toContainText('Cumplida');
  // El plazo del depósito sigue a la fecha real de la aprobación.
  await expect(deposito).toContainText(`${medido + 1}-06-15`);
  await expect(deposito).not.toContainText('estimado');

  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar a CSV' }).click();
  const csv = await readFile(await (await descarga).path(), 'utf8');
  expect(csv).toContain('Formulación de cuentas');
  expect(csv).toContain(`Acta ${clave}`);
  // Descartar una obligación legal es de dirección.
  await expect(deposito.getByRole('button', { name: 'No aplica' })).toHaveCount(
    0,
  );
});

test('dirección descarta y reabre; nada se desborda en móvil', async ({
  page,
}) => {
  await abrir(page, gerente, medido + 1);
  await apartado(page, 'Calendario societario');
  const deposito = obligacion(page, 'deposito');
  await deposito.getByRole('button', { name: 'No aplica' }).click();
  await decidir(page, 'Motivo sintético de descarte');
  await expect(deposito).toContainText('Motivo sintético de descarte');
  await deposito.getByRole('button', { name: 'Reabrir' }).click();
  await decidir(page, 'Motivo sintético de reapertura');
  await expect(deposito).toContainText('Vencida');

  await page.setViewportSize({ width: 390, height: 844 });
  for (const v of [
    'Umbrales',
    'Cifras y evaluación',
    'Calendario societario',
    'Límites',
  ]) {
    await apartado(page, v);
    await expect(page.getByRole('region').first()).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
      v,
    ).toBe(true);
  }
});

test('un jefe de obra no ve el apartado ni sus datos', async ({
  page,
  request,
}) => {
  page.setDefaultTimeout(15_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens: jefe, origen },
  );
  await page.goto('/umbrales');
  await expect(
    page.getByText('No tienes permiso para consultar los umbrales'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Umbrales y calendario legal' }),
  ).toHaveCount(0);
  const r = await request.get(
    `${api}/cumplimiento/umbrales?ejercicio=${medido}`,
    { headers: cabeceras(jefe) },
  );
  expect(r.status()).toBe(403);
});
