import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Request } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

// Quien aprobó la factura de compra la paga: con la política «justificar» la
// web pide el motivo y repite el pago con él. Datos sintéticos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 120_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const marca = randomUUID().slice(0, 8);
const motivo = 'Única persona disponible hoy';
let admin: AuthTokensDto;
let remesa: string;
let restaurar: (() => Promise<void>) | undefined;

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  const pedir = async (
    metodo: 'get' | 'post' | 'put' | 'patch',
    ruta: string,
    data?: object,
    token = admin?.accessToken,
    version?: number,
  ) => {
    const r = await request[metodo](`${api}${ruta}`, {
      data,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(version && { 'If-Match': `"${version}"` }),
      },
    });
    expect(r.ok(), r.ok() ? '' : `${ruta}: ${await r.text()}`).toBe(true);
    return r.json();
  };
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es',
    password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const r = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba SoD' },
    });
    expect([201, 403]).toContain(r.status());
  }
  admin = await pedir('post', '/auth/login', { email, password });
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const cuentaCreador = `creador-${marca}@prueba.invalid`;
  await pedir('post', '/users', {
    email: cuentaCreador,
    password: contrasena,
    role: 'administracion',
    fullName: 'Prueba creador',
  });
  const creador = (
    await pedir('post', '/auth/login', {
      email: cuentaCreador,
      password: contrasena,
    })
  ).accessToken as string;

  // La política y la regla son de toda la empresa: se deshacen al terminar.
  const politica = async (modo: string) => {
    const actual = (await pedir('get', '/grc/sod/politicas')).find(
      (p: { conflicto: string }) => p.conflicto === 'aprobador_paga',
    );
    await pedir(
      'put',
      '/grc/sod/politicas/aprobador_paga',
      { modo },
      undefined,
      actual?.version,
    );
    return actual?.modo as string;
  };
  const regla = await pedir('post', '/aprobaciones/reglas', {
    nombre: `Compras ${marca}`,
    operacion: 'factura_compra',
    importeMinimo: 100,
    rolRequerido: 'admin',
  });
  const modoPrevio = await politica('justificar');
  restaurar = async () => {
    await politica(modoPrevio);
    await pedir(
      'patch',
      `/aprobaciones/reglas/${regla.id}`,
      { activa: false },
      undefined,
      regla.version,
    );
    await request.dispose();
  };

  const obra = await pedir('post', '/projects', {
    code: `SOD-${marca}`,
    name: `Obra ${marca}`,
    contractAmount: 100_000,
  });
  const proveedor = await pedir('post', '/contacts', {
    kind: 'proveedor',
    legalName: `Suministros ${marca} SL`,
    iban: 'ES7921000813610123456789',
  });
  let facturaRemesa = '';
  for (const n of [1, 2, 3, 4]) {
    const pedido = await pedir('post', '/purchase-orders', {
      projectId: obra.id,
      contactId: proveedor.id,
      orderDate: '2026-11-01',
      description: 'Material',
      amount: 1000,
    });
    const albaran = await pedir('post', '/delivery-notes', {
      contactId: proveedor.id,
      orderId: pedido.id,
      noteNumber: `ALB-${marca}-${n}`,
      noteDate: '2026-11-02',
      amount: 1000,
    });
    await pedir('post', `/delivery-notes/${albaran.id}/validar`);
    const factura = await pedir(
      'post',
      '/invoices',
      {
        kind: 'compra',
        contactId: proveedor.id,
        invoiceNumber: `SOD-${marca}-${n}`,
        issueDate: '2026-11-02',
        dueDate: '2026-12-02',
        deliveryNoteIds: [albaran.id],
        lines: [
          {
            description: 'Material',
            baseAmount: 1000,
            vatPct: 21,
            projectId: obra.id,
          },
        ],
      },
      creador,
    );
    const solicitud = await pedir(
      'post',
      '/aprobaciones/solicitudes',
      { operacion: 'factura_compra', entidadId: factura.id },
      creador,
    );
    await pedir(
      'post',
      `/aprobaciones/solicitudes/${solicitud.id}/aprobar`,
      {},
    );
    await pedir('post', `/invoices/${factura.id}/aprobar`);
    facturaRemesa = factura.id;
  }

  // La cuarta factura se paga por remesa SEPA, ya con el fichero generado.
  const cuenta = await pedir('post', '/treasury/cuentas', {
    name: `Banco ${marca}`,
    iban: 'ES9121000418450200051332',
    bic: 'CAIXESBBXXX',
  });
  const vencimiento = (await pedir('get', '/treasury/milestones')).find(
    (m: { invoiceId: string }) => m.invoiceId === facturaRemesa,
  );
  const creada = await pedir('post', '/tesoreria/remesas', {
    bankAccountId: cuenta.id,
    tipo: 'transferencia',
    fechaEjecucion: new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10),
    vencimientoIds: [vencimiento.id],
  });
  remesa = creada.numero;
  await pedir(
    'post',
    `/tesoreria/remesas/${creada.id}/generar`,
    undefined,
    undefined,
    creada.version,
  );
});

