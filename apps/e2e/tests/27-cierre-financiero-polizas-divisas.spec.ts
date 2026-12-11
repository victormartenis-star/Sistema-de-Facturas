import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AuthTokensDto,
  CockpitCierreDto,
  DevengoInteresesDto,
  RevaloracionDto,
  TipoCierreDto,
} from '@erp/shared';
import { buscarMesLibre } from './mes-libre';

test.use({ storageState: { cookies: [], origins: [] } });

test('Fase 38.2: cockpit con revaloración y devengo obligatorios e intereses de pólizas en liquidez', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Cierre Financiero' },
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
  const auth = { Authorization: `Bearer ${admin.accessToken}` };
  async function enviar<T>(
    ruta: string,
    data: object,
    t: AuthTokensDto = admin,
    extra: Record<string, string> = {},
  ): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: cabeceras(t, extra),
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> => {
    const res = await request.get(`${apiUrl}${ruta}`, { headers: auth });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as T;
  };

  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-cf-${id.toLowerCase()}@dintel.es`;
  await enviar('/users', {
    email: emailGerente,
    password,
    fullName: `Gerente Cierre ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);
  // Mes abierto sin devengos ni revaloraciones ni tipos de cierre: la póliza y
  // el cobro en USD se fechan el día 1, así que las pasadas anteriores
  // (meses posteriores) no entran en su corte.
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth,
    0,
    async (m) => {
      const dev = `/devengo-intereses-polizas/periodos/${m.ejercicio}/${m.mes}`;
      const rev = `/revaloracion-divisas/periodos/${m.ejercicio}/${m.mes}`;
      return (
        (await leer<DevengoInteresesDto[]>(`${dev}/devengos`)).length === 0 &&
        (await leer<RevaloracionDto[]>(`${rev}/revaloraciones`)).length === 0 &&
        (await leer<TipoCierreDto[]>(`${rev}/tipos`)).length === 0
      );
    },
  );
  const inicio = `${ejercicio}-${String(mes).padStart(2, '0')}-01`;
  const vencimiento = new Date(Date.UTC(ejercicio, mes - 1, 1 + 800))
    .toISOString()
    .slice(0, 10);

  // Póliza al 3,6 % con 36.000,00 € dispuestos y cuenta en USD con un cobro.
  await enviar('/tesoreria/polizas', {
    entidad: 'Banco Cierre',
    referencia: `POL-CF-${id}`,
    limite: 100000,
    dispuesto: 36000,
    inicio,
    vencimiento,
    tipoInteresPct: 3.6,
  });
  const cuenta = await enviar<{ id: string }>('/treasury/cuentas', {
    name: `Cuenta USD CF ${id}`,
    currency: 'USD',
  });
  const bal = (cd: string, importe: string) =>
    `<Bal><Tp><CdOrPrtry><Cd>${cd}</Cd></CdOrPrtry></Tp><Amt Ccy="USD">${importe}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${inicio}</Dt></Dt></Bal>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>CF-${id}</MsgId></GrpHdr><Stmt><Id>CF-${id}-S</Id><Acct><Id><IBAN>ES6000491500051234567892</IBAN></Id><Ccy>USD</Ccy></Acct>${bal('OPBD', '0.00')}${bal('CLBD', '500.00')}<Ntry><Amt Ccy="USD">500.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>${inicio}</Dt></BookgDt><ValDt><Dt>${inicio}</Dt></ValDt><AcctSvcrRef>CF-REF-${id}</AcctSvcrRef><NtryDtls><TxDtls><RmtInf><Ustrd>Cobro USD CF ${id}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
  await enviar('/bank-reconciliation/importar-camt', {
    bankAccountId: cuenta.id,
    xml,
    tipoCambio: 1.25,
  });

  const tareaApi = async (codigo: string) =>
    (await leer<CockpitCierreDto>(`/cierre/${ejercicio}/${mes}`)).tareas.find(
      (t) => t.codigo === codigo,
    )!;
  const abrir = async () => {
    await page.goto('/cierre-mensual');
    await page.getByLabel('Ejercicio').selectOption(String(ejercicio));
    await page
      .getByRole('button', {
        name: new RegExp(
          `^${['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'][mes - 1]}`,
        ),
      })
      .click();
  };
  const li = (etiqueta: string) =>
    page.locator('li', { hasText: etiqueta }).first();

  // 1. Checklist de 20 tareas: las dos nuevas, pendientes y obligatorias.
  await sesion(page, admin);
  await abrir();
  const cockpit = await leer<CockpitCierreDto>(`/cierre/${ejercicio}/${mes}`);
  expect(cockpit.tareas).toHaveLength(20);
  const devengo = li('Intereses de pólizas devengados');
  const revaloracion = li('Saldos en divisa revalorados');
  await expect(devengo).toContainText('pendiente');
  await expect(devengo).toContainText('póliza(s) con intereses sin devengar');
  await expect(revaloracion).toContainText('pendiente');
  await expect(revaloracion).toContainText('Falta tipo de cierre para: USD');
  expect(await tareaApi('devengo_intereses_polizas')).toMatchObject({
    obligatoria: true,
    satisfecha: false,
  });

  // 2. Devengo preparado por el admin y aprobado por el gerente (SoD): ok.
  const dev = await enviar<DevengoInteresesDto>(
    `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/devengos`,
    {},
  );
  await enviar(
    `/devengo-intereses-polizas/devengos/${dev.id}/aprobar`,
    {},
    gerente,
    { 'If-Match': `"${dev.version}"` },
  );
  await page.reload();
  await abrir();
  await expect(devengo).toContainText('Devengo de intereses aprobado');
  expect((await tareaApi('devengo_intereses_polizas')).satisfecha).toBe(true);

  // 3. Revaloración: con el tipo fijado sigue pendiente (la diferencia sin
  // revalorar); el tipo también marca el mes como ocupado para la spec 25,
  // cuyo corte incluiría esta cuenta. Excepción justificada desde la web.
  const tipo = await request.put(
    `${apiUrl}/revaloracion-divisas/periodos/${ejercicio}/${mes}/tipos/USD`,
    { data: { tipo: '1.00' }, headers: cabeceras(admin) },
  );
  expect(tipo.status(), await tipo.text()).toBe(200);
  await page.reload();
  await abrir();
  await expect(revaloracion).toContainText('cuenta(s) en divisa sin revalorar');
  await revaloracion.getByRole('button', { name: 'Firmar excepción' }).click();
  await page
    .getByLabel('Evidencia o justificación')
    .fill(`Saldo USD inmaterial, se revalora el mes siguiente (${id})`);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Firmar' })
    .click();
  await expect(
    revaloracion.getByRole('button', { name: 'Retirar firma' }),
  ).toBeVisible();
  expect(await tareaApi('revaloracion_divisas')).toMatchObject({
    satisfecha: true,
    automatico: { estado: 'pendiente' },
  });

  // 4. Liquidez: categoría de intereses y supuesto activable.
  await page.goto('/tesoreria/liquidez');
  const categoria = page.getByText(
    'Intereses de pólizas de crédito (liquidación a fin de mes)',
  );
  await expect(categoria).toBeVisible();
  await expect(page.getByText('Incluye los intereses previstos')).toBeVisible();
  const interruptor = page.getByLabel('Restar intereses de pólizas');
  await expect(interruptor).toBeChecked();
  await interruptor.uncheck();
  await page.getByRole('button', { name: 'Guardar supuestos' }).click();
  await expect(
    page.getByText('Sin intereses de pólizas (supuesto desactivado).'),
  ).toBeVisible();
  const cfg = await leer<{ interesesPolizas: boolean; version: number }>(
    '/tesoreria/liquidez/configuracion',
  );
  expect(cfg.interesesPolizas).toBe(false);
  // Se restaura para las siguientes pasadas (con la versión vigente).
  await interruptor.check();
  await page.getByRole('button', { name: 'Guardar supuestos' }).click();
  await expect(page.getByText('Incluye los intereses previstos')).toBeVisible();
  expect(
    (
      await leer<{ interesesPolizas: boolean; version: number }>(
        '/tesoreria/liquidez/configuracion',
      )
    ).interesesPolizas,
  ).toBe(true);
});
