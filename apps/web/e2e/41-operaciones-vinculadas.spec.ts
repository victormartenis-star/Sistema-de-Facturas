import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto, PartesVinculadasDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Cada pasada usa un ejercicio libre y posterior al de la anterior: solo hay un
// socio único a la vez y el libro registro sigue el orden de inscripción.
const EJERCICIOS = [2003, 2006, 2009, 2015, 2018];
const cuenta = `551${String(Date.now()).slice(-7)}`;
const socio = `Socio sintético ${clave}`;
const filial = `Filial sintética ${clave}`;
const grupo = `Grupo sintético ${clave}`;
const motivo = 'Motivo sintético de prueba';
let ej = 0;
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let otroGerente: AuthTokensDto;
let administracion: AuthTokensDto;
let lector: AuthTokensDto;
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
      data: { email, password, fullName: 'Prueba vinculadas' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const leer = async (ruta: string) => {
    const r = await request.get(`${api}${ruta}`, { headers: cabeceras(admin) });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return r.json();
  };
  const crear = async (ruta: string, data: object): Promise<{ id: string }> => {
    const r = await request.post(`${api}${ruta}`, {
      headers: cabeceras(admin),
      data,
    });
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${await r.text()}`).toBe(
      true,
    );
    return r.json();
  };

  // Una pasada que se cortó deja sus cuentas asignadas y a su socio de alta.
  const { partes, cuentas: asignadas }: PartesVinculadasDto =
    await leer('/vinculadas/partes');
  for (const [ruta, version, data] of [
    ...asignadas
      .filter((c) => c.cuenta.startsWith('551'))
      .map((c) => [`cuentas/${c.id}`, c.version, { motivo }] as const),
    ...partes
      .filter((p) => p.tipo === 'socio_unico' && !p.hasta)
      .map(
        (p) =>
          [
            `partes/${p.id}`,
            p.version,
            { hasta: `${p.desde.slice(0, 4)}-12-31`, motivo },
          ] as const,
      ),
  ]) {
    const r = await request.patch(`${api}/vinculadas/${ruta}`, {
      headers: { ...cabeceras(admin), 'If-Match': `"${version}"` },
      data,
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const usados = partes.map((p) => Number(p.desde.slice(0, 4)));
  for (const a of EJERCICIOS.filter((x) => usados.every((u) => u < x))) {
    const { total } = await leer(
      `/contabilidad/asientos?desde=${a}-01-01&hasta=${a}-12-31&limit=1`,
    );
    if (!total) {
      ej = a;
      break;
    }
  }
  expect(ej, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  const cuentas: { codigo: string }[] = await leer('/contabilidad/cuentas');
  for (const [codigo, tipo] of [
    [cuenta, 'activo'],
    ['6620', 'gasto'],
  ])
    if (!cuentas.some((c) => c.codigo === codigo))
      await crear('/contabilidad/cuentas', {
        codigo,
        nombre: `Cuenta ${codigo}`,
        tipo,
      });
  // El socio presta 10.000 € el 1 de enero.
  await crear('/contabilidad/asientos', {
    fecha: `${ej}-01-01`,
    concepto: `Préstamo sintético ${clave}`,
    lineas: [
      { cuenta: '5720', debe: 10_000 },
      { cuenta, haber: 10_000 },
    ],
  });
  await crear('/contacts', { kind: 'proveedor', legalName: socio });

  // La empresa factura 1.500,25 € a una filial de su grupo.
  const nif = `US${String(Date.now()).slice(-8)}`;
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const g = await crear('/holding/grupos', { nombre: grupo });
  await crear('/holding/sociedades', {
    nombre: filial,
    nif,
    administrador: {
      email: `filial-r60-${clave.toLowerCase()}@prueba.invalid`,
      password: contrasena,
      fullName: 'Prueba filial',
    },
    grupo: { grupoId: g.id, participacionPct: 100, fechaAlta: `${ej}-01-01` },
  });
  const cliente = await crear('/contacts', {
    kind: 'cliente',
    legalName: filial,
    taxId: nif,
  });
  const factura = await crear('/invoices', {
    kind: 'venta',
    contactId: cliente.id,
    invoiceNumber: `V-${clave}`,
    issueDate: `${ej}-05-10`,
    dueDate: `${ej}-06-10`,
    lines: [{ description: 'Servicios', baseAmount: 1500.25, vatPct: 21 }],
  });
  await crear(`/invoices/${factura.id}/aprobar`, {});

  const usuario = async (role: string, n = '') => {
    const correo = `${role}${n}-r60-${clave.toLowerCase()}@prueba.invalid`;
    await crear('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}${n} ${clave}`,
    });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
  otroGerente = await usuario('gerente', '2');
  administracion = await usuario('administracion');
  lector = await usuario('lector');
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
  await page.goto('/vinculadas');
  if (!vista) return;
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ej));
  await apartado(page, vista);
}
const apartado = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name, exact: true })
    .click();
