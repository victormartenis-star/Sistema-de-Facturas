import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

// Datos sintéticos (ninguno de DINTEL ni de FIX); cada motor usa los suyos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
const banco = `Banco sintético ${clave}`;
const prestamo = `PR51-${clave}`;
const covenant = `Fondos propios ${clave}`;
const deposito = `DEP51-${clave}`;
let admin: AuthTokensDto,
  gerente: AuthTokensDto,
  lector: AuthTokensDto,
  jefe: AuthTokensDto;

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
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es',
    password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const r = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba bancos' },
    });
    expect([201, 403]).toContain(r.status());
  }
  admin = await login(email, password);
  const headers = { Authorization: `Bearer ${admin.accessToken}` };
  const post = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, { headers, data });
    expect(r.ok(), r.ok() ? '' : await r.text()).toBe(true);
    return r.json();
  };
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const email = `${role}-${clave}@prueba.invalid`;
    await post('/users', {
      email,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return login(email, contrasena);
  };
  gerente = await usuario('gerente');
  lector = await usuario('lector');
  jefe = await usuario('obra');
  const asiento = (
    fecha: string,
    debe: string,
    haber: string,
    importe: number,
  ) =>
    post('/contabilidad/asientos', {
      fecha,
      concepto: `Asiento sintético ${clave}`,
      lineas: [
        { cuenta: debe, debe: importe, haber: 0 },
        { cuenta: haber, debe: 0, haber: importe },
      ],
    });
  // Todo en 2000, el primer ejercicio admitido y que ninguna otra spec usa: sin
  // un año anterior con asientos no hace falta apertura para evaluar el
  // covenant, y el leasing que la 49 firma en 2025 sin asiento queda fuera del
  // cuadre con el mayor y del cierre.
  await asiento('2000-01-02', '5720', '1000', 50_000);
  await asiento('2000-12-10', '5720', '1700', 24_000);
});
async function entrar(page: Page, tokens: AuthTokensDto) {
  page.setDefaultTimeout(20_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await page.goto('/bancos');
}
const cabecera = (page: Page) =>
  page.getByRole('heading', { name: 'Financiación bancaria' });
const dialogo = (page: Page) => page.getByRole('dialog');
const region = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });
const fila = (page: Page, tabla: string, texto: string) =>
  page
    .getByRole('table', { name: tabla, exact: true })
    .getByRole('row')
    .filter({ hasText: texto })
    .first();
const abrir = async (page: Page, tokens: AuthTokensDto) => {
  await entrar(page, tokens);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Fecha de consulta').fill('2000-12-31');
};
const pulsar = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click();
const confirmar = async (page: Page) => {
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo(page)).not.toBeVisible();
};
const rellenar = async (page: Page, campos: Record<string, string>) => {
  for (const [etiqueta, valor] of Object.entries(campos))
    await dialogo(page).getByLabel(etiqueta, { exact: true }).fill(valor);
};

test('registra un préstamo, ve su cuadro y contabiliza el paso a corto plazo', async ({
  page,
}) => {
  await abrir(page, admin);
  await pulsar(page, 'Registrar posición');
  const boton = dialogo(page).getByRole('button', { name: 'Confirmar' });
  await expect(boton).toBeDisabled();
  await rellenar(page, {
    Referencia: prestamo,
    Entidad: banco,
    'Fecha de inicio': '2000-12-10',
    // Tres decimales: el formulario no deja enviar.
    'Principal (€)': '24000,555',
    'Tipo de interés (%)': '0',
    'Plazo (meses)': '24',
    'Primera cuota (hasta el día 28)': '2001-01-10',
  });
  await expect(boton).toBeDisabled();
  await rellenar(page, { 'Principal (€)': '24.000,00' });
  await confirmar(page);
  const x = fila(page, 'Posiciones bancarias', prestamo);
  await expect(x).toContainText('24.000,00 €');
  await expect(fila(page, 'Pool por entidad', banco)).toContainText(
    '24.000,00 €',
  );
  await expect(
    fila(page, 'Cuadre con el mayor', 'Préstamos').getByRole('cell').last(),
  ).toHaveText('0,00 €');
  await expect(region(page, 'Cuadre con el mayor')).toContainText(
    'El pool cuadra con el mayor.',
  );
  await x.getByRole('button', { name: 'Detalle' }).click();
  await expect(region(page, 'Detalle de la posición')).toContainText(
    /corto plazo 12\.000,00 € · largo plazo 12\.000,00 €/,
  );
  await expect(
    fila(page, 'Cuadro de amortización', '2001-01-10'),
  ).toContainText('23.000,00 €');
  await x.getByRole('button', { name: 'Actualizar' }).click();
  await rellenar(page, { 'Comisión de apertura (%, opcional)': '1,5' });
  await confirmar(page);
  await expect(region(page, 'Detalle de la posición')).toContainText(
    'apertura 1,50 %',
  );

  const cierre = region(page, 'Cierre financiero');
  await cierre.getByLabel('Mes del cierre (AAAA-MM)').fill('2000-12');
  await expect(
    fila(page, 'Apuntes pendientes del cierre', '5200'),
  ).toContainText('12.000,00 €');
  await cierre.getByRole('button', { name: 'Contabilizar cierre' }).click();
  await expect(dialogo(page)).toContainText('2000-12-31');
  await confirmar(page);
  await expect(cierre).toContainText(
    'Nada pendiente de contabilizar en este cierre.',
  );
  await expect(
    cierre.getByRole('button', { name: 'Contabilizar cierre' }),
  ).toHaveCount(0);
});

