import { expect, test } from '@playwright/test';
import type {
  CertSubcontrataDto,
  ContratoSubcontrataResumenDto,
  RetencionGarantiaDto,
} from '@erp/shared';

test('conserva el borrador y muestra el motivo si se agotan las unidades autorizadas', async ({
  page,
}) => {
  const contrato = {
    id: '39a0107b-a303-4e16-bd5e-ff31aa010001',
    numeroContrato: 'F31-E2E',
    proveedorId: '39a0107b-a303-4e16-bd5e-ff31aa010002',
    proveedorNombre: 'Subcontrata de prueba',
    proyectoId: '39a0107b-a303-4e16-bd5e-ff31aa010003',
    proyectoCodigo: 'OBRA-F31',
    proyectoNombre: 'Obra de prueba',
    status: 'activo',
    importeTotal: 1000,
    importeEjecutado: 0,
    pctEjecutado: 0,
    retencionGarantiaPct: 5,
    retencionPendiente: 0,
    certificacionesVigentes: 0,
    hayBorrador: true,
  } satisfies ContratoSubcontrataResumenDto;
  const fecha = '2026-10-28';
  const cert = {
    id: '39a0107b-a303-4e16-bd5e-ff31aa010004',
    contratoId: contrato.id,
    medida: true,
    version: 3,
    numero: 1,
    fecha,
    periodoDesde: '2026-10-01',
    periodoHasta: fecha,
    importeOrigen: 50,
    importeAnterior: 0,
    importePeriodo: 50,
    retencionPct: 5,
    retencionImporte: 2.5,
    importeLiquido: 47.5,
    status: 'borrador',
    aprobadaAt: null,
    fechaPago: null,
    anuladaAt: null,
    motivoAnulacion: null,
    notas: null,
    facturaCompra: null,
    createdAt: fecha,
    updatedAt: fecha,
  } satisfies CertSubcontrataDto;
  const garantia = {
    contratoId: contrato.id,
    retenido: 0,
    devuelto: 0,
    pendiente: 0,
    devoluciones: [],
  } satisfies RetencionGarantiaDto;
  const detalle = 'Las unidades aprobadas del cambio ya se han consumido';
  const base = `**/subcontratas/contratos/${contrato.id}`;
  const aprobacion = `**/subcontratas/certificaciones/${cert.id}/aprobar`;
  await page.route('**/subcontratas/contratos', (route) =>
    route.fulfill({ json: [contrato] }),
  );
  await page.route(`${base}/certificaciones`, (route) =>
    route.fulfill({ json: [cert] }),
  );
  await page.route(`${base}/retenciones`, (route) =>
    route.fulfill({ json: garantia }),
  );
  await page.route(`${base}/acopios`, (route) => route.fulfill({ json: [] }));
  await page.route(aprobacion, (route) =>
    route.fulfill({
      status: 422,
      contentType: 'application/problem+json',
      body: JSON.stringify({
        status: 422,
        errorCode: 'SUB_MEASUREMENT_EXCESS',
        detail: detalle,
      }),
    }),
  );

  await page.goto('/subcontratas');
  await page
    .getByRole('row')
    .filter({ hasText: contrato.numeroContrato })
    .click();
  const boton = page.getByRole('button', { name: 'Aprobar', exact: true });
  const [respuesta] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/certificaciones/${cert.id}/aprobar`),
    ),
    boton.click(),
  ]);

  expect(respuesta.status()).toBe(422);
  expect(respuesta.request().headers()['if-match']).toBe('"3"');
  await expect(page.getByText(detalle, { exact: false })).toBeVisible();
  await expect(page.getByText('Borrador', { exact: true })).toBeVisible();
  await expect(boton).toBeEnabled();
});
