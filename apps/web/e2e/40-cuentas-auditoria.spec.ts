import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto, CuentasFormuladasDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
// Cada pasada usa un ejercicio libre, distinto de los de las specs 38 y 39.
const EJERCICIOS = [2018, 2015, 2012, 2009, 2006, 2003];
const cliente = `Cliente sintético ${clave}`;
let ej = 0;
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let otroGerente: AuthTokensDto;
let administracion: AuthTokensDto;
let auditor: AuthTokensDto;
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
      data: { email, password, fullName: 'Prueba cuentas' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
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
    // También el año anterior: con asientos y sin cerrar no deja cerrar este, y
    // la spec 36 apunta en un año al azar.
    const { total } = await leer(
      `/contabilidad/asientos?desde=${a - 1}-01-01&hasta=${a}-12-31&limit=1`,
    );
    const { ediciones } = await leer(`/cuentas-anuales/${a}`);
    if (!total && !ediciones.length) {
      ej = a;
      break;
    }
  }
  expect(ej, 'Sin ejercicios libres: vacía la BD').toBeGreaterThan(0);

  await crear('/contabilidad/cuentas/inicializar', {});
  await crear('/contabilidad/pgc/inicializar', { plantilla: 'normal' });
  for (const [fecha, debe, haber, importe] of [
    ['01-10', '5720', '1000', 10_000],
    ['06-30', '5720', '7050', 4_000],
  ] as const)
    await crear('/contabilidad/asientos', {
      fecha: `${ej}-${fecha}`,
      concepto: `Asiento sintético ${clave}`,
      lineas: [
        { cuenta: debe, debe: importe },
        { cuenta: haber, haber: importe },
      ],
    });
  await crear('/contacts', { kind: 'cliente', legalName: cliente });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string, n = '') => {
    const correo = `${role}${n}-r64-${clave.toLowerCase()}@prueba.invalid`;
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
  auditor = await usuario('auditor');
  jefe = await usuario('obra');
});

async function entrar(page: Page, tokens: AuthTokensDto, ruta: string) {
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
  await page.goto(ruta);
}
async function abrir(page: Page, tokens: AuthTokensDto, ruta: string) {
  await entrar(page, tokens, ruta);
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ej));
}
const apartados = (page: Page) =>
  page.getByRole('navigation', { name: 'Apartados' });
const apartado = (page: Page, name: string) =>
  apartados(page).getByRole('button', { name, exact: true }).click();
const dialogo = (page: Page) => page.getByRole('dialog');

async function decidir(page: Page, motivo?: string) {
  if (motivo) await dialogo(page).getByLabel('Motivo').fill(motivo);
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo(page)).toHaveCount(0);
}
async function enviar(page: Page, boton: string) {
  await dialogo(page).getByRole('button', { name: boton, exact: true }).click();
  await expect(dialogo(page)).toHaveCount(0);
}
async function subir(page: Page, nombre: string) {
  await dialogo(page)
    .getByLabel('Subir documento')
    .setInputFiles({
      name: `${nombre}-${clave}.pdf`,
      mimeType: 'application/pdf',
      buffer: Buffer.from(`%PDF-1.4\n% ${nombre} sintético ${clave}\n%%EOF`),
    });
  await expect(dialogo(page).locator('select')).not.toHaveValue('');
}

