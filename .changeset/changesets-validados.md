---
"faro": minor
---

Versiones con Changesets, el estándar de la industria: cada cambio deja un fichero en `.changeset/` (paquete, patch/minor/major y la frase del CHANGELOG) y un PR de release junta los ficheros, sube las versiones y escribe los CHANGELOG. Vale para monorepos y para repos de un solo paquete. FARO lo valida en `validate` y al abrir la petición, y cubre lo que Changesets no mira: docs y tests no piden changeset, paquete inexistente o ignorado, tipo por debajo de lo que piden los commits, paquete que la rama no toca, privados que no subirían y versión o CHANGELOG tocados a mano. Comandos `harness.js changeset [status|add|init]`; `forja ajustes` recomienda que Actions pueda abrir el PR de release. El propio FARO publica ya así.
