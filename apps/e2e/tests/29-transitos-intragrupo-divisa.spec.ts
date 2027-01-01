import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { hoyMadrid, type AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

/**
 * Fase 40: casación de saldos intragrupo con monedas distintas. La matriz
 * (EUR) vende a una filial en USD; sin tipo de cierre la pantalla lo avisa y
 * aplicar devuelve FX_RATE_MISSING; con tipos casa en divisa (tránsito en
 * EUR y diferencia de cambio), aplica el ajuste sin descuadre en el
 * consolidado y lo sustituye al cambiar el tipo de cierre.
 */
test('Fase 40: tránsito intragrupo en divisa, FX_RATE_MISSING, ajuste y sustitución', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Divisa' },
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
  async function enviar<T>(
    metodo: 'post' | 'patch',
    ruta: string,
    data: object,
    t: AuthTokensDto = admin,
    extra: Record<string, string> = {},
  ): Promise<T> {
    const res = await request[metodo](`${apiUrl}${ruta}`, {
      data,
      headers: {
        Authorization: `Bearer ${t.accessToken}`,
        'Idempotency-Key': randomUUID(),
        ...extra,
      },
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

  const Y = Number(hoyMadrid().slice(0, 4));
  // Un pago no admite fecha futura: a principios de año vale el día de hoy.
  const dia = (mesDia: string) => [`${Y}-${mesDia}`, hoyMadrid()].sort()[0];
  const id = randomUUID().slice(0, 6).toUpperCase();
  const nifFilial = `US${Date.now().toString().slice(-8)}`;
  const nifMatriz = (
    await leer<{ nif: string; propia: boolean }[]>('/holding/sociedades')
  ).find((s) => s.propia)!.nif;

  // Grupo de la matriz con una filial en USD dada de alta por ella.
  const grupo = await enviar<{ id: string }>('post', '/holding/grupos', {
    nombre: `Grupo divisa ${id}`,
  });
  const emailFilial = `filial-usd-${id.toLowerCase()}@dintel.es`;
  await enviar('post', '/holding/sociedades', {
    nombre: `Filial USD ${id} Inc`,
    nif: nifFilial,
    monedaFuncional: 'USD',
    administrador: { email: emailFilial, password, fullName: 'Admin USD' },
    grupo: {
      grupoId: grupo.id,
      participacionPct: 100,
      fechaAlta: `${Y}-01-01`,
    },
  });
  const filial = await login(emailFilial);

  // Ventas de la matriz en EUR.
  const cliente = await enviar<{ id: string }>('post', '/contacts', {
    kind: 'cliente',
    legalName: `Filial USD ${id}`,
    taxId: nifFilial,
  });
  for (const [numero, base] of [
    [`FXA-${id}`, 1000],
    [`FXB-${id}`, 500],
  ] as const) {
    const f = await enviar<{ id: string }>('post', '/invoices', {
      kind: 'venta',
      contactId: cliente.id,
      invoiceNumber: numero,
      issueDate: dia('03-10'),
      dueDate: `${Y}-04-10`,
      lines: [{ description: 'Servicios', baseAmount: base, vatPct: 21 }],
    });
    await enviar('post', `/invoices/${f.id}/aprobar`, {});
  }

  // Compras de la filial en USD; la primera, pagada (cobro en tránsito).
  const proveedor = await enviar<{ id: string }>(
    'post',
    '/contacts',
    { kind: 'proveedor', legalName: `Matriz ${id}`, taxId: nifMatriz },
    filial,
  );
  const obra = await enviar<{ id: string }>(
    'post',
    '/projects',
    { code: `OB-FX-${id}`, name: 'Obra divisa', contractAmount: 100_000 },
    filial,
  );
  const compras: string[] = [];
  for (const [numero, base] of [
    [`FXA-${id}`, 1100],
    [`FXB-${id}`, 550],
  ] as const) {
    const pedido = await enviar<{ id: string }>(
      'post',
      '/purchase-orders',
      {
        projectId: obra.id,
        contactId: proveedor.id,
        orderDate: dia('03-01'),
        description: 'Servicios intragrupo',
        amount: base,
      },
      filial,
    );
    const alb = await enviar<{ id: string }>(
      'post',
      '/delivery-notes',
      {
        contactId: proveedor.id,
        orderId: pedido.id,
        noteNumber: `ALB-${numero}`,
        noteDate: dia('03-05'),
        amount: base,
      },
      filial,
    );
    await enviar('post', `/delivery-notes/${alb.id}/validar`, {}, filial);
    const f = await enviar<{ id: string }>(
      'post',
      '/invoices',
      {
        kind: 'compra',
        contactId: proveedor.id,
        invoiceNumber: numero,
        issueDate: dia('03-12'),
        deliveryNoteIds: [alb.id],
        lines: [
          {
            description: 'Servicios',
            baseAmount: base,
            vatPct: 21,
            projectId: obra.id,
          },
        ],
      },
      filial,
    );
    await enviar('post', `/invoices/${f.id}/aprobar`, {}, filial);
    compras.push(f.id);
  }
  const venc = (
    await leer<{ id: string; invoiceId: string }[]>(
      '/treasury/milestones?direction=pago',
      filial,
    )
  ).find((m) => m.invoiceId === compras[0])!;
  await enviar(
    'post',
    `/treasury/milestones/${venc.id}/liquidaciones`,
    {
      importe: 1331,
      fecha: dia('03-30'),
    },
    filial,
  );

  // 1) Sin tipo de cierre: aviso en el par y 422 FX_RATE_MISSING al aplicar.
  await sesion(page, admin);
  await page.goto('/consolidacion');
  await page
    .getByRole('combobox', { name: 'Grupo' })
    .selectOption({ label: `Grupo divisa ${id}` });
  const par = page
    .locator('div.rounded-xl')
    .filter({ hasText: `Filial USD ${id} Inc` })
    .filter({ has: page.getByTestId(/falta-tipo-cierre|casacion-divisa/) })
    .first();
  await expect(par.getByTestId('falta-tipo-cierre')).toBeVisible();
  const ajustar = page.getByRole('button', {
    name: 'Ajustar partidas en tránsito',
  });
  const [fallo] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes('/intercompania/ajustes-transito') &&
        r.request().method() === 'POST',
    ),
    ajustar.click(),
  ]);
  expect(fallo.status()).toBe(422);
  const cuerpo = (await fallo.json()) as { errorCode?: string; code?: string };
  expect(cuerpo.errorCode ?? cuerpo.code).toBe('FX_RATE_MISSING');

  // 2) Tipos del grupo: el par se casa en divisa y se aplica el ajuste.
  const tipos = `/holding/grupos/${grupo.id}/tipos-cambio`;
  const cierre = await enviar<{ id: string; version: number }>('post', tipos, {
    moneda: 'USD',
    tipo: 'cierre',
    desde: `${Y}-12-31`,
    tasa: 0.92,
  });
  await enviar('post', tipos, {
    moneda: 'USD',
    tipo: 'medio',
    desde: `${Y}-01-01`,
    hasta: `${Y}-12-31`,
    tasa: 0.95,
  });
  await enviar('post', tipos, {
    moneda: 'USD',
    tipo: 'historico',
    desde: `${Y}-01-01`,
    tasa: 0.9,
  });
  await page.reload();
  await page
    .getByRole('combobox', { name: 'Grupo' })
    .selectOption({ label: `Grupo divisa ${id}` });
  await expect(par.getByTestId('casacion-divisa')).toBeVisible();
  await expect(par.getByTestId('diferencia-cambio')).toContainText('−7,26 EUR');
  await expect(par.getByText('Diferencia de cambio').first()).toBeVisible();
  await ajustar.click();
  await expect(page.getByText(/Tránsito: 1 nuevos/)).toBeVisible();
  await expect(par.getByTestId('ajuste-divisa')).toContainText('0.92000000');

  // Consolidado: saldos casados y sin descuadre por la diferencia de cambio.
  const periodo = `desde=${Y}-01-01&hasta=${Y}-12-31`;
  const estados = await leer<{
    conciliacionIntragrupo: { cobrar: number; diferenciaSaldos: number }[];
    totales: { descuadreBalance: number };
  }>(`/holding/grupos/${grupo.id}/estados?${periodo}`);
  expect(estados.conciliacionIntragrupo[0]).toMatchObject({
    cobrar: 605,
    diferenciaSaldos: 0,
  });
  expect(estados.totales.descuadreBalance).toBe(0);

  // 3) Nuevo tipo de cierre: el ajuste queda desfasado y se sustituye.
  await enviar('patch', `${tipos}/${cierre.id}`, { tasa: 0.93 }, admin, {
    'If-Match': `"${cierre.version}"`,
  });
  await page.reload();
  await page
    .getByRole('combobox', { name: 'Grupo' })
    .selectOption({ label: `Grupo divisa ${id}` });
  await expect(par.getByText(/desfasado/)).toBeVisible();
  await expect(par.getByTestId('diferencia-cambio')).toContainText(
    '−13,92 EUR',
  );
  await ajustar.click();
  await expect(page.getByText(/1 sustituidos/)).toBeVisible();
  await expect(par.getByTestId('ajuste-divisa')).toContainText('0.93000000');

  // 4) Anulación desde la pantalla.
  await par.getByRole('button', { name: 'Anular ajuste' }).click();
  await expect(page.getByText('Ajuste de tránsito anulado')).toBeVisible();
  await expect(par.getByTestId('ajuste-divisa')).toHaveCount(0);
});
