import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addDays, hoyMadrid, type AuthTokensDto } from '@erp/shared';

// Datos sintéticos (ninguno de DINTEL ni de FIX); cada motor usa los suyos.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });
const api = process.env.API_URL ?? 'http://localhost:3001';
const origen = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;
const clave = randomUUID().slice(0, 8);
const riesgo = `RG72-${clave}`;
const control = `CT72-${clave}`;
const numeroPoliza = `POL72-${clave}`;
const sistema = `Sistema sintético ${clave}`;
const hoy = hoyMadrid();
let admin: AuthTokensDto,
  gerente: AuthTokensDto,
  lector: AuthTokensDto,
  jefe: AuthTokensDto,
  obraId: string;

test.beforeAll(async ({ request }) => {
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
      data: { email, password, fullName: 'Prueba riesgos' },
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
      code: `OB72-${clave}`,
      name: 'Obra sintética seguros',
      status: 'adjudicada',
    })
  ).id;
  const r = await request.put(`${api}/users/${jefe.user.id}/acceso-obras`, {
    headers,
    data: { projectIds: [obraId] },
  });
  expect(r.status()).toBe(204);
  // Póliza con su factura contabilizada (Fase 56), por la API.
  const contactId = (
    await post('/contacts', {
      kind: 'proveedor',
      legalName: `Aseguradora sintética ${clave}`,
    })
  ).id;
  const compra = { contactId, orderDate: hoy, description: 'Prima' };
  const pedido = await post('/purchase-orders', {
    ...compra,
    projectId: obraId,
    amount: 365,
  });
  const albaran = await post('/delivery-notes', {
    contactId,
    orderId: pedido.id,
    noteNumber: `ALB-${clave}`,
    noteDate: hoy,
    amount: 365,
  });
  await post(`/delivery-notes/${albaran.id}/validar`, {});
  const factura = await post('/invoices', {
    kind: 'compra',
    contactId,
    invoiceNumber: `FS-${clave}`,
    issueDate: hoy,
    dueDate: addDays(hoy, 30),
    deliveryNoteIds: [albaran.id],
    lines: [
      {
        description: 'Prima',
        baseAmount: 365,
        vatPct: 0,
        projectId: obraId,
      },
    ],
  });
  await post(`/invoices/${factura.id}/aprobar`, {});
  await post('/contabilidad/interfaz/contabilizar', {});
  const p = await request.post(`${api}/cierre-mensual/polizas-seguro`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: {
      facturaId: factura.id,
      numero: numeroPoliza,
      descripcion: 'Responsabilidad civil',
      cuentaGasto: '6000',
      primaCentimos: '36500',
      desde: addDays(hoy, -10),
      hasta: addDays(hoy, 20),
    },
  });
  expect(p.ok(), p.ok() ? '' : await p.text()).toBe(true);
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
  await page.goto('/riesgos');
}
const cabecera = (page: Page) =>
  page.getByRole('heading', { name: 'Riesgos y seguros' });
const dialogo = (page: Page) => page.getByRole('dialog');
const region = (page: Page, name: string) =>
  page.getByRole('region', { name, exact: true });
const fila = (page: Page, tabla: string, texto: string) =>
  page
    .getByRole('table', { name: tabla, exact: true })
    .getByRole('row')
    .filter({ hasText: texto })
    .first();
const abrir = async (page: Page, tokens: AuthTokensDto) => {
  await entrar(page, tokens);
  await expect(cabecera(page)).toBeVisible({ timeout: 60_000 });
};
const pulsar = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click();
const confirmar = async (page: Page) => {
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialogo(page)).not.toBeVisible();
};
const rellenar = async (page: Page, campos: Record<string, string>) => {
  for (const [etiqueta, valor] of Object.entries(campos))
    await dialogo(page).getByLabel(etiqueta, { exact: true }).fill(valor);
};

const elegir = async (page: Page, etiqueta: string, valor: string) =>
  dialogo(page)
    .getByRole('combobox', { name: etiqueta, exact: true })
    .selectOption(valor);
const boton = (page: Page, tabla: string, texto: string, name: string) =>
  fila(page, tabla, texto).getByRole('button', { name, exact: true });
