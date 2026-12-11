# Decisión: arquitectura de agentes — un orquestador, un escritor por zona, un worktree por PR

**Fecha:** 2026-12-11 · **Estado:** aceptada · **Hito:** «Flujo de integración» (milestone 5)

## Contexto

En el proyecto orbital (GitLab) tres agentes trabajaban en paralelo sobre zonas que se solapaban: !145 subía dependencias, !146 (runtime AWS) añadía dependencias y !147 (aprobaciones) iba por su lado. !145 y !146 chocaron en `apps/control/package.json`, `packages/runtime/package.json`, `packages/web-core/package.json` y `pnpm-lock.yaml`. En este mismo repo, #68 y #70 chocaron en `plugin.json` y `CHANGELOG.md`, porque todo PR los toca.

En ningún caso el problema era de código. Había **varios escritores sobre los mismos ficheros**, y ninguno veía lo que hacían los otros.

## Qué dice Anthropic

- **[How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)** (junio de 2025):
  - Un orquestador con subagentes supera en un 90,2 % a un solo agente, pero **en investigación**: preguntas en anchura, con líneas independientes.
  - Gasta unas 15 veces más tokens que un chat.
  - La mayoría de las tareas de programación se pueden paralelizar mucho menos que la investigación, y los agentes aún no coordinan bien entre sí en tiempo real.
- **[Building multi-agent systems: when and how to use them](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them)**:
  - Por defecto, **un solo agente**. El multiagente gasta de 3 a 10 veces más tokens.
  - Encaja con paralelismo real, contexto que no cabe en uno solo o muchas herramientas distintas.
  - **No encaja** cuando los agentes necesitan el mismo contexto o dependen unos de otros.
  - Leer en paralelo es mucho más fácil que escribir en paralelo.
- **[Building a C compiler with parallel Claudes](https://www.anthropic.com/engineering/building-c-compiler)** (febrero de 2026): el paralelo en código funcionó con **un papel o una zona propia** por agente y coordinándose con git.

## Decisión

1. **El orquestador es la sesión principal.** Lleva el hito y el orden de las issues, decide qué va en serie y qué en paralelo, y no escribe código de las zonas.
2. **Un escritor por zona.** Una zona es un conjunto de ficheros: una app, un paquete, la documentación. Dentro de una zona, las issues van una tras otra, y cada una parte de la anterior ya integrada. Solo hay paralelo entre zonas que no se tocan.
3. **Los ficheros comunes tienen un único dueño.** Son las dependencias, los lockfiles, el CI, la versión y el CHANGELOG.
   - Las subidas de dependencias van en un PR agrupado que entra antes que el resto.
   - La versión y el CHANGELOG pasan a escribirse por fragmentos (#75).
4. **Un PR, un worktree.** El worktree sirve para que dos PR no compartan carpeta. No es una forma de meter más agentes.
   - Se crea desde `origin/main` recién descargado.
   - Se bloquea mientras se usa y se borra cuando el PR entra (#61).
5. **Los subagentes solo leen.** Exploran, auditan, revisan el PR y diagnostican el CI. Nunca escriben en una rama de trabajo.
6. **Los bucles van uno por PR.** `/steward` o `/loop` vigilan el PR de su worktree y se paran cuando entra.
7. **PR pequeños que entran rápido**, con auto-merge, de modo que `main` apenas se mueve bajo cada uno.
8. **Un conflicto en un lockfile no se resuelve a mano.** Se toma el lockfile de `main` y se regenera con la instalación del gestor de paquetes.

## Qué aplica FARO hoy y qué falta

| Regla | Estado | Issue |
|---|---|---|
| Un PR por issue, con auto-merge squash | ✅ Se aplica | — |
| La rama sale de `origin/main` tras un `fetch` | ✅ Se aplica, pero no avisa si el `fetch` falla | #61 |
| `fetch` y avance seguro de `main` al iniciar sesión | ✅ Se aplica | — |
| Limpieza segura de worktrees (`.claude/worktrees`) | ✅ Se aplica | — |
| Agentes revisores de solo lectura (`revisor-*`, `auditor-faro`: sin Edit ni Write) | ✅ Se aplica | — |
| Un worktree por PR creado por FARO, con bloqueo | ❌ Falta | #61, #63 (Orca) |
| Zonas y un escritor por zona | ❌ Falta | #74 |
| Aviso de solapes con PR o MR abiertos, usando el token de la forja | ❌ Falta | #74 |
| Ficheros comunes con un único dueño; dependencias agrupadas primero | ❌ Falta | #74 |
| Versión y CHANGELOG por fragmentos | ❌ Falta | #75 |
| Bucle por PR que se para cuando el PR entra | ❌ Falta | #61 |
| Orden del hito y dependencias entre PR | ❌ Falta | #62, #56 |

## Consecuencias

- Hay menos paralelo de escritura, pero se acaban los conflictos y los rebases en cadena, y el gasto de tokens es menor.
- El paralelo de lectura (subagentes) se mantiene y se fomenta.
- Este plan se ejecuta en la sesión principal, bloque a bloque ([plan](2026-12-11-plan-flujo-integracion.md)). Cuando el aviso de solapes lo permita, se podrán abrir en paralelo los bloques que no se solapan.
