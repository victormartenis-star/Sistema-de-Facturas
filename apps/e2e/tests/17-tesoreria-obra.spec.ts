import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  hoyMadrid,
  type AuthTokensDto,
  type RemesaObraDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

const IBAN_EMPRESA = 'ES9121000418450200051332';
const IBAN_PROVEEDOR = 'ES7921000813610123456789';

/** Extracto Norma 43 de la cuenta 2100-0418-0200051332 (80 posiciones). */
function norma43(movimientos: { importe: bigint; concepto: string }[]) {
  const aammdd = (iso: string) => iso.slice(2).replaceAll('-', '');
  const imp = (c: bigint) => (c < 0n ? -c : c).toString().padStart(14, '0');
  const dh = (c: bigint) => (c < 0n ? '1' : '2');
  const hoy = hoyMadrid();
  const id = '210004180200051332';
  const inicial = 90_000_000n;
  const lineas = [
    `11${id}${aammdd(addDays(hoy, -1))}${aammdd(hoy)}2${imp(inicial)}9783${'DINTEL'.padEnd(26)}   `,
  ];
  let debe = 0n;
  let haber = 0n;
  let nd = 0;
  let nh = 0;
  movimientos.forEach((m, i) => {
    if (m.importe < 0n) {
      debe -= m.importe;
      nd++;
    } else {
      haber += m.importe;
      nh++;
    }
    lineas.push(
      `22    0418${aammdd(hoy)}${aammdd(hoy)}99001${dh(m.importe)}${imp(m.importe)}${String(i + 1).padStart(10, '0')}${''.padEnd(28)}`,
    );
    lineas.push(`2301${m.concepto.padEnd(38).slice(0, 38)}${''.padEnd(38)}`);
  });
  const final = inicial + haber - debe;
  lineas.push(
    `33${id}${String(nd).padStart(5, '0')}${imp(debe)}${String(nh).padStart(5, '0')}${imp(haber)}${dh(final)}${imp(final)}978    `,
  );
  lineas.push(`88${'9'.repeat(18)}${String(lineas.length).padStart(6, '0')}`);
  return lineas.map((l) => l.padEnd(80)).join('\r\n');
}

