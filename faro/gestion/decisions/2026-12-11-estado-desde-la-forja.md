# Decisión: ESTADO.md generado desde la forja — tareas, avance y crecimiento por eventos

**Fecha:** 2026-12-11 · **Estado:** aceptada · **Hito:** «Flujo de integración» · **Issue:** #92 · **Relacionadas:** #71 (cierre determinista), #82 (foto), #83 (bitácora), #84 (bandeja)

## Contexto

ESTADO.md (fases y tareas) se escribía a mano y solo se tocaba para marcar `[x]` lo cerrado (#71). Todo lo demás se desfasaba:

- Las issues nuevas de un hito no entraban en su fase: el plan parecía estático.
- Las reabiertas, las descartadas y los cambios de hito no se reflejaban.
- No se veía el avance ni cuánto crecía el trabajo.
- Las ADR y propuestas nuevas no se ligaban a ninguna tarea.

Caso real: un repo con 10 tareas en ESTADO.md, sin tocar desde hacía 12 días, mientras la forja seguía cambiando.

## Qué hace la industria (y otros harness)

- **Patrón general: dos capas.** Memoria de trabajo local más un gestor alojado como registro (GitHub Issues/Milestones, GitLab Issues/Milestones, Linear, Jira).
- **CCPM:** solo GitHub; sincroniza de local a la forja.
- **Backlog.md:** markdown local, sin forja.
- **Task Master, Beads, spec-kit:** tareas locales.
- **Ninguno** reconcilia en las dos direcciones ni soporta GitLab.
- **Lo de pago no vale como base:**
  - GitHub Projects en el plan Free solo permite un workflow de auto-add.
  - En GitLab, el burndown, los epics y los tableros configurables son Premium.

## Decisión

**La forja manda; ESTADO.md es una vista generada.** Solo se usa lo gratuito y común a GitHub y GitLab:

| Concepto | En la forja |
|---|---|
| Fase | Hito `Fase N` |
| Tarea | Issue |
| Avance | PR integrado con `Closes #N` |
| Descarte | Cerrada como `not_planned` (GitHub) o con la etiqueta `descartado` (GitLab) |

- **Cómo se calcula:** con los mismos datos que ya lee el cierre de tareas (`hechosTareas`), sin otra llamada. `lib/estado-forja.js` decide qué debe decir cada fase y reutiliza el generador del índice (`estado-indice.regenerar`), que conserva el resto del documento byte a byte.
- **Cuándo se escribe:** al abrir el PR (`terminar`), con un commit propio en la rama de trabajo. Nunca en una rama principal. También bajo demanda con `harness.js estado-forja --escribir`.
- **Cuándo se mira:** el vigilante y cada reconciliación dejan el resumen en la caché. El arranque y `validate` lo leen sin red. Si la foto es vieja, se dice.

### Casos de uso

| Caso | Tratamiento |
|---|---|
| Issue nueva en un hito, con responsable | Entra en su fase (cuenta como «nueva») |
| Issue nueva sin responsable | Aviso; no se escribe (una línea sin `@quien` bloquea `validate`) |
| Issue sin hito | Bandeja de entrada (#84) |
| Hito `Fase N` sin sección en ESTADO.md | Aviso; la sección (descripción, Objetivo) es de la persona |
| Fase cerrada (done) | No se le añaden tareas |
| Cerrada / reabierta | `[x]` / `[ ]` |
| Descartada | `[x]`, fuera del total |
| Cambio de hito | La línea se mueve de fase |
| PR que cierra varias issues | Todas |
| `chore`, `docs`, `ci` sin issue; Dependabot | Mantenimiento (bots aparte); no cuenta en la fase |
| `chore(release)` | Se ignora |
| ADR o propuesta reciente sin `#N` | Aviso (no crea issues) |
| Línea cuya issue no devuelve la forja | Cuenta con lo que dice su casilla; no se toca |
| Sin red | Última foto; nunca bloquea |
| Sin ESTADO.md (motor) | Nada |
| Repo con registros `tareas/*.json` | Sigue con `tarea sync` + índice |
| Concurrencia | Escritura atómica (tmp + rename) |

### Lo que no se escribe en ESTADO.md

- **El avance.** Cambiaría a diario («nuevas en 7 días») y ensuciaría cada PR. Se muestra en el arranque y en `estado-forja`.
- **Los enlaces a PR y ADR.** Van en el informe, no en las líneas. El porqué de cada decisión queda en su PR o en su ADR (#83).

## Consecuencias

- ESTADO.md deja de desfasarse sin que nadie lo mantenga a mano. Lo nuevo aparece al abrir el siguiente PR.
- El equipo trabaja en la forja (hitos, asignaciones, cierres) y FARO lo refleja.
- **Pendiente:** que los repos con registros `tareas/*.json` también incorporen las issues nuevas sin registro.
