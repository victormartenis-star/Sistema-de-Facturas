import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  hoyMadrid,
  type AuthTokensDto,
  type PropuestaPagoDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

const IBAN_EMPRESA = 'ES9121000418450200051332';
const IBAN_PROVEEDOR = 'ES7921000813610123456789';

test('bloquea, propone, revisa, aprueba con segregación y remesa pagos de obra', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(150_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Pagos' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const entrar = async (correo: string, clave: string) => {
    const r = await request.post(`${apiUrl}/auth/login`, {
      data: { email: correo, password: clave },
    });
    expect(r.status()).toBe(200);
    return (await r.json()) as AuthTokensDto;
  };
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
  const tokens = await entrar(email, password);
  await sesion(page, tokens);

  async function llamar<T>(ruta: string, data?: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        'Idempotency-Key': randomUUID(),
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }
  const propuestas = async () =>
    (await (
      await request.get(`${apiUrl}/propuestas-pago`, {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      })
    ).json()) as PropuestaPagoDto[];

  const id = randomUUID().slice(0, 6).toUpperCase();
  const hoy = hoyMadrid();
  const obra = await llamar<{ id: string; code: string; name: string }>(
    '/projects',
    { code: `PP-${id}`, name: `Obra pagos ${id}` },
  );
  const proveedor = await llamar<{ id: string; legalName: string }>(
    '/contacts',
    { kind: 'proveedor', legalName: `Encofrados ${id}`, iban: IBAN_PROVEEDOR },
  );
  const cuenta = `Banco pagos ${id}`;
  await llamar('/treasury/cuentas', {
    name: cuenta,
    iban: IBAN_EMPRESA,
    bic: 'CAIXESBBXXX',
  });
  // Dos compras aprobadas por cotejo a tres bandas: 812,37 € y 400,00 € + IVA.
  const comprar = async (precio: number, sufijo: string) => {
    const pedido = await llamar<{ id: string; lineas: { id: string }[] }>(
      '/compras/pedidos',
      {
        projectId: obra.id,
        contactId: proveedor.id,
        fecha: addDays(hoy, -5),
        descripcion: `Partida ${sufijo}`,
        lineas: [
          {
            tipo: 'servicio',
            descripcion: sufijo,
            cantidad: 1,
            precioUnitario: precio,
          },
        ],
      },
    );
    const numero = `FP-${id}-${sufijo}`;
    const f = await llamar<{ factura: { id: string } }>(
      `/compras/pedidos/${pedido.id}/factura`,
      {
        invoiceNumber: numero,
        issueDate: addDays(hoy, -4),
        lineas: [
          { lineaId: pedido.lineas[0].id, cantidad: 1, precioUnitario: precio },
        ],
      },
    );
    await llamar(`/invoices/${f.factura.id}/aprobar`);
    return numero;
  };
  const grande = await comprar(812.37, 'A');
  const pequena = await comprar(400, 'B');
  // Segundo usuario (gerente) para la aprobación segregada.
  const correoGerente = `gerente-${id.toLowerCase()}@dintel.es`;
  await llamar('/users', {
    email: correoGerente,
    password: 'Test1234!',
    fullName: 'Gerente de Pagos',
    role: 'gerente',
  });
  const gerente = await entrar(correoGerente, 'Test1234!');

  await page.goto('/propuestas-pago');
  const bloqueos = page.getByRole('region', { name: 'Bloqueos de pago' });
  const generar = page.getByRole('region', { name: 'Generar propuesta' });
  const lista = page.getByRole('region', { name: 'Propuestas de pago' });
  const etiquetaObra = `${obra.code} · ${obra.name}`;

  // 1. Bloqueo por cumplimiento: la propuesta sale sin vencimientos.
  await bloqueos
    .getByLabel('Proveedor a bloquear')
    .selectOption({ label: proveedor.legalName });
  await bloqueos
    .getByLabel('Obra del bloqueo')
    .selectOption({ label: etiquetaObra });
  await bloqueos
    .getByLabel('Motivo del bloqueo')
    .fill(`TC2 de noviembre pendiente ${id}`);
  await bloqueos.getByRole('button', { name: 'Bloquear pagos' }).click();
  const filaBloqueo = bloqueos
    .locator('li')
    .filter({ hasText: `TC2 de noviembre pendiente ${id}` });
  await expect(filaBloqueo).toContainText('activo');

  const generarCon = async (limite: string, criterio: string) => {
    await generar
      .getByLabel('Obra de la propuesta')
      .selectOption({ label: etiquetaObra });
    await generar.getByLabel('Cuenta de pago').selectOption({ label: cuenta });
    await generar.getByLabel('Fecha de corte').fill(addDays(hoy, 120));
    await generar.getByLabel('Criterio de prioridad').selectOption(criterio);
    await generar.getByLabel('Límite de tesorería (€)').fill(limite);
    const antes = (await propuestas()).length;
    await generar.getByRole('button', { name: 'Generar propuesta' }).click();
    await expect.poll(async () => (await propuestas()).length).toBe(antes + 1);
    return (await propuestas()).find(
      (p) => p.obraId === obra.id && p.estado === 'borrador',
    )!;
  };
  const vacia = await generarCon('', 'vencimiento');
  expect(vacia.seleccionados).toBe(0);
  expect(vacia.lineas.map((l) => l.motivoExclusion)).toEqual([
    'bloqueado',
    'bloqueado',
  ]);
  const filaVacia = lista.locator(`li[data-propuesta-id="${vacia.id}"]`);
  await filaVacia.getByRole('button', { name: vacia.numero }).click();
  await expect(filaVacia.getByText('Pago bloqueado')).toHaveCount(2);
  await expect(filaVacia.getByRole('button', { name: 'Aprobar' })).toHaveCount(
    0,
  );
  await lista.getByLabel('Motivo de anulación').fill('Proveedor bloqueado');
  await filaVacia.getByRole('button', { name: 'Anular' }).click();
  await expect(filaVacia).toContainText('anulada');

  // 2. Se levanta el bloqueo.
  await bloqueos
    .getByLabel('Motivo para levantar')
    .fill('Documentación recibida');
  await filaBloqueo.getByRole('button', { name: 'Levantar' }).click();
  await expect(filaBloqueo).toContainText('levantado');

  // 3. Límite de 1.000 € por mayor importe: entra la grande; se revisa a mano.
  const p = await generarCon('1000', 'mayor_importe');
  const porNumero = Object.fromEntries(
    p.lineas.map((l) => [l.numeroFactura, l]),
  );
  expect(porNumero[grande]).toMatchObject({ incluido: true });
  expect(porNumero[pequena]).toMatchObject({
    incluido: false,
    motivoExclusion: 'sin_saldo',
  });
  const fila = lista.locator(`li[data-propuesta-id="${p.id}"]`);
  await fila.getByRole('button', { name: p.numero }).click();
  await fila.getByLabel(`Incluir ${grande}`).uncheck();
  await fila.getByLabel(`Incluir ${pequena}`).check();
  await fila.getByRole('button', { name: 'Guardar revisión' }).click();
  await expect
    .poll(async () => (await propuestas()).find((x) => x.id === p.id)?.version)
    .toBe(2);
  const revisada = (await propuestas()).find((x) => x.id === p.id)!;
  expect(revisada.seleccionadoCentimos).toBe(
    porNumero[pequena].pendienteCentimos,
  );
  // Segregación: quien la genera no ve «Aprobar».
  await expect(fila.getByText('La aprueba otra persona')).toBeVisible();
  await expect(fila.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);

  // 4. La aprueba el gerente en su propia sesión.
  const contexto = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const paginaGerente = await contexto.newPage();
  await sesion(paginaGerente, gerente);
  await paginaGerente.goto('/propuestas-pago');
  const filaGerente = paginaGerente
    .getByRole('region', { name: 'Propuestas de pago' })
    .locator(`li[data-propuesta-id="${p.id}"]`);
  await filaGerente.getByRole('button', { name: 'Aprobar' }).click();
  await expect(filaGerente).toContainText('aprobada');
  await contexto.close();

  // 5. Remesa SEPA de la obra con el importe exacto.
  await page.reload();
  await fila.getByRole('button', { name: 'Remesar' }).click();
  await expect(fila).toContainText('remesada');
  const remesada = (await propuestas()).find((x) => x.id === p.id)!;
  expect(remesada.remesaId).toBeTruthy();
  const remesa = await (
    await request.get(`${apiUrl}/tesoreria/remesas-obra/${remesada.remesaId}`, {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    })
  ).json();
  expect(remesa).toMatchObject({ obraId: obra.id });
  expect(remesa.partidas).toEqual([
    expect.objectContaining({
      vencimientoId: porNumero[pequena].vencimientoId,
      importeCentimos: porNumero[pequena].pendienteCentimos,
    }),
  ]);
  await expect(fila.getByRole('button', { name: 'Anular' })).toHaveCount(0);
});