const dialogo = (page: Page) => page.getByRole('dialog');
const campo = (page: Page, etiqueta: string) =>
  dialogo(page).getByLabel(new RegExp(`^${etiqueta}`));
const boton = (page: Page, name: string) =>
  dialogo(page).getByRole('button', { name, exact: true });
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest(
    (r) => r.method() !== 'GET' && r.url().includes('/vinculadas/'),
  );
  await boton(page, texto).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}
async function decidir(page: Page, conMotivo = false) {
  if (conMotivo) await campo(page, 'Motivo').fill(motivo);
  expect((await enviar(page, 'Confirmar'))['if-match']).toBeTruthy();
}
async function subir(page: Page, nombre: string) {
  await campo(page, 'Subir documento').setInputFiles({
    name: `${nombre}-${clave}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% ${nombre} sintético ${clave}\n%%EOF`),
  });
  await expect(campo(page, 'Documento')).not.toHaveValue('');
}

test('partes y cuentas: se añaden y el resumen avisa de lo que falta', async ({
  page,
}) => {
  await entrar(page, administracion, 'Partes y cuentas');
  for (const [nombre, tipo] of [
    [socio, 'socio_unico'],
    [filial, 'sociedad_grupo'],
  ]) {
    await page.getByRole('button', { name: 'Añadir parte vinculada' }).click();
    await campo(page, 'Buscar por nombre').fill(nombre);
    await campo(page, 'Tercero').selectOption({ label: nombre });
    await campo(page, 'Vinculación').selectOption(tipo);
    await campo(page, 'Por qué está vinculada').fill(motivo);
    await expect(boton(page, 'Añadir')).toBeDisabled();
    await campo(page, 'Desde qué día').fill(`${ej}-01-01`);
    expect((await enviar(page, 'Añadir'))['if-match']).toBeUndefined();
  }
  const fila = page.getByTestId('parte-vinculada').filter({ hasText: socio });
  await expect(fila).toContainText('Socio único');

  await apartado(page, 'Resumen');
  await expect(
    page.getByTestId('aviso-cuenta_sin_parte').filter({ hasText: cuenta }),
  ).toBeVisible();
  await apartado(page, 'Partes y cuentas');
  await fila.getByRole('button', { name: 'Asignar cuenta' }).click();
  await campo(page, 'Código de cuenta').fill('4300');
  await expect(boton(page, 'Asignar')).toBeDisabled();
  await campo(page, 'Código de cuenta').fill(cuenta);
  await enviar(page, 'Asignar');
  await expect(page.getByTestId(`cuenta-${cuenta}`)).toContainText(socio);

  await apartado(page, 'Resumen');
  await expect(page.getByTestId('aviso-sin_limites')).toBeVisible();
  await expect(page.getByTestId('aviso-saldo_sin_documentar')).toContainText(
    socio,
  );
  await expect(
    page.getByTestId('total-parte').filter({ hasText: socio }),
  ).toContainText(/10\.?000,00/);
  await expect(page.getByRole('row').filter({ hasText: cuenta })).toContainText(
    /Le debemos 10\.?000,00/,
  );
});

