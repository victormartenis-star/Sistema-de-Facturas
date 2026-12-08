import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import {
  contacts,
  contratosSubcontrata,
  getDb,
  projects,
  proveedores,
  users,
} from '@erp/db';
import { hashPassword } from '../../src/auth/password';
import { crearEmpresa } from './audit-test-utils';
import {
  authed,
  createContact,
  createProject,
  createTestApp,
  loginUser,
} from './helpers';
import { resetTestDb } from './reset-db';

interface EmpresaDePrueba {
  token: string;
  contactoId: string;
  obraId: string;
  proveedorId: string;
}

const password = 'Proveedor-Aislamiento-2026!';

describe('Proveedores (integración) — aislamiento por empresa', () => {
  let app: INestApplication;
  let companyA: string;
  let companyB: string;
  let passwordHash: string;
  let a: EmpresaDePrueba;
  let b: EmpresaDePrueba;

  beforeAll(async () => {
    app = await createTestApp();
    companyA = await crearEmpresa('company_a');
    companyB = await crearEmpresa('company_b');
    passwordHash = await hashPassword(password);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await resetTestDb();
    a = await prepararEmpresa(companyA, 'a');
    b = await prepararEmpresa(companyB, 'b');
  });

  async function prepararEmpresa(
    companyId: string,
    sufijo: string,
  ): Promise<EmpresaDePrueba> {
    const email = `proveedores-${sufijo}@test.dintel.es`;
    await getDb()
      .insert(users)
      .values({
        companyId,
        email,
        passwordHash,
        fullName: `Admin ${sufijo}`,
        role: 'admin',
      });

    const { accessToken: token } = await loginUser(app, email, password);
    const contacto = await createContact(app, token, { kind: 'proveedor' });
    const obra = await createProject(app, token);
    const proveedor = await authed(app, token)
      .post('/proveedores')
      .send({
        razonSocial: `Proveedor ${sufijo}`,
        cifNif: 'B10000001',
        tipo: 'subcontrata',
        contactId: contacto.id,
      })
      .expect(201);

    return {
      token,
      contactoId: contacto.id,
      obraId: obra.id,
      proveedorId: (proveedor.body as { id: string }).id,
    };
  }

  function contrato(proveedorId: string, proyectoId: string) {
    return {
      proveedorId,
      proyectoId,
      numeroContrato: 'SUB-AISLAMIENTO',
      fechaInicio: '2026-09-01',
      fechaFinPrevista: '2027-03-31',
      importeTotal: 100_000,
    };
  }

  async function datosDeAmbasEmpresas() {
    const empresas = [companyA, companyB];
    const db = getDb();
    return {
      proveedores: await db
        .select()
        .from(proveedores)
        .where(inArray(proveedores.companyId, empresas))
        .orderBy(proveedores.id),
      contratos: await db
        .select()
        .from(contratosSubcontrata)
        .where(inArray(contratosSubcontrata.companyId, empresas))
        .orderBy(contratosSubcontrata.id),
      contactos: await db
        .select()
        .from(contacts)
        .where(inArray(contacts.companyId, empresas))
        .orderBy(contacts.id),
      obras: await db
        .select()
        .from(projects)
        .where(inArray(projects.companyId, empresas))
        .orderBy(projects.id),
    };
  }

  it('crea un proveedor con un contacto de su propia empresa', async () => {
    const respuesta = await authed(app, a.token)
      .post('/proveedores')
      .send({
        razonSocial: 'Nuevo proveedor',
        cifNif: 'B10000002',
        contactId: a.contactoId,
      })
      .expect(201);

    expect(respuesta.body).toMatchObject({
      companyId: companyA,
      contactId: a.contactoId,
    });
  });

  it('cambia el contacto por otro de su empresa y permite desvincularlo', async () => {
    const contacto = await createContact(app, a.token, { kind: 'proveedor' });
    const ruta = `/proveedores/${a.proveedorId}`;
    const respuesta = await authed(app, a.token)
      .patch(ruta)
      .send({ contactId: contacto.id })
      .expect(200);

    expect(respuesta.body).toMatchObject({
      companyId: companyA,
      contactId: contacto.id,
    });

    const sinContactoEnElBody = await authed(app, a.token)
      .patch(ruta)
      .send({ razonSocial: 'Nombre actualizado' })
      .expect(200);
    expect(sinContactoEnElBody.body).toMatchObject({ contactId: contacto.id });

    const desvinculada = await authed(app, a.token)
      .patch(ruta)
      .send({ contactId: null })
      .expect(200);
    expect(desvinculada.body).toMatchObject({ contactId: null });
  });

  it('crea un contrato con proveedor y obra de su propia empresa', async () => {
    const respuesta = await authed(app, a.token)
      .post(`/proveedores/${a.proveedorId}/contratos`)
      .send(contrato(a.proveedorId, a.obraId))
      .expect(201);

    expect(respuesta.body).toMatchObject({
      companyId: companyA,
      proveedorId: a.proveedorId,
      proyectoId: a.obraId,
    });
  });

  it.each(['ajeno', 'inexistente'])(
    'rechaza el alta y la edición con un contacto %s sin cambiar los datos',
    async (tipo) => {
      const contactId = tipo === 'ajeno' ? b.contactoId : randomUUID();
      const antes = await datosDeAmbasEmpresas();

      const alta = await authed(app, a.token)
        .post('/proveedores')
        .send({ razonSocial: 'Alta rechazada', cifNif: 'B10000002', contactId })
        .expect(404);
      expect(alta.body).toMatchObject({ errorCode: 'CONTACT_NOT_FOUND' });
      expect(await datosDeAmbasEmpresas()).toEqual(antes);

      const edicion = await authed(app, a.token)
        .patch(`/proveedores/${a.proveedorId}`)
        .send({ razonSocial: 'Edición rechazada', contactId })
        .expect(404);
      expect(edicion.body).toMatchObject({ errorCode: 'CONTACT_NOT_FOUND' });
      expect(await datosDeAmbasEmpresas()).toEqual(antes);
    },
  );

  it.each(['ajena', 'inexistente'])(
    'rechaza un contrato con una obra %s sin cambiar los datos',
    async (tipo) => {
      const obraId = tipo === 'ajena' ? b.obraId : randomUUID();
      const antes = await datosDeAmbasEmpresas();
      const respuesta = await authed(app, a.token)
        .post(`/proveedores/${a.proveedorId}/contratos`)
        .send(contrato(a.proveedorId, obraId))
        .expect(404);

      expect(respuesta.body).toMatchObject({ errorCode: 'PROJECT_NOT_FOUND' });
      expect(await datosDeAmbasEmpresas()).toEqual(antes);
    },
  );

  it('rechaza la edición de un proveedor ajeno sin cambiar los datos', async () => {
    const antes = await datosDeAmbasEmpresas();
    const respuesta = await authed(app, a.token)
      .patch(`/proveedores/${b.proveedorId}`)
      .send({ contactId: a.contactoId })
      .expect(404);

    expect(respuesta.body).toMatchObject({ errorCode: 'SUPPLIER_NOT_FOUND' });
    expect(await datosDeAmbasEmpresas()).toEqual(antes);
  });

  it('rechaza un contrato con un proveedor ajeno sin cambiar los datos', async () => {
    const antes = await datosDeAmbasEmpresas();
    const respuesta = await authed(app, a.token)
      .post(`/proveedores/${b.proveedorId}/contratos`)
      .send(contrato(b.proveedorId, a.obraId))
      .expect(404);

    expect(respuesta.body).toMatchObject({ errorCode: 'SUPPLIER_NOT_FOUND' });
    expect(await datosDeAmbasEmpresas()).toEqual(antes);
  });
});
