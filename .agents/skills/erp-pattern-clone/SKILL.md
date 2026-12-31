---
name: erp-pattern-clone
description: Implementa endpoints, vistas web y tools MCP clonando la estructura exacta de un módulo ya certificado para ahorrar razonamiento.
---

# Clonado de Patrones Certificados (Bloque B)

1. **Referencia única:** Toma un único módulo certificado reciente (p. ej. `subcontratas` de Fase 31) como plantilla estructural para rutas API, `apps/web` y `apps/mcp` (`structuredContent`).
2. **Sin rediseño:** No cambies firmas, nombres de campos ni contratos cerrados en el Bloque A.
3. **Checklist fijo en `apps/web`:**
   - Todos los hooks antes de cualquier `return` temprano.
   - Comprobación de permisos antes de habilitar/disparar mutaciones.
   - Cabecera `If-Match` enviada solo cuando `version` es entero positivo.
   - Sin caracteres BOM literales.