test('operaciones: la factura cambia de tipo y lo registrado a mano se anula', async ({
  page,
}) => {
  await entrar(page, administracion, 'Operaciones');
  const factura = page.getByTestId('operacion-factura');
  await expect(factura).toContainText('Servicios');
  for (const [tipo, texto, version] of [
    ['bienes', 'Compra o venta de bienes', false],
    ['servicios', 'Servicios', true],
  ] as const) {
    await factura.getByRole('button', { name: 'Cambiar tipo' }).click();
    await campo(page, 'Motivo').fill(motivo);
    await expect(boton(page, 'Guardar')).toBeDisabled();
    await campo(page, 'Tipo nuevo').selectOption(tipo);
    const cab = await enviar(page, 'Guardar');
    expect(!!cab['if-match']).toBe(version);
    await expect(factura).toContainText(texto);
  }
  await expect(factura).toContainText('Corregido a mano');

  await page.getByRole('button', { name: 'Registrar operación' }).click();
  await campo(page, 'Parte vinculada').selectOption({
    label: `${socio} · Socio único`,
  });
  await campo(page, 'Fecha').fill(`${ej}-09-01`);
  await campo(page, 'Descripción').fill(`Cesión ${clave}`);
  await campo(page, 'Importe').fill('300,5x');
  await expect(boton(page, 'Registrar')).toBeDisabled();
  await campo(page, 'Importe').fill('300,50');
  await enviar(page, 'Registrar');
  const manual = page.getByTestId('operacion-manual');
  await expect(manual).toContainText('300,50');

  await page.getByLabel(/^Tipo de operación/).selectOption('cesion_personal');
  await expect(factura).toHaveCount(0);
  await manual.getByRole('button', { name: 'Anular' }).click();
  await decidir(page, true);
  await expect(page.getByText('No hay operaciones.')).toBeVisible();
});

test('límites: los carga la empresa y el resumen avisa al superarlos', async ({
  page,
}) => {
  await entrar(page, administracion, 'Límites');
  const fila = page.getByTestId('limite-informacion-persona');
  await expect(fila).toContainText('Sin cargar');
  await fila.getByRole('button', { name: 'Cargar' }).click();
  await campo(page, 'Límite').fill('10.000');
  await campo(page, 'Norma').fill('Norma sintética');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  await expect(fila).toContainText(/10\.?000,00/);
  // Alcanzar justo el límite no lo supera.
  await apartado(page, 'Resumen');
  await expect(page.getByTestId('aviso-saldo_sin_documentar')).toBeVisible();
  await expect(page.getByTestId('aviso-umbral_informacion')).toHaveCount(0);

  await apartado(page, 'Límites');
  await fila.getByRole('button', { name: 'Corregir' }).click();
  await campo(page, 'Límite').fill('9.999,99');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeTruthy();
  await expect(fila).toContainText(/9\.?999,99/);
  await apartado(page, 'Resumen');
  await expect(page.getByTestId('aviso-umbral_informacion')).toContainText(
    'modelo 232',
  );
});

