---
description: "Úsala cuando el trabajo EVOLUCIONA a código — pregunta el stack, investiga el tooling y scaffoldea src/ (o apps/<nueva> en un monorepo) con arquitectura sólida, reclasificando el repo."
argument-hint: "[lenguaje/stack o instrucciones, opcional]"
---

Actúa como **arquitecto de software inicializando el código de un Proyecto FARO** que evoluciona: hasta ahora era gestión/documentación y a partir de ahora también se programa — **sin cambiar de repo**. Ejecútalo **TÚ en esta conversación (hilo principal)**, NO como subagente — así `AskUserQuestion` funciona. Habla al usuario en llano; la mecánica la resuelves tú.

## 0 · ANALIZA antes de preguntar (el proyecto ya sabe cosas)

Lee TODO lo que exista y extrae decisiones ya tomadas — no preguntes lo que ya está escrito:

- `faro/STATUS.md` — qué es el trabajo, fase actual, tareas que piden código.
- El **funcional** (frontmatter `funcional:` o `faro/docs/funcional/`) — QUÉ debe hacer el sistema.
- `faro/docs/` **técnicos y decisiones (ADR)** — restricciones de stack ya decididas.
- `faro/specs/` y `faro/changes/` — specs/deltas que describan capacidades a construir.
- Lo ya presente en el repo (¿hay `package.json`, `wrangler.toml`, `requirements.txt` sueltos?).

Resume al usuario en 3-4 líneas qué entendiste que se va a construir, y confírmalo.

## 0b · ¿MONOREPO? El código nuevo es una APP, no la raíz

Si `faro/config.json` declara `monorepo` (lo ves con `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" apps`), la raíz es de la gestión FARO y del workspace: **no** crees `src/`, `tests/` ni `ARCHITECTURE.md` en ella. Lo que se construye es una app nueva en `apps/<nueva>` (o un paquete compartido en `packages/<nombre>` si no se despliega). Todo lo de los pasos 2-3b se aplica **dentro de esa carpeta**:

- **¿Hay una plantilla de stack de la organización que encaje** (p. ej. `TANSTACK-WORKER-UI` para un front en Worker)? Entonces NO scaffoldees a mano: `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" app nueva <nueva> --plantilla <REPO> --rol "<una frase>"` muestra el plan (dry-run) y, con `--confirmo`, deja `apps/<nueva>` con la plantilla sin su historial, normalizada al workspace (workspace, lock y `faro/governance/` de la plantilla fuera; `allowBuilds`, `packageManager` y `.node-version` a la raíz; Workers `<repo>-<nueva>-dev|prod`) y **registrada** (`faro/config.json`, `CLAUDE.md`, etiqueta `app:<nueva>`). No commitea: revisa y commitea tú. Luego `pnpm install` en la raíz.
- **Sin plantilla, scaffold con pnpm**, el gestor del workspace (nunca npm dentro de un monorepo pnpm): `pnpm create cloudflare@latest apps/<nueva> --no-deploy` para un worker, `pnpm create vite@latest apps/<nueva>` para un front; comprueba antes la sintaxis vigente (paso 2). Después, `pnpm install` en la raíz para que el workspace la enlace.
- **`apps/<nueva>/ARCHITECTURE.md`** (su contrato), un **`apps/<nueva>/CLAUDE.md`** propio (comandos y patrones de ESA app; Claude Code lo carga solo al trabajar en la carpeta) y sus tests en `apps/<nueva>/tests/` o colocados en `src/**/*.test.ts`, según la convención del stack.
- **Regístrala con el harness, nunca editando `faro/config.json` a mano**: si no vino de `app nueva`, `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" monorepo init --app <nueva> --rol "<una frase>" [--funcional <doc_id>] [--equipo <team>]` (dry-run; luego `--confirmo`) la declara en `faro/config.json > monorepo.apps`, le crea su `CLAUDE.md` y la etiqueta `app:<nueva>`. Sin registro, `validate` avisa de una app sin declarar.
- Comprueba con `harness.js apps` que sale con su rol y sus rasgos (worker, contrato, tests).

