# Changesets

Cada cambio que se publica deja aqui un fichero corto: que paquete cambia, si la subida es patch, minor o major,
y la frase del CHANGELOG. Lo crea `node .claude/hooks/harness.js changeset add` (propone tipo y frase a partir de
los commits) o `pnpm changeset`. Un cambio que no se publica (docs, tests, CI) no lo necesita.

```md
---
"mi-paquete": minor
---

Añade la exportacion a CSV.
```

El PR de release (`changeset version`) junta estos ficheros, sube las versiones y escribe los CHANGELOG.
FARO los valida en `validate` y antes de abrir la peticion. Mas: https://github.com/changesets/changesets
