import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { AuthTokensDto } from '@erp/shared';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
const referencia = `ACT59-${clave}`;
let admin: AuthTokensDto,
  gerente: AuthTokensDto,
  lector: AuthTokensDto,
  jefe: AuthTokensDto;
let obraId: string;
let facturaId: string;
let ejercicio: string;

test.beforeAll(async ({ request, browserName }) => {
  // Las firmas se conservan entre los dos motores.
  ejercicio = browserName === 'firefox' ? '2025' : '2026';
  const login = async (
    email: string,
    password: string,
  ): Promise<AuthTokensDto> => {
    const r = await request.post(`${api}/auth/login`, {
      data: { email, password },
    });
    expect(r.status()).toBe(200);
    return r.json();
  };
  const email = process.env.E2E_EMAIL ?? 'test@dintel.es',
    password = process.env.E2E_PASSWORD ?? 'Test1234!';
  if (process.env.E2E_SESSION_API === '1') {
    const r = await request.post(`${api}/auth/register`, {
      data: { email, password, fullName: 'Prueba activos' },
    });
    expect([201, 403]).toContain(r.status());
  }
  admin = await login(email, password);
  const headers = { Authorization: `Bearer ${admin.accessToken}` };
  const post = async (ruta: string, data: object) => {
    const r = await request.post(`${api}${ruta}`, { headers, data });
    expect(r.ok(), r.ok() ? '' : await r.text()).toBe(true);
    return r.json();
  };
  const contrasena = `Sintetica-${randomUUID()}-1!`;
  const usuario = async (role: string) => {
    const email = `${role}-${clave}@prueba.invalid`;
    await post('/users', {
      email,
      password: contrasena,
      role,
      fullName: `Prueba ${role}`,
    });
    return login(email, contrasena);
  };
  gerente = await usuario('gerente');
  lector = await usuario('lector');
  jefe = await usuario('obra');
  obraId = (
    await post('/projects', {
      code: `OB59-${clave}`,
      name: 'Obra sintética activos',
    })
  ).id;
  const contactId = (
    await post('/contacts', {
      kind: 'cliente',
      legalName: `Cliente sintético ${clave}`,
    })
  ).id;
  facturaId = (
    await post('/invoices', {
      kind: 'venta',
      contactId,
      invoiceNumber: `FV59-${clave}`,
      issueDate: `${ejercicio}-03-01`,
      dueDate: `${ejercicio}-04-01`,
      retentionPct: 5,
      retentionReleaseDate: '2027-06-30',
      lines: [
        {
          description: 'Certificación sintética',
          baseAmount: 1000,
          vatPct: 21,
          projectId: obraId,
        },
      ],
    })
  ).id;
  await post(`/invoices/${facturaId}/aprobar`, {});
  await post('/contabilidad/interfaz/contabilizar', {});
});
async function entrar(page: Page, tokens: AuthTokensDto) {
  page.setDefaultTimeout(20_000);
  await page.addInitScript(
    ({ tokens, origen }) => {
      if (location.origin !== origen) return;
      localStorage.setItem('erp.accessToken', tokens.accessToken);
      localStorage.setItem('erp.refreshToken', tokens.refreshToken);
      localStorage.setItem('erp.user', JSON.stringify(tokens.user));
    },
    { tokens, origen },
  );
  await page.goto('/calidad-activos');
  await expect(
    page.getByRole('heading', { name: 'Calidad de activos', exact: true }),
  ).toBeVisible({ timeout: 60000 });
}
const dialogo = (page: Page) => page.getByRole('dialog');
const fila = (page: Page) =>
  page.getByRole('row').filter({ hasText: referencia }).first();