const verFicha = async (page: Page) => {
  await boton(page, 'Mapa de riesgos', riesgo, 'Ver ficha').click();
  const ficha = region(page, `Ficha ${riesgo}`);
  await expect(ficha).toBeVisible();
  return ficha;
};

test('dirección carga los riesgos del informe, sin inventar su puntuación', async ({
  page,
}) => {
  await abrir(page, gerente);
  await pulsar(page, 'Cargar los nueve del informe');
  await expect(
    dialogo(page).getByRole('button', { name: 'Confirmar' }),
  ).toBeDisabled();
  await elegir(page, 'Dueño de los riesgos', gerente.user.id);
  await elegir(page, 'Responsable de los controles', gerente.user.id);
  await confirmar(page);
  await expect
    .poll(() =>
      page
        .getByRole('table', { name: 'Mapa de riesgos' })
        .getByRole('row')
        .count(),
    )
    .toBeGreaterThanOrEqual(10);
  await expect(
    page.getByRole('table', { name: 'Mapa de riesgos' }),
  ).toContainText('Sin evaluar');
});

test('registra un riesgo de obra con su control y lo prueba otra persona', async ({
  page,
  browser,
}) => {
  await abrir(page, admin);
  await pulsar(page, 'Registrar riesgo');
  await rellenar(page, {
    Código: riesgo,
    Título: 'Riesgo sintético',
    Descripción: 'Descripción sintética',
    'Alertas asociadas (números, separados por comas)': '28, 29',
  });
  await elegir(page, 'Ámbito', 'obra');
  await elegir(page, 'Categoría', 'obra');
  await elegir(page, 'Responsable', gerente.user.id);
  // Un riesgo de obra sin obra no se puede enviar.
  await expect(
    dialogo(page).getByRole('button', { name: 'Confirmar' }),
  ).toBeDisabled();
  await elegir(page, 'Obra', obraId);
  await dialogo(page).getByLabel('Responsabilidad civil').check();
  await confirmar(page);
  await expect(fila(page, 'Mapa de riesgos', riesgo)).toContainText(
    'Sin evaluar',
  );

  const ficha = await verFicha(page);
  await ficha.getByRole('button', { name: 'Crear control' }).click();
  await rellenar(page, {
    Código: control,
    Nombre: 'Control sintético',
    'Qué se comprueba': 'Comprobación sintética',
    'Mitigación (%, hasta 90)': '95',
    Desde: addDays(hoy, -5),
  });
  await elegir(page, 'Responsable', gerente.user.id);
  await expect(
    dialogo(page).getByRole('button', { name: 'Confirmar' }),
  ).toBeDisabled();
  await rellenar(page, { 'Mitigación (%, hasta 90)': '50' });
  await confirmar(page);
  await expect(fila(page, 'Controles clave', control)).toContainText(
    'Sin probar',
  );

  // El responsable no puede probar su control.
  const contexto = await browser.newContext();
  const otra = await contexto.newPage();
  await abrir(otra, gerente);
  await expect(fila(otra, 'Controles clave', control)).toContainText(
    'Lo prueba otra persona',
  );
  await expect(boton(otra, 'Controles clave', control, 'Probar')).toHaveCount(
    0,
  );
  await contexto.close();

  await boton(page, 'Controles clave', control, 'Probar').click();
  await rellenar(page, { Evidencia: 'Evidencia sintética' });
  await confirmar(page);
  await expect(fila(page, 'Controles clave', control)).toContainText('Eficaz');
  await boton(page, 'Controles clave', control, 'Ver pruebas').click();
  await expect(
    fila(page, `Pruebas de ${control}`, 'Evidencia sintética'),
  ).toContainText(hoy);

  await ficha.getByRole('button', { name: 'Evaluar' }).click();
  await elegir(page, 'Probabilidad (1 a 5)', '4');
  await elegir(page, 'Impacto (1 a 5)', '5');
  await rellenar(page, { Justificación: 'Justificación sintética' });
  await confirmar(page);
  await expect(fila(page, 'Mapa de riesgos', riesgo)).toContainText(
    'Alto (10)',
  );
  await expect(
    region(page, 'Alertas de riesgos')
      .getByRole('listitem')
      .filter({ hasText: riesgo })
      .first(),
  ).toBeVisible();

  await ficha.getByRole('button', { name: 'Añadir acción' }).click();
  await rellenar(page, {
    Acción: 'Acción sintética',
    'Fecha límite': addDays(hoy, 5),
  });
  // Un jefe de obra también puede ser responsable.
  await elegir(page, 'Responsable', jefe.user.id);
  await confirmar(page);
  await expect(fila(page, 'Plan de acción', 'Acción sintética')).toContainText(
    'Prueba obra',
  );
  await expect(fila(page, 'Controles del riesgo', control)).toContainText(
    'Eficaz',
  );
  await boton(page, 'Plan de acción', 'Acción sintética', 'Terminar').click();
  await rellenar(page, {
    'Resultado (mínimo 10 caracteres)': 'Hecho del todo',
  });
  await confirmar(page);
  await expect(fila(page, 'Plan de acción', 'Acción sintética')).toContainText(
    'Hecha: Hecho del todo',
  );
});

