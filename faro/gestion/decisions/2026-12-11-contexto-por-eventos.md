# Decisión: contexto por eventos — foto del estado, bitácora de trabajo y reglas condicionales

**Fecha:** 2026-12-11 · **Estado:** aceptada · **Hito:** «Flujo de integración» · **Issues:** #82 (foto), #83 (bitácora), #84 (reglas) · **Relacionadas:** #81, #80, #74, #42

## Contexto

El arranque de sesión recalculaba todo cada vez: ramas integradas, salud del código, worktrees y forja. En el repo motor, eso suponía 10,5 s y unos 6.400 caracteres. #81 lo bajó a 3,6 s y 4.800 caracteres con cachés, pero el modelo sigue siendo el mismo: **calcular al leer**. Además:

- Cada hook (`session`, `prompt-context`, `pre-bash`, `pre`, `post`, `stop-check`) calcula su parte por su cuenta.
- Las guardas son todo o nada (`FARO_GUARDAS` en `lib/guardas-modo.js`): no se puede subir o bajar una regla concreta ni hacer una excepción justificada.
- Al compactar o reanudar se pierde **el trabajo**: qué se hacía, qué queda pendiente y qué se aprendió. El reancla (`reanclaLines`) devuelve las reglas, pero no eso. Pasó en la sesión que dio origen a esta decisión: hubo que reconstruir a mano qué PR y qué worktrees estaban pendientes.

## Decisión

Pasar de **calcular al leer** a **calcular cuando algo cambia**. Son tres capas, cada una con su issue y su PR, por este orden.

### 1. Foto del estado (#82)

- **Qué guarda:** un JSON en `CLAUDE_PLUGIN_DATA` (fuera del repo) con git y ramas, PR, tareas, salud y dependencias. Incluye la rama y el commit en los que se calculó.
- **El arranque solo la lee.** Si la rama o el commit no coinciden, recalcula al momento solo lo crítico (seguridad de rama, cambios sin commitear) y el resto en segundo plano.
- **Se refresca con hooks `async: true`**, que no bloquean al agente.

### 2. Bitácora de trabajo (#83)

- **Qué es:** un índice corto por worktree con la tarea actual, lo hecho, lo pendiente y lo aprendido.
- **No duplica nada:** apunta a las fuentes de verdad (la forja, `tasks/`, `learnings/`, `decisions/`).
- **La alimentan los eventos**, no la memoria del agente.
- **Vuelve al contexto** al arrancar, al reanudar, al bifurcar y después de compactar.

### 3. Reglas condicionales (#84)

- **Forma declarativa:** `cuando` (evento y matcher) · `si` (condición sobre la foto y la entrada del hook) · `entonces` (`bloquear`, `preguntar`, `avisar`, `inyectar` o `silencio`).
- **Configurable por repo** en `config.json`:
  - nivel por regla;
  - excepciones por ruta o por rama, con motivo obligatorio.
- `FARO_GUARDAS` queda como atajo global.
- **Una regla solo habla cuando su resultado cambia.**
- **Primeros consumidores:** #80 (vulnerabilidades al cambiar dependencias) y #74 (solape de zonas).

## Qué hook hace cada cosa

Fuente: referencia oficial de hooks de Claude Code (<https://code.claude.com/docs/en/hooks.md>), consultada el 2026-12-11. Lo marcado con «verificar» no se pudo confirmar en la lectura y se comprueba al implementar.

| Evento | Uso en FARO |
|---|---|
| `SessionStart` (`startup`, `resume`, `clear`, `compact`, `fork`) | Leer la foto e inyectar el contexto mínimo y la bitácora. Con `compact`, el reancla y la bitácora. |
| `UserPromptSubmit` | Solo deltas: lo que cambió desde el turno anterior (ya existe en `lib/contexto.js`). |
| `PreToolUse` | Reglas que bloquean o preguntan (rama protegida, `pr crear` sin cierre, borrados). |
| `PostToolUse` (`async: true`) | Refrescar la foto tras git o `pr crear`, la salud tras editar y las dependencias tras tocar el manifiesto. Anotar en la bitácora. |
| `PostToolUse` (síncrono, con `additionalContext`) | Solo cuando una regla detecta algo nuevo, por ejemplo una vulnerabilidad alta. |
| `asyncRewake` | Avisar al agente al terminar una comprobación larga en segundo plano (auditoría de dependencias) solo si encuentra algo. |
| `Stop` | Dejar lo pendiente en la bitácora y refrescar la forja y las tareas. Puede pedir que el agente continúe si falta algo obligatorio. |
| `SubagentStop` | Recoger el resultado del subagente en la bitácora del orquestador. |
| `PreCompact` / `PostCompact` | Pedir que el resumen conserve los punteros de la bitácora (verificar el mecanismo). |
| `CwdChanged` / `WorktreeCreate` / `WorktreeRemove` | Cambiar de foto y de bitácora al cambiar de worktree. Limpiar al quitarlo. |
| `FileChanged` | Vigilar `config.json` y el lockfile sin depender de que los edite el agente (verificar los matchers en plugins). |

**Límites a respetar:**
- `additionalContext` se corta a 10.000 caracteres; por encima, el modelo solo ve una vista previa de 2.000. FARO se queda muy por debajo.
- Un hook `async` no puede bloquear y su contexto llega en el turno siguiente.
- `SessionEnd` tiene un presupuesto de unos 1,5 s.

## Rutas: un solo mapa y la estructura en inglés como referencia

- **Lo nuevo solo pide áreas lógicas** a `lib/paths.js` (`tasks`, `decisions`, `learnings`…), nunca una ruta literal.
- **`paths.js` lee tres formatos:**
  - el antiguo, con las carpetas en la raíz;
  - el actual, en `faro/` en español;
  - `faro/` en inglés y plano (#42).
- **La estructura en inglés es la de referencia** (#42):
  - los repos nuevos nacen con ella;
  - `adoptar` la propone y la aplica con `git mv`;
  - al actualizar el plugin, el arranque avisa una vez de `migrar-layout`.
- **Un test prohíbe** los nombres de carpeta de FARO escritos a mano fuera de `paths.js`.

## Cómo se valida

- **Banco de pruebas reproducible:** `main` frente a la rama, mediana de 5 ejecuciones en frío y en caliente, con tiempo y tamaño.
- **Objetivos:** arranque en caliente por debajo de 0,5 s y unos 3.000 caracteres como máximo.
- **Tests de frescura:** tras un commit, la foto lo refleja.
- **Tests de continuidad:** tras simular `compact`, vuelven la tarea, lo pendiente y lo aprendido.
- **Tests de reglas:** cada regla dispara, calla y respeta la configuración. Una regla mal configurada no rompe el hook.

## Alternativas descartadas

- **Seguir con cachés sueltas por hook:** mejora el tiempo, pero no la coherencia ni la continuidad, y cada caché se invalida a su manera.
- **Un proceso residente (daemon):** sería más rápido, pero es más frágil en Windows y en entornos remotos, y los hooks `async` ya dan el segundo plano sin mantener un proceso vivo.
- **Guardar la bitácora en el repo:** ensuciaría el árbol de trabajo con cada sesión. Lo que se queda en el repo (tareas, aprendizajes, decisiones) ya tiene su carpeta.

## Orden

#71 → #81 → #82 → #42 → #83 → #84 → #80 y #74. #78 y #75 van en paralelo, porque no dependen de esto.
