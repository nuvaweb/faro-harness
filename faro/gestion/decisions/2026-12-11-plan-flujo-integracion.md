# Plan: limpiar FARO y preparar el flujo de integración

> **Para agentes:** cada bloque es **una issue → una rama → un PR**. Antes de empezar un bloque, crea su plan detallado con TDD siguiendo la skill `superpowers:writing-plans`. Este documento fija el orden, el alcance y las decisiones; los pasos de cada bloque los pone su propio plan.

**Objetivo:** que FARO trabaje bien con agentes en paralelo: issues que se cierran solas, PR que dicen por qué no entran, worktrees que crea y limpia el harness, y un motor más pequeño donde hacerlo.

**Hito:** «Flujo de integración» (nuvaweb/faro-harness, milestone 5).

**Fecha:** 2026-12-11.

## Lo que hemos aprendido (motivo del plan)

Del proyecto orbital (GitLab) y de este propio repo, el mismo día:

1. **En orbital, ningún MR cierra su issue.** Los últimos 40 MR fusionados dicen `Refs #N` y ninguno `Closes #N`, y la causa está en FARO: `skills/pr/SKILL.md:23` recomienda `Refs #N` para «avanzar sin terminar». El código ya pone `Closes` por defecto, pero el agente sigue lo que dice la skill.
2. **Se citan issues que no existen.** Hay 8 MR con `Refs` a un número que da 404 en el proyecto, y `pr crear` no comprueba que la issue exista.
3. **Se recetó sin diagnosticar.** Se propusieron rebases y merge trains, pero lo que bloqueaba los MR eran las políticas de seguridad (`security_policy_violations`). Además el método de merge es `merge`, así que ir por detrás de `main` no bloquea nada. `pr ver` no da el motivo.
4. **Los PR de FARO estuvieron horas en rojo sin que nadie se enterara.** #68 y #70 fallaron en el CI con los tests de dominios, y `test:afectados` no los había pasado en local. Ese script solo ejecuta los tests de los dominios afectados, y un fichero nuevo sin dominio no afecta a ninguno.
5. **El motor arrastra código del ciclo antiguo** (develop, consolidar, publicar): funciones sin uso, exports que nadie importa y textos que aún mandan a develop.

## Reglas para todos los bloques

- Un PR por issue, con auto-merge squash. Nunca se hace commit directo a `main`.
- TDD: `npm run test:afectados` en verde antes de subir. Cada bloque sube la versión en `plugins/faro/.claude-plugin/plugin.json` y lo anota en `CHANGELOG.md`.
- Paridad: lo que se añada a una forja va también a la otra (`lib/forge-contrato.js`, test `forja-contrato`).
- Atomicidad: `forge-gitlab*.js` como mucho 400 líneas. `forge-gitlab.js` ya tiene 399.
- Todo fichero nuevo de `lib/` o de `test/` se declara en `.faro.json > tests.dominios`.
- Cada bloque trabaja en su propio worktree, en `.claude/worktrees/<tipo>-<N>-<slug>`, bloqueado con `git worktree lock` mientras se usa.

## Orden

| # | Bloque | Issue | Por qué va en este orden |
|---|---|---|---|
| 0 | Desbloquear #68 y #70 | #51, #58 | Ya está hecho en este plan: falta que el CI pase |
| 1 | `test:afectados` ejecuta el test de dominios si hay ficheros sin dominio | nueva | Evita que se repita lo de #68 y #70 en todos los bloques siguientes |
| 2 | Limpieza segura del motor | nueva | Menos código que tocar en los bloques 4 a 8 |
| 3 | Decisiones sobre lo antiguo (develop, migraciones, `--fase`) | nueva, pendiente de decidir | Solo se borra cuando lo decidas |
| 4 | Cierre fiable de issues | #71 (+#57) | Es lo que hoy deja issues abiertas en GitLab |
| 5 | `pr ver` con diagnóstico real y una capa común de PR/MR | #52 (+#53, #54) | Base para los bloques 6, 7 y 9 |
| 6 | Bloqueos por vulnerabilidades | #59 | Es el bloqueo real observado en orbital |
| 7 | Worktrees del harness: `rama --worktree`, bloqueo y Orca | #61, #63 | La pieza para trabajar en paralelo |
| 8 | Integración sin esperas: método de merge, rebasar solo lo necesario, dependencias nativas | #56, #55 | Necesita el diagnóstico del bloque 5 |
| 9 | Orden del hito y migraciones | #62 | Necesita las dependencias del bloque 8 |
| 10 | Niveles Ship, Show y Ask | #72 | Necesita el diagnóstico del bloque 5 |
| 11 | Rendimiento local | #60 | Puede ir en paralelo desde el bloque 2 |