test.afterAll(async () => {
  await restaurar?.();
});

async function entrar(page: Page, ruta: string) {
  page.setDefaultTimeout(20_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens: admin, origen },
  );
  await page.goto(ruta);
}

/** Pagos enviados a `ruta`, en orden. */
function espiar(page: Page, ruta: RegExp) {
  const envios: Request[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && ruta.test(r.url())) envios.push(r);
  });
  return envios;
}

/** 422 sin justificación y éxito con ella, cada envío con su propia clave. */
async function comprobar(envios: Request[], estado: number) {
  await expect.poll(() => envios.length).toBe(2);
  const [primero, segundo] = envios as [Request, Request];
  expect((await primero.response())?.status()).toBe(422);
  expect((await segundo.response())?.status()).toBe(estado);
  expect(segundo.postDataJSON()).toMatchObject({ justificacionSod: motivo });
  const claves = envios.map((r) => r.headers()['idempotency-key']);
  expect(claves[0]).toBeTruthy();
  expect(claves[1]).toBeTruthy();
  expect(claves[1]).not.toBe(claves[0]);
}

async function justificar(page: Page) {
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText('Justifica este pago');
  const pagar = dialogo.getByRole('button', { name: 'Pagar', exact: true });
  await expect(pagar).toBeDisabled();
  await dialogo.getByLabel('Motivo').fill(motivo);
  await pagar.click();
  await expect(dialogo).not.toBeVisible();
}

test('facturas: pagar pide la justificación y la envía', async ({ page }) => {
  const envios = espiar(page, /\/invoices\/[^/]+\/pagar$/);
  await entrar(page, '/facturas');
  await page
    .getByPlaceholder(/Buscar/)
    .last()
    .fill(`SOD-${marca}-1`);
  await page
    .getByRole('row')
    .filter({ hasText: `SOD-${marca}-1` })
    .getByRole('button', { name: 'Pagar', exact: true })
    .click();
  await justificar(page);
  await expect(page.getByText('Factura liquidada')).toBeVisible();
  await comprobar(envios, 201);
});

test('tesorería: liquidar un vencimiento pide la justificación y la envía', async ({
  page,
}) => {
  const envios = espiar(page, /\/treasury\/milestones\/[^/]+\/pagar$/);
  await entrar(page, '/tesoreria');
  await page
    .getByRole('row')
    .filter({ hasText: `SOD-${marca}-2` })
    .getByRole('button', { name: 'Liquidar', exact: true })
    .click();
  await justificar(page);
  await expect(page.getByText('Vencimiento liquidado')).toBeVisible();
  await comprobar(envios, 204);
});

test('tesorería: el pago parcial pide la justificación y conserva If-Match', async ({
  page,
}) => {
  const envios = espiar(page, /\/treasury\/milestones\/[^/]+\/liquidaciones$/);
  await entrar(page, '/tesoreria');
  await page
    .getByRole('row')
    .filter({ hasText: `SOD-${marca}-3` })
    .getByRole('button', { name: 'Pagos', exact: true })
    .click();
  const dialogo = page.getByRole('dialog');
  await dialogo.getByLabel(/^Importe/).fill('100');
  const registrar = dialogo.getByRole('button', { name: 'Registrar pago' });
  await registrar.click();
  await dialogo.getByLabel(/^Justificación/).fill(motivo);
  await registrar.click();
  await expect(page.getByText(/Registrado\. Pendiente/)).toBeVisible();
  await expect(dialogo.getByLabel(/^Justificación/)).not.toBeVisible();
  await comprobar(envios, 201);
  const versiones = envios.map((r) => r.headers()['if-match']);
  expect(versiones[0]).toBeTruthy();
  expect(versiones[1]).toBe(versiones[0]);
});

test('remesas: remitir pide la justificación y conserva If-Match', async ({
  page,
}) => {
  const envios = espiar(page, /\/tesoreria\/remesas\/[^/]+\/remitir$/);
  await entrar(page, '/tesoreria/remesas');
  const tarjeta = page
    .locator('div.rounded-xl')
    .filter({ has: page.getByRole('button', { name: remesa }) });
  await tarjeta.getByRole('button', { name: 'Marcar remitida' }).click();
  await justificar(page);
  await expect(page.getByText(/Remesa remitida/)).toBeVisible();
  await comprobar(envios, 200);
  const versiones = envios.map((r) => r.headers()['if-match']);
  expect(versiones[0]).toBeTruthy();
  expect(versiones[1]).toBe(versiones[0]);
});
