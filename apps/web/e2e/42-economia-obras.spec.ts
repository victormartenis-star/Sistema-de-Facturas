import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

const clave = randomUUID().slice(0, 6).toUpperCase();
const obraA = `OB65A-${clave}`;
const obraB = `OB65B-${clave}`;
const obraC = `OB65C-${clave}`;
const motivo = 'Reclamación sintética en curso con la propiedad';
// Un mes libre para el comité: cada pasada congela uno distinto.
let mesComite = '';
const ids: Record<string, string> = {};
let admin: AuthTokensDto;
let gerente: AuthTokensDto;
let otroGerente: AuthTokensDto;
let administracion: AuthTokensDto;
let lector: AuthTokensDto;
let jefe: AuthTokensDto;

const cabeceras = (t: AuthTokensDto, version?: number) => ({
  Authorization: `Bearer ${t.accessToken}`,
  'Idempotency-Key': randomUUID(),
  ...(version === undefined ? {} : { 'If-Match': `"${version}"` }),
});

/** Hace 60 días, AAAA-MM-DD: cae antes del mes de corte por defecto. */
const haceDosMeses = () =>
  new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);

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
      data: { email, password, fullName: 'Prueba economía de obras' },
    });
    expect([201, 403]).toContain(registro.status());
  }
  admin = await login(email, password);
  const enviar = async (
    metodo: 'post' | 'patch' | 'put',
    ruta: string,
    data: object,
    version?: number,
  ): Promise<{ id: string; version: number }> => {
    const r = await request[metodo](`${api}${ruta}`, {
      headers: cabeceras(admin, version),
      data,
    });
    const texto = await r.text();
    expect(r.ok(), `${ruta} · HTTP ${r.status()} · ${texto}`).toBe(true);
    // PUT /users/:id/acceso-obras responde 204 sin cuerpo.
    return texto ? JSON.parse(texto) : { id: '', version: 0 };
  };
  const leer = async (ruta: string) => {
    const r = await request.get(`${api}${ruta}`, { headers: cabeceras(admin) });
    expect(r.ok(), `${ruta} · HTTP ${r.status()}`).toBe(true);
    return r.json();
  };

  /** Obra en curso con contrato, presupuesto de coste y una certificación. */
  async function obra(
    code: string,
    contrato: number,
    coste: number,
    pct: number,
  ) {
    const o = await enviar('post', '/projects', {
      code,
      name: `Obra sintética ${code}`,
      contractAmount: contrato,
    });
    const b = await enviar('post', `/projects/${o.id}/budgets`, {
      name: 'Presupuesto sintético',
    });
    await enviar('post', `/budgets/${b.id}/items`, {
      code: `P-${code}`,
      name: 'Partida sintética',
      unit: 'm2',
      unitPrice: 10,
      quantity: coste / 10,
      level: 3,
    });
    const actual = await leer(`/budgets/${b.id}`);
    await enviar(
      'patch',
      `/budgets/${b.id}`,
      { status: 'activo' },
      actual.version,
    );
    await enviar('post', '/certifications', {
      projectId: o.id,
      certDate: haceDosMeses(),
      cumulativePct: pct,
    });
    ids[code] = o.id;
    return o.id;
  }
  await obra(obraA, 100_000, 110_000, 20);
  await obra(obraB, 200_000, 160_000, 50);
  const c = await obra(obraC, 50_000, 40_000, 100);
  const p = await leer(`/projects/${c}`);
  await enviar('patch', `/projects/${c}`, { status: 'finalizada' }, p.version);

  for (let a = 2001; !mesComite && a < 2026; a++)
    for (let m = 1; m <= 12 && !mesComite; m++) {
      const mes = `${a}-${String(m).padStart(2, '0')}`;
      if (!(await leer(`/obras/economia/comite/${mes}`)).congelado)
        mesComite = mes;
    }
  expect(mesComite, 'Sin meses libres para el comité').not.toBe('');

  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string, n = '') => {
    const correo = `${role}${n}-r65-${clave.toLowerCase()}@prueba.invalid`;
    const u = await enviar('post', '/users', {
      email: correo,
      password: contrasena,
      role,
      fullName: `Prueba ${role}${n} ${clave}`,
    });
    if (role === 'obra')
      await enviar('put', `/users/${u.id}/acceso-obras`, {
        projectIds: [ids[obraA]],
      });
    return login(correo, contrasena);
  };
  gerente = await usuario('gerente');
  otroGerente = await usuario('gerente', '2');
  administracion = await usuario('administracion');
  lector = await usuario('lector');
  jefe = await usuario('obra');
});