Los bloques 6, 7 y 11 no dependen entre sí, así que pueden ir en paralelo, cada uno en su worktree.

## Bloque 1: los tests de dominios siempre que haga falta

- **Fichero:** `scripts/test-afectados.js`, después de calcular `r = dom.resolver(...)`. No se toca `lib/dominios.js`, porque `resolver` lo usan también los repos de trabajo.
- **Regla:** si algún fichero cambiado no tiene dominio, se añaden a la lista `test/tests-motor-dominios.test.mjs` y los propios tests nuevos no declarados. Un fichero cuenta como sin dominio si cumple una de estas condiciones:
  - Aparece en `r.sinDominio`.
  - Es un `test/*.test.mjs` sin dominio.
  - Es `.faro.json`.
- **Test:** con `cambiados = ['test/nuevo-x.test.mjs', 'plugins/faro/hooks/lib/nuevo-x.js']`, la lista de tests contiene `test/tests-motor-dominios.test.mjs` y `test/nuevo-x.test.mjs`.

## Bloque 2: limpieza segura (sin cambiar el comportamiento)

Todo lo que sigue tiene 0 llamadas desde el código de producción. Hay que comprobarlo con grep antes de borrar.

- **`lib/estado-ci.js:50-88`:** `modoValidacion`, `decidirConsolidar`, `decidirPublicar`, `MODOS` y `consultaCi`, si al final solo lo usan estas.
- **`integrarPorPeticion` (merge de develop a main):**
  - `lib/github.js:286-314` y `lib/forge-gitlab-proyecto.js:158-190`.
  - Su entrada en `lib/forge-contrato.js:8`.
  - En `lib/subir.js`: `moverRama`, `integrar`, `subirOIntegrar` y `traer`. Con ellas salen los casos de `test/subir-con-token.test.mjs:134-203`.
- **En `harness.js`:**
  - `avisarDesajusteConLaForja` y los envoltorios `templateMeta`, `tagVersionSiProcede` y `changelogTieneVersion`.
  - El comentario huérfano «CONTRATO (capa 2…)».
- **En `lib/ciclo.js`:** `planCierreDeTarea`, `promoverUnreleased` y `coherenciaCambioIssue`, que hoy solo usan los tests. Los tests que prueban otras cosas se quedan sin esos casos.
  - Ojo: el bloque 4 necesita un plan de cierre. Si sirve, se reescribe `planCierreDeTarea` sin la consolidación en lugar de borrarlo.
- **En `lib/release.js`:** `tagVersionSiProcede`, `changelogTieneVersion`, `tagearApps` y `coherenciaApps`, que eran el etiquetado de la época de `publicar`. Antes de borrarlas hay que confirmar que `scripts/release-ci.js` y el comando `release` no las usan.
- **Exports muertos:** `resumen-json FICHERO_REL`, `tareas-json DIR_REL`, `triaje SECCIONES_ADR_OPCIONALES` y el alias `ejecutarPesado`.
- **Unos 100 nombres exportados que nadie importa:** se quitan de `module.exports`, pero la función se queda.
- **`prsDeRama`:** solo lo usan los tests («lo leía consolidar»). Se borra de los dos adaptadores y del contrato.
- **Textos que todavía mandan a develop. Son bugs y van en este mismo bloque:**
  - `lib/ficha.js:160` dice «PR a develop con Closes #N».
  - `cmdPendientes` todavía imprime «PANEL DE PROMOCION».
  - La línea de uso del dispatcher todavía lista `consolidar · publicar`.
  - Comentarios en `github.js:146,209`, `forge-gitlab-proyecto.js:47-63,160,209`, `ciclo.js:131-160,475` y `github-gestion.js:193`.
- **Regex duplicadas:**
  - `/^[^/]+\/(\d+)(?:-|$)/` en `ciclo.js:72`, `ciclo.js:103` y `tarea.js:40` pasa a usar `git.issueDeRama`.
  - En `git.js:470` se usa `tarea.RE_CIERRE` en lugar de una copia.
- **Cómo se verifica:** la suite completa queda en verde, y el CHANGELOG lista lo que se ha quitado.

## Bloque 3: lo que necesita tu decisión

