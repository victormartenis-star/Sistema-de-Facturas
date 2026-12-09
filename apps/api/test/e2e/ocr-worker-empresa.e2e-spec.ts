import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import {
  companies,
  Document,
  documents,
  extractions,
  getDb,
  projects,
  users,
} from '@erp/db';
import { ExtractionPayload } from '@erp/shared';
import { hashPassword } from '../../src/auth/password';
import { configurarHttp } from '../../src/common/configurar-http';
import { StorageService } from '../../src/documents/storage.service';
import { ExtractionService } from '../../src/ocr/extraction.service';
import { OCR_PROVIDER } from '../../src/ocr/ocr.provider';
import { OcrWorker } from '../../src/ocr/ocr.worker';
import {
  OcrProveedorFalso,
  OrdenOcrFalsa,
  originalFalso,
} from './ocr-proveedor-falso';
import { authed, loginUser } from './helpers';
import { resetTestDb, seedCompany } from './reset-db';
import { TestAppModule } from './test-app.module';

/**
 * Worker OCR multiempresa: el `companyId` del documento reclamado viaja
 * explícito por todo el pipeline (pistas de obra, duplicados, escrituras),
 * sin contexto HTTP ni empresa por defecto. El lector externo es un doble
 * determinista (`OcrProveedorFalso`), sin red.
 *
 * Fixtures directas en BD: dar de alta una segunda empresa no tiene
 * endpoint (MVP monoempresa, ver `seedCompany()`), y el worker tampoco
 * pasa por HTTP.
 */

const NIF = 'B12345674';

