# Plan de implementación: hexagonal por bounded context

> **Para agentes:** sub-skill requerida: superpowers:executing-plans (o subagent-driven-development). Pasos con casillas `- [ ]`.

**Objetivo:** `harness.js hexagonal` exige que el código esté partido por contextos de negocio, con nombres en inglés y sin nombres de producto en el núcleo, y la skill `code` lo scaffoldea así.

**Arquitectura:** el dominio `lib/hexagonal.js` (puro) gana comodines de contexto, la capa `shared` y cuatro reglas nuevas (frontera, producto, genérico/nicho y nombre). Recibe por `opciones` lo que solo sabe el cableado (paquetes de contexto del monorepo y genéricos). `harness.js` mide también los paquetes con contrato.

**Stack:** Node (CommonJS), `node:test`.

**Diseño:** [2026-11-29-hexagonal-por-bounded-context.md](2026-11-29-hexagonal-por-bounded-context.md)

## Restricciones globales

- Carpetas de capa en inglés: `domain`, `application`, `ports`, `adapters`, `shared`, `entrypoints`. En español (`dominio`, `aplicacion`, `aplicación`, `puertos`, `adaptadores`, `compartido`, `entradas`, `composicion`, `composición`) es un error de declaración.
- Nubes que siempre son producto, con nombre canónico en `adapters/`: `aws`, `cf`, `google`, `azure` (alias `cloudflare`, `gcp`, `google-cloud`, `gcloud`, `amazon`, `microsoft-azure` → violación con su renombrado).
- Tecnologías de adaptador que no son producto: `memory`, `in-memory`, `local`, `node`, `fake`, `stub`, `mock`, `test`.
- Nombre de contexto: `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`.
- API pública de un contexto: `index.*`, `contracts/**`, `events/**`.
- `lib/hexagonal.js` sigue siendo puro (lo comprueba el test «motor»).
- Mensajes en español; claves de la declaración en español o en inglés.

## Foco de revisión

- Repo con hexagonal plana en inglés (`src/domain/`): no conforme por falta de contextos, salvo que sea un paquete de contexto. Test en las tareas 1 y 5.
- Import a la raíz de otro contexto (`../billing`, `../billing/index`): permitido. Test en la tarea 2.
- Palabra de producto dentro de un identificador compuesto (`zohoClient.ts`, `zoho-client.ts`): detectada; `cloudflared` o `awsome` no lo son. Test en la tarea 3.
- Python: `from billing.domain import x` desde `leads`: violación de frontera. Test en la tarea 2.
- Paquete de monorepo sin `## Hexagonal`: no se juzga. Test en la tarea 5.

---

### Tarea 1: comodines de contexto, `shared` y carpetas en inglés

**Ficheros:** modificar `plugins/faro/hooks/lib/hexagonal.js`; test `test/hexagonal-contextos.test.mjs` (nuevo); actualizar `test/hexagonal.test.mjs` y `test/hexagonal-ingles.test.mjs` a carpetas en inglés (las claves pueden seguir en español).

**Interfaces que produce:**
- Capa interna `compartido` (clave `shared` o `compartido`; carpeta `shared`), en `CAPAS`, `PURAS` y el núcleo. `PERMITIDO`: dominio y puertos → `+compartido`; aplicacion → `+compartido`; compartido → `[compartido]`.
- Las entradas declaradas admiten `*` como segmento completo (contexto).
- `contextoDe(rel, decl) -> string|null`: lo que casa con el `*` de la entrada más larga.
- `leerDeclaracion` también lee `generic` (alias `genericos`) en `d.genericos: string[]`, y añade a `d.errores` una línea por cada ruta declarada con un segmento en español: «carpeta en español: `src/*/dominio/` → `src/*/domain/`».
- `comprobar` devuelve además `contextos: boolean` (alguna entrada declarada con `*`).
- Si `!contextos` y no es `opciones.esPaqueteContexto`: error de declaración «sin bounded contexts: parte el código por contexto de negocio (src/<context>/domain/…); propuesta: harness.js hexagonal --plan» (bloquea).

- [ ] Tests: `src/*/domain/` reconoce `src/leads/domain/a.ts` como dominio del contexto `leads`; `shared` importado desde domain es conforme y `shared` → domain es una violación; la declaración con `src/dominio/` da el error con su renombrado y `conforme:false`; las claves en español con carpetas en inglés son conformes; plano en inglés: `contextos:false` y `pintar` lleva el aviso.
- [ ] Ejecutar `node --test test/hexagonal*.test.mjs`: falla.
- [ ] Implementar.
- [ ] Ejecutar: pasa.
- [ ] Commit `feat(hexagonal): contextos con comodín, capa shared y carpetas en inglés`.

### Tarea 2: frontera entre contextos, genéricos y nombre

**Ficheros:** `lib/hexagonal.js`; test `test/hexagonal-contextos.test.mjs`.

