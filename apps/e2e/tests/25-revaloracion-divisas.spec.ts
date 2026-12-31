import { hoyMadrid } from '@erp/shared';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AuthTokensDto,
  RevaloracionDto,
  TipoCierreDto,
} from '@erp/shared';
import { buscarMesLibre } from './mes-libre';

test.use({ storageState: { cookies: [], origins: [] } });

const MESES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

test('Fase 38: revaloración de divisas al cierre con tipos, SoD, contra-asiento día 1 y bloqueo', async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(180_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Revaloración' },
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
  async function enviar<T>(ruta: string, data: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...auth, 'Idempotency-Key': randomUUID() },
    });
    expect([200, 201], await res.text()).toContain(res.status());
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> =>
    (await (
      await request.get(`${apiUrl}${ruta}`, { headers: auth })
    ).json()) as T;

  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-fx-${id.toLowerCase()}@dintel.es`;
  await enviar('/users', {
    email: emailGerente,
    password,
    fullName: `Gerente FX ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);
  const hoy = hoyMadrid();
  // Mes más reciente (el actual en la primera pasada) sin tipos de cierre ni
  // revaloración viva: una aprobada bloquea el mes (ver `buscarMesLibre`).
  // El cobro se fecha el día 1 de ese mes, así que las cuentas de pasadas
  // anteriores (meses posteriores) no tienen saldo a su corte.
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth,
    0,
    async (m) => {
      const ruta = `/revaloracion-divisas/periodos/${m.ejercicio}/${m.mes}`;
      return (
        (await leer<TipoCierreDto[]>(`${ruta}/tipos`)).length === 0 &&
        (await leer<RevaloracionDto[]>(`${ruta}/revaloraciones`)).length === 0
      );
    },
  );
  const periodo = `/revaloracion-divisas/periodos/${ejercicio}/${mes}`;
  const fecha = `${ejercicio}-${String(mes).padStart(2, '0')}-01`;

  // Cuenta en USD con un cobro de 1.000,00 USD al tipo 1,25 → 800,00 €.
  const cuenta = await enviar<{ id: string; currency: string }>(
    '/treasury/cuentas',
    { name: `Cuenta USD ${id}`, currency: 'USD' },
  );
  expect(cuenta.currency).toBe('USD');
  const bal = (cd: string, importe: string) =>
    `<Bal><Tp><CdOrPrtry><Cd>${cd}</Cd></CdOrPrtry></Tp><Amt Ccy="USD">${importe}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>${fecha}</Dt></Dt></Bal>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>FX-${id}</MsgId></GrpHdr><Stmt><Id>FX-${id}-S</Id><Acct><Id><IBAN>ES6000491500051234567892</IBAN></Id><Ccy>USD</Ccy></Acct>${bal('OPBD', '0.00')}${bal('CLBD', '1000.00')}<Ntry><Amt Ccy="USD">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>${fecha}</Dt></BookgDt><ValDt><Dt>${fecha}</Dt></ValDt><AcctSvcrRef>FX-REF-${id}</AcctSvcrRef><NtryDtls><TxDtls><RmtInf><Ustrd>Cobro cliente USD ${id}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
  await enviar('/bank-reconciliation/importar-camt', {
    bankAccountId: cuenta.id,
    xml,
    tipoCambio: 1.25,
  });

  const abrir = async (p: Page) => {
    await p.goto('/cierre-mensual');
    await p.getByLabel('Ejercicio').selectOption(String(ejercicio));
    await p
      .getByRole('button', { name: new RegExp(`^${MESES[mes - 1]}`) })
      .click();
    const panel = p.getByRole('region', { name: 'Revaloración de divisas' });
    await expect(panel).toBeVisible();
    return panel;
  };

  // 1. Tipos de cierre: falta USD; alta a 1,30 y corrección (If-Match) a 1,00.
  await sesion(page, admin);
  const panel = await abrir(page);
  await expect(panel).toContainText('Falta tipo de cierre para: USD');
  await panel.getByLabel('Moneda').fill('USD');
  await panel.getByLabel('Tipo de cierre').fill('1.30');
  await panel.getByLabel('Fuente').fill('BCE');
  await panel.getByRole('button', { name: 'Fijar tipo' }).click();
  const tipos = panel.getByTestId('tipos-cierre');
  await expect(tipos).toContainText('1.300000');
  await panel.getByRole('button', { name: 'Corregir USD' }).click();
  await panel.getByLabel('Tipo de cierre').fill('1');
  await panel.getByRole('button', { name: 'Guardar corrección' }).click();
  await expect(tipos).toContainText('1.000000');
  await expect(tipos).toContainText(
    `${hoy.slice(8, 10)}/${hoy.slice(5, 7)}/${hoy.slice(0, 4)}`,
  );
  const [tipo] = await leer<TipoCierreDto[]>(`${periodo}/tipos`);
  expect(tipo).toMatchObject({ moneda: 'USD', tipo: '1.000000', version: 2 });
  // 1.000,00 USD a 1,00 = 1.000,00 € frente a 800,00 € históricos → +200,00 € (7680).
  const lineas = panel.getByTestId('lineas-revaloracion');
  await expect(lineas).toContainText('5720 / 7680');
  await expect(lineas).toContainText('+200,00 €');

  // 2. Preparar y anular un primer borrador desde la web.
  await panel.getByRole('button', { name: 'Preparar revaloración' }).click();
  const fila = panel.getByTestId('revaloracion');
  await expect(fila).toContainText('borrador');
  await panel.getByRole('button', { name: 'Anular revaloración' }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Motivo')
    .fill('Borrador de prueba');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirmar' })
    .click();
  await expect(fila).toHaveCount(0);
  const anuladas = await leer<RevaloracionDto[]>(`${periodo}/revaloraciones`);
  expect(anuladas).toHaveLength(1);
  expect(anuladas[0]).toMatchObject({
    estado: 'anulada',
    motivoAnulacion: 'Borrador de prueba',
  });

  // 3. Nuevo borrador: quien lo prepara no ve "Aprobar" y la API lo rechaza (SoD).
  await panel.getByRole('button', { name: 'Preparar revaloración' }).click();
  await expect(fila).toContainText('borrador');
  await expect(fila).toContainText('La preparaste tú');
  await expect(
    fila.getByRole('button', { name: 'Aprobar revaloración' }),
  ).toHaveCount(0);
  const borrador = (
    await leer<RevaloracionDto[]>(`${periodo}/revaloraciones`)
  ).find((r) => r.estado === 'borrador')!;
  expect(borrador).toMatchObject({
    gananciasCentimos: '20000',
    perdidasCentimos: '0',
    netoCentimos: '20000',
  });
  const sod = await request.post(
    `${apiUrl}/revaloracion-divisas/revaloraciones/${borrador.id}/aprobar`,
    {
      headers: {
        ...auth,
        'If-Match': `"${borrador.version}"`,
        'Idempotency-Key': randomUUID(),
      },
    },
  );
  expect(sod.status()).toBe(403);
  expect((await sod.json()).errorCode).toBe('SOD_CONFLICT');

  // 4. El gerente la aprueba: asiento a fin de mes y contra-asiento el día 1.
  const ctx = await browser.newContext({ storageState: undefined });
  const pg = await ctx.newPage();
  await sesion(pg, gerente);
  const panelG = await abrir(pg);
  await panelG.getByRole('button', { name: 'Aprobar revaloración' }).click();
  const filaG = panelG.getByTestId('revaloracion');
  await expect(filaG).toContainText('aprobada');
  await expect(filaG).toContainText('contra-asiento día 1');
  await expect(panelG).toContainText('Tipos bloqueados');
  await expect(panelG.getByRole('button', { name: 'Fijar tipo' })).toHaveCount(
    0,
  );
  await expect(
    panelG.getByRole('button', { name: 'Corregir USD' }),
  ).toHaveCount(0);
  await ctx.close();
  const aprobada = await leer<RevaloracionDto>(
    `/revaloracion-divisas/revaloraciones/${borrador.id}`,
  );
  expect(aprobada).toMatchObject({ estado: 'aprobada', netoCentimos: '20000' });
  expect(aprobada.asientoId).toBeTruthy();
  expect(aprobada.asientoReversionId).toBeTruthy();
  expect(aprobada.fechaReversion.slice(8)).toBe('01');

  // 5. Aprobada: el tipo del mes queda bloqueado y ya no se anula.
  const bloqueo = await request.put(`${apiUrl}${periodo}/tipos/USD`, {
    data: { tipo: '1.10' },
    headers: {
      ...auth,
      'If-Match': `"${tipo.version}"`,
      'Idempotency-Key': randomUUID(),
    },
  });
  expect(bloqueo.status()).toBe(409);
  expect((await bloqueo.json()).errorCode).toBe('FX_RATE_LOCKED');
  const anular = await request.post(
    `${apiUrl}/revaloracion-divisas/revaloraciones/${borrador.id}/anular`,
    {
      data: { motivo: 'Intento tras aprobar' },
      headers: {
        ...auth,
        'If-Match': `"${aprobada.version}"`,
        'Idempotency-Key': randomUUID(),
      },
    },
  );
  expect(anular.status()).toBe(409);
  expect((await anular.json()).errorCode).toBe('FX_REVALUATION_NOT_DRAFT');
});
