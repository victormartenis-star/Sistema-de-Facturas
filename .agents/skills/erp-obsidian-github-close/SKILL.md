---
name: erp-obsidian-github-close
description: Actualiza la bóveda de Obsidian con la fase completada y sube los cambios a GitHub de forma atómica.
---

# Cierre en Bóveda de Obsidian y GitHub

1. **Bóveda de Obsidian (`C:\Obsidian\Cerebro de mis IA`):**
   - Actualiza solo las notas directamente afectadas (nota de la fase/certificación, Plan Maestro si cambia estado, Base de Datos/MCP si hay migración o tools nuevas, y `Pendiente`).
   - Respeta las carpetas de la bóveda (`CLAUDE.md` de su raíz): conocimiento en `wiki/`, planes, informes y estado en `output/`, material en bruto en `raw/`. Nada suelto en la raíz.
   - Sé conciso: tablas de resumen, migración aplicada, endpoints/tools y resultados de tests.

2. **GitHub (rama de trabajo actual):**
   - Obtén la rama con `git branch --show-current`. Si es `main`/`master` o la rama por defecto del remoto, detente y pide al usuario la rama de trabajo; no hagas commit ahí.
   - Verifica `git status` y `git diff --stat` (asegura que no entran secretos, `.env` ni archivos temporales). Añade solo los archivos de la fase, nunca `git add -A` con cambios ajenos.
   - Crea commit(s) atómico(s) semántico(s) en esa rama.
   - Ejecuta `git push origin <rama>` y confirma el hash final del commit subido.

3. **Marcador del programa (obligatorio, después del push):**
   - En `C:\Obsidian\Cerebro de mis IA\output\Plan — Análisis Financiero DINTEL en el ERP (Opción 4).md`, actualiza el bloque «▶ Estado de ejecución»: última fase cerrada con su commit y fecha, nueva **fase actual** según el orden de olas de la sección 3 del plan, ola en curso, siguientes fases y fecha de actualización.
   - Refleja el mismo avance en la sección «Opción 4» de `Pendiente` y en la tabla de «Roadmap y Fases».
   - Si la fase cerrada no era la del marcador (desvío autorizado por el usuario), anótalo en el marcador con la fecha.
