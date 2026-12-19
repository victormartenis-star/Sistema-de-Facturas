import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

// Datos sintéticos con códigos propios por pasada: la base se conserva.
const clave = randomUUID().slice(0, 6).toUpperCase();
const codigo = `OP68-${clave}`;
const obraCodigo = `OB68-${clave}`;
const cliente = `Promotora sintética ${clave}`;
const expediente = `EXP68-${clave}`;
let administracion: AuthTokensDto;
let gerente: AuthTokensDto;
let jefe: AuthTokensDto;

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
      data: { email, password, fullName: 'Prueba comercial' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  const admin = await login(email, password);
  const enviar = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, {
      headers: {
        Authorization: `Bearer ${admin.accessToken}`,
        'Idempotency-Key': randomUUID(),
      },
      data,
    });
    const texto = await r.text();
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${texto}`).toBe(true);
    return JSON.parse(texto) as { id: string };
  };
  await enviar('/contacts', { kind: 'cliente', legalName: cliente });
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const correo = `${role}-c68-${clave.toLowerCase()}@prueba.invalid`;
    await enviar('/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role} ${clave}`,
    });
    return login(correo, contrasena);
  };
  administracion = await usuario('administracion');
  gerente = await usuario('gerente');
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
  await page.goto('/comercial');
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
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest((r) => r.method() !== 'GET');
  await dialogo(page).getByRole('button', { name: texto, exact: true }).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}
async function abrir(page: Page) {
  await page.getByRole('button', { name: `Abrir ${codigo}` }).click();
  await expect(
    page.getByRole('heading', { name: new RegExp(codigo) }),
  ).toBeVisible();
}

test('oportunidad, oferta bajo el margen mínimo, aprobación por otra persona y adjudicación a obra', async ({
  page,
}) => {
  await entrar(page, administracion);
  await page.getByRole('button', { name: 'Nueva oportunidad' }).click();
  await campo(page, 'Código').fill(codigo);
  await campo(page, 'Título').fill(`Edificio sintético ${clave}`);
  await campo(page, 'Cliente').selectOption({ label: cliente });
  await campo(page, 'Importe estimado (€)').fill('100.000');
  await campo(page, 'Probabilidad (%)').fill('150');
  await expect(
    dialogo(page).getByRole('button', { name: 'Guardar', exact: true }),
  ).toBeDisabled();
  await campo(page, 'Probabilidad (%)').fill('50');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  const fila = page.getByTestId(`oportunidad-${codigo}`);
  await expect(fila).toContainText('Prospecto');
  await expect(fila).toContainText('50.000,00');

  // Oferta con margen del 5 %, por debajo del mínimo por defecto (10 %).
  await abrir(page);
  await page.getByRole('button', { name: 'Crear oferta' }).click();
  await campo(page, 'Líneas').fill(
    `01; Estructura sintética; m2; 1000; 85\n02; Remates sintéticos; ud; 10;`,
  );
  await campo(page, 'Margen objetivo').fill('5');
  await enviar(page, 'Guardar');
  const v1 = page.getByTestId('oferta-v1');
  await expect(v1).toContainText('Borrador');
  await expect(v1).toContainText('85.000,00');
  await expect(v1).toContainText('Falta aprobar el margen');
  // Con una línea sin coste no se presenta; se completa el estudio.
  await v1.getByRole('button', { name: 'Presentar' }).click();
  await expect(page.getByText('Faltan 1 costes unitarios')).toBeVisible();
  await expect(v1).toContainText('Borrador');
  await v1.getByRole('button', { name: 'Editar estudio' }).click();
  await expect(campo(page, 'Líneas')).toHaveValue(
    /02; Remates sintéticos; ud; 10,000; $/m,
  );
  await campo(page, 'Líneas').fill(
    `01; Estructura sintética; m2; 1000; 85\n02; Remates sintéticos; ud; 10; 500`,
  );
  await enviar(page, 'Guardar');
  await expect(v1).toContainText('90.000,00');
  await expect(v1).toContainText('Falta aprobar el margen');
  // Administración prepara pero no aprueba márgenes ni adjudica.
  await expect(v1.getByRole('button', { name: 'Aprobar margen' })).toHaveCount(
    0,
  );

  // Gerente aprueba el margen (no preparó la oferta) y queda presentable.
  const g = await page.context().newPage();
  await entrar(g, gerente);
  await abrir(g);
  const gv1 = g.getByTestId('oferta-v1');
  const aprobar = g.waitForRequest((r) => r.url().endsWith('/aprobar-margen'));
  await gv1.getByRole('button', { name: 'Aprobar margen' }).click();
  expect((await aprobar).headers()['if-match']).toBe('"2"');
  await expect(gv1).not.toContainText('Falta aprobar el margen');

  await entrar(page, administracion);
  await abrir(page);
  await page
    .getByTestId('oferta-v1')
    .getByRole('button', { name: 'Presentar' })
    .click();
  await expect(page.getByTestId('oferta-v1')).toContainText('Presentada');
  await page
    .getByTestId('oferta-v1')
    .getByRole('button', { name: 'Añadir competidor' })
    .click();
  await campo(page, 'Empresa').fill(`Competidora sintética ${clave}`);
  await campo(page, 'Importe ofertado (€)').fill('95.000');
  await enviar(page, 'Añadir');
  await expect(page.getByTestId('oferta-v1')).toContainText(
    `Competidora sintética ${clave} (95.000,00 €)`,
  );
  await expect(page.getByRole('button', { name: 'Adjudicar' })).toHaveCount(0);

  // Gerente adjudica: nace la obra con su presupuesto.
  await entrar(g, gerente);
  await abrir(g);
  await g
    .getByTestId('oferta-v1')
    .getByRole('button', { name: 'Adjudicar' })
    .click();
  await campo(g, 'Código de la obra').fill(obraCodigo);
  await campo(g, 'Fecha de adjudicación').fill('2026-12-01');
  expect(
    (await enviar(g, 'Adjudicar y crear la obra'))['if-match'],
  ).toBeTruthy();
  await expect(g.getByTestId('oferta-v1')).toContainText('Adjudicada');
  await expect(g.getByRole('link', { name: 'Ver obra' })).toBeVisible();

  await entrar(g, gerente, 'Indicadores');
  await expect(g.getByTestId('margen-minimo')).toContainText('10,00 %');
  await expect(g.getByTestId('kpi-exito-numero')).not.toContainText('—');
  await expect(
    g.getByRole('region', { name: 'Margen ofertado frente al real' }),
  ).toContainText(obraCodigo);
});

