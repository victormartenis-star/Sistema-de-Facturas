import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  alertasFiscalesDtoSchema,
  modeloFiscalDtoSchema,
  type AuthTokensDto,
  type FacturaB2bDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 150_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Cada pasada usa el primer ejercicio libre de 2020 a 2025: la spec 36 usa los
// anteriores. Tras seis pasadas, o una fallida, hay que vaciar la base de pruebas.
let ejercicio = 0;
let factura: FacturaB2bDto;
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let administracion: AuthTokensDto;
let jefe: AuthTokensDto;

const cabeceras = (t: AuthTokensDto) => ({
  Authorization: `Bearer ${t.accessToken}`,
  'Idempotency-Key': randomUUID(),
});
const dni = () => {
  const n = Number.parseInt(randomUUID().slice(0, 6), 16);
  return `${String(n).padStart(8, '0')}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
};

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
  admin = await login(email, password);
  const crear = async <T = { id: string }>(
    ruta: string,
    data: object,
    extra: Record<string, string> = {},
  ) => {
    const r = await request.post(`${api}${ruta}`, {
      headers: { ...cabeceras(admin), ...extra },
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${await r.text()}`).toBe(
      true,
    );
    return (await r.json()) as T;
  };
  for (let a = 2020; a < 2026 && !ejercicio; a++) {
    const r = await request.get(`${api}/fiscal/regimen/${a}`, {
      headers: cabeceras(admin),
    });
    if (r.status() === 404) ejercicio = a;
  }
  expect(ejercicio, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  const obra = await crear('/projects', {
    code: `FIS-${clave}`,
    name: `Obra fiscal ${clave}`,
  });
  const cliente = await crear('/contacts', {
    kind: 'cliente',
    legalName: `Cliente fiscal ${clave}`,
    taxId: dni(),
  });
  await crear('/contacts', {
    kind: 'proveedor',
    legalName: `Asesoría fiscal ${clave}`,
    taxId: dni(),
  });
  const serie = await crear('/facturacion-b2b/series', {
    codigo: `X${clave.slice(1)}`,
    nombre: `Serie fiscal ${clave}`,
    prefijo: `X${clave.slice(1)}`,
  });
  const b = await crear<FacturaB2bDto>('/facturacion-b2b/facturas', {
    serieId: serie.id,
    contactId: cliente.id,
    fechaEmision: `${ejercicio}-02-10`,
    fechaVencimiento: `${ejercicio}-03-10`,
    lineas: [
      {
        descripcion: 'Certificación sintética',
        cantidadMilesimas: '1000',
        precioDiezmilesimas: '10000000',
        tipoIvaBp: 2100,
        projectId: obra.id,
      },
    ],
  });
  factura = await crear<FacturaB2bDto>(
    `/facturacion-b2b/facturas/${b.id}/emitir`,
    {},
    { 'If-Match': String(b.version) },
  );

  // La emisión ya contabiliza; este apunte manual descuadra la 477 en 5 €.
  await crear('/contabilidad/asientos', {
    fecha: `${ejercicio}-03-05`,
    concepto: `Descuadre sintético ${clave}`,
    lineas: [
      { cuenta: '5720', debe: 5 },
      { cuenta: '4770', haber: 5 },
    ],
  });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-r62-${clave.toLowerCase()}@prueba.invalid`;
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
  await page.goto('/fiscal');
  await page.getByLabel('Ejercicio').fill(String(ejercicio));
}
const apartado = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Apartados fiscales' })
    .getByRole('button', { name })
    .click();
const primerTrimestre = (page: Page) =>
  page
    .getByRole('combobox', { name: 'Periodo', exact: true })
    .selectOption(`${ejercicio}-T1`);
const confirmar = (page: Page) =>
  page.getByRole('dialog').getByRole('button', { name: 'Confirmar' });
const sinDesborde = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

test('régimen y calendario: nada legal viene puesto y el plazo vencido avisa', async ({
  page,
}) => {
  await abrir(page, administracion);
  await expect(page.getByTestId('alerta-sin_regimen')).toBeVisible();
  await expect(
    page.getByText('Confirma antes el régimen del ejercicio'),
  ).toBeVisible();
  await apartado(page, 'Régimen y calendario');
  await page.getByRole('button', { name: 'Confirmar el régimen' }).click();
  const guardar = page.getByRole('button', { name: 'Guardar régimen' });
  for (const campo of [
    'Umbral de gran empresa (€)',
    'Umbral del 347 (€)',
    'Días hábiles para remitir al SII',
  ])
    await expect(page.getByLabel(campo)).toHaveValue('');
  await expect(guardar).toBeDisabled();
  await page
    .getByRole('combobox', { name: 'Régimen', exact: true })
    .selectOption('pyme');
  for (const [campo, valor] of [
    ['Prorrata provisional (%)', '100'],
    ['IVA a compensar anterior al ERP (€)', '0'],
    ['Umbral de gran empresa (€)', '5000000'],
    ['Umbral del 347 (€)', '3000'],
    ['Días hábiles para remitir al SII', '4'],
    ['Día tope del mes siguiente en el SII', '15'],
    ['Norma que lo respalda', 'Norma sintética de prueba'],
  ])
    await page.getByLabel(campo).fill(valor);
  const plazos = page.getByLabel('Plazos: modelo, periodo y límite');
  await plazos.fill(`303 ${ejercicio}-T1`);
  await expect(page.getByText('Plazos, línea 1')).toBeVisible();
  await expect(guardar).toBeDisabled();
  await plazos.fill(`303 ${ejercicio}-T1 ${ejercicio}-04-20`);
  const peticion = page.waitForRequest((r) => r.method() === 'PUT');
  await guardar.click();
  expect((await peticion).headers()['idempotency-key']).toBeTruthy();

  const fila = page
    .getByRole('region', { name: 'Calendario fiscal' })
    .getByRole('row')
    .filter({ hasText: '303 · IVA' })
    .filter({ hasText: '1.º trimestre' });
  await expect(fila).toContainText('Vencido');
  await expect(fila).toContainText('Sin preparar');
  await expect(page.getByTestId('alerta-plazo_vencido')).toContainText(
    `303 · ${ejercicio}-T1`,
  );
  await expect(page.getByTestId('alerta-sin_regimen')).toHaveCount(0);
});

test('303: del borrador a la factura, cierre, presentación por otra persona, pago y rectificativa', async ({
  page,
  browser,
  request,
}) => {
  await abrir(page, administracion);
  await primerTrimestre(page);
  const estado = (p: Page) =>
    p.getByRole('region', { name: 'Estado del modelo' });
  await expect(estado(page)).toContainText('Sin preparar');
  await expect(page.getByTestId('alerta-iva_no_cuadra')).toBeVisible();
  const casillas = page.getByRole('region', { name: 'Casillas del 303' });
  await expect(
    casillas.getByRole('row').filter({
      has: page.getByRole('rowheader', { name: '09', exact: true }),
    }),
  ).toContainText('210,00 €');
  await casillas
    .getByRole('button', { name: 'Ver facturas de la casilla 09' })
    .click();
  await expect(
    page.getByRole('region', { name: 'Facturas de la casilla 09' }),
  ).toContainText(factura.numero!);

  // Con el descuadre, el cierre exige explicar la diferencia con la 477.
  await page.getByRole('button', { name: 'Cerrar el modelo' }).click();
  await expect(page.getByRole('dialog')).toContainText(/477 difiere en −5,00/);
  await expect(confirmar(page)).toBeDisabled();
  await page
    .getByLabel('Explicación de la diferencia')
    .fill('Apunte manual sintético en la 477');
  const cierre = page.waitForRequest((r) => r.url().endsWith('/cerrar'));
  await confirmar(page).click();
  const enviado = await cierre;
  expect(enviado.headers()['idempotency-key']).toBeTruthy();
  expect(enviado.postDataJSON().huella).toMatch(/^[0-9a-f]{64}$/);
  await expect(estado(page)).toContainText('Revisado');
  await expect(estado(page)).toContainText('debe presentarlo otra persona');
  await expect(
    page.getByRole('button', { name: 'Anotar la presentación' }),
  ).toHaveCount(0);
  await expect(page.getByTestId('alerta-pendiente_presentar')).toBeVisible();
  await expect(casillas).toContainText('210,00 €');

  const contexto = await browser.newContext();
  const revisor = await contexto.newPage();
  await abrir(revisor, gerente);
  await primerTrimestre(revisor);
  await revisor.getByRole('button', { name: 'Anotar la presentación' }).click();
  await revisor.getByLabel('Justificante').fill(`JUST-${clave}`);
  await revisor
    .getByRole('dialog')
    .getByLabel('Fecha')
    .fill(`${ejercicio}-04-15`);
  const presentacion = revisor.waitForRequest((r) =>
    r.url().endsWith('/presentado'),
  );
  await confirmar(revisor).click();
  const cab = (await presentacion).headers();
  expect(cab['if-match']).toMatch(/^"?1"?$/);
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(estado(revisor)).toContainText('Presentado');
  await expect(revisor.getByTestId('alerta-plazo_vencido')).toHaveCount(0);

  await revisor.getByRole('button', { name: 'Contabilizar el pago' }).click();
  await revisor.getByLabel('Cuenta de tesorería').fill('5720');
  await revisor
    .getByRole('dialog')
    .getByLabel('Fecha')
    .fill(`${ejercicio}-04-20`);
  await confirmar(revisor).click();
  const declaraciones = revisor.getByRole('region', {
    name: 'Declaraciones del periodo',
  });
  await expect(declaraciones).toContainText('Contabilizado');
  await expect(
    revisor.getByRole('button', { name: 'Contabilizar el pago' }),
  ).toHaveCount(0);

  await revisor.getByRole('button', { name: 'Abrir rectificativa' }).click();
  const dialogo = revisor.getByRole('dialog');
  await dialogo
    .getByRole('textbox')
    .fill('Rectificación sintética para la prueba');
  await confirmar(revisor).click();
  await expect(declaraciones).toContainText('2 (rectificativa)');
  await expect(
    revisor.getByTestId('alerta-rectificativa_abierta'),
  ).toBeVisible();
  await contexto.close();

  const r = await request.get(
    `${api}/fiscal/modelos/303/${ejercicio}-T1?devolucion=false`,
    { headers: cabeceras(admin) },
  );
  expect(
    modeloFiscalDtoSchema
      .parse(await r.json())
      .declaraciones.map((d) => [d.estado, d.importeCentimos]),
  ).toEqual([
    ['presentado', '21000'],
    ['borrador', null],
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await sinDesborde(page)).toBe(true);
});

test('libros, retenciones, SII, conciliación y cierre de la rectificativa', async ({
  page,
  request,
}) => {
  await abrir(page, administracion);
  await apartado(page, 'Libros de IVA');
  await primerTrimestre(page);
  await page
    .getByRole('button', { name: `Datos fiscales de ${factura.numero}` })
    .click();
  // Reabierto por la rectificativa: el dato vuelve a ser editable.
  await page
    .getByLabel('Fecha de operación (si es otra)')
    .fill(`${ejercicio}-02-11`);
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page
      .getByRole('region', { name: 'Facturas expedidas' })
      .getByRole('row')
      .filter({ hasText: factura.numero! }),
  ).toContainText(`${ejercicio}-02-11`);

  await apartado(page, 'Retenciones de IRPF');
  const alta = page.getByRole('form', { name: 'Registrar retención' });
  const registrar = alta.getByRole('button', { name: 'Registrar retención' });
  await expect(registrar).toBeDisabled();
  await alta.getByLabel('Fecha').fill(`${ejercicio}-03-10`);
  await alta
    .getByRole('combobox', { name: 'Perceptor', exact: true })
    .selectOption({ label: `Asesoría fiscal ${clave}` });
  await alta.getByLabel('Base (€)').fill('1000');
  await alta.getByLabel('Retención (€)').fill('150');
  await alta.getByLabel('Referencia').fill(`MIN-${clave}`);
  await registrar.click();
  const fila = page
    .getByRole('region', { name: 'Retenciones de IRPF' })
    .getByRole('row')
    .filter({ hasText: `MIN-${clave}` });
  await expect(fila).toContainText('150,00 €');
  await fila.getByRole('button', { name: 'Anular' }).click();
  await page
    .getByRole('dialog')
    .getByRole('textbox')
    .fill('Alta sintética repetida');
  await confirmar(page).click();
  await expect(fila).toContainText('Anulada: Alta sintética repetida');

  await apartado(page, 'SII y conciliación');
  await primerTrimestre(page);
  await expect(
    page.getByRole('region', { name: 'Conciliación fiscal y contable' }),
  ).toContainText('477 · IVA repercutido');
  await expect(page.getByText('La empresa no está en el SII')).toBeVisible();

  // Un 303 exige cerrado el trimestre anterior: se acaba la rectificativa y se
  // cierra el resto del año para que la siguiente pasada use otro ejercicio.
  await apartado(page, 'Modelos');
  await primerTrimestre(page);
  await page.getByRole('button', { name: 'Cerrar el modelo' }).click();
  await page
    .getByLabel('Explicación de la diferencia')
    .fill('Apunte manual sintético en la 477');
  await confirmar(page).click();
  await expect(
    page.getByRole('region', { name: 'Estado del modelo' }),
  ).toContainText('Revisado');
  const presentada = await request.post(
    `${api}/fiscal/modelos/303/${ejercicio}-T1/presentado`,
    {
      headers: { ...cabeceras(gerente), 'If-Match': '2' },
      data: { justificante: `RECT-${clave}`, fecha: `${ejercicio}-05-10` },
    },
  );
  expect(presentada.status(), await presentada.text()).toBe(201);
  for (const t of [2, 3, 4]) {
    const ruta = `${api}/fiscal/modelos/303/${ejercicio}-T${t}`;
    const { huella } = modeloFiscalDtoSchema.parse(
      await (await request.get(ruta, { headers: cabeceras(admin) })).json(),
    );
    const cerrado = await request.post(`${ruta}/cerrar`, {
      headers: cabeceras(admin),
      data: { huella },
    });
    expect(cerrado.status(), await cerrado.text()).toBe(201);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await sinDesborde(page)).toBe(true);
});

test('obra no ve la fiscalidad ni llama a su API', async ({
  page,
  request,
}) => {
  const rutas: string[] = [];
  page.on('request', (r) => rutas.push(new URL(r.url()).pathname));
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
  await page.goto('/fiscal');
  await expect(
    page.getByText('No tienes permiso para consultar la fiscalidad.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fiscalidad' })).toHaveCount(0);
  expect(rutas.filter((r) => r.startsWith('/fiscal/'))).toEqual([]);
  for (const ruta of [
    `alertas?ejercicio=${ejercicio}`,
    `regimen/${ejercicio}`,
    `iva/libros?periodo=${ejercicio}-T1`,
    `modelos/303/${ejercicio}-T1`,
    `conciliacion?periodo=${ejercicio}-T1`,
  ]) {
    const r = await request.get(`${api}/fiscal/${ruta}`, {
      headers: cabeceras(jefe),
    });
    expect(r.status()).toBe(403);
    expect(r.headers()['x-request-id']).toBeTruthy();
    expect(await r.json()).toMatchObject({ errorCode: 'PERMISSION_DENIED' });
  }
  const lectura = await request.get(
    `${api}/fiscal/alertas?ejercicio=${ejercicio}`,
    { headers: cabeceras(gerente) },
  );
  expect(
    alertasFiscalesDtoSchema
      .parse(await lectura.json())
      .alertas.map((a) => a.codigo),
  ).not.toContain('rectificativa_abierta');
});
