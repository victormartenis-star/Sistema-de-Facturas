import { hoyMadrid } from '@erp/shared';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AuthTokensDto,
  CierreCopaDto,
  ComplementariaDto,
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

test('cierre de la Opción 2: complementaria con SoD, desglose por capítulo y cierre CO-PA', async ({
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
      data: { email, password, fullName: 'Pruebas de Analítica' },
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
  const codigo = `AO-${id}`;
  const emailGerente = `gerente-copa-${id.toLowerCase()}@dintel.es`;
  await enviar('post', '/users', {
    email: emailGerente,
    password,
    fullName: `Gerente CO-PA ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);
  const obra = await enviar<{ id: string }>('post', '/projects', {
    code: codigo,
    name: `Obra analítica ${id}`,
  });
  // Presupuesto activo: capítulo 01 (fase F1) 6.000 € y 02 (fase F2) 4.000 €.
  const fase = async (n: string) =>
    (
      await enviar<{ id: string }>('post', `/projects/${obra.id}/phases`, {
        code: `${n}-${id}`,
        name: `Fase ${n}`,
      })
    ).id;
  const f1 = await fase('F1');
  const f2 = await fase('F2');
  const presupuesto = await enviar<{ id: string }>(
    'post',
    `/projects/${obra.id}/budgets`,
    { name: `Presupuesto ${id}` },
  );
  for (const [code, unitPrice, phaseId] of [
    ['01.01', 60, f1],
    ['02.01', 40, f2],
  ] as const)
    await enviar('post', `/budgets/${presupuesto.id}/items`, {
      code,
      name: `Partida ${code}`,
      unit: 'm2',
      unitPrice,
      quantity: 100,
      phaseId,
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
  // Comprometido en la fase F1 (fase de la cabecera): pedido de 1.234,56 €.
  const proveedor = await enviar<{ id: string }>('post', '/contacts', {
    kind: 'proveedor',
    legalName: `Hormigones ${id}`,
  });
  const hoy = hoyMadrid();
  // Mes más reciente (el actual en la primera pasada) sin complementaria viva
  // ni cierre CO-PA: los dos son únicos por mes (ver `buscarMesLibre`).
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth,
    0,
    async (m) =>
      (
        await leer<ComplementariaDto[]>(
          `/cierre-mensual/${m.ejercicio}/${m.mes}/complementarias`,
        )
      ).every((c) => c.estado === 'anulada') &&
      (
        await leer<CierreCopaDto>(
          `/control-presupuestario/copa/cierres?ejercicio=${m.ejercicio}&mes=${m.mes}`,
        )
      ).cierres.length === 0,
  );
  await enviar('post', '/compras/pedidos', {
    projectId: obra.id,
    contactId: proveedor.id,
    fecha: hoy,
    descripcion: 'Hormigón HA-25',
    phaseId: f1,
    lineas: [
      {
        tipo: 'servicio',
        descripcion: 'Hormigón',
        cantidad: 1,
        precioUnitario: 1234.56,
      },
    ],
  });

  const abrirCierre = async (p: Page) => {
    await p.goto('/cierre-mensual');
    await p.getByLabel('Ejercicio').selectOption(String(ejercicio));
    await p
      .getByRole('button', { name: new RegExp(`^${MESES[mes - 1]}`) })
      .click();
    const panel = p.getByRole('region', {
      name: 'Periodificación complementaria',
    });
    await expect(panel).toBeVisible();
    return panel;
  };

  // 1. Admin declara 1.500 € ejecutados sin certificar: no puede aprobarla.
  await sesion(page, admin);
  const panel = await abrirCierre(page);
  await panel.getByLabel(`Ejecutado a origen ${codigo}`).fill('1.500');
  await panel
    .getByRole('button', { name: 'Preparar periodificación complementaria' })
    .click();
  const fila = panel.getByTestId('complementaria');
  await expect(fila).toContainText('borrador');
  await expect(fila).toContainText('4309 / 7050');
  await expect(fila).toContainText('La preparaste tú');
  await expect(
    fila.getByRole('button', { name: 'Aprobar y contabilizar' }),
  ).toHaveCount(0);

  // 2. El gerente la aprueba: asiento a fin de mes y reversión el día 1.
  const ctx = await browser.newContext({ storageState: undefined });
  const pg = await ctx.newPage();
  await sesion(pg, gerente);
  const panelG = await abrirCierre(pg);
  await panelG.getByRole('button', { name: 'Aprobar y contabilizar' }).click();
  await expect(panelG.getByTestId('complementaria')).toContainText('aprobada');
  await expect(panelG.getByTestId('complementaria')).toContainText('Asiento');
  await ctx.close();
  const [aprobada] = (
    await leer<ComplementariaDto[]>(
      `/cierre-mensual/${ejercicio}/${mes}/complementarias`,
    )
  ).filter((c) => c.estado === 'aprobada');
  expect(aprobada).toMatchObject({ produccionCentimos: '150000' });
  expect(aprobada.asientoReversionId).toBeTruthy();
  expect(aprobada.fechaReversion.slice(8)).toBe('01');

  // 3. Desglose por capítulo: el pedido de la fase F1 cae en el 01.
  await page.goto('/control-presupuestario');
  await page
    .getByLabel('Obra', { exact: true })
    .selectOption({ label: `${codigo} · Obra analítica ${id}` });
  const desglose = page.getByRole('region', { name: 'Desglose por capítulo' });
  await expect(desglose.getByRole('row', { name: '01' })).toContainText(
    '1234,56 €',
  );
  await expect(desglose.getByRole('row', { name: '02' })).toContainText(
    '4000,00 €',
  );
  await expect(desglose.getByRole('row', { name: 'Total' })).toContainText(
    '10.000,00 €',
  );

  // 4. CO-PA del mes: ingresos devengados de la obra y cierre inmutable.
  await page.goto('/copa');
  await page
    .getByLabel('Mes', { exact: true })
    .fill(`${ejercicio}-${String(mes).padStart(2, '0')}`);
  const copa = page.getByRole('region', { name: 'CO-PA por obra' });
  await expect(copa.getByRole('row', { name: codigo })).toContainText(
    '1500,00 €',
  );
  await page.getByRole('button', { name: 'Cerrar CO-PA del mes' }).click();
  await expect(
    page.getByRole('region', { name: 'Cierre CO-PA' }),
  ).toContainText(codigo);
  await expect(
    page.getByRole('button', { name: 'Cerrar CO-PA del mes' }),
  ).toHaveCount(0);
  const cierre = await leer<CierreCopaDto>(
    `/control-presupuestario/copa/cierres?ejercicio=${ejercicio}&mes=${mes}`,
  );
  expect(cierre.cierres.find((c) => c.projectId === obra.id)).toMatchObject({
    produccionNoCertificadaCentimos: '150000',
    ingresosCentimos: '150000',
  });
});
