# Trabajo en paralelo con worktrees, agnóstico de la herramienta

- **Estado:** propuesta (2026-12-08)
- **Fecha:** 2026-12-08
- **Amplía:** [2026-11-16-flujo-directo-a-main](2026-11-16-flujo-directo-a-main.md) (una rama por issue, desde `origin/main`) y [2026-11-29-hexagonal-por-bounded-context](2026-11-29-hexagonal-por-bounded-context.md) (los contextos marcan qué se puede hacer en paralelo)

## Por qué

Queremos acelerar: varios agentes trabajando a la vez, cada uno en su worktree, con un coordinador que planifica y delega. El usuario puede mirar el trabajo desde Orca, VS Code o cualquier otra herramienta, y FARO no debe depender de ninguna. **FARO decide cómo se trabaja (metodología, ramas, gates); un proveedor intercambiable decide dónde se ejecuta (crear, listar y quitar worktrees).**

## Objetivos

- Un issue tiene una rama, un PR y **un worktree**. Los issues independientes avanzan a la vez.
- Un coordinador permanente en el checkout de `main`. No escribe código: elige qué se paraleliza, abre los espacios, lanza a los agentes y sigue su estado.
- El proveedor de worktrees se elige por configuración: `git` (por defecto), `claude` (el aislamiento nativo de Claude Code) u `orca`.
- Ningún trabajo se pierde por una limpieza, aunque haya varias sesiones a la vez.
- Los PRs en paralelo no chocan por la versión, el CHANGELOG ni los ficheros regenerados.

## No objetivos y antiobjetivos

- **Ramas largas de integración** (`feat/identity` con sub-ramas): no. Sería volver a `develop` con otro nombre. Lo "general" (épica, funcionalidad grande) es un **hito** y un **cambio** con su spec, nunca una rama.
- **Agent teams** (experimental): no son la base. Sus miembros comparten directorio y no tienen worktree propio.
- Comandos nuevos que dupliquen skills que ya existen (`plan`, `review`, `status`…): no. Se reutilizan `cambio`, `aplicar`, `revisar-code`, `estado`, `terminar` y `ramas`.
- FARO no configura la forja ni la herramienta externa (ver memoria *faro-no-gestiona-forja-ni-entornos*).
- Agentes que no sean de Claude Code (Codex…) como ejecutores con garantías: sin los hooks de FARO, solo los frena el CI. Se admiten, pero con esa salvedad.

## Modelo de ramas: trunk-based con ramas apiladas

| Nivel | Qué es | Dónde vive |
|---|---|---|
| General | Épica o funcionalidad grande | Hito o fase en la forja más el `cambio` (spec y tasks) |
| Enfocado | Un issue | Rama `<tipo>/<N>-<slug>`, su PR y **su worktree** |
| Dependiente | Un issue que necesita otro sin integrar | Rama **apilada**: nace de la rama del issue del que depende y su PR apunta a ella |
| Coordinador | Sesión principal | Checkout de `main`, solo planifica y delega |

Las tareas `[P]` de un mismo issue **no** comparten worktree con commits concurrentes, porque comparten el índice de git. O el coordinador del issue hace los commits, o cada `[P]` va en un worktree hijo que se integra en la rama del issue.

## Lo que da Claude Code (documentación oficial, comprobado el 2026-12-08)

- **Hook `WorktreeCreate`.** Sustituye la creación de worktrees de git en `--worktree`, `EnterWorktree`, subagentes con `isolation: worktree`, workflows y sesiones en segundo plano. Recibe `name` y devuelve la ruta (última línea de stdout). **Es el punto de enganche agnóstico.** Limitaciones:
  - Con `--worktree --tmux`, el hook del plugin no corre (el worktree se crea antes de cargar los plugins).
  - No procesa `.worktreeinclude`.
