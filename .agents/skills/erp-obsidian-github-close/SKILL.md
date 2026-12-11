---
name: erp-obsidian-github-close
description: Actualiza la bóveda de Obsidian con la fase completada y sube los cambios a GitHub de forma atómica.
---

# Cierre en Bóveda de Obsidian y GitHub

1. **Bóveda de Obsidian (`C:\Obsidian\ERP contruccion`; no uses la copia de `C:\dev\ERP de cosntruccion`):**
   - Actualiza solo las notas directamente afectadas (nota de la fase/certificación, Plan Maestro si cambia estado, Base de Datos/MCP si hay migración o tools nuevas, y `Pendiente`).
   - Sé conciso: tablas de resumen, migración aplicada, endpoints/tools y resultados de tests.

2. **GitHub (rama de trabajo actual):**
   - Obtén la rama con `git branch --show-current`. Si es `main`/`master` o la rama por defecto del remoto, detente y pide al usuario la rama de trabajo; no hagas commit ahí.
   - Verifica `git status` y `git diff --stat` (asegura que no entran secretos, `.env` ni archivos temporales). Añade solo los archivos de la fase, nunca `git add -A` con cambios ajenos.
   - Crea commit(s) atómico(s) semántico(s) en esa rama.
   - Ejecuta `git push origin <rama>` y confirma el hash final del commit subido.
