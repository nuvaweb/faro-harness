---
description: "Úsala cuando pregunten «¿cómo va esto?», «¿por dónde vamos?», «¿qué falta?» o al retomar un trabajo — foto ejecutiva: fase, avance, tareas, validación y git."
---

Ejecuta `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" status --json` (instantánea: fases, avance, última validación por rama, bloqueos y actividad, sin red), `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" validate` y `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" stats`, lee faro/STATUS.md y faro/governance/risks.md, y presenta al usuario un resumen ejecutivo breve: fase en curso y progreso, validación (verde/errores), riesgos e impedimentos destacados, actividad git reciente y referente por área. Sin ceremonias: es una consulta de lectura.

Si necesitas el detalle que el arranque de sesión ya no inyecta (es un índice: convenciones, inventario de documentos, requisitos uno a uno, código, planes), pídelo con `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" estado`.

Historial (`faro/status/events/`, versionado, un fichero por rama): `status --history [--task N] [--since AAAA-MM-DD]` dice qué se hizo y cuándo. Cuando se toma una decisión o algo queda bloqueado, apúntalo: `status decision "<texto>" [--task N]` o `status blocked "<texto>" [--task N]` (no ensucia el árbol; entra con el próximo `pr crear`). La prosa de faro/STATUS.md la escribes tú; las tablas de datos, `status write` (bloque entre `<!-- faro:auto -->`).
