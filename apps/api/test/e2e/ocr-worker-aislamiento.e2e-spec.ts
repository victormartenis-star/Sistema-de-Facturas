import Anthropic from '@anthropic-ai/sdk';
import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { documents, extractions, getDb, users } from '@erp/db';
import type { ExtractionResult } from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { DbService } from '../../src/db/db.service';
import { ExtractionService } from '../../src/ocr/extraction.service';
import { OcrWorker } from '../../src/ocr/ocr.worker';
import { crearEmpresa } from './audit-test-utils';
import { authed, createProject, createTestApp, loginUser } from './helpers';
import { resetTestDb } from './reset-db';

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn(),
}));

interface SolicitudOcr {
  messages: {
    content: ({ type: 'text'; text: string } | { type: 'document' })[];
  }[];
}

interface RespuestaOcr {
  stop_reason: 'end_turn';
  content: { type: 'text'; text: string }[];
}

interface EmpresaDePrueba {
  id: string;
  token: string;
  codigoObra: string;
  obraId: string;
}

const crearMensaje = jest.fn<Promise<RespuestaOcr>, [SolicitudOcr]>();
const PASSWORD = 'Ocr-Aislamiento-2026!';

function respuesta(): RespuestaOcr {
  const lectura: ExtractionResult = {
    payload: {
      docType: 'factura_compra',
      invoiceNumber: 'OCR-001',
      issueDate: '2025-03-04',
      dueDate: null,
      issuerName: 'Emisor sintético',
      issuerTaxId: 'B00000000',
      baseAmount: 100,
      vatAmount: 21,
      totalAmount: 121,
      paymentMethod: null,
      categorySlug: null,
      projectHint: null,
      summary: 'Factura sintética',
    },
    confidence: {
      docType: 1,
      invoiceNumber: 1,
      issueDate: 1,
      dueDate: 0,
      issuerName: 1,
      issuerTaxId: 1,
      baseAmount: 1,
      vatAmount: 1,
      totalAmount: 1,
      paymentMethod: 0,
      categorySlug: 0,
      projectHint: 0,
    },
    warnings: [],
  };
  return {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(lectura) }],
  };
}

function textoParaArchivo(nombre: string): string | undefined {
  return crearMensaje.mock.calls
    .flatMap(([solicitud]) => solicitud.messages)
    .flatMap((mensaje) => mensaje.content)
    .filter((bloque) => bloque.type === 'text')
    .find((bloque) => bloque.text.includes(`"${nombre}"`))?.text;
}

async function datosDeDocumento(id: string) {
  const db = getDb();
  const [documento] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, id));
  const lecturas = await db
    .select()
    .from(extractions)
    .where(eq(extractions.documentId, id))
    .orderBy(extractions.id);
  return { documento, lecturas };
}