- **Hook `WorktreeRemove`.** Solo se dispara al quitar un worktree creado por el hook, **no al terminar un subagente**. La limpieza tras los subagentes sigue siendo de FARO. Claude Code nunca borra la rama: si la crea el hook, la borra el hook.
- **`isolation: worktree` en agentes.** El worktree nace de la rama por defecto del remoto, o de `HEAD` con `worktree.baseRef: "head"`. No se puede elegir una rama concreta por agente, así que **para las ramas apiladas hace falta el hook**. En un agente de plugin se ignoran los campos `hooks`, `mcpServers` y `permissionMode`.
- **`SubagentStart`** no bloquea, pero aporta contexto. **`SubagentStop`** puede retener al agente. **`PreToolUse` sobre `Agent`** puede denegar.
- **`userConfig`** en `plugin.json` y **`${CLAUDE_PLUGIN_DATA}`** para el estado persistente.

Fuentes: code.claude.com/docs/en/hooks.md, /sub-agents.md, /worktrees.md, /agent-teams.md, /plugins/manifest-reference.md, /common-workflows.md.

## Diagnóstico del plugin (3.8.1)

Riesgos que hay que corregir **antes** de paralelizar:

1. **La limpieza puede borrar un worktree recién creado por otro agente.** `worktrees.js` (`clasificar`) considera "integrado" un worktree limpio cuyo HEAD está en la base, y uno recién creado cumple las dos cosas. `enUso` solo protege el worktree del propio proceso. Por eso el `SessionStart` o el `SubagentStop` de otro agente lo borra. Además, no ve los worktrees que están fuera de `.claude/worktrees/`.
2. **`pre-bash` lee la rama del checkout principal (`ROOT`), no la del `cwd` del hook.** En un worktree puede dar un falso "commit en main" o dejar pasar uno real.
3. **`harness.js rama` cambia de rama en el mismo checkout.** No sabe crear worktrees y, si la rama está abierta en otro worktree, el `git switch` falla en silencio.
4. **Cada PR toca `plugin.json` y `CHANGELOG.md`** (el bump va en el PR), y `terminar` regenera y commitea `ESTADO.md` y `gestion/resumen.json`. Dos PRs en paralelo chocan siempre.
5. **No hay registro de qué sesión o agente ocupa cada worktree o issue.** Las cachés en `CLAUDE_PLUGIN_DATA` (`rutaObservado` y la caché de tareas) se escriben sin escritura atómica.
6. **No existe sección de configuración** para el proveedor, la ruta ni la concurrencia. `flujo` tampoco aparece en `faro-schema.json`.

## Diseño

### Puerto de espacios (`hooks/lib/espacios.js`)

Contrato: `crear({ issue, rama, base })` → `{ ruta, rama }` · `listar()` · `estado(ruta)` · `quitar(ruta)`. Adaptadores en `hooks/lib/espacios/`:

- `git`: `git worktree add -b <rama> <ruta> <base>`. La ruta sale de la configuración y por defecto es `.claude/worktrees/<N>-<slug>`.
- `claude`: deja que cree Claude Code (comportamiento actual) y FARO solo registra y limpia.
- `orca`: llama a la CLI de Orca si está instalada; si no, avisa y usa `git`. Correspondencia con la CLI de Orca 1.4.299, comprobada en su ayuda:
  - `crear` → `orca worktree create --name <N>-<slug> --branch <tipo>/<N>-<slug> --base-branch <origin/main | rama padre> --issue <N> --parent-worktree <coordinador> --setup run [--agent claude --prompt "<ficha>"] --json`. Si no se pasa `--branch`, Orca pone su propio prefijo y la rama incumple la convención de FARO.
  - `listar`/`estado` → `orca worktree ps --json` (o `worktree list --json`).
  - `quitar` → `orca worktree rm --worktree id:<repoId>::<ruta> --json`, solo después de que FARO aplique sus reglas. Nunca con `--force`.
  - Orca tiene su propia orquestación (`orchestration run-create`, `task-create`, `worker-start`, mensajes `merge_ready`) y reglas de limpieza (`workspace cleanup`). FARO **no** las usa como núcleo, porque lo acoplarían a Orca. Como mucho, un adaptador de agentes futuro podría avisar al coordinador con `merge_ready`.