test('valor de mercado: el expediente lo aprueba otra persona', async ({
  page,
  browser,
}) => {
  await entrar(page, gerente, 'Valor de mercado');
  await page.getByRole('button', { name: 'Preparar expediente' }).click();
  await campo(page, 'Parte vinculada').selectOption({
    label: `${socio} · Socio único`,
  });
  await campo(page, 'Tipo').selectOption('prestamo');
  await campo(page, 'Comparable 1').fill('Préstamo comparable');
  await campo(page, 'Fuente 1').fill('Fuente sintética');
  await campo(page, 'Valor 1').fill('5 %');
  await campo(page, 'Conclusión').fill(`En rango de mercado ${clave}`);
  await expect(boton(page, 'Preparar')).toBeDisabled();
  await subir(page, 'comparables');
  await enviar(page, 'Preparar');
  const fila = page.getByTestId('expediente');
  await expect(fila).toContainText('Lo aprueba otra persona.');
  await expect(fila.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await entrar(otra, otroGerente, 'Valor de mercado');
  await otra
    .getByTestId('expediente')
    .getByRole('button', { name: 'Aprobar' })
    .click();
  await decidir(otra);
  await expect(otra.getByTestId('expediente')).toContainText('Aprobado');
  await apartado(otra, 'Resumen');
  await expect(otra.getByTestId('aviso-umbral_informacion')).toBeVisible();
  await expect(otra.getByTestId('aviso-saldo_sin_documentar')).toHaveCount(0);
  await contexto.close();
});

test('socio único: el contrato se inscribe con su número y se puede anular', async ({
  page,
}) => {
  await entrar(page, administracion, 'Socio único');
  await page.getByRole('button', { name: 'Añadir contrato' }).click();
  await campo(page, 'Fecha del contrato').fill(`${ej}-01-01`);
  await campo(page, 'Objeto').fill(`Préstamo ${clave}`);
  await campo(page, 'Condiciones').fill('Condiciones sintéticas');
  await campo(page, 'Importe').fill('10.000');
  await subir(page, 'contrato');
  await enviar(page, 'Añadir');
  const fila = page.getByTestId('contrato').filter({ hasText: clave });
  await expect(fila).toContainText('Sin inscribir');
  await fila.getByRole('button', { name: 'Inscribir' }).click();
  await expect(boton(page, 'Inscribir')).toBeDisabled();
  await campo(page, 'Fecha de inscripción').fill(`${ej}-02-01`);
  expect((await enviar(page, 'Inscribir'))['if-match']).toBeTruthy();
  await expect(fila).toContainText(`Inscrito el ${ej}-02-01`);
  const numero = fila.getByRole('cell').first();
  await expect(numero).toHaveText(/^\d+$/);
  const n = (await numero.textContent())!;
  await fila.getByRole('button', { name: 'Anular' }).click();
  await expect(dialogo(page)).toContainText(`conserva su número ${n}`);
  await decidir(page, true);
  await expect(fila).toContainText('Anulado');
  await expect(numero).toHaveText(n);
});

test('intereses: se calculan, los contabiliza otra persona y se anulan', async ({
  page,
  browser,
}) => {
  await entrar(page, gerente, 'Intereses');
  await expect(page.getByText('modelo 123')).toBeVisible();
  await page.getByRole('button', { name: 'Calcular intereses' }).click();
  await campo(page, 'Cuenta asignada').selectOption({
    label: `${cuenta} · ${socio}`,
  });
  await campo(page, 'Tipo anual').fill('5');
  await campo(page, 'Cuenta de gasto').fill('6620');
  await campo(page, 'De dónde sale el tipo').fill('Tipo sintético');
  // La retención no tiene valor por defecto.
  await expect(boton(page, 'Proponer')).toBeDisabled();
  await campo(page, 'Retención').fill('19');
  await enviar(page, 'Proponer');
  const fila = page.getByTestId(`interes-${cuenta}`);
  // 10.000 € al 5 % durante 365 días; retención del 19 %.
  await expect(fila).toContainText('6620: debe 500,00');
  await expect(fila).toContainText('4751: haber 95,00');
  await expect(fila).toContainText(`${cuenta}: haber 405,00`);
  await expect(fila).toContainText('Los contabiliza otra persona.');
  await expect(fila.getByRole('button', { name: 'Contabilizar' })).toHaveCount(
    0,
  );

  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await entrar(otra, otroGerente, 'Intereses');
  const suya = otra.getByTestId(`interes-${cuenta}`);
  await suya.getByRole('button', { name: 'Contabilizar' }).click();
  await decidir(otra);
  await expect(suya).toContainText('Contabilizado');
  await apartado(otra, 'Operaciones');
  await otra.getByLabel(/^Tipo de operación/).selectOption('intereses');
  await expect(otra.getByTestId('operacion-apunte')).toContainText('500,00');
  await apartado(otra, 'Intereses');
  await suya.getByRole('button', { name: 'Anular' }).click();
  await decidir(otra, true);
  await expect(suya).toContainText('Anulado');
  await contexto.close();
});

test('el cuadre con el grupo compara las facturas con lo que se elimina', async ({
  page,
  browser,
}) => {
  // Sin permiso de consolidación sobre la filial no se ven sus cifras.
  const sinPermiso = await browser.newContext();
  const suya = await sinPermiso.newPage();
  await entrar(suya, gerente, 'Cuadre con el grupo');
  await suya.getByLabel(/^Grupo/).selectOption({ label: grupo });
  await expect(
    suya.getByText('No tienes permiso de consolidación'),
  ).toBeVisible();
  await expect(suya.getByTestId('par-vinculado')).toHaveCount(0);
  await sinPermiso.close();

  await entrar(page, admin, 'Cuadre con el grupo');
  await page.getByLabel(/^Grupo/).selectOption({ label: grupo });
  const par = page.getByTestId('par-vinculado');
  await expect(par).toContainText(`a ${filial}`);
  await expect(par).toContainText('Sin aplicar');
  await expect(par.getByText('Cuadra', { exact: true })).toBeVisible();

  // Si la factura deja de contar como operación, aparece la diferencia.
  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await entrar(otra, administracion, 'Operaciones');
  const factura = otra.getByTestId('operacion-factura');
  await factura.getByRole('button', { name: 'Cambiar tipo' }).click();
  await campo(otra, 'Tipo nuevo').selectOption('excluida');
  await campo(otra, 'Motivo').fill(motivo);
  await enviar(otra, 'Guardar');
  await contexto.close();
  await page.reload();
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ej));
  await apartado(page, 'Cuadre con el grupo');
  await page.getByLabel(/^Grupo/).selectOption({ label: grupo });
  await expect(par).toContainText('No cuadra');
  await expect(par).toContainText(/Ventas 1\.?500,25/);
});

