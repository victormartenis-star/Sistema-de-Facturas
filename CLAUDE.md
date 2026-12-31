# Reglas del ERP de Construcción

## Hoja de ruta obligatoria: lo primero en cada sesión

El desarrollo sigue el **programa «Finanzas, Control y Producto» (Opción 4)**, aprobado por el usuario el 11-dic-2026. Plan canónico: `C:\Obsidian\Cerebro de mis IA\output\Plan — Análisis Financiero DINTEL en el ERP (Opción 4).md`.

Antes de responder al primer mensaje de cada sesión que trabaje en el ERP:
1. Leer el bloque **«▶ Estado de ejecución»** del plan (al principio de la nota) y la sección «Opción 4» de `C:\Obsidian\Cerebro de mis IA\output\Pendiente.md`.
2. Comprobar con `git log --oneline -5` que la última fase cerrada coincide con el marcador. Si no coincide, avisar al usuario antes de seguir.
3. Decir en una línea en qué fase estamos y si lo que se pide encaja en ella.
4. Trabajar solo en la **fase actual**, en el orden de olas del plan (ciberseguridad 43–52 la última). Si se pide otra fase del programa o algo fuera de orden: avisar y pedir confirmación expresa antes de desviarse. Los arreglos urgentes y las tareas ajenas al programa se permiten, diciéndolo.
5. No empezar una fase sin los datos de su fila en el Anexo C del plan.
6. Al cerrar una fase (`erp-obsidian-github-close`), actualizar el marcador: fase cerrada con su commit, nueva fase actual y fecha. Solo el usuario cambia el orden, y el cambio queda registrado en el marcador.

## Comandos Útiles
- Migrar BD: `npm run db:migrate` (Drizzle Kit; generar migraciones: `npm run db:generate`, seed: `npm run db:seed`)
- Compilar paquetes compartidos: `npm run build:packages` (necesario antes de arrancar la API tras cambiar `packages/*`)
- **Todo junto, lo mismo que ejecuta el CI: `npm run verify`**

## Calidad
- La aritmética del dinero vive en `packages/shared/src/calculo.ts`: funciones **puras**, sin base de datos y sin leer el reloj (la fecha entra como parámetro). Toda regla nueva de cálculo se añade ahí y se prueba ahí.
- Un cambio en el cálculo económico no se da por bueno sin un test que falle antes y pase después.
- Antes de cada commit, verificación **por tandas** según la skill `erp-verificacion-tandas` (3–4 suites por tanda, `--runInBand` en integración, `--workers=1` en E2E, en primer plano). En local no se lanza `npm run verify` completo de golpe (16 GB de RAM); el CI (`.github/workflows/ci.yml`) sí lo ejecuta entero y además aplica las migraciones sobre una base vacía.

## Arquitectura y Reglas
- `apps/mcp` expone el ERP como herramientas MCP para agentes. **Habla siempre por la API HTTP, nunca contra Postgres**: así se aplican las validaciones, la numeración y el cálculo económico. Sus esquemas de entrada se importan de `@erp/shared`; no se duplican DTOs ahí.
- El ORM es **Drizzle** (no Prisma): esquema en `packages/db/src/schema.ts`, migraciones SQL en `packages/db/drizzle/`.
- La base de datos es PostgreSQL en `pgdata-erp` (BD `erp_dev`, usuario `erp`).
- Todo el código debe estar en español y usar componentes con Tailwind CSS.
- La documentación de diseño (`01-arquitectura.md` … `06-hoja-de-ruta.md`) es el contrato de alcance; el esquema sigue `02-base-de-datos.md`.
- Los paquetes compartidos `@erp/shared` y `@erp/db` y las dependencias entre `apps/*` y `packages/*` cuentan como cambio transversal: consulta Graphify antes de tocarlos (regla 2 del `CLAUDE.md` global). `graphify-out/` está en `.gitignore`.
- Roles: fuente única en `packages/shared/src/roles.ts`; la pertenencia a un grupo se pregunta con `tieneRol(rol, GRUPO)`, nunca con listas literales (detalle en la skill `erp-rbac-permisos`).

## Skills del proyecto

Se activan solo en su dominio y siguen las reglas globales de herramientas. Están en `.claude/skills/` (algunas copiadas en `.agents/skills/` para Codex; si cambias una, cambia las dos).

