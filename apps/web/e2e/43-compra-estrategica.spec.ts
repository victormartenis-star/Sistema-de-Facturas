import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Cifras sintéticas; cada pasada usa nombres propios porque la base se
// conserva entre ejecuciones.
const clave = randomUUID().slice(0, 6).toUpperCase();
const titulo = `Tabiquería ${clave}`;
const concepto = `Tabiquería sintética ${clave}`;
const ganador = `Tabiques Y ${clave}`;
const serie = `s66-${clave.toLowerCase()}`;
const motivo = `Plazo de entrega sintético ${clave}`;
const MES = new Date().toISOString().slice(0, 7);
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let administracion: AuthTokensDto;
let lector: AuthTokensDto;
let jefe: AuthTokensDto;
let proyecto = '';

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
      data: { email, password, fullName: 'Prueba compra estratégica' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const enviar = async (
    metodo: 'post' | 'put',
    ruta: string,
    data: object,
  ): Promise<{ id: string; version: number }> => {
    const r = await request[metodo](`${api}${ruta}`, {
      headers: cabeceras(admin),
      data,
    });
    const texto = await r.text();
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${texto}`).toBe(true);
    return texto ? JSON.parse(texto) : { id: '', version: 0 };
  };

  // Comparativo: presupuesto 2.000 €, ofertas de 1.800, 1.900 y 1.700 y
  // adjudicación a la de 1.900, que no es la más barata.
  const obra = await enviar('post', '/projects', {
    code: `OB66-${clave}`,
    name: `Obra sintética ${clave}`,
  });
  proyecto = obra.id;
  const fase = await enviar('post', `/projects/${obra.id}/phases`, {
    code: `F66-${clave}`,
    name: 'Fase sintética',
  });
  const b = await enviar('post', `/projects/${obra.id}/budgets`, {
    name: 'Presupuesto sintético',
  });
  const partida = await enviar('post', `/budgets/${b.id}/items`, {
    code: `P66-${clave}`,
    name: concepto,
    unit: 'm2',
    unitPrice: 20,
    quantity: 100,
    level: 3,
    phaseId: fase.id,
  });
  const c = await enviar('post', '/comparativos', {
    projectId: obra.id,
    phaseId: fase.id,
    title: titulo,
  });
  const ofertas: string[] = [];
  for (const [nombre, precio] of [
    [`Tabiques X ${clave}`, 18],
    [ganador, 19],
    [`Tabiques Z ${clave}`, 17],
  ] as const) {
    const contacto = await enviar('post', '/contacts', {
      kind: 'proveedor',
      legalName: nombre,
    });
    ofertas.push(
      (
        await enviar('post', `/comparativos/${c.id}/ofertas`, {
          contactId: contacto.id,
          lineas: [
            { budgetItemId: partida.id, unitPrice: precio, quantity: 100 },
          ],
        })
      ).id,
    );
  }
  await enviar('post', `/comparativos/${c.id}/adjudicar`, {
    ofertaId: ofertas[1],
  });

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-r66-${clave.toLowerCase()}@prueba.invalid`;
    const u = await enviar('post', '/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role} ${clave}`,
    });
    if (role === 'obra')
      await enviar('put', `/users/${u.id}/acceso-obras`, {
        projectIds: [proyecto],
      });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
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
  await page.goto('/compras-estrategicas');
  await page.getByLabel('Mes del cuadro').fill(MES);
  if (vista) await apartado(page, vista).click();
}
const apartado = (page: Page, vista: string) =>
  page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: vista, exact: true });
const dialogo = (page: Page) => page.getByRole('dialog');
// La etiqueta envuelve el control: su texto incluye las opciones del select.
const campo = (page: Page, etiqueta: string) =>
  dialogo(page).getByLabel(
    new RegExp(`^${etiqueta.replace(/[()%,]/g, (c) => `\\${c}`)}`),
  );
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest(
    (r) => r.method() !== 'GET' && r.url().includes('/compras/'),
  );
  await dialogo(page).getByRole('button', { name: texto, exact: true }).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}

test('cuadro del mes y excepción decidida por otra persona', async ({
  page,
}) => {
  await entrar(page, administracion, 'Cuadro de compras');
  const lote = page.getByTestId(`lote-comparativo-${titulo}`);
  await expect(lote).toContainText('1900,00');
  await expect(lote).toContainText('100,00');
  await expect(lote).toContainText('No es la más barata');
  await lote.getByRole('button', { name: 'Pedir excepción' }).click();
  await expect(
    dialogo(page).getByRole('button', { name: 'Pedir excepción', exact: true }),
  ).toBeDisabled();
  await campo(page, 'Motivo').fill(motivo);
  expect((await enviar(page, 'Pedir excepción'))['if-match']).toBeUndefined();
  // Administración no decide excepciones.
  await apartado(page, 'Excepciones').click();
  await expect(page.getByRole('button', { name: 'Decidir' })).toHaveCount(0);

  const otra = await page.context().newPage();
  await entrar(otra, gerente, 'Excepciones');
  const fila = otra
    .getByRole('row')
    .filter({ hasText: motivo })
    .filter({ hasText: 'Pendiente' });
  await fila.first().getByRole('button', { name: 'Decidir' }).click();
  await campo(otra, 'Nota').fill('Aprobada en prueba');
  expect((await enviar(otra, 'Decidir'))['if-match']).toBe('"1"');

  // La decisión es de otra sesión: se ve al volver a cargar.
  await page.reload();
  await page.getByLabel('Mes del cuadro').fill(MES);
  await expect(lote).toContainText('Justificado');
  await expect(
    lote.getByRole('button', { name: 'Pedir excepción' }),
  ).toHaveCount(0);
});