- `herdr`: `herdr worktree create --cwd <repo> --branch <tipo>/<N>-<slug> --base <ref> [--path <ruta>]` · `herdr worktree list` · `herdr worktree remove --workspace <id>`, nunca con `--force`. Licencia Apache-2.0, Windows nativo (herdr.dev/tui/docs/cli-reference, /windows-beta). No borra la rama: la borra FARO si está integrada.
- **VS Code, Cursor, Windsurf, JetBrains y cualquier otro IDE**: no exponen una CLI para crear worktrees (VS Code lo hace desde su interfaz y la Agents window; ruta y nombre de rama no documentados). No necesitan adaptador: se usa `git` para crear y la plantilla `abrir` de la configuración para abrir la carpeta (`"code {ruta}"`, `"cursor {ruta}"`…).

**Principio: FARO reconoce los worktrees, no los posee.** La fuente de verdad es git (`git worktree list --porcelain`, la rama `<tipo>/<N>-<slug>` y `git worktree lock`), no el estado interno de ninguna herramienta. Un worktree creado a mano, desde la interfaz de VS Code o desde Orca o Herdr cuenta igual si su rama sigue la convención. Por eso cambiar de herramienta no rompe nada, y las herramientas sin adaptador funcionan desde el primer día. Los adaptadores solo aportan comodidad: crear el worktree y lanzar el agente en un paso, y el árbol padre/hijo en la interfaz.

Las reglas de seguridad son del núcleo, no del adaptador: nunca se quita un worktree sucio, con la rama sin integrar o bloqueado.

### Registro de ocupación: `git worktree lock`

Al crear, FARO ejecuta `git worktree lock --reason "faro #<N> <sesión>"`. Es nativo de git y visible para cualquier herramienta (Orca, VS Code, git a pelo), y además `git worktree remove` se niega a quitar un worktree bloqueado. Se desbloquea al integrar o con `ramas --purge`. La limpieza solo quita los **desbloqueados, limpios e integrados**, y además exige una antigüedad mínima para cubrir los worktrees que no se crearon con FARO.

### Hooks nuevos en `hooks/hooks.json`

- `WorktreeCreate` → `harness.js espacio crear --nombre <name>`. Si el coordinador reservó un issue (ver abajo), crea `<tipo>/<N>-<slug>` desde su base (`origin/main` o la rama de la que depende) con el proveedor configurado y devuelve la ruta. Sin reserva, se comporta como Claude Code: rama por defecto.
- `WorktreeRemove` → `harness.js espacio quitar`. Aplica las reglas del núcleo y borra la rama solo si está integrada.
- `PreToolUse` sobre `Agent` → si el prompt lleva `faro:issue=<N>`, escribe la **reserva** (fichero atómico en `CLAUDE_PLUGIN_DATA`) que consume el siguiente `WorktreeCreate`. **Hay que validar** si el payload de `WorktreeCreate` permite emparejar reserva y agente sin depender del orden.
- `SubagentStart` → inyecta la ficha del issue (`harness.js ficha <N>`) como `additionalContext`.

Para trabajar fuera de Claude Code (abrir el worktree en Orca o VS Code a mano): `harness.js espacio crear --issue <N> [--sobre <rama>]` imprime la ruta, y la sesión que se abra allí aplica FARO con normalidad.

### Coordinador (modo de `aplicar`, sin comando nuevo)

1. Lee el `cambio` y sus issues.
2. Clasifica cada issue como independiente o dependiente. Se apoya en los bounded contexts (`dominios`) y en las rutas de la ficha.
3. Lanza hasta `espacios.maxConcurrente` agentes (por defecto 3, en línea con el límite de la skill `delegacion`), cada uno con `faro:issue=<N>`.
4. Sigue su estado con `espacio listar`, que cruza worktree, lock, rama y PR.
5. Cada agente termina con `terminar` dentro de su worktree. El coordinador no integra: lo hace el CI con el merge automático.

### Ramas apiladas

- `harness.js rama --issue <N> --sobre <rama>` (y `espacio crear --sobre`). `terminar` abre el PR con base en la rama de la que depende.
- Cuando entra la rama base, GitHub reorienta el PR hacia `main` al borrar la rama de la que dependía. FARO ofrece `sincronizar --pila`, que ejecuta `git rebase --update-refs origin/main`.