**Interfaces:** `comprobar(decl, ficheros, opciones = {})`, con `opciones.genericos: string[]` (se une a `decl.genericos`).

- Import interno cuyo destino está en una capa de otro contexto (`contextoDe` distinto y no nulo) y que no pasa por `contracts/` o `events/` tras la raíz del contexto: violación `«<ctxA> → interior de <ctxB>»`. Arreglo: «importa de <ctxB>/index, <ctxB>/contracts/ o <ctxB>/events/; si es un tipo puro común, a shared/». Se evalúa antes de la regla de capas y, si viola, no se evalúa más.
- El origen está en un contexto genérico y el destino (interior o público) en uno que no lo es: violación `«genérico <a> → nicho <b>»`.
- Cada contexto que no cumple el patrón de nombre: una violación por contexto (`rel` = su primer fichero, `linea` 1), «contexto con nombre no estándar».
- La raíz de un contexto (`src/billing`, `src/billing/index`) cae fuera de las capas: se permite, pero cuenta para la regla de genéricos. Para saber su contexto, se casa contra la entrada quitando su último segmento.

- [ ] Tests: `src/leads/application/x.ts` importa `../../billing/domain/invoice` → violación de frontera; importa `../../billing` y `../../billing/contracts/invoice` → conforme; Python `from billing.domain import x` en `src/leads/application/x.py` → violación; con `generic: billing`, `src/billing/application/a.ts` que importa `../../leads` → violación genérico→nicho, y al revés es conforme; el contexto `Leads_Old` → violación de nombre.
- [ ] Rojo → implementar → verde → commit `feat(hexagonal): frontera entre contextos, genéricos y nombres`.

### Tarea 3: sin nombres de producto en el núcleo

**Ficheros:** `lib/hexagonal.js`; test `test/hexagonal-contextos.test.mjs`.

- `productosDe(decl, ficheros) -> Set<string>`: las `NUBES`, más el primer segmento tras la carpeta de `adapters` en cada fichero de adaptador que esté en una subcarpeta, salvo los genéricos de la restricción global. Todo en minúsculas.
- En los ficheros de las capas núcleo (dominio, aplicacion, puertos, compartido), cada segmento de `rel` (el nombre del fichero sin extensión) se trocea por `-`, `_`, `.` y por los cambios de minúscula a mayúscula. Si un trozo, o el segmento entero, es un producto: una violación por fichero `«<capa> con nombre de producto»` (detalle: el producto; línea 1). Arreglo: «nómbralo por su papel en el negocio (p. ej. lead-repository) y deja «<p>» solo en adapters/<p>/». Se aplica también en la hexagonal plana.

- [ ] Tests: hay `src/leads/adapters/zoho/repo.ts`; entonces `src/leads/ports/zoho.ts`, `src/leads/domain/zohoClient.ts` y `src/zoho/domain/a.ts` violan; `src/leads/ports/lead-repository.ts` no viola; `src/x/domain/cloudflared.ts` no viola y `src/x/domain/aws-bucket.ts` sí; `adapters/memory/` no convierte `memory` en producto.
- [ ] Rojo → implementar → verde → commit `feat(hexagonal): sin nombres de producto en el núcleo`.

### Tarea 4: `planMigracion` por contextos

**Ficheros:** `lib/hexagonal.js`; actualizar `test/hexagonal-ingles.test.mjs`.

- La sección propuesta: `- domain: <raiz>*/domain/`, `application`, `ports`, `adapters` con `*`, `- shared: <raiz>shared/`, `- entrypoints: <comp>`, `- generic:`, `- allowed:`.
- El primer paso pasa a ser: «Parte el código por contexto de negocio: <raiz><context>/{domain,application,ports,adapters/<tech>}/ con nombres en inglés y kebab-case (billing, leads). Los contextos y los puertos se nombran por su papel, nunca por producto; el producto solo en adapters/<tech>/». Se mantiene el renombrado de carpetas en español.

- [ ] Tests: la sección casa con `/- domain: src\/\*\/domain\//` y `/- shared: src\/shared\//`, y un paso menciona `kebab-case`.
- [ ] Rojo → verde → commit `feat(hexagonal): plan de migración por contextos`.

### Tarea 5: monorepo, contexto = paquete

**Ficheros:** `plugins/faro/hooks/harness.js` (`hexagonalBases`, `hexagonalDe`, `hexagonalEnValidate`) y `lib/hexagonal.js`; test `test/hexagonal-monorepo.test.mjs` (nuevo, con un repo temporal como `test/monorepo-apps.test.mjs`).