test('banco de precios: referencia, índice, anulación y jefe de obra', async ({
  page,
}) => {
  await entrar(page, administracion, 'Banco de precios');
  await page.getByLabel('Concepto', { exact: true }).fill(concepto);
  await page.getByLabel('Unidad', { exact: true }).fill('m2');
  await expect(page.getByTestId(`precio-${concepto}`)).toHaveCount(1);
  for (const euros of ['20', '21']) {
    await page.getByRole('button', { name: 'Alta manual' }).click();
    await campo(page, 'Concepto').fill(concepto);
    await campo(page, 'Unidad').fill('m2');
    await campo(page, 'Precio unitario').fill(euros);
    await enviar(page, 'Añadir');
  }
  await expect(page.getByTestId('referencia')).toContainText('3 precios');
  await expect(page.getByTestId('referencia')).toContainText('20,00');

  // Índice de la serie propia y precios actualizados.
  await page.getByLabel('Serie de índices').fill(serie);
  await page.getByRole('button', { name: 'Fijar un mes' }).click();
  await campo(page, 'Mes').fill(MES);
  await campo(page, 'Valor').fill('100');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  await page.getByLabel('Actualizar con la serie').fill(serie);
  await expect(
    page.getByRole('columnheader', { name: 'Actualizado' }),
  ).toBeVisible();

  // Anular pide la versión leída.
  await page
    .getByTestId(`precio-${concepto}`)
    .filter({ hasText: '21,00' })
    .getByRole('button', { name: 'Anular' })
    .click();
  await campo(page, 'Motivo').fill('Precio sintético mal tecleado');
  expect((await enviar(page, 'Anular'))['if-match']).toBe('"1"');
  await expect(page.getByTestId('referencia')).toContainText('2 precios');

  // El jefe de obra solo ve el banco, sin acciones.
  const otra = await page.context().newPage();
  await entrar(otra, jefe);
  await expect(apartado(otra, 'Banco de precios')).toBeVisible();
  await expect(apartado(otra, 'Cuadro de compras')).toHaveCount(0);
  await otra.getByLabel('Concepto', { exact: true }).fill(concepto);
  await expect(otra.getByTestId(`precio-${concepto}`)).toHaveCount(2);
  await expect(otra.getByRole('button', { name: 'Alta manual' })).toHaveCount(
    0,
  );
});

test('acuerdo marco firmado por otra persona y evaluación', async ({
  page,
}) => {
  await entrar(page, administracion, 'Acuerdos marco');
  await page.getByRole('button', { name: 'Nuevo acuerdo marco' }).click();
  await campo(page, 'Código').fill(`AM-${clave}`);
  await campo(page, 'Proveedor').selectOption({ label: ganador });
  await campo(page, 'Familia').fill('tabiquería');
  const fin = `${Number(MES.slice(0, 4)) + 1}-12-31`;
  await campo(page, 'Hasta').fill(fin);
  await campo(page, 'Plazo de pago').fill('61');
  await campo(page, 'Tramos de rappel').fill('0; 1\n100.000; 2');
  const guardar = dialogo(page).getByRole('button', {
    name: 'Guardar',
    exact: true,
  });
  await expect(guardar).toBeDisabled();
  await campo(page, 'Plazo de pago').fill('60');
  await enviar(page, 'Guardar');
  const fila = page.getByTestId(`acuerdo-AM-${clave}`);
  await expect(fila).toContainText('Borrador');
  // Administración prepara, pero no firma.
  await expect(fila.getByRole('button', { name: 'Firmar' })).toHaveCount(0);

  const otra = await page.context().newPage();
  await entrar(otra, gerente, 'Acuerdos marco');
  const suya = otra.getByTestId(`acuerdo-AM-${clave}`);
  const firma = otra.waitForRequest((r) => r.url().endsWith('/activar'));
  await suya.getByRole('button', { name: 'Firmar' }).click();
  expect((await firma).headers()['if-match']).toBe('"1"');
  await expect(suya).toContainText('Vigente');
  await expect(suya).toContainText('Faltan');

  await apartado(page, 'Evaluación de proveedores').click();
  await page
    .getByRole('combobox', { name: 'Proveedor', exact: true })
    .selectOption({ label: ganador });
  await page.getByRole('button', { name: 'Nueva evaluación' }).click();
  await campo(page, 'Calidad').fill('80');
  await campo(page, 'Plazo').fill('70');
  await campo(page, 'PRL').fill('90');
  await enviar(page, 'Guardar');
  await expect(
    page.getByRole('row').filter({ hasText: 'Homologado' }),
  ).toHaveCount(1);
});

test('el lector consulta sin acciones', async ({ page }) => {
  await entrar(page, lector, 'Acuerdos marco');
  await expect(page.getByTestId(`acuerdo-AM-${clave}`)).toContainText(
    'Vigente',
  );
  await expect(
    page.getByRole('button', { name: 'Nuevo acuerdo marco' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancelar' })).toHaveCount(0);
  await apartado(page, 'Cuadro de compras').click();
  await expect(page.getByTestId(`lote-comparativo-${titulo}`)).toContainText(
    'Justificado',
  );
  await expect(page.getByRole('button', { name: 'Cerrar el mes' })).toHaveCount(
    0,
  );
});