test('el lector solo mira, el jefe de obra no entra y nada se desborda', async ({
  page,
  browser,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, lector, 'Resumen');
  for (const vista of [
    'Resumen',
    'Partes y cuentas',
    'Operaciones',
    'Límites',
    'Valor de mercado',
    'Socio único',
    'Intereses',
  ]) {
    await apartado(page, vista);
    await expect(page.getByRole('region').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
      vista,
    ).toBe(true);
    await expect(
      page.getByRole('main').getByRole('button', {
        name: /Añadir|Registrar|Cargar|Corregir|Preparar|Calcular|Anular|Cambiar|Retirar|Asignar|Aprobar|Contabilizar/,
      }),
      vista,
    ).toHaveCount(0);
  }

  const contexto = await browser.newContext();
  const obra = await contexto.newPage();
  await entrar(obra, jefe);
  await expect(
    obra.getByText('No tienes permiso para consultar las operaciones'),
  ).toBeVisible();
  await expect(
    obra.getByRole('link', { name: 'Operaciones vinculadas' }),
  ).toHaveCount(0);
  const r = await request.get(`${api}/vinculadas/resumen?ejercicio=${ej}`, {
    headers: cabeceras(jefe),
  });
  expect(r.status()).toBe(403);
  await contexto.close();
});

test('la baja pone fin a la vinculación y la cuenta se retira', async ({
  page,
}) => {
  await entrar(page, administracion, 'Partes y cuentas');
  await page
    .getByTestId(`cuenta-${cuenta}`)
    .getByRole('button', { name: 'Retirar' })
    .click();
  await decidir(page, true);
  await expect(page.getByTestId(`cuenta-${cuenta}`)).toHaveCount(0);
  const fila = page.getByTestId('parte-vinculada').filter({ hasText: socio });
  await fila.getByRole('button', { name: 'Dar de baja' }).click();
  await campo(page, 'Último día').fill(`${ej}-12-31`);
  await campo(page, 'Motivo').fill(motivo);
  expect((await enviar(page, 'Dar de baja'))['if-match']).toBeTruthy();
  await expect(fila).toContainText(`Hasta el ${ej}-12-31`);
  await expect(fila.getByRole('button')).toHaveCount(0);
});
