-- RBAC: nuevo rol `lector` (nivel VIEWER, solo lectura) y default seguro.
--
-- No se usa `ALTER TYPE ... ADD VALUE`: Postgres no permite usar el valor
-- recién añadido dentro de la misma transacción (error 55P04, "unsafe use of
-- new value"), y drizzle-kit aplica las migraciones pendientes en una sola
-- transacción. Se recrea el tipo; un tipo creado en la transacción sí es usable.
ALTER TYPE "public"."user_role" RENAME TO "user_role_old";--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'gerente', 'administracion', 'obra', 'subcontrata', 'cliente', 'lector');--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" SET DATA TYPE "public"."user_role" USING "role"::text::"public"."user_role";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'lector';--> statement-breakpoint
DROP TYPE "public"."user_role_old";