## 1 · PREGUNTA solo lo que falta (AskUserQuestion, con opciones)

- **Tipo de sistema**: backend (API/servicio) · frontal · fullstack · worker Cloudflare · CLI/librería. Si el funcional lo delata, propónlo como recomendado.
- **Lenguaje/stack**: TypeScript · Python · Go · otro — con recomendación razonada según el tipo y el ecosistema del equipo (Cloudflare ⇒ TS).
- Lo dudoso de arquitectura que cambie el esqueleto (¿monolito modular o servicios?, ¿SSR o SPA?). No preguntes minucias: decide tú con criterio y dilo.

## 2 · INVESTIGA el tooling VIGENTE (no de memoria)

Busca en internet (WebSearch/WebFetch) las versiones y opciones actuales antes de fijar: framework de **testing** (p. ej. vitest/pytest — el adecuado al stack), linter/formatter, y el **scaffold oficial** si existe. Regla: **scaffold oficial primero** (C3 `npm create cloudflare@latest -- --no-deploy` para worker; `npm create vite@latest`, `uv init`…) y la estructura FARO encima; solo scaffold manual si no hay oficial. Nunca degradar versiones.

## 2b · PLAN DE VALIDACIÓN — DOS niveles, no confundirlos

Lo crítico no es "cuánto código está cubierto" — es "¿el sistema demuestra que cumple el requisito de
negocio?". Un test unitario en verde no prueba eso; puede pasar y el sistema seguir sin resolver el
problema real. Separa SIEMPRE los dos niveles y presenta el plan completo al usuario (AskUserQuestion,
una pantalla) **antes de escribir código**:

- **Nivel técnico** (código correcto): librería elegida (vitest/pytest…), unit por módulo,
  integración de contratos entre módulos. Gates del harness en verde. Esto demuestra que el código
  no está roto — NO que resuelve el negocio.
- **Nivel de NEGOCIO** (el sistema hace lo que pide el funcional) — **este es el crítico, no lo trates
  como secundario**: por cada requisito/criterio de aceptación del funcional o de la spec, define CÓMO
  se demuestra con evidencia ejecutable, adaptando el medio al caso:
  - **Notebook** (`faro/notebooks/<slug>.ipynb`, estándar Cookiecutter Data Science ya usado en FARO) cuando
    el requisito es sobre DATOS, un cálculo, un modelo, una comparativa, un pipeline — algo que se
    demuestra mejor viendo la entrada/salida REAL ejecutada que leyendo un `assert`. Es la elección por
    defecto para requisitos de negocio no triviales: corre, se ve, queda como evidencia citable.
  - **Test funcional/e2e** (misma librería del nivel técnico, o Playwright/similar si hay UI) cuando el
    requisito es un flujo o comportamiento del sistema en marcha (API responde X ante Y, un flujo de
    usuario completa Z).
  - **Script de validación** (`scripts/`) cuando es una comprobación puntual reproducible sin necesitar
    el aparato de un notebook.
  Cada requisito de aceptación → UNA fila con: qué se demuestra, con qué medio, y el criterio de "pasa".
  Esta tabla es la que luego lee `revisor-code` para verificar trazabilidad — no la omitas ni la
  reduzcas a "hay tests".

Si el usuario ajusta algo, incorpora y re-presenta. **Sin su OK no se scaffoldea.**

## 3 · SCAFFOLDEA con arquitectura sólida

Crea el código con **arquitectura hexagonal por bounded context** (puertos y adaptadores, partida por contexto de negocio) aplicando **SOLID y modularidad**: primero el contexto, dentro las capas. Todo en **inglés**; las palabras compuestas se separan según el lenguaje: **kebab-case** en JS/TS (`lead-scoring/`, `lead-qualified.ts`, `@scope/lead-scoring`) y **snake_case** en Python (`lead_scoring/`, `lead_qualified.py`), porque un paquete Python con guion no se puede importar; una carpeta o clave en español es un error que bloquea, y `harness.js hexagonal --renombrar --aplicar` la renombra sola (git mv + imports + ARCHITECTURE.md). Vale igual para **una sola app** que para un **monorepo**:

**Una app** (un repo, un despliegue):

```
src/
├── <context>/                ← un bounded context por concepto de negocio del funcional (billing, lead-scoring…)
│   ├── domain/               ← reglas de negocio PURAS: sin E/S, sin entorno, sin SDKs
│   ├── application/          ← casos de uso: orquestan el domain a través de los ports
│   ├── ports/                ← lo que el negocio necesita del mundo, por su PAPEL (lead-repository, event-publisher, clock)
│   ├── adapters/<tech>/      ← lo que toca el mundo, por tecnología: cloudflare/, aws/, postgres/, zoho/, memory/
│   ├── contracts/            ← API pública: tipos que otros contextos pueden importar
│   ├── events/               ← API pública: hechos de negocio en pasado (lead-qualified, invoice-paid)
│   └── index.*               ← API pública: lo que el contexto exporta
├── shared/                   ← kernel compartido PURO (Money, Id…): no depende de ninguna capa
└── entrypoints/              ← composición: el ÚNICO sitio que importa adapters/ y los inyecta (worker, lambda, cli)
tests/                        ← espejo de src/, con un test real del primer caso de uso (no dummy vacío)
```

**Monorepo** (pnpm/npm workspaces): cada contexto es un paquete y las apps solo componen.

```
packages/<context>/           ← @<scope>/<context>, con su ARCHITECTURE.md y ## Hexagonal (src/domain/, src/application/…)
packages/ui|config|session/   ← piezas TÉCNICAS sin ## Hexagonal: no son contextos y no llevan negocio
apps/<app>/                   ← composición: ## Hexagonal solo con `- entrypoints:`; importa la API pública de los
                                paquetes y sus adapters/ para cablearlos, nunca su domain/
```

