import { expect, test } from '@playwright/test';
import type { AbcRunDto, ConciliacionCoPaDto, CuboCoPaDto } from '@erp/shared';

test('consulta márgenes y opera un reparto ABC con versión e idempotencia', async ({
  page,
}) => {
  const obra = '20900000-0000-4000-8000-000000000001';
  const id = '20900000-0000-4000-8000-000000000002';
  const origen = '20900000-0000-4000-8000-000000000003';
  const periodo = '2026-10';
  const cero = { ingresos: '0', costes: '0', margen: '0' };
  const cubo: CuboCoPaDto = {
    companyId: obra,
    periodo,
    por: ['obra'],
    unidad: 'centimos',
    filas: [
      {
        dimensiones: { obra },
        previsto: { ...cero, margen: '9007199254740993' },
        curso: { ...cero, wip: '10000' },
        realizado: cero,
        caja: cero,
      },
    ],
  };
  let reparto: AbcRunDto = {
    id,
    companyId: obra,
    sourceLineId: origen,
    period: periodo,
    status: 'simulado',
    version: 1,
    sourceCents: '101',
    input: { periodo, sourceLineId: origen, drivers: [] },
    result: [
      {
        driver: 'COSTE_DIRECTO',
        tipo: 'obra',
        id: obra,
        importeCentimos: '101',
      },
    ],
    journalEntryId: null,
    reversalEntryId: null,
    createdBy: obra,
    createdAt: '',
    updatedAt: '',
  };
  const conciliacion: ConciliacionCoPaDto = {
    id,
    companyId: obra,
    period: periodo,
    createdAt: '',
    createdBy: obra,
    result: {
      unidad: 'centimos',
      analitico: { ingresos: '20000', costes: '8000' },
      cuadra: true,
      wipInicial: '0',
      wipFinal: '10000',
      wipMayor: '10000',
      wipEnPyg: '10000',
      grupo6: '8000',
      grupo7: '30000',
      variacionWip: '10000',
      esperado: '22000',
      resultadoPyg: '22000',
      diferencias: {
        ingresos: '0',
        costes: '0',
        variacionWip: '0',
        saldoWip: '0',
        margen: '0',
      },
    },
  };
  const claves = new Set<string>();
  await page.route('**/co-pa/cubo?*', (route) => route.fulfill({ json: cubo }));
  await page.route('**/co-pa/abc/simular', (route) => {
    claves.add(route.request().headers()['idempotency-key'] ?? '');
    expect(route.request().postDataJSON()).toEqual({
      periodo,
      sourceLineId: origen,
      drivers: [
        {
          driver: 'COSTE_DIRECTO',
          puntosBase: 10000,
          bases: [{ tipo: 'obra', id: obra, base: '2.5' }],
        },
      ],
    });
    return route.fulfill({ status: 201, json: reparto });
  });
  await page.route(`**/co-pa/abc/${id}`, (route) =>
    route.fulfill({ json: reparto }),
  );
  await page.route(`**/co-pa/abc/${id}/contabilizar`, (route) => {
    expect(route.request().headers()['if-match']).toBe('"1"');
    claves.add(route.request().headers()['idempotency-key'] ?? '');
    reparto = {
      ...reparto,
      status: 'contabilizado',
      version: 2,
      journalEntryId: origen,
    };
    return route.fulfill({ status: 201, json: reparto });
  });
  await page.route(`**/co-pa/abc/${id}/revertir`, (route) => {
    expect(route.request().headers()['if-match']).toBe('"2"');
    claves.add(route.request().headers()['idempotency-key'] ?? '');
    expect(route.request().postDataJSON()).toEqual({
      motivo: 'Revisión del cálculo',
    });
    reparto = {
      ...reparto,
      status: 'revertido',
      version: 3,
      reversalEntryId: obra,
    };
    return route.fulfill({ status: 201, json: reparto });
  });
  await page.route('**/co-pa/conciliaciones', (route) => {
    claves.add(route.request().headers()['idempotency-key'] ?? '');
    expect(route.request().postDataJSON()).toEqual({ periodo });
    return route.fulfill({ status: 201, json: conciliacion });
  });

  await page.goto('/co-pa');
  await page.getByLabel('Período', { exact: true }).fill(periodo);
  await expect(
    page.getByText('90.071.992.547.409,93 €', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Línea contable de origen').fill(origen);
  await page.getByLabel('Destino', { exact: true }).fill(obra);
  await page.getByLabel('Base positiva').fill('2,5');
  await page.getByRole('button', { name: 'Simular reparto' }).click();
  await expect(page.getByText('Simulado · 1,01 €')).toBeVisible();
  await page.getByRole('button', { name: 'Contabilizar reparto' }).click();
  await expect(page.getByText('Contabilizado · 1,01 €')).toBeVisible();
  await page.getByLabel('Motivo de reversión').fill('Revisión del cálculo');
  await page.getByRole('button', { name: 'Revertir reparto' }).click();
  await expect(page.getByText('Revertido · 1,01 €')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar conciliación' }).click();
  await expect(page.getByText('Conciliación sin diferencias')).toBeVisible();
  expect(claves.size).toBe(4);
  expect(claves.has('')).toBe(false);
});