test('solicitudes: se entrega el extracto del ERP o un documento', async ({
  page,
}) => {
  await abrir(page, administracion, '/auditoria-externa');
  await expect(
    apartados(page).getByRole('button', { name: 'Accesos' }),
  ).toHaveCount(0);
  for (const tipo of ['sumas_saldos', 'otro']) {
    await page.getByRole('button', { name: 'Añadir solicitud' }).click();
    const d = dialogo(page);
    const anadir = d.getByRole('button', { name: 'Añadir', exact: true });
    await d.getByLabel('Documentación').selectOption(tipo);
    await d.getByLabel('Qué ha pedido').fill(`Petición ${tipo} ${clave}`);
    await expect(anadir).toBeDisabled();
    await d.getByLabel('Fecha límite').fill(`${ej + 1}-04-30`);
    await enviar(page, 'Añadir');
  }
  const saldos = page.getByTestId('solicitud-sumas_saldos');
  await saldos.getByRole('button', { name: 'Entregar' }).click();
  const peticion = page.waitForRequest((r) => r.url().endsWith('/entregar'));
  await enviar(page, 'Entregar');
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  expect(cab['if-match']).toBeTruthy();
  await expect(saldos).toContainText('Entregada');
  await saldos.getByRole('button', { name: 'Ver entrega' }).click();
  await expect(dialogo(page)).toContainText(`Datos a ${ej}-12-31`);
  await expect(dialogo(page)).toContainText(/14\.?000,00/);
  const descarga = page.waitForEvent('download');
  await dialogo(page).getByRole('button', { name: 'Descargar CSV' }).click();
  const csv = await readFile(await (await descarga).path(), 'utf8');
  expect(csv).toContain('"Cuenta";"Nombre";"Apertura"');
  expect(csv).toContain('"-10.000,00"');
  await dialogo(page).getByRole('button', { name: 'Cerrar' }).click();
  await saldos.getByRole('button', { name: 'Aceptada' }).click();
  await expect(saldos).toContainText('Aceptada');

  // Sin documento elegido no se entrega nada.
  const otro = page.getByTestId('solicitud-otro');
  await otro.getByRole('button', { name: 'Entregar' }).click();
  await expect(
    dialogo(page).getByRole('button', { name: 'Entregar', exact: true }),
  ).toBeDisabled();
  await subir(page, 'contrato');
  await enviar(page, 'Entregar');
  await expect(otro).toContainText('Entregada');
});

test('ajustes: cuadran, los acepta otra persona y se contabilizan', async ({
  page,
  browser,
}) => {
  await abrir(page, gerente, '/auditoria-externa');
  await apartado(page, 'Ajustes');
  await page.getByRole('button', { name: 'Proponer ajuste' }).click();
  const d = dialogo(page);
  await d.getByLabel('Descripción').fill(`Gasto sin registrar ${clave}`);
  await d.getByLabel('Referencia del auditor').fill(`PT-${clave}`);
  await d.getByLabel('Cuenta 1').fill('6210');
  await d.getByLabel('Debe 1').fill('100,50');
  await d.getByLabel('Cuenta 2').fill('5720');
  await d.getByLabel('Haber 2').fill('100');
  await expect(d.getByRole('alert')).toContainText('no cuadran');
  await expect(d.getByRole('button', { name: 'Proponer' })).toBeDisabled();
  await d.getByLabel('Haber 2').fill('100,50');
  await expect(d).toContainText('Efecto en el resultado: −100,50');
  await enviar(page, 'Proponer');
  const fila = page.getByTestId(`ajuste-PT-${clave}`);
  await expect(fila).toContainText('Lo acepta otra persona.');
  await expect(fila.getByRole('button', { name: 'Aceptar' })).toHaveCount(0);

  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await abrir(otra, otroGerente, '/auditoria-externa');
  await apartado(otra, 'Ajustes');
  const suya = otra.getByTestId(`ajuste-PT-${clave}`);
  await suya.getByRole('button', { name: 'Aceptar' }).click();
  await decidir(otra);
  await expect(suya).toContainText('Aceptado');
  await suya.getByRole('button', { name: 'Contabilizar' }).click();
  await decidir(otra);
  await expect(suya).toContainText('Contabilizado');
  await contexto.close();
});