test('licitación registrada y descartada; permisos de consulta', async ({
  page,
}) => {
  await entrar(page, administracion, 'Licitaciones');
  await page.getByRole('button', { name: 'Nueva licitación' }).click();
  await campo(page, 'Expediente').fill(expediente);
  await campo(page, 'Organismo').fill(`Ayuntamiento sintético ${clave}`);
  await campo(page, 'Objeto').fill('Urbanización sintética');
  await campo(page, 'Valor estimado sin IVA (€)').fill('600.000');
  await campo(page, 'Plazo (meses)').fill('12');
  await campo(page, 'Límite de presentación').fill('2027-02-15');
  await campo(page, 'Grupo exigido').fill('G');
  await campo(page, 'Subgrupo exigido').fill('6');
  await enviar(page, 'Registrar');
  const fila = page.getByTestId(`licitacion-${expediente}`);
  await expect(fila).toContainText('600.000,00');
  await expect(fila).toContainText('G-6');
  await fila.getByRole('button', { name: 'Descartar' }).click();
  await campo(page, 'Motivo').fill('Fuera de nuestra zona de trabajo');
  await enviar(page, 'Descartar');
  await expect(fila).toContainText('Descartada');

  // Administración no cambia el margen mínimo.
  await page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: 'Indicadores', exact: true })
    .click();
  await expect(page.getByTestId('margen-minimo')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cambiar margen mínimo' }),
  ).toHaveCount(0);

  // El jefe de obra no entra en comercial.
  const j = await page.context().newPage();
  await entrar(j, jefe);
  await expect(
    j.getByRole('alert').filter({ hasText: 'área comercial' }),
  ).toContainText('No tienes permiso para consultar el área comercial.');
});
