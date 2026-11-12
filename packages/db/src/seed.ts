import { randomBytes, scrypt } from 'node:crypto';
import { getDb, closeDb, companies, categories, users } from './index';

/** Las 8 categorías de gasto de serie (03-modulos.md, 02-base-de-datos.md §2.3). */
const SYSTEM_CATEGORIES: { slug: string; name: string }[] = [
  { slug: 'materiales', name: 'Materiales' },
  { slug: 'mano_de_obra', name: 'Mano de obra' },
  { slug: 'maquinaria', name: 'Maquinaria' },
  { slug: 'subcontratas', name: 'Subcontratas' },
  { slug: 'transporte', name: 'Transporte' },
  { slug: 'herramientas', name: 'Herramientas' },
  { slug: 'gastos_generales', name: 'Gastos generales' },
  { slug: 'otros', name: 'Otros' },
];

/**
 * Seed idempotente: empresa por defecto + categorías de sistema + un
 * usuario demo por perfil RBAC (solo fuera de producción).
 * Puede ejecutarse tantas veces como se quiera.
 */
async function main() {
  const db = getDb();

  let [company] = await db.select().from(companies).limit(1);
  if (company) {
    console.log(`Seed: empresa existente "${company.name}".`);
  } else {
    [company] = await db
      .insert(companies)
      .values({
        name: 'Mi Empresa Constructora',
        taxId: 'B00000000',
      })
      .returning();
    console.log(`Seed: empresa creada "${company.name}" (${company.id}).`);
  }

  const inserted = await db
    .insert(categories)
    .values(
      SYSTEM_CATEGORIES.map((c) => ({
        companyId: company.id,
        name: c.name,
        slug: c.slug,
        isSystem: true,
      })),
    )
    .onConflictDoNothing()
    .returning();

  console.log(
    inserted.length > 0
      ? `Seed: ${inserted.length} categorías de gasto creadas.`
      : 'Seed: las categorías de gasto ya existían.',
  );

  await seedUsuariosDemo(company.id);
}

/**
 * Un usuario por perfil RBAC (ADMIN / EDITOR / VIEWER) para probar permisos
 * en local. Nunca en producción. Idempotente: si el email ya existe no se
 * toca (ni su rol ni su contraseña).
 *
 * Contraseña: `SEED_PASSWORD` del entorno, o una de desarrollo por defecto.
 */
const USUARIOS_DEMO = [
  { email: 'admin@erp.local', fullName: 'Admin Demo', role: 'admin' },
  { email: 'editor@erp.local', fullName: 'Editor Demo', role: 'gerente' },
  { email: 'lector@erp.local', fullName: 'Lector Demo', role: 'lector' },
] as const;

async function seedUsuariosDemo(companyId: string) {
  if (process.env.NODE_ENV === 'production') {
    console.log('Seed: usuarios demo omitidos (NODE_ENV=production).');
    return;
  }
  const password = process.env.SEED_PASSWORD ?? 'Demo1234!';
  const db = getDb();
  const creados = await db
    .insert(users)
    .values(
      await Promise.all(
        USUARIOS_DEMO.map(async (u) => ({
          companyId,
          email: u.email,
          fullName: u.fullName,
          role: u.role,
          passwordHash: await hashPassword(password),
        })),
      ),
    )
    .onConflictDoNothing()
    .returning({ email: users.email, role: users.role });

  if (creados.length === 0) {
    console.log('Seed: los usuarios demo ya existían.');
    return;
  }
  for (const u of creados) {
    console.log(`Seed: usuario demo ${u.email} (${u.role}).`);
  }
  if (!process.env.SEED_PASSWORD) {
    console.log(`Seed: contraseña de los usuarios demo: ${password}`);
  }
}

/**
 * Mismo formato que `apps/api/src/auth/password.ts` (`scrypt$<salt>$<hash>`,
 * parámetros OWASP). Se duplica aquí porque `@erp/db` no puede depender de la API.
 */
function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) =>
    scrypt(
      plain,
      salt,
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) =>
        err
          ? reject(err)
          : resolve(`scrypt$${salt.toString('hex')}$${key.toString('hex')}`),
    ),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