async function entrar(
  page: Page,
  tokens: AuthTokensDto,
  vista: string,
  mes?: string,
) {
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
  await page.goto('/economia-obras');
  if (mes) await page.getByLabel('Mes de corte').fill(mes);
  await page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: vista, exact: true })
    .click();
}
const dialogo = (page: Page) => page.getByRole('dialog');
// La etiqueta envuelve el control: su texto incluye las opciones del select.
const campo = (page: Page, etiqueta: string) =>
  dialogo(page).getByLabel(
    new RegExp(`^${etiqueta.replace(/[()%]/g, (c) => `\\${c}`)}`),
  );
const elegirObra = (page: Page, codigo: string) =>
  page
    .getByRole('combobox', { name: 'Obra', exact: true })
    .selectOption({ label: `${codigo} · Obra sintética ${codigo}` });
/** Envía el formulario y devuelve las cabeceras con las que escribió. */
async function enviar(page: Page, texto: string) {
  const peticion = page.waitForRequest(
    (r) => r.method() !== 'GET' && r.url().includes('/obras/'),
  );
  await dialogo(page).getByRole('button', { name: texto, exact: true }).click();
  const cab = (await peticion).headers();
  expect(cab['idempotency-key']).toBeTruthy();
  await expect(dialogo(page)).toHaveCount(0);
  return cab;
}
const respuesta = (request: APIRequestContext, ruta: string, t = admin) =>
  request.get(`${api}${ruta}`, { headers: cabeceras(t) });

test('vista de empresa y ficha con perfil', async ({ page }) => {
  await entrar(page, administracion, 'Cartera y margen');
  await expect(page.getByTestId(`cartera-${obraA}`)).toContainText(
    '100.000,00',
  );
  await expect(page.getByTestId(`cartera-${obraB}`)).toContainText(
    '200.000,00',
  );

  await page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: 'Ficha por obra', exact: true })
    .click();
  await elegirObra(page, obraB);
  await expect(page.getByTestId('margen-fin-obra')).toContainText('40.000,00');
  await page.getByRole('button', { name: 'Completar perfil' }).click();
  await campo(page, 'Tipología').selectOption('residencial');
  await campo(page, 'Venta del estudio').fill('210.000');
  await expect(
    dialogo(page).getByRole('button', { name: 'Guardar', exact: true }),
  ).toBeDisabled();
  await campo(page, 'Coste del estudio').fill('170.000');
  await campo(page, 'Margen objetivo (%)').fill('15');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  await expect(page.getByTestId('escalon-estudio')).toContainText('40.000,00');
  await page.getByRole('button', { name: 'Corregir perfil' }).click();
  await campo(page, 'Margen objetivo (%)').fill('18');
  expect((await enviar(page, 'Guardar'))['if-match']).toBe('"1"');
});

test('avisos: se revisan y dirección o el jefe los marca como vistos', async ({
  page,
  request,
}) => {
  await entrar(page, administracion, 'Avisos');
  await page.getByRole('button', { name: 'Revisar avisos ahora' }).click();
  const fila = page.getByTestId(`riesgo-${obraA}-perdida_prevista`);
  await expect(fila).toContainText('Abierto');
  // Administración revisa, pero no marca avisos como vistos.
  await expect(
    fila.getByRole('button', { name: 'Marcar como visto' }),
  ).toHaveCount(0);

  const jefePage = await page.context().browser()!.newPage();
  await entrar(jefePage, jefe, 'Avisos');
  await expect(
    jefePage.getByTestId(`riesgo-${obraA}-perdida_prevista`),
  ).toBeVisible();
  await expect(
    jefePage.getByTestId(new RegExp(`^riesgo-${obraB}-`)),
  ).toHaveCount(0);
  await jefePage
    .getByTestId(`riesgo-${obraA}-perdida_prevista`)
    .getByRole('button', { name: 'Marcar como visto' })
    .click();
  await campo(jefePage, 'Qué se está haciendo').fill(motivo);
  expect((await enviar(jefePage, 'Marcar como visto'))['if-match']).toBe('"1"');
  await jefePage.close();
  const r = await respuesta(
    request,
    `/obras/economia/riesgos?projectId=${ids[obraA]}&estado=reconocida`,
  );
  expect(await r.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tipo: 'perdida_prevista', motivo }),
    ]),
  );
});

