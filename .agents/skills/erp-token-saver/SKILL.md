---
name: erp-token-saver
description: Minimiza el consumo de tokens en tareas de ingeniería sobre erp-dintel sin sacrificar precisión técnica.
---

# Reglas de ahorro de tokens

- **Lectura quirúrgica.** Usa `rg` (o `grep` si falta) para localizar símbolos y lee rangos exactos. Evita leer directorios completos y archivos de más de 250 líneas enteros. Si ya conoces los invariantes de la sesión, consulta solo la sección necesaria de `AGENTS.md`, `CLAUDE.md` o las notas del vault.
- **Edición mínima.** Modifica únicamente los bloques afectados. Evita reescrituras completas para cambiar unas pocas líneas, código especulativo y abstracciones no pedidas.
- **Comandos acotados.** Filtra por suite y limita la salida con las opciones que admita el comando, como `--testPathPattern`, `--runInBand`, `--workers=1`, `--silent` o un recorte de errores. Si falla una prueba, empieza por su stack trace y los 2–3 archivos implicados.
- **Cierre conciso.** Incluye los archivos tocados, la migración y pruebas ejecutadas, el estado de Obsidian y GitHub, y los pendientes cuando correspondan.