### Versión y ficheros regenerados sin conflictos

- **Fragmentos por PR:** cada PR añade `cambios/<N>-<slug>.md` con su tipo Conventional y el texto para el CHANGELOG. Nunca tocan la misma línea.
- **El CI publica:** al integrar en `main`, el job `release` agrega los fragmentos, calcula el bump, actualiza `plugin.json` y `CHANGELOG.md`, crea el tag y borra los fragmentos. **Hay que decidir** entre que el job haga commit directo a `main` con `GITHUB_TOKEN` (necesita excepción en la protección) o que abra un PR de release que se integre solo.
- `ESTADO.md` y `gestion/resumen.json` **no se commitean en las ramas de trabajo**: se regeneran en `main`, en el CI o en la sesión del coordinador. `terminar` marca los `[x]` solo en `gestion/tareas/<N>.json`, que es uno por issue.

### Gestión del proyecto (`faro/gestion/`) en paralelo

FARO sigue gobernando specs, tareas, riesgos, requisitos, KPIs, decisiones y aprendizajes. Lo que cambia es **quién escribe cada fichero**:

| Tipo | Ficheros | Quién escribe |
|---|---|---|
| **Uno por unidad** (no chocan) | `tareas/<N>.json`, `cambios/changes/<slug>/` (proposal, delta, tasks), `decisions/<fecha>-<slug>.md`, informes con fecha y slug | El agente de su worktree, dentro de su PR |
| **Registro compartido** (chocan siempre) | `risks.md`, `requisitos.md`, `kpis.md`, `cambios/specs/<capacidad>/spec.md` (al archivar un cambio), `monorepo-plan.json`, `ESTADO.md`, `resumen.json` | **Solo el coordinador**, desde `main`, en su propio PR y en serie |
| **Con número correlativo** | `aprendizajes/AP-NNN-<slug>.md` | Dos worktrees cogerían el mismo número. El agente lo deja sin número (`AP-<N>-<slug>`, con el issue) y el coordinador lo numera al consolidar |

Un agente que detecta un riesgo, un requisito nuevo o un aprendizaje **no edita el registro**: lo apunta en la sección «Para el coordinador» de su PR (o en `tareas/<N>.json`). Tras integrar, el coordinador consolida en un PR de gestión y archiva los cambios terminados, uno detrás de otro (`archivar` fusiona el delta en la spec de la capacidad). Un gate de `pre-doc` avisa si, desde un worktree, se edita un registro compartido.

### Superpowers y otros plugins de proceso

Superpowers (7.0.2) ayuda en el cómo (brainstorming, planes, TDD, revisión), pero sus valores por defecto chocan con FARO en tres puntos. Su propia regla dice que las instrucciones del proyecto mandan sobre sus valores por defecto, así que FARO las fija en el contexto de sesión:

- **`using-git-worktrees`** crea los worktrees en `.worktrees/` con el nombre de rama que elija. En un repo FARO se usan la ruta y la convención de `espacios` (o `harness.js espacio crear`). Aunque no se haga, FARO reconoce el worktree por su rama, porque git es la fuente de verdad.
- **`finishing-a-development-branch`** ofrece "Merge locally" a la base. En FARO nunca: siempre `terminar` → PR → CI → merge automático. El hook ya bloquea el commit directo a `main`; el contexto de sesión lo dirá antes de que se intente.
- **`writing-plans` y `brainstorming`** guardan en `docs/superpowers/`. FARO ya los redirige a `faro/gestion/cambios/changes/<cambio>/` (`harness-manifest.json`, `plugin_superpowers`). Se mantiene.

### Grafo de conocimiento en paralelo