| Dominio | Skill principal | Complementarias |
|---|---|---|
| Verificación y tests | `erp-verificacion-tandas` | `erp-batch-verify`, `erp-surgical-debug` |
| Revisión previa a commit/PR | `erp-pre-pr-audit` | `erp-invariants-guard`, `/codex:review` |
| Esquema y migraciones | `erp-db-migraciones` | `erp-db-schema-slice` |
| Permisos | `erp-rbac-permisos` | — |
| Multiempresa | `erp-aislamiento-multiempresa` | — |
| Contabilidad | `erp-contabilidad-ledger` | `erp-fiscal-pgc-es` |
| Análisis financiero y fiscal (Fases 53–64: PGC, cierre mensual, IVA/SII, IS, modelos, umbrales) | `erp-fiscal-pgc-es` | `erp-contabilidad-ledger`, `erp-facturas-importes` |
| Facturas e importes | `erp-facturas-importes` | — |
| Obra y proveedores | `erp-obra-proveedores` | — |
| OCR y documentos | `erp-ocr-documentos` | — |
| Servidor MCP | `erp-mcp-cerebro` | `erp-pattern-clone` |
| Cierre de fase | `erp-obsidian-github-close` | `erp-two-tier-execution`, `erp-token-saver`, `erp-invariants-guard` |

En `erp-two-tier-execution`, el Bloque A (migración, cálculo puro, contabilidad, concurrencia, multiempresa) se queda en Claude; el Bloque B (DTOs, vistas, tools MCP, tests complementarios) es el candidato a delegar en Codex.

### Plugin `superpowers` (jerarquía)

El plugin `superpowers@superpowers-marketplace` (declarado en `.claude/settings.json`) aporta el flujo de planificación y verificación: `brainstorming`, `writing-plans`, `subagent-driven-development`, `systematic-debugging` y `verification-before-completion`. **Las skills `erp-*` y las reglas de este `CLAUDE.md` tienen prioridad** sobre ellas en invariantes técnicos, importes con `BigInt`, migraciones, la bóveda canónica `C:\Obsidian\Cerebro de mis IA` y la verificación por tandas. Si chocan, manda la skill `erp-*` o este archivo.

### `ponytail` (límites en este repo)

`ponytail` (regla 6 del `CLAUDE.md` global) acota el alcance del código, pero **su simplicidad nunca recorta las reglas del ERP**: importes en céntimos con `BigInt`, aislamiento multi-tenant por `company_id` y `getObrasAccesibles()`, roles solo desde `packages/shared/src/roles.ts` con `tieneRol`, verificación por tandas (`--runInBand` en integración) y sincronización con `C:\Obsidian\Cerebro de mis IA` al cerrar fase. Si chocan, manda este archivo.

## Sincronización con Obsidian

- Bóveda canónica: `C:\Obsidian\Cerebro de mis IA`, dividida en `raw/` (material en bruto), `wiki/` (conocimiento estructurado) y `output/` (planes, informes y demás entregables). Sus normas están en `C:\Obsidian\Cerebro de mis IA\CLAUDE.md` y se aplican **en cada petición sobre el ERP, aunque el usuario no lo mencione**: consultar antes `wiki/` y `output/`, y guardar después lo nuevo en su carpeta.
- Al cerrar una fase se actualizan solo las notas afectadas (skill `erp-obsidian-github-close`).

## Entornos de desarrollo

Hay dos montajes distintos; comprueba en cuál estás antes de seguir las rutas.

### Equipo con toolchain portátil (usuario sin permisos de administrador)
- Node portable v24: añadir `C:\Users\Victor\Tools\node-v24.18.0-win-x64` al `Path` de la sesión.
- PostgreSQL 16.9 portable: no auto-arranca al reiniciar; arrancar con
  `C:\Users\Victor\Tools\pgsql\bin\pg_ctl.exe -D C:\Users\Victor\Tools\pgdata-erp -l C:\Users\Victor\Tools\pgdata-erp\server.log -w start`

### Equipo `victo` (instalación con servicio; verificado el 2026-08-30)
- Node v24.19 en `C:\Program Files\nodejs`, ya en el `Path`. Las rutas portátiles
  de arriba **no existen en esta máquina**.
- PostgreSQL 16.15 como servicio `postgresql-x64-16`: arranca solo al reiniciar.
  `psql.exe` no está en el `Path`; vive en `C:\Program Files\PostgreSQL\16\bin`.
- Atajos de base de datos: `.\infra\bd.ps1 up | crear | migrate | seed | psql | reset -Confirmar`.
  El script detecta solo si usar el Postgres nativo o el contenedor de `infra/docker/`.
- **En este equipo se trabaja con el PostgreSQL nativo, no con Docker.** WSL 2.7 está
  instalado y operativo, pero el motor de Docker no arranca: el EDR corporativo
  (Panda Advanced EPDR) deja los sockets AF_UNIX de Docker en un estado en el que ni
  su propietario puede borrarlos, y el backend muere al recrearlos
  (`remove ...\Docker\run\sailor-ingest.sock: El sistema no tiene acceso al archivo`).
  Se reproduce en `AppData\Local\Docker\run` y en `AppData\Local\docker-secrets-engine`,
  y sobrevive al reinicio. No se arregla en local: IT debe excluir las rutas y procesos
  de Docker en la consola de Panda. Hasta entonces `bd.ps1` usa el nativo, que es lo
  correcto aquí. No pierdas tiempo reinstalando Docker ni WSL: no es ahí el problema.