test('covenant incumplido y CIRBE descuadrada, con sus alertas', async ({
  page,
}) => {
  await abrir(page, admin);
  await pulsar(page, 'Registrar covenant');
  await rellenar(page, { Nombre: covenant, Entidad: banco });
  await dialogo(page)
    .getByRole('combobox', { name: 'Métrica' })
    .selectOption('fondos_propios');
  await rellenar(page, {
    'Umbral (€)': '100.000.000,00',
    Desde: '2000-01-01',
  });
  await confirmar(page);
  const c = fila(page, 'Covenants', covenant);
  await expect(c).toContainText('Sin evaluar');
  await pulsar(page, 'Evaluar un mes');
  await rellenar(page, { 'Mes (AAAA-MM)': '2000-12' });
  await confirmar(page);
  await expect(c).toContainText('Incumplido a 2000-12-31');
  await expect(c).toContainText('100.000.000,00 €');
  const alertas = region(page, 'Alertas bancarias').getByRole('listitem');
  await expect(
    alertas.filter({ hasText: covenant }).filter({ hasText: 'Prioridad alta' }),
  ).toHaveCount(1);

  await pulsar(page, 'Importar CIRBE');
  await rellenar(page, { 'Fecha del informe': '2000-12-31' });
  const lineas = dialogo(page).getByLabel('Líneas del informe');
  await lineas.fill(`${banco};;otra;23.000,00;0`);
  await expect(
    dialogo(page).getByRole('button', { name: 'Confirmar' }),
  ).toBeDisabled();
  await lineas.fill(`${banco};;financiero;23.000,00;0`);
  await confirmar(page);
  await expect(region(page, 'Conciliación con la CIRBE')).toContainText(
    'La CIRBE de 2000-12-31 no cuadra con el pool.',
  );
  const l = fila(page, 'Conciliación con la CIRBE', banco);
  await expect(l).toContainText(/−1\.?000,00 €/);
  await expect(l).toContainText('No cuadra');
  await expect(alertas.filter({ hasText: 'CIRBE' })).toHaveCount(1);
});

test('propone una colocación que no puede decidir', async ({ page }) => {
  await abrir(page, admin);
  await pulsar(page, 'Proponer colocación');
  await rellenar(page, {
    Referencia: deposito,
    Entidad: banco,
    'Principal (€)': '40.000',
    'Tipo de interés (%)': '2,5',
    // 181 días, con el 29 de febrero.
    'Fecha de inicio': '2000-02-02',
    Vencimiento: '2000-08-01',
  });
  await confirmar(page);
  const d = fila(page, 'Colocaciones', deposito);
  await expect(d).toContainText('Otra persona debe decidir');
  await expect(d).toContainText('495,89 € previstos');
  await expect(d.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
});

test('otra persona la aprueba y se liquida con su retención', async ({
  page,
}) => {
  await abrir(page, gerente);
  const d = fila(page, 'Colocaciones', deposito);
  await d.getByRole('button', { name: 'Aprobar' }).click();
  await expect(dialogo(page)).toContainText('40.000,00 € al 2,50 %');
  await confirmar(page);
  await expect(d).toContainText('vigente');
  await d.getByRole('button', { name: 'Liquidar' }).click();
  await rellenar(page, {
    'Fecha de cobro': '2000-08-01',
    'Intereses brutos (€)': '495,89',
    'Retención (€)': '94,22',
  });
  await confirmar(page);
  await expect(d).toContainText('liquidada');
  await expect(d).toContainText('495,89 € cobrados');
  await expect(region(page, 'Excedentes y colocaciones')).toContainText(
    'colocado 0,00 €',
  );
});

test('lector sin acciones', async ({ page }) => {
  await abrir(page, lector);
  await expect(fila(page, 'Colocaciones', deposito)).toContainText('liquidada');
  await expect(fila(page, 'Posiciones bancarias', prestamo)).toBeVisible();
  for (const name of [
    'Registrar posición',
    'Actualizar',
    'Registrar covenant',
    'Dar de baja',
    'Importar CIRBE',
    'Contabilizar cierre',
    'Proponer colocación',
  ])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(
      0,
    );
});

test('jefe de obra sin acceso', async ({ page }) => {
  await entrar(page, jefe);
  await expect(
    page.getByText(
      'No tienes permiso para consultar la financiación bancaria.',
    ),
  ).toBeVisible({ timeout: 60_000 });
});
