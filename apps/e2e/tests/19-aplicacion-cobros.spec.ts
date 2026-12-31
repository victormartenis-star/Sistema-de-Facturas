import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  addDays,
  hoyMadrid,
  type AuthTokensDto,
  type CobroRecibidoDto,
  type FacturaB2bDto,
} from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });

/** DNI válido y único por ejecución (los contactos son únicos por NIF). */
function dni(): string {
  const n =
    Number.parseInt(randomUUID().replaceAll('-', '').slice(0, 7), 16) % 1e8;
  return `${String(n).padStart(8, '0')}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
}

test('propone, aplica, revierte y anula cobros de cliente sobre facturas de obra', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const apiUrl = process.env.API_URL ?? 'http://localhost:3001';
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es';
  const password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const alta = await request.post(`${apiUrl}/auth/register`, {
      data: { email, password, fullName: 'Pruebas de Cobros' },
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
  const cabeceras = {
    Authorization: `Bearer ${tokens.accessToken}`,
  };
  async function crear<T>(ruta: string, data: object): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      data,
      headers: { ...cabeceras, 'Idempotency-Key': randomUUID() },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
  }
  async function versionado<T>(ruta: string, version: number): Promise<T> {
    const res = await request.post(`${apiUrl}${ruta}`, {
      headers: {
        ...cabeceras,
        'If-Match': String(version),
        'Idempotency-Key': randomUUID(),
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  }
  const cobros = async () =>
    (await (
      await request.get(`${apiUrl}/aplicacion-cobros`, { headers: cabeceras })
    ).json()) as CobroRecibidoDto[];

  const id = randomUUID().slice(0, 5).toUpperCase();
  const obra = await crear<{ id: string }>('/projects', {
    code: `CA-${id}`,
    name: `Obra cobros ${id}`,
  });
  const cliente = await crear<{ id: string; legalName: string }>('/contacts', {
    kind: 'cliente',
    legalName: `Promotora cobros ${id}`,
    taxId: dni(),
  });
  const cuenta = await crear<{ id: string; name: string }>(
    '/treasury/cuentas',
    {
      name: `Banco cobros ${id}`,
    },
  );
  const serie = await crear<{ id: string }>('/facturacion-b2b/series', {
    codigo: `C${id}`,
    nombre: `Serie cobros ${id}`,
    prefijo: `C${id}`,
  });
  // Dos facturas emitidas: 100 € y 250 € más 21 % (121,00 y 302,50 €).
  const emitir = async (precio: string, dias: number) => {
    const b = await crear<FacturaB2bDto>('/facturacion-b2b/facturas', {
      serieId: serie.id,
      contactId: cliente.id,
      fechaEmision: hoyMadrid(),
      fechaVencimiento: addDays(hoyMadrid(), dias),
      lineas: [
        {
          descripcion: 'Certificación',
          cantidadMilesimas: '1000',
          precioDiezmilesimas: precio,
          tipoIvaBp: 2100,
          projectId: obra.id,
        },
      ],
    });
    return versionado<FacturaB2bDto>(
      `/facturacion-b2b/facturas/${b.id}/emitir`,
      b.version,
    );
  };
  const f1 = await emitir('1000000', 30);
  await emitir('2500000', 10);

  // Propuesta citando F1 (primero F1 completa, después F2) y edición de F1.
  await page.goto('/aplicacion-cobros');
  const alta = page.getByRole('region', { name: 'Registrar cobro' });
  await alta
    .getByLabel('Cliente del cobro')
    .selectOption({ label: cliente.legalName });
  await alta.getByLabel('Cuenta bancaria').selectOption({ label: cuenta.name });
  await alta.getByLabel('Importe del cobro (€)').fill('400,00');
  await alta.getByLabel('Referencia del cobro').fill(`TRF ${id}`);
  await alta.getByLabel('Facturas citadas').fill(f1.numero!);
  await alta.getByRole('button', { name: 'Proponer reparto' }).click();
  const importeF1 = alta.getByLabel(`Importe de ${f1.numero}`);
  await expect(importeF1).toHaveValue('121,00');
  await expect(alta.getByRole('row')).toHaveCount(3);
  await importeF1.fill('120,00');
  await alta.getByLabel(`Diferencia de ${f1.numero}`).fill('1,00');
  await expect(alta.getByLabel('Totales del cobro')).toContainText(
    /Remanente 1(,00)?\s€/,
  );
  await alta.getByRole('button', { name: 'Registrar cobro' }).click();
  await expect
    .poll(async () =>
      (await cobros()).some((c) => c.referencia === `TRF ${id}`),
    )
    .toBe(true);
  const borrador = (await cobros()).find((c) => c.referencia === `TRF ${id}`)!;
  expect(borrador).toMatchObject({
    estado: 'borrador',
    importeCentimos: '40000',
    aplicadoCentimos: '39900',
    diferenciaCentimos: '100',
    remanenteCentimos: '100',
  });

  // Aplicar y revertir desde la lista.
  const lista = page.getByRole('region', { name: 'Cobros recibidos' });
  const fila = lista.locator(`tr[data-cobro-id="${borrador.id}"]`);
  await fila.getByRole('button', { name: 'Aplicar' }).click();
  await expect(
    fila.getByRole('cell', { name: 'aplicado', exact: true }),
  ).toBeVisible();
  await expect(fila.getByRole('button', { name: 'Anular' })).toHaveCount(0);
  const aplicado = (await cobros()).find((c) => c.id === borrador.id)!;
  expect(aplicado.anticipoId).toBeTruthy();
  expect(aplicado.asignaciones.map((a) => a.pendienteCentimos)).toEqual([
    '0',
    '2350',
  ]);
  await lista.getByLabel('Motivo de reversión').fill('Transferencia devuelta');
  await fila.getByRole('button', { name: 'Revertir' }).click();
  await expect(
    fila.getByRole('cell', { name: 'revertido', exact: true }),
  ).toBeVisible();
  const revertido = (await cobros()).find((c) => c.id === borrador.id)!;
  expect(revertido.motivoReversion).toBe('Transferencia devuelta');
  expect(revertido.asignaciones.map((a) => a.pendienteCentimos)).toEqual([
    '12100',
    '30250',
  ]);

  // Un borrador se anula sin efectos contables.
  const otro = await crear<CobroRecibidoDto>('/aplicacion-cobros', {
    contactId: cliente.id,
    bankAccountId: cuenta.id,
    fecha: hoyMadrid(),
    importeCentimos: '5000',
  });
  await page.reload();
  const filaOtro = lista.locator(`tr[data-cobro-id="${otro.id}"]`);
  await filaOtro.getByRole('button', { name: 'Anular' }).click();
  await expect(
    filaOtro.getByRole('cell', { name: 'anulado', exact: true }),
  ).toBeVisible();
  await expect(filaOtro.getByRole('button')).toHaveCount(0);
});