El grafo se construye solo, sin que lo lance el asistente: los hooks `grafo-hook leer/pre/post` lo actualizan de forma incremental en segundo plano. Cada checkout guarda su índice en `faro/.cache/grafo.json` y tiene su propio lock. Que cada worktree tenga su grafo es correcto, porque cada uno tiene su propio código. El fallo está en el arranque: un worktree nuevo empieza sin índice y lo construye entero, así que con tres agentes se construye tres veces. **Arreglo (fase 2):** `espacio crear` copia el índice del checkout principal al worktree nuevo, y la construcción incremental solo reprocesa lo que difiere. Los aprendizajes que mina el grafo siguen la regla de los registros compartidos: sin número correlativo en el worktree.

### Worktrees que Claude crea por su cuenta (caso real, 2026-12-08)

En `web-analizer`, una sesión de Claude creó dos worktrees con `git worktree add` dentro de **su scratchpad temporal** (`H:/tmp/claude/.../scratchpad/{deuda,integrar}`). Orca solo lista los de su carpeta (`H:/Orca/workspaces/<repo>/`) y los ocultó ("Ocultando 1 worktree detectado"). Uno de ellos (`refactor/110-…`) no estaba publicado: el trabajo vivía solo en una carpeta que se limpia sola. De ahí salen tres reglas:

- **Claude no crea worktrees a mano.** Los crea por `WorktreeCreate` (agentes con `isolation: worktree`, `--worktree`), y ese hook lo atiende FARO: ruta según `espacios.ruta` (la de Orca si la herramienta es Orca, así aparecen en su barra lateral) y rama `<tipo>/<N>-<slug>`.
- **Se reconocen los ajenos.** `worktrees.js` ya reconoce cualquier worktree con rama de FARO esté donde esté. El arranque avisa de los que están en una carpeta temporal y de los que tienen trabajo sin publicar, con el comando para moverlos (`git worktree move`) o publicarlos. Nunca se borran solos.
- **Sin publicar = riesgo.** Una rama de trabajo se publica al crearla (`rama` ya lo hace), también dentro de un worktree.

### Principios que gobiernan todo esto (pedidos el 2026-12-08)