test('prevé la tesorería de la obra, emite su remesa pain.001 y concilia Norma 43', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Tesorería' },
    });
    expect([201, 403]).toContain(alta.status());
  }
  const login = await request.post(`${apiUrl}/auth/login`, {
    data: { email, password },
  });
  expect(login.status()).toBe(200);
  const tokens: AuthTokensDto = await login.json();
  const webOrigin = new URL(process.env.BASE_URL ?? 'http://localhost:3000')
    .origin;
  await page.addInitScript(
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

  async function llamar<T>(
    ruta: string,
    data: object | undefined,
    token = tokens.accessToken,
    cabeceras: Record<string, string> = {},
    esperado = 201,
  ): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': randomUUID(),
        ...cabeceras,
      },
    });
    expect(res.status(), await res.text()).toBe(esperado);
    return res.json();
  }
  const leer = async <T>(ruta: string): Promise<T> => {
    const res = await request.get(`${apiUrl}${ruta}`, {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(res.status()).toBe(200);
    return res.json();
  };

  const id = randomUUID().slice(0, 8);
  const hoy = hoyMadrid();
  const obra = await llamar<{ id: string }>('/projects', {
    code: `F36-${id}`,
    name: `Obra F36 ${id}`,
  });
  const proveedor = await llamar<{ id: string }>('/contacts', {
    kind: 'proveedor',
    legalName: `Estructuras ${id}`,
    iban: IBAN_PROVEEDOR,
  });
  const cliente = await llamar<{ id: string }>('/contacts', {
    kind: 'cliente',
    legalName: `Promotora ${id}`,
  });
  const cuenta = `Banco F36 ${id}`;
  await llamar('/treasury/cuentas', {
    name: cuenta,
    iban: IBAN_EMPRESA,
    bic: 'CAIXESBBXXX',
  });
  const pedido = await llamar<{ id: string; lineas: { id: string }[] }>(
    '/compras/pedidos',
    {
      projectId: obra.id,
      contactId: proveedor.id,
      fecha: addDays(hoy, -5),
      descripcion: 'Encofrado',
      lineas: [
        {
          tipo: 'servicio',
          descripcion: 'Encofrado',
          cantidad: 1,
          precioUnitario: 812.37,
        },
      ],
    },
  );
  const compra = `FC36-${id}`;
  const facturaCompra = await llamar<{ factura: { id: string } }>(
    `/compras/pedidos/${pedido.id}/factura`,
    {
      invoiceNumber: compra,
      issueDate: addDays(hoy, -4),
      lineas: [
        { lineaId: pedido.lineas[0].id, cantidad: 1, precioUnitario: 812.37 },
      ],
    },
  );
  await llamar(`/invoices/${facturaCompra.factura.id}/aprobar`, undefined);
  const venta = `FV36-${id}`;
  const facturaVenta = await llamar<{ id: string }>('/invoices', {
    kind: 'venta',
    contactId: cliente.id,
    invoiceNumber: venta,
    issueDate: addDays(hoy, -4),
    dueDate: addDays(hoy, 2),
    lines: [
      {
        description: 'Certificación 1',
        baseAmount: 2500.5,
        vatPct: 21,
        projectId: obra.id,
      },
    ],
  });
  await llamar(`/invoices/${facturaVenta.id}/aprobar`, undefined);
  const vencimientos = await leer<
    { invoiceId: string; kind: string; pendingAmount: number }[]
  >('/treasury/milestones?status=previsto');
  const cobro = vencimientos.find(
    (v) => v.invoiceId === facturaVenta.id && v.kind === 'ordinario',
  )!;

  // Previsión semanal de la obra.
  await page.goto('/tesoreria/obra');
  await page.getByLabel('Obra', { exact: true }).selectOption(obra.id);
  const prevision = page.getByRole('region', {
    name: 'Previsión de tesorería',
  });
  await expect(prevision.getByText('Neto del horizonte')).toBeVisible();
  await expect(prevision.locator('tbody tr')).toHaveCount(4);

  // Remesa: la prepara este usuario y la segregación impide que la apruebe.
  const remesas = page.getByRole('region', { name: 'Remesas SEPA de la obra' });
  await remesas.getByLabel('Cuenta ordenante').selectOption({ label: cuenta });
  await remesas.getByLabel(new RegExp(compra)).check();
  await remesas.getByRole('button', { name: 'Preparar remesa' }).click();
  await expect(
    remesas.getByText('La preparaste tú: debe aprobarla otra persona.'),
  ).toBeVisible();
  await expect(remesas.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
  const [remesa] = await leer<RemesaObraDto[]>(
    `/tesoreria/obras/${obra.id}/remesas`,
  );

  const correo = `gerente-${id}@prueba.invalid`;
  await llamar('/users', {
    email: correo,
    password: 'Test1234!',
    fullName: 'Gerente F36',
    role: 'gerente',
  });
  const gerente = (await (
    await request.post(`${apiUrl}/auth/login`, {
      data: { email: correo, password: 'Test1234!' },
    })
  ).json()) as AuthTokensDto;
  await llamar(
    `/tesoreria/remesas-obra/${remesa.id}/aprobar`,
    undefined,
    gerente.accessToken,
    { 'If-Match': `"${remesa.version}"` },
    200,
  );

  await page.reload();
  await page.getByLabel('Obra', { exact: true }).selectOption(obra.id);
  await remesas.getByRole('button', { name: 'Emitir pain.001' }).click();
  await expect(
    remesas.getByRole('button', { name: 'Descargar XML' }),
  ).toBeVisible();
  const emitida = await leer<RemesaObraDto>(
    `/tesoreria/remesas-obra/${remesa.id}`,
  );
  expect(emitida.estado).toBe('generada');
  await llamar(
    `/tesoreria/remesas/${remesa.id}/remitir`,
    { fecha: hoy },
    tokens.accessToken,
    { 'If-Match': `"${emitida.version}"` },
    200,
  );

  // Norma 43: remesa y cobro cuadran; un cargo sin documento queda pendiente.
  const contenido = norma43([
    {
      importe: -BigInt(emitida.totalCentimos),
      concepto: `TRANSF ${remesa.numero}`,
    },
    {
      importe: BigInt(Math.round(cobro.pendingAmount * 100)),
      concepto: `COBRO ${venta}`,
    },
    { importe: -98_765n, concepto: `COMISION ${id}` },
  ]);
  const n43 = page.getByRole('region', { name: 'Conciliación Norma 43' });
  await n43.getByLabel('Cuenta del extracto').selectOption({ label: cuenta });
  await n43.getByLabel('Fichero Norma 43').setInputFiles({
    name: `extracto-${id}.n43`,
    mimeType: 'text/plain',
    buffer: Buffer.from(contenido),
  });
  await n43.getByRole('button', { name: 'Importar extracto' }).click();
  await expect(n43.getByText(/Debe .*\(2\) · Haber .*\(1\)/)).toBeVisible();
  await n43
    .getByRole('button', { name: 'Conciliar con remesas y vencimientos' })
    .click();
  await expect(n43.getByRole('status')).toContainText(
    'Aplicadas: 2 · Pendientes de revisión: 1',
  );
  await expect(n43.getByText('Cuadra al céntimo · remesa')).toBeVisible();
  await expect(n43.getByText('Cuadra al céntimo · vencimiento')).toBeVisible();
  await expect(n43.getByText('Sin candidato')).toBeVisible();
});