test('confirmación con diferencia explicada y muestra repetible', async ({
  page,
}) => {
  await abrir(page, administracion, '/auditoria-externa');
  await apartado(page, 'Confirmaciones');
  await page.getByRole('button', { name: 'Preparar confirmación' }).click();
  await dialogo(page).getByLabel('Buscar por nombre').fill(cliente);
  await dialogo(page)
    .getByLabel('Destinatario')
    .selectOption({ label: cliente });
  await enviar(page, 'Preparar');
  const fila = page.getByRole('row').filter({ hasText: cliente });
  await fila.getByRole('button', { name: 'Ver carta' }).click();
  await expect(dialogo(page)).toContainText(`A la atención de ${cliente}`);
  await dialogo(page).getByRole('button', { name: 'Cerrar' }).click();

  await fila.getByRole('button', { name: 'Enviada' }).click();
  await dialogo(page)
    .getByLabel('Fecha de envío')
    .fill(`${ej + 1}-01-15`);
  await enviar(page, 'Guardar');
  await fila.getByRole('button', { name: 'Anotar respuesta' }).click();
  await subir(page, 'respuesta');
  await dialogo(page)
    .getByLabel('Fecha de la respuesta')
    .fill(`${ej + 1}-02-15`);
  // Sin el saldo no se puede guardar: no se toma por cero.
  await expect(
    dialogo(page).getByRole('button', { name: 'Guardar respuesta' }),
  ).toBeDisabled();
  await dialogo(page).getByLabel('Saldo confirmado').fill('100');
  await enviar(page, 'Guardar respuesta');
  await expect(fila).toContainText('Con diferencia');
  await fila.getByRole('button', { name: 'Conciliar' }).click();
  await dialogo(page).getByLabel('Partida 1').fill('Factura en camino');
  await dialogo(page).getByLabel('Importe 1').fill('100');
  await enviar(page, 'Conciliar');
  await expect(fila).toContainText('Conciliada');

  await apartado(page, 'Muestreo');
  const form = page.getByRole('form', { name: 'Muestra' });
  await form.getByLabel('Población').selectOption('asientos');
  await form.getByLabel('Tamaño').fill('2');
  const sacar = form.getByRole('button', { name: 'Sacar muestra' });
  await expect(sacar).toBeDisabled();
  await form.getByLabel('Semilla').fill(clave);
  await sacar.click();
  await expect(page.getByText(`2 de 3 elementos`)).toBeVisible();
  const descarga = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar CSV' }).click();
  const csv = await readFile(await (await descarga).path(), 'utf8');
  expect(csv).toContain(`"Semilla";"${clave}"`);
});

test('el auditor solo ve su ejercicio y no puede cambiar nada', async ({
  page,
  browser,
  request,
}) => {
  const contexto = await browser.newContext();
  const direccion = await contexto.newPage();
  await abrir(direccion, gerente, '/auditoria-externa');
  await apartado(direccion, 'Accesos');
  await direccion.getByRole('button', { name: `Dar acceso a ${ej}` }).click();
  const nombre = `Prueba auditor ${clave}`;
  await dialogo(direccion)
    .getByLabel('Auditor')
    .selectOption({ label: nombre });
  await dialogo(direccion).getByLabel('Hasta qué día').fill('2099-12-31');
  await enviar(direccion, 'Dar acceso');
  const acceso = direccion.getByRole('row').filter({ hasText: nombre });
  await expect(acceso).toContainText('Vigente');

  // Desde la portada acaba en su apartado, sin el resto del ERP.
  const rechazadas: string[] = [];
  page.on('response', (r) => {
    if (r.status() === 403) rechazadas.push(r.url());
  });
  await entrar(page, auditor, '/');
  await expect(page).toHaveURL(/\/auditoria-externa$/);
  await expect(
    page.getByRole('heading', { name: 'Auditoría externa' }),
  ).toBeVisible();
  const menu = page.getByRole('complementary');
  await expect(
    menu.getByRole('link', { name: 'Cuentas anuales' }),
  ).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Obras' })).toHaveCount(0);
  await expect(page.getByLabel('Ejercicio')).toHaveValue(String(ej));
  const otro = page.getByTestId('solicitud-otro');
  const descarga = page.waitForEvent('download');
  await otro.getByRole('button', { name: 'Descargar' }).click();
  expect((await descarga).suggestedFilename()).toBe(`contrato-${clave}.pdf`);
  for (const b of ['Aceptada', 'Devuelta'])
    await expect(otro.getByRole('button', { name: b })).toHaveCount(0);
  for (const [vista, boton] of [
    ['Solicitudes', 'Añadir solicitud'],
    ['Confirmaciones', 'Preparar confirmación'],
    ['Ajustes', 'Proponer ajuste'],
  ]) {
    await apartado(page, vista);
    await expect(page.getByRole('region').first()).toBeVisible();
    await expect(page.getByRole('button', { name: boton })).toHaveCount(0);
  }
  await menu.getByRole('link', { name: 'Cuentas anuales' }).click();
  // Los borradores no son para el auditor.
  await expect(page.getByText('no están formuladas')).toBeVisible();
  await expect(
    apartados(page).getByRole('button', { name: 'Paso a libro oficial' }),
  ).toHaveCount(0);
  expect(rechazadas).toEqual([]);

  // La API lo vuelve a comprobar: otro ejercicio y escribir dan 403.
  const ajeno = await request.get(
    `${api}/auditoria-externa/solicitudes?ejercicio=${ej - 1}`,
    { headers: cabeceras(auditor) },
  );
  expect(ajeno.status()).toBe(403);
  expect((await ajeno.json()).errorCode).toBe('AUDIT_YEAR_FORBIDDEN');
  const escritura = await request.post(`${api}/auditoria-externa/ajustes`, {
    headers: cabeceras(auditor),
    data: {},
  });
  expect(escritura.status()).toBe(403);

  await acceso.getByRole('button', { name: /Revocar/ }).click();
  await decidir(direccion, 'Fin sintético del encargo');
  await expect(acceso).toContainText('Revocado');
  await page.reload();
  await expect(
    page.getByText('Todavía no tienes acceso a ningún ejercicio.'),
  ).toBeVisible();
  await contexto.close();
});