describe('Worker OCR (integración) — aislamiento por empresa', () => {
  let app: INestApplication;
  let worker: OcrWorker;
  let aId: string;
  let bId: string;
  let passwordHash: string;
  let a: EmpresaDePrueba;
  let b: EmpresaDePrueba;
  const claveAnterior = process.env.ANTHROPIC_API_KEY;

  beforeAll(async () => {
    // Solo se ejecutan los ticks invocados por la prueba. El SDK está simulado.
    delete process.env.ANTHROPIC_API_KEY;
    jest
      .mocked(Anthropic)
      .mockImplementation(
        () => ({ messages: { create: crearMensaje } }) as unknown as Anthropic,
      );
    app = await createTestApp();
    worker = app.get(OcrWorker);
    process.env.ANTHROPIC_API_KEY = 'clave-sintetica-del-doble';
    aId = await crearEmpresa('company_a');
    bId = await crearEmpresa('company_b');
    expect(await app.get(DbService).getDefaultCompanyId()).toBe(bId);
    passwordHash = await hashPassword(PASSWORD);
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (claveAnterior === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = claveAnterior;
    }
  });

  beforeEach(async () => {
    await resetTestDb();
    crearMensaje.mockReset().mockResolvedValue(respuesta());
    a = await prepararEmpresa(aId, 'a');
    b = await prepararEmpresa(bId, 'b');
  });

  async function prepararEmpresa(
    id: string,
    sufijo: 'a' | 'b',
  ): Promise<EmpresaDePrueba> {
    const email = `ocr-${sufijo}@test.dintel.es`;
    await getDb()
      .insert(users)
      .values({
        companyId: id,
        email,
        passwordHash,
        fullName: `Admin OCR ${sufijo}`,
        role: 'admin',
      });

    const { accessToken: token } = await loginUser(app, email, PASSWORD);
    const codigoObra = `OBRA-OCR-${sufijo.toUpperCase()}`;
    const obra = await createProject(app, token, {
      code: codigoObra,
      name: `Obra OCR de company_${sufijo}`,
    });
    return { id, token, codigoObra, obraId: obra.id };
  }

  async function subir(
    empresa: EmpresaDePrueba,
    nombre: string,
  ): Promise<string> {
    const res = await authed(app, empresa.token)
      .post('/documents')
      .attach('file', Buffer.from(`%PDF-1.4 ${nombre}`), {
        filename: nombre,
        contentType: 'application/pdf',
      })
      .expect(201);
    return res.body.id as string;
  }

  function comprobarPistas(
    nombre: string,
    propia: EmpresaDePrueba,
    ajena: EmpresaDePrueba,
  ) {
    const texto = textoParaArchivo(nombre);
    expect(texto).toContain(propia.codigoObra);
    expect(texto).not.toContain(ajena.codigoObra);
  }

  it('solo advierte de duplicados del mismo emisor y número dentro de su empresa', async () => {
    const docB = await subir(b, 'factura-b.pdf');
    await worker.tick();
    const estadoB = await datosDeDocumento(docB);
    expect(estadoB.documento).toMatchObject({
      companyId: b.id,
      status: 'extraido',
    });
    expect(estadoB.lecturas).toHaveLength(1);
    expect(estadoB.lecturas[0].warnings).toEqual([]);

    const docA = await subir(a, 'factura-a.pdf');
    await worker.tick();
    const estadoA = await datosDeDocumento(docA);
    expect(estadoA.documento).toMatchObject({
      companyId: a.id,
      status: 'extraido',
    });
    expect(estadoA.lecturas).toHaveLength(1);
    expect(estadoA.lecturas[0].warnings).toEqual([]);

    const copiaA = await subir(a, 'factura-a-copia.pdf');
    await worker.tick();
    const duplicada = await datosDeDocumento(copiaA);
    expect(duplicada.documento).toMatchObject({
      companyId: a.id,
      status: 'extraido',
    });
    expect(duplicada.lecturas).toHaveLength(1);
    expect(duplicada.lecturas[0].warnings).toEqual([
      expect.stringMatching(/Posible duplicado:.*"factura-a\.pdf"/),
    ]);
    comprobarPistas('factura-a.pdf', a, b);
    comprobarPistas('factura-a-copia.pdf', a, b);
    comprobarPistas('factura-b.pdf', b, a);
    expect(await datosDeDocumento(docB)).toEqual(estadoB);
  });

  it('dos workers concurrentes procesan empresas distintas con sus propias pistas', async () => {
    const docA = await subir(a, 'concurrente-a.pdf');
    const docB = await subir(b, 'concurrente-b.pdf');
    const segundoWorker = new OcrWorker(app.get(ExtractionService));
    let liberarRespuestas!: () => void;
    const espera = new Promise<void>((resolver) => {
      liberarRespuestas = resolver;
    });
    let llegaronDos!: () => void;
    let falloLlegada!: (error: Error) => void;
    const llegada = new Promise<void>((resolver, rechazar) => {
      llegaronDos = resolver;
      falloLlegada = rechazar;
    });
    const limite = setTimeout(
      () =>
        falloLlegada(new Error('Los dos workers no alcanzaron el doble OCR')),
      10_000,
    );
    crearMensaje.mockImplementation(async () => {
      if (crearMensaje.mock.calls.length === 2) llegaronDos();
      await espera;
      return respuesta();
    });

    const tareas = Promise.all([worker.tick(), segundoWorker.tick()]);
    try {
      await llegada;
      comprobarPistas('concurrente-a.pdf', a, b);
      comprobarPistas('concurrente-b.pdf', b, a);
      expect((await datosDeDocumento(docA)).documento.status).toBe(
        'procesando',
      );
      expect((await datosDeDocumento(docB)).documento.status).toBe(
        'procesando',
      );
    } finally {
      clearTimeout(limite);
      liberarRespuestas();
      await tareas;
    }

    expect(crearMensaje).toHaveBeenCalledTimes(2);
    for (const [id, empresa] of [
      [docA, a],
      [docB, b],
    ] as const) {
      const datos = await datosDeDocumento(id);
      expect(datos.documento).toMatchObject({
        companyId: empresa.id,
        status: 'extraido',
      });
      expect(datos.lecturas).toHaveLength(1);
      expect(datos.lecturas[0].warnings).toEqual([]);
    }
  });

  it('dos workers concurrentes no reclaman dos veces un mismo documento', async () => {
    const docA = await subir(a, 'reclamo-unico.pdf');
    const segundoWorker = new OcrWorker(app.get(ExtractionService));

    await Promise.all([worker.tick(), segundoWorker.tick()]);

    expect(crearMensaje).toHaveBeenCalledTimes(1);
    const datos = await datosDeDocumento(docA);
    expect(datos.documento.status).toBe('extraido');
    expect(datos.lecturas).toHaveLength(1);
  });

  it('marca el fallo solo en la empresa del documento y permite releerlo', async () => {
    const docB = await subir(b, 'sano-b.pdf');
    await worker.tick();
    const estadoB = await datosDeDocumento(docB);

    const docA = await subir(a, 'fallo-a.pdf');
    crearMensaje.mockRejectedValueOnce(new Error('Fallo del doble de OCR'));
    await worker.tick();

    const fallido = await datosDeDocumento(docA);
    expect(fallido.documento).toMatchObject({
      companyId: a.id,
      status: 'error',
    });
    expect(fallido.lecturas).toEqual([]);
    comprobarPistas('fallo-a.pdf', a, b);
    expect(await datosDeDocumento(docB)).toEqual(estadoB);

    await authed(app, a.token).post(`/documents/${docA}/extraer`).expect(202);
    const releido = await datosDeDocumento(docA);
    expect(releido.documento.status).toBe('extraido');
    expect(releido.lecturas).toHaveLength(1);
    expect(releido.lecturas[0].warnings).toEqual([]);
    expect(await datosDeDocumento(docB)).toEqual(estadoB);
  });

  it('la validación manual solo vincula obras de la empresa del documento', async () => {
    const docA = await subir(a, 'validacion-a.pdf');
    await worker.tick();
    const antes = await datosDeDocumento(docA);

    const ajena = await authed(app, a.token)
      .post(`/validacion/${docA}/validar`)
      .send({ projectId: b.obraId })
      .expect(404);
    expect(ajena.body).toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
    expect(await datosDeDocumento(docA)).toEqual(antes);

    await authed(app, a.token)
      .post(`/validacion/${docA}/validar`)
      .send({ projectId: a.obraId })
      .expect(201);
    expect((await datosDeDocumento(docA)).documento).toMatchObject({
      companyId: a.id,
      status: 'validado',
      projectId: a.obraId,
    });
  });
});
