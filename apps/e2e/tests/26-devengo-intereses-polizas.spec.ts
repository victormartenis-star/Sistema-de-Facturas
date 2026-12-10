import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AsientoDto,
  AuthTokensDto,
  DevengoInteresesDto,
  PropuestaDevengoInteresesDto,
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

/** Céntimos → "1.234,56 €" como `eurosCentimos` de la web. */
const euros = (c: number) =>
  `${Math.floor(c / 100).toLocaleString('es-ES')},${String(c % 100).padStart(2, '0')} €`;

test('Fase 38.1: devengo de intereses de pólizas con SoD, asiento 6623/5270, reversión día 1 y previsión en liquidez', async ({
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
      data: { email, password, fullName: 'Pruebas de Devengo' },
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
  const leer = async <T>(ruta: string): Promise<T> => {
    const res = await request.get(`${apiUrl}${ruta}`, { headers: auth });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as T;
  };

  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-int-${id.toLowerCase()}@dintel.es`;
  await enviar('/users', {
    email: emailGerente,
    password,
    fullName: `Gerente Intereses ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);
  // Mes más reciente sin devengos (uno aprobado deja el mes ocupado). La
  // póliza empieza el día 1 de ese mes: las de pasadas anteriores (meses
  // posteriores) no entran en su corte.
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth,
    0,
    async (m) =>
      (
        await leer<DevengoInteresesDto[]>(
          `/devengo-intereses-polizas/periodos/${m.ejercicio}/${m.mes}/devengos`,
        )
      ).length === 0,
  );
  const periodo = `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}`;
  const inicio = `${ejercicio}-${String(mes).padStart(2, '0')}-01`;
  const dias = new Date(Date.UTC(ejercicio, mes, 0)).getUTCDate();
  const vencimiento = new Date(Date.UTC(ejercicio, mes - 1, 1 + 800))
    .toISOString()
    .slice(0, 10);

  // Póliza de 36.000,00 € dispuestos al 3,6 %: 3,60 € al día (base 360).
  const referencia = `POL-${id}`;
  await enviar('/tesoreria/polizas', {
    entidad: 'Banco Intereses',
    referencia,
    limite: 100000,
    dispuesto: 36000,
    inicio,
    vencimiento,
    tipoInteresPct: 3.6,
  });
  const importe = 360 * dias;
  const propuesta = await leer<PropuestaDevengoInteresesDto>(
    `${periodo}/propuesta`,
  );
  expect(
    propuesta.lineas.find((l) => l.referencia === referencia),
  ).toMatchObject({
    dias,
    tipo: '3.600',
    importeCentimos: String(importe),
    cuenta: '6623',
  });

  const abrir = async (p: Page) => {
    await p.goto('/cierre-mensual');
    await p.getByLabel('Ejercicio').selectOption(String(ejercicio));
    await p
      .getByRole('button', { name: new RegExp(`^${MESES[mes - 1]}`) })
      .click();
    const panel = p.getByRole('region', {
      name: 'Devengo de intereses de pólizas',
    });
    await expect(panel).toBeVisible();
    return panel;
  };

  // 1. Propuesta en la web y preparación del borrador por el admin.
  await sesion(page, admin);
  const panel = await abrir(page);
  const lineas = panel.getByTestId('lineas-devengo-intereses');
  await expect(lineas).toContainText(referencia);
  await expect(lineas).toContainText(euros(importe));
  await expect(lineas).toContainText('6623 / 5270');
  await panel.getByRole('button', { name: 'Preparar devengo' }).click();
  const fila = panel.getByTestId('devengo-intereses');
  await expect(fila).toContainText('borrador');

  // 2. Quien lo prepara no ve "Aprobar" y la API lo rechaza (SoD).
  await expect(fila).toContainText('Lo preparaste tú');
  await expect(
    fila.getByRole('button', { name: 'Aprobar devengo' }),
  ).toHaveCount(0);
  const [borrador] = await leer<DevengoInteresesDto[]>(`${periodo}/devengos`);
  expect(borrador).toMatchObject({ estado: 'borrador', version: 1 });
  const sod = await request.post(
    `${apiUrl}/devengo-intereses-polizas/devengos/${borrador.id}/aprobar`,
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

  // 3. El gerente lo aprueba: asiento a fin de mes y reversión el día 1.
  const ctx = await browser.newContext({ storageState: undefined });
  const pg = await ctx.newPage();
  await sesion(pg, gerente);
  const panelG = await abrir(pg);
  await panelG.getByRole('button', { name: 'Aprobar devengo' }).click();
  const filaG = panelG.getByTestId('devengo-intereses');
  await expect(filaG).toContainText('aprobado');
  await expect(filaG).toContainText('contra-asiento día 1');
  await ctx.close();
  const aprobado = await leer<DevengoInteresesDto>(
    `/devengo-intereses-polizas/devengos/${borrador.id}`,
  );
  expect(aprobado).toMatchObject({ estado: 'aprobado', version: 2 });
  expect(aprobado.fechaReversion.slice(8)).toBe('01');
  const original = await leer<AsientoDto>(
    `/contabilidad/asientos/${aprobado.asientoId}`,
  );
  const reversion = await leer<AsientoDto>(
    `/contabilidad/asientos/${aprobado.asientoReversionId}`,
  );
  expect(original).toMatchObject({
    fecha: aprobado.fechaCorte,
    origen: 'devengo_intereses_poliza',
    origenId: borrador.id,
  });
  expect(reversion).toMatchObject({
    fecha: aprobado.fechaReversion,
    anulaAId: original.id,
  });
  const mias = (a: AsientoDto) =>
    a.lineas
      .filter((l) => l.concepto?.includes(referencia))
      .map((l) => [l.cuenta, l.debe, l.haber]);
  expect(mias(original)).toEqual([
    ['6623', importe / 100, 0],
    ['5270', 0, importe / 100],
  ]);
  expect(mias(reversion)).toEqual([
    ['6623', 0, importe / 100],
    ['5270', importe / 100, 0],
  ]);
  const anular = await request.post(
    `${apiUrl}/devengo-intereses-polizas/devengos/${borrador.id}/anular`,
    {
      data: { motivo: 'Intento tras aprobar' },
      headers: {
        ...auth,
        'If-Match': `"${aprobado.version}"`,
        'Idempotency-Key': randomUUID(),
      },
    },
  );
  expect(anular.status()).toBe(409);
  expect((await anular.json()).errorCode).toBe('CREDIT_ACCRUAL_NOT_DRAFT');

  // 4. Previsión de intereses dentro del informe de liquidez.
  await page.goto('/tesoreria/liquidez');
  const prevision = page.getByRole('region', {
    name: 'Previsión de intereses de pólizas',
  });
  await expect(prevision.getByTestId('prevision-intereses')).toContainText(
    referencia,
  );
});