test('comité: el jefe comenta su obra y dirección congela con huella', async ({
  page,
}) => {
  await entrar(page, jefe, 'Comité mensual', mesComite);
  await expect(page.getByTestId(`comite-${obraA}`)).toBeVisible();
  await expect(page.getByTestId(`comite-${obraB}`)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Congelar el comité/ }),
  ).toHaveCount(0);
  await page
    .getByTestId(`comite-${obraA}`)
    .getByRole('button', { name: 'Comentar' })
    .click();
  await campo(page, 'Comentario').fill('Se negocia un modificado sintético.');
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  await expect(page.getByTestId(`comite-${obraA}`)).toContainText(
    'Se negocia un modificado sintético.',
  );

  const direccion = await page.context().browser()!.newPage();
  await entrar(direccion, gerente, 'Comité mensual', mesComite);
  await direccion
    .getByRole('button', { name: `Congelar el comité de ${mesComite}` })
    .click();
  await enviar(direccion, 'Congelar');
  await expect(direccion.getByTestId('huella')).toHaveText(/^[0-9a-f]{64}$/);
  await direccion.close();

  await page.reload();
  await page.getByLabel('Mes de corte').fill(mesComite);
  await page
    .getByRole('navigation', { name: 'Apartados' })
    .getByRole('button', { name: 'Comité mensual', exact: true })
    .click();
  await expect(page.getByText('Ves solo tus obras')).toBeVisible();
  await expect(page.getByTestId(`ficha-${obraA}`)).toContainText(
    'Se negocia un modificado sintético.',
  );
  await expect(page.getByTestId(`ficha-${obraB}`)).toHaveCount(0);
});

test('cierre: lo prepara uno y lo aprueba otra persona de dirección', async ({
  page,
  request,
}) => {
  await entrar(page, gerente, 'Cierre de obra');
  await elegirObra(page, obraC);
  await expect(page.getByTestId('venta-final')).toContainText('50.000,00');
  await page.getByRole('button', { name: 'Preparar la ficha' }).click();
  await campo(page, 'Lecciones').fill(
    'Reservar antes la grúa para la estructura.',
  );
  expect((await enviar(page, 'Guardar'))['if-match']).toBeUndefined();
  await expect(page.getByText('La preparaste tú')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Aprobar el cierre' }),
  ).toHaveCount(0);

  const lectura = await page.context().browser()!.newPage();
  await entrar(lectura, lector, 'Cierre de obra');
  await elegirObra(lectura, obraC);
  await expect(lectura.getByTestId('lecciones')).toBeVisible();
  await expect(
    lectura.getByRole('button', { name: 'Aprobar el cierre' }),
  ).toHaveCount(0);
  await expect(
    lectura.getByRole('button', { name: 'Corregir lecciones' }),
  ).toHaveCount(0);
  await lectura.close();

  const otro = await page.context().browser()!.newPage();
  await entrar(otro, otroGerente, 'Cierre de obra');
  await elegirObra(otro, obraC);
  const peticion = otro.waitForRequest((r) => r.url().endsWith('/aprobar'));
  await otro.getByRole('button', { name: 'Aprobar el cierre' }).click();
  expect((await peticion).headers()['if-match']).toBe('"1"');
  await expect(otro.getByText('Aprobada')).toBeVisible();
  await otro.close();
  const obra = await respuesta(request, `/projects/${ids[obraC]}`);
  expect((await obra.json()).status).toBe('garantia');
});
