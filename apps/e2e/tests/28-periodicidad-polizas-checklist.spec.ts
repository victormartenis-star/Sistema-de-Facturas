import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { hoyMadrid } from '@erp/shared';
import type {
  AuthTokensDto,
  CockpitCierreDto,
  DevengoInteresesDto,
  LineaCreditoDto,
  MovimientoPolizaDto,
  PropuestaDevengoInteresesDto,
} from '@erp/shared';
import { buscarMesLibre } from './mes-libre';

test.use({ storageState: { cookies: [], origins: [] } });

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dmy = (s: string) => s.split('-').reverse().join('/');
/** Primer día del trimestre natural de la fecha (UTC). */
const inicioTrimestre = (d: Date) =>
  new Date(
    Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1),
  );
const finTrimestre = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  const q = inicioTrimestre(d);
  return iso(new Date(Date.UTC(q.getUTCFullYear(), q.getUTCMonth() + 3, 0)));
};

test('Fase 39: póliza trimestral, liquidación del periodo pactado y checklist con complementaria y CO-PA', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Periodicidad' },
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
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> => {
    const res = await request.get(`${apiUrl}${ruta}`, { headers: auth });
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as T;
  };

  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-pp-${id.toLowerCase()}@dintel.es`;
  await enviar('post', '/users', {
    email: emailGerente,
    password,
    fullName: `Gerente Periodicidad ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);

  // Mes abierto sin complementaria viva, sin CO-PA congelado y sin devengos.
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth,
    0,
    async (m) => {
      const rutaMes = `/cierre-mensual/${m.ejercicio}/${m.mes}`;
      const comps = await leer<{ estado: string }[]>(
        `${rutaMes}/complementarias`,
      );
      const copa = await leer<{ cierres: unknown[] }>(
        `/control-presupuestario/copa/cierres?ejercicio=${m.ejercicio}&mes=${m.mes}`,
      );
      const devs = await leer<DevengoInteresesDto[]>(
        `/devengo-intereses-polizas/periodos/${m.ejercicio}/${m.mes}/devengos`,
      );
      return (
        comps.every((c) => c.estado === 'anulada') &&
        copa.cierres.length === 0 &&
        devs.length === 0
      );
    },
  );
  const mm = String(mes).padStart(2, '0');

  // 1. Póliza al 3,6 % iniciada en el trimestre anterior (mensual de alta).
  // El día de la API: entre las 00:00 y las 02:00 de Madrid, UTC va un día atrás.
  const hoy = new Date(`${hoyMadrid()}T00:00:00Z`);
  const qActual = inicioTrimestre(hoy);
  const inicio = iso(new Date(qActual.getTime() - 80 * 86_400_000));
  const vencimiento = iso(new Date(hoy.getTime() + 800 * 86_400_000));
  const referencia = `POL-PP-${id}`;
  const alta = await enviar<LineaCreditoDto>('post', '/tesoreria/polizas', {
    entidad: 'Banco Periodo',
    referencia,
    limite: 100000,
    dispuesto: 36000,
    inicio,
    vencimiento,
    tipoInteresPct: 3.6,
  });
  expect(alta.periodicidadIntereses).toBe('mensual');

  await sesion(page, admin);
  await page.goto('/tesoreria/liquidez');
  // Edición en la web (If-Match con la versión de la fila): trimestral.
  await page
    .getByLabel(`Periodicidad de ${referencia}`)
    .selectOption('trimestral');
  await expect(page.getByTestId(`periodicidad-${referencia}`)).toHaveText(
    'Liquidación trimestral',
  );
  const polizas = await leer<LineaCreditoDto[]>('/tesoreria/polizas');
  const poliza = polizas.find((p) => p.id === alta.id)!;
  expect(poliza).toMatchObject({
    periodicidadIntereses: 'trimestral',
    version: alta.version + 1,
  });

  // 2. «Liquidar periodo pactado»: el trimestre anterior (ya terminado).
  await page.getByLabel('Póliza', { exact: true }).selectOption({
    label: `Banco Periodo · ${referencia}`,
  });
  await page.getByLabel('Tipo de movimiento').selectOption('intereses');
  const finAnterior = iso(new Date(qActual.getTime() - 86_400_000));
  await expect(page.getByTestId('periodo-pactado')).toContainText(
    `${dmy(inicio)} – ${dmy(finAnterior)}`,
  );
  await page.getByRole('button', { name: 'Liquidar periodo pactado' }).click();
  await expect
    .poll(async () =>
      (
        await leer<MovimientoPolizaDto[]>(
          `/tesoreria/polizas/${alta.id}/movimientos`,
        )
      ).filter((m) => m.tipo === 'intereses' && m.estado === 'vigente'),
    )
    .toEqual([
      expect.objectContaining({
        periodoDesde: inicio,
        periodoHasta: iso(qActual),
      }),
    ]);

  // 3. El trimestre en curso no ha terminado: CREDIT_INTEREST_PERIOD_OPEN.
  const finActual = finTrimestre(iso(hoy));
  await expect(page.getByTestId('periodo-pactado')).toContainText(
    `${dmy(iso(qActual))} – ${dmy(finActual)}`,
  );
  if (iso(hoy) < finActual) {
    const rechazo = await request.post(
      `${apiUrl}/tesoreria/polizas/${alta.id}/movimientos`,
      {
        data: { tipo: 'intereses', fecha: iso(hoy), periodoPactado: true },
        headers: cabeceras(admin),
      },
    );
    expect(rechazo.status()).toBe(422);
    expect(await rechazo.json()).toMatchObject({
      errorCode: 'CREDIT_INTEREST_PERIOD_OPEN',
      fechaLiquidacion: finActual,
    });
    await page
      .getByRole('button', { name: 'Liquidar periodo pactado' })
      .click();
    await expect(page.getByText(/aún no ha terminado/).first()).toBeVisible();
    expect(
      (
        await leer<MovimientoPolizaDto[]>(
          `/tesoreria/polizas/${alta.id}/movimientos`,
        )
      ).filter((m) => m.tipo === 'intereses'),
    ).toHaveLength(1);
  }

  // 4. Checklist de 24 tareas con complementaria y CO-PA pendientes.
  const obra = await enviar<{ id: string }>('post', '/projects', {
    code: `PP-${id}`,
    name: `Obra periodicidad ${id}`,
  });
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
    admin,
    { 'If-Match': `"${version}"` },
  );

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
  const complementaria = li('Periodificación complementaria aprobada');
  const copa = li('CO-PA del mes cerrado');

  await abrir();
  expect(
    (await leer<CockpitCierreDto>(`/cierre/${ejercicio}/${mes}`)).tareas,
  ).toHaveLength(24);
  await expect(copa).toContainText('pendiente');
  await expect(copa).toContainText('CO-PA del mes sin cerrar');
  expect(await tareaApi('cierre_copa')).toMatchObject({
    obligatoria: true,
    satisfecha: false,
  });

  // Liquidación prevista del devengo (fin del trimestre pactado).
  const propuesta = await leer<PropuestaDevengoInteresesDto>(
    `/devengo-intereses-polizas/periodos/${ejercicio}/${mes}/propuesta`,
  );
  const linea = propuesta.lineas.find((l) => l.creditLineId === alta.id);
  if (linea) {
    expect(linea.liquidacionPrevista).toBe(finTrimestre(linea.desde));
    await expect(
      page.getByTestId(`liquidacion-prevista-${referencia}`),
    ).toHaveText(dmy(linea.liquidacionPrevista!));
  }

  // 5. Complementaria en borrador: bloquea.
  const comp = await enviar<{ id: string; version: number }>(
    'post',
    `/cierre-mensual/${ejercicio}/${mes}/complementaria`,
    {
      produccion: [
        {
          projectId: obra.id,
          capitulo: '01',
          ejecutadoOrigenCentimos: '100000',
        },
      ],
    },
  );
  await page.reload();
  await abrir();
  await expect(complementaria).toContainText('en borrador sin aprobar');
  expect((await tareaApi('periodificacion_complementaria')).satisfecha).toBe(
    false,
  );

  // 6. CO-PA congelado desde la web ANTES de aprobar la complementaria.
  await page.goto('/copa');
  await page.getByLabel('Mes').fill(`${ejercicio}-${mm}`);
  await page.getByRole('button', { name: 'Cerrar CO-PA del mes' }).click();
  await expect(page.getByText(/CO-PA cerrado:/).first()).toBeVisible();

  // 7. Aprobación por el gerente (SoD): complementaria resuelta; el CO-PA
  // queda congelado antes de ella y exige excepción justificada.
  await enviar(
    'post',
    `/cierre-mensual/complementarias/${comp.id}/aprobar`,
    {},
    gerente,
    { 'If-Match': `"${comp.version}"` },
  );
  await abrir();
  await expect(complementaria).toContainText(
    'Periodificación complementaria aprobada (',
  );
  expect((await tareaApi('periodificacion_complementaria')).satisfecha).toBe(
    true,
  );
  await expect(copa).toContainText('CO-PA congelado antes de aprobar');
  expect((await tareaApi('cierre_copa')).satisfecha).toBe(false);
  await copa.getByRole('button', { name: 'Firmar excepción' }).click();
  await page
    .getByLabel('Evidencia o justificación')
    .fill(`Producción complementaria inmaterial para el CO-PA (${id})`);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Firmar' })
    .click();
  await expect(
    copa.getByRole('button', { name: 'Retirar firma' }),
  ).toBeVisible();
  expect(await tareaApi('cierre_copa')).toMatchObject({
    satisfecha: true,
    automatico: { estado: 'pendiente' },
  });
});