test('una obra no empieza sin el seguro que exige su contrato', async ({
  page,
  request,
}) => {
  const headers = { Authorization: `Bearer ${admin.accessToken}` };
  const empezar = () =>
    request.patch(`${api}/projects/${obraId}`, {
      headers: { ...headers, 'If-Match': '"1"' },
      data: { status: 'en_curso' },
    });
  await abrir(page, admin);
  const obra = region(page, 'Seguros exigidos por obra');
  await obra.getByLabel('Obra a revisar').selectOption(obraId);
  await expect(obra.getByRole('status')).toContainText(
    'Sin seguros exigidos registrados',
  );
  await pulsar(page, 'Exigir seguro');
  await elegir(page, 'Seguro', 'responsabilidad_civil');
  await rellenar(page, {
    'Suma mínima (€)': '1.000.000,00',
    'Cláusula del contrato': 'Cláusula 7',
  });
  await confirmar(page);
  await expect(obra.getByRole('status')).toContainText('Falta cobertura');
  const bloqueo = await empezar();
  expect(bloqueo.status()).toBe(409);
  expect((await bloqueo.json()).errorCode).toBe('PROJECT_INSURANCE_MISSING');

  await boton(page, 'Pólizas', numeroPoliza, 'Añadir cobertura').click();
  await elegir(page, 'Seguro', 'responsabilidad_civil');
  // Solo su obra: una cobertura general taparía las demás pruebas.
  await elegir(page, 'Obra (vacío: todas)', obraId);
  await rellenar(page, {
    'Suma asegurada (€)': '1.000.000,00',
    'Franquicia (€)': '600,00',
  });
  await confirmar(page);
  await expect(obra.getByRole('status')).toContainText('Cubierta');
  await expect(
    fila(page, 'Seguros exigidos', 'Responsabilidad civil'),
  ).toContainText('1.000.000,00 €');
  expect((await empezar()).status()).toBe(200);

  await boton(page, 'Pólizas', numeroPoliza, 'Abrir siniestro').click();
  await rellenar(page, {
    Referencia: `SIN-${clave}`,
    'Fecha del siniestro': addDays(hoy, -1),
    'Fecha del parte': hoy,
    Descripción: 'Daños sintéticos',
    'Reclamado (€)': '10.000,00',
  });
  await confirmar(page);
  const s = fila(page, 'Siniestros', `SIN-${clave}`);
  await s.getByRole('button', { name: 'Seguimiento' }).click();
  await elegir(page, 'Estado', 'cerrado');
  await rellenar(page, { Nota: 'Pagado', 'Indemnización (€)': '9.400,00' });
  await confirmar(page);
  await expect(s).toContainText('Cerrado');
  await expect(s).toContainText(numeroPoliza);
  await expect(s).toContainText(/9\.?400,00 €/);
  await expect(s.getByRole('button')).toHaveCount(0);
});

