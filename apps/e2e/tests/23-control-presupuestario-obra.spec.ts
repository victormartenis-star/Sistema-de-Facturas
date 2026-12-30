import { hoyMadrid } from '@erp/shared';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { AuthTokensDto, ControlObraDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

test('control presupuestario por obra: modificación con SoD, umbrales, foto y alerta', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(150_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Control' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const login = async (e: string) => {
    const r = await request.post(`${apiUrl}/auth/login`, {
      data: { email: e, password },
    });
    expect(r.status()).toBe(200);
    return (await r.json()) as AuthTokensDto;
  };
  const admin = await login(email);
  const webOrigin = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  const sesion = (p: Page, tokens: AuthTokensDto) =>
    p.addInitScript(
      ({ tokens, webOrigin }) => {
        if (
          location.origin !== webOrigin ||
          localStorage.getItem('erp.accessToken')
        )
          return;
        localStorage.setItem('erp.accessToken', tokens.accessToken);
        localStorage.setItem('erp.refreshToken', tokens.refreshToken);
        localStorage.setItem('erp.user', JSON.stringify(tokens.user));
      },
      { tokens, webOrigin },
    );
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  async function enviar<T>(
    metodo: 'post' | 'patch',
    ruta: string,
    data: object,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await request[metodo](`${apiUrl}${ruta}`, {
      data,
      headers: { ...auth, 'Idempotency-Key': randomUUID(), ...headers },
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> =>
    (await (
      await request.get(`${apiUrl}${ruta}`, { headers: auth })
    ).json()) as T;

  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-control-${id.toLowerCase()}@dintel.es`;
  await enviar('post', '/users', {
    email: emailGerente,
    password,
    fullName: `Gerente control ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);
  const obra = await enviar<{ id: string }>('post', '/projects', {
    code: `CP-${id}`,
    name: `Obra control ${id}`,
  });
  // Presupuesto activo de 10.000 € en el capítulo 01.
  const presupuesto = await enviar<{ id: string }>(
    'post',
    `/projects/${obra.id}/budgets`,
    { name: `Presupuesto ${id}` },
  );
  await enviar('post', `/budgets/${presupuesto.id}/items`, {
    code: '01.01',
    name: 'Estructura',
    unit: 'm2',
    unitPrice: 100,
    quantity: 100,
  });
  const { version } = await leer<{ version: number }>(
    `/budgets/${presupuesto.id}`,
  );
  await enviar(
    'patch',
    `/budgets/${presupuesto.id}`,
    { status: 'activo' },
    { 'If-Match': `"${version}"` },
  );
  // Comprometido: pedido emitido de 1.234,56 €.
  const proveedor = await enviar<{ id: string }>('post', '/contacts', {
    kind: 'proveedor',
    legalName: `Estructuras ${id}`,
  });
  const hoy = hoyMadrid();
  await enviar('post', '/compras/pedidos', {
    projectId: obra.id,
    contactId: proveedor.id,
    fecha: hoy,
    descripcion: 'Ferralla',
    lineas: [
      {
        tipo: 'servicio',
        descripcion: 'Ferralla',
        cantidad: 1,
        precioUnitario: 1234.56,
      },
    ],
  });

  const abrir = async (p: Page) => {
    await p.goto('/control-presupuestario');
    await p
      .getByLabel('Obra', { exact: true })
      .selectOption({ label: `CP-${id} · Obra control ${id}` });
    await expect(
      p.getByRole('region', { name: 'Cifras del control' }),
    ).toBeVisible();
  };
  const cifra = (p: Page, nombre: string) =>
    p
      .getByRole('region', { name: 'Cifras del control' })
      .getByLabel(nombre, { exact: true });

  // 1. Admin: cifras en vivo (es-ES no agrupa miles con 4 cifras).
  await sesion(page, admin);
  await abrir(page);
  await expect(cifra(page, 'Vigente')).toHaveText('10.000,00 €');
  await expect(cifra(page, 'Comprometido')).toHaveText('1234,56 €');
  await expect(
    page.getByRole('region', { name: 'Cifras del control' }),
  ).toContainText('Consumo 12,35 %');

  // 2. Admin prepara +2.000 € en el capítulo 01: no puede aprobarla (SoD).
  const mods = page.getByRole('region', {
    name: 'Modificaciones presupuestarias',
  });
  await mods.getByRole('button', { name: 'Preparar modificación' }).click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel('Motivo').fill(`Ampliación de forjados ${id}`);
  await dialogo.getByLabel('Capítulo 1').fill('01');
  await dialogo.getByLabel('Importe 1').fill('2.000');
  await dialogo.getByRole('button', { name: 'Guardar borrador' }).click();
  await expect(mods).toContainText('borrador');
  await expect(mods).toContainText('La aprueba otra persona');
  await expect(mods.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  // 3. Gerente aprueba y fija umbrales de aviso 10 % y crítico 50 %.
  const ctx = await browser.newContext({ storageState: undefined });
  const pg = await ctx.newPage();
  await sesion(pg, gerente);
  await abrir(pg);
  const modsG = pg.getByRole('region', {
    name: 'Modificaciones presupuestarias',
  });
  await modsG.getByRole('button', { name: 'Aprobar' }).click();
  await expect(modsG).toContainText('aprobada');
  await expect(cifra(pg, 'Vigente')).toHaveText('12.000,00 €');
  const umbrales = pg.getByRole('region', { name: 'Umbrales de desviación' });
  await umbrales.getByLabel('Aviso', { exact: true }).fill('10');
  await umbrales.getByLabel('Crítico', { exact: true }).fill('50');
  await umbrales.getByRole('button', { name: 'Guardar umbrales' }).click();
  await expect(
    pg.getByRole('region', { name: 'Cifras del control' }),
  ).toContainText('umbrales 10,00 % / 50,00 %');
  await ctx.close();

  // 4. Admin evalúa el mes: foto en aviso y alerta abierta; la reconoce.
  await page.reload();
  await abrir(page);
  const fotos = page.getByRole('region', { name: 'Fotos mensuales y alertas' });
  await fotos.getByLabel('Mes a evaluar').fill(hoy.slice(0, 7));
  await fotos.getByRole('button', { name: 'Evaluar mes' }).click();
  const alertas = fotos.getByRole('list', { name: 'Alertas de desviación' });
  await expect(alertas).toContainText('abierta');
  await expect(alertas).toContainText('Consumo 10,29 % / umbral 10,00 %');
  await expect(
    fotos.getByRole('table', { name: 'Fotos del control' }),
  ).toContainText('12.000,00 €');
  await alertas.getByRole('button', { name: 'Reconocer' }).click();
  await page.getByRole('dialog').getByLabel('Nota').fill('Revisado con obra');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await expect(alertas).toContainText('reconocida');
  await expect(alertas.getByRole('button', { name: 'Reconocer' })).toHaveCount(
    0,
  );

  // La API confirma el vigente y la alerta viva reconocida.
  const control = await leer<ControlObraDto>(
    `/control-presupuestario/obras/${obra.id}`,
  );
  expect(control).toMatchObject({
    vigenteCentimos: '1200000',
    comprometidoCentimos: '123456',
    nivel: 'aviso',
    alerta: { estado: 'reconocida' },
  });
});