- **Sin restricciones de edición propias.** FARO no bloquea ni pregunta al editar ni al ejecutar: las guardas están apagadas por defecto (#22) y solo rigen los permisos de Claude Code. `FARO_GUARDAS=on` las enciende para quien las quiera.
- **Avisar y seguir, no frenar.** El análisis (`analizar`, `revisar-spec`, `pr crear`) siempre valora el riesgo y el cumplimiento (RGPD, AI Act si hay IA, seguridad, RAID), señala **qué riesgo y qué fichero afectado**, y añade al cambio los riesgos y las validaciones que hacen falta. Solo bloquea lo que de verdad es bloqueante (p. ej. un uso de IA prohibido). Que falte una sección no frena: se completa y se avisa.
- **Estados coherentes y validados.** `STATUS.md` se genera de `tasks/<N>.json`, y estos se reconcilian con los issues y con los worktrees vivos (`git worktree list` + lock), así que un agente nunca ve un estado que contradiga al de la forja.
- **Grafo y aprendizajes en cada worktree.** El grafo se siembra desde el principal al crear el espacio (fase 2), y `aprender` funciona igual dentro de un worktree: lee los aprendizajes del índice sembrado y propone los nuevos sin número hasta que el coordinador los integra.
- **Reducir deuda técnica y diseño hexagonal.** El análisis de cada cambio sitúa el código en núcleo de negocio, puertos y adaptadores (conectores), y señala el acoplamiento a un proveedor concreto como deuda (enfoque portable). Es un aviso con el fichero afectado, no un bloqueo.

### Rama por defecto: siempre `main`

`flujo.js` ya usa `main` por defecto (`rama_principal: 'main'`). `develop` solo aparece como último recurso para repos heredados. Quedan restos del flujo anterior que eligen o sugieren `develop` antes que `main`, y se corrigen en la fase 0:

- `remoto-arranque.js` (`pendientesEnRemoto`) busca `origin/develop` **antes** que `origin/main`.
- `forge.js:128` pone `"base":"develop"` en el ejemplo para abrir un PR.
- `tarea.js:117` escribe `develop` cuando el evento no trae base.
- `git.js` (integración contra `develop`) y `harness.js` (mensajes «INTEGRACION» si la rama es `develop`).

Regla: la base es `flujo.rama_principal` (por defecto `main`). `develop` no se propone nunca; solo se reconoce para no romper repos heredados.

### Asistente (`iniciar` / `adoptar`)

Hoy el asistente solo añade `.claude/worktrees/` al `.gitignore`. Cuando existan las piezas, dejará activado:

- la sección `espacios` en `faro/config.json`, con el proveedor detectado (`git` por defecto; `orca`/`herdr` si su CLI responde);
- `faro/.cache/` en el `.gitignore`;
- la protección de `main` comprobada, no configurada, porque FARO no gestiona la forja;
- el contexto de sesión con las reglas de Superpowers.

### Configuración (`faro/config.json > "espacios"`)

```json
{
  "espacios": {
    "proveedor": "git",
    "ruta": ".claude/worktrees",
    "abrir": "code {ruta}",
    "maxConcurrente": 3
  }
}
```

Prioridad: entorno (`FARO_ESPACIOS_PROVEEDOR`…) > repo > defecto, como en `flujo`. Se documenta en `faro-schema.json` (nota + enum de proveedores) junto con `flujo`, que aún no aparece. La ruta global del usuario (p. ej. una carpeta en `H:`) va en `userConfig` del plugin, no en el repo, porque es de la máquina.

## Plan por fases (un issue y un PR por fase)

| Fase | Entregable | Por qué en este orden |
|---|---|---|
| 0 | **Seguridad.** Limpieza que respeta `lock` y antigüedad y ve los worktrees fuera de `.claude/worktrees/`; `pre-bash` con `payload.cwd`; `rama` que comprueba el `switch` y detecta la rama abierta en otro worktree; caché de tareas y `rutaObservado` con escritura atómica; quitar los restos que proponen `develop` antes que `main` (ver «Rama por defecto»). | Sin esto, paralelizar pierde trabajo |
| 1 | **Versión por fragmentos**; `ESTADO.md`/`resumen.json` fuera de las ramas de trabajo (ya se generan desde `tareas/*.json`: la verdad está en el JSON, una tarea por fichero, y el agente consulta su registro, no ESTADO); el coordinador los regenera en `main`; aviso al editar un registro compartido desde un worktree; `AP-<N>` sin número correlativo; reglas de Superpowers en el contexto de sesión. | Sin esto, cada PR paralelo choca |
| 2 | **Puerto `espacios`**, adaptadores `git` y `claude`, `harness.js espacio`, sección de configuración y registro con `lock`. | La base agnóstica |
| 3 | **Hooks `WorktreeCreate`/`WorktreeRemove`/`SubagentStart`** y reserva por `PreToolUse(Agent)`. | Los subagentes nacen en la rama del issue |
| 4 | **Coordinador** en `aplicar` y skill `delegacion` actualizada. | Paralelismo real |
| 5 | **Ramas apiladas** (`--sobre`, PR con base en la rama padre, `sincronizar --pila`). | Los issues dependientes ya no esperan |
| 6 | **Adaptadores `orca` y `herdr`**, opcionales y detectados; plantilla `abrir` para cualquier IDE. | Solo cuando lo anterior funcione con `git` |

Cada fase lleva sus tests, en la línea de `test/worktrees-limpieza.test.mjs` y `test/hooks-en-worktrees.test.mjs`. El test que hoy da por bueno el borrado de un worktree recién creado cambia de expectativa en la fase 0.

## Preguntas abiertas

1. Release en el CI: ¿commit directo a `main` con excepción en la protección, o PR de release automático?
2. ¿El payload de `WorktreeCreate` permite emparejar la reserva con el agente que la pidió? Si no, la reserva se consume por orden (FIFO) y se bloquea mientras dura.
3. Ruta por defecto de los worktrees: ¿dentro del repo (`.claude/worktrees`) o global en `userConfig`?
4. ~~¿Qué expone la CLI de Orca para crear, listar y quitar worktrees?~~ Resuelta: ver el adaptador `orca`. Admite rama base (`--base-branch`), así que también sirve para las ramas apiladas.