test('memoria: los impedimentos se ven y un texto ajeno no se pisa', async ({
  page,
  request,
}) => {
  await abrir(page, administracion, '/cuentas-anuales');
  const form = page.getByRole('form', { name: 'Abrir borrador' });
  await form.getByLabel(/^Modelo/).selectOption('normal');
  const boton = form.getByRole('button', { name: 'Abrir borrador' });
  await expect(boton).toBeDisabled();
  await form.getByLabel('Motivo').fill('Motivo sintético del modelo');
  await boton.click();
  await expect(page.getByTestId('impedimento-ejercicio_abierto')).toBeVisible();
  await expect(page.getByTestId('impedimento-notas_vacias')).toBeVisible();
  // Formular es de dirección.
  await expect(
    page.getByRole('button', { name: 'Formular', exact: true }),
  ).toHaveCount(0);

  const leer = async (): Promise<CuentasFormuladasDto> =>
    (
      await request.get(`${api}/cuentas-anuales/${ej}`, {
        headers: cabeceras(admin),
      })
    ).json();
  const escribir = async (n: {
    codigo: string;
    version: number | null;
    texto?: string;
  }) => {
    const r = await request.put(
      `${api}/cuentas-anuales/${ej}/notas/${n.codigo}`,
      {
        headers: { ...cabeceras(admin), 'If-Match': `"${n.version}"` },
        data: { texto: n.texto || `Texto sintético ${n.codigo}` },
      },
    );
    expect(r.ok(), `${n.codigo} · HTTP ${r.status()}`).toBe(true);
  };
  await apartado(page, 'Memoria');
  const nota = page.getByTestId('nota-actividad');
  await nota.getByRole('button', { name: 'Editar' }).click();
  await nota.getByRole('textbox').fill('Texto que llega tarde');
  const notas = (await leer()).borrador!.notas;
  await escribir({
    ...notas.find((n) => n.codigo === 'actividad')!,
    texto: `Otra persona ${clave}`,
  });
  await nota.getByRole('button', { name: 'Guardar nota' }).click();
  await page.getByRole('button', { name: 'Recargar' }).click();
  await expect(nota.getByRole('textbox')).toHaveValue('Texto que llega tarde');
  await nota.getByRole('button', { name: 'Cancelar' }).click();
  await expect(nota).toContainText(`Otra persona ${clave}`);
  await nota.getByRole('button', { name: 'Editar' }).click();
  await nota.getByRole('textbox').fill(`Actividad sintética ${clave}`);
  await nota.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(nota.getByRole('textbox')).toHaveCount(0);
  await expect(nota).toContainText(`Actividad sintética ${clave}`);

  for (const n of (await leer()).borrador!.notas)
    if (!n.texto) await escribir(n);
  const cierre = await request.post(
    `${api}/contabilidad/ejercicios/${ej}/cerrar`,
    { headers: cabeceras(admin) },
  );
  expect(cierre.ok(), await cierre.text()).toBe(true);
  await page.reload();
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ej));
  await expect(page.getByText('Se pueden formular.')).toBeVisible();
});

