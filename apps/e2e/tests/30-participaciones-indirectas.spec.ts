import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { hoyMadrid, type AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Fase 40.1: participaciones indirectas. La dominante tiene una filial B
 * (80 %); desde la pantalla se integra C con B como titular (60 %, 48 %
 * efectivo), se cambia el titular de D a C (24 % efectivo), se ven la cadena,
 * el % directo/efectivo y los socios externos indirectos del periodo, y un
 * ciclo en la cadena se rechaza con OWNERSHIP_CHAIN_CYCLE.
 */
test('Fase 40.1: titular de la participación, cadena y porcentajes efectivos', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Participaciones' },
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
  const cabeceras = (t: AuthTokensDto, extra: Record<string, string> = {}) => ({
    Authorization: `Bearer ${t.accessToken}`,
    'Idempotency-Key': randomUUID(),
    ...extra,
  });
  async function enviar<T>(
    metodo: 'post' | 'patch',
    ruta: string,
    data: object,
    t: AuthTokensDto = admin,
    extra: Record<string, string> = {},
  ): Promise<T> {
    const res = await request[metodo](`${apiUrl}${ruta}`, {
      data,
      headers: cabeceras(t, extra),
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return (await res.json()) as T;
  }
  const leer = async <T>(ruta: string, t: AuthTokensDto = admin) => {
    const res = await request.get(`${apiUrl}${ruta}`, {
      headers: { Authorization: `Bearer ${t.accessToken}` },
    });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as T;
  };
  const asiento = (
    t: AuthTokensDto,
    fecha: string,
    lineas: { cuenta: string; debe?: number; haber?: number }[],
  ) =>
    enviar(
      'post',
      '/contabilidad/asientos',
      { fecha, concepto: 'Asiento Playwright 30', lineas },
      t,
    );

  type Miembro = {
    id: string;
    companyId: string;
    titularCompanyId: string | null;
    version: number;
  };
  type Grupo = { id: string; miembros: Miembro[] };

  const Y = Number(hoyMadrid().slice(0, 4));
  const id = randomUUID().slice(0, 6).toUpperCase();
  const sufijo = Date.now().toString().slice(-7);
  const nombre = {
    B: `Filial P30 ${id} SL`,
    C: `Nieta P30 ${id} SL`,
    D: `Bisnieta P30 ${id} SL`,
    E: `Ajena P30 ${id} SL`,
  };

  // Sociedades del grupo dadas de alta por la dominante (permiso incluido).
  const grupo = await enviar<{ id: string }>('post', '/holding/grupos', {
    nombre: `Grupo indirecto ${id}`,
  });
  const sociedades: Record<string, { id: string; t: AuthTokensDto }> = {};
  for (const [k, letra] of [
    ['B', '1'],
    ['C', '2'],
    ['D', '3'],
    ['E', '4'],
  ] as const) {
    const correo = `p30-${k.toLowerCase()}-${id.toLowerCase()}@dintel.es`;
    const s = await enviar<{ id: string }>('post', '/holding/sociedades', {
      nombre: nombre[k],
      nif: `B${letra}${sufijo}`,
      administrador: { email: correo, password, fullName: `Admin ${k}` },
    });
    sociedades[k] = { id: s.id, t: await login(correo) };
  }
  const { B, C, D, E } = sociedades;

  // Mayores: B con PN 1.000; C con PN 1.000 a la toma de control y +500 de
  // reservas posteriores (socios externos indirectos = 52 % − 40 % de 500).
  await asiento(B.t, `${Y}-01-01`, [
    { cuenta: '5720', debe: 1000 },
    { cuenta: '1000', haber: 1000 },
  ]);
  await asiento(C.t, `${Y}-01-01`, [
    { cuenta: '5720', debe: 1000 },
    { cuenta: '1000', haber: 1000 },
  ]);
  await asiento(C.t, `${Y}-06-01`, [
    { cuenta: '5720', debe: 500 },
    { cuenta: '1130', haber: 500 },
  ]);

  const miembros = `/holding/grupos/${grupo.id}/miembros`;
  await enviar('post', miembros, {
    companyId: B.id,
    participacionPct: 80,
    fechaAlta: `${Y}-01-01`,
    fechaAdquisicion: `${Y}-01-01`,
    costeInversion: 800,
    patrimonioAdquisicion: 1000,
  });
  await enviar('post', miembros, {
    companyId: D.id,
    participacionPct: 50,
    fechaAlta: `${Y}-01-01`,
  });

  const abrir = async () => {
    await page.goto('/consolidacion');
    await page
      .getByRole('combobox', { name: 'Grupo' })
      .selectOption({ label: `Grupo indirecto ${id}` });
  };
  const sociedad = (soc: string) =>
    page
      .locator('section')
      .filter({
        has: page.getByRole('heading', { name: 'Sociedades del grupo' }),
      })
      .locator('li')
      .filter({
        has: page.getByText(soc, { exact: true }),
      });
  const fila = (companyId: string) =>
    page.getByTestId(`participacion-${companyId}`);

  // 1) Alta desde la pantalla con titular B: cadena y 48 % efectivo.
  await sesion(page, admin);
  await abrir();
  await page.getByRole('button', { name: 'Integrar sociedad' }).click();
  const alta = page.getByRole('dialog');
  await alta
    .getByLabel('Sociedad (con permiso de consolidación)')
    .selectOption({ label: `${nombre.C} · B2${sufijo}` });
  await alta.getByLabel('Participación %').fill('60');
  await alta
    .getByLabel('Titular directo de la participación')
    .selectOption({ label: `${nombre.B} (indirecta)` });
  await alta.getByLabel('Fecha de alta').fill(`${Y}-01-01`);
  const [creado] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith(miembros) && r.request().method() === 'POST',
    ),
    alta.getByRole('button', { name: 'Integrar' }).click(),
  ]);
  expect(creado.status()).toBe(201);
  expect(JSON.parse(creado.request().postData() ?? '{}')).toMatchObject({
    titularCompanyId: B.id,
  });
  expect(creado.request().headers()['idempotency-key']).toMatch(
    /^[0-9a-f-]{36}$/,
  );
  await expect(page.getByText('Sociedad integrada')).toBeVisible();
  await expect(fila(C.id)).toContainText(nombre.B);
  await expect(fila(C.id)).toContainText(
    `Dominante → ${nombre.B} → ${nombre.C}`,
  );
  await expect(fila(C.id)).toContainText('60,0000 %');
  await expect(fila(C.id)).toContainText('48,0000 %');
  await expect(fila(C.id)).toContainText('52,0000 %');
  await expect(fila(B.id)).toContainText('80,0000 %');
  await expect(sociedad(nombre.C)).toContainText(`titular ${nombre.B}`);

  // Inversión de C (toma de control, coste y PN): socios externos indirectos.
  const g1 = await leer<Grupo>(`/holding/grupos/${grupo.id}`);
  const mC = g1.miembros.find((m) => m.companyId === C.id)!;
  expect(mC.titularCompanyId).toBe(B.id);
  await enviar(
    'patch',
    `${miembros}/${mC.id}`,
    {
      fechaAdquisicion: `${Y}-01-01`,
      costeInversion: 700,
      patrimonioAdquisicion: 1000,
    },
    admin,
    { 'If-Match': `"${mC.version}"` },
  );
  await abrir();
  await expect(fila(C.id)).toContainText('60,00 €');
  await expect(fila(B.id).locator('td').last()).toHaveText('—');

  // 2) Edición del titular de D (dominante → C): 80 × 60 × 50 = 24 %.
  const editar = async (soc: string) => {
    await sociedad(soc).getByRole('button', { name: 'Editar' }).click();
    return page.getByRole('dialog');
  };
  const dlgD = await editar(nombre.D);
  await expect(dlgD.getByLabel(/Titular directo/)).toHaveValue('');
  await dlgD
    .getByLabel(/Titular directo/)
    .selectOption({ label: `${nombre.C} (indirecta)` });
  const [editado] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes(`${miembros}/`) && r.request().method() === 'PATCH',
    ),
    dlgD.getByRole('button', { name: 'Guardar' }).click(),
  ]);
  expect(editado.status()).toBe(200);
  expect(editado.request().headers()['if-match']).toMatch(/^"[1-9]\d*"$/);
  expect(JSON.parse(editado.request().postData() ?? '{}')).toEqual({
    titularCompanyId: C.id,
  });
  await expect(page.getByText('Sociedad actualizada')).toBeVisible();
  await expect(fila(D.id)).toContainText(
    `Dominante → ${nombre.B} → ${nombre.C} → ${nombre.D}`,
  );
  await expect(fila(D.id)).toContainText('24,0000 %');
  await expect(fila(D.id)).toContainText('76,0000 %');

  // 3) Ciclo: B pasa a depender de D (B → C → D → B) → 422 en pantalla.
  const dlgB = await editar(nombre.B);
  await dlgB
    .getByLabel(/Titular directo/)
    .selectOption({ label: `${nombre.D} (indirecta)` });
  const [ciclo] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes(`${miembros}/`) && r.request().method() === 'PATCH',
    ),
    dlgB.getByRole('button', { name: 'Guardar' }).click(),
  ]);
  expect(ciclo.status()).toBe(422);
  const cuerpo = (await ciclo.json()) as { errorCode?: string };
  expect(cuerpo.errorCode).toBe('OWNERSHIP_CHAIN_CYCLE');
  await dlgB.getByRole('button', { name: 'Cancelar' }).click();
  await expect(fila(B.id)).toContainText('Dominante');

  // 4) Errores de cadena por API: titular fuera del grupo y método indirecto.
  const g2 = await leer<Grupo>(`/holding/grupos/${grupo.id}`);
  const mD = g2.miembros.find((m) => m.companyId === D.id)!;
  const parche = (data: object) =>
    request.patch(`${apiUrl}${miembros}/${mD.id}`, {
      data,
      headers: cabeceras(admin, { 'If-Match': `"${mD.version}"` }),
    });
  const fuera = await parche({ titularCompanyId: E.id });
  expect(fuera.status()).toBe(422);
  expect(((await fuera.json()) as { errorCode: string }).errorCode).toBe(
    'OWNERSHIP_PARENT_NOT_MEMBER',
  );
  const metodo = await parche({ metodo: 'proporcional' });
  expect(metodo.status()).toBe(422);
  expect(((await metodo.json()) as { errorCode: string }).errorCode).toBe(
    'OWNERSHIP_INDIRECT_METHOD_UNSUPPORTED',
  );
  const final = await leer<{
    miembros: { companyId: string; participacionEfectivaPct: string }[];
  }>(`/holding/grupos/${grupo.id}/participaciones?hasta=${Y}-12-31`);
  expect(
    final.miembros.find((m) => m.companyId === D.id)?.participacionEfectivaPct,
  ).toBe('24.000000');
});