describe('OCR worker — aislamiento por empresa', () => {
  let app: INestApplication;
  let proveedor: OcrProveedorFalso;
  let extraction: ExtractionService;
  let storage: StorageService;
  let empresaA: string;
  let empresaB: string;
  let empresaPorDefecto: string;

  const db = () => getDb();

  beforeAll(async () => {
    // El timer del worker no debe disparar solo durante los tests: los
    // ticks se lanzan a mano.
    process.env.OCR_WORKER_INTERVAL_MS = '3600000';
    proveedor = new OcrProveedorFalso();
    const moduleRef = await Test.createTestingModule({
      imports: [TestAppModule],
    })
      .overrideProvider(OCR_PROVIDER)
      .useValue(proveedor)
      .compile();
    app = moduleRef.createNestApplication();
    configurarHttp(app);
    await app.init();
    app.get(OcrWorker).onModuleDestroy();

    extraction = app.get(ExtractionService);
    storage = app.get(StorageService);

    await seedCompany(); // vacía `companies`
    const insertar = async (name: string, taxId: string) => {
      const [c] = await db()
        .insert(companies)
        .values({ name, taxId })
        .returning({ id: companies.id });
      return c.id;
    };
    empresaA = await insertar('company_a', 'A11111111');
    empresaB = await insertar('company_b', 'B22222222');
    // Última creada = la que devuelve `getDefaultCompanyId()`: si algo cae
    // en la empresa por defecto, sus obras aparecerían en las pistas.
    empresaPorDefecto = await insertar('company_default', 'C33333333');
  });

  afterAll(async () => {
    await app.close();
    delete process.env.OCR_WORKER_INTERVAL_MS;
  });

  beforeEach(async () => {
    await resetTestDb();
    proveedor.reiniciar();
    await crearObra(empresaA, 'A-001', 'Obra A uno');
    await crearObra(empresaA, 'A-002', 'Obra A dos');
    await crearObra(empresaB, 'B-001', 'Obra B uno');
    await crearObra(empresaPorDefecto, 'Z-001', 'Obra empresa por defecto');
  });

  async function crearObra(
    companyId: string,
    code: string,
    name: string,
  ): Promise<string> {
    const [obra] = await db()
      .insert(projects)
      .values({ companyId, code, name })
      .returning({ id: projects.id });
    return obra.id;
  }

  async function obraId(code: string): Promise<string> {
    const [obra] = await db()
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.code, code));
    return obra.id;
  }

  /** Admin de una empresa con sesión real (JWT) para los endpoints HTTP. */
  async function tokenDe(companyId: string, sufijo: string): Promise<string> {
    const password = 'Ocr-Empresa-2026!';
    const email = `ocr-${sufijo}@test.dintel.es`;
    await db()
      .insert(users)
      .values({
        companyId,
        email,
        passwordHash: await hashPassword(password),
        fullName: `Admin OCR ${sufijo}`,
        role: 'admin',
      });
    return (await loginUser(app, email, password)).accessToken;
  }

  let secuencia = 0;
  async function crearDocumento(
    companyId: string,
    fileName: string,
    orden: OrdenOcrFalsa,
    status: Document['status'] = 'subido',
  ): Promise<Document> {
    const contenido = originalFalso(orden);
    const storageKey = await storage.save(companyId, fileName, contenido);
    const [doc] = await db()
      .insert(documents)
      .values({
        companyId,
        status,
        storageKey,
        fileName,
        mimeType: 'application/pdf',
        fileSize: contenido.length,
        fileSha256: createHash('sha256')
          .update(contenido)
          .update(String(secuencia++))
          .digest('hex'),
        // Orden de reclamo determinista
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, secuencia)),
      })
      .returning();
    return doc;
  }

  /** Documento ya leído (estado `extraido`) con una extracción guardada. */
  async function crearDocumentoExtraido(
    companyId: string,
    fileName: string,
    invoiceNumber: string,
  ): Promise<Document> {
    const doc = await crearDocumento(
      companyId,
      fileName,
      { caso: 'normal', invoiceNumber, issuerTaxId: NIF },
      'extraido',
    );
    const lectura = await proveedor.leer({
      companyId,
      documentId: doc.id,
      fileName,
      mimeType: doc.mimeType,
      contenido: originalFalso({
        caso: 'normal',
        invoiceNumber,
        issuerTaxId: NIF,
      }),
      obras: [],
    });
    proveedor.reiniciar();
    await db().insert(extractions).values({
      documentId: doc.id,
      model: 'previo',
      payload: lectura.payload,
      confidence: lectura.confidence,
      warnings: [],
    });
    return doc;
  }

  async function documento(id: string): Promise<Document> {
    const [row] = await db()
      .select()
      .from(documents)
      .where(eq(documents.id, id));
    return row;
  }

  async function extraccionesDe(ids: string[]) {
    return db()
      .select()
      .from(extractions)
      .where(inArray(extractions.documentId, ids));
  }

  async function documentosDe(companyId: string) {
    return db()
      .select()
      .from(documents)
      .where(eq(documents.companyId, companyId))
      .orderBy(documents.createdAt);
  }

  async function idsExtraccionesDe(companyId: string): Promise<string[]> {
    const rows = await db()
      .select({ id: extractions.id })
      .from(extractions)
      .innerJoin(documents, eq(extractions.documentId, documents.id))
      .where(eq(documents.companyId, companyId));
    return rows.map((r) => r.id).sort();
  }

  function nuevoWorker(): OcrWorker {
    return new OcrWorker(extraction);
  }

  it('un documento de A recibe pistas solo de obras de A y escribe solo en A', async () => {
    const docB = await crearDocumentoExtraido(
      empresaB,
      'b-previa.pdf',
      'F-OTRA',
    );
    const docBAntes = await documento(docB.id);
    const extraccionesBAntes = await idsExtraccionesDe(empresaB);
    const docA = await crearDocumento(empresaA, 'a-factura.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-100',
      issuerTaxId: NIF,
      projectHint: 'A-002',
    });

    await nuevoWorker().tick();

    expect(proveedor.llamadas).toEqual([
      {
        companyId: empresaA,
        documentId: docA.id,
        fileName: 'a-factura.pdf',
        obras: ['A-001', 'A-002'],
        conContextoHttp: false,
      },
    ]);

    const tras = await documento(docA.id);
    expect(tras.status).toBe('extraido');
    expect(tras.docType).toBe('factura_compra');
    const [ext] = await extraccionesDe([docA.id]);
    expect(ext.model).toBe('ocr-falso-determinista');
    expect((ext.payload as ExtractionPayload).invoiceNumber).toBe('F-100');
    expect(ext.warnings).toEqual([]);

    // Nada de B ni de la empresa por defecto se ha tocado
    expect(await documento(docB.id)).toEqual(docBAntes);
    expect(await idsExtraccionesDe(empresaB)).toEqual(extraccionesBAntes);
    expect(await idsExtraccionesDe(empresaPorDefecto)).toEqual([]);
  });

  it('detecta duplicados solo dentro de A aunque B tenga un documento equivalente', async () => {
    // B ya tiene la misma factura (número + NIF): NO es duplicado para A
    await crearDocumentoExtraido(empresaB, 'b-equivalente.pdf', 'F-200');
    const docA1 = await crearDocumento(empresaA, 'a-primera.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-200',
      issuerTaxId: NIF,
    });
    await nuevoWorker().tick();
    const [ext1] = await extraccionesDe([docA1.id]);
    expect(ext1.warnings).toEqual([]);
    expect((await documento(docA1.id)).status).toBe('extraido');

    // La misma factura otra vez en A: ahora sí, duplicado dentro de A
    const docA2 = await crearDocumento(empresaA, 'a-segunda.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-200',
      issuerTaxId: NIF,
    });
    await nuevoWorker().tick();
    const [ext2] = await extraccionesDe([docA2.id]);
    expect(ext2.warnings).toEqual([
      'Posible duplicado: la factura "F-200" de este emisor ya se leyó en el documento "a-primera.pdf"',
    ]);
    // Estado coherente: el duplicado se lee y queda para revisión humana
    expect((await documento(docA2.id)).status).toBe('extraido');
    // El duplicado nunca nombra el documento de B
    expect(JSON.stringify(ext2.warnings)).not.toContain('b-equivalente.pdf');
  });

  it('documentos de A y B en el mismo ciclo y con workers concurrentes: cada uno solo ve y modifica lo suyo', async () => {
    // Misma factura ya leída en A: es duplicado para el de A, no para el de B
    await crearDocumentoExtraido(empresaA, 'a-previa.pdf', 'F-300');
    const pendientes = [
      await crearDocumento(empresaA, 'a-1.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-300',
        issuerTaxId: NIF,
        retardoMs: 60,
      }),
      await crearDocumento(empresaB, 'b-1.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-300',
        issuerTaxId: NIF,
        retardoMs: 60,
      }),
      await crearDocumento(empresaA, 'a-2.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-301',
        issuerTaxId: NIF,
        retardoMs: 30,
      }),
      await crearDocumento(empresaB, 'b-2.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-302',
        issuerTaxId: NIF,
        retardoMs: 30,
      }),
    ];

    // Cuatro "réplicas" a la vez: el reclamo atómico reparte un documento
    // a cada una, sin repetir ninguno.
    await Promise.all([1, 2, 3, 4].map(() => nuevoWorker().tick()));

    const leidos = proveedor.llamadas.map((l) => l.documentId).sort();
    expect(leidos).toEqual(pendientes.map((d) => d.id).sort());

    for (const llamada of proveedor.llamadas) {
      const doc = pendientes.find((d) => d.id === llamada.documentId)!;
      expect(llamada.companyId).toBe(doc.companyId);
      expect(llamada.conContextoHttp).toBe(false);
      expect(llamada.obras).toEqual(
        doc.companyId === empresaA ? ['A-001', 'A-002'] : ['B-001'],
      );
    }

    const porNombre = new Map(
      (await extraccionesDe(pendientes.map((d) => d.id))).map((e) => [
        pendientes.find((d) => d.id === e.documentId)!.fileName,
        e,
      ]),
    );
    expect(porNombre.size).toBe(4);
    expect(porNombre.get('a-1.pdf')!.warnings).toEqual([
      'Posible duplicado: la factura "F-300" de este emisor ya se leyó en el documento "a-previa.pdf"',
    ]);
    expect(porNombre.get('b-1.pdf')!.warnings).toEqual([]);
    expect(porNombre.get('a-2.pdf')!.warnings).toEqual([]);
    expect(porNombre.get('b-2.pdf')!.warnings).toEqual([]);

    for (const d of pendientes) {
      const tras = await documento(d.id);
      expect(tras.status).toBe('extraido');
      expect(tras.companyId).toBe(d.companyId);
    }
    expect(await idsExtraccionesDe(empresaPorDefecto)).toEqual([]);
  });

  it('un fallo del lector en A deja A en `error` sin extracción y no afecta a B en el mismo ciclo', async () => {
    const docA = await crearDocumento(empresaA, 'a-roto.pdf', {
      caso: 'fallo',
    });
    const docB = await crearDocumento(empresaB, 'b-bueno.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-400',
      issuerTaxId: NIF,
    });
    const worker = nuevoWorker();

    await expect(worker.tick()).resolves.toBeUndefined(); // el tick no revienta
    await worker.tick();

    expect(proveedor.llamadas.map((l) => [l.fileName, l.companyId])).toEqual([
      ['a-roto.pdf', empresaA],
      ['b-bueno.pdf', empresaB],
    ]);
    expect((await documento(docA.id)).status).toBe('error');
    expect(await extraccionesDe([docA.id])).toEqual([]);
    expect((await documento(docB.id)).status).toBe('extraido');
    const [extB] = await extraccionesDe([docB.id]);
    expect(extB.warnings).toEqual([]);

    // Un error no se vuelve a reclamar solo: no quedan pendientes
    proveedor.reiniciar();
    await worker.tick();
    expect(proveedor.llamadas).toEqual([]);
  });

  it('fallos concurrentes en una empresa no contaminan a la otra', async () => {
    const fallos = [
      await crearDocumento(empresaB, 'b-roto-1.pdf', {
        caso: 'fallo',
        retardoMs: 40,
      }),
      await crearDocumento(empresaB, 'b-roto-2.pdf', {
        caso: 'fallo',
        retardoMs: 10,
      }),
    ];
    const buenos = [
      await crearDocumento(empresaA, 'a-ok-1.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-500',
        issuerTaxId: NIF,
        retardoMs: 20,
      }),
      await crearDocumento(empresaA, 'a-ok-2.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-500',
        issuerTaxId: NIF,
        retardoMs: 50,
      }),
    ];

    await Promise.all([1, 2, 3, 4].map(() => nuevoWorker().tick()));

    for (const d of fallos)
      expect((await documento(d.id)).status).toBe('error');
    for (const d of buenos) {
      expect((await documento(d.id)).status).toBe('extraido');
    }
    expect(await extraccionesDe(fallos.map((d) => d.id))).toEqual([]);
    const extA = await extraccionesDe(buenos.map((d) => d.id));
    expect(extA).toHaveLength(2);
    // Los dos de A se leen a la vez: ninguno ve aún la extracción del otro
    // (ambos quedan sin aviso) o, como mucho, uno ve al otro — nunca a B.
    for (const e of extA) {
      for (const w of e.warnings as string[]) expect(w).toMatch(/a-ok-\d\.pdf/);
    }
    expect((await documentosDe(empresaB)).map((d) => d.status)).toEqual([
      'error',
      'error',
    ]);
  });

  it('reprocesar con la empresa equivocada no lee ni modifica el documento', async () => {
    const docA = await crearDocumento(
      empresaA,
      'a-reproceso.pdf',
      { caso: 'normal', invoiceNumber: 'F-600', issuerTaxId: NIF },
      'error',
    );
    const antes = await documento(docA.id);

    await expect(
      extraction.extract({ id: docA.id, companyId: empresaB }),
    ).rejects.toMatchObject({ status: 409 });
    expect(proveedor.llamadas).toEqual([]);
    expect(await documento(docA.id)).toEqual(antes);

    // Con su empresa sí se relee
    await extraction.extract({ id: docA.id, companyId: empresaA });
    expect((await documento(docA.id)).status).toBe('extraido');
    expect(proveedor.llamadas[0].obras).toEqual(['A-001', 'A-002']);
  });

  it('un documento cuyo original está bajo la carpeta de otra empresa acaba en `error` sin llamar al lector', async () => {
    const docA = await crearDocumento(empresaA, 'a-ajeno.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-700',
      issuerTaxId: NIF,
    });
    const claveDeB = await storage.save(
      empresaB,
      'b.pdf',
      originalFalso({ caso: 'normal', invoiceNumber: 'SECRETO-B' }),
    );
    await db()
      .update(documents)
      .set({ storageKey: claveDeB })
      .where(eq(documents.id, docA.id));

    await nuevoWorker().tick();

    expect(proveedor.llamadas).toEqual([]);
    expect((await documento(docA.id)).status).toBe('error');
    expect(await extraccionesDe([docA.id])).toEqual([]);
  });

  it('dos workers concurrentes no reclaman dos veces un único documento', async () => {
    const docA = await crearDocumento(empresaA, 'a-unico.pdf', {
      caso: 'normal',
      invoiceNumber: 'F-800',
      issuerTaxId: NIF,
      retardoMs: 50,
    });

    await Promise.all([nuevoWorker().tick(), nuevoWorker().tick()]);

    expect(proveedor.llamadas).toHaveLength(1);
    expect((await documento(docA.id)).status).toBe('extraido');
    expect(await extraccionesDe([docA.id])).toHaveLength(1);
  });

  it('si el documento se borra mientras se lee, no se guarda la lectura y el reproceso responde 409', async () => {
    const docA = await crearDocumento(
      empresaA,
      'a-borrado.pdf',
      {
        caso: 'normal',
        invoiceNumber: 'F-900',
        issuerTaxId: NIF,
        retardoMs: 150,
      },
      'error',
    );
    const lectura = extraction.extract({ id: docA.id, companyId: empresaA });
    await new Promise((r) => setTimeout(r, 50));
    await db()
      .update(documents)
      .set({ deletedAt: new Date() })
      .where(eq(documents.id, docA.id));

    await expect(lectura).rejects.toMatchObject({ status: 409 });
    expect(proveedor.llamadas).toHaveLength(1);
    expect(await extraccionesDe([docA.id])).toEqual([]);
  });

  describe('por HTTP (bandeja de validación)', () => {
    it('tras un fallo, solo un usuario de la empresa del documento puede releerlo', async () => {
      const tokenA = await tokenDe(empresaA, 'a');
      const tokenB = await tokenDe(empresaB, 'b');
      const docA = await crearDocumento(empresaA, 'a-relectura.pdf', {
        caso: 'fallo',
      });
      await nuevoWorker().tick();
      expect((await documento(docA.id)).status).toBe('error');

      // Un usuario de B ni lo ve ni puede relanzarlo
      await authed(app, tokenB)
        .post(`/documents/${docA.id}/extraer`)
        .expect(404);
      const bandejaB = await authed(app, tokenB).get('/validacion').expect(200);
      expect(bandejaB.body).toEqual([]);
      expect((await documento(docA.id)).status).toBe('error');

      // El de A sí (el original sigue diciendo "fallo": se cambia por uno sano)
      const sano = await storage.save(
        empresaA,
        'a-relectura.pdf',
        originalFalso({
          caso: 'normal',
          invoiceNumber: 'F-1000',
          issuerTaxId: NIF,
        }),
      );
      await db()
        .update(documents)
        .set({ storageKey: sano })
        .where(eq(documents.id, docA.id));
      proveedor.reiniciar();

      await authed(app, tokenA)
        .post(`/documents/${docA.id}/extraer`)
        .expect(202);
      expect((await documento(docA.id)).status).toBe('extraido');
      expect(proveedor.llamadas).toEqual([
        expect.objectContaining({
          companyId: empresaA,
          obras: ['A-001', 'A-002'],
        }),
      ]);
      const bandejaA = await authed(app, tokenA).get('/validacion').expect(200);
      expect(
        bandejaA.body.map((i: { documentId: string }) => i.documentId),
      ).toEqual([docA.id]);
    });

    it('validar solo vincula obras de la empresa del documento', async () => {
      const tokenA = await tokenDe(empresaA, 'a');
      const docA = await crearDocumento(empresaA, 'a-validar.pdf', {
        caso: 'normal',
        invoiceNumber: 'F-1100',
        issuerTaxId: NIF,
      });
      await nuevoWorker().tick();
      const antes = await documento(docA.id);

      const ajena = await authed(app, tokenA)
        .post(`/validacion/${docA.id}/validar`)
        .send({ projectId: await obraId('B-001') })
        .expect(404);
      expect(ajena.body).toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
      expect(await documento(docA.id)).toEqual(antes);

      const propia = await obraId('A-002');
      await authed(app, tokenA)
        .post(`/validacion/${docA.id}/validar`)
        .send({ projectId: propia })
        .expect(201);
      expect(await documento(docA.id)).toMatchObject({
        companyId: empresaA,
        status: 'validado',
        projectId: propia,
      });
    });
  });
});