test('jefe de obra: solo lo de su obra, y registra lo que ocurre', async ({
  page,
}) => {
  await abrir(page, jefe);
  await expect(fila(page, 'Mapa de riesgos', riesgo)).toBeVisible();
  await expect(
    page.getByRole('table', { name: 'Mapa de riesgos' }).getByRole('row'),
  ).toHaveCount(2);
  for (const n of [
    'Controles clave',
    'Pólizas y siniestros',
    'Continuidad del negocio',
    'Informe trimestral',
  ])
    await expect(region(page, n)).toHaveCount(0);
  const ficha = await verFicha(page);
  await expect(ficha.getByRole('button', { name: 'Evaluar' })).toHaveCount(0);
  const registrar = async () => {
    await ficha.getByRole('button', { name: 'Ha ocurrido' }).click();
    await rellenar(page, {
      'Impacto (€)': '12.345,67',
      'Número de alerta (opcional)': '28',
      'Qué ha pasado': 'Hecho sintético',
    });
  };
  // El servidor guarda pero la respuesta se pierde: repetir no duplica.
  const ruta = '**/materializaciones';
  const claves: (string | undefined)[] = [];
  await page.route(ruta, async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    claves.push(r.request().headers()['idempotency-key']);
    if (claves.length > 1) return r.continue();
    expect((await r.fetch()).status()).toBe(201);
    await r.abort();
  });
  await registrar();
  await dialogo(page).getByRole('button', { name: 'Confirmar' }).click();
  await expect.poll(() => claves.length).toBe(1);
  await expect(
    dialogo(page).getByRole('button', { name: 'Confirmar' }),
  ).toBeEnabled();
  await dialogo(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo(page)).not.toBeVisible();
  await registrar();
  await confirmar(page);
  await page.unroute(ruta);
  expect(claves[1]).toBe(claves[0]);
  await expect(
    page
      .getByRole('table', { name: 'Materializaciones' })
      .getByRole('row')
      .filter({ hasText: 'Hecho sintético' }),
  ).toHaveCount(1);
  await expect(
    fila(page, 'Materializaciones', 'Hecho sintético'),
  ).toContainText('12.345,67 €');
});

test('continuidad e informe trimestral inmutable', async ({ page }) => {
  await abrir(page, gerente);
  await pulsar(page, 'Registrar dependencia');
  await elegir(page, 'Tipo', 'sistema');
  await elegir(page, 'Criticidad (1 a 5)', '5');
  await elegir(page, 'Responsable', gerente.user.id);
  await rellenar(page, {
    Nombre: sistema,
    'Plan si falta': 'Plan sintético',
    'Próxima revisión': addDays(hoy, 90),
  });
  await confirmar(page);
  const d = fila(page, 'Dependencias críticas', sistema);
  await expect(d).toContainText('5 de 5');
  await d.getByRole('button', { name: 'Editar' }).click();
  await elegir(page, 'Criticidad (1 a 5)', '4');
  await confirmar(page);
  await expect(d).toContainText('4 de 5');

  await pulsar(page, 'Emitir informe');
  await rellenar(page, { 'Comentarios (opcional)': `Informe ${clave}` });
  await confirmar(page);
  await page
    .getByRole('table', { name: 'Informes de riesgos' })
    .getByRole('button', { name: 'Ver informe' })
    .first()
    .click();
  const informe = page.getByRole('region', { name: /^Informe T\d \d{4}$/ });
  await expect(informe).toContainText('Sin cambios desde que se emitió');
  await expect(informe).toContainText(`Informe ${clave}`);
  await expect(
    fila(page, 'Hechos del trimestre', 'Hecho sintético'),
  ).toContainText('12.345,67 €');
  await expect(fila(page, 'Dependencias del informe', sistema)).toBeVisible();
  await expect(fila(page, 'Riesgos del informe', riesgo)).toContainText(
    'Alto (10)',
  );
});

test('lector ve todo sin acciones', async ({ page }) => {
  await abrir(page, lector);
  await expect(fila(page, 'Controles clave', control)).toBeVisible();
  await expect(fila(page, 'Pólizas', numeroPoliza)).toBeVisible();
  await expect(fila(page, 'Dependencias críticas', sistema)).toBeVisible();
  await verFicha(page);
  for (const name of [
    'Cargar los nueve del informe',
    'Registrar riesgo',
    'Evaluar',
    'Crear control',
    'Ha ocurrido',
    'Cerrar riesgo',
    'Probar',
    'Editar',
    'Dar de baja',
    'Añadir cobertura',
    'Abrir siniestro',
    'Registrar dependencia',
    'Emitir informe',
  ])
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(
      0,
    );
});
