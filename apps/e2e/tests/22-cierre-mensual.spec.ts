import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  AuthTokensDto,
  PeriodificacionDto,
  PoliticaCierreDto,
  ReaperturaPeriodoDto,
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

test('cierre mensual asistido: periodificación con SoD, cierre y reapertura con motivo', async ({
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
      data: { email, password, fullName: 'Pruebas de Cierre' },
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
  const auth = (t: AuthTokensDto) => ({
    Authorization: `Bearer ${t.accessToken}`,
  });
  async function post<T>(
    ruta: string,
    data: object = {},
    estados = [200, 201],
    t = admin,
  ): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...auth(t), 'Idempotency-Key': randomUUID() },
    });
    expect(estados, await res.text()).toContain(res.status());
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> =>
    (await (
      await request.get(`${apiUrl}${ruta}`, { headers: auth(admin) })
    ).json()) as T;

  // Segunda persona de dirección para la segregación de funciones.
  const id = randomUUID().slice(0, 6).toUpperCase();
  const emailGerente = `gerente-cierre-${id.toLowerCase()}@dintel.es`;
  await post('/users', {
    email: emailGerente,
    password,
    fullName: `Gerente cierre ${id}`,
    role: 'gerente',
  });
  const gerente = await login(emailGerente);

  // Mes abierto más reciente sin periodificación viva (el anterior al actual
  // en la primera pasada; ver `buscarMesLibre`): un albarán validado sin
  // factura a mitad de mes.
  const { ejercicio, mes } = await buscarMesLibre(
    request,
    apiUrl,
    auth(admin),
    1,
    async (m) =>
      (
        await leer<PeriodificacionDto[]>(
          `/cierre-mensual/${m.ejercicio}/${m.mes}/periodificaciones`,
        )
      ).every((p) => p.estado === 'anulada'),
  );
  const fecha = `${ejercicio}-${String(mes).padStart(2, '0')}-15`;
  const obra = await post<{ id: string }>('/projects', {
    code: `CM-${id}`,
    name: `Obra cierre ${id}`,
  });
  const proveedor = await post<{ id: string }>('/contacts', {
    kind: 'proveedor',
    legalName: `Hormigones ${id}`,
  });
  const pedido = await post<{ id: string }>('/compras/pedidos', {
    projectId: obra.id,
    contactId: proveedor.id,
    fecha,
    descripcion: 'Hormigón HA-25',
    lineas: [
      {
        tipo: 'servicio',
        descripcion: 'Hormigón',
        cantidad: 1,
        precioUnitario: 1234.56,
      },
    ],
  });
  const numeroAlbaran = `ALB-${id}`;
  const albaran = await post<{ id: string }>('/delivery-notes', {
    contactId: proveedor.id,
    projectId: obra.id,
    orderId: pedido.id,
    noteNumber: numeroAlbaran,
    noteDate: fecha,
    amount: 1234.56,
  });
  await post(`/delivery-notes/${albaran.id}/validar`);

  const abrir = async (p: Page) => {
    await p.goto('/cierre-mensual');
    await p.getByLabel('Ejercicio').selectOption(String(ejercicio));
    await p
      .getByRole('button', { name: new RegExp(`^${MESES[mes - 1]}`) })
      .click();
    await expect(
      p.getByRole('region', { name: 'Periodificación de costes devengados' }),
    ).toBeVisible();
  };
  const otraSesion = async (b: Browser, t: AuthTokensDto) => {
    const ctx = await b.newContext({ storageState: undefined });
    const p = await ctx.newPage();
    await sesion(p, t);
    return { ctx, p };
  };

  // 1. Admin: checklist de 18 tareas con el bloqueo y la propuesta en vivo.
  await sesion(page, admin);
  await abrir(page);
  await expect(
    page.getByText('Costes devengados periodificados'),
  ).toBeVisible();
  const panel = page.getByRole('region', {
    name: 'Periodificación de costes devengados',
  });
  await expect(panel).toContainText(numeroAlbaran);
  // es-ES no agrupa los miles con 4 cifras (Intl, minimumGroupingDigits 2).
  await expect(panel).toContainText('1234,56 €');

  // 2. Admin prepara: no ve el botón de aprobar (es el preparador).
  await panel.getByRole('button', { name: 'Preparar periodificación' }).click();
  const fila = panel.getByTestId('periodificacion');
  await expect(fila).toContainText('borrador');
  await expect(fila).toContainText('La preparaste tú');
  await expect(
    fila.getByRole('button', { name: 'Aprobar y contabilizar' }),
  ).toHaveCount(0);

  // 3. Gerente aprueba: asiento 6000/4009 y reversión el día 1.
  const g = await otraSesion(browser, gerente);
  await abrir(g.p);
  const panelG = g.p.getByRole('region', {
    name: 'Periodificación de costes devengados',
  });
  await panelG
    .getByTestId('periodificacion')
    .getByRole('button', { name: 'Aprobar y contabilizar' })
    .click();
  await expect(panelG.getByTestId('periodificacion')).toContainText('aprobada');
  const [aprobada] = await leer<PeriodificacionDto[]>(
    `/cierre-mensual/${ejercicio}/${mes}/periodificaciones`,
  );
  expect(aprobada).toMatchObject({ estado: 'aprobada' });
  expect(aprobada.asientoId).toBeTruthy();
  expect(aprobada.asientoReversionId).toBeTruthy();
  expect(aprobada.cuadre.debeCentimos).toBe(aprobada.cuadre.haberCentimos);

  // 4. Admin cierra el mes (cierre técnico) y no puede reabrirlo él.
  const politica = await leer<PoliticaCierreDto>('/cierre/politica');
  await post(
    `/contabilidad/periodos/${ejercicio}/${mes}/cerrar`,
    politica.modo === 'estricto'
      ? { forzar: true, motivo: 'Cierre técnico de la prueba E2E' }
      : {},
  );
  await abrir(page);
  const reapA = page.getByRole('region', { name: 'Reaperturas del periodo' });
  await expect(reapA).toContainText('Lo cerraste tú');
  await expect(
    reapA.getByRole('button', { name: 'Reabrir periodo' }),
  ).toHaveCount(0);

  // 5. Gerente reabre con motivo obligatorio y queda en el historial.
  await abrir(g.p);
  const reapG = g.p.getByRole('region', { name: 'Reaperturas del periodo' });
  await reapG.getByRole('button', { name: 'Reabrir periodo' }).click();
  const dialogo = g.p.getByRole('dialog');
  await dialogo.getByRole('textbox').fill('corto');
  await expect(dialogo.getByRole('button', { name: 'Reabrir' })).toBeDisabled();
  const motivo = `Factura del mes recibida tras el cierre ${id}`;
  await dialogo.getByRole('textbox').fill(motivo);
  await dialogo.getByRole('button', { name: 'Reabrir' }).click();
  await expect(reapG.getByTestId('historial-reaperturas')).toContainText(
    motivo,
  );
  const historial = await leer<ReaperturaPeriodoDto[]>(
    `/cierre-mensual/${ejercicio}/${mes}/reaperturas`,
  );
  expect(historial[0]).toMatchObject({ motivo, reabiertoPor: gerente.user.id });
  await g.ctx.close();
});