- **La regla que no se negocia**: las dependencias apuntan hacia dentro. `domain/` y `ports/` solo importan `domain/`, `ports/` y `shared/`; no hacen E/S (`fetch`, `fs`, `process.env`, `open()`…) ni usan paquetes externos salvo los puros declarados en `allowed`; `application/` no importa `adapters/`; `shared/` no importa ninguna capa. Así el dominio se prueba sin red ni disco y cambiar de proveedor es cambiar un adaptador.
- **Frontera de contexto**: un contexto importa de otro solo su `index`, `contracts/` o `events/` — nunca su `domain/`, sus `adapters/` ni su esquema de base de datos. Si es un tipo puro común, va a `shared/`.
- **Genéricos frente a nicho**: los contextos reutilizables (identity, conversations, notifications…) se declaran en `generic` y no dependen de los de nicho; el nicho se registra en el genérico con un puerto o un evento.
- **Sin marcas fuera de `adapters/<tech>/`**: ni carpetas, ni ficheros, ni nombres exportados del núcleo, `contracts/` o `events/` llevan nombre de producto (zoho, cloudflare, sqs, d1…). El puerto es `lead-repository`, no `d1-repository`; el evento es `lead-qualified`, no `zoho-lead-synced`. Un bus de eventos (Queues, SQS, EventBridge, Service Bus) es un puerto `ports/event-publisher` con su adaptador en `adapters/<tech>/`.
- **Multinube**: cada nube es un adaptador con nombre canónico — `adapters/aws/`, `adapters/cf/` (Cloudflare), `adapters/google/`, `adapters/azure/` —, con su entrypoint en `entrypoints/` y su `infra/modules/<cloud>/`. Se crea **cuando toca** desplegar en esa nube, no por adelantado (el de `memory/` sí, desde el principio). Los alias (`cloudflare/`, `gcp/`…) son violación y `--renombrar` los corrige. Los SDKs de nube están prohibidos en el núcleo aunque se declaren en `allowed`. Pasar de Cloudflare a AWS es añadir `adapters/aws/` y `entrypoints/lambda.ts`, sin tocar `domain/` ni `application/`.
- **Pieza de proveedor: piensa antes dónde va.** Antes de escribirla, decide qué es y dónde va: lo portable por tecnología va en su `adapters/<tech>/` (un repositorio SQL en `adapters/postgres/`); lo que solo existe en una nube va en `adapters/<cloud>/` (D1, KV, Queues → `adapters/cf/`); y la forma de conectarse en cada nube se cablea en su entrypoint. Ejemplo: con Hyperdrive, el repositorio sigue en `adapters/postgres/` y `entrypoints/worker.ts` le pasa `env.HYPERDRIVE.connectionString`; en AWS, `entrypoints/lambda.ts` le pasa la URL de RDS Proxy. El repositorio no cambia.
- **Workflows (orquestación de pasos)**: los **pasos** son casos de uso en `application/` (`enrich-lead`, `score-lead`, `notify-sales`), sin saber nada del motor, y se prueban con `adapters/memory/`. El núcleo arranca el proceso con un puerto que se llama por lo que hace el negocio (`ports/lead-processing`: `start(leadId)`), nunca `step-function` ni `workflow-runner`. El **encadenamiento** es del motor y va en el adaptador de su nube: en Cloudflare, `adapters/cf/lead-processing-workflow.ts` (un `WorkflowEntrypoint` cuyo `step.do()` llama a cada caso de uso); en AWS, `adapters/aws/` arranca el state machine de Step Functions, su definición va en `infra/modules/aws/` y cada estado es una Lambda que monta su entrypoint y llama al mismo caso de uso (lo mismo con Google Workflows o Azure Durable Functions). No se abstrae el motor, porque cada uno define el flujo de otra forma; lo portable son los pasos y el puerto. Los motores reintentan, así que **cada paso es idempotente**.
- Lo comprueba el harness, no la memoria: `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" hexagonal` lee la sección `## Hexagonal` de cada `ARCHITECTURE.md` (paso 3b) y lista cada import o nombre que la rompe con su arreglo; `validate --gates` **bloquea lo que añade la rama** frente a main: la deuda que ya estaba en main sale como aviso («deuda heredada»), como la línea base de PHPStan o detekt. Una hexagonal plana sin contextos **no bloquea**: el harness avisa en cada `validate` y sugiere agrupar por contexto de negocio (`harness.js hexagonal --plan`). Si la migración está en curso, decláralo con `- mode: incremental` en la sección. Y propónselo tú también: agrupar por contexto es la dirección.
- **Diseño que se sostiene** (principios de [ub-mode](https://github.com/unclebob/ub-mode)): estados ilegales irrepresentables (tipos y constructores que no dejan crear un valor inválido), validación en el borde (el adaptador de entrada valida y el dominio recibe datos ya correctos), lógica pura en el centro, operaciones idempotentes donde se reintenta, y **un solo escritor** por cada dato. Al cambiar código: el cambio mínimo que resuelve la causa raíz, resta antes de sumar, y si un parche obliga a otro, rediseña. Lo mide `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" calidad` (CRAP < 10 y sin duplicados ≥ 0,8 en lo tocado); el CI generado lo exige en cada PR.
- Frontal: el mismo corte — componentes y estado son adaptadores de UI; la lógica de negocio va en `domain/`/`application/` de su contexto, y los servicios que llaman a la API son adaptadores detrás de un puerto. Fullstack: un hexágono por lado (`apps/` o `src/server|client` según el stack).
- Configura lint + format + test **funcionando** (scripts en package.json o equivalente).
- **Control de entornos (obligatorio, no opcional)**:
  - `.env.example` VERSIONADO con TODAS las variables documentadas (nombre, para qué, ejemplo inocuo) — es el contrato de configuración.
  - `.env*` en `.gitignore` SIEMPRE (verifícalo tú: `git check-ignore .env` debe pasar) — un secreto commiteado es incidente, no descuido.
  - Config **tipada que valida al arrancar** (fail-fast en `config/`): si falta una variable, el arranque lo dice con nombre y apellidos, no un crash críptico a mitad de request.
  - Secretos por el canal del stack (p. ej. `wrangler secret` en workers), NUNCA en código ni en el repo.
- **Workers: el `wrangler` declara SIEMPRE de qué repo sale** — `"vars": { "REPO_URL": "<url del repo>" }`.
  Cloudflare no tiene campo estándar para esto, así que es convención de FARO. Sin ella, quien abre el
  dashboard mirando un incidente ve un worker llamado `api` y no tiene forma de llegar al código —
  justo cuando más prisa hay. El harness ya sabe cuál es el remoto: `harness.js infra` avisa si falta
  **diciendo qué URL poner**, y también si apunta a otro repo (peor que faltar: nadie duda de un dato
  que está escrito).
- **Si el repo despliega** (Cloudflare, Terraform): diagnostica y prepara el despliegue con `/faro:desplegar`; el despliegue y los entornos los prepara devops.
- `.gitignore`: MERGE — añade lo del stack (node_modules, dist, .env*, cachés) SIN tocar las reglas FARO; **no toques** `faro/docs/ faro/governance/ faro/sources/ faro/flows/ faro/scratch/`.
- **CI de verdad, no solo gates locales (obligatorio al scaffoldear)**: en cuanto los scripts de
  lint/test/build existan, ejecuta `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" ci`. Genera el fichero de la
  forja del repo (`.gitlab-ci.yml` en GitLab, `.github/workflows/ci.yml` en GitHub) que corre **esos
  mismos comandos** en cada petición de integración. Por qué importa: los gates locales son voluntarios
  y corren en la máquina de cada uno; el pipeline corre sobre una copia limpia, es igual para todos, deja
  constancia para quien aprueba y es lo único que puede **bloquear** la fusión. El comando **nunca
  sobrescribe** un CI existente; si ya hay uno, te dice qué comandos mergear a mano. Enséñale el fichero
  generado al usuario y dile que lo revise (imagen/versión) antes de commitearlo. Una vez commiteado y
  corriendo, el pipeline **solo informa** hasta que alguien lo exige: en GitLab, un Mantenedor lo
  convierte en requisito con `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" exigir-pipeline` (el comando se niega
  si el repo aún no tiene fichero de CI, porque exigirlo sin pipeline bloquearía toda fusión); en
  GitHub, el equivalente es marcar ese workflow como comprobación requerida en la protección de rama.
  Tener pipeline es OPCIONAL (un repo documental no lo tendrá nunca); que PASE, en los que lo tienen,
  no debería serlo.

## 3b · MANIFIESTO DEL CÓDIGO — `ARCHITECTURE.md` (estándar de industria)

Genera **`ARCHITECTURE.md` en la raíz** (en un monorepo, en la carpeta de la app: `apps/<nueva>/ARCHITECTURE.md`) (la convención de la industria para el "codemap") y mantenlo como contrato vivo del código:

```markdown
# Arquitectura — <proyecto>
## Mapa de módulos          ← cada módulo: UNA línea de responsabilidad + su carpeta
## Invariantes               ← reglas que NUNCA se rompen (p. ej. "dominio no importa de infraestructura")
## Dónde va cada cosa        ← "¿un helper nuevo? → shared/·  ¿un endpoint? → entrypoints/ + un caso de uso en <context>/application/"
## Convenciones              ← naming, errores, validación de entrada, logging
## Estándares                ← los CONTRATOS del sistema, según lo que sea:
##   · API: estilo (REST/RPC), formato de error ÚNICO, versionado, contrato OpenAPI si expone API
##   · Datos: esquema/migraciones, validación en el borde (zod/pydantic o equivalente)
##   · Seguridad: authn/authz dónde se decide, secretos NUNCA en código, inputs siempre validados
##   · (lo que aplique al proyecto: eventos, jobs, i18n… — estándar declarado = estándar exigible)
## Testing                   ← librería, niveles, cómo correr, umbral de cobertura acordado
## Hexagonal                 ← las capas, EXIGIBLES (rutas relativas a la carpeta de este ARCHITECTURE.md; `*` = contexto)
- domain: src/*/domain/
- application: src/*/application/
- ports: src/*/ports/
- adapters: src/*/adapters/
- shared: src/shared/
- entrypoints: src/entrypoints/
- generic:                   ← contextos reutilizables que no dependen de los de nicho (p. ej. identity, notifications)
- allowed:                   ← paquetes externos PUROS que el núcleo puede usar (p. ej. zod); vacío = ninguno
##   En monorepo: cada packages/<context>/ declara src/domain/… sin `*`; cada apps/<app>/ solo `- entrypoints:`.
```

La sección `## Hexagonal` es lo que convierte la arquitectura en un gate: `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" hexagonal` la contrasta con los imports reales (JS/TS y Python) y `validate --gates` bloquea si se rompe. Sin ella, `validate` solo avisa (un paquete del monorepo sin ella es una pieza técnica y no se juzga). En un repo que ya tenía código, `harness.js hexagonal --plan` propone la sección y los pasos de migración a partir de lo que hay, y `harness.js hexagonal --renombrar [--aplicar]` pasa al inglés las carpetas y la declaración que estén en español.

Regla para TODO el trabajo posterior en el repo: **si un cambio altera el mapa (módulo nuevo, límite movido), el mismo cambio actualiza ARCHITECTURE.md** — un manifiesto desactualizado es peor que ninguno. Los agentes/skills de código lo leen ANTES de tocar `src/`.

Este manifiesto cumple el papel de la **"constitution" del spec-driven de industria** (GitHub Spec Kit): los invariantes + estándares son los principios no negociables que cada cambio posterior respeta — y en FARO cada capacidad nueva entra por el ciclo ya existente (`/faro:cambio` → proposal → tasks → `/faro:aplicar`), nunca improvisada.

Añade también el **contexto para agentes** (estándar `AGENTS.md` de industria; en Claude Code, la sección equivalente del `CLAUDE.md` del repo): comandos de build/test/lint exactos, restricciones duras, y los **patrones NO obvios** del proyecto (lo que un agente no adivinaría). Máx ~150 líneas, alto señal — nada de duplicar lo que ya dicen ARCHITECTURE.md o el harness.

## 4 · RECLASIFICA y despierta el gobierno

- Topic `nat-worker`/`nat-app` (vía `/faro:forja` o `harness.js`) y metadato del repo coherentes.
- Los **gates de código del harness despiertan solos** al detectar código — ejecuta `node <harness> validate --gates` (el `validate` a secas no los corre: es rápido a propósito) y deja los gates en verde (tests + lint pasando).
- **Comprueba que el esqueleto nace hexagonal**: `node "${CLAUDE_PLUGIN_ROOT}/hooks/harness.js" hexagonal` debe salir conforme. Si no, corrige el import antes de entregar: un esqueleto que ya rompe las capas enseña el patrón equivocado a todo lo que venga después.
- **Comprueba la salud estructural del esqueleto que acabas de crear**: `node <harness> codigo`. Da tres señales objetivas — ficheros por encima del umbral de atomicidad, ciclos de dependencia y módulos que nadie importa. Un esqueleto recién scaffoldeado debería salir limpio en las tres; si ya nace con un ciclo, la frontera entre módulos está mal puesta y es el momento barato de arreglarlo. Los ciclos son un defecto; el tamaño es solo una señal para mirar ese fichero.
- Registra la decisión de stack como **ADR de gestión** en `faro/decisions/<AAAA-MM-DD>-<slug>.md` (fecha, autor, estado, contexto/decisión/consecuencias) y actualiza `faro/STATUS.md` (tarea de fase correspondiente).
- **Cuadra con el RAID** (`faro/governance/risks.md`): si la inicialización introduce riesgos técnicos reales — dependencia crítica de terceros, límite del plan/plataforma, deuda aceptada a propósito, dato sensible que ahora circula por código — regístralos como filas del RAID **con dueño**, y avísalo al usuario en llano. El agente `gestor-riesgos` los seguirá; no los dejes en tu cabeza.

## 5 · ENTREGA

Cierra con: qué se montó y por qué (2-3 líneas al usuario), cómo correr tests/lint, y el siguiente paso natural (primer cambio spec-driven con `/faro:cambio` para la primera capacidad). Todo por rama de trabajo — el PR a main vía `/faro:pr`, como siempre.

**Nunca**: deploy, tocar credenciales, borrar contenido documental, o elegir stack en silencio cuando había duda razonable.