test('formulación, firma, aprobación por otra persona y depósito', async ({
  page,
  browser,
}) => {
  await abrir(page, gerente, '/cuentas-anuales');
  await page.getByRole('button', { name: 'Formular', exact: true }).click();
  await dialogo(page)
    .getByLabel('Fecha')
    .fill(`${ej + 1}-03-31`);
  await enviar(page, 'Formular');
  const edicion = page.getByTestId('edicion-1');
  await expect(edicion).toContainText('Formulada');
  await expect(
    page.getByText('Las aprueba otra persona de dirección.'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Pedir la firma' }).click();
  await dialogo(page)
    .getByLabel('Administradores')
    .fill(`Administrador sintético ${clave}`);
  await enviar(page, 'Pedir firma');
  const firma = page.getByTestId('solicitud-firma');
  await firma.getByRole('button', { name: 'Firmar' }).click();
  const registrar = dialogo(page).getByRole('button', {
    name: 'Registrar firma',
  });
  await expect(registrar).toBeDisabled();
  const lienzo = dialogo(page).getByLabel('Recuadro de firma');
  await lienzo.scrollIntoViewIfNeeded();
  const c = (await lienzo.boundingBox())!;
  await page.mouse.move(c.x + 30, c.y + 30);
  await page.mouse.down();
  await page.mouse.move(c.x + 120, c.y + 70, { steps: 5 });
  await page.mouse.up();
  await enviar(page, 'Registrar firma');
  await expect(firma.getByRole('button', { name: 'Firmar' })).toHaveCount(0);

  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await abrir(otra, otroGerente, '/cuentas-anuales');
  await otra.getByRole('button', { name: 'Aprobar' }).click();
  await subir(otra, 'acta');
  await dialogo(otra)
    .getByLabel('Fecha de aprobación')
    .fill(`${ej + 1}-06-30`);
  await enviar(otra, 'Aprobar');
  await expect(otra.getByTestId('edicion-1')).toContainText('Aprobada');

  await otra.getByRole('button', { name: 'Registrar depósito' }).click();
  await subir(otra, 'justificante');
  await dialogo(otra)
    .getByLabel('Fecha del depósito')
    .fill(`${ej + 1}-07-15`);
  await dialogo(otra).getByLabel('Referencia').fill(`REG-${clave}`);
  await enviar(otra, 'Registrar depósito');
  await expect(otra.getByTestId('edicion-1')).toContainText(`REG-${clave}`);

  // El fichero descargado es, byte a byte, el de la huella que se enseña.
  await apartado(otra, 'Depósito');
  await expect(otra.getByText('No es el fichero oficial')).toBeVisible();
  const fila = otra.getByRole('row').nth(1);
  const descarga = otra.waitForEvent('download');
  await fila.getByRole('button', { name: /^Descargar/ }).click();
  const bytes = await readFile(await (await descarga).path());
  await expect(fila).toContainText(
    createHash('sha256').update(bytes).digest('hex'),
  );
  await contexto.close();
});

test('nada se desborda en móvil', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [ruta, vistas] of [
    ['/cuentas-anuales', ['Cuentas', 'Memoria', 'Depósito']],
    [
      '/auditoria-externa',
      ['Solicitudes', 'Confirmaciones', 'Muestreo', 'Ajustes', 'Accesos'],
    ],
  ] as const) {
    await abrir(page, gerente, ruta);
    for (const v of vistas) {
      await apartado(page, v);
      await page.waitForLoadState('networkidle');
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
        `${ruta} · ${v}`,
      ).toBe(true);
    }
  }
  await page.goto('/cuentas-anuales');
  await page.getByLabel('Ejercicio', { exact: true }).fill(String(ej));
  await apartado(page, 'Paso a libro oficial');
  await expect(page.getByTestId('punto-numeracion_correlativa')).toBeVisible();
});

test('un jefe de obra no ve los apartados ni sus datos', async ({
  page,
  request,
}) => {
  await entrar(page, jefe, '/cuentas-anuales');
  await expect(
    page.getByText('No tienes permiso para consultar las cuentas anuales'),
  ).toBeVisible();
  for (const name of ['Cuentas anuales', 'Auditoría externa'])
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
  for (const ruta of [
    `/cuentas-anuales/${ej}`,
    `/auditoria-externa/solicitudes?ejercicio=${ej}`,
  ]) {
    const r = await request.get(`${api}${ruta}`, { headers: cabeceras(jefe) });
    expect(r.status(), ruta).toBe(403);
  }
});