test('propone con validación y bloquea la aprobación propia', async ({
  page,
}) => {
  await entrar(page, admin);
  await page.getByRole('button', { name: 'Proponer deterioro' }).click();
  const d = dialogo(page);
  await expect(d.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  await d.getByLabel('Referencia', { exact: true }).fill(referencia);
  await d.getByRole('combobox', { name: 'Obra' }).selectOption(obraId);
  await d.getByLabel('Valor contable (céntimos)').fill('90000');
  await d.getByLabel('Valor recuperable (céntimos)').fill('50000');
  await d.getByLabel('Fecha', { exact: true }).fill(`${ejercicio}-07-01`);
  await d
    .getByLabel('Motivo', { exact: true })
    .fill('Existencias sintéticas deterioradas');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  await expect(fila(page)).toContainText('propuesto');
  await expect(fila(page)).toContainText('Otra persona debe decidir');
  await expect(
    fila(page).getByRole('button', { name: 'Aprobar', exact: true }),
  ).toHaveCount(0);
});
test('otra persona aprueba y revierte con la versión leída', async ({
  page,
}) => {
  await entrar(page, gerente);
  await fila(page)
    .getByRole('button', { name: 'Aprobar', exact: true })
    .click();
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(fila(page)).toContainText('aprobado');
  await fila(page).getByRole('button', { name: 'Revertir' }).click();
  const d = dialogo(page);
  await d.getByLabel('Deterioro a revertir (céntimos)').fill('40000');
  await d.getByLabel('Fecha', { exact: true }).fill(`${ejercicio}-09-01`);
  await d.getByLabel('Motivo').fill('Recuperación sintética total');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(fila(page)).toContainText('revertido');
});
test('registra dudoso cobro y una gestión con próxima acción', async ({
  page,
}) => {
  await entrar(page, admin);
  await page.getByRole('button', { name: 'Proponer deterioro' }).click();
  const d = dialogo(page);
  await d.getByLabel('Referencia', { exact: true }).fill(`${referencia}-C`);
  await d
    .getByRole('combobox', { name: 'Tipo de activo' })
    .selectOption('credito');
  await d
    .getByRole('combobox', { name: 'Factura de cliente' })
    .selectOption(facturaId);
  await d.getByLabel('Valor recuperable (céntimos)').fill('16000');
  await d.getByLabel('Fecha', { exact: true }).fill(`${ejercicio}-09-01`);
  await d.getByLabel('Motivo').fill('Impago sintético documentado');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(d).not.toBeVisible();
  const tarjeta = page
    .getByRole('region', { name: 'Dudoso cobro y gestiones' })
    .getByRole('article')
    .filter({ hasText: `${referencia}-C` });
  await tarjeta.getByRole('button', { name: 'Registrar gestión' }).click();
  await d
    .getByLabel('Resultado', { exact: true })
    .fill('Acuerdo de pago solicitado');
  await d.getByLabel('Próxima acción').fill('Confirmar el acuerdo');
  await d.getByLabel('Próxima fecha').fill('2027-01-15');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(tarjeta).toContainText('Confirmar el acuerdo');
});
test('modifica y elimina la previsión manual de retenciones', async ({
  page,
}) => {
  await entrar(page, admin);
  const tarjeta = page
    .getByRole('region', { name: 'Retenciones y previsión de liberación' })
    .getByRole('article')
    .filter({ hasText: `FV59-${clave}` });
  await tarjeta.getByRole('button', { name: 'Cambiar previsión' }).click();
  let d = dialogo(page);
  await d.getByLabel('Liberación prevista').fill('2027-08-31');
  await d.getByLabel('Motivo').fill('Acuerdo sintético de liberación');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(tarjeta).toContainText('2027-08-31 (manual)');
  await tarjeta.getByRole('button', { name: 'Cambiar previsión' }).click();
  d = dialogo(page);
  await d.getByLabel('Liberación prevista').fill('');
  await d.getByLabel('Motivo').fill('Recuperar la previsión contractual');
  await d.getByRole('button', { name: 'Confirmar' }).click();
  await expect(tarjeta).not.toContainText('(manual)');
});
test('revisión trimestral bloquea abiertos y permite firmar tras rechazarlos', async ({
  page,
}) => {
  await entrar(page, gerente);
  await page.getByLabel('Trimestre', { exact: true }).fill(`${ejercicio}-T3`);
  const revision = page.getByRole('region', { name: 'Revisión trimestral' });
  await expect(revision).toContainText(`${referencia}-C`);
  await expect(
    revision.getByRole('button', { name: 'Firmar revisión' }),
  ).toBeDisabled();
  const credito = page.getByRole('row').filter({ hasText: `${referencia}-C` });
  await credito.getByRole('button', { name: 'Rechazar' }).click();
  await dialogo(page)
    .getByLabel('Motivo')
    .fill('Expediente sintético sin aprobar');
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await revision.getByRole('button', { name: 'Firmar revisión' }).click();
  await dialogo(page)
    .getByLabel('Notas de revisión')
    .fill('Revisión sintética completada');
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(revision).toContainText('Firmada el');
});
test('lector no tiene controles de escritura', async ({ page }) => {
  await entrar(page, lector);
  await expect(
    page.getByRole('region', { name: 'Expedientes de deterioro' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: /Proponer deterioro|Registrar gestión|Cambiar previsión|Firmar revisión|Revertir/,
    }),
  ).toHaveCount(0);
});
test('obra solo consulta retenciones', async ({ page }) => {
  await entrar(page, jefe);
  await expect(
    page.getByRole('region', { name: 'Retenciones y previsión de liberación' }),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Expedientes de deterioro' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Revisión trimestral' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Cambiar previsión' }),
  ).toHaveCount(0);
});