| Tema | Dónde | Opciones |
|---|---|---|
| Soporte de repos que siguen en develop (FARO 2.x) | `NO_WRITE_BRANCHES` (`harness.js:271`), bloques en pre-doc y pre-bash, `gitFlow` en `git.js:151-199`, `flujo.basesCandidatas` | Quitarlo, o dejarlo solo como aviso «migra a main» |
| Módulos de migración | `tareas-legacy.js`, `tareas-migracion.js`, `migrar-layout.js` y las skills `migrar-tareas` y `adoptar` | Se quitan cuando todos los repos hayan migrado |
| Alias `--fase` | `lib/flag-hito.js`, `forge-gitlab.js:156` | Quitarlo si la documentación y los agentes ya usan `--hito` |

## Bloque 4: cierre fiable de issues (#71, absorbe #57)

- **Skill `pr`:** se quita la recomendación de `Refs`. `Closes #N` pasa a ser lo normal, y `Refs` solo vale para un PR parcial, que se marca con `--parcial`.
- **`--parcial`** en `pr crear` y en `terminar`, que se lo pasa a `pr crear`. Sin `--parcial`, una `Refs` a la issue de la propia rama se convierte en `Closes`, con un aviso.
- **Que la issue exista:** cada `#N` citado se comprueba con `leerIssue` (está en las dos forjas). Si da 404, se bloquea con el motivo.
- **Que la rama y la referencia cuadren:** si el número de la rama y el de `Closes` o `Refs` no coinciden, se avisa.
- **Issues listas para cerrar:** `reconciliarTareas` y `avisosTareasDeCache` ya detectan las que están «hechas sin cerrar». Hay que comprobar que en GitLab ven los MR (es lo que pasó en orbital) y añadir `cerrar-tarea --mr` con un comentario que enlace los MR.
- **Interfaz:** `tarea.anclaDePeticion({head,titulo,cuerpo}) -> {cierra:Set, referidas:Set, anclada:bool}`, que llega con #68, más un parámetro `parcial:boolean`.

## Bloque 5: `pr ver` con diagnóstico (#52, absorbe #53 y #54)

- **Capa común**, como hace ya `forge-intencion.js`: los adaptadores devuelven datos y un solo módulo los pinta.
  - `lib/pr-diagnostico.js` (nuevo) con `diagnosticar(datos) -> {puedeEntrar:boolean, motivos:[{codigo, texto, arreglo}]}`.
  - Cada adaptador implementa `datosDeFusion(n) -> {estado, metodoMerge, porDetras, conflictos, checks:[{nombre, estado, obligatorio}], aprobaciones:{requeridas, dadas}, bloqueos:[n], politicasSeguridad:boolean, capacidades:{mergeTrain, pipelinesDeMerge, mergeQueue}}`.
- **GitLab:** `detailed_merge_status`, `merge_method`, `include_diverged_commits_count`, `/blocks`, `approval_state` y los ajustes del proyecto.
- **GitHub:** `mergeable_state`, los check-runs del sha y los rulesets (`required_status_checks`, `pull_request`).
  - Hoy #68 sale como `blocked` sin ningún motivo.
  - Las reglas piden los checks de Windows, pero no se ejecutan.
- **Nunca suponer el plan de la forja:** si una capacidad no se puede leer, se dice «no se puede leer».
- **Estos comandos pasan a la capa común:**
  - `pr ver`, `pr aprobar` y `pr mergear`: hoy están en `github-gestion.js:291-325` y en `forge-gitlab-proyecto.js:129-157`.
  - `ci jobs` y `ci log` (#53), que usarán las API de las forjas en lugar de los CLI `gh` y `glab`.

## Bloques 6 a 11

Cada uno sigue el texto de su issue, ya ampliada con lo de hoy (#59, #61 y #63, #56 y #55, #62, #72, #60). Al empezar cada bloque se escribe su plan detallado.

## Riesgos

- **Borrar algo que un repo de trabajo todavía usa.** Por eso el bloque 2 solo toca lo que tiene 0 llamadas en producción, y el bloque 3 espera a tu decisión.
- **`forge-gitlab.js` en el límite de líneas.** Lo nuevo de GitLab va en `forge-gitlab-proyecto.js` o en un módulo nuevo.
- **Que #68 y #70 entren tarde.** Los bloques 4 y 5 dependen de `anclaDePeticion` (#68), así que no se empiezan hasta que #68 esté en `main`.
