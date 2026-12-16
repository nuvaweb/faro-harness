# CLAUDE.md

Repo de trabajo gobernado por el harness FARO. El motor vive en el plugin `faro`, que se instala solo desde `.claude/settings.json`.

**Empieza siempre por `faro/STATUS.md`**: es la fuente de verdad de qué se construye, en cuántas fases y qué tareas tiene cada una. Si no existe, el harness guía el arranque con `/faro:iniciar`.

## Dónde va cada cosa

Todo lo de FARO vive en `faro/` (y su configuración en `faro/config.json`). En la raíz quedan solo `CLAUDE.md`, `README.md`, `.claude/`, el código del producto y `scripts/`.

| Carpeta | Contenido |
|---|---|
| `faro/docs/` | Documentación controlada: prosa con `doc_id`, versión y estado |
| `faro/specs/`, `faro/changes/` | Cambios spec-driven: la verdad actual y los cambios en curso |
| `faro/tasks/` | Tareas vivas (una por issue), las genera y mantiene el harness |
| `faro/decisions/` | Decisiones (ADR) |
| `faro/governance/` | Requisitos, riesgos, KPIs y cumplimiento |
| `faro/reports/`, `faro/presentations/` | Reporting datado hacia fuera |
| `faro/sources/` | Material de partida recibido |
| `faro/flows/` | Exports técnicos ejecutables |
| `faro/notebooks/` | Análisis técnico reproducible |
| `scripts/` | Utilidades reutilizables y versionadas |
| `faro/scratch/` | Pruebas desechables, sin versionar |

Antes de colocar un artefacto, usa `/faro:documentacion`. Nunca dejes ficheros sueltos en la raíz. La exploración y el plan de un cambio viven dentro de `faro/changes/<cambio>/`, nunca en una carpeta aparte: redirige ahí las salidas de las skills que escriben en `docs/`.

## Forma de trabajar

- **Cambios:** `/faro:cambio` propone, `/faro:aplicar` implementa y `/faro:archivar` cierra.
- **Ramas:** `main` no se edita a mano. El trabajo va en `<tipo>/<N>-<slug>` desde `origin/main` (`feat`, `fix`, `docs`, `chore`…), anclado a su issue.
- **Integrar:** `/faro:pr` abre el PR a `main` con auto-merge y título Conventional (`fix` → parche, `feat` → menor, `!` → mayor; `docs`/`chore`/`test`/`ci` no publican). Entra solo cuando el CI pasa y, al integrarse, el CI publica tag y release.
- **Estado:** `/faro:estado` muestra por dónde va el trabajo.