- `hexagonalBases()` en monorepo: apps con contrato, más paquetes (`tipo === 'paquete'`) con `ARCHITECTURE.md`. Cada base lleva `paquete` (el `name` de su `package.json`).
- `opciones.paquetesContexto: { '<nombre npm>': '<contexto>' }`: los paquetes con `## Hexagonal` declarada. `opciones.genericos`: la unión de los `generic` de todas las bases. El contexto de un paquete es su carpeta.
- En `comprobar`, un import con el nombre de un paquete de contexto (o que empieza por ese nombre seguido de `/`) es «interno de otro contexto»: se permite el nombre a secas o seguido de `/contracts` o `/events`; otra ruta profunda es una violación de frontera, y se aplica la regla de genéricos. No cuenta como paquete externo.
- Un paquete de contexto cuyo `name` no acaba en `/<carpeta>` (ni es igual a ella): error de declaración «el paquete debe llamarse @<scope>/<carpeta>».
- App de composición: si la declaración no tiene ninguna capa, pero sí `entrypoints`, el error «no declara dominio» y el de «sin bounded contexts» no aplican (`comprobar` devuelve `composicionPura: true`). Sus imports de paquetes de contexto permiten la raíz, `contracts`, `events` y `adapters/…`; `domain`, `application` y `ports` profundos son una violación «app → interior de <ctx>». El nombre de la app debe cumplir el patrón kebab-case y no ser un producto (las nubes).
- `hexagonalEnValidate`: avisa (warn) si `!contextos` en una base que no es un paquete de contexto. Cambia «declaración incompleta» por «declaración con errores».

- [ ] Tests: el monorepo con `packages/billing` (`@acme/billing`, con hexagonal) y `packages/leads` (`@acme/leads`): `leads/src/application/x.ts` que importa `@acme/billing/src/domain/x` → violación; `@acme/billing/contracts` → conforme; `packages/ui` sin contrato no aparece; `packages/billing` con `name: "@acme/facturas"` → error de declaración. El comando es `harness.js hexagonal --json`.
- [ ] Rojo → implementar → verde → commit `feat(hexagonal): en monorepo, cada contexto es un paquete`.

### Tarea 5b: renombrado automático

**Ficheros:** crear `plugins/faro/hooks/lib/hexagonal-renombrar.js` (puro); añadir `aplicarRenombrado` a `lib/hexagonal-fuentes.js`; `harness.js` (`cmdHexagonal`, opción `--renombrar [--aplicar]`); test `test/hexagonal-renombrar.test.mjs`.

**Interfaces:** `planRenombrado(arquitectura: string, ficheros: [{rel, lenguaje, imports}], existentes: Set<string>) -> { movimientos: [{de, a}], omitidos: [{de, a, motivo}], ediciones: [{rel, linea, de, a}], arquitectura: string|null, aMano: [{rel, linea, spec}] }`. Un movimiento es el directorio más corto cuyo último segmento está en el mapa español→inglés. Las ediciones sustituyen el spec exacto en esa línea, y el `rel` de la edición es la ruta ya movida.

- [ ] Tests: `src/dominio/a.ts` y `src/adaptadores/db.ts` con `import '../dominio/a'` → movimientos `src/dominio→src/domain` y `src/adaptadores→src/adapters`, y la edición de `src/adapters/db.ts` a `'../domain/a'`; Python `from src.dominio.a import x` → `src.domain.a`; con `src/domain` ya existente → omitido; `import '@/dominio/a'` → `aMano`; la sección reescrita dice `- domain: src/domain/`. Comando: sin `--aplicar` no cambia el árbol (`git status` limpio); con `--aplicar` en un repo temporal deja `hexagonal` sin errores de carpeta en español y se niega si el árbol está sucio.
- [ ] Rojo → implementar → verde → commit `feat(hexagonal): renombrado automático de carpetas en español`.

### Tarea 6: skills, agentes, decisión multinube y versión

**Ficheros:** `plugins/faro/skills/code/SKILL.md` (árbol del paso 3, reglas, plantilla `## Hexagonal` y nota de monorepo: `packages/<context>` = `@<scope>/<context>`, y un paquete sin contexto solo para piezas técnicas: ui, config, session), `plugins/faro/agents/revisor-code.md` y `revisor-code-worker.md` (carpetas en inglés y las reglas nuevas como bloqueantes, más la regla «no entrar en el esquema de datos de otro contexto», que vigila el revisor), `plugins/faro/skills/desplegar/SKILL.md` si nombra carpetas, la decisión multinube (líneas 224-237: el árbol por contexto y el monorepo por contexto), `.faro.json` (el test nuevo en el dominio `hexagonal`), `plugins/faro/.claude-plugin/plugin.json` → `3.6.0` y `CHANGELOG.md` (entrada 3.6.0 «Añadido»/«Cambiado», con la ruptura: las carpetas en español ahora bloquean).

- [ ] Ajustar los tests de documentación de `test/hexagonal.test.mjs` (275-289) si citan textos cambiados.
- [ ] `npm test` (o `node --test test/`) en verde completo.
- [ ] `node plugins/faro/hooks/harness.js validate`: sin errores nuevos.
- [ ] Commit `docs(hexagonal): convención por bounded context en skills y agentes (3.6.0)`.
